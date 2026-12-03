import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { createServer } from "../src/server";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, ws: string, gh: ReturnType<typeof Bun.serve>;
beforeAll(async () => {
  // A stand-in for GitHub's OAuth and user endpoints.
  gh = Bun.serve({ port: 0, fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/login/oauth/access_token") return Response.json({ access_token: "gho_test" });
    if (u.pathname === "/user") return req.headers.get("authorization") === "Bearer gho_test"
      ? Response.json({ id: 4242, login: "tolu", name: "Tolu", avatar_url: "https://avatars.example/4242" }) : new Response("no", { status: 401 });
    return new Response("not found", { status: 404 });
  } });
  process.env.GITHUB_OAUTH_URL = `http://localhost:${gh.port}`;
  process.env.GITHUB_API_URL = `http://localhost:${gh.port}`;
  process.env.GITHUB_CLIENT_ID = "cid"; process.env.GITHUB_CLIENT_SECRET = "secret";
  srv = await tlsServer(); base = `https://localhost:${srv.port}`; ws = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); gh.stop(true); });

describe("sign in", () => {
  test("GitHub sign-in creates the user and issues a working access token", async () => {
    const start = await api(base, "/auth/github");
    expect(start.status).toBe(302);
    const loc = new URL(start.headers.get("location")!);
    expect(loc.pathname).toBe("/login/oauth/authorize");
    const state = loc.searchParams.get("state")!;
    const cb = await api(base, `/auth/github/callback?code=abc&state=${state}`, { headers: { cookie: `bw_oauth_state=${state}` } });
    expect(cb.status).toBe(302);
    const cookie = cb.headers.getSetCookie().find((c) => c.startsWith("bw_token="))!;
    expect(cookie).toContain("HttpOnly"); expect(cookie).toContain("Secure");
    const token = decodeURIComponent(cookie.split(";")[0].slice("bw_token=".length));
    const me = await api(base, "/api/me", { headers: { cookie: `bw_token=${encodeURIComponent(token)}` } });
    expect(me.data.user).toMatchObject({ id: "gh_4242", login: "tolu", name: "Tolu" });
  });
  test("sign-in returns to a share link on the web app, never to another site", async () => {
    const start = await api(base, "/auth/github?return=/join/bwl_abc");
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const back = start.headers.getSetCookie().find((c) => c.startsWith("bw_return="))!;
    expect(back).toContain(encodeURIComponent("/join/bwl_abc"));
    const cb = await api(base, `/auth/github/callback?code=abc&state=${state}`, { headers: { cookie: `bw_oauth_state=${state}; bw_return=${back.split(";")[0].slice(10)}` } });
    expect(cb.headers.get("location")).toBe(`${process.env.WEB_URL ?? "http://localhost:3000"}/join/bwl_abc`);
    for (const bad of ["//evil.example", "https://evil.example", "/\\evil.example", "/a?b"]) {
      expect((await api(base, `/auth/github?return=${encodeURIComponent(bad)}`)).headers.getSetCookie().some((c) => c.startsWith("bw_return="))).toBe(false);
    }
  });
  test("a callback with the wrong state is refused", async () => {
    const cb = await api(base, "/auth/github/callback?code=abc&state=x", { headers: { cookie: "bw_oauth_state=y" } });
    expect(cb.status).toBe(400);
  });
  test("the API refuses calls without a token", async () => {
    expect((await api(base, "/api/me")).status).toBe(401);
  });
  test("plain HTTP to the API is refused", async () => {
    const plain = createServer(); const u = await user();
    const res = await fetch(`http://localhost:${plain.port}/api/me`, { headers: { authorization: `Bearer ${u.token}` } });
    expect(res.status).toBe(426);
    plain.stop(true);
  });
});

