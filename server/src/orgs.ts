// Orgs, roles and member status (S-23, decision D-16). An org owns its boards, users and groups.
// A role is a named set of permissions; every check asks for a permission, not a role.
import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { emit } from "./events";

export const ROLES = ["superadmin", "admin", "member", "guest"] as const;
export type OrgRole = (typeof ROLES)[number];
export const STATUSES = ["active", "suspended", "blocked"] as const;
export type OrgStatus = (typeof STATUSES)[number];

export const PERMISSIONS = {
  "boards.create": "Start boards in the org",
  "agents.use": "Run agents and invite them to sessions",
  "members.manage": "Invite people, make groups, and suspend, block or remove members",
  "roles.manage": "Give people the admin and superadmin roles",
  "rules.edit": "Edit the org's rulebook",
} as const;
export type Permission = keyof typeof PERMISSIONS;

export const ROLE_PERMISSIONS: Record<OrgRole, Permission[]> = {
  superadmin: ["boards.create", "agents.use", "members.manage", "roles.manage", "rules.edit"],
  admin: ["boards.create", "agents.use", "members.manage"],
  member: ["boards.create", "agents.use"],
  guest: [],
};
const RANK: Record<OrgRole, number> = { guest: 0, member: 1, admin: 2, superadmin: 3 };

const newId = (p: string) => `${p}_${randomBytes(9).toString("base64url")}`;

// An active member's role, or null when not a member, suspended or blocked.
export async function orgRole(userId: string, orgId: string): Promise<OrgRole | null> {
  const [m] = await sql`select role from org_members where org_id = ${orgId} and user_id = ${userId} and status = 'active'`;
  return (m?.role as OrgRole) ?? null;
}

export async function can(userId: string, orgId: string, perm: Permission): Promise<boolean> {
  const r = await orgRole(userId, orgId);
  return !!r && ROLE_PERMISSIONS[r].includes(perm);
}

export async function boardOrg(boardId: string): Promise<string | null> {
  const [b] = await sql`select org_id from boards where id = ${boardId}`;
  return b?.org_id ?? null;
}

// May this user run agents on this board? Personal boards: yes. Org boards: the agents permission.
export async function agentsAllowed(userId: string, boardId: string): Promise<boolean> {
  const org = await boardOrg(boardId);
  return !org || (await can(userId, org, "agents.use"));
}

export async function createOrg(userId: string, name: string) {
  const id = newId("org");
  await sql.begin(async (tx) => {
    await tx`insert into orgs (id, name, created_by) values (${id}, ${name}, ${userId})`;
    await tx`insert into org_members (org_id, user_id, role) values (${id}, ${userId}, 'superadmin')`;
  });
  return (await orgsOf(userId)).find((o: any) => o.id === id)!;
}

export async function orgsOf(userId: string) {
  return sql`select o.id, o.name, m.role, m.status,
      (select count(*)::int from org_members x where x.org_id = o.id) as members,
      (select count(*)::int from boards b where b.org_id = o.id) as boards
    from orgs o join org_members m on m.org_id = o.id and m.user_id = ${userId}
    where m.status <> 'blocked' order by o.name`;
}

export async function orgDetail(orgId: string) {
  const [o] = await sql`select id, name, created_at from orgs where id = ${orgId}`;
  if (!o) return null;
  const members = await sql`select u.id, u.login, u.name, u.avatar_url, m.role, m.status, m.added_at
    from org_members m join users u on u.id = m.user_id where m.org_id = ${orgId}
    order by case m.role when 'superadmin' then 0 when 'admin' then 1 when 'member' then 2 else 3 end, u.login`;
  const groups = await sql`select g.id, g.name, coalesce(array_agg(u.login order by u.login) filter (where u.id is not null), '{}') as members
    from user_groups g left join user_group_members gm on gm.group_id = g.id left join users u on u.id = gm.user_id
    where g.org_id = ${orgId} group by g.id order by g.name`;
  return { org: o, members, groups };
}

// Only someone who may manage roles hands out admin or superadmin, or changes an admin's.
function mayGrant(actorRole: OrgRole, role: OrgRole) {
  return RANK[role] < RANK.admin || ROLE_PERMISSIONS[actorRole].includes("roles.manage");
}

export async function invite(orgId: string, actor: string, login: string, role: OrgRole) {
  const actorRole = (await orgRole(actor, orgId))!;
  if (!mayGrant(actorRole, role)) return { error: "only a superadmin gives the admin or superadmin role", status: 403 };
  const [u] = await sql`select id from users where login = ${login}`;
  if (!u) return { error: `no Boardwork user ${login}`, status: 400 };
  const [m] = await sql`select status from org_members where org_id = ${orgId} and user_id = ${u.id}`;
  if (m?.status === "blocked") return { error: `${login} is blocked from this org; unblock them first`, status: 409 };
  if (m) return { error: `${login} is already in this org`, status: 409 };
  await sql`insert into org_members (org_id, user_id, role, invited_by) values (${orgId}, ${u.id}, ${role}, ${actor})`;
  await emit(`org:${orgId}`, "org.members", actor, { added: u.id });
  return { user: u.id };
}

