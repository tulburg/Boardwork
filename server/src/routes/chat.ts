// S-27 routes: a session's chat, and notifications.
import { sessionAccess } from "../access";
import { markChatRead, messagesOf, peopleOf, post, unreadOf } from "../chat";
import { body, err, json } from "../http";
import { markRead, notificationsOf } from "../notifications";
import { canCommunicate, COMPLETED, isCompleted } from "../privacy";
import type { Principal } from "../tokens";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.userId);

export async function list(id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  const people = (await peopleOf(id)).map((u: any) => ({ id: u.id, login: u.login, name: u.name, avatar_url: u.avatar_url }));
  const can_post = p.kind === "agent" ? (await sessionAccess(p, id)) === "write" : await canCommunicate(p, id);
  return json({ messages: await messagesOf(id), people, can_post, ...(p.kind === "user" ? await unreadOf(id, p.userId) : { last_read: "0", unread: 0 }) });
}

export async function create(req: Request, id: string, p: Principal) {
  const a = await sessionAccess(p, id);
  if (a === "none") return err(404, "no such session");
  const ok = p.kind === "agent" ? a === "write" : p.kind === "user" && (await canCommunicate(p, id));
  if (!ok) return err(403, "you cannot post in this session's chat");
  if (await isCompleted(id)) return err(409, COMPLETED);
  const b = await body<{ body?: string; attachments?: unknown[] }>(req);
  const text = String(b.body ?? "").trim();
  if (!text) return err(400, "a message needs text");
  if (text.length > 8000) return err(413, "the message is too long");
  const attachments = Array.isArray(b.attachments) ? b.attachments.slice(0, 10) : [];
  return json({ message: await post(id, { body: text, attachments, userId: p.userId, byAgent: p.kind === "agent", actor: actorOf(p) }) }, 201);
}

export async function read(req: Request, id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  if (p.kind !== "user") return err(403, "people mark the chat read");
  const { up_to } = await body<{ up_to?: string }>(req);
  if (!/^\d+$/.test(String(up_to ?? ""))) return err(400, "up_to is a message id");
  await markChatRead(id, p.userId, String(up_to));
  return json(await unreadOf(id, p.userId));
}

const whoFor = (p: Principal) => (p.kind === "agent" ? { userId: p.userId, agentSession: p.sessionId } : { userId: p.userId });

export async function notifications(p: Principal) {
  if (p.kind === "drafter") return err(403, "drafting tokens have no notifications");
  return json({ notifications: await notificationsOf(whoFor(p)) });
}

export async function readNotifications(req: Request, p: Principal) {
  if (p.kind === "drafter") return err(403, "drafting tokens have no notifications");
  const { ids } = await body<{ ids?: string[] | "all" }>(req);
  await markRead(whoFor(p), ids === "all" ? "all" : Array.isArray(ids) ? ids.map(String) : []);
  return json({ notifications: await notificationsOf(whoFor(p)) });
}
