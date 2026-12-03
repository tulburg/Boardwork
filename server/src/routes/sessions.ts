import { boardAccess, sessionAccess } from "../access";
import { sql } from "../db";
import { canWatch, watchersOf } from "../watchers";
import { canCommunicate, canManage, privacyOf } from "../privacy";
import { modeRefuses } from "../modes";
import { body, err, json } from "../http";
import { sessionSummary, setState, STATES, type State } from "../sessions";
import { compareSpecs, editSpec, type Reason, specOf, specVersions } from "../specs";
import type { Principal } from "../tokens";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.userId);

export async function changeState(req: Request, id: string, p: Principal): Promise<Response> {
  const { state } = await body<{ state?: State }>(req);
  if (!state || !STATES.includes(state)) return err(400, `state must be one of ${STATES.join(", ")}`);
  if ((await sessionAccess(p, id)) !== "write") return err(403, "you cannot act in this session");
  const [s] = await sql`select s.kind, s.state, b.mode from sessions s join boards b on b.id = s.board_id where s.id = ${id}`;
  const refused = s ? modeRefuses(s.mode, s.kind, s.state, state) : null;
  if (refused) return json({ error: refused, mode: s.mode }, 409);
  return json(await setState(id, state, actorOf(p)));
}

export async function one(id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  const pv = await privacyOf(id);
  const ws = await watchersOf(id);
  return json({ session: {
    ...(await sessionSummary(id)), access, privacy: pv!.privacy, privacy_from: pv!.from, can_message: await canCommunicate(p, id), can_manage: await canManage(p, id),
    watchers: ws, watching: ws.some((x) => x.id === p.userId), can_watch: p.kind === "user" && (await canWatch(p.userId, id)),
  } });
}

export async function spec(id: string, p: Principal, v?: string) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  const s = await specOf(id, v ? Number(v) : undefined);
  if (!s) return err(404, "no such version");
  return json({ spec: s, versions: await specVersions(id) });
}

export async function editSpecRoute(req: Request, id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  if (access !== "write") return err(403, "you cannot edit this session's spec");
  const { markdown, reason, note } = await body<{ markdown?: string; reason?: Reason; note?: string }>(req);
  const md = String(markdown ?? "");
  if (!md.trim()) return err(400, "the spec cannot be empty");
  if (md.length > 200_000) return err(413, "the spec is too long");
  const r = await editSpec(id, { markdown: md, reason, note: String(note ?? "").slice(0, 500), authorId: p.userId, byAgent: p.kind === "agent", actor: actorOf(p) });
  if ("error" in r) return err(400, r.error);
  return json({ ...r, spec: await specOf(id, r.version), versions: await specVersions(id) }, r.created ? 201 : 200);
}

export async function diff(req: Request, id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  const q = new URL(req.url).searchParams;
  const from = Number(q.get("from")), to = Number(q.get("to"));
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < 1) return err(400, "compare two versions: ?from=1&to=2");
  const d = await compareSpecs(id, from, to);
  return d ? json(d) : err(404, "no such version");
}

// A board's sessions, blocked first, with how many questions each has open (S-17).
export async function ofBoard(id: string, p: Principal) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  const rows = await sql`select s.id, s.title, s.state, s.kind, u.login as author,
      (select count(*)::int from session_questions q where q.session_id = s.id and q.answer is null) as open_questions
    from sessions s join users u on u.id = s.author_id where s.board_id = ${id}
    order by (s.state = 'blocked') desc, s.created_at`;
  return json({ sessions: rows });
}
