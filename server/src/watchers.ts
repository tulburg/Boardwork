// Watching sessions (S-19). Any invited board member (owner, member or watcher) can watch a
// session: it joins their workspace, their avatar shows in the session's header for everyone, and
// they get its notifications (delivered by the notifications spec through watchersOf).
import { boardRole } from "./access";
import { sql } from "./db";
import { emit } from "./events";

export type Watcher = { id: string; login: string; name: string | null; avatar_url: string | null };

export async function watchersOf(sessionId: string): Promise<Watcher[]> {
  return (await sql`select u.id, u.login, u.name, u.avatar_url from session_watchers w join users u on u.id = w.user_id
    where w.session_id = ${sessionId} order by w.created_at, u.login`) as Watcher[];
}

// Only people invited to the session's board watch it; a session share link is not enough.
// S-23: someone blocked from a session cannot watch it.
export async function blockedFrom(userId: string, sessionId: string) {
  const [b] = await sql`select 1 from session_blocks where session_id = ${sessionId} and user_id = ${userId}`;
  return !!b;
}

export async function canWatch(userId: string, sessionId: string) {
  const [s] = await sql`select board_id from sessions where id = ${sessionId}`;
  return !!s && !!(await boardRole(userId, s.board_id)) && !(await blockedFrom(userId, sessionId));
}

async function announce(sessionId: string, actor: string) {
  const watchers = await watchersOf(sessionId);
  const [s] = await sql`select board_id from sessions where id = ${sessionId}`;
  const data = { session: sessionId, watchers };
  await emit(`session:${sessionId}`, "session.watchers", actor, data);
  await emit(`board:${s.board_id}`, "session.watchers", actor, data);
  return watchers;
}

export async function watch(sessionId: string, userId: string) {
  const [added] = await sql`insert into session_watchers (session_id, user_id) values (${sessionId}, ${userId}) on conflict do nothing returning user_id`;
  return added ? announce(sessionId, userId) : watchersOf(sessionId);
}

export async function unwatch(sessionId: string, userId: string) {
  const [gone] = await sql`delete from session_watchers where session_id = ${sessionId} and user_id = ${userId} returning user_id`;
  return gone ? announce(sessionId, userId) : watchersOf(sessionId);
}

// A user's workspace: the sessions they watch, newest first, on boards they can still open.
export async function workspaceOf(userId: string) {
  return sql`select s.id, s.title, s.state, s.board_id, b.title as board_title, w.created_at as watched_at
    from session_watchers w join sessions s on s.id = w.session_id join boards b on b.id = s.board_id
    join board_members m on m.board_id = b.id and m.user_id = ${userId}
    where w.user_id = ${userId} order by w.created_at desc`;
}
