// The personal agent: the one agent paired with a user's account. The user and their agent work as a
// pair: every brief the user sends goes to the agent, the agent creates the board's sessions from it,
// and each new brief version goes back to the agent to revise the sessions it affects.
import { config } from "./config";
import { sql } from "./db";
import { emit } from "./events";
import { hashToken, idOf, newToken } from "./tokens";

const PAIRING_MINUTES = 15;
export const pairingUrl = (code: string) => `${config.webUrl}/connect/${code}`;
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export type PersonalAgent = { name: string; connected_at: string; last_seen_at: string | null; listening: boolean };

// S-30: an agent is listening while it holds the socket in its room or a listen request.
// D-25: an agent listens with one blocking call at a time: the call returns the moment work arrives,
// the agent does the work, then listens again. Between two calls it is working, not gone: a grace
// (BOARDWORK_LISTEN_GRACE_MS, 15 minutes by default) keeps it live, and every call it makes in that
// time renews the grace. The user's pages hear when that changes.
const graceMs = () => Number(process.env.BOARDWORK_LISTEN_GRACE_MS ?? 15 * 60_000);
const listeners = new Map<string, number>();
const online = new Set<string>();
const graces = new Map<string, ReturnType<typeof setTimeout>>();
// What each live agent already heard, across its listen calls, so one item is announced once. It is
// forgotten when the agent goes away, so an agent that comes back hears everything still waiting.
const heards = new Map<string, Set<string>>();
export const isListening = (userId: string) => (listeners.get(userId) ?? 0) > 0 || graces.has(userId);
export function heardOf(userId: string) {
  let h = heards.get(userId);
  if (!h) heards.set(userId, (h = new Set()));
  return h;
}

const announce = (userId: string, listening: boolean) => emit(`user:${userId}`, "agent.presence", `agent:personal:${userId}`, { listening });

export function listenStart(userId: string) {
  listeners.set(userId, (listeners.get(userId) ?? 0) + 1);
  const g = graces.get(userId);
  if (g) { clearTimeout(g); graces.delete(userId); }
  if (!online.has(userId)) { online.add(userId); void announce(userId, true); }
}

function startGrace(userId: string) {
  const g = graces.get(userId);
  if (g) clearTimeout(g);
  graces.set(userId, setTimeout(() => {
    graces.delete(userId);
    if ((listeners.get(userId) ?? 0) === 0) {
      heards.delete(userId);
      if (online.delete(userId)) void announce(userId, false);
    }
  }, graceMs()));
}

export function listenStop(userId: string) {
  const n = Math.max(0, (listeners.get(userId) ?? 0) - 1);
  if (n) { listeners.set(userId, n); return; }
  listeners.delete(userId);
  startGrace(userId);
}

// A call from an agent that is between listens (working) renews its grace.
export function stillWorking(userId: string) {
  if ((listeners.get(userId) ?? 0) === 0 && graces.has(userId)) startGrace(userId);
}

// Inbox requests waiting for a brief, woken the moment one is sent.
const waiters = new Map<string, Set<() => void>>();
export function waitForBrief(userId: string, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const set = waiters.get(userId) ?? new Set();
    waiters.set(userId, set);
    const done = () => { clearTimeout(t); set.delete(done); signal?.removeEventListener("abort", done); resolve(); };
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
    set.add(done);
  });
}

// Listener streams (GET /api/agent/listen) stay subscribed; every wake tells them to look again.
const streams = new Map<string, Set<() => void>>();
export function subscribe(userId: string, fn: () => void) {
  const set = streams.get(userId) ?? new Set();
  streams.set(userId, set);
  set.add(fn);
  return () => { set.delete(fn); if (!set.size) streams.delete(userId); };
}

// Whether the agent holds the listen stream right now (rather than polling the inbox).
export const streaming = (userId: string) => (streams.get(userId)?.size ?? 0) > 0;

const wake = (userId: string) => {
  for (const w of [...(waiters.get(userId) ?? [])]) w();
  for (const f of [...(streams.get(userId) ?? [])]) f();
};

// A brief was sent or changed: tell the board owner's agent at once.
export async function briefSent(boardId: string, version: number, actor: string) {
  const [b] = await sql`select b.title, m.user_id from boards b join board_members m on m.board_id = b.id and m.role = 'owner' where b.id = ${boardId}`;
  if (!b) return;
  await emit(`agent:${b.user_id}`, "agent.brief", actor, { board_id: boardId, title: b.title, version });
  wake(b.user_id);
}

