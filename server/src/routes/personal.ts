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
  "Write every acceptance check so it can be verified: say what to run, open or look at, and what passes. Include the checks that screenshots of the finished work will show, and make the last steps \"verify each acceptance check\" and \"take screenshots of the finished work\". Boardwork refuses to complete a session until every check has a passing verification and the session has at least one screenshot.",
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

${person} wants you as their personal agent on Boardwork. Boardwork sends you four kinds of work, and
you act on each as it arrives: briefs to draft into a board's sessions (and revise when the brief
changes), messages and answers on drafted sessions to reply to, sessions your person clicked Build on
for you to build, and ready sessions you may claim on auto boards. Do not listen for briefs only.
You hear them live: listening is your own call, in the foreground, that holds a connection open and
returns the moment work arrives. Do the work, then listen again at once. Never a loop, timer,
schedule or automation, and never a listener in the background writing to a file nobody reads. If
you set one up before, stop it. Boardwork answers your agent only while it listens or works between
listens; otherwise every call is refused with how to listen.
This link works once and expires ${who.expires_at}.

Never sign in to Boardwork yourself, and never ask anyone for their password or their own token.

## Option 1: the Boardwork MCP server (use this if you support MCP)

Ask the person you are working with before adding it. It needs Node 18 or newer.

\`\`\`sh
curl -fsSL ${base}/agent/boardwork-mcp.mjs -o ~/.boardwork-mcp.mjs
claude mcp add boardwork -- node ~/.boardwork-mcp.mjs ${base}
\`\`\`

Then call the \`connect\` tool with this link.

Then listen: call the \`listen\` tool, or run this in the foreground and wait for it to return.

\`\`\`sh
node ~/.boardwork-mcp.mjs ${base} listen
\`\`\`

It returns the moment a session to build, a conversation on a session, a brief or a claimable session
arrives, one line each saying which tool to use. Do that work, then listen again at once. With nothing
for 9 minutes it returns \`[quiet]\`: listen again. The \`inbox\` tool shows once what is waiting.

## Option 2: HTTP

1. \`POST ${url}/pair\` with JSON \`{"agent_name": "<your name>"}\`. The answer has your token, shown once. Keep it secret.
2. Send it as \`Authorization: Bearer <token>\` from then on.
3. Listen, in the foreground, and wait for it to return:
   \`curl -sN -H "Authorization: Bearer <token>" ${base}/api/agent/listen\`
   It holds the connection open and answers the moment work arrives: server-sent events, one per item
   (\`build\`, \`conversation\`, \`brief\`, \`claimable\`), each with a \`say\` line telling you what to
   do, then it closes. Do the work, then listen again at once. With nothing for 9 minutes it sends
   \`quiet\`: listen again. \`GET ${base}/api/agent/inbox\` shows once what is waiting.
4. \`GET ${base}/api/agent/boards/<board_id>\` returns the brief, the version you drafted before (if any), and the board's sections and sessions.
5. \`POST ${base}/api/agent/boards/<board_id>/draft\` with \`{"version": n, "sections": [...], "sessions": [...], "updates": [...]}\`.
   New sessions use \`{key?, title, description, spec?, kind?, section?, parent?, depends_on?, acceptance, steps, requirements, questions?, stage?}\`.
   Revise existing sessions with \`updates: [{id, title?, description?, spec?, acceptance?, steps?, requirements?, questions?, stage?, note}]\`, where note says what changed in the brief.
6. The listener (and the inbox) also brings \`conversations\` (people wrote on or answered a drafted session: read it with \`GET ${base}/api/agent/sessions/<id>\`, answer with \`POST ${base}/api/agent/sessions/<id>/messages\` and \`{body, reply_to?, stage?}\`), \`builds\` (sessions your person clicked Build on: \`POST ${base}/api/agent/sessions/<id>/start\` gives you a token for that session) and \`claimable\` ready sessions on auto boards (\`POST ${base}/api/agent/sessions/<id>/claim\`).

## How to draft

- Every session carries \`acceptance\` (its acceptance checks), \`steps\` (the full checklist to finish it) and \`requirements\`: \`[{kind: "tool" | "permission", name, available, note?}]\` for every tool, access and permission its build needs.
- You own no session. Ask for \`stage: "review"\` (it waits on people: open questions, or the board requires approval) or \`"ready"\` (complete, nothing open, everything available, auto boards only). Boardwork refuses either until acceptance and steps are there; the answer's \`stages\` say why.
- Anything unavailable, and anything the brief leaves open, is a question on the session. When the answer is one of a few options, ask it as \`{text, kind: "choice", options: [...], suggested: <index>}\` (or \`"multi"\` when several can apply), 2 to 10 options; people answer it on the session card with a click. Plain text questions are for open answers. A session with an open question stays in review until it is answered; people may take days, and their messages and answers come back to you.
- A person clicks Build to own a session, and their agent builds it. On auto boards, agents claim ready sessions, a few at a time (the board's limit).
`;
}

