// S-14: a session's context.md.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { contextMarkdown } from "../src/context";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const rec = (s: string, token: string, kind: string, text: string, ref = "") => api(base, `/api/sessions/${s}/context`, { method: "POST", token, body: { kind, text, ref } });

describe("context.md", () => {
  test("after a session edits two files and records a decision, context.md lists both files and the decision", async () => {
    const me = await user();
    const s = await session(await board(me.id), me.id, "Sign-in");
    const { token: agent } = await issueAgentToken(me.id, s, "test");
    expect((await rec(s, agent, "file", "Adds the GitHub callback", "server/src/routes/auth.ts")).status).toBe(201);
    await rec(s, agent, "file", "Hashes tokens", "server/src/tokens.ts");
    const r = await rec(s, agent, "decision", "Store only SHA-256 hashes of tokens (D-2)");
    expect(r.data.markdown).toContain("- `server/src/routes/auth.ts`: Adds the GitHub callback");
    expect(r.data.markdown).toContain("- `server/src/tokens.ts`: Hashes tokens");
    expect(r.data.markdown).toContain("- Store only SHA-256 hashes of tokens (D-2)");
    const md = await api(base, `/api/sessions/${s}/context.md`, { token: me.token });
    expect(md.headers.get("content-type")).toContain("text/markdown");
    expect(md.data).toBe(r.data.markdown);
  });

  test("sections come in order: files, decisions, documents, outputs, current state", async () => {
    const me = await user();
    const s = await session(await board(me.id), me.id, "Sign-in");
    await rec(s, me.token, "state", "Waiting on the OAuth app");
    await rec(s, me.token, "output", "Sign-in screenshot", "artifacts/signin.png");
    await rec(s, me.token, "document", "GitHub OAuth docs", "https://docs.github.com/apps/oauth-apps");
    await rec(s, me.token, "decision", "Use GitHub only");
    await rec(s, me.token, "file", "First pass", "a.ts");
    await rec(s, me.token, "file", "Second pass", "a.ts");
    await rec(s, me.token, "state", "Callback works; tests next");
    const { markdown } = (await api(base, `/api/sessions/${s}/context`, { token: me.token })).data;
    const at = (h: string) => markdown.indexOf(h);
    expect(at("## Files edited")).toBeGreaterThan(0);
    expect(at("## Files edited")).toBeLessThan(at("## Decisions"));
    expect(at("## Decisions")).toBeLessThan(at("## Attached documents"));
    expect(at("## Attached documents")).toBeLessThan(at("## Output files"));
    expect(at("## Output files")).toBeLessThan(at("## Current state"));
    expect(markdown).toContain("- `a.ts`: First pass; Second pass");
    expect(markdown.match(/`a\.ts`/g)).toHaveLength(1);
    expect(markdown).toContain("- GitHub OAuth docs (https://docs.github.com/apps/oauth-apps)");
    expect(markdown).toContain("State: active. Callback works; tests next");
    expect(markdown).not.toContain("Waiting on the OAuth app");
  });

  test("context.md updates live as the session works", async () => {
    const me = await user(), w = await user();
    const b = await board(me.id);
    await member(b, w.id, "watcher");
    const s = await session(b, me.id);
    const c = await connect(wsUrl, w.token);
    c.send({ op: "join", room: `session:${s}` });
    await c.next((m) => m.op === "joined");
    await rec(s, me.token, "file", "Edit", "x.ts");
    expect((await c.next((m) => m.op === "event" && m.type === "session.context")).data).toMatchObject({ session: s, kind: "file" });
    c.close();
    expect((await api(base, `/api/sessions/${s}/context`, { token: w.token })).data.entries).toHaveLength(1);
    expect((await rec(s, w.token, "decision", "Mine")).status).toBe(403);
  });

  test("an agent on another session reads a completed session's context.md, but not a running one", async () => {
    const me = await user(), other = await user();
    const b = await board(me.id);
    const done = await session(b, me.id, "Done work", "completed");
    const running = await session(b, me.id, "Running work", "active");
    const mine = await session(b, me.id, "New work", "active");
    await rec(done, me.token, "decision", "Keep the schema flat");
    const { token: agent } = await issueAgentToken(me.id, mine, "test");
    const r = await api(base, `/api/sessions/${done}/context.md`, { token: agent });
    expect(r.status).toBe(200);
    expect(r.data).toContain("Keep the schema flat");
    expect((await api(base, `/api/sessions/${running}/context`, { token: agent })).status).toBe(404);
    expect((await rec(done, agent, "decision", "Not mine to record")).status).toBe(403); // S-21: read only
    const ob = await board(other.id);
    const theirs = await session(ob, other.id, "Theirs", "completed");
    expect((await api(base, `/api/sessions/${theirs}/context`, { token: agent })).status).toBe(404);
  });

  test("bad entries are refused", async () => {
    const me = await user();
    const s = await session(await board(me.id), me.id);
    expect((await rec(s, me.token, "mood", "x")).status).toBe(400);
    expect((await rec(s, me.token, "decision", "  ")).status).toBe(400);
  });

  test("an empty context still lists every section", () => {
    const md = contextMarkdown({ id: "s1", title: "T", description: "Why it exists.", state: "pending" }, []);
    expect(md).toContain("Session s1. Why it exists.");
    expect(md.match(/None yet\./g)).toHaveLength(4);
    expect(md).toContain("State: pending.");
  });
});
