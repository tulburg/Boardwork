// S-22 routes: drafting tokens, the drafting agent's brief and draft, splitting a session, and
// editing the board's sections.
import { boardAccess, sessionAccess } from "../access";
import { briefOf } from "../briefs";
import { sql } from "../db";
import { addSection, applyDraft, changeSection, checkDraft, type Draft, type DraftSession, removeSection, sectionsOf, setDraftState, split } from "../drafting";
import { body, err, json } from "../http";
import { issueDraftingToken, type Principal } from "../tokens";
import { agentsAllowed } from "../orgs";
import { areaRefusal, boardRulebook, creationRefusal } from "../rulebook";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.kind === "drafter" ? `agent:draft:${p.userId}` : p.userId);

async function writer(p: Principal, boardId: string) {
  const a = await boardAccess(p, boardId);
  return a === "none" || p.kind !== "user" ? err(404, "no such board") : a !== "write" ? err(403, "watchers cannot do this") : null;
}

// A member hands the brief to an agent: the token drafts this board only.
export async function token(req: Request, boardId: string, p: Principal) {
  const no = await writer(p, boardId);
  if (no) return no;
  if (!(await agentsAllowed(p.userId, boardId))) return err(403, "your role in this board's org does not run agents");
  const rb = await boardRulebook(boardId);
  if (rb) {
    const [b] = await sql`select area from boards where id = ${boardId}`;
    const no = (await creationRefusal(p.userId, boardId, rb)) ?? (await areaRefusal(p.userId, rb.orgId, rb.rulebook, b.area));
    if (no) return err(403, no);
  }
  const { label } = await body<{ label?: string }>(req);
  const t = await issueDraftingToken(p.userId, boardId, String(label ?? "").slice(0, 100));
  await sql`update boards set draft_state = 'waiting' where id = ${boardId} and draft_state = 'none'`;
  return json({ id: t.id, token: t.token, board_id: boardId }, 201);
}

const drafterOnly = (p: Principal) => (p.kind === "drafter" ? null : err(403, "only a drafting token can do this"));

// What the drafting agent works from. Reading it marks the board as being drafted.
export async function brief(p: Principal) {
  const no = drafterOnly(p);
  if (no || p.kind !== "drafter") return no!;
  const [b] = await sql`select id, title, mode, build_mode from boards where id = ${p.boardId}`;
  const sessions = await sql`select id, title, state, kind, section_id, parent_id from sessions where board_id = ${p.boardId} order by created_at`;
  await setDraftState(p.boardId, "drafting", actorOf(p));
  return json({ board: b, brief: await briefOf(p.boardId), sections: await sectionsOf(p.boardId), sessions });
}

export async function draft(req: Request, p: Principal) {
  const no = drafterOnly(p);
  if (no || p.kind !== "drafter") return no!;
  const d = await body<Draft>(req);
  // S-24: the drafting agent creates sessions, so it is held to its author's rulebook rules.
  const rb = await boardRulebook(p.boardId);
  if (rb) {
    const [b] = await sql`select area from boards where id = ${p.boardId}`;
    const no = (await creationRefusal(p.userId, p.boardId, rb)) ?? (await areaRefusal(p.userId, rb.orgId, rb.rulebook, b.area));
    if (no) return err(403, no);
  }
  const bad = await checkDraft(p.boardId, d);
  if (bad) return err(400, bad);
  const made = await applyDraft(p.boardId, p.userId, d, actorOf(p));
  await setDraftState(p.boardId, d.done === false ? "drafting" : "drafted", actorOf(p));
  return json(made, 201);
}

// The session's agent, or a member, splits a session when it grows too large.
export async function splitRoute(req: Request, id: string, p: Principal) {
  const a = await sessionAccess(p, id);
  if (a === "none") return err(404, "no such session");
  if (a !== "write") return err(403, "you cannot split this session");
  const [s] = await sql`select state, board_id from sessions where id = ${id}`;
  if (s.state === "completed") return err(409, "a completed session cannot be split");
  const { sessions, note } = await body<{ sessions?: DraftSession[]; note?: string }>(req);
  if (!Array.isArray(sessions) || sessions.length < 1) return err(400, "a split needs sessions: [{ title, description?, spec? }]");
  if (sessions.length > 20) return err(400, "split into at most 20 sessions at once");
  const bad = await checkDraft(s.board_id, { sessions: sessions.map((x) => ({ title: x.title, description: x.description, kind: x.kind })) });
  if (bad) return err(400, bad);
  const r = await split(id, sessions, String(note ?? "").trim().slice(0, 2000), { userId: p.userId, byAgent: p.kind === "agent", actor: actorOf(p) });
  return json(r, 201);
}

export async function listSections(boardId: string, p: Principal) {
  if ((await boardAccess(p, boardId)) === "none") return err(404, "no such board");
  return json({ sections: await sectionsOf(boardId) });
}

export async function createSection(req: Request, boardId: string, p: Principal) {
  const no = await writer(p, boardId);
  if (no) return no;
  const title = String((await body<{ title?: string }>(req)).title ?? "").replace(/\s+/g, " ").trim();
  if (title.length < 2 || title.length > 100) return err(400, "a section needs a title");
  await addSection(boardId, title, actorOf(p));
  return json({ sections: await sectionsOf(boardId) }, 201);
}

async function sectionBoard(id: string) {
  const [s] = await sql`select board_id from board_sections where id = ${id}`;
  return s?.board_id as string | undefined;
}

export async function updateSection(req: Request, id: string, p: Principal) {
  const b = await sectionBoard(id);
  const no = b ? await writer(p, b) : err(404, "no such section");
  if (no) return no;
  const f = await body<{ title?: string; position?: number }>(req);
  const title = f.title === undefined ? undefined : String(f.title).replace(/\s+/g, " ").trim();
  if (title !== undefined && (title.length < 2 || title.length > 100)) return err(400, "a section needs a title");
  if (f.position !== undefined && !Number.isInteger(f.position)) return err(400, "position must be a whole number");
  await changeSection(id, { title, position: f.position }, actorOf(p));
  return json({ sections: await sectionsOf(b!) });
}

export async function deleteSection(id: string, p: Principal) {
  const b = await sectionBoard(id);
  const no = b ? await writer(p, b) : err(404, "no such section");
  if (no) return no;
  await removeSection(id, actorOf(p));
  return json({ sections: await sectionsOf(b!) });
}
