// Routes for S-18: session privacy, permits and session share links.
import { sessionAccess } from "../access";
import { sql } from "../db";
import { body, err, json } from "../http";
import * as pv from "../privacy";
import type { Principal } from "../tokens";

async function manager(p: Principal, id: string): Promise<Response | null> {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  return (await pv.canManage(p, id)) ? null : err(403, "only the session's author and the board's owner change who can talk to its agent");
}

export async function get(id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  return json({ ...(await pv.privacyOf(id)), permits: await pv.permitsOf(id), can_message: await pv.canCommunicate(p, id), can_manage: await pv.canManage(p, id) });
}

// Privacy changes at any time until the session is completed. null goes back to the board's rule.
export async function setPrivacy(req: Request, id: string, p: Principal) {
  const no = await manager(p, id);
  if (no) return no;
  const { privacy } = await body<{ privacy?: pv.Privacy | null }>(req);
  if (privacy !== null && !pv.PRIVACIES.includes(privacy as pv.Privacy)) return err(400, "privacy must be unrestricted, restricted or null (the board's rule)");
  const [s] = await sql`select state from sessions where id = ${id}`;
  if (s.state === "completed") return err(409, "a completed session's privacy no longer changes");
  return json(await pv.setPrivacy(id, privacy ?? null, p.userId));
}

export async function setPermits(req: Request, id: string, p: Principal) {
  const no = await manager(p, id);
  if (no) return no;
  const { user_ids } = await body<{ user_ids?: string[] }>(req);
  if (!Array.isArray(user_ids)) return err(400, "user_ids must be a list");
  return json({ permits: await pv.setPermits(id, user_ids.map(String).slice(0, 500), p.userId) });
}

export async function listLinks(id: string, p: Principal) {
  return (await manager(p, id)) ?? json({ links: await pv.sessionLinksOf(id) });
}

export async function createLink(req: Request, id: string, p: Principal) {
  const no = await manager(p, id);
  if (no) return no;
  const { access } = await body<{ access?: string }>(req);
  if (access !== "view" && access !== "talk") return err(400, "access must be view or talk");
  return json({ link: await pv.createSessionLink(id, p.userId, access) }, 201);
}

export async function revokeLink(id: string, linkId: string, p: Principal) {
  const no = await manager(p, id);
  if (no) return no;
  const r = await pv.revokeSessionLink(id, linkId, p.userId);
  return r ? json(r) : err(404, "no such link");
}

export async function preview(token: string, p: Principal) {
  if (p.kind !== "user") return err(403, "agents cannot open share links");
  const r = await pv.previewSessionLink(token);
  return r ? json(r) : err(404, "this link does not open a session");
}

export async function join(token: string, p: Principal) {
  if (p.kind !== "user") return err(403, "agents cannot open share links");
  const r = await pv.joinSessionLink(token, p.userId);
  return r ? json(r) : err(404, "this link does not open a session");
}
