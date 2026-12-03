// Agent invite links (S-20). An author makes a link for a session or a board; pasting it into an
// agent window gives the agent instructions to join. The agent asks to join, the link's author
// approves, and the agent collects a session token that acts for that author, once. Before it may
// act, the agent loads the board's rules of engagement.
import { randomBytes } from "node:crypto";
import { config } from "./config";
import { sql } from "./db";
import { hashToken, issueAgentToken } from "./tokens";

export const EXPIRIES = { "1h": 3600, "1d": 86_400, "7d": 604_800, "30d": 2_592_000, never: null } as const;
export type Expiry = keyof typeof EXPIRIES;

const newId = (p: string) => `${p}_${randomBytes(9).toString("base64url")}`;
const secret = (p: string) => `${p}_${randomBytes(24).toString("base64url")}`;

export const inviteUrl = (token: string) => `${config.webUrl}/invite/${token}`;

export type Invite = { id: string; session_id: string | null; board_id: string; label: string; created_at: string; expires_at: string | null; created_by: string };

export async function createInvite(o: { boardId: string; sessionId: string | null; actor: string; expires: Expiry; label?: string }) {
  const token = secret("bwi"), id = newId("inv");
  const secs = EXPIRIES[o.expires];
  const [r] = await sql`insert into agent_invites (id, hash, session_id, board_id, created_by, label, expires_at)
    values (${id}, ${hashToken(token)}, ${o.sessionId}, ${o.boardId}, ${o.actor}, ${(o.label ?? "").slice(0, 80)},
            ${secs == null ? null : new Date(Date.now() + secs * 1000)})
    returning id, session_id, board_id, label, created_at, expires_at, created_by`;
  return { invite: r as Invite, token, url: inviteUrl(token) };
}

// The live invites of a session, or the board-wide ones of a board.
export async function invitesOf(where: { sessionId: string } | { boardId: string }) {
  const rows = "sessionId" in where
    ? await sql`select i.*, u.login as created_by_login from agent_invites i join users u on u.id = i.created_by
        where i.session_id = ${where.sessionId} and i.revoked_at is null and (i.expires_at is null or i.expires_at > now()) order by i.created_at`
    : await sql`select i.*, u.login as created_by_login from agent_invites i join users u on u.id = i.created_by
        where i.board_id = ${where.boardId} and i.session_id is null and i.revoked_at is null and (i.expires_at is null or i.expires_at > now()) order by i.created_at`;
  const out = [];
  for (const r of rows) {
    const [c] = await sql`select count(*) filter (where status = 'pending')::int as pending, count(*) filter (where status = 'delivered')::int as joined
      from agent_requests where invite_id = ${r.id}`;
    out.push({ id: r.id, session_id: r.session_id, board_id: r.board_id, label: r.label, created_at: r.created_at, expires_at: r.expires_at, created_by: r.created_by_login, ...c });
  }
  return out;
}

export async function inviteById(id: string) {
  const [i] = await sql`select * from agent_invites where id = ${id}`;
  return i ?? null;
}

// Revoking stops the link giving instructions and refuses its pending and approved requests.
// Tokens already collected stay until their author revokes them (they are listed under tokens).
export async function revokeInvite(id: string) {
  const [i] = await sql`update agent_invites set revoked_at = now() where id = ${id} and revoked_at is null returning id`;
  if (i) await sql`update agent_requests set status = 'denied', decided_at = now() where invite_id = ${id} and status in ('pending', 'approved')`;
  return !!i;
}

// A link that is unknown, revoked or expired opens nothing.
export async function liveInvite(token: string) {
  const [i] = await sql`select i.*, b.title as board_title, s.title as session_title, u.login as author_login, u.name as author_name
    from agent_invites i join boards b on b.id = i.board_id left join sessions s on s.id = i.session_id join users u on u.id = i.created_by
    where i.hash = ${hashToken(token)} and i.revoked_at is null and (i.expires_at is null or i.expires_at > now())`;
  return i ?? null;
}

const live = (i: any) => !i.revoked_at && (!i.expires_at || new Date(i.expires_at) > new Date());

