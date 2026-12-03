// Board membership and share links (S-11). Boards are private; owners open them up by inviting
// people (one at a time or a whole user group) or by sharing a watch-only or full-access link.
import { randomBytes } from "node:crypto";
import { config } from "./config";
import { sql } from "./db";
import { emit } from "./events";
import { hashToken } from "./tokens";

export type Role = "owner" | "member" | "watcher";
export type LinkAccess = "watch" | "full";
const RANK: Record<Role, number> = { watcher: 1, member: 2, owner: 3 };

const newId = (p: string) => `${p}_${randomBytes(9).toString("base64url")}`;

export async function createGroup(ownerId: string, name: string, logins: string[]) {
  const users = logins.length ? await sql`select id, login from users where login in ${sql(logins)}` : [];
  const missing = logins.filter((l) => !users.some((u: any) => u.login === l));
  if (missing.length) return { error: `no Boardwork user ${missing.join(", ")}` };
  const id = newId("grp");
  await sql.begin(async (tx) => {
    await tx`insert into user_groups (id, name, owner_id) values (${id}, ${name}, ${ownerId})`;
    for (const u of users) await tx`insert into user_group_members (group_id, user_id) values (${id}, ${u.id}) on conflict do nothing`;
  });
  return { group: { id, name, members: users.map((u: any) => u.login) } };
}

// The user's own groups, and the groups of the orgs they are active in (S-23).
export async function groupsOf(ownerId: string) {
  return sql`select g.id, g.name, g.org_id, (select name from orgs where id = g.org_id) as org_name,
      coalesce(array_agg(u.login order by u.login) filter (where u.id is not null), '{}') as members
    from user_groups g left join user_group_members gm on gm.group_id = g.id left join users u on u.id = gm.user_id
    where (g.org_id is null and g.owner_id = ${ownerId})
       or g.org_id in (select org_id from org_members where user_id = ${ownerId} and status = 'active')
    group by g.id order by g.org_id nulls first, g.name`;
}

// Adds or raises a member. Never lowers anyone: an owner stays owner, a member invited again as a
// watcher stays a member. A direct invite clears via_link, so revoking a link no longer removes them.
async function grant(tx: any, boardId: string, userId: string, role: Role, viaLink: string | null) {
  const [m] = await tx`select role, via_link from board_members where board_id = ${boardId} and user_id = ${userId}`;
  if (!m) {
    await tx`insert into board_members (board_id, user_id, role, via_link) values (${boardId}, ${userId}, ${role}, ${viaLink})`;
    return true;
  }
  const raise = RANK[role] > RANK[m.role as Role];
  const direct = viaLink === null && m.via_link !== null;
  if (!raise && !direct) return false;
  await tx`update board_members set role = ${raise ? role : m.role}, via_link = ${viaLink === null ? null : m.via_link} where board_id = ${boardId} and user_id = ${userId}`;
  return true;
}

// S-23: who may come onto a board. A blocked user never; on an org's board, only its active
// members, and a guest only to watch.
export async function admissible(boardId: string, userId: string, role: Role): Promise<string | null> {
  const [b] = await sql`select org_id from boards where id = ${boardId}`;
  const [blocked] = await sql`select 1 from board_blocks where board_id = ${boardId} and user_id = ${userId}`;
  if (blocked) return "blocked from this board";
  if (!b?.org_id) return null;
  const [m] = await sql`select role, status from org_members where org_id = ${b.org_id} and user_id = ${userId}`;
  if (!m || m.status !== "active") return "not an active member of the board's org";
  if (m.role === "guest" && role !== "watcher") return "a guest in the board's org can only watch";
  return null;
}

