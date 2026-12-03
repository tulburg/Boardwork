// Session state changes, shown live on the board and in the session.
import { sql } from "./db";
import { emit } from "./events";

export const STATES = ["pending", "queued", "active", "blocked", "completed"] as const;
export type State = (typeof STATES)[number];

// Every change is logged with the state before and who made it (S-12).
export async function setState(sessionId: string, state: State, actor: string) {
  const [before] = await sql`select state from sessions where id = ${sessionId}`;
  const from = before?.state as string | undefined;
  // Build starts the first time a session goes active; from then on its spec keeps versions (S-13).
  const [s] = await sql`update sessions set state = ${state}, started_at = coalesce(started_at, case when ${state} = 'active' then now() end)
                        where id = ${sessionId} returning id, board_id, state`;
  if (!s) return null;
  await sql`update boards set updated_at = now() where id = ${s.board_id}`;
  if (from !== state) await sql`insert into session_state_log (session_id, from_state, to_state, actor) values (${sessionId}, ${from ?? state}, ${state}, ${actor})`;
  const data = { session: s.id, state: s.state };
  await emit(`session:${s.id}`, "session.state", actor, data);
  await emit(`board:${s.board_id}`, "session.state", actor, data);
  // S-28: watchers hear when a session they watch completes.
  if (state === "completed" && from !== "completed") {
    const [{ notifyAll }, { watchersOf }] = await Promise.all([import("./notifications"), import("./watchers")]);
    const [t] = await sql`select title from sessions where id = ${sessionId}`;
    await notifyAll((await watchersOf(sessionId)).map((w) => w.id), { sessionId, kind: "completed", actor, title: `${t.title} is completed`, url: `/session/${sessionId}` }, [actor]);
  }
  return s;
}

// One session's summary for its page.
export async function sessionSummary(sessionId: string) {
  const [s] = await sql`select s.id, s.title, s.description, s.state, s.kind, s.started_at, s.created_at, s.board_id, b.title as board_title,
      s.stage, s.acceptance, s.requirements, (select count(*)::int from session_questions q where q.session_id = s.id and q.answer is null) as open_questions,
      u.login as author, u.name as author_name, u.avatar_url as author_avatar
    from sessions s join boards b on b.id = s.board_id join users u on u.id = s.author_id where s.id = ${sessionId}`;
  return s ?? null;
}

// S-21: the agents working a session: its live agent tokens, each acting for its author. online is
// true while the agent has the session open over the socket.
export type RunningAgent = { id: string; name: string; model?: string | null; author: string; author_name: string | null; online: boolean };
export async function agentsOf(sessionId: string): Promise<RunningAgent[]> {
  const rows = await sql`select t.id, t.label, t.model, t.user_id, u.login, u.name from tokens t join users u on u.id = t.user_id
    where t.kind = 'agent' and t.session_id = ${sessionId} and t.revoked_at is null order by t.created_at`;
  if (!rows.length) return [];
  const { presenceFor } = await import("./realtime");
  const here = new Set(presenceFor(`session:${sessionId}`).map((m: { id: string }) => m.id));
  return rows.map((r: any) => ({ id: r.id, name: r.label || "Agent", model: r.model ?? null, author: r.login, author_name: r.name, online: here.has(`agent:${sessionId}:${r.user_id}`) }));
}
