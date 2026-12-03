import { boardAccess } from "../access";
import { boardsFor, createBoard, titleFromBrief } from "../boards";
import { briefOf, checkAttachments, handOff, saveBrief, versionsOf } from "../briefs";
import { config } from "../config";
import { can, orgRole } from "../orgs";
import { areaRefusal, rulebookOf } from "../rulebook";
import { sql } from "../db";
import { emit } from "../events";
import { body, err, json } from "../http";
import { MODES as BOARD_MODES, type Mode as BoardMode, setMode } from "../modes";
import type { Principal } from "../tokens";

const MODES = ["approval", "auto"] as const;
type Mode = (typeof MODES)[number];

export async function list(p: Principal) {
  if (p.kind !== "user") return err(403, "agents cannot list boards");
  return json({ boards: await boardsFor(p.userId) });
}

export async function one(id: string, p: Principal) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  return json({ board: (await boardsFor(p.userId, id))[0] });
}

function cleanBrief(v: unknown): string | Response {
  const b = String(v ?? "").trim();
  if (!b) return err(400, "a board starts from a brief");
  if (b.length > 100_000) return err(413, "the brief is too long");
  return b;
}

export async function create(req: Request, p: Principal) {
  if (p.kind !== "user") return err(403, "agents cannot create boards");
  const { title, brief, build_mode, attachments, org_id, area } = await body<{ title?: string; brief?: string; build_mode?: Mode; attachments?: unknown; org_id?: string | null; area?: string | null }>(req);
  // S-23: a board started in an org needs the permission to start boards there.
  const org = org_id ? String(org_id) : null;
  if (org && !(await orgRole(p.userId, org))) return err(404, "no such org");
  if (org && !(await can(p.userId, org, "boards.create"))) return err(403, "your role in this org does not start boards");
  // S-24: the org's rulebook sets the modes a board starts in, and who may start one for an area.
  const rb = org ? (await rulebookOf(org)).rulebook : null;
  if (area && !rb) return err(400, "areas belong to an org's rulebook; start the board in the org");
  if (rb && area) {
    const no = await areaRefusal(p.userId, org!, rb, String(area));
    if (no) return err(403, no);
  }
  const b = cleanBrief(brief);
  if (b instanceof Response) return b;
  const mode = build_mode ?? rb?.defaults.build_mode ?? "approval";
  if (!MODES.includes(mode)) return err(400, "build_mode must be approval or auto");
  const atts = await checkAttachments(p, null, attachments);
  if (typeof atts === "string") return err(400, atts);
  const t = String(title ?? "").trim().slice(0, 120) || titleFromBrief(b);
  const board = await createBoard(p.userId, t, b, mode, atts, org);
  if (rb) await sql`update boards set mode = ${rb.defaults.board_mode}, area = ${area ? String(area) : null} where id = ${board.id}`;
  await handOff(board.id, p.userId, 1);
  return json({ board: (await boardsFor(p.userId, board.id))[0] }, 201);
}

export async function brief(id: string, p: Principal, version?: string) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  const b = await briefOf(id, version ? Number(version) : undefined);
  if (!b) return err(404, "no such version");
  return json({ brief: b, versions: await versionsOf(id) });
}

export async function editBrief(req: Request, id: string, p: Principal) {
  if ((await boardAccess(p, id)) !== "write") return err(403, "you cannot edit this board's brief");
  const { markdown, attachments } = await body<{ markdown?: string; attachments?: unknown }>(req);
  const b = cleanBrief(markdown);
  if (b instanceof Response) return b;
  const atts = await checkAttachments(p, id, attachments);
  if (typeof atts === "string") return err(400, atts);
  const v = await sql.begin((tx) => saveBrief(tx as unknown as typeof sql, id, p.userId, b, atts));
  await emit(`board:${id}`, "board.brief", p.userId, { version: v });
  // Each new version goes to the board owner's agent, to revise the sessions it affects.
  await handOff(id, p.userId, v);
  return json({ brief: await briefOf(id), versions: await versionsOf(id) });
}

export async function settings(id: string, p: Principal) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  const [s] = await sql`select build_mode, visibility, draft_state, session_privacy, agent_limit from boards where id = ${id}`;
  return json({ settings: { ...s, system_session_privacy: config.sessionPrivacy } });
}

export async function changeSettings(req: Request, id: string, p: Principal) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  const [owner] = await sql`select 1 from board_members where board_id = ${id} and user_id = ${p.userId} and role = 'owner'`;
  if (!owner || p.kind !== "user") return err(403, "only the board's owner changes its settings");
  const b = await body<{ build_mode?: Mode; session_privacy?: "unrestricted" | "restricted" | null; agent_limit?: number }>(req);
  if (b.build_mode === undefined && b.session_privacy === undefined && b.agent_limit === undefined) return err(400, "change build_mode, session_privacy or agent_limit");
  if (b.agent_limit !== undefined && (!Number.isInteger(b.agent_limit) || b.agent_limit < 1 || b.agent_limit > 50)) return err(400, "agent_limit must be a whole number from 1 to 50");
  if (b.build_mode !== undefined && !MODES.includes(b.build_mode)) return err(400, "build_mode must be approval or auto");
  if (b.session_privacy !== undefined && b.session_privacy !== null && !["unrestricted", "restricted"].includes(b.session_privacy)) return err(400, "session_privacy must be unrestricted, restricted or null (the system rule)");
  const [cur] = await sql`select build_mode, session_privacy, agent_limit from boards where id = ${id}`;
  const agent_limit = b.agent_limit ?? cur.agent_limit;
  const build_mode = b.build_mode ?? cur.build_mode;
  const session_privacy = b.session_privacy === undefined ? cur.session_privacy : b.session_privacy;
  const [s] = await sql`update boards set build_mode = ${build_mode}, session_privacy = ${session_privacy}, agent_limit = ${agent_limit}, updated_at = now() where id = ${id}
                        returning build_mode, visibility, draft_state, session_privacy, agent_limit`;
  // S-31: on an approval board nothing is ready for agents to claim; on an auto board, complete
  // sessions with nothing open become ready.
  if (build_mode !== cur.build_mode) {
    const { readiness, refuseStage } = await import("../stages");
    const moved: string[] = [];
    for (const r of await sql`select id from sessions where board_id = ${id} and state = 'pending' and stage = ${build_mode === "auto" ? "review" : "ready"}`) {
      const ok = build_mode === "approval" || !refuseStage((await readiness(r.id))!, "ready");
      if (ok) { await sql`update sessions set stage = ${build_mode === "auto" ? "ready" : "review"} where id = ${r.id}`; moved.push(r.id); }
    }
    if (moved.length) await emit(`board:${id}`, "session.updated", p.userId, { stages: moved });
  }
  await emit(`board:${id}`, "board.settings", p.userId, { build_mode, session_privacy, agent_limit });
  return json({ settings: { ...s, system_session_privacy: config.sessionPrivacy } });
}

// Owners and members switch the mode (S-10); watchers and agents cannot.
export async function changeMode(req: Request, id: string, p: Principal) {
  const access = await boardAccess(p, id);
  if (access === "none") return err(404, "no such board");
  if (access !== "write" || p.kind !== "user") return err(403, "only the board's owner and members switch its mode");
  const { mode } = await body<{ mode?: BoardMode }>(req);
  if (!mode || !BOARD_MODES.includes(mode)) return err(400, "mode must be design, review or build");
  return json(await setMode(id, mode, p.userId));
}
