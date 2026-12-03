// Notifications (S-27, S-28). Each is stored for its user (or for the agent working a session),
// sent live to the user's own room "user:<id>" (agents get theirs in the session's room), and
// handed to delivery hooks such as push.
import { sql } from "./db";
import { config } from "./config";
import { emit } from "./events";
import { sendPush, subscriptionsOf } from "./push";

export const NOTIFY_KINDS = ["mention", "question", "message", "completed", "agent"] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export type Notification = { id: string; user_id: string; for_agent: boolean; session_id: string | null; kind: NotifyKind; actor: string; title: string; body: string; url: string; created_at: string; read_at: string | null };

type Deliver = (n: Notification) => Promise<void> | void;
const deliverers = new Set<Deliver>();
export const addDeliverer = (d: Deliver) => (deliverers.add(d), () => deliverers.delete(d));

const shape = (r: any): Notification => ({ ...r, id: String(r.id), created_at: new Date(r.created_at).toISOString(), read_at: r.read_at ? new Date(r.read_at).toISOString() : null });

// Which events notify a user (S-28). Everything is on until turned off.
export async function prefsOf(userId: string): Promise<Record<NotifyKind, boolean>> {
  const rows = await sql`select kind, enabled from notification_prefs where user_id = ${userId}`;
  const out = Object.fromEntries(NOTIFY_KINDS.map((k) => [k, true])) as Record<NotifyKind, boolean>;
  for (const r of rows) out[r.kind as NotifyKind] = r.enabled;
  return out;
}

export async function setPrefs(userId: string, prefs: Partial<Record<NotifyKind, boolean>>) {
  for (const k of NOTIFY_KINDS) {
    if (typeof prefs[k] !== "boolean") continue;
    await sql`insert into notification_prefs (user_id, kind, enabled) values (${userId}, ${k}, ${prefs[k]!})
      on conflict (user_id, kind) do update set enabled = excluded.enabled`;
  }
  return prefsOf(userId);
}

// Pushes a user's notification to each browser they turned push on in.
async function push(n: Notification) {
  const subject = process.env.BOARDWORK_VAPID_SUBJECT ?? config.webUrl;
  for (const s of await subscriptionsOf(n.user_id)) await sendPush(s, { id: n.id, kind: n.kind, title: n.title, body: n.body, url: n.url }, subject);
}

// Stores and sends one notification, unless its user turned that kind off.
export async function notify(n: { userId: string; forAgent?: boolean; sessionId: string | null; kind: NotifyKind; actor: string; title: string; body?: string; url?: string }) {
  if (!n.forAgent && !(await prefsOf(n.userId))[n.kind]) return null;
  const [r] = await sql`insert into notifications (user_id, for_agent, session_id, kind, actor, title, body, url)
    values (${n.userId}, ${!!n.forAgent}, ${n.sessionId}, ${n.kind}, ${n.actor}, ${n.title}, ${(n.body ?? "").slice(0, 500)}, ${n.url ?? ""}) returning *`;
  const out = shape(r);
  if (out.for_agent && out.session_id) await emit(`session:${out.session_id}`, "notification", n.actor, out);
  else await emit(`user:${out.user_id}`, "notification", n.actor, out);
  // Delivery runs on its own; a slow push service never holds up the request.
  const deliver = async () => {
    if (!out.for_agent) await push(out);
    for (const d of deliverers) await d(out);
  };
  void deliver().catch((e) => console.error("boardwork: notification delivery failed", e));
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

// Notifies several users at once, each at most once, leaving out `except`.
export async function notifyAll(userIds: string[], n: Omit<Parameters<typeof notify>[0], "userId">, except: string[] = []) {
  for (const id of [...new Set(userIds)].filter((x) => !except.includes(x))) await notify({ ...n, userId: id });
}

// A message on a session notifies its watchers (S-28), except the person who sent it and anyone a
// mention already told.
export async function notifyWatchers(sessionId: string, who: { id: string; login: string; agent: boolean }, body: string, actor: string, except: string[] = []) {
  const { watchersOf } = await import("./watchers");
  const [t] = await sql`select title from sessions where id = ${sessionId}`;
  const from = who.agent ? `@${who.login}'s agent` : `@${who.login}`;
  await notifyAll((await watchersOf(sessionId)).map((w) => w.id), { sessionId, kind: "message", actor, title: `${from} in ${t.title}`, body: body.replace(/\s+/g, " ").slice(0, 200), url: `/session/${sessionId}` },
    [...except, ...(who.agent ? [] : [who.id])]);
}
