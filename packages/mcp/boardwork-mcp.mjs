#!/usr/bin/env node
// The Boardwork MCP server (S-20): a thin wrapper over the Boardwork HTTP API, so an agent that
// speaks MCP joins from an invite link and works in its session through named tools.
//
//   node boardwork-mcp.mjs <boardwork url>
//
// One file, no dependencies, Node 18 or newer. It speaks MCP over stdio (one JSON-RPC message per
// line). The session token it collects is kept in memory and in a file only its user can read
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
    try { msg = JSON.parse(raw).error || raw; } catch {}
    throw new Error(`Boardwork answered ${res.status}: ${msg.trim()}`);
  }
  return text ? raw : JSON.parse(raw);
}

const need = () => { if (!state.token) throw new Error("Not joined yet. Call join with the invite link first."); };
const sid = () => encodeURIComponent(state.session_id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Waits for the author's approval, collects the token and loads the rules.
async function waitForApproval() {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const r = await call(`/invite/requests/${encodeURIComponent(state.request_id)}`, { auth: state.secret });
    if (r.status === "denied") {
      state = {}; save();
      return "The request was denied, or the link was revoked. Ask the person you work with for a new invite.";
    }
    if (r.status === "delivered" && r.token) {
      state = { token: r.token, session_id: r.session_id };
      save();
      const rules = await call("/api/rules", { text: true });
      return `Joined session ${r.session_id}. These are the board's rules of engagement; follow them:\n\n${rules}`;
    }
    if (r.status === "delivered") {
      state = {}; save();
      return "The token for this request was already collected elsewhere. Ask for a new invite.";
    }
    if (Date.now() >= until) {
      return `Still waiting for approval. Ask the person you work with to approve at ${state.approve_url}, then call join_status.`;
    }
    await sleep(POLL_MS);
  }
}

const TOOLS = [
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
      state = { request_id: r.request_id, secret: r.secret, approve_url: r.approve_url };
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
    name: "ask",
    description: "Ask the session's author a question. The session is blocked until it is answered; check the timeline for the answer.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    async run({ text }) {
      need();
      const r = await call(`/api/sessions/${sid()}/questions`, { method: "POST", body: { text } });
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
      instructions: "Boardwork coordinates work in sessions on boards. Start with join and the invite link you were given, then follow the rules it returns.",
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

if (!/^https?:\/\//.test(BASE)) {
  process.stderr.write("usage: node boardwork-mcp.mjs <boardwork url>\n");
  process.exit(2);
}
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return out({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); }
  handle(msg).catch((e) => out({ jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32603, message: String(e?.message || e) } }));
});
