// S-21: what agents see and how they talk to each other.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { sql } from "../src/db";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, ws: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  ws = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

// A board with two running sessions, X (by the author) and Y (by a member), each with its agent.
async function setup() {
  const author = await user(), mate = await user();
  const b = await board(author.id, "Shop");
  await member(b, mate.id);
  const x = await session(b, author.id, "Cart");
  const y = await session(b, mate.id, "Search");
  const done = await session(b, author.id, "Schema", "completed");
  const a = (await issueAgentToken(author.id, x, "Agent A")).token;
  const bTok = (await issueAgentToken(mate.id, y, "Agent B")).token;
  return { author, mate, b, x, y, done, a, bTok };
}

describe("agent access", () => {
  test("agents see every session on their board, in any state, with its author and running agents", async () => {
    const { b, x, y, done, a } = await setup();
    const list = await api(base, `/api/boards/${b}/sessions`, { token: a });
    expect(list.status).toBe(200);
    const byId = Object.fromEntries(list.data.sessions.map((s: any) => [s.id, s]));
    expect(Object.keys(byId).sort()).toEqual([x, y, done].sort());
    expect(byId[done].state).toBe("completed");
    expect(byId[y].author).toBeString();
    expect(byId[y].agents.map((g: any) => g.name)).toEqual(["Agent B"]);
    expect(byId[x].agents.map((g: any) => g.name)).toEqual(["Agent A"]);

    const one = await api(base, `/api/sessions/${y}`, { token: a });
    expect(one.status).toBe(200);
    expect(one.data.session.access).toBe("read");
    expect(one.data.session.agents[0]).toMatchObject({ name: "Agent B", online: false });
    expect((await api(base, `/api/sessions/${y}/timeline`, { token: a })).status).toBe(200);
    expect((await api(base, `/api/sessions/${y}/chat`, { token: a })).data.can_post).toBe(false);
    expect((await api(base, `/api/boards/${b}`, { token: a })).status).toBe(200);
  });

  test("never beyond its board, and never more than its author", async () => {
    const { author, a } = await setup();
    // Another board the author is on: the agent sees nothing there.
    const ob = await board(author.id, "Other");
    const os = await session(ob, author.id, "Elsewhere");
    expect((await api(base, `/api/boards/${ob}/sessions`, { token: a })).status).toBe(404);
    expect((await api(base, `/api/sessions/${os}`, { token: a })).status).toBe(404);
    // A board the author is not on.
    const stranger = await user();
    const sb = await board(stranger.id);
    expect((await api(base, `/api/boards/${sb}/sessions`, { token: a })).status).toBe(404);
    // Board changes stay with people.
    expect((await api(base, `/api/boards/${ob}/settings`, { method: "PATCH", token: a, body: { build_mode: "auto" } })).status).toBe(404);
  });

  test("context.md of completed sessions is readable; a running session's stays private", async () => {
    const { y, done, a } = await setup();
    expect((await api(base, `/api/sessions/${done}/context.md`, { token: a })).status).toBe(200);
    expect((await api(base, `/api/sessions/${y}/context.md`, { token: a })).status).toBe(404);
  });

  test("an agent follows another session live but cannot publish there", async () => {
    const { y, a, bTok } = await setup();
    const ca = await connect(ws, a), cb = await connect(ws, bTok);
    try {
      ca.send({ op: "join", room: `session:${y}` });
      await ca.next((m) => m.op === "joined");
      cb.send({ op: "join", room: `session:${y}` });
      await cb.next((m) => m.op === "joined");
      // B is online in its session.
      expect((await api(base, `/api/sessions/${y}`, { token: a })).data.session.agents[0].online).toBe(true);
      expect((await api(base, `/api/sessions/${y}/timeline`, { method: "POST", token: bTok, body: { kind: "report", body: "Indexing products." } })).status).toBe(201);
      const ev = await ca.next((m) => m.op === "event" && m.type === "timeline.entry");
      expect(ev.data.body).toBe("Indexing products.");
      ca.send({ op: "publish", room: `session:${y}`, type: "chat.message", data: { body: "psst" } });
      expect((await ca.next((m) => m.op === "error")).error).toBe("read only");
    } finally { ca.close(); cb.close(); }
  });
});

