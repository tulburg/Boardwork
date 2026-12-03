// Routes for orgs, their members and groups (S-23), and for suspending and blocking people on a
// board or a session.
import { boardRole, sessionAccess } from "../access";
import { sql } from "../db";
import { emit } from "../events";
import { body, err, json } from "../http";
import * as o from "../orgs";
import { canManage } from "../privacy";
import type { Principal } from "../tokens";
import { unwatch } from "../watchers";
import * as rbk from "../rulebook";

const userOnly = (p: Principal) => (p.kind === "user" ? null : err(403, "agents do not manage people"));

async function member(p: Principal, orgId: string): Promise<Response | null> {
  const no = userOnly(p);
  if (no) return no;
  return (await o.orgRole(p.userId, orgId)) ? null : err(404, "no such org");
}

async function manager(p: Principal, orgId: string): Promise<Response | null> {
  const no = await member(p, orgId);
  if (no) return no;
  return (await o.can(p.userId, orgId, "members.manage")) ? null : err(403, "your role does not manage this org's members");
}

export async function list(p: Principal) {
  return userOnly(p) ?? json({ orgs: await o.orgsOf(p.userId) });
}

export async function create(req: Request, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const { name } = await body<{ name?: string }>(req);
  const n = String(name ?? "").trim().slice(0, 80);
  if (!n) return err(400, "an org needs a name");
  return json({ org: await o.createOrg(p.userId, n) }, 201);
}

export async function one(id: string, p: Principal) {
  const no = await member(p, id);
  if (no) return no;
  const role = (await o.orgRole(p.userId, id))!;
  return json({ ...(await o.orgDetail(id)), role, permissions: o.ROLE_PERMISSIONS[role], roles: o.ROLE_PERMISSIONS, permission_names: o.PERMISSIONS });
}

export async function invite(req: Request, id: string, p: Principal) {
  const no = await manager(p, id);
  if (no) return no;
  const { login, role } = await body<{ login?: string; role?: string }>(req);
  const r = (role ?? "member") as o.OrgRole;
  if (!o.ROLES.includes(r)) return err(400, `role must be one of ${o.ROLES.join(", ")}`);
  if (!login) return err(400, "invite a login");
  const out = await o.invite(id, p.userId, String(login), r);
  return "error" in out ? err(out.status!, out.error!) : json(await o.orgDetail(id), 201);
}

// Role and status. Suspending or blocking ends the member's live connections and agent tokens.
export async function update(req: Request, id: string, userId: string, p: Principal) {
  const no = await manager(p, id);
  if (no) return no;
  const { role, status } = await body<{ role?: string; status?: string }>(req);
  if (role !== undefined && !o.ROLES.includes(role as o.OrgRole)) return err(400, `role must be one of ${o.ROLES.join(", ")}`);
  if (status !== undefined && !o.STATUSES.includes(status as o.OrgStatus)) return err(400, `status must be one of ${o.STATUSES.join(", ")}`);
  if (role === undefined && status === undefined) return err(400, "change role or status");
  const out = await o.update(id, p.userId, userId, { role: role as o.OrgRole | undefined, status: status as o.OrgStatus | undefined });
  if ("error" in out) return err(out.status!, out.error!);
  const cut = out.cut || out.lostAgents ? await o.cutOff(userId, { orgId: id }) : null;
  return json({ ...(await o.orgDetail(id)), cut });
}

export async function remove(id: string, userId: string, p: Principal) {
  const no = await manager(p, id);
  if (no) return no;
  if (userId === p.userId) return err(400, "you cannot remove yourself");
  const cut = await o.cutOff(userId, { orgId: id });
  const out = await o.remove(id, p.userId, userId);
  return "error" in out ? err(out.status!, out.error!) : json({ ...(await o.orgDetail(id)), cut });
}

export async function createGroup(req: Request, id: string, p: Principal) {
  const no = await manager(p, id);
  if (no) return no;
  const { name, logins } = await body<{ name?: string; logins?: string[] }>(req);
  const n = String(name ?? "").trim().slice(0, 80);
  if (!n) return err(400, "a group needs a name");
  if (!Array.isArray(logins)) return err(400, "logins must be a list");
  const r = await o.createGroup(id, p.userId, n, [...new Set(logins.map(String))]);
  return "error" in r ? err(400, r.error!) : json(r, 201);
}

// A board's owner, or a manager of its org, suspends, restores or blocks a member of the board.
async function boardManager(p: Principal, boardId: string): Promise<Response | null> {
  const no = userOnly(p);
  if (no) return no;
  const role = await boardRole(p.userId, boardId);
  if (!role) return err(404, "no such board");
  if (role === "owner") return null;
  const org = await o.boardOrg(boardId);
  return org && (await o.can(p.userId, org, "members.manage")) ? null : err(403, "only the board's owner or an org admin does this");
}

