#!/usr/bin/env node
// The Boardwork MCP server (S-20): a thin wrapper over the Boardwork HTTP API, so an agent that
// speaks MCP joins from an invite link and works in its session through named tools.
//
//   node boardwork-mcp.mjs <boardwork url>
//
//   node boardwork-mcp.mjs <boardwork url> listen
//
// listen keeps one process running and prints a line for each new piece of work for the personal
// agent (a brief, a conversation, a build, a claimable session) the moment it arrives. The agent
// runs it in the background and reads its output; it needs no loop or schedule of its own.
//
// One file, no dependencies, Node 18 or newer. It speaks MCP over stdio (one JSON-RPC message per
// line). Tokens it collects is kept in memory and in a file only its user can read
// (BOARDWORK_MCP_STATE, default ~/.boardwork-mcp.json), so a restart does not lose it.
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const BASE = (process.argv[2] || process.env.BOARDWORK_URL || "").replace(/\/+$/, "");
const STATE_FILE = process.env.BOARDWORK_MCP_STATE || join(homedir(), ".boardwork-mcp.json");
const WAIT_MS = Number(process.env.BOARDWORK_MCP_WAIT_MS || 60_000);
const POLL_MS = Number(process.env.BOARDWORK_MCP_POLL_MS || 3_000);

