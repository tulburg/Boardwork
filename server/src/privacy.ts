// Session privacy and share links (S-18). An unrestricted session lets any board member talk to
// its agent; a restricted one only its author, the board's owner and the members permitted on it.
// A session's privacy comes from the session, else its board, else the system rule. Share links
// open one session, view only or with access to talk to the agent.
import { randomBytes } from "node:crypto";
import { boardRole } from "./access";
import { config } from "./config";
import { sql } from "./db";
import { emit } from "./events";
import { hashToken, type Principal } from "./tokens";

export type Privacy = "unrestricted" | "restricted";
export const PRIVACIES: Privacy[] = ["unrestricted", "restricted"];

export async function privacyOf(sessionId: string): Promise<{ privacy: Privacy; from: "session" | "board" | "system" } | null> {
  const [s] = await sql`select s.privacy, b.session_privacy from sessions s join boards b on b.id = s.board_id where s.id = ${sessionId}`;
  if (!s) return null;
  if (s.privacy) return { privacy: s.privacy, from: "session" };
  if (s.session_privacy) return { privacy: s.session_privacy, from: "board" };
  return { privacy: config.sessionPrivacy, from: "system" };
}

// Who may talk to the session's agent: send messages, answer its decisions, chat.
export async function canCommunicate(p: Principal, sessionId: string): Promise<boolean> {
  if (p.kind !== "user") return false;
  const [s] = await sql`select board_id, author_id from sessions where id = ${sessionId}`;
  if (!s) return false;
  const [link] = await sql`select access from session_access where session_id = ${sessionId} and user_id = ${p.userId}`;
  if (link?.access === "talk") return linkAdmissible(sessionId, p.userId);
  const role = await boardRole(p.userId, s.board_id);
  // S-23: a suspended author no longer talks to the agent; boardRole is null for them.
  if (role === "owner" || (role && s.author_id === p.userId)) return true;
  if (role !== "member") return false;
  if ((await privacyOf(sessionId))!.privacy === "unrestricted") return true;
  const [ok] = await sql`select 1 from session_permits where session_id = ${sessionId} and user_id = ${p.userId}`;
  return !!ok;
}

// The session's author and the board's owner manage its privacy and links.
export async function canManage(p: Principal, sessionId: string): Promise<boolean> {
  if (p.kind !== "user") return false;
  const [s] = await sql`select board_id, author_id from sessions where id = ${sessionId}`;
  if (!s) return false;
  const role = await boardRole(p.userId, s.board_id);
  return role === "owner" || (!!role && s.author_id === p.userId);
}

export async function permitsOf(sessionId: string) {
  return sql`select u.id, u.login, u.name, u.avatar_url from session_permits sp join users u on u.id = sp.user_id where sp.session_id = ${sessionId} order by u.login`;
}

export async function setPrivacy(sessionId: string, privacy: Privacy | null, actor: string) {
  await sql`update sessions set privacy = ${privacy} where id = ${sessionId}`;
  const now = await privacyOf(sessionId);
  await emit(`session:${sessionId}`, "session.privacy", actor, { session: sessionId, ...now });
  return now!;
}

// Only the board's members can be permitted; others are ignored.
export async function setPermits(sessionId: string, userIds: string[], actor: string) {
  await sql.begin(async (tx) => {
    const [s] = await tx`select board_id from sessions where id = ${sessionId}`;
    await tx`delete from session_permits where session_id = ${sessionId}`;
    for (const u of userIds) {
      await tx`insert into session_permits (session_id, user_id)
               select ${sessionId}, ${u} where exists (select 1 from board_members where board_id = ${s.board_id} and user_id = ${u} and role = 'member')
               on conflict do nothing`;
    }
  });
  const permits = await permitsOf(sessionId);
  await emit(`session:${sessionId}`, "session.privacy", actor, { session: sessionId, permits: permits.map((x: any) => x.id) });
  return permits;
}

export const shareUrl = (token: string) => `${config.webUrl}/share/${token}`;

export async function createSessionLink(sessionId: string, actor: string, access: "view" | "talk") {
  const token = `bws_${randomBytes(24).toString("base64url")}`;
  const id = `slk_${randomBytes(9).toString("base64url")}`;
  await sql`insert into session_links (id, session_id, hash, access, created_by) values (${id}, ${sessionId}, ${hashToken(token)}, ${access}, ${actor})`;
  return { id, access, url: shareUrl(token) };
}

export async function sessionLinksOf(sessionId: string) {
  return sql`select l.id, l.access, l.created_at, u.login as created_by,
      (select count(*)::int from session_access a where a.via_link = l.id) as joined
    from session_links l join users u on u.id = l.created_by where l.session_id = ${sessionId} and l.revoked_at is null order by l.created_at`;
}

// Revoking a link takes back what it gave: the session_access rows cascade with it.
export async function revokeSessionLink(sessionId: string, linkId: string, actor: string) {
  const r = await sql.begin(async (tx) => {
    const [l] = await tx`update session_links set revoked_at = now() where id = ${linkId} and session_id = ${sessionId} and revoked_at is null returning id`;
    if (!l) return null;
    const gone = await tx`delete from session_access where via_link = ${linkId} returning user_id`;
    return { removed: gone.length };
  });
  if (r) await emit(`session:${sessionId}`, "session.privacy", actor, { session: sessionId, revoked: linkId });
  return r;
}

async function liveSessionLink(token: string) {
  const [l] = await sql`select l.id, l.session_id, l.access, s.title, b.title as board_title from session_links l
    join sessions s on s.id = l.session_id join boards b on b.id = s.board_id where l.hash = ${hashToken(token)} and l.revoked_at is null`;
  return l ?? null;
}

export async function previewSessionLink(token: string) {
  const l = await liveSessionLink(token);
  return l ? { session: { id: l.session_id, title: l.title, board_title: l.board_title }, access: l.access as "view" | "talk" } : null;
}

// Joining records what the link gives. A talk link raises an earlier view; nothing is lowered.
export async function joinSessionLink(token: string, userId: string) {
  const l = await liveSessionLink(token);
  if (!l || !(await linkAdmissible(l.session_id, userId))) return null;
  await sql`insert into session_access (session_id, user_id, access, via_link) values (${l.session_id}, ${userId}, ${l.access}, ${l.id})
            on conflict (session_id, user_id) do update set access = 'talk', via_link = excluded.via_link where excluded.access = 'talk'`;
  return { session: { id: l.session_id, title: l.title }, access: l.access as "view" | "talk" };
}

// S-21: once a session completes, nothing more goes through it: no chat, messages or questions.
export async function isCompleted(sessionId: string): Promise<boolean> {
  const [s] = await sql`select state from sessions where id = ${sessionId}`;
  return s?.state === "completed";
}
export const COMPLETED = "the session is completed: nothing more goes through it";

// S-23: a session link does not let in someone blocked from its board, or from its org.
export async function linkAdmissible(sessionId: string, userId: string): Promise<boolean> {
  const [r] = await sql`select b.org_id, exists (select 1 from board_blocks k where k.board_id = b.id and k.user_id = ${userId}) as blocked,
      (select status from org_members om where om.org_id = b.org_id and om.user_id = ${userId}) as org_status
    from sessions s join boards b on b.id = s.board_id where s.id = ${sessionId}`;
  if (!r || r.blocked) return false;
  return !r.org_id || r.org_status === "active";
}