export async function setBoardStatus(req: Request, boardId: string, userId: string, p: Principal) {
  const no = await boardManager(p, boardId);
  if (no) return no;
  const { status } = await body<{ status?: string }>(req);
  if (status !== "active" && status !== "suspended") return err(400, "status must be active or suspended");
  if (userId === p.userId) return err(400, "you cannot suspend yourself");
  const [m] = await sql`update board_members set status = ${status} where board_id = ${boardId} and user_id = ${userId} and role <> 'owner' returning user_id`;
  if (!m) return err(404, "not a member the owner can suspend");
  const cut = status === "suspended" ? await o.cutOff(userId, { boardId }) : null;
  await emit(`board:${boardId}`, "board.members", p.userId, { changed: userId, status });
  return json({ user: userId, status, cut });
}

// Blocking removes the member and keeps them out: no invite or share link lets them back in.
export async function block(boardId: string, userId: string, p: Principal) {
  const no = await boardManager(p, boardId);
  if (no) return no;
  if (userId === p.userId) return err(400, "you cannot block yourself");
  const [owner] = await sql`select 1 from board_members where board_id = ${boardId} and user_id = ${userId} and role = 'owner'`;
  if (owner) return err(403, "the board's owner cannot be blocked");
  const [u] = await sql`select 1 from users where id = ${userId}`;
  if (!u) return err(404, "no such user");
  await sql`insert into board_blocks (board_id, user_id, blocked_by) values (${boardId}, ${userId}, ${p.userId}) on conflict do nothing`;
  await sql`delete from board_members where board_id = ${boardId} and user_id = ${userId}`;
  const cut = await o.cutOff(userId, { boardId });
  await emit(`board:${boardId}`, "board.members", p.userId, { blocked: userId });
  return json({ blocked: userId, cut });
}

export async function unblock(boardId: string, userId: string, p: Principal) {
  const no = await boardManager(p, boardId);
  if (no) return no;
  const r = await sql`delete from board_blocks where board_id = ${boardId} and user_id = ${userId} returning user_id`;
  return r.length ? json({ unblocked: userId }) : err(404, "not blocked");
}

export async function boardBlocks(boardId: string, p: Principal) {
  const no = await boardManager(p, boardId);
  if (no) return no;
  return json({ blocked: await sql`select u.id, u.login, u.name, u.avatar_url, k.created_at from board_blocks k join users u on u.id = k.user_id where k.board_id = ${boardId} order by k.created_at` });
}

// The session's author or the board's owner blocks someone from watching the session.
async function sessionManager(p: Principal, sessionId: string): Promise<Response | null> {
  const no = userOnly(p);
  if (no) return no;
  if ((await sessionAccess(p, sessionId)) === "none") return err(404, "no such session");
  return (await canManage(p, sessionId)) ? null : err(403, "only the session's author or the board's owner does this");
}

export async function blockWatcher(sessionId: string, userId: string, p: Principal) {
  const no = await sessionManager(p, sessionId);
  if (no) return no;
  if (userId === p.userId) return err(400, "you cannot block yourself");
  const [u] = await sql`select 1 from users where id = ${userId}`;
  if (!u) return err(404, "no such user");
  await sql`insert into session_blocks (session_id, user_id, blocked_by) values (${sessionId}, ${userId}, ${p.userId}) on conflict do nothing`;
  const watchers = await unwatch(sessionId, userId);
  return json({ blocked: userId, watchers });
}

export async function unblockWatcher(sessionId: string, userId: string, p: Principal) {
  const no = await sessionManager(p, sessionId);
  if (no) return no;
  const r = await sql`delete from session_blocks where session_id = ${sessionId} and user_id = ${userId} returning user_id`;
  return r.length ? json({ unblocked: userId }) : err(404, "not blocked");
}

export async function sessionBlocks(sessionId: string, p: Principal) {
  const no = await sessionManager(p, sessionId);
  if (no) return no;
  return json({ blocked: await sql`select u.id, u.login, u.name, u.avatar_url from session_blocks k join users u on u.id = k.user_id where k.session_id = ${sessionId} order by k.created_at` });
}

// S-24: the org's rulebook. Everyone active in the org reads it; only a superadmin edits it.
export async function getRulebook(id: string, p: Principal) {
  const no = await member(p, id);
  if (no) return no;
  return json({
    ...(await rbk.rulebookOf(id)), can_edit: await o.can(p.userId, id, "rules.edit"),
    agent_ops: rbk.AGENT_OPS, session_creators: rbk.SESSION_CREATORS, default: rbk.DEFAULT_RULEBOOK,
  });
}

export async function putRulebook(req: Request, id: string, p: Principal) {
  const no = await member(p, id);
  if (no) return no;
  if (!(await o.can(p.userId, id, "rules.edit"))) return err(403, "only a superadmin edits the rulebook");
  const v = await rbk.validate(id, (await body<{ rulebook?: unknown }>(req)).rulebook);
  if ("error" in v) return err(400, v.error);
  const saved = await rbk.saveRulebook(id, v.rulebook, p.userId);
  for (const b of await sql`select id from boards where org_id = ${id}`) await emit(`board:${b.id}`, "board.settings", p.userId, { rulebook: saved.version });
  return json({ ...saved, can_edit: true, agent_ops: rbk.AGENT_OPS, session_creators: rbk.SESSION_CREATORS, default: rbk.DEFAULT_RULEBOOK });
}