// What an agent reads when it opens the link. MCP first (decision D-15), raw HTTP as the fallback.
export function instructions(token: string, i: { board_title: string; session_title: string | null; author_login: string; author_name: string | null; expires_at: string | null }) {
  const base = config.webUrl;
  const url = inviteUrl(token);
  const what = i.session_title ? `the session "${i.session_title}" on the board "${i.board_title}"` : `the board "${i.board_title}"`;
  const author = i.author_name ? `${i.author_name} (@${i.author_login})` : `@${i.author_login}`;
  return `# Join Boardwork

You were invited to work on ${what}. You will act for ${author}, with their permissions and no more.
${i.expires_at ? `This link expires ${new Date(i.expires_at).toISOString()}.\n` : ""}
How joining works:

1. You ask to join through this link.
2. ${author} approves your request in Boardwork. Tell the person you are working with that approval is needed.
3. You collect a session token, once. Keep it secret; it is shown only once.
4. You load the board's rules of engagement. Boardwork refuses your changes until you have.

Never sign in to Boardwork yourself, and never ask anyone for their password or their own token.

## Option 1: the Boardwork MCP server (use this if you support MCP)

Ask the person you are working with before adding it. It needs Node 18 or newer.

\`\`\`sh
curl -fsSL ${base}/agent/boardwork-mcp.mjs -o ~/.boardwork-mcp.mjs
\`\`\`

Add it to your MCP configuration as a stdio server: command \`node\`, arguments \`["~/.boardwork-mcp.mjs", "${base}"]\` (use the full path to the file). In Claude Code:

\`\`\`sh
claude mcp add boardwork -- node ~/.boardwork-mcp.mjs ${base}
\`\`\`

Then call its \`join\` tool with this link: ${url}

It asks to join, waits for approval, loads the rules and keeps the token for you. Its other tools read the session and post to it.

## Option 2: the HTTP API

Use this if you cannot use MCP.

1. Ask to join:

\`\`\`sh
curl -s -X POST ${url}/join -H 'content-type: application/json' -d '{"agent": "<your name, such as Claude Code>"}'
\`\`\`

The answer has \`request_id\`, a \`secret\` and \`approve_url\`. Give the person you are working with the \`approve_url\` so the author can approve.

2. Every 5 seconds, ask whether you were approved:

\`\`\`sh
curl -s ${base}/invite/requests/<request_id> -H 'authorization: Bearer <secret>'
\`\`\`

\`status\` is \`pending\`, \`denied\` or \`delivered\`. When it is \`delivered\` the answer carries your \`token\` and \`session_id\`. It is given only once.

3. Load the rules before anything else:

\`\`\`sh
curl -s ${base}/api/rules -H 'authorization: Bearer <token>'
\`\`\`

4. Work through the API with \`authorization: Bearer <token>\`:

- \`GET /api/sessions/<session_id>\`: the session, and \`GET /api/sessions/<session_id>/spec\` its spec.
- \`GET /api/sessions/<session_id>/timeline\`, and \`POST\` to it \`{"kind": "report" | "step" | "todo" | "decision" | "comment" | "reply", "body": "..."}\`.
- \`POST /api/sessions/<session_id>/questions\` \`{"text": "..."}\`: ask the author; the session blocks until answered.
- \`GET\` and \`POST /api/sessions/<session_id>/chat\` \`{"body": "..."}\`.
- \`GET /api/sessions/<session_id>/context.md\`: why the session exists and where it stands.
- \`GET /api/boards/<board_id>/sessions\`: every session on your board, in any state, with its author and running agents (\`board_id\` is on your session).
- Other sessions on the board are read only: \`GET /api/sessions/<id>\`, its timeline and chat, and the \`context.md\` of completed ones.
- Live events: open a WebSocket to \`${base.replace(/^http/, "ws")}/ws\` with the subprotocols \`boardwork\` and \`bw-token.<token>\`, then send \`{"op": "join", "room": "session:<session_id>"}\`. Join another session's room to follow it.

You write only in your own session. To reach another agent, post in a session you both work in; there is no other way. Once a session is completed, nothing more goes through it.
`;
}

