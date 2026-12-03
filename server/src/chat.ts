// A session's chat (S-27): for every person and agent in the session. People and the session's
// agent post; @login mentions a person in the session and @agent its agent, and each mention
// notifies. Unread counts come from each user's read mark.
import { sql } from "./db";
import { emit } from "./events";
import { notify, notifyWatchers } from "./notifications";

export type Mention = { kind: "user"; id: string; login: string } | { kind: "agent" };
export type ChatMessage = { id: string; body: string; mentions: Mention[]; attachments: unknown[]; created_at: string; who: { id: string; login: string; name: string | null; avatar_url: string | null; agent: boolean } };

const row = (r: any): ChatMessage => ({
  id: String(r.id), body: r.body, mentions: r.mentions, attachments: r.attachments, created_at: new Date(r.created_at).toISOString(),
  who: { id: r.author_id, login: r.login, name: r.name, avatar_url: r.avatar_url, agent: r.by_agent },
});

// Who can be mentioned: the board's people and anyone the session was shared with.
export async function peopleOf(sessionId: string) {
  return sql`select u.id, u.login, u.name, u.avatar_url from users u where u.id in (
      select m.user_id from board_members m join sessions s on s.board_id = m.board_id where s.id = ${sessionId}
      union select a.user_id from session_access a where a.session_id = ${sessionId})
    order by u.login`;
}

export async function mentionsIn(sessionId: string, body: string): Promise<Mention[]> {
  const handles = [...new Set([...body.matchAll(/(^|[^\w`/])@([\w-]+)/g)].map((m) => m[2]!.toLowerCase()))];
  if (!handles.length) return [];
  const people = await peopleOf(sessionId);
  const out: Mention[] = [];
  for (const h of handles) {
    if (h === "agent") out.push({ kind: "agent" });
    const p = people.find((x: any) => x.login.toLowerCase() === h);
    if (p) out.push({ kind: "user", id: p.id, login: p.login });
  }
  return out;
}

export async function messagesOf(sessionId: string, limit = 200): Promise<ChatMessage[]> {
  const rows = await sql`select * from (select c.*, u.login, u.name, u.avatar_url from chat_messages c join users u on u.id = c.author_id
    where c.session_id = ${sessionId} order by c.id desc limit ${limit}) x order by id`;
  return rows.map(row);
}

export async function unreadOf(sessionId: string, userId: string) {
  const [r] = await sql`select coalesce((select last_read from chat_reads where session_id = ${sessionId} and user_id = ${userId}), 0)::text as last_read,
    (select count(*)::int from chat_messages c where c.session_id = ${sessionId} and c.id > coalesce((select last_read from chat_reads where session_id = ${sessionId} and user_id = ${userId}), 0)
      and not (c.author_id = ${userId} and not c.by_agent)) as unread`;
  return { last_read: r.last_read as string, unread: r.unread as number };
}

export async function markChatRead(sessionId: string, userId: string, upTo: string) {
  await sql`insert into chat_reads (session_id, user_id, last_read) values (${sessionId}, ${userId}, ${upTo}::bigint)
    on conflict (session_id, user_id) do update set last_read = greatest(chat_reads.last_read, excluded.last_read)`;
}

export async function post(sessionId: string, m: { body: string; attachments: unknown[]; userId: string; byAgent: boolean; actor: string }) {
  const mentions = await mentionsIn(sessionId, m.body);
  const [r] = await sql`insert into chat_messages (session_id, author_id, by_agent, body, mentions, attachments)
    values (${sessionId}, ${m.userId}, ${m.byAgent}, ${m.body}, ${mentions}, ${m.attachments}) returning id`;
  const [full] = (await sql`select c.*, u.login, u.name, u.avatar_url from chat_messages c join users u on u.id = c.author_id where c.id = ${r.id}`).map(row);
  if (!m.byAgent) await markChatRead(sessionId, m.userId, full!.id);
  // D-23: people's chat reaches the agent drafting or building the session, over its live connection.
  if (!m.byAgent) await (await import("./personal")).draftNews(sessionId, m.actor);
  await emit(`session:${sessionId}`, "chat.message", m.actor, { message: full });
  const [s] = await sql`select title, author_id, assignee_id from sessions where id = ${sessionId}`;
  const from = m.byAgent ? `@${full!.who.login}'s agent` : `@${full!.who.login}`;
  const excerpt = m.body.replace(/\s+/g, " ").slice(0, 200);
  for (const x of mentions) {
    if (x.kind === "agent") {
      if (!m.byAgent) await notify({ userId: s.assignee_id ?? s.author_id, forAgent: true, sessionId, kind: "mention", actor: m.actor, title: `${from} mentioned the agent in ${s.title}`, body: excerpt, url: `/session/${sessionId}` });
    } else if (x.id !== m.userId || m.byAgent) {
      await notify({ userId: x.id, sessionId, kind: "mention", actor: m.actor, title: `${from} mentioned you in ${s.title}`, body: excerpt, url: `/session/${sessionId}` });
    }
  }
  await notifyWatchers(sessionId, full!.who, m.body, m.actor, mentions.flatMap((x) => (x.kind === "user" ? [x.id] : [])));
  return full!;
}
