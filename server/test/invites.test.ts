// S-20: agent invite links. Pasting a link into an agent lets it join with its author's approval.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "../src/db";
import { api, board, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
});
afterAll(() => { srv.stop(true); });

const tokenOf = (url: string) => url.split("/invite/")[1]!;

async function setup(expires?: string) {
  const author = await user();
  const b = await board(author.id, "Shop");
  const s = await session(b, author.id, "Checkout");
  const r = await api(base, `/api/sessions/${s}/agent-invites`, { method: "POST", token: author.token, body: expires ? { expires } : {} });
  expect(r.status).toBe(201);
  return { author, b, s, invite: r.data.invite, token: tokenOf(r.data.url) };
}

// What an agent with nothing but the link does: read it, ask to join, wait, collect, load the rules.
async function askToJoin(token: string, agent = "Claude Code") {
  const j = await api(base, `/invite/${token}/join`, { method: "POST", body: { agent } });
  expect(j.status).toBe(201);
  return j.data as { request_id: string; secret: string; approve_url: string };
}
const poll = (id: string, secret: string) => api(base, `/invite/requests/${id}`, { headers: { authorization: `Bearer ${secret}` } });

describe("agent invite links", () => {
  test("pasting a session link into an agent with no other setup lets it join with its author's approval", async () => {
    const { author, s, token } = await setup();

    // The link itself is the instructions: MCP first, the raw API as the fallback.
    const page = await api(base, `/invite/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/markdown");
    expect(page.data).toContain('the session "Checkout" on the board "Shop"');
    expect(page.data.indexOf("Option 1: the Boardwork MCP server")).toBeLessThan(page.data.indexOf("Option 2: the HTTP API"));
    expect(page.data).toContain("/api/rules");
    expect(page.data).toContain("Never sign in to Boardwork yourself");

    const req = await askToJoin(token);
    expect(req.approve_url).toEndWith(`/agent-requests/${req.request_id}`);

    // The author is told, and sees the request waiting.
    const [n] = await sql`select kind, title, url from notifications where user_id = ${author.id} order by id desc limit 1`;
    expect(n).toMatchObject({ kind: "agent", title: "Claude Code asks to join Checkout", url: `/agent-requests/${req.request_id}` });
    expect((await api(base, "/api/agent-requests", { token: author.token })).data.requests.map((r: any) => r.id)).toEqual([req.request_id]);

    // Until approved there is no token.
    expect((await poll(req.request_id, req.secret)).data).toEqual({ status: "pending" });
    const ap = await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: author.token, body: {} });
    expect(ap.status).toBe(200);

    const got = await poll(req.request_id, req.secret);
    expect(got.data.status).toBe("delivered");
    expect(got.data.session_id).toBe(s);
    const agent = got.data.token as string;
    expect(agent).toStartWith("bwa_");

    // The token is handed over once.
    const again = await poll(req.request_id, req.secret);
    expect(again.data.status).toBe("delivered");
    expect(again.data.token).toBeNull();

    // It acts for the author in that one session.
    const me = await api(base, "/api/me", { token: agent });
    expect(me.data).toMatchObject({ kind: "agent", session_id: s, user: { id: author.id } });

    // It loads the rules before it may change anything.
    const blocked = await api(base, `/api/sessions/${s}/timeline`, { method: "POST", token: agent, body: { kind: "report", body: "Starting." } });
    expect(blocked.status).toBe(428);
    expect(blocked.data.error).toContain("GET /api/rules");
    const rules = await api(base, "/api/rules", { token: agent });
    expect(rules.status).toBe(200);
    expect(rules.data).toContain("# Rules of engagement");
    const ok = await api(base, `/api/sessions/${s}/timeline`, { method: "POST", token: agent, body: { kind: "report", body: "Starting." } });
    expect(ok.status).toBe(201);
  });

  test("a revoked link gives the agent no instructions", async () => {
    const { author, token, invite } = await setup();
    const req = await askToJoin(token);
    const del = await api(base, `/api/agent-invites/${invite.id}`, { method: "DELETE", token: author.token });
    expect(del.status).toBe(200);

    const page = await api(base, `/invite/${token}`);
    expect(page.status).toBe(404);
    expect(page.data).toContain("not valid");
    expect(page.data).not.toContain("/api/rules");
    expect(page.data).not.toContain("Option 1");
    expect((await api(base, `/invite/${token}/join`, { method: "POST", body: { agent: "x" } })).status).toBe(404);

    // A request made before the revoke cannot be approved or collected.
    expect((await poll(req.request_id, req.secret)).data).toEqual({ status: "denied" });
    expect((await api(base, "/api/agent-requests", { token: author.token })).data.requests).toEqual([]);
    expect((await api(base, `/api/sessions/${invite.session_id}/agent-invites`, { token: author.token })).data.invites).toEqual([]);
  });

  test("links expire", async () => {
    const { token, invite } = await setup("1h");
    expect(new Date(invite.expires_at).getTime()).toBeGreaterThan(Date.now() + 3_500_000);
    await sql`update agent_invites set expires_at = now() - interval '1 second' where id = ${invite.id}`;
    expect((await api(base, `/invite/${token}`)).status).toBe(404);
    const never = await setup("never");
    expect(never.invite.expires_at).toBeNull();
    expect((await api(base, `/api/sessions/${never.s}/agent-invites`, { method: "POST", token: never.author.token, body: { expires: "2y" } })).status).toBe(400);
  });

  test("an approval after the link expired delivers nothing", async () => {
    const { author, token, invite } = await setup();
    const req = await askToJoin(token);
    await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: author.token, body: {} });
    await sql`update agent_invites set expires_at = now() - interval '1 second' where id = ${invite.id}`;
    expect((await poll(req.request_id, req.secret)).data).toEqual({ status: "denied" });
  });

  test("a denied agent gets nothing, and a wrong secret learns nothing", async () => {
    const { author, token } = await setup();
    const req = await askToJoin(token);
    expect((await poll(req.request_id, "bwr_wrong")).status).toBe(404);
    expect((await api(base, `/invite/requests/${req.request_id}`)).status).toBe(404);
    const d = await api(base, `/api/agent-requests/${req.request_id}/deny`, { method: "POST", token: author.token });
    expect(d.data.request.status).toBe("denied");
    expect((await poll(req.request_id, req.secret)).data).toEqual({ status: "denied" });
    expect((await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: author.token, body: {} })).status).toBe(409);
  });

  test("only the link's author approves, and only people make invites", async () => {
    const { author, b, s, token } = await setup();
    const other = await user();
    await member(b, other.id);
    const req = await askToJoin(token);
    expect((await api(base, `/api/agent-requests/${req.request_id}`, { token: other.token })).status).toBe(404);
    expect((await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: other.token, body: {} })).status).toBe(404);

    const watcher = await user();
    await member(b, watcher.id, "watcher");
    expect((await api(base, `/api/sessions/${s}/agent-invites`, { method: "POST", token: watcher.token, body: {} })).status).toBe(403);
    const stranger = await user();
    expect((await api(base, `/api/sessions/${s}/agent-invites`, { method: "POST", token: stranger.token, body: {} })).status).toBe(404);

    await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: author.token, body: {} });
    const agent = (await poll(req.request_id, req.secret)).data.token;
    await api(base, "/api/rules", { token: agent });
    expect((await api(base, `/api/sessions/${s}/agent-invites`, { method: "POST", token: agent, body: {} })).status).toBe(403);
  });

  test("a board link lets the author pick the session when approving", async () => {
    const author = await user();
    const b = await board(author.id, "Shop");
    const s1 = await session(b, author.id, "Cart");
    const s2 = await session(b, author.id, "Search");
    await session(b, author.id, "Old", "completed");
    const other = await session(await board(author.id), author.id, "Elsewhere");
    const r = await api(base, `/api/boards/${b}/agent-invites`, { method: "POST", token: author.token, body: { expires: "1d" } });
    expect(r.status).toBe(201);
    const page = await api(base, `/invite/${tokenOf(r.data.url)}`);
    expect(page.data).toContain('the board "Shop"');

    const req = await askToJoin(tokenOf(r.data.url), "Codex");
    const one = await api(base, `/api/agent-requests/${req.request_id}`, { token: author.token });
    expect(one.data.request.board_invite).toBe(true);
    expect(one.data.sessions.map((x: any) => x.title)).toEqual(["Cart", "Search"]);
    expect((await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: author.token, body: {} })).status).toBe(400);
    expect((await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: author.token, body: { session_id: other } })).status).toBe(400);
    expect((await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: author.token, body: { session_id: s2 } })).status).toBe(200);
    const got = await poll(req.request_id, req.secret);
    expect(got.data.session_id).toBe(s2);
    // The token works only in the picked session; S-21 lets it read the others on the board.
    await api(base, "/api/rules", { token: got.data.token });
    expect((await api(base, `/api/sessions/${s1}/chat`, { method: "POST", token: got.data.token, body: { body: "hi" } })).status).toBe(403);
  });

  test("the board's owner edits the rules; agents get the board's own", async () => {
    const { author, b, s, token } = await setup();
    const m = await user();
    await member(b, m.id);
    expect((await api(base, `/api/boards/${b}/rules`, { token: m.token })).data.rules.custom).toBe(false);
    expect((await api(base, `/api/boards/${b}/rules`, { method: "PUT", token: m.token, body: { markdown: "x" } })).status).toBe(403);
    const put = await api(base, `/api/boards/${b}/rules`, { method: "PUT", token: author.token, body: { markdown: "# Our rules\n\nShip small." } });
    expect(put.data.rules).toEqual({ markdown: "# Our rules\n\nShip small.", custom: true, source: "board" });

    const req = await askToJoin(token);
    await api(base, `/api/agent-requests/${req.request_id}/approve`, { method: "POST", token: author.token, body: {} });
    const agent = (await poll(req.request_id, req.secret)).data.token;
    expect((await api(base, "/api/rules", { token: agent })).data).toContain("Ship small.");
    expect((await api(base, `/api/sessions/${s}/chat`, { method: "POST", token: agent, body: { body: "hi" } })).status).toBe(201);

    const reset = await api(base, `/api/boards/${b}/rules`, { method: "PUT", token: author.token, body: { markdown: null } });
    expect(reset.data.rules.custom).toBe(false);
  });

  test("tokens an author issues directly are not held back by the rules", async () => {
    const author = await user();
    const b = await board(author.id);
    const s = await session(b, author.id);
    const t = await api(base, "/api/agent-tokens", { method: "POST", token: author.token, body: { session_id: s } });
    expect((await api(base, `/api/sessions/${s}/timeline`, { method: "POST", token: t.data.token, body: { kind: "report", body: "go" } })).status).toBe(201);
  });
});

// The MCP server wraps the same flow for agents that speak MCP.
describe("the Boardwork MCP server", () => {
  test("joins from a link, waits for approval, loads the rules and posts", async () => {
    const { author, s, token } = await setup();
    const dir = mkdtempSync(join(tmpdir(), "bw-mcp-"));
    const child = spawn("node", [new URL("../../packages/mcp/boardwork-mcp.mjs", import.meta.url).pathname, base], {
      env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: "0", BOARDWORK_MCP_STATE: join(dir, "state.json"), BOARDWORK_MCP_WAIT_MS: "300", BOARDWORK_MCP_POLL_MS: "100", NODE_NO_WARNINGS: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const waiting = new Map<number, (m: any) => void>();
    createInterface({ input: child.stdout! }).on("line", (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); });
    let n = 0;
    const rpc = (method: string, params: object = {}) => new Promise<any>((r) => { const id = ++n; waiting.set(id, r); child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
    const tool = async (name: string, args: object = {}) => {
      const r = await rpc("tools/call", { name, arguments: args });
      return { text: r.result.content[0].text as string, error: !!r.result.isError };
    };
    try {
      expect((await rpc("initialize", { protocolVersion: "2024-11-05" })).result.serverInfo.name).toBe("boardwork");
      const names = (await rpc("tools/list")).result.tools.map((t: any) => t.name);
      expect(names).toEqual(expect.arrayContaining(["join", "join_status", "session", "timeline", "post", "ask", "chat", "rules", "context"]));

      expect((await tool("join", { link: `https://elsewhere.example/invite/${token}` })).error).toBe(true);
      expect((await tool("post", { kind: "report", body: "x" })).text).toContain("Not joined yet");

      const asked = await tool("join", { link: `${base}/invite/${token}`, agent_name: "Test agent" });
      expect(asked.text).toContain("Still waiting for approval");
      const id = /agent-requests\/([\w-]+)/.exec(asked.text)![1]!;
      await api(base, `/api/agent-requests/${id}/approve`, { method: "POST", token: author.token, body: {} });

      const joined = await tool("join_status");
      expect(joined.text).toContain(`Joined session ${s}`);
      expect(joined.text).toContain("Rules of engagement");
      const posted = await tool("post", { kind: "report", body: "Reading the spec." });
      expect(posted.error).toBe(false);
      const [e] = await sql`select body from timeline_entries where session_id = ${s} and kind = 'report'`;
      expect(e.body).toBe("Reading the spec.");
      expect((await tool("session")).text).toContain("Checkout");
    } finally {
      child.kill();
    }
  }, 15_000);
});
