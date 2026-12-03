// Routes for S-19: watching sessions.
import { sessionAccess } from "../access";
import { err, json } from "../http";
import type { Principal } from "../tokens";
import * as w from "../watchers";

async function check(id: string, p: Principal): Promise<Response | null> {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  if (p.kind !== "user") return err(403, "agents do not watch sessions");
  if (await w.blockedFrom(p.userId, id)) return err(403, "you are blocked from watching this session");
  return (await w.canWatch(p.userId, id)) ? null : err(403, "only members invited to the board watch its sessions");
}

export async function watch(id: string, p: Principal) {
  return (await check(id, p)) ?? json({ watching: true, watchers: await w.watch(id, p.userId) });
}

export async function unwatch(id: string, p: Principal) {
  return (await check(id, p)) ?? json({ watching: false, watchers: await w.unwatch(id, p.userId) });
}

export async function list(id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  return json({ watchers: await w.watchersOf(id) });
}

export async function workspace(p: Principal) {
  if (p.kind !== "user") return err(403, "agents have no workspace");
  return json({ sessions: await w.workspaceOf(p.userId) });
}