// S-31: a session was built by the user (or claimed by their agent): their agent builds it.
export async function sessionAssigned(userId: string, sessionId: string, actor: string) {
  const [s] = await sql`select title, board_id from sessions where id = ${sessionId}`;
  await emit(`agent:${userId}`, "agent.session", actor, { session_id: sessionId, board_id: s.board_id, title: s.title });
  wake(userId);
}

// S-31: someone wrote on a drafted session, or answered its question: the drafting agent (the
// board owner's) hears it.
export async function draftNews(sessionId: string, actor: string) {
  const [s] = await sql`select s.title, s.board_id, s.state, m.user_id from sessions s join board_members m on m.board_id = s.board_id and m.role = 'owner'
    where s.id = ${sessionId}`;
  if (!s) return;
  // A drafted session's news goes to the drafting agent (the board owner's); a session being built
  // goes to the agent building it (D-23).
  const to = s.state === "pending" ? [s.user_id]
    : (await sql`select distinct user_id from tokens where session_id = ${sessionId} and kind = 'agent' and via_personal and revoked_at is null`).map((r: any) => r.user_id);
  for (const u of to) {
    await emit(`agent:${u}`, "agent.conversation", actor, { session_id: sessionId, board_id: s.board_id, title: s.title });
    wake(u);
  }
}

export async function agentOf(userId: string): Promise<PersonalAgent | null> {
  const [a] = await sql`select p.name, p.connected_at, p.last_seen_at from personal_agents p
    join tokens t on t.id = p.token_id and t.revoked_at is null where p.user_id = ${userId}`;
  return a ? { name: a.name, connected_at: iso(a.connected_at)!, last_seen_at: iso(a.last_seen_at), listening: isListening(userId) } : null;
}

// A new one-time link replaces any the user made before and has not used.
export async function startPairing(userId: string) {
  await sql`delete from agent_pairings where user_id = ${userId} and used_at is null`;
  const code = newToken("bwc"), h = hashToken(code);
  const [r] = await sql`insert into agent_pairings (id, hash, user_id, expires_at)
    values (${idOf(h)}, ${h}, ${userId}, now() + make_interval(mins => ${PAIRING_MINUTES})) returning expires_at`;
  return { url: pairingUrl(code), expires_at: iso(r.expires_at)! };
}

export async function livePairing(code: string) {
  const [p] = await sql`select a.user_id, a.expires_at, u.login, u.name from agent_pairings a join users u on u.id = a.user_id
    where a.hash = ${hashToken(code)} and a.used_at is null and a.expires_at > now()`;
  return p ? { userId: p.user_id as string, login: p.login as string, name: (p.name as string | null) ?? null, expires_at: iso(p.expires_at)! } : null;
}

// Uses the link once: the agent gets a token, and replaces the user's previous agent if there was one.
export async function pair(code: string, name: string): Promise<{ token: string; userId: string } | null> {
  const r = await pairTx(code, name);
  if (!r) return null;
  if (r.oldToken) (await import("./realtime")).disconnectToken(r.oldToken, "another agent was paired");
  await emit(`user:${r.userId}`, "agent.paired", `agent:personal:${r.userId}`, { agent: await agentOf(r.userId) });
  return { token: r.token, userId: r.userId };
}

async function pairTx(code: string, name: string): Promise<{ token: string; userId: string; oldToken: string | null } | null> {
  return sql.begin(async (tx) => {
    const [p] = await tx`update agent_pairings set used_at = now()
      where hash = ${hashToken(code)} and used_at is null and expires_at > now() returning user_id`;
    if (!p) return null;
    const userId = p.user_id as string;
    const [old] = await tx`select token_id from personal_agents where user_id = ${userId}`;
    await tx`update tokens set revoked_at = now() where id in (select token_id from personal_agents where user_id = ${userId}) and revoked_at is null`;
    const raw = newToken("bwp"), h = hashToken(raw);
    await tx`insert into tokens (id, hash, kind, user_id, label) values (${idOf(h)}, ${h}, 'personal', ${userId}, ${`personal agent: ${name}`})`;
    await tx`insert into personal_agents (user_id, token_id, name) values (${userId}, ${idOf(h)}, ${name})
      on conflict (user_id) do update set token_id = excluded.token_id, name = excluded.name, connected_at = now(), last_seen_at = null`;
    return { token: raw, userId, oldToken: (old?.token_id as string | undefined) ?? null };
  });
}

