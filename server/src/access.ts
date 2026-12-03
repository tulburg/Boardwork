// Who may read or act in a room. Rooms are "board:<id>" and "session:<id>".
// An agent token never reaches beyond its one session, and never beyond what its author may do.
import { sql } from "./db";
import type { Principal } from "./tokens";

export type Access = "none" | "read" | "write";

export async function boardRole(userId: string, boardId: string): Promise<string | null> {
  const [m] = await sql`select role from board_members where board_id = ${boardId} and user_id = ${userId}`;
  return m?.role ?? null;
}

const fromRole = (role: string | null): Access => (role === "owner" || role === "member" ? "write" : role === "watcher" ? "read" : "none");

// Board members get their role's access; someone who opened a session share link (S-18) reads it.
export async function sessionAccess(p: Principal, sessionId: string): Promise<Access> {
  if (p.kind === "drafter" || (p.kind === "agent" && p.sessionId !== sessionId)) return "none";
  const [s] = await sql`select board_id from sessions where id = ${sessionId}`;
  if (!s) return "none";
  const a = fromRole(await boardRole(p.userId, s.board_id));
  if (a !== "none" || p.kind === "agent") return a;
  const [x] = await sql`select 1 from session_access where session_id = ${sessionId} and user_id = ${p.userId}`;
  return x ? "read" : "none";
}

export async function boardAccess(p: Principal, boardId: string): Promise<Access> {
  if (p.kind === "agent") return "none";
  // A drafting agent follows its own board's room and reads nothing else.
  if (p.kind === "drafter") return p.boardId === boardId && (await boardRole(p.userId, boardId)) ? "read" : "none";
  return fromRole(await boardRole(p.userId, boardId));
}

export async function roomAccess(p: Principal, room: string): Promise<Access> {
  const [kind, id] = room.split(":");
  if (!id) return "none";
  if (kind === "board") return boardAccess(p, id);
  if (kind === "session") return sessionAccess(p, id);
  // S-27: a user's own room carries their notifications.
  if (kind === "user") return p.kind === "user" && p.userId === id ? "read" : "none";
  return "none";
}
