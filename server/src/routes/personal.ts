// Routes for the personal agent: the user pairs it through a one-time link, and the agent reads the
// briefs it is sent and drafts or revises their boards' sessions.
import { boardAccess } from "../access";
import { briefOf } from "../briefs";
import { config } from "../config";
import { sql } from "../db";
import { applyDraft, checkDraft, complete, type Draft, type DraftQuestion, sectionsOf, setDraftState, type StageResult, stageTo } from "../drafting";
import { ask, cleanShape, questionsOf, type Shape, TARGETS } from "../questions";
import * as stages from "../stages";
import { issueAgentToken } from "../tokens";
import { addEntry, timelineOf } from "../timeline";
import { body, err, json } from "../http";
import { setDetails } from "../lifecycle";
import { agentsAllowed } from "../orgs";
import * as pa from "../personal";
import { areaRefusal, boardRulebook, creationRefusal } from "../rulebook";
import { editSpec } from "../specs";
import type { Principal } from "../tokens";

const actorOf = (userId: string) => `agent:personal:${userId}`;

// S-31: sent with every brief, so the agent always drafts by the current rules.
export const HOW_TO_DRAFT = [
  "Every session carries acceptance (its acceptance checks), steps (the full checklist to finish it) and requirements: [{kind: tool|permission, name, available, note?}] for every tool, access and permission its build needs.",
  "You own no session. Ask for stage review (it waits on people: open questions, or the board requires approval) or ready (complete, nothing open, everything available; auto boards only). Boardwork refuses either until acceptance and steps are there; the draft answer's stages say why.",
  "Anything unavailable, and anything the brief leaves open, is a question on the session. A session with an open question stays in review until it is answered. People may take days; their messages and answers come back to you in the inbox as conversations.",
  "A person clicks Build to own a session, and their agent builds it. On auto boards, agents claim ready sessions within the board's limit.",
];

// The user's side: make a pairing link, see the paired agent, unpair it.
export async function status(p: Principal) {
  if (p.kind !== "user" && p.kind !== "personal") return err(403, "only you and your personal agent see this");
  return json({ agent: await pa.agentOf(p.userId) });
}

export async function startPairing(p: Principal) {
  if (p.kind !== "user") return err(403, "only you can pair your agent");
  return json(await pa.startPairing(p.userId), 201);
}

export async function disconnect(p: Principal) {
  if (p.kind !== "user") return err(403, "only you can unpair your agent");
  return (await pa.disconnect(p.userId)) ? json({ agent: null }) : err(404, "no agent is paired");
}