describe("agent tokens", () => {
  test("an agent token works in its session, reads but cannot act in another, and sees no other board", async () => {
    const a = await user(); const bid = await board(a.id);
    const s1 = await session(bid, a.id), s2 = await session(bid, a.id);
    const elsewhere = await session(await board(a.id), a.id);
    const t = await api(base, "/api/agent-tokens", { method: "POST", token: a.token, body: { session_id: s1, label: "claude" } });
    expect(t.status).toBe(201);
    expect((await api(base, `/api/sessions/${s1}/state`, { method: "POST", token: t.data.token, body: { state: "blocked" } })).status).toBe(200);
    expect((await api(base, `/api/sessions/${s2}/state`, { method: "POST", token: t.data.token, body: { state: "blocked" } })).status).toBe(403);
    const c = await connect(ws, t.data.token);
    // S-21: it follows the other sessions on its board, read only, and nothing beyond the board.
    c.send({ op: "join", room: `session:${s2}` }); expect((await c.next((m) => m.op === "joined")).room).toBe(`session:${s2}`);
    c.send({ op: "join", room: `board:${bid}` }); expect((await c.next((m) => m.op === "joined")).room).toBe(`board:${bid}`);
    c.send({ op: "join", room: `session:${elsewhere}` }); expect((await c.next((m) => m.op === "error")).error).toBe("no access");
    c.send({ op: "join", room: `session:${s1}` }); expect((await c.next((m) => m.op === "joined")).room).toBe(`session:${s1}`);
    c.close();
  });

  test("an agent token never does more than its author", async () => {
    const owner = await user(), w = await user(), m = await user();
    const bid = await board(owner.id); await member(bid, w.id, "watcher"); await member(bid, m.id);
    const sid = await session(bid, owner.id);
    // A watcher cannot get one, since they cannot act in the session.
    expect((await api(base, "/api/agent-tokens", { method: "POST", token: w.token, body: { session_id: sid } })).status).toBe(403);
    // An agent token cannot issue more tokens.
    const t = await api(base, "/api/agent-tokens", { method: "POST", token: m.token, body: { session_id: sid } });
    expect((await api(base, "/api/agent-tokens", { method: "POST", token: t.data.token, body: { session_id: sid } })).status).toBe(403);
    // When the author is made a watcher, their agent's token stops working.
    await sql`update board_members set role = 'watcher' where board_id = ${bid} and user_id = ${m.id}`;
    expect((await api(base, `/api/sessions/${sid}/state`, { method: "POST", token: t.data.token, body: { state: "blocked" } })).status).toBe(401);
  });

  test("completing a session invalidates its agent tokens", async () => {
    const a = await user(); const bid = await board(a.id); const sid = await session(bid, a.id);
    const t = await api(base, "/api/agent-tokens", { method: "POST", token: a.token, body: { session_id: sid } });
    expect((await api(base, `/api/sessions/${sid}/state`, { method: "POST", token: t.data.token, body: { state: "completed" } })).status).toBe(200);
    expect((await api(base, "/api/me", { token: t.data.token })).status).toBe(401);
    await expect(connect(ws, t.data.token)).rejects.toThrow();
    expect((await api(base, "/api/agent-tokens", { method: "POST", token: a.token, body: { session_id: sid } })).status).toBe(409);
  });

  test("users list the agent tokens from their account and revoke them", async () => {
    const a = await user(), other = await user(); const bid = await board(a.id); const sid = await session(bid, a.id, "Socket layer");
    const t = await api(base, "/api/agent-tokens", { method: "POST", token: a.token, body: { session_id: sid, label: "claude on laptop" } });
    const listed = await api(base, "/api/tokens", { token: a.token });
    expect(listed.data.tokens).toHaveLength(1);
    expect(listed.data.tokens[0]).toMatchObject({ id: t.data.id, session_title: "Socket layer", label: "claude on laptop", revoked_at: null });
    expect((await api(base, `/api/tokens/${t.data.id}`, { method: "DELETE", token: other.token })).status).toBe(404);
    expect((await api(base, `/api/tokens/${t.data.id}`, { method: "DELETE", token: a.token })).status).toBe(200);
    expect((await api(base, "/api/me", { token: t.data.token })).status).toBe(401);
    expect((await api(base, "/api/tokens", { token: a.token })).data.tokens[0].revoked_at).not.toBeNull();
  });
});