export async function invite(boardId: string, actor: string, who: { login?: string; group?: string }, role: "member" | "watcher") {
  let ids: string[];
  if (who.login) {
    const [u] = await sql`select id from users where login = ${who.login}`;
    if (!u) return { error: `no Boardwork user ${who.login}` };
    ids = [u.id];
  } else if (who.group) {
    // The actor's own groups, or a group of the board's org (S-23).
    const [g] = await sql`select g.id from user_groups g join boards b on b.id = ${boardId}
      where g.id = ${who.group} and (g.owner_id = ${actor} and g.org_id is null or g.org_id = b.org_id)`;
    if (!g) return { error: "no such group" };
    ids = (await sql`select user_id from user_group_members where group_id = ${g.id}`).map((r: any) => r.user_id);
  } else return { error: "invite a login or a group" };
  const refused: string[] = [];
  for (const id of ids) {
    const why = await admissible(boardId, id, role);
    if (why) refused.push(`${(await sql`select login from users where id = ${id}`)[0].login}: ${why}`);
  }
  if (refused.length) return { error: `cannot invite ${refused.join("; ")}` };
  let added = 0;
  await sql.begin(async (tx) => { for (const id of ids) if (await grant(tx, boardId, id, role, null)) added++; });
  if (added) await emit(`board:${boardId}`, "board.members", actor, { added });
  return { added };
}

export async function removeMember(boardId: string, actor: string, userId: string) {
  const [m] = await sql`delete from board_members where board_id = ${boardId} and user_id = ${userId} and role <> 'owner' returning user_id`;
  if (m) await emit(`board:${boardId}`, "board.members", actor, { removed: userId });
  return !!m;
}

export const linkUrl = (token: string) => `${config.webUrl}/join/${token}`;

export async function createLink(boardId: string, actor: string, access: LinkAccess) {
  const token = `bwl_${randomBytes(24).toString("base64url")}`;
  const id = newId("lnk");
  await sql`insert into board_links (id, board_id, hash, access, created_by) values (${id}, ${boardId}, ${hashToken(token)}, ${access}, ${actor})`;
  return { id, access, url: linkUrl(token), token };
}

export async function linksOf(boardId: string) {
  return sql`select l.id, l.access, l.created_at, u.login as created_by,
      (select count(*)::int from board_members m where m.via_link = l.id) as joined
    from board_links l join users u on u.id = l.created_by
    where l.board_id = ${boardId} and l.revoked_at is null order by l.created_at`;
}

// Revoking a link stops it opening the board, and removes everyone who joined only through it.
export async function revokeLink(boardId: string, actor: string, linkId: string) {
  return sql.begin(async (tx) => {
    const [l] = await tx`update board_links set revoked_at = now() where id = ${linkId} and board_id = ${boardId} and revoked_at is null returning id`;
    if (!l) return null;
    const gone = await tx`delete from board_members where via_link = ${linkId} and role <> 'owner' returning user_id`;
    return { removed: gone.length };
  }).then(async (r) => {
    if (r) await emit(`board:${boardId}`, "board.links", actor, { revoked: linkId, removed: r.removed });
    return r;
  });
}

async function liveLink(token: string) {
  const [l] = await sql`select l.id, l.board_id, l.access, b.title from board_links l join boards b on b.id = l.board_id
    where l.hash = ${hashToken(token)} and l.revoked_at is null`;
  return l ?? null;
}

export async function previewLink(token: string, userId: string) {
  const l = await liveLink(token);
  if (!l || (await admissible(l.board_id, userId, l.access === "full" ? "member" : "watcher"))) return null;
  const [m] = await sql`select role from board_members where board_id = ${l.board_id} and user_id = ${userId}`;
  return { board: { id: l.board_id, title: l.title }, access: l.access as LinkAccess, role: (m?.role ?? null) as Role | null };
}

export async function joinLink(token: string, userId: string) {
  const l = await liveLink(token);
  if (!l) return null;
  let role: Role = l.access === "full" ? "member" : "watcher";
  // An org guest following a full-access link comes in to watch; anyone else refused is kept out.
  const why = await admissible(l.board_id, userId, role);
  if (why === "a guest in the board's org can only watch") role = "watcher";
  else if (why) return null;
  const changed = await sql.begin((tx) => grant(tx, l.board_id, userId, role, l.id));
  if (changed) await emit(`board:${l.board_id}`, "board.members", userId, { joined: userId, via: "link" });
  const [m] = await sql`select role from board_members where board_id = ${l.board_id} and user_id = ${userId}`;
  return { board: { id: l.board_id, title: l.title }, role: m.role as Role };
}