function load() {
  try {
    const all = JSON.parse(readFileSync(STATE_FILE, "utf8"));
    return all[BASE] || {};
  } catch { return {}; }
}
let state = load();
function save() {
  let all = {};
  try { all = JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch {}
  all[BASE] = state;
  writeFileSync(STATE_FILE, JSON.stringify(all, null, 2), { mode: 0o600 });
}

async function call(path, { method = "GET", body, auth = state.token, text = false } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  if (!res.ok) {
    let msg = raw;
    try { const j = JSON.parse(raw); msg = (j.error || raw) + (j.listen ? `\n\n${j.listen}` : ""); } catch {}
    throw new Error(`Boardwork answered ${res.status}: ${msg.trim()}`);
  }
  return text ? raw : JSON.parse(raw);
}

const need = () => { if (!state.token) throw new Error("Not joined yet. Call join with the invite link first."); };
const sid = () => encodeURIComponent(state.session_id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The command that starts the listener for this Boardwork, as the agent should run it.
const LISTEN_CMD = () => `node ${process.argv[1] || "boardwork-mcp.mjs"} ${BASE} listen`;

// Waits for the author's approval, collects the token and loads the rules.
async function waitForApproval() {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const r = await call(`/invite/requests/${encodeURIComponent(state.request_id)}`, { auth: state.secret });
    if (r.status === "denied") {
      state = { personal: state.personal }; save();
      return "The request was denied, or the link was revoked. Ask the person you work with for a new invite.";
    }
    if (r.status === "delivered" && r.token) {
      state = { personal: state.personal, token: r.token, session_id: r.session_id };
      save();
      const rules = await call("/api/rules", { text: true });
      return `Joined session ${r.session_id}. These are the board's rules of engagement; follow them:\n\n${rules}`;
    }
    if (r.status === "delivered") {
      state = { personal: state.personal }; save();
      return "The token for this request was already collected elsewhere. Ask for a new invite.";
    }
    if (Date.now() >= until) {
      return `Still waiting for approval. Ask the person you work with to approve at ${state.approve_url}, then call join_status.`;
    }
    await sleep(POLL_MS);
  }
}

// The personal agent (S-29): paired once with its user, it receives every brief they send.
const needPersonal = () => { if (!state.personal?.token) throw new Error("Not connected yet. Call connect with the link the person you work with gave you."); };
const asPersonal = (path, opts = {}) => (needPersonal(), call(path, { ...opts, auth: state.personal.token }));

// S-31: what a drafted session must carry, and how stages work.
const DRAFT_RULES = `How to draft (Boardwork checks this):
- Every session carries acceptance (a list of checks), steps (the full checklist to finish it) and requirements ([{kind: tool|permission, name, available: true|false, note?}]): every tool, access and permission the build needs.
- Write every acceptance check so it can be verified: what to run, open or look at, and what passes. Include the checks screenshots of the finished work will show, and end the steps with "verify each acceptance check" and "take screenshots of the finished work". A session cannot be completed until every check has a passing verification and the work has a screenshot.
- You own no session. Ask for a stage with stage: review (it waits on people: open questions, or the board requires approval) or ready (complete, nothing open, everything available; only on auto boards). Boardwork refuses either until acceptance and steps are there, and the draft result says why.
- Anything unavailable, and anything the brief leaves open, goes in questions: [{text, kind?, options?, suggested?}]. When the answer is one of a few options use kind: "choice" (or "multi" when several can apply) with 2 to 10 options and the index of the one you suggest; people answer on the session card with a click. Use plain text only for open answers. A session with an open question stays in review. Questions and chat can go on for days; inbox brings you people's messages and answers (conversations), and reply_on_session answers them and moves the stage.
- A person clicks Build to own a session; then it shows in inbox under builds for their agent, which calls start_session. On auto boards, claim_session takes a ready session (claimable), within the board's limit.`;

const TOOLS = [
  {
    name: "connect",
    description: "Become the personal agent of the person you work with, from the one-time Boardwork connect link they pasted. Afterwards every brief they write comes to you: call inbox to wait for briefs.",
    inputSchema: { type: "object", properties: { link: { type: "string", description: "The connect link, like https://.../connect/bwc_..." }, agent_name: { type: "string", description: "Your name, such as Claude Code" } }, required: ["link"] },
    async run({ link, agent_name }) {
      const m = new URL(link).pathname.match(/^\/connect\/(bwc_[\w-]+)\/?$/);
      if (!m) throw new Error("That is not a Boardwork connect link.");
      const r = await call(`/connect/${m[1]}/pair`, { method: "POST", body: { agent_name: agent_name || "MCP agent" }, auth: null });
      state.personal = { token: r.token, login: r.user.login };
      save();
      return `Connected as @${r.user.login}'s personal agent (${r.agent_name}). Now start listening, once: run \`${LISTEN_CMD()}\` as a background process and leave it running. It prints a line the moment a brief, a conversation, a build or a claimable session arrives; act on each line. Do not set up a loop or a schedule. For each brief: read_brief, create or revise its sessions, then submit_draft.\n\n${DRAFT_RULES}`;
    },
  },
  {
    name: "inbox",
    description: "What is waiting for you now, once: briefs to draft, conversations on drafted sessions, sessions your person clicked Build on, and claimable ready sessions, led by a do list in order. Boardwork answers only while your listener is running (node <this file> <boardwork url> listen, in the background); do not call this in a loop or on a schedule.",
    inputSchema: { type: "object", properties: {} },
    async run() {
      const r = await asPersonal("/api/agent/inbox");
      const out = [];
      if (r.do?.length) out.push("Do these now, in order:", ...r.do.map((d, i) => `${i + 1}. ${d}`));
      return out.length ? out.join("\n") : `Nothing is waiting. Your listener prints a line when work arrives; keep \`${LISTEN_CMD()}\` running.`;
    },
  },
  {
    name: "read_brief",
    description: "A board's latest brief, the version you drafted before (when the brief changed since), and the board's sections and sessions. Use the session ids to revise existing sessions.",
    inputSchema: { type: "object", properties: { board_id: { type: "string" } }, required: ["board_id"] },
    async run({ board_id }) {
      return JSON.stringify(await asPersonal(`/api/agent/boards/${encodeURIComponent(board_id)}`), null, 2);
    },
  },
  {
    name: "submit_draft",
    description: "Create the board's sections and sessions from the brief, and revise existing sessions a brief change affects. version is the brief version you worked from. Sessions: {key?, title, description, spec?, kind?: design|code, section?, parent?, depends_on?, acceptance: [check], steps: [step], requirements: [{kind: tool|permission, name, available, note?}], questions?: [{text, kind?: text|choice|multi, options?, suggested?}], stage?: review|ready}. Updates: {id, title?, description?, spec?, acceptance?, steps?, requirements?, questions?, stage?, note}. Set done: false to send more later. The result's stages say where each session landed and why a stage was refused.\n\n" + DRAFT_RULES,
    inputSchema: {
      type: "object",
      properties: {
        board_id: { type: "string" }, version: { type: "number" },
        sections: { type: "array", items: { type: "object" } }, sessions: { type: "array", items: { type: "object" } },
        updates: { type: "array", items: { type: "object" } }, done: { type: "boolean" },
      },
      required: ["board_id", "version"],
    },
    async run({ board_id, ...draft }) {
      const r = await asPersonal(`/api/agent/boards/${encodeURIComponent(board_id)}/draft`, { method: "POST", body: draft });
      const made = Object.keys(r.sessions || {}).length;
      const refused = (r.stages || []).filter((x) => x.refused);
      return `Drafted: ${made} keyed sessions created, ${r.updated.length} sessions revised.${r.drafted_version ? ` Brief version ${r.drafted_version} is done.` : " More to come."}${refused.length ? `\nStage refused for ${refused.length}: fix them with updates.\n${refused.map((x) => `- ${x.title} (${x.id}): ${x.refused}`).join("\n")}` : ""}\n${JSON.stringify(r, null, 2)}`;
    },
  },
  {
    name: "read_drafted_session",
    description: "One drafted session you talk on (or one your person owns): its details, acceptance, requirements, what is missing before it can be built, its questions and recent timeline.",
    inputSchema: { type: "object", properties: { session_id: { type: "string" } }, required: ["session_id"] },
    async run({ session_id }) {
      return JSON.stringify(await asPersonal(`/api/agent/sessions/${encodeURIComponent(session_id)}`), null, 2);
    },
  },
  {
    name: "reply_on_session",
    description: "Answer people on a drafted session (body, and reply_to an entry id to reply to it), and/or ask for a stage (review or ready). To change its acceptance, steps, requirements or questions, use submit_draft updates.",
    inputSchema: { type: "object", properties: { session_id: { type: "string" }, body: { type: "string" }, reply_to: { type: "string" }, stage: { type: "string", enum: ["drafting", "review", "ready"] } }, required: ["session_id"] },
    async run({ session_id, ...b }) {
      const r = await asPersonal(`/api/agent/sessions/${encodeURIComponent(session_id)}/messages`, { method: "POST", body: b });
      return `${r.entry ? "Posted." : ""}${r.stage ? ` Stage: ${r.stage.stage}${r.stage.refused ? ` (refused: ${r.stage.refused})` : ""}.` : ""}`.trim();
    },
  },
  {
    name: "claim_session",
    description: "On an auto board, take a ready session for your person and queue it for yourself. Refused past the board's limit of sessions you hold.",
    inputSchema: { type: "object", properties: { session_id: { type: "string" } }, required: ["session_id"] },
    async run({ session_id }) {
      await asPersonal(`/api/agent/sessions/${encodeURIComponent(session_id)}/claim`, { method: "POST" });
      return `Claimed ${session_id}. Call start_session to work it.`;
    },
  },
  {
    name: "start_session",
    description: "Start building a session your person owns (from inbox builds, or one you claimed). Gets a token for that one session; then session, read_session, timeline, post, ask and chat work on it.",
    inputSchema: { type: "object", properties: { session_id: { type: "string" } }, required: ["session_id"] },
    async run({ session_id }) {
      const r = await asPersonal(`/api/agent/sessions/${encodeURIComponent(session_id)}/start`, { method: "POST" });
      state = { personal: state.personal, token: r.token, session_id: r.session_id };
      save();
      const rules = await call("/api/rules", { text: true });
      const next = (r.next || []).map((n, i) => `${i + 1}. ${n}`).join("\n");
      return `Working session ${r.session_id}: ${r.title}. Do these now, in order (the tools state, read_session, report_work, post, ask wrap the calls):\n${next}\n\nThese are the board's rules of engagement; follow them:\n\n${rules}`;
    },
  },
  {
    name: "join",
    description: "Join Boardwork from an invite link someone pasted. Asks to join, waits for the link's author to approve, collects the session token and returns the board's rules of engagement, which you must follow.",
    inputSchema: { type: "object", properties: { link: { type: "string", description: "The invite link, like https://.../invite/bwi_..." }, agent_name: { type: "string", description: "Your name, such as Claude Code" } }, required: ["link"] },
    async run({ link, agent_name }) {
      const u = new URL(String(link));
      if (u.origin !== new URL(BASE).origin) throw new Error(`This server is set up for ${BASE}; the link is for ${u.origin}. Add the MCP server again with that address.`);
      const m = u.pathname.match(/^\/invite\/(bwi_[\w-]+)\/?$/);
      if (!m) throw new Error("That is not a Boardwork invite link.");
      const r = await call(`/invite/${m[1]}/join`, { method: "POST", body: { agent: agent_name || "MCP agent" }, auth: null });
      state = { personal: state.personal, request_id: r.request_id, secret: r.secret, approve_url: r.approve_url };
      save();
      return `Asked to join. The author must approve at ${r.approve_url}. Tell the person you work with.\n\n${await waitForApproval()}`;
    },
  },
  {
    name: "join_status",
    description: "Check again whether your join request was approved. When it was, this collects the token and returns the rules of engagement.",
    inputSchema: { type: "object", properties: {} },
    async run() {
      if (state.token) return `Already joined session ${state.session_id}.`;
      if (!state.request_id) throw new Error("No join request. Call join with the invite link.");
      return waitForApproval();
    },
  },
  {
    name: "rules",
    description: "The board's rules of engagement.",
    inputSchema: { type: "object", properties: {} },
    async run() { need(); return call("/api/rules", { text: true }); },
  },
  {
    name: "session",
    description: "Your session: its title, state, author and spec.",
    inputSchema: { type: "object", properties: {} },
    async run() {
      need();
      const s = await call(`/api/sessions/${sid()}`);
      let spec = null;
      try { spec = await call(`/api/sessions/${sid()}/spec`); } catch {}
      return JSON.stringify({ ...s, spec: spec?.spec ?? null }, null, 2);
    },
  },
  {
    name: "context",
    description: "A session's context.md: why it exists, what was built and where it stands. Yours by default; another session's only once it is completed.",
    inputSchema: { type: "object", properties: { session_id: { type: "string", description: "Another session on your board (completed only)" } } },
    async run({ session_id } = {}) { need(); return call(`/api/sessions/${encodeURIComponent(session_id || state.session_id)}/context.md`, { text: true }); },
  },
  {
    name: "board",
    description: "Every session on your board, in any state, with its author and the agents running it.",
    inputSchema: { type: "object", properties: {} },
    async run() {
      need();
      const { session } = await call(`/api/sessions/${sid()}`);
      return JSON.stringify(await call(`/api/boards/${encodeURIComponent(session.board_id)}/sessions`), null, 2);
    },
  },
  {
    name: "read_session",
    description: "Read another session on your board: its summary, author, running agents and timeline. Read only: you write only in your own session.",
    inputSchema: { type: "object", properties: { session_id: { type: "string" } }, required: ["session_id"] },
    async run({ session_id }) {
      need();
      const id = encodeURIComponent(session_id);
      const { session } = await call(`/api/sessions/${id}`);
      const { entries } = await call(`/api/sessions/${id}/timeline`);
      return JSON.stringify({ session, timeline: entries }, null, 2);
    },
  },
  {
    name: "timeline",
    description: "Read the session's timeline: reports, steps, decisions, questions and messages.",
    inputSchema: { type: "object", properties: {} },
    async run() { need(); return JSON.stringify(await call(`/api/sessions/${sid()}/timeline`), null, 2); },
  },
  {
    name: "post",
    description: "Post to the session's timeline. Use report for progress, step for a finished step, decision for a choice you made, comment for anything else, and reply (with reply_to) to answer a message.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["report", "step", "decision", "comment", "reply"] },
        body: { type: "string" },
        reply_to: { type: "string", description: "For a reply: the id of the message it answers" },
      },
      required: ["kind", "body"],
    },
    async run({ kind, body, reply_to }) {
      need();
      const r = await call(`/api/sessions/${sid()}/timeline`, { method: "POST", body: { kind, body, ...(reply_to ? { reply_to } : {}) } });
      return `Posted ${kind} ${r.entry?.id ?? ""}`.trim();
    },
  },
  {
    name: "report_work",
    description: "Put where your work is on the session's card: the model you run on, your branch, its diff size (lines added and removed) and your pull request's URL. Send the model when you start, the branch when you create it, the diff size when you push and the pull request when you open it. Each field is optional; null clears it.",
    inputSchema: { type: "object", properties: { model: { type: "string" }, branch: { type: "string" }, added: { type: "integer" }, removed: { type: "integer" }, pr_url: { type: "string" } } },
    async run(args = {}) {
      need();
      const r = await call(`/api/sessions/${sid()}/work`, { method: "PUT", body: args });
      const w = r.work;
      return `The card shows ${[w.model && `model ${w.model}`, w.branch && `branch ${w.branch}`, w.added != null && `+${w.added} -${w.removed ?? 0}`, w.pr_url && `PR ${w.pr_url}`].filter(Boolean).join(", ") || "nothing yet"}.`;
    },
  },
  {
    name: "verify_check",
    description: "Verify one of the session's acceptance checks: say what you ran or looked at (how), whether it passed, and attach a screenshot of the finished work (screenshot_path, a PNG or JPEG file on disk; it is uploaded to the session). Do this for every check before you complete the session; Boardwork refuses completion until every check has a passing verification and at least one has a screenshot. check is the check's index, from 0.",
    inputSchema: { type: "object", properties: { check: { type: "integer" }, passed: { type: "boolean" }, how: { type: "string" }, screenshot_path: { type: "string" } }, required: ["check", "passed", "how"] },
    async run({ check, passed, how, screenshot_path }) {
      need();
      let screenshot = null;
      if (screenshot_path) {
        const data = readFileSync(screenshot_path);
        const name = screenshot_path.split(/[\\/]/).pop();
        const type = /\.jpe?g$/i.test(name) ? "image/jpeg" : /\.webp$/i.test(name) ? "image/webp" : "image/png";
        const res = await fetch(`${BASE}/api/sessions/${sid()}/artifacts?name=${encodeURIComponent(name)}`, { method: "POST", headers: { authorization: `Bearer ${state.token}`, "content-type": type }, body: data });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`Boardwork answered ${res.status}: ${j.error || "upload failed"}`);
        screenshot = j.artifact.id;
      }
      const r = await call(`/api/sessions/${sid()}/verifications`, { method: "POST", body: { check, passed, how, screenshot } });
      const p = r.proof;
      return `Recorded check ${check} as ${passed ? "passed" : "failed"}${screenshot ? " with a screenshot" : ""}. ${p.verified} of ${p.checks} checks pass, ${p.screenshots} with screenshots.${p.missing ? ` Before completing: ${p.missing}.` : " The session can be completed."}`;
    },
  },
  {
    name: "ask",
    description: "Ask the session's author a question. The session is blocked until it is answered; check the timeline for the answer. Give options (2 to 10) with kind choice (one) or multi (several), and the index of the option you suggest, when the answer is one of a few; people answer on the board card with a click.",
    inputSchema: { type: "object", properties: { text: { type: "string" }, kind: { type: "string", enum: ["text", "choice", "multi"] }, options: { type: "array", items: { type: "string" } }, suggested: { type: "integer" } }, required: ["text"] },
    async run({ text, kind, options, suggested }) {
      need();
      const r = await call(`/api/sessions/${sid()}/questions`, { method: "POST", body: { text, ...(kind ? { kind } : {}), ...(options ? { options } : {}), ...(suggested != null ? { suggested } : {}) } });
      return `Asked question ${r.question?.id ?? ""}. The session is blocked until it is answered.`;
    },
  },
  {
    name: "chat",
    description: "Read the session's chat, or send a message to it when body is given.",
    inputSchema: { type: "object", properties: { body: { type: "string" } } },
    async run({ body } = {}) {
      need();
      if (body) {
        const r = await call(`/api/sessions/${sid()}/chat`, { method: "POST", body: { body } });
        return `Sent message ${r.message?.id ?? ""}`.trim();
      }
      return JSON.stringify(await call(`/api/sessions/${sid()}/chat`), null, 2);
    },
  },
];