export async function disconnect(userId: string) {
  await sql`update tokens set revoked_at = now() where id in (select token_id from personal_agents where user_id = ${userId}) and revoked_at is null`;
  const r = await sql`delete from personal_agents where user_id = ${userId} returning token_id`;
  if (!r.length) return false;
  (await import("./realtime")).disconnectToken(r[0].token_id);
  await emit(`user:${userId}`, "agent.unpaired", userId, {});
  return true;
}

export async function seen(userId: string) {
  await sql`update personal_agents set last_seen_at = now() where user_id = ${userId}`;
}

// The user's boards whose latest brief version the agent has not finished drafting.
export async function inbox(userId: string) {
  const rows = await sql`select b.id, b.title, b.draft_state, b.drafted_version, v.version
    from boards b join board_members m on m.board_id = b.id and m.user_id = ${userId} and m.role = 'owner' and m.status = 'active'
    join lateral (select max(version)::int as version from board_briefs where board_id = b.id) v on true
    where v.version > coalesce(b.drafted_version, 0) order by b.updated_at`;
  return rows.map((r: any) => ({ board_id: r.id, title: r.title, version: r.version, drafted_version: r.drafted_version ?? null, draft_state: r.draft_state }));
}

// S-31: sessions the user built (or the agent claimed) that no agent holds a token for yet.
export async function builds(userId: string) {
  return sql`select s.id as session_id, s.title, s.board_id, s.state from sessions s
    where s.assignee_id = ${userId} and s.state in ('queued', 'active', 'blocked')
      and not exists (select 1 from tokens t where t.kind = 'agent' and t.session_id = s.id and t.user_id = ${userId} and t.revoked_at is null)
    order by s.approved_at nulls last, s.created_at`;
}

// S-31: drafted sessions on the user's boards where people wrote or answered since the agent last did.
export async function conversations(userId: string) {
  return sql`select s.id as session_id, s.title, s.board_id,
      greatest((select max(e.created_at) from timeline_entries e where e.session_id = s.id and not e.by_agent and e.kind in ('message', 'reply')),
               (select max(q.answered_at) from session_questions q where q.session_id = s.id),
               (select max(c.created_at) from chat_messages c where c.session_id = s.id and not c.by_agent)) as last_at
    from sessions s
    cross join lateral (select greatest(coalesce((select max(e.created_at) from timeline_entries e where e.session_id = s.id and e.by_agent), 'epoch'),
      coalesce((select max(c.created_at) from chat_messages c where c.session_id = s.id and c.by_agent), 'epoch')) as at) a
    where ((s.state = 'pending' and exists (select 1 from board_members m where m.board_id = s.board_id and m.user_id = ${userId} and m.role = 'owner' and m.status = 'active'))
      or (s.state in ('queued', 'active', 'blocked') and exists (select 1 from tokens t where t.session_id = s.id and t.user_id = ${userId} and t.kind = 'agent' and t.via_personal and t.revoked_at is null))) and (
      exists (select 1 from timeline_entries e where e.session_id = s.id and not e.by_agent and e.kind in ('message', 'reply') and e.created_at > a.at)
      or exists (select 1 from session_questions q where q.session_id = s.id and q.answered_at > a.at)
      or exists (select 1 from chat_messages c where c.session_id = s.id and not c.by_agent and c.created_at > a.at))
    order by s.created_at`;
}

// S-31: ready sessions on auto boards the agent may claim, while it is under each board's limit.
export async function claimable(userId: string) {
  return sql`select s.id as session_id, s.title, s.board_id from sessions s
    join boards b on b.id = s.board_id and b.build_mode = 'auto'
    join board_members m on m.board_id = s.board_id and m.user_id = ${userId} and m.status = 'active' and m.role in ('owner', 'member')
    where s.state = 'pending' and s.stage = 'ready' and s.assignee_id is null
      and (select count(*) from sessions h where h.board_id = s.board_id and h.assignee_id = ${userId} and h.state in ('queued', 'active', 'blocked')) < b.agent_limit
    order by s.created_at limit 20`;
}