const superadmins = async (orgId: string) =>
  (await sql`select count(*)::int as n from org_members where org_id = ${orgId} and role = 'superadmin' and status = 'active'`)[0].n as number;

// Changes a member's role or status. Returns an error, or what changed for the caller to act on.
export async function update(orgId: string, actor: string, userId: string, change: { role?: OrgRole; status?: OrgStatus }) {
  const actorRole = (await orgRole(actor, orgId))!;
  const [m] = await sql`select role, status from org_members where org_id = ${orgId} and user_id = ${userId}`;
  if (!m) return { error: "not a member of this org", status: 404 };
  if (!mayGrant(actorRole, m.role) || (change.role && !mayGrant(actorRole, change.role))) return { error: "only a superadmin changes admins and superadmins", status: 403 };
  if (userId === actor && change.status && change.status !== "active") return { error: "you cannot suspend or block yourself", status: 400 };
  const role = change.role ?? m.role, status = change.status ?? m.status;
  if (m.role === "superadmin" && m.status === "active" && (role !== "superadmin" || status !== "active") && (await superadmins(orgId)) <= 1) {
    return { error: "an org keeps at least one active superadmin", status: 409 };
  }
  await sql`update org_members set role = ${role}, status = ${status} where org_id = ${orgId} and user_id = ${userId}`;
  await emit(`org:${orgId}`, "org.members", actor, { changed: userId, role, status });
  const lostAgents = ROLE_PERMISSIONS[m.role as OrgRole].includes("agents.use") && !ROLE_PERMISSIONS[role as OrgRole].includes("agents.use");
  return { role, status, cut: status !== "active" && m.status === "active", lostAgents };
}

export async function remove(orgId: string, actor: string, userId: string) {
  const actorRole = (await orgRole(actor, orgId))!;
  const [m] = await sql`select role, status from org_members where org_id = ${orgId} and user_id = ${userId}`;
  if (!m) return { error: "not a member of this org", status: 404 };
  if (!mayGrant(actorRole, m.role)) return { error: "only a superadmin removes admins and superadmins", status: 403 };
  if (m.role === "superadmin" && m.status === "active" && (await superadmins(orgId)) <= 1) return { error: "an org keeps at least one active superadmin", status: 409 };
  // Leaving the org leaves its boards and groups. Board owners hand their boards to the remover.
  await sql.begin(async (tx) => {
    const owned = await tx`update boards set owner_id = ${actor} where org_id = ${orgId} and owner_id = ${userId} returning id`;
    for (const b of owned) {
      await tx`insert into board_members (board_id, user_id, role) values (${b.id}, ${actor}, 'owner')
        on conflict (board_id, user_id) do update set role = 'owner', status = 'active', via_link = null`;
    }
    await tx`delete from board_members where user_id = ${userId} and board_id in (select id from boards where org_id = ${orgId})`;
    await tx`delete from user_group_members where user_id = ${userId} and group_id in (select id from user_groups where org_id = ${orgId})`;
    await tx`delete from org_members where org_id = ${orgId} and user_id = ${userId}`;
  });
  await emit(`org:${orgId}`, "org.members", actor, { removed: userId });
  return { removed: userId };
}

export async function createGroup(orgId: string, actor: string, name: string, logins: string[]) {
  const users = logins.length ? await sql`select u.id, u.login from users u join org_members m on m.user_id = u.id and m.org_id = ${orgId}
    where u.login in ${sql(logins)} and m.status = 'active'` : [];
  const missing = logins.filter((l) => !users.some((u: any) => u.login === l));
  if (missing.length) return { error: `not active in this org: ${missing.join(", ")}` };
  const id = newId("grp");
  await sql.begin(async (tx) => {
    await tx`insert into user_groups (id, name, owner_id, org_id) values (${id}, ${name}, ${actor}, ${orgId})`;
    for (const u of users) await tx`insert into user_group_members (group_id, user_id) values (${id}, ${u.id}) on conflict do nothing`;
  });
  return { group: { id, name, members: users.map((u: any) => u.login) } };
}

// Takes a user out of live work: closes their sockets and their agents', and revokes their agent
// and drafting tokens on the given boards (all of an org's boards, or one board).
export async function cutOff(userId: string, where: { orgId: string } | { boardId: string }) {
  const ids: string[] = "orgId" in where ? (await sql`select id from boards where org_id = ${where.orgId}`).map((b: any) => b.id) : [where.boardId];
  let revoked = 0;
  for (const b of ids) {
    const r = await sql`update tokens set revoked_at = now()
      where user_id = ${userId} and revoked_at is null and kind in ('agent', 'drafter')
        and (session_id in (select id from sessions where board_id = ${b}) or board_id = ${b})
      returning id`;
    revoked += r.length;
  }
  const { disconnect } = await import("./realtime");
  return { revoked, closed: disconnect(userId) };
}
