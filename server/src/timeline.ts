// A session's timeline (S-16): its reports, steps and todos, decisions and answered questions,
// agent comments, design prompts and the messages people send. A message is a major event: it is
// returned with the agent's first reply nested under it, so the two read as one.
import { sql } from "./db";
import { emit } from "./events";

// Questions are asked through the questions API (S-17), which also blocks the session.
export const AGENT_KINDS = ["report", "step", "todo", "decision", "comment", "reply", "design"] as const;
// Splits are recorded by the split route (S-22).
export const KINDS = [...AGENT_KINDS, "question", "message", "split"] as const;
export type Kind = (typeof KINDS)[number];

export type Who = { id: string; login: string; name: string | null; avatar_url: string | null; agent: boolean };
export type Entry = { id: string; kind: Kind; body: string; data: any; who: Who; created_at: string; reply_to?: string | null; reply?: Entry | null };

// Checks an entry's data for its kind. Returns the cleaned data or an error.
export function checkData(kind: Kind, data: any): { data: any } | { error: string } {
  const d = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  if (kind === "todo") {
    if (!Array.isArray(d.items) || !d.items.length) return { error: "a todo entry needs items: [{ text, done }]" };
    return { data: { items: d.items.slice(0, 50).map((i: any) => ({ text: String(i?.text ?? "").slice(0, 300), done: !!i?.done })) } };
  }
  if (kind === "step") return { data: { done: d.done !== false } };
  if (kind === "design") {
    const url = String(d.url ?? "");
    if (!/^https?:\/\//i.test(url)) return { error: "a design entry needs an http(s) url to view the design" };
    return { data: { url, title: String(d.title ?? "").slice(0, 200) } };
  }
  if (kind === "question") {
    return { data: { answer: d.answer == null ? null : String(d.answer).slice(0, 4000), answered_by: d.answered_by == null ? null : String(d.answered_by), decision: !!d.decision } };
  }
  return { data: {} };
}

const row = (r: any): Entry => ({
  id: r.id, kind: r.kind, body: r.body, data: r.data, created_at: r.created_at, reply_to: r.reply_to,
  who: { id: r.author_id, login: r.login, name: r.name, avatar_url: r.avatar_url, agent: r.by_agent },
});

async function rows(sessionId: string, id?: string) {
  return sql`select e.id::text, e.kind, e.body, e.data, e.reply_to::text, e.created_at, e.author_id, e.by_agent, u.login, u.name, u.avatar_url
    from timeline_entries e join users u on u.id = e.author_id
    where e.session_id = ${sessionId} and (${id ?? null}::bigint is null or e.id = ${id ?? null}::bigint) order by e.id`;
}

// In order. Each message carries its first reply; that reply is not listed again on its own.
export async function timelineOf(sessionId: string): Promise<Entry[]> {
  const all: Entry[] = (await rows(sessionId)).map(row);
  const firstReply = new Map<string, Entry>();
  for (const e of all) if (e.kind === "reply" && e.reply_to && !firstReply.has(e.reply_to)) firstReply.set(e.reply_to, e);
  const nested = new Set([...firstReply.values()].map((e) => e.id));
  return all.filter((e) => !nested.has(e.id)).map((e) => (e.kind === "message" ? { ...e, reply: firstReply.get(e.id) ?? null } : e));
}

export async function addEntry(sessionId: string, e: { kind: Kind; body: string; data: any; authorId: string; byAgent: boolean; replyTo?: string | null; actor: string }) {
  const [r] = await sql`insert into timeline_entries (session_id, kind, author_id, by_agent, body, data, reply_to)
    values (${sessionId}, ${e.kind}, ${e.authorId}, ${e.byAgent}, ${e.body}, ${e.data}, ${e.replyTo ?? null}) returning id::text`;
  const [full] = (await rows(sessionId, r.id)).map(row);
  await emit(`session:${sessionId}`, "timeline.entry", e.actor, full);
  // S-15: board cards show a session's steps live.
  if (e.kind === "step" || e.kind === "todo") {
    const [s] = await sql`select board_id from sessions where id = ${sessionId}`;
    if (s) await emit(`board:${s.board_id}`, "session.updated", e.actor, { session: sessionId, steps: true });
  }
  if (e.kind === "message" || e.kind === "reply") await (await import("./notifications")).notifyWatchers(sessionId, full!.who, e.body, e.actor);
  // S-31: people talking on a drafted session reach the drafting agent.
  if ((e.kind === "message" || e.kind === "reply") && !e.byAgent) await (await import("./personal")).draftNews(sessionId, e.actor);
  return full!;
}

export async function messageIn(sessionId: string, id: string) {
  if (!/^\d+$/.test(id)) return false;
  const [m] = await sql`select 1 from timeline_entries where id = ${id}::bigint and session_id = ${sessionId} and kind = 'message'`;
  return !!m;
}

// Merges new data into an entry (a question being answered) and sends the updated entry live.
export async function updateEntryData(sessionId: string, id: string, data: object, actor: string) {
  await sql`update timeline_entries set data = data || ${data} where id = ${id}::bigint and session_id = ${sessionId}`;
  const [full] = (await rows(sessionId, id)).map(row);
  if (full) await emit(`session:${sessionId}`, "timeline.entry", actor, full);
  return full ?? null;
}