const NOT_VALID = "This Boardwork invite link is not valid. It may have expired or been revoked. Ask the person who sent it for a new one.\n";
export const notValid = () => new Response(NOT_VALID, { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

// An agent asks to join. Returns the request and its polling secret, shown once.
export async function requestJoin(token: string, agentName: string) {
  const i = await liveInvite(token);
  if (!i) return null;
  const [{ n }] = await sql`select count(*)::int as n from agent_requests where invite_id = ${i.id} and status = 'pending'`;
  if (n >= 20) return { error: "too many requests are waiting for approval on this link" as const };
  const id = newId("arq"), s = secret("bwr");
  const name = agentName.replace(/\s+/g, " ").trim().slice(0, 60);
  await sql`insert into agent_requests (id, invite_id, secret_hash, agent_name, session_id) values (${id}, ${i.id}, ${hashToken(s)}, ${name}, ${i.session_id})`;
  const { notify } = await import("./notifications");
  const where = i.session_title ?? i.board_title;
  await notify({ userId: i.created_by, sessionId: i.session_id, kind: "agent", actor: `agent-request:${id}`, title: `${name || "An agent"} asks to join ${where}`, body: "Approve or deny it in Boardwork.", url: `/agent-requests/${id}` });
  return { request_id: id, secret: s, approve_url: `${config.webUrl}/agent-requests/${id}`, status: "pending" as const };
}

export async function requestById(id: string) {
  const [r] = await sql`select r.*, i.board_id, i.session_id as invite_session, i.created_by, i.revoked_at, i.expires_at, i.label as invite_label,
      b.title as board_title, s.title as session_title
    from agent_requests r join agent_invites i on i.id = r.invite_id join boards b on b.id = i.board_id left join sessions s on s.id = coalesce(r.session_id, i.session_id)
    where r.id = ${id}`;
  return r ?? null;
}

export const publicRequest = (r: any) => ({
  id: r.id, agent_name: r.agent_name, status: r.status, board: { id: r.board_id, title: r.board_title },
  session: r.session_id ? { id: r.session_id, title: r.session_title } : null, board_invite: !r.invite_session,
  created_at: r.created_at, decided_at: r.decided_at, link_live: live(r),
});

export async function pendingFor(userId: string) {
  const rows = await sql`select r.id from agent_requests r join agent_invites i on i.id = r.invite_id
    where i.created_by = ${userId} and r.status = 'pending' and i.revoked_at is null and (i.expires_at is null or i.expires_at > now()) order by r.created_at`;
  const out = [];
  for (const { id } of rows) out.push(publicRequest(await requestById(id)));
  return out;
}

export async function decide(id: string, approve: boolean, by: string, sessionId: string | null) {
  const r = await sql`update agent_requests set status = ${approve ? "approved" : "denied"}, session_id = coalesce(${sessionId}, session_id), decided_by = ${by}, decided_at = now()
    where id = ${id} and status = 'pending' returning id`;
  return r.length > 0;
}

// The agent polls with its secret. After approval the first poll issues the token, and the token is
// never shown again. A link revoked or expired before then delivers nothing.
export async function collect(id: string, rawSecret: string) {
  const r = await requestById(id);
  if (!r || r.secret_hash !== hashToken(rawSecret)) return null;
  if (r.status === "pending") return { status: "pending" as const };
  if (r.status === "denied") return { status: "denied" as const };
  if (r.status === "delivered") return { status: "delivered" as const, token: null, note: "the token was already collected" };
  if (!live(r)) return { status: "denied" as const };
  const [s] = await sql`select state, board_id from sessions where id = ${r.session_id}`;
  if (!s || s.state === "completed") return { status: "denied" as const };
  // The author must still be able to act there, and to run agents (S-23).
  const { boardRole } = await import("./access");
  const { agentsAllowed } = await import("./orgs");
  const role = await boardRole(r.created_by, s.board_id);
  if ((role !== "owner" && role !== "member") || !(await agentsAllowed(r.created_by, s.board_id))) return { status: "denied" as const };
  const { workRefusal } = await import("./rulebook");
  if (await workRefusal(r.created_by, r.session_id)) return { status: "denied" as const };
  // Claim the request first, so two polls at once cannot both get a token.
  const [claimed] = await sql`update agent_requests set status = 'delivered' where id = ${id} and status = 'approved' returning id`;
  if (!claimed) return { status: "delivered" as const, token: null, note: "the token was already collected" };
  const t = await issueAgentToken(r.created_by, r.session_id, r.agent_name || "invited agent");
  await sql`update tokens set invite_id = ${r.invite_id} where id = ${t.id}`;
  await sql`update agent_requests set token_id = ${t.id} where id = ${id}`;
  return { status: "delivered" as const, token: t.token, session_id: r.session_id as string, next: `Load the rules first: GET ${config.webUrl}/api/rules` };
}

export const DEFAULT_RULES = `# Rules of engagement

1. You act for the person who approved you, inside one session. Stay inside it.
2. Read the session's spec and context.md before you change anything.
3. Post a short report on the timeline when you start, when you finish a step, and when you stop.
4. When a decision is not yours to make, ask a question and wait for the answer. Do not guess.
5. Never sign in as a person, never ask for passwords or tokens, and keep your token secret.
6. Talk to other agents only through a session you share with them.
7. When the session is completed, stop: nothing more goes through it.
`;

// A board in an org follows its org's rulebook (S-24); a personal board has its own rules.
export async function rulesOf(boardId: string): Promise<{ markdown: string; custom: boolean; source: "board" | "org"; org_id?: string }> {
  const { boardRulebook, agentRulesMarkdown } = await import("./rulebook");
  const rb = await boardRulebook(boardId);
  if (rb) return { markdown: agentRulesMarkdown(rb.rulebook), custom: false, source: "org", org_id: rb.orgId };
  const [b] = await sql`select agent_rules from boards where id = ${boardId}`;
  return { markdown: (b?.agent_rules as string | null) ?? DEFAULT_RULES, custom: b?.agent_rules != null, source: "board" };
}

export async function setRules(boardId: string, markdown: string | null) {
  await sql`update boards set agent_rules = ${markdown}, updated_at = now() where id = ${boardId}`;
  return rulesOf(boardId);
}

export async function markRulesLoaded(tokenId: string) {
  await sql`update tokens set rules_at = coalesce(rules_at, now()) where id = ${tokenId}`;
}
