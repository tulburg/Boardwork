// Notifications (S-27, S-28). Each is stored for its user (or for the agent working a session),
// sent live to the user's own room "user:<id>" (agents get theirs in the session's room), and
// handed to delivery hooks such as push.
import { sql } from "./db";
import { emit } from "./events";

export const NOTIFY_KINDS = ["mention", "question", "message", "completed"] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export type Notification = { id: string; user_id: string; for_agent: boolean; session_id: string | null; kind: NotifyKind; actor: string; title: string; body: string; url: string; created_at: string; read_at: string | null };

type Deliver = (n: Notification) => Promise<void> | void;
const deliverers = new Set<Deliver>();
export const addDeliverer = (d: Deliver) => (deliverers.add(d), () => deliverers.delete(d));

const shape = (r: any): Notification => ({ ...r, id: String(r.id), created_at: new Date(r.created_at).toISOString(), read_at: r.read_at ? new Date(r.read_at).toISOString() : null });

export async function notify(n: { userId: string; forAgent?: boolean; sessionId: string | null; kind: NotifyKind; actor: string; title: string; body?: string; url?: string }) {
  const [r] = await sql`insert into notifications (user_id, for_agent, session_id, kind, actor, title, body, url)
    values (${n.userId}, ${!!n.forAgent}, ${n.sessionId}, ${n.kind}, ${n.actor}, ${n.title}, ${(n.body ?? "").slice(0, 500)}, ${n.url ?? ""}) returning *`;
  const out = shape(r);
  if (out.for_agent && out.session_id) await emit(`session:${out.session_id}`, "notification", n.actor, out);
  else await emit(`user:${out.user_id}`, "notification", n.actor, out);
  for (const d of deliverers) { try { await d(out); } catch (e) { console.error("boardwork: notification delivery failed", e); } }
  return out;
}

export async function notificationsOf(who: { userId: string; agentSession?: string }, limit = 50) {
  const rows = who.agentSession
    ? await sql`select * from notifications where for_agent and session_id = ${who.agentSession} order by id desc limit ${limit}`
    : await sql`select * from notifications where user_id = ${who.userId} and not for_agent order by id desc limit ${limit}`;
  return rows.map(shape);
}

export async function markRead(who: { userId: string; agentSession?: string }, ids: string[] | "all") {
  const all = ids === "all";
  const list = all ? [] : ids.filter((i) => /^\d+$/.test(i));
  if (who.agentSession) await sql`update notifications set read_at = now() where for_agent and session_id = ${who.agentSession} and read_at is null and (${all} or id::text in ${sql(list.length ? list : ["0"])})`;
  else await sql`update notifications set read_at = now() where user_id = ${who.userId} and not for_agent and read_at is null and (${all} or id::text in ${sql(list.length ? list : ["0"])})`;
}
