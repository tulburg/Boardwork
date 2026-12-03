// The session lifecycle (S-12). States move only as listed below; every move is logged with who
import type { Principal } from "./tokens";
// made it and shown live. Queuing follows D-6: only once the board is ready for build (its build
// mode, S-10); on approval-required boards an agent queues only sessions its user approved; on
// other boards a session assigned to someone is queued for their agent without a click.
import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { emit } from "./events";
import { modeRefuses } from "./modes";
import { setState, type State } from "./sessions";

export const TRANSITIONS: Record<State, State[]> = {
  pending: ["queued"],
  queued: ["active", "pending"],
  active: ["blocked", "completed"],
  blocked: ["active"],
  // Reactivating a completed session.
  completed: ["active", "queued"],
};

export const allowed = (from: State, to: State) => TRANSITIONS[from]?.includes(to) ?? false;

export type Mover = { kind: Principal["kind"]; userId: string; actor: string };

// Why this move is refused, or null. Checks the table, the board's mode and D-6's approval rule.
export async function refuseMove(sessionId: string, to: State, by: Mover): Promise<string | null> {
  const [s] = await sql`select s.state, s.kind, s.approved_by, b.mode, b.build_mode from sessions s join boards b on b.id = s.board_id where s.id = ${sessionId}`;
  if (!s) return "no such session";
  if (s.state === to) return null;
  if (!allowed(s.state, to)) return `a ${s.state} session cannot move to ${to}`;
  // S-26: an open design question keeps the session blocked until someone answers it.
  if (s.state === "blocked") {
    const [d] = await sql`select 1 from session_questions where session_id = ${sessionId} and design and answer is null limit 1`;
    if (d) return "an open design question keeps this session blocked; answer it first";
  }
  const mode = modeRefuses(s.mode, s.kind, s.state, to);
  if (mode) return mode;
  if (to === "queued" && by.kind === "agent" && s.build_mode === "approval" && s.approved_by !== by.userId) {
    return "this board requires approval: the session's user approves it before their agent can queue it";
  }
  return null;
}

export const move = (sessionId: string, to: State, by: Mover) => setState(sessionId, to, by.actor);

// A user takes a session for their agent on an approval-required board. An unassigned session
// becomes theirs; approving one assigned to someone else is refused.
export async function approve(sessionId: string, userId: string) {
  const [s] = await sql`select assignee_id from sessions where id = ${sessionId}`;
  if (s.assignee_id && s.assignee_id !== userId) return { error: "this session is assigned to someone else" };
  await sql`update sessions set approved_by = ${userId}, approved_at = now(), assignee_id = coalesce(assignee_id, ${userId}) where id = ${sessionId}`;
  await announce(sessionId, userId);
  return { approved: true };
}

export async function withdraw(sessionId: string, userId: string) {
  await sql`update sessions set approved_by = null, approved_at = null where id = ${sessionId} and approved_by = ${userId}`;
  await announce(sessionId, userId);
}

async function announce(sessionId: string, actor: string) {
  const [s] = await sql`select board_id, assignee_id, approved_by, parent_id from sessions where id = ${sessionId}`;
  const data = { session: sessionId, assignee: s.assignee_id, approved_by: s.approved_by, parent: s.parent_id };
  await emit(`session:${sessionId}`, "session.updated", actor, data);
  await emit(`board:${s.board_id}`, "session.updated", actor, data);
}

// On a board that does not require approval and is ready for build, each pending session that is
// assigned to someone is queued by that person's agent.
export async function autoQueue(boardId: string) {
  const due = await sql`select s.id, s.assignee_id from sessions s join boards b on b.id = s.board_id
    where s.board_id = ${boardId} and b.build_mode = 'auto' and b.mode = 'build' and s.state = 'pending' and s.assignee_id is not null
    order by s.created_at`;
  for (const s of due) await setState(s.id, "queued", `agent:auto:${s.assignee_id}`);
  return due.length;
}