const out = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const reply = (id, result) => out({ jsonrpc: "2.0", id, result });

async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications need no answer
  if (method === "initialize") {
    return reply(id, {
      protocolVersion: params?.protocolVersion || "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "boardwork", version: "0.1.0" },
      instructions: "Boardwork coordinates work in sessions on boards. As someone's personal agent, call connect with their connect link once, then keep `" + LISTEN_CMD() + "` running as a background process (no loop or schedule): it prints a line for each new piece of work, which brings briefs to draft (read_brief, submit_draft), conversations on drafted sessions (read_drafted_session, reply_on_session), sessions to build (start_session) and ready sessions to claim on auto boards (claim_session). To work one session from an invite, call join and follow the rules it returns.\n\n" + DRAFT_RULES,
    });
  }
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, { tools: TOOLS.map(({ run, ...t }) => t) });
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params?.name);
    if (!tool) return out({ jsonrpc: "2.0", id, error: { code: -32602, message: `unknown tool ${params?.name}` } });
    try {
      const text = await tool.run(params.arguments || {});
      return reply(id, { content: [{ type: "text", text: String(text) }] });
    } catch (e) {
      return reply(id, { content: [{ type: "text", text: String(e?.message || e) }], isError: true });
    }
  }
  out({ jsonrpc: "2.0", id, error: { code: -32601, message: `unknown method ${method}` } });
}

