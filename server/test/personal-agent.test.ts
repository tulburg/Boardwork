// The personal agent: a user pairs one agent, every brief they send goes to it, and each new brief
// version goes back to it to revise the sessions it affects.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { sql } from "../src/db";
import { api, connect, listen, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, ws: string;
beforeAll(async () => {
  process.env.BOARDWORK_LISTEN_GRACE_MS = "100";
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  ws = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const codeOf = (url: string) => url.split("/connect/")[1]!;

async function paired(name = "Claude Code") {
  const u = await user();
  const link = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
  const r = await api(base, `/connect/${codeOf(link.data.url)}/pair`, { method: "POST", body: { agent_name: name } });
  return { u, agent: r.data.token as string, link: link.data.url as string, pair: r };
}

describe("pairing", () => {
  test("a one-time link pairs the user's agent, and the user sees it", async () => {
    const u = await user();
    expect((await api(base, "/api/me", { token: u.token })).data.agent).toBeNull();
    const link = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
    expect(link.status).toBe(201);
    const code = codeOf(link.data.url);
    const page = await fetch(`${base}/connect/${code}`, { tls: { rejectUnauthorized: false } } as any);
    expect(await page.text()).toContain("# Connect to Boardwork");
    const r = await api(base, `/connect/${code}/pair`, { method: "POST", body: { agent_name: "Claude Code" } });
    expect(r.status).toBe(201);
    expect(r.data.token).toStartWith("bwp_");
    // The link works once.
    expect((await api(base, `/connect/${code}/pair`, { method: "POST", body: {} })).status).toBe(404);
    const me = await api(base, "/api/me", { token: u.token });
    expect(me.data.agent.name).toBe("Claude Code");
    expect((await api(base, "/api/me", { token: r.data.token })).data.kind).toBe("personal");
  });

  test("a new link replaces the old one, and pairing again replaces the old agent", async () => {
    const { u, agent, link } = await paired("First");
    const again = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
    const second = await api(base, `/connect/${codeOf(again.data.url)}/pair`, { method: "POST", body: { agent_name: "Second" } });
    expect(second.status).toBe(201);
    expect((await api(base, "/api/agent/inbox", { token: agent })).status).toBe(401);
    expect((await api(base, "/api/agent", { token: u.token })).data.agent.name).toBe("Second");
    const third = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
    await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
    expect((await api(base, `/connect/${codeOf(third.data.url)}/pair`, { method: "POST", body: {} })).status).toBe(404);
    expect(link).not.toBe(third.data.url);
  });

  test("an expired link does not pair, and unpairing revokes the agent", async () => {
    const u = await user();
    const link = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
    await sql`update agent_pairings set expires_at = now() - interval '1 minute' where user_id = ${u.id}`;
    expect((await api(base, `/connect/${codeOf(link.data.url)}/pair`, { method: "POST", body: {} })).status).toBe(404);
    const p = await paired();
    expect((await api(base, "/api/agent", { method: "DELETE", token: p.u.token })).status).toBe(200);
    expect((await api(base, "/api/agent/inbox", { token: p.agent })).status).toBe(401);
  });

  test("the agent's token reaches only its own routes, and only the user pairs", async () => {
    const { agent } = await paired();
    expect((await api(base, "/api/boards", { token: agent })).status).toBe(403);
    expect((await api(base, "/api/agent/pairings", { method: "POST", token: agent })).status).toBe(403);
    const other = await user();
    expect((await api(base, "/api/agent/inbox", { token: other.token })).status).toBe(403);
  });
});

describe("briefs go to the agent", () => {
  test("the agent drafts a new board's sessions from its brief", async () => {
    const { u, agent } = await paired();
    await listen(base, agent);
    const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Recipes\n\nA recipe sharing app." } })).data.board.id;
    const inbox = await api(base, "/api/agent/inbox", { token: agent });
    expect(inbox.data.boards).toEqual([expect.objectContaining({ board_id: b, version: 1, drafted_version: null })]);
    const read = await api(base, `/api/agent/boards/${b}`, { token: agent });
    expect(read.data.brief.markdown).toContain("recipe sharing");
    expect(read.data.previous).toBeNull();
    const d = await api(base, `/api/agent/boards/${b}/draft`, { method: "POST", token: agent, body: {
      version: 1, sections: [{ key: "core", title: "Core" }],
      sessions: [{ key: "list", title: "Recipe list page", section: "core" }, { title: "Recipe detail page", section: "core", depends_on: ["list"] }],
    } });
    expect(d.status).toBe(201);
    expect(Object.keys(d.data.sessions)).toEqual(["list"]);
    expect((await sql`select count(*)::int as n from sessions where board_id = ${b}`)[0].n).toBe(2);
    expect((await sql`select draft_state, drafted_version from boards where id = ${b}`)[0]).toEqual({ draft_state: "drafted", drafted_version: 1 });
    expect((await api(base, "/api/agent/inbox", { token: agent })).data.boards).toEqual([]);
  });

  test("a new brief version goes back to the agent, which revises the sessions it affects", async () => {
    const { u, agent } = await paired();
    await listen(base, agent);
    const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Shop\n\nSell shoes." } })).data.board.id;
    const first = await api(base, `/api/agent/boards/${b}/draft`, { method: "POST", token: agent, body: { version: 1, sessions: [{ key: "cart", title: "Cart page" }] } });
    const cart = first.data.sessions.cart as string;
    await api(base, `/api/boards/${b}/brief`, { method: "PUT", token: u.token, body: { markdown: "# Shop\n\nSell shoes and socks. The cart holds both." } });
    expect((await sql`select draft_state from boards where id = ${b}`)[0].draft_state).toBe("waiting");
    expect((await api(base, "/api/agent/inbox", { token: agent })).data.boards).toEqual([expect.objectContaining({ board_id: b, version: 2, drafted_version: 1 })]);
    const read = await api(base, `/api/agent/boards/${b}`, { token: agent });
    expect(read.data.previous.version).toBe(1);
    expect(read.data.sessions.map((s: any) => s.id)).toEqual([cart]);
    const r = await api(base, `/api/agent/boards/${b}/draft`, { method: "POST", token: agent, body: {
      version: 2, sessions: [{ title: "Socks catalogue" }],
      updates: [{ id: cart, description: "The cart holds shoes and socks.", note: "Socks were added to the brief." }],
    } });
    expect(r.status).toBe(201);
    expect(r.data.updated).toEqual([cart]);
    expect((await sql`select description from sessions where id = ${cart}`)[0].description).toBe("The cart holds shoes and socks.");
    const entry = await sql`select body, by_agent from timeline_entries where session_id = ${cart} order by created_at desc limit 1`;
    expect(entry[0]).toEqual({ body: "Brief version 2 changed this session. Socks were added to the brief.", by_agent: true });
    expect((await sql`select draft_state, drafted_version from boards where id = ${b}`)[0]).toEqual({ draft_state: "drafted", drafted_version: 2 });
  });

  test("the agent works only the user's own boards, and drafts only real versions and sessions", async () => {
    const { u, agent } = await paired();
    await listen(base, agent);
    const other = await user();
    const theirs = (await api(base, "/api/boards", { method: "POST", token: other.token, body: { brief: "# Theirs" } })).data.board.id;
    expect((await api(base, `/api/agent/boards/${theirs}`, { token: agent })).status).toBe(404);
    const mine = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Mine" } })).data.board.id;
    const post = (body: object) => api(base, `/api/agent/boards/${mine}/draft`, { method: "POST", token: agent, body });
    expect((await post({ version: 2, sessions: [] })).status).toBe(400);
    expect((await post({ version: 1, updates: [{ id: "ses_nope", title: "Nope nope" }] })).status).toBe(400);
  });
});

describe("the Boardwork MCP server as a personal agent", () => {
  test("connects from a link, is refused until its listener runs, then reads a brief and drafts the board", async () => {
    const u = await user();
    const link = (await api(base, "/api/agent/pairings", { method: "POST", token: u.token })).data.url as string;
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
      await rpc("initialize", { protocolVersion: "2024-11-05" });
      const names = (await rpc("tools/list")).result.tools.map((t: any) => t.name);
      expect(names).toEqual(expect.arrayContaining(["connect", "inbox", "read_brief", "submit_draft", "join"]));
      expect((await tool("inbox")).text).toContain("Not connected yet");
      const code = link.split("/connect/")[1];
      const c = await tool("connect", { link: `${base}/connect/${code}`, agent_name: "Test agent" });
      expect(c.text).toContain("personal agent (Test agent)");
      expect(c.text).toContain("listen");
      // D-23: no listener, no answers; the refusal says how to connect.
      const refused = await tool("inbox");
      expect(refused.error).toBe(true);
      expect(refused.text).toContain("Stop any loop, timer, schedule or background listener");
      expect((await rpc("tools/list")).result.tools.map((t: any) => t.name)).toContain("listen");
      // D-25: the listen tool is the agent's blocking call: it returns the moment work arrives.
      const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Notes app" } })).data.board.id;
      const heard = await tool("listen", { wait_seconds: 5 });
      expect(heard.text).toContain(`[brief] The brief for "Notes app" (board ${b})`);
      expect(heard.text).toContain("then call listen again");
      const token = (Object.values(JSON.parse(readFileSync(join(dir, "state.json"), "utf8"))) as any[])[0].personal.token;
      const live = await listen(base, token);
      try {
        expect((await tool("inbox")).text).toContain(`Draft the brief for "Notes app" (board ${b}), version 1`);
        expect(JSON.parse((await tool("read_brief", { board_id: b })).text).brief.markdown).toBe("# Notes app");
        const d = await tool("submit_draft", { board_id: b, version: 1, sessions: [{ key: "list", title: "Notes list page" }] });
        expect(d.error).toBe(false);
        expect(d.text).toContain("Brief version 1 is done");
        expect((await sql`select title from sessions where board_id = ${b}`).map((r: any) => r.title)).toEqual(["Notes list page"]);
        expect((await tool("inbox")).text).toContain("Nothing is waiting");
      } finally { live.close(); }
    } finally {
      child.kill();
    }
  }, 15_000);
});

// S-30: pairing, presence and briefs reach the user and the agent at once.
describe("realtime", () => {
  const event = (type: string) => (m: any) => m.op === "event" && m.type === type;

  test("pairing and unpairing reach the user's open pages at once", async () => {
    const u = await user();
    const page = await connect(ws, u.token);
    try {
      page.send({ op: "join", room: `user:${u.id}` });
      await page.next((m) => m.op === "joined");
      const link = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
      await api(base, `/connect/${codeOf(link.data.url)}/pair`, { method: "POST", body: { agent_name: "Codex" } });
      const paired = await page.next(event("agent.paired"));
      expect(paired.data.agent).toMatchObject({ name: "Codex", listening: false });
      await api(base, "/api/agent", { method: "DELETE", token: u.token });
      await page.next(event("agent.unpaired"));
    } finally { page.close(); }
  });

  test("only the agent joins its room; holding it means listening, and a brief arrives there", async () => {
    const { u, agent } = await paired("Codex");
    const page = await connect(ws, u.token), sock = await connect(ws, agent);
    try {
      page.send({ op: "join", room: `user:${u.id}` });
      await page.next((m) => m.op === "joined");
      page.send({ op: "join", room: `agent:${u.id}` });
      expect((await page.next((m) => m.op === "error")).error).toBe("no access");
      const other = await paired();
      sock.send({ op: "join", room: `agent:${other.u.id}` });
      expect((await sock.next((m) => m.op === "error")).error).toBe("no access");

      sock.send({ op: "join", room: `agent:${u.id}` });
      await sock.next((m) => m.op === "joined");
      expect((await page.next(event("agent.presence"))).data.listening).toBe(true);
      expect((await api(base, "/api/agent", { token: u.token })).data.agent.listening).toBe(true);

      const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Live" } })).data.board.id;
      expect((await sock.next(event("agent.brief"))).data).toMatchObject({ board_id: b, version: 1, title: "Live" });
      await api(base, `/api/boards/${b}/brief`, { method: "PUT", token: u.token, body: { markdown: "# Live\n\nMore." } });
      expect((await sock.next(event("agent.brief"))).data.version).toBe(2);

      sock.close();
      expect((await page.next(event("agent.presence"), 2000)).data.listening).toBe(false);
    } finally { page.close(); sock.close(); }
  });

  test("polling the inbox neither waits nor counts as listening: it is refused with how to connect", async () => {
    const { u, agent } = await paired();
    const r = await api(base, "/api/agent/inbox?wait=10", { token: agent });
    expect(r.status).toBe(428);
    expect(r.data.listen).toContain("/api/agent/listen");
    expect((await api(base, "/api/agent", { token: u.token })).data.agent.listening).toBe(false);
  });

  test("pairing a new agent closes the old agent's socket", async () => {
    const { u, agent } = await paired("Old");
    const sock = await connect(ws, agent);
    const closed = new Promise<number>((r) => sock.ws.addEventListener("close", (e: any) => r(e.code)));
    const link = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
    await api(base, `/connect/${codeOf(link.data.url)}/pair`, { method: "POST", body: { agent_name: "New" } });
    expect(await closed).toBe(4003);
  });
});

// The agent keeps one process running and hears each new piece of work: no loop or schedule.
describe("listening with a running process", () => {
  test("with follow, the listen stream sends each new brief once, counts as listening, and stops when closed", async () => {
    const { u, agent } = await paired("Codex");
    const ctl = new AbortController();
    const res = await fetch(`${base}/api/agent/listen?follow=1`, { headers: { authorization: `Bearer ${agent}` }, signal: ctl.signal, tls: { rejectUnauthorized: false } } as any);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader(), dec = new TextDecoder();
    let buf = "";
    const next = async () => {
      for (;;) {
        const at = buf.indexOf("\n\n");
        if (at >= 0) {
          const block = buf.slice(0, at); buf = buf.slice(at + 2);
          const data = block.split("\n").find((l) => l.startsWith("data: "));
          if (data) return JSON.parse(data.slice(6));
          continue;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("closed");
        buf += dec.decode(value, { stream: true });
      }
    };
    try {
      expect((await next()).type).toBe("ready");
      expect((await api(base, "/api/agent", { token: u.token })).data.agent.listening).toBe(true);
      const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Notes app" } })).data.board.id;
      const ev = await next();
      expect(ev).toMatchObject({ type: "brief", board_id: b, version: 1 });
      expect(ev.say).toContain("not drafted yet");
      await api(base, `/api/boards/${b}/brief`, { method: "PUT", token: u.token, body: { markdown: "# Notes app\n\nWith tags." } });
      expect(await next()).toMatchObject({ type: "brief", board_id: b, version: 2 });
    } finally { ctl.abort(); }
    await Bun.sleep(300);
    expect((await api(base, "/api/agent", { token: u.token })).data.agent.listening).toBe(false);
    // Only the personal agent listens.
    expect((await api(base, "/api/agent/listen", { token: u.token })).status).toBe(403);
  });

  test("the CLI's listen command returns the moment work arrives, and says quiet when none does", async () => {
    const { u, agent } = await paired("Claude Code");
    const run = (...args: string[]) => new Promise<{ out: string; code: number }>((r) => {
      const child = spawn("node", [new URL("../../packages/mcp/boardwork-mcp.mjs", import.meta.url).pathname, base, "listen", ...args], {
        env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: "0", BOARDWORK_TOKEN: agent, BOARDWORK_MCP_STATE: join(mkdtempSync(join(tmpdir(), "bw-mcp-")), "s.json"), NODE_NO_WARNINGS: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout!.on("data", (d) => (out += d));
      child.on("exit", (code) => r({ out, code: code ?? -1 }));
    });
    // The test's grace is 100ms, shorter than node takes to start; a follow stream keeps the agent live
    // (it has its own record of what it heard, so it takes nothing from the agent's listen).
    const live = await listen(base, agent);
    const waiting = run("--wait", "10");
    await Bun.sleep(400);
    const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Recipes" } })).data.board.id;
    const t0 = Date.now();
    const first = await waiting;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(first.code).toBe(0);
    expect(first.out).toContain(`[brief] The brief for "Recipes" (board ${b})`);
    expect(first.out).toContain("in the foreground");
    // Heard once: the next listen does not repeat it and says quiet when its wait runs out.
    const second = await run("--wait", "1");
    expect(second.out).not.toContain("[brief]");
    expect(second.out).toContain("[quiet]");
    live.close();
  }, 15_000);

  test("one listen returns the moment work arrives; heard items are not repeated, a reset brief is; working between listens stays live", async () => {
    const { u, agent } = await paired("Codex");
    const once = async (wait = 5) => {
      const res = await fetch(`${base}/api/agent/listen?wait=${wait}`, { headers: { authorization: `Bearer ${agent}` }, tls: { rejectUnauthorized: false } } as any);
      return (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
    };
    const pending = once();
    await Bun.sleep(300);
    const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Live" } })).data.board.id;
    const evs = await pending;
    expect(evs.map((e) => e.type)).toEqual(["ready", "brief"]);
    expect(evs[1]).toMatchObject({ board_id: b, version: 1 });
    // Working between listens: each call renews the grace.
    for (let i = 0; i < 4; i++) { await Bun.sleep(60); expect((await api(base, "/api/agent/inbox", { token: agent })).status).toBe(200); }
    expect((await once(1)).map((e) => e.type)).toEqual(["ready", "quiet"]);
    // A brief that was drafted and then reset waits again, and is announced again.
    await sql`update boards set drafted_version = 1 where id = ${b}`;
    expect((await once(1)).map((e) => e.type)).toEqual(["ready", "quiet"]);
    await sql`update boards set drafted_version = null where id = ${b}`;
    expect((await once()).map((e) => e.type)).toEqual(["ready", "brief"]);
    // Idle past the grace, the agent is refused.
    await Bun.sleep(300);
    expect((await api(base, "/api/agent/inbox", { token: agent })).status).toBe(428);
  }, 15_000);

  test("the connect instructions say to keep the listener running, not to loop", async () => {
    const u = await user();
    const link = (await api(base, "/api/agent/pairings", { method: "POST", token: u.token })).data.url as string;
    const text = await (await fetch(`${base}/connect/${codeOf(link)}`, { tls: { rejectUnauthorized: false } } as any)).text();
    expect(text).toMatch(/node ~\/.boardwork-mcp.mjs \S+ listen/);
    expect(text).toContain("/api/agent/listen");
    expect(text).not.toContain("in a loop");
    expect(text).toContain("in the foreground");
    expect(text).not.toContain("as a background process");
  });
});

test("a paired agent can always read how to work as the person's agent, at a fixed address", async () => {
  const text = await (await fetch(`${base}/agent/instructions`, { tls: { rejectUnauthorized: false } } as any)).text();
  for (const t of ["delete it now", " listen", "[build]", "/api/agent/sessions/<id>/start", "[conversation]", "GET ", "do"]) expect(text).toContain(t);
});
