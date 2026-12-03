// Typed realtime events. Every event has an id (its order) and a time, is stored, and is
// published to its room so connected clients receive it.
import { sql } from "./db";

export const EVENT_TYPES = ["session.state", "timeline.entry", "chat.message", "presence", "notification", "board.mode", "session.watchers", "question", "board.brief", "board.settings", "board.members", "board.links", "session.spec", "session.context", "session.privacy", "session.updated", "board.sections", "session.artifact", "session.design", "org.members", "agent.paired", "agent.unpaired", "agent.presence", "agent.brief", "agent.session", "agent.conversation"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type BwEvent = { id: string; room: string; type: EventType; actor: string; data: unknown; at: string };

type Publisher = (room: string, message: string) => void;
const publishers = new Set<Publisher>();
// Each running server registers how to publish to its sockets; the returned function removes it.
export const addPublisher = (p: Publisher) => (publishers.add(p), () => publishers.delete(p));

export async function emit(room: string, type: EventType, actor: string, data: unknown): Promise<BwEvent> {
  const [r] = await sql`insert into events (room, type, actor, data) values (${room}, ${type}, ${actor}, ${data}) returning id, at`;
  const ev: BwEvent = { id: String(r.id), room, type, actor, data, at: new Date(r.at).toISOString() };
  const msg = JSON.stringify({ op: "event", ...ev });
  for (const p of publishers) try { p(room, msg); } catch {}
  return ev;
}

export async function eventsSince(room: string, since: string): Promise<BwEvent[]> {
  const rows = await sql`select id, room, type, actor, data, at from events where room = ${room} and id > ${since} order by id`;
  return rows.map((r: any) => ({ id: String(r.id), room: r.room, type: r.type, actor: r.actor, data: r.data, at: new Date(r.at).toISOString() }));
}
