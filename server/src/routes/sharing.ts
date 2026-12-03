// Routes for S-11: groups, invites, members and share links.
import { boardRole } from "../access";
import { body, err, json } from "../http";
import * as s from "../sharing";
import type { Principal } from "../tokens";

// Only the owner opens a board up or closes it. Members and watchers get 403, others 404.
async function ownerOnly(p: Principal, boardId: string): Promise<Response | null> {
  if (p.kind !== "user") return err(404, "no such board");
  const role = await boardRole(p.userId, boardId);
  if (!role) return err(404, "no such board");
  return role === "owner" ? null : err(403, "only the board's owner manages who can open it");
}
const userOnly = (p: Principal) => (p.kind === "user" ? null : err(403, "agents cannot do this"));

export async function listGroups(p: Principal) {
  return userOnly(p) ?? json({ groups: await s.groupsOf(p.userId) });
}

export async function createGroup(req: Request, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const { name, logins } = await body<{ name?: string; logins?: string[] }>(req);
  const n = String(name ?? "").trim().slice(0, 80);
  if (!n) return err(400, "a group needs a name");
  if (!Array.isArray(logins)) return err(400, "logins must be a list");
  const r = await s.createGroup(p.userId, n, [...new Set(logins.map(String))]);
  return "error" in r ? err(400, r.error!) : json(r, 201);
}

export async function invite(req: Request, id: string, p: Principal) {
  const no = await ownerOnly(p, id);
  if (no) return no;
  const { login, group, role } = await body<{ login?: string; group?: string; role?: string }>(req);
  const r = role ?? "member";
  if (r !== "member" && r !== "watcher") return err(400, "role must be member or watcher");
  const out = await s.invite(id, p.userId, { login, group }, r);
  return "error" in out ? err(400, out.error!) : json(out);
}

export async function removeMember(id: string, userId: string, p: Principal) {
  const no = await ownerOnly(p, id);
  if (no) return no;
  return (await s.removeMember(id, p.userId, userId)) ? json({ removed: userId }) : err(404, "not a member the owner can remove");
}

export async function listLinks(id: string, p: Principal) {
  return (await ownerOnly(p, id)) ?? json({ links: await s.linksOf(id) });
}

export async function createLink(req: Request, id: string, p: Principal) {
  const no = await ownerOnly(p, id);
  if (no) return no;
  const { access } = await body<{ access?: string }>(req);
  if (access !== "watch" && access !== "full") return err(400, "access must be watch or full");
  return json({ link: await s.createLink(id, p.userId, access) }, 201);
}

export async function revokeLink(id: string, linkId: string, p: Principal) {
  const no = await ownerOnly(p, id);
  if (no) return no;
  const r = await s.revokeLink(id, p.userId, linkId);
  return r ? json(r) : err(404, "no such link");
}

export async function previewLink(token: string, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const r = await s.previewLink(token, p.userId);
  return r ? json(r) : err(404, "this link does not open a board");
}

export async function joinLink(token: string, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const r = await s.joinLink(token, p.userId);
  return r ? json(r) : err(404, "this link does not open a board");
}