export async function createSession(boardId: string, authorId: string, f: { title: string; description: string; kind: "design" | "code"; assignee?: string | null; parent?: string | null; section?: string | null }, actor: string) {
  const id = `ses_${randomBytes(9).toString("base64url")}`;
  await sql`insert into sessions (id, board_id, title, description, author_id, kind, assignee_id, parent_id, section_id)
            values (${id}, ${boardId}, ${f.title}, ${f.description}, ${authorId}, ${f.kind}, ${f.assignee ?? null}, ${f.parent ?? null}, ${f.section ?? null})`;
  await emit(`board:${boardId}`, "session.updated", actor, { session: id, created: true });
  await autoQueue(boardId);
  return id;
}

// Would making `parent` the parent of `child` (or `child` depend on `parent`) close a loop?
export async function parentLoops(child: string, parent: string) {
  const [r] = await sql`with recursive up(id) as (select ${parent}::text union select s.parent_id from sessions s join up on s.id = up.id where s.parent_id is not null)
    select 1 as hit from up where id = ${child} limit 1`;
  return !!r;
}

export async function dependencyLoops(session: string, dependsOn: string) {
  const [r] = await sql`with recursive down(id) as (select ${dependsOn}::text union select d.depends_on from session_dependencies d join down on d.session_id = down.id)
    select 1 as hit from down where id = ${session} limit 1`;
  return !!r;
}

export async function setDetails(sessionId: string, f: { title?: string; description?: string; assignee?: string | null; parent?: string | null; section?: string | null }, actor: string) {
  const [cur] = await sql`select title, description, assignee_id, parent_id, section_id, board_id from sessions where id = ${sessionId}`;
  const assigneeChanged = f.assignee !== undefined && f.assignee !== cur.assignee_id;
  await sql`update sessions set title = ${f.title ?? cur.title}, description = ${f.description ?? cur.description},
    assignee_id = ${f.assignee === undefined ? cur.assignee_id : f.assignee}, parent_id = ${f.parent === undefined ? cur.parent_id : f.parent},
    section_id = ${f.section === undefined ? cur.section_id : f.section},
    approved_by = case when ${assigneeChanged} then null else approved_by end where id = ${sessionId}`;
  await announce(sessionId, actor);
  if (assigneeChanged) await autoQueue(cur.board_id);
}

export async function dependOn(sessionId: string, other: string, on: boolean, actor: string) {
  if (on) await sql`insert into session_dependencies (session_id, depends_on) values (${sessionId}, ${other}) on conflict do nothing`;
  else await sql`delete from session_dependencies where session_id = ${sessionId} and depends_on = ${other}`;
  await announce(sessionId, actor);
}

export async function linksOf(sessionId: string) {
  const brief = (rows: any[]) => rows.map((r) => ({ id: r.id, title: r.title, state: r.state }));
  const [[parent], children, deps, dependents] = await Promise.all([
    sql`select p.id, p.title, p.state from sessions s join sessions p on p.id = s.parent_id where s.id = ${sessionId}`,
    sql`select id, title, state from sessions where parent_id = ${sessionId} order by created_at`,
    sql`select s.id, s.title, s.state from session_dependencies d join sessions s on s.id = d.depends_on where d.session_id = ${sessionId} order by s.created_at`,
    sql`select s.id, s.title, s.state from session_dependencies d join sessions s on s.id = d.session_id where d.depends_on = ${sessionId} order by s.created_at`,
  ]);
  return { parent: parent ? brief([parent])[0] : null, children: brief(children), depends_on: brief(deps), needed_by: brief(dependents) };
}

export async function stateLog(sessionId: string) {
  return sql`select l.from_state, l.to_state, l.actor, l.at, u.login from session_state_log l
    left join users u on u.id = case when l.actor like 'agent:%' then split_part(l.actor, ':', 3) else l.actor end
    where l.session_id = ${sessionId} order by l.id`;
}
