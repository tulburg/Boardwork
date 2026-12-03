// The personal agent: the one agent paired with a user's account. The user and their agent work as a
// pair: every brief the user sends goes to the agent, the agent creates the board's sessions from it,
// and each new brief version goes back to the agent to revise the sessions it affects.
import { config } from "./config";
import { sql } from "./db";
import { hashToken, idOf, newToken } from "./tokens";

const PAIRING_MINUTES = 15;
export const pairingUrl = (code: string) => `${config.webUrl}/connect/${code}`;
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export type PersonalAgent = { name: string; connected_at: string; last_seen_at: string | null };

export async function agentOf(userId: string): Promise<PersonalAgent | null> {
  const [a] = await sql`select p.name, p.connected_at, p.last_seen_at from personal_agents p
    join tokens t on t.id = p.token_id and t.revoked_at is null where p.user_id = ${userId}`;
  return a ? { name: a.name, connected_at: iso(a.connected_at)!, last_seen_at: iso(a.last_seen_at) } : null;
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
  return sql.begin(async (tx) => {
    const [p] = await tx`update agent_pairings set used_at = now()
      where hash = ${hashToken(code)} and used_at is null and expires_at > now() returning user_id`;
    if (!p) return null;
    const userId = p.user_id as string;
    await tx`update tokens set revoked_at = now() where id in (select token_id from personal_agents where user_id = ${userId}) and revoked_at is null`;
    const raw = newToken("bwp"), h = hashToken(raw);
    await tx`insert into tokens (id, hash, kind, user_id, label) values (${idOf(h)}, ${h}, 'personal', ${userId}, ${`personal agent: ${name}`})`;
    await tx`insert into personal_agents (user_id, token_id, name) values (${userId}, ${idOf(h)}, ${name})
      on conflict (user_id) do update set token_id = excluded.token_id, name = excluded.name, connected_at = now(), last_seen_at = null`;
    return { token: raw, userId };
  });
}

export async function disconnect(userId: string) {
  await sql`update tokens set revoked_at = now() where id in (select token_id from personal_agents where user_id = ${userId}) and revoked_at is null`;
  const r = await sql`delete from personal_agents where user_id = ${userId} returning user_id`;
  return r.length > 0;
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
