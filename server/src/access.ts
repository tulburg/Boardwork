// Who may read or act in a room. Rooms are "board:<id>" and "session:<id>".
// An agent token never reaches beyond its one session, and never beyond what its author may do.
import { sql } from "./db";
import type { Principal } from "./tokens";

export type Access = "none" | "read" | "write";

// S-23: a member suspended from the board, or not active in the board's org, has no role there.
export async function boardRole(userId: string, boardId: string): Promise<string | null> {
  const [m] = await sql`select bm.role, bm.status, b.org_id,
      (select om.status from org_members om where om.org_id = b.org_id and om.user_id = ${userId}) as org_status
    from board_members bm join boards b on b.id = bm.board_id where bm.board_id = ${boardId} and bm.user_id = ${userId}`;
  if (!m || m.status !== "active") return null;
  if (m.org_id && m.org_status !== "active") return null;
  return m.role;
}

const fromRole = (role: string | null): Access => (role === "owner" || role === "member" ? "write" : role === "watcher" ? "read" : "none");

// Board members get their role's access; someone who opened a session share link (S-18) reads it.
// S-21: an agent writes only in its own session. It reads every other session on its board, in any
// state, and never more than its author could.
export async function sessionAccess(p: Principal, sessionId: string): Promise<Access> {
  if (p.kind === "drafter") return "none";
  const [s] = await sql`select board_id from sessions where id = ${sessionId}`;
  if (!s) return "none";
  const a = fromRole(await boardRole(p.userId, s.board_id));
  if (p.kind === "agent" && p.sessionId !== sessionId) return a !== "none" && s.board_id === (await agentBoard(p)) ? "read" : "none";
  if (a !== "none" || p.kind === "agent") return a;
  const [x] = await sql`select 1 from session_access where session_id = ${sessionId} and user_id = ${p.userId}`;
  if (!x) return "none";
  const { linkAdmissible } = await import("./privacy");
  return (await linkAdmissible(sessionId, p.userId)) ? "read" : "none";
}

// The board an agent's session is on.
export async function agentBoard(p: Principal & { kind: "agent" }): Promise<string | null> {
  const [s] = await sql`select board_id from sessions where id = ${p.sessionId}`;
  return s?.board_id ?? null;
}

export async function boardAccess(p: Principal, boardId: string): Promise<Access> {
  // S-21: an agent reads its own board, while its author can.
  if (p.kind === "agent") return boardId === (await agentBoard(p)) && (await boardRole(p.userId, boardId)) ? "read" : "none";
  // A drafting agent follows its own board's room and reads nothing else.
  if (p.kind === "drafter") return p.boardId === boardId && (await boardRole(p.userId, boardId)) ? "read" : "none";
  return fromRole(await boardRole(p.userId, boardId));
}

export async function roomAccess(p: Principal, room: string): Promise<Access> {
  const [kind, id] = room.split(":");
  if (!id) return "none";
  if (kind === "board") return boardAccess(p, id);
  if (kind === "session") return sessionAccess(p, id);
  // S-23: an org's room carries changes to its members, for its active members.
  if (kind === "org") {
    if (p.kind !== "user") return "none";
    const [m] = await sql`select 1 from org_members where org_id = ${id} and user_id = ${p.userId} and status = 'active'`;
    return m ? "read" : "none";
  }
  // S-27: a user's own room carries their notifications.
  if (kind === "user") return p.kind === "user" && p.userId === id ? "read" : "none";
  // S-30: the personal agent's own room carries the briefs sent to it, for that agent only.
  if (kind === "agent") return p.kind === "personal" && p.userId === id ? "read" : "none";
  return "none";
}