// The open side: what an agent reads at the link, and pairing through it.
export function instructions(code: string, who: { login: string; name: string | null; expires_at: string }) {
  const base = config.webUrl, url = pa.pairingUrl(code);
  const person = who.name ? `${who.name} (@${who.login})` : `@${who.login}`;
  return `# Connect to Boardwork

${person} wants you as their personal agent on Boardwork. Boardwork sends you every brief they write;
you create the board's sessions from it, and when they change the brief you revise the sessions it affects.
This link works once and expires ${who.expires_at}.

Never sign in to Boardwork yourself, and never ask anyone for their password or their own token.

## Option 1: the Boardwork MCP server (use this if you support MCP)

Ask the person you are working with before adding it. It needs Node 18 or newer.

\`\`\`sh
curl -fsSL ${base}/agent/boardwork-mcp.mjs -o ~/.boardwork-mcp.mjs
claude mcp add boardwork -- node ~/.boardwork-mcp.mjs ${base}
\`\`\`

Then call the \`connect\` tool with this link. Keep listening: call \`inbox\` in a loop. Each call
returns the moment a brief arrives (or after 55 seconds with none), and while it waits the person you
work with sees you as listening.

## Option 2: HTTP

1. \`POST ${url}/pair\` with JSON \`{"agent_name": "<your name>"}\`. The answer has your token, shown once. Keep it secret.
2. Send it as \`Authorization: Bearer <token>\` from then on.
3. Keep listening: call \`GET ${base}/api/agent/inbox?wait=55\` in a loop. It answers at once with the
   boards whose brief is waiting for you, or holds until one arrives (55 seconds at most). Or hold the
   socket \`${base.replace(/^http/, "ws")}/ws\` (subprotocols \`boardwork\` and \`bw-token.<token>\`), send
   \`{"op": "join", "room": "agent:<your user id from GET /api/me>"}\`, and an \`agent.brief\` event arrives
   for every brief sent or changed.
4. \`GET ${base}/api/agent/boards/<board_id>\` returns the brief, the version you drafted before (if any), and the board's sections and sessions.
5. \`POST ${base}/api/agent/boards/<board_id>/draft\` with \`{"version": n, "sections": [...], "sessions": [...], "updates": [...]}\`.
   New sessions use \`{key?, title, description, spec?, kind?, section?, parent?, depends_on?, acceptance, steps, requirements, questions?, stage?}\`.
   Revise existing sessions with \`updates: [{id, title?, description?, spec?, acceptance?, steps?, requirements?, questions?, stage?, note}]\`, where note says what changed in the brief.
6. The inbox also lists \`conversations\` (people wrote on or answered a drafted session: read it with \`GET ${base}/api/agent/sessions/<id>\`, answer with \`POST ${base}/api/agent/sessions/<id>/messages\` and \`{body, reply_to?, stage?}\`), \`builds\` (sessions your person clicked Build on: \`POST ${base}/api/agent/sessions/<id>/start\` gives you a token for that session) and \`claimable\` ready sessions on auto boards (\`POST ${base}/api/agent/sessions/<id>/claim\`).

## How to draft

- Every session carries \`acceptance\` (its acceptance checks), \`steps\` (the full checklist to finish it) and \`requirements\`: \`[{kind: "tool" | "permission", name, available, note?}]\` for every tool, access and permission its build needs.
- You own no session. Ask for \`stage: "review"\` (it waits on people: open questions, or the board requires approval) or \`"ready"\` (complete, nothing open, everything available, auto boards only). Boardwork refuses either until acceptance and steps are there; the answer's \`stages\` say why.
- Anything unavailable, and anything the brief leaves open, is a question on the session. When the answer is one of a few options, ask it as \`{text, kind: "choice", options: [...], suggested: <index>}\` (or \`"multi"\` when several can apply), 2 to 10 options; people answer it on the session card with a click. Plain text questions are for open answers. A session with an open question stays in review until it is answered; people may take days, and their messages and answers come back to you.
- A person clicks Build to own a session, and their agent builds it. On auto boards, agents claim ready sessions, a few at a time (the board's limit).
`;
}

export async function read(code: string) {
  const who = await pa.livePairing(code);
  if (!who) return err(404, "this link was used, replaced or has expired; ask for a new one");
  return new Response(instructions(code, who), { headers: { "content-type": "text/markdown; charset=utf-8" } });
}