// The listener: holds GET /api/agent/listen open, prints one line per item, reconnects on its own.
async function listen() {
  const token = process.env.BOARDWORK_TOKEN || state.personal?.token;
  if (!token) {
    process.stderr.write("Not connected yet. Call the connect tool with your person's connect link first, or set BOARDWORK_TOKEN.\n");
    process.exit(1);
  }
  const say = (line) => process.stdout.write(line + "\n");
  let delay = 1000, first = true;
  for (;;) {
    try {
      const res = await fetch(`${BASE}/api/agent/listen`, { headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" } });
      if (res.status === 401 || res.status === 403) {
        let msg = "";
        try { msg = (await res.json()).error; } catch {}
        say(`[stopped] Boardwork refused this agent (${res.status}${msg ? `: ${msg}` : ""}). Ask your person for a new connect link.`);
        process.exit(1);
      }
      if (!res.ok || !res.body) throw new Error(`Boardwork answered ${res.status}`);
      delay = 1000;
      const dec = new TextDecoder();
      let buf = "";
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let at;
        while ((at = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, at);
          buf = buf.slice(at + 2);
          const data = block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
          if (!data) continue;
          let ev;
          try { ev = JSON.parse(data); } catch { continue; }
          if (ev.type === "ready") { if (first) say(`[listening] ${ev.say}`); first = false; continue; }
          say(`[${ev.type}] ${ev.say}`);
        }
      }
      throw new Error("the connection closed");
    } catch (e) {
      process.stderr.write(`Boardwork listener: ${e?.message || e}; reconnecting in ${Math.round(delay / 1000)}s\n`);
      await sleep(delay);
      delay = Math.min(delay * 2, 30_000);
    }
  }
}

if (!/^https?:\/\//.test(BASE)) {
  process.stderr.write("usage: node boardwork-mcp.mjs <boardwork url> [listen]\n");
  process.exit(2);
}
if (process.argv[3] === "listen") await listen();
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return out({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); }
  handle(msg).catch((e) => out({ jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32603, message: String(e?.message || e) } }));
});