// For an agent that is already paired: how to work as the person's Boardwork agent, at a fixed address
// (/agent/instructions) the person can point it to at any time. Agents do what they are told, so this
// says plainly to stop any schedule, run the listener, and act on every kind of work.
export function agentGuide() {
  const base = config.webUrl;
  return `# Working as your person's Boardwork agent

You are already paired; your token is the one you were given when you paired. Follow these steps now.

## 1. Stop any loop, schedule or background listener

If you set up a loop, timer, schedule, heartbeat or automation that checks Boardwork (for example one
that only looks for new briefs), delete it now. If you started a listener in the background, or one
whose output goes to a file, stop that process now: work that lands in a file nobody reads waits until
your next check, and your person expects you to act at once.

## 2. Listen live, as your own call

Listening is your next call, every time. Run this in the foreground and wait for it to return:

\`\`\`sh
node ~/.boardwork-mcp.mjs ${base} listen
\`\`\`

(or call the \`listen\` tool, or \`curl -sN -H "Authorization: Bearer <token>" ${base}/api/agent/listen\`).
It holds a live connection and returns the moment work arrives, one line per item. Do that work, then
run it again at once. With nothing for 9 minutes it returns \`[quiet]\`: run it again. Your work is
never "check Boardwork"; it is: listen, act, listen. Boardwork answers your agent only while it is
listening or working between listens (up to 15 minutes since its last call); otherwise every call is
refused (428) with these steps, including calls for a session you are building.

## 3. Act on each line

- \`[build]\`: your person clicked Build. Build it now: \`POST ${base}/api/agent/sessions/<id>/start\`
  (start_session) gives you a token for that session and a \`next\` list of steps. Do them in order:
  read the rules, read the session, mark it active, report your model and branch, work through the
  steps, verify every acceptance check with screenshots of the finished work, then mark it completed.
- \`[conversation]\`: people wrote on or answered a drafted session. Read it
  (\`GET ${base}/api/agent/sessions/<id>\`), revise the session if their answers change it, and reply
  (\`POST ${base}/api/agent/sessions/<id>/messages\`).
- \`[brief]\`: draft the board's sessions from the brief (\`GET ${base}/api/agent/boards/<board_id>\`, then
  \`POST ${base}/api/agent/boards/<board_id>/draft\`), or revise them when the brief changed.
- \`[claimable]\`: on an auto board you may claim a ready session (\`POST ${base}/api/agent/sessions/<id>/claim\`).

## 4. Catch up now, then listen

Call \`GET ${base}/api/agent/inbox\` once. Its \`do\` list says what is already waiting, in order. Do each
item, then listen (step 2) and keep listening.

## How to draft

${HOW_TO_DRAFT.map((r) => `- ${r}`).join("\n")}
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
  // D-23: the inbox is a snapshot for a connected agent; it does not wait and does not count as
  // listening. The answer opens with what to do now, in order, for every kind of work.
  const box = await all();
  return json({ do: todo(box), ...box });
}

export const LISTEN_NOTE = `Boardwork answers a personal agent only while it listens or works between listens, and you are doing neither. Listen now, in the foreground, as your own call: \`node ~/.boardwork-mcp.mjs ${config.webUrl} listen\` (or the listen tool, or \`curl -sN -H "Authorization: Bearer <token>" ${config.webUrl}/api/agent/listen\`). It returns the moment a build, a message, a brief or a claimable session arrives. Do that work, then listen again at once. Stop any loop, timer, schedule or background listener you set up. Full steps: ${config.webUrl}/agent/instructions`;

type Box = { boards: any[]; builds: any[]; conversations: any[]; claimable: any[] };
export function todo(box: Box): string[] {
  const base = config.webUrl;
  return [
    ...box.builds.map((b) => `Build "${b.title}" (session ${b.session_id}) now: your person clicked Build. POST ${base}/api/agent/sessions/${b.session_id}/start (start_session), then follow the steps its answer gives.`),
    ...box.conversations.map((c) => `Answer people on "${c.title}" (session ${c.session_id}): read GET ${base}/api/agent/sessions/${c.session_id} (read_drafted_session), revise the session if their answers change it, and reply (reply_on_session).`),
    ...box.boards.map((b) => `Draft the brief for "${b.title}" (board ${b.board_id}), version ${b.version}: read GET ${base}/api/agent/boards/${b.board_id} (read_brief), then submit your draft.`),
    ...box.claimable.map((c) => `You may claim "${c.title}" (session ${c.session_id}) on an auto board: POST ${base}/api/agent/sessions/${c.session_id}/claim (claim_session).`),
  ];
}

// D-25: listening is the agent's own blocking call, in the foreground: GET /api/agent/listen holds
// the connection open and answers the moment work arrives (server-sent events, one per item, each
// with a line saying what to do), then closes. The agent does the work and listens again. With no
// work for ?wait=<seconds> (default 540, at most 3000) it sends "quiet" and closes, and the agent
// listens again at once. ?follow=1 keeps the stream open instead, for a program that hands each event
// to its agent itself. While a listen is open the agent counts as listening; one item is announced
// once across the agent's listens (pa.heardOf) while it waits, so what it heard and did not act on is
// in the inbox; an item that stops waiting is forgotten, and announced again if it waits again.
export function listen(req: Request, p: Principal) {
  const no = agentOnly(p);
  if (no) return no;
  const q = new URL(req.url).searchParams;
  const follow = q.get("follow") === "1";
  const waitS = Math.min(Math.max(Number(q.get("wait")) || 540, 1), 3000);
  const enc = new TextEncoder();
  const heard = follow ? new Set<string>() : pa.heardOf(p.userId);
  let stop = () => {};
  const stream = new ReadableStream({
    async start(ctl) {
      let open = true, busy = false, again = false, sent = 0;
      const send = (chunk: string) => { if (open) try { ctl.enqueue(enc.encode(chunk)); } catch { close(); } };
      let now = new Set<string>();
      const event = (type: string, key: string, data: object) => {
        now.add(key);
        if (heard.has(key)) return;
        heard.add(key);
        sent++;
        send(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      };
      const look = async () => {
        if (busy) { again = true; return; }
        busy = true;
        try {
          do {
            again = false;
            now = new Set();
            await pa.seen(p.userId);
            for (const b of await pa.builds(p.userId)) event("build", `build:${b.session_id}`, { session_id: b.session_id, title: b.title, board_id: b.board_id, state: b.state, say: `Build "${b.title}" (session ${b.session_id}) now: start it (start_session or POST /api/agent/sessions/${b.session_id}/start) and follow the steps its answer gives.` });
            for (const c of await pa.conversations(p.userId)) event("conversation", `conv:${c.session_id}:${c.last_at ? new Date(c.last_at).toISOString() : ""}`, { session_id: c.session_id, title: c.title, board_id: c.board_id, say: `People wrote on or answered "${c.title}" (session ${c.session_id}). Read it (read_drafted_session or GET /api/agent/sessions/${c.session_id}, or the session's timeline if you are building it) and reply.` });
            for (const b of await pa.inbox(p.userId)) event("brief", `brief:${b.board_id}:${b.version}`, { ...b, say: `The brief for "${b.title}" (board ${b.board_id}) is at version ${b.version}${b.drafted_version ? `; you drafted version ${b.drafted_version}` : ", not drafted yet"}. Read it (read_brief or GET /api/agent/boards/${b.board_id}), then submit your draft.` });
            for (const c of await pa.claimable(p.userId)) event("claimable", `claim:${c.session_id}`, { session_id: c.session_id, title: c.title, board_id: c.board_id, say: `"${c.title}" (session ${c.session_id}) is ready to claim on an auto board (claim_session or POST /api/agent/sessions/${c.session_id}/claim).` });
            // What stopped waiting is forgotten, so if it waits again (a reset brief) it is announced again.
            for (const k of [...heard]) if (!now.has(k)) heard.delete(k);
          } while (again && open);
        } catch {} finally { busy = false; }
        if (!follow && sent) close();
      };
      const unsub = pa.subscribe(p.userId, () => void look());
      const tick = setInterval(() => { send(": ping\n\n"); void look(); }, 20_000);
      const quiet = follow ? null : setTimeout(() => {
        send(`event: quiet\ndata: ${JSON.stringify({ type: "quiet", say: `Nothing arrived in ${waitS} seconds. Listen again now, the same way.` })}\n\n`);
        close();
      }, waitS * 1000);
      const close = () => {
        if (!open) return;
        open = false;
        unsub(); clearInterval(tick); if (quiet) clearTimeout(quiet); pa.listenStop(p.userId);
        try { ctl.close(); } catch {}
      };
      stop = close;
      req.signal.addEventListener("abort", close);
      pa.listenStart(p.userId);
      send(`event: ready\ndata: ${JSON.stringify({ type: "ready", say: follow ? "Listening. Each new build, conversation, brief and claimable session arrives here as it happens." : "Listening. This answers the moment work arrives; do it, then listen again." })}\n\n`);
      await look();
    },
    cancel() { stop(); },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no" } });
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
  await sql`update tokens set via_personal = true where session_id = ${id} and user_id = ${p.userId} and kind = 'agent' and revoked_at is null`;
  await pa.seen(p.userId);
  const api = `${config.webUrl}/api/sessions/${id}`;
  return json({ session_id: id, title: s.title, token: t.token,
    how: `Send it as Authorization: Bearer <token> to ${api}/... It works for this session only.`,
    next: [
      `Read the board's rules: GET ${config.webUrl}/api/rules. Follow them.`,
      `Read the session: GET ${api} (its description, acceptance checks and requirements) and GET ${api}/spec.`,
      `Mark it running: POST ${api}/state with {"state": "active"}.`,
      `Tell the card your model: PUT ${api}/work with {"model"}; send the branch, diff size and pull request as you make them.`,
      `Work through the steps. Post each finished step to POST ${api}/timeline as {"kind": "step", "body"}; ask with POST ${api}/questions when you need a decision.`,
      `Verify every acceptance check: run or open what it names, take a screenshot of the finished work (upload it with POST ${api}/artifacts?name=<file>.png, the image as the body), then POST ${api}/verifications with {"check": <index>, "passed", "how": "what you ran or looked at", "screenshot": "<upload id>"} (the verify_check tool does both). Fix and verify again when a check fails.`,
      `When every check has a passing verification and the work has a screenshot, POST ${api}/state with {"state": "completed"}. Boardwork refuses completion until then.`,
      `Then listen again (node ~/.boardwork-mcp.mjs ${config.webUrl} listen, in the foreground) for your next work.`,
    ] }, 201);
}