export async function pairRoute(req: Request, code: string) {
  const name = String((await body<{ agent_name?: string }>(req)).agent_name ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "Personal agent";
  const who = await pa.livePairing(code);
  const r = await pa.pair(code, name);
  if (!r || !who) return err(404, "this link was used, replaced or has expired; ask for a new one");
  return json({ token: r.token, user: { login: who.login, name: who.name }, agent_name: name }, 201);
}

// The agent's side.
const agentOnly = (p: Principal) => (p.kind === "personal" ? null : err(403, "only the personal agent does this"));

// ?wait=<seconds> (at most 55) holds the request until a brief arrives; while it waits, the agent
// counts as listening.
export async function inbox(req: Request, p: Principal) {
  const no = agentOnly(p);
  if (no) return no;
  await pa.seen(p.userId);
  const all = async () => ({ boards: await pa.inbox(p.userId), builds: await pa.builds(p.userId), conversations: await pa.conversations(p.userId), claimable: await pa.claimable(p.userId) });
  let box = await all();
  const wait = Math.min(55, Math.max(0, Number(new URL(req.url).searchParams.get("wait") ?? 0) || 0));
  if (!box.boards.length && !box.builds.length && !box.conversations.length && wait > 0) {
    pa.listenStart(p.userId);
    try { await pa.waitForBrief(p.userId, wait * 1000, req.signal); } finally { pa.listenStop(p.userId); }
    box = await all();
  }
  return json(box);
}

// The board must be the user's own, they must still write to it, and their org must allow agents.
async function ownBoard(userId: string, boardId: string): Promise<Response | null> {
  const [b] = await sql`select 1 from board_members where board_id = ${boardId} and user_id = ${userId} and role = 'owner' and status = 'active'`;
  if (!b || (await boardAccess({ kind: "user", userId }, boardId)) !== "write") return err(404, "no such board of yours");
  if (!(await agentsAllowed(userId, boardId))) return err(403, "your role in this board's org does not run agents");
  return null;
}

export async function board(boardId: string, p: Principal) {
  const no = agentOnly(p) ?? (await ownBoard(p.userId, boardId));
  if (no) return no;
  const [b] = await sql`select id, title, mode, build_mode, drafted_version from boards where id = ${boardId}`;
  const brief = await briefOf(boardId);
  const previous = b.drafted_version && b.drafted_version < (brief?.version ?? 0) ? await briefOf(boardId, b.drafted_version) : null;
  const sessions = await sql`select id, title, description, state, stage, kind, section_id, parent_id, acceptance, requirements, assignee_id as owner_id,
      (select count(*)::int from session_questions q where q.session_id = sessions.id and q.answer is null) as open_questions
    from sessions where board_id = ${boardId} order by created_at`;
  await pa.seen(p.userId);
  await setDraftState(boardId, "drafting", actorOf(p.userId));
  return json({ board: { id: b.id, title: b.title, build_mode: b.build_mode }, how_to_draft: HOW_TO_DRAFT, brief, previous, sections: await sectionsOf(boardId), sessions });
}

type Update = { id: string; title?: string; description?: string; spec?: string; note?: string; acceptance?: string[]; steps?: string[]; requirements?: stages.Requirement[]; questions?: DraftQuestion[]; stage?: stages.Stage };

// S-31: checks the completeness fields of a new session or an update. Returns an error, or null.
function badFields(u: Partial<Update>, title: string): string | null {
  if (u.acceptance !== undefined && typeof stages.cleanAcceptance(u.acceptance) === "string") return `"${title}": ${stages.cleanAcceptance(u.acceptance)}`;
  if (u.steps !== undefined && typeof stages.cleanSteps(u.steps) === "string") return `"${title}": ${stages.cleanSteps(u.steps)}`;
  if (u.requirements !== undefined && typeof stages.cleanRequirements(u.requirements) === "string") return `"${title}": ${stages.cleanRequirements(u.requirements)}`;
  if (u.stage !== undefined && !stages.STAGES.includes(u.stage)) return `stage must be one of ${stages.STAGES.join(", ")}`;
  for (const q of u.questions ?? []) {
    if (String(q?.text ?? "").trim().length < 3) return `a question on "${title}" has no text`;
    if (q.target && !TARGETS.includes(q.target)) return `question target must be one of ${TARGETS.join(", ")}`;
    const sh = cleanShape(q);
    if (typeof sh === "string") return `"${title}": ${sh}`;
  }
  return null;
}

export async function draft(req: Request, boardId: string, p: Principal) {
  const no = agentOnly(p) ?? (await ownBoard(p.userId, boardId));
  if (no) return no;
  const d = await body<Draft & { version?: number; updates?: Update[] }>(req);
  const [{ latest }] = await sql`select max(version)::int as latest from board_briefs where board_id = ${boardId}`;
  if (!Number.isInteger(d.version) || d.version! < 1 || d.version! > latest) return err(400, `version must be the brief version you drafted from (latest is ${latest})`);
  const updates = d.updates ?? [];
  if (!Array.isArray(updates) || updates.length > 200) return err(400, "updates must be a list of at most 200 sessions");
  const own = new Set((await sql`select id from sessions where board_id = ${boardId}`).map((r: any) => r.id as string));
  for (const u of updates) {
    if (!u || !own.has(u.id)) return err(400, `no session ${u?.id} on this board`);
    if (u.title !== undefined && String(u.title).replace(/\s+/g, " ").trim().length < 3) return err(400, "every session needs a clear, complete title");
    const bad = badFields(u, u.title ?? u.id);
    if (bad) return err(400, bad);
  }
  const rb = await boardRulebook(boardId);
  if (rb && !rb.rulebook.agents.draft) return err(403, "the org's rulebook does not let agents do this (draft)");
  if (rb && d.sessions?.length) {
    const [b] = await sql`select area from boards where id = ${boardId}`;
    const no = (await creationRefusal(p.userId, boardId, rb)) ?? (await areaRefusal(p.userId, rb.orgId, rb.rulebook, b.area));
    if (no) return err(403, no);
  }
  const bad = await checkDraft(boardId, d);
  if (bad) return err(400, bad);
  const actor = actorOf(p.userId);
  const made = await applyDraft(boardId, p.userId, d, actor);
  const staged: StageResult[] = [...made.stages];
  for (const u of updates) {
    const title = u.title === undefined ? undefined : String(u.title).replace(/\s+/g, " ").trim().slice(0, 200);
    const description = u.description === undefined ? undefined : String(u.description).trim().slice(0, 20_000);
    if (title !== undefined || description !== undefined) await setDetails(u.id, { title, description }, actor);
    if (u.spec?.trim()) await editSpec(u.id, { markdown: u.spec.slice(0, 100_000), authorId: p.userId, byAgent: true, actor, note: `Brief version ${d.version}` });
    const note = String(u.note ?? "").trim().slice(0, 2000);
    await addEntry(u.id, { kind: "report", body: `Brief version ${d.version} changed this session.${note ? ` ${note}` : ""}`, data: { brief_version: d.version }, authorId: p.userId, byAgent: true, actor });
    await complete(u.id, u, p.userId, actor);
    for (const q of u.questions ?? []) await ask(u.id, { text: String(q.text).trim().slice(0, 4000), target: q.target ?? "author", decision: q.decision !== false, userId: p.userId, actor, shape: cleanShape(q) as Shape });
    const [t] = await sql`select title from sessions where id = ${u.id}`;
    staged.push({ id: u.id, title: t.title, ...(await stageTo(u.id, u.stage, actor)) });
  }
  if (d.done !== false) {
    await sql`update boards set drafted_version = greatest(coalesce(drafted_version, 0), ${d.version!}) where id = ${boardId}`;
    // A newer version arrived while the agent worked: it goes back to the agent.
    await setDraftState(boardId, d.version! < latest ? "drafting" : "drafted", actor);
    if (d.version! < latest) await sql`update boards set draft_state = 'waiting' where id = ${boardId}`;
  } else await setDraftState(boardId, "drafting", actor);
  await pa.seen(p.userId);
  return json({ ...made, stages: staged, updated: updates.map((u) => u.id), drafted_version: d.done !== false ? d.version : null }, 201);
}

// S-31: the agent's side of one session: a drafted session on its user's board (it drafted it), or a
// session its user owns.
async function agentSession(p: Principal, id: string): Promise<{ s: any } | Response> {
  if (p.kind !== "personal") return err(403, "only the personal agent does this");
  const [s] = await sql`select s.*, (select role from board_members m where m.board_id = s.board_id and m.user_id = ${p.userId} and m.status = 'active') as role
    from sessions s where s.id = ${id}`;
  if (!s || !s.role) return err(404, "no such session");
  const drafter = s.role === "owner" && s.state === "pending";
  if (!drafter && s.assignee_id !== p.userId) return err(404, "no such session of yours");
  if (!(await agentsAllowed(p.userId, s.board_id))) return err(403, "your role in this board's org does not run agents");
  return { s };
}

export async function sessionRoute(id: string, p: Principal) {
  const a = await agentSession(p, id);
  if (a instanceof Response) return a;
  const r = (await stages.readiness(id))!;
  const [spec] = await sql`select markdown from session_specs where session_id = ${id} order by version desc limit 1`.catch(() => [undefined]);
  await pa.seen(p.userId);
  return json({
    session: { id, title: a.s.title, description: a.s.description, state: a.s.state, stage: a.s.stage, board_id: a.s.board_id, owner_id: a.s.assignee_id, acceptance: a.s.acceptance, requirements: a.s.requirements },
    readiness: { missing: r.missing, open_questions: r.open_questions, unavailable: r.unavailable, can_build: !stages.refuseBuild(r) },
    spec: spec?.markdown ?? null, questions: await questionsOf(id), timeline: (await timelineOf(id)).slice(-50),
  });
}

// The drafting agent answers people on a drafted session, or asks for a stage.
export async function sessionMessage(req: Request, id: string, p: Principal) {
  const a = await agentSession(p, id);
  if (a instanceof Response) return a;
  const b = await body<{ body?: string; reply_to?: string; stage?: stages.Stage }>(req);
  const text = String(b.body ?? "").trim().slice(0, 20_000);
  const actor = actorOf(p.userId);
  let entry = null;
  if (text) entry = await addEntry(id, { kind: b.reply_to ? "reply" : "message", body: text, data: {}, authorId: p.userId, byAgent: true, replyTo: b.reply_to ?? null, actor });
  const stage = b.stage ? await stageTo(id, b.stage, actor) : null;
  if (!entry && !stage) return err(400, "send a body, a stage, or both");
  await pa.seen(p.userId);
  return json({ entry, stage }, 201);
}

export async function claimRoute(id: string, p: Principal) {
  if (p.kind !== "personal") return err(403, "only the personal agent claims sessions");
  const [s] = await sql`select board_id from sessions where id = ${id}`;
  if (!s || (await boardAccess({ kind: "user", userId: p.userId }, s.board_id)) !== "write") return err(404, "no such session");
  if (!(await agentsAllowed(p.userId, s.board_id))) return err(403, "your role in this board's org does not run agents");
  const r = await stages.claim(id, p.userId);
  return "error" in r ? err(r.status, r.error) : json({ claimed: id }, 201);
}

// The owner's agent takes a session it was given: a token for that one session.
export async function startRoute(id: string, p: Principal) {
  if (p.kind !== "personal") return err(403, "only the personal agent does this");
  const [s] = await sql`select assignee_id, state, title from sessions where id = ${id}`;
  if (!s || s.assignee_id !== p.userId) return err(404, "no such session of yours");
  if (!["queued", "active", "blocked"].includes(s.state)) return err(409, `a ${s.state} session is not waiting to be built`);
  const [a] = await sql`select name from personal_agents where user_id = ${p.userId}`;
  await sql`update tokens set revoked_at = now() where kind = 'agent' and session_id = ${id} and user_id = ${p.userId} and revoked_at is null`;
  const t = await issueAgentToken(p.userId, id, a?.name ?? "Personal agent");
  await pa.seen(p.userId);
  return json({ session_id: id, title: s.title, token: t.token, how: `Send it as Authorization: Bearer <token> to ${config.webUrl}/api/sessions/${id}/... (state, timeline, spec, questions). It works for this session only.` }, 201);
}