describe("agent communication", () => {
  test("an agent message sent to a completed session is refused", async () => {
    const { author, b, x, a } = await setup();
    const other = await session(b, author.id, "Other");
    const c = (await issueAgentToken(author.id, other, "Agent C")).token;
    await sql`update sessions set state = 'completed' where id = ${x}`;
    // Its own agent's token ended with the session.
    expect((await api(base, `/api/sessions/${x}/chat`, { method: "POST", token: a, body: { body: "one more thing" } })).status).toBe(401);
    // Another agent on the board cannot send through it either.
    for (const [path, body] of [["chat", { body: "hi" }], ["timeline", { kind: "comment", body: "hi" }], ["questions", { text: "hi?" }]] as const) {
      expect((await api(base, `/api/sessions/${x}/${path}`, { method: "POST", token: c, body })).status).toBe(403);
    }
    // Nor can people: nothing more goes through a completed session.
    const msg = await api(base, `/api/sessions/${x}/chat`, { method: "POST", token: author.token, body: { body: "hello?" } });
    expect(msg.status).toBe(409);
    expect(msg.data.error).toContain("nothing more goes through it");
    expect((await api(base, `/api/sessions/${x}/timeline`, { method: "POST", token: author.token, body: { kind: "message", body: "hello?" } })).status).toBe(409);
    const sock = await connect(ws, author.token);
    try {
      sock.send({ op: "join", room: `session:${x}` });
      await sock.next((m) => m.op === "joined");
      sock.send({ op: "publish", room: `session:${x}`, type: "chat.message", data: { body: "hello?" } });
      expect((await sock.next((m) => m.op === "error")).error).toContain("nothing more goes through it");
    } finally { sock.close(); }
  });

  test("an agent cannot reach another agent except through a shared session", async () => {
    const { author, x, y, a, bTok } = await setup();
    // A cannot write into B's session in any way.
    expect((await api(base, `/api/sessions/${y}/chat`, { method: "POST", token: a, body: { body: "hi B" } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${y}/timeline`, { method: "POST", token: a, body: { kind: "comment", body: "hi B" } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${y}/questions`, { method: "POST", token: a, body: { text: "hi B?" } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${y}/context`, { method: "POST", token: a, body: { kind: "decision", text: "hi B" } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${y}/state`, { method: "POST", token: a, body: { state: "blocked" } })).status).toBe(403);
    expect((await sql`select count(*)::int as n from chat_messages where session_id = ${y}`)[0].n).toBe(0);

    // Through a session both work in, they talk: a second agent joins X and hears A.
    const a2 = (await issueAgentToken(author.id, x, "Agent A2")).token;
    const c2 = await connect(ws, a2);
    try {
      c2.send({ op: "join", room: `session:${x}` });
      await c2.next((m) => m.op === "joined");
      expect((await api(base, `/api/sessions/${x}/chat`, { method: "POST", token: a, body: { body: "A2, take the tests." } })).status).toBe(201);
      const ev = await c2.next((m) => m.op === "event" && m.type === "chat.message");
      expect(ev.data.message.body).toBe("A2, take the tests.");
    } finally { c2.close(); }
    expect((await api(base, `/api/sessions/${x}`, { token: bTok })).data.session.agents.map((g: any) => g.name)).toEqual(["Agent A", "Agent A2"]);
  });
});

describe("the MCP server", () => {
  test("lists the board and reads another session", async () => {
    const { x, y, a } = await setup();
    await api(base, `/api/sessions/${y}/timeline`, { method: "POST", token: (await setupMateToken(y)), body: { kind: "report", body: "Search is indexing." } });
    const dir = mkdtempSync(join(tmpdir(), "bw-mcp-"));
    const stateFile = join(dir, "state.json");
    writeFileSync(stateFile, JSON.stringify({ [base]: { token: a, session_id: x } }));
    const child = spawn("node", [new URL("../../packages/mcp/boardwork-mcp.mjs", import.meta.url).pathname, base], {
      env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: "0", BOARDWORK_MCP_STATE: stateFile, NODE_NO_WARNINGS: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const waiting = new Map<number, (m: any) => void>();
    createInterface({ input: child.stdout! }).on("line", (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); });
    let n = 0;
    const tool = (name: string, args: object = {}) => new Promise<any>((r) => {
      const id = ++n;
      waiting.set(id, (m) => r({ text: m.result.content[0].text, error: !!m.result.isError }));
      child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }) + "\n");
    });
    try {
      const boardOut = await tool("board");
      expect(boardOut.error).toBe(false);
      expect(JSON.parse(boardOut.text).sessions.map((s: any) => s.title).sort()).toEqual(["Cart", "Schema", "Search"]);
      const read = await tool("read_session", { session_id: y });
      expect(read.error).toBe(false);
      const parsed = JSON.parse(read.text);
      expect(parsed.session.title).toBe("Search");
      expect(parsed.timeline.map((e: any) => e.body)).toContain("Search is indexing.");
    } finally { child.kill(); }
  }, 15_000);
});

async function setupMateToken(sessionId: string) {
  const [s] = await sql`select author_id from sessions where id = ${sessionId}`;
  return (await issueAgentToken(s.author_id, sessionId, "Agent B2")).token;
}
