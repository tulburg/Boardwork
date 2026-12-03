// S-10: board modes. Members switch the mode live; the mode gates which sessions may start.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { modeRefuses } from "../src/modes";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const setMode = (b: string, token: string, mode: string) => api(base, `/api/boards/${b}/mode`, { method: "PUT", token, body: { mode } });
const move = (s: string, token: string, state: string) => api(base, `/api/sessions/${s}/state`, { method: "POST", token, body: { state } });
const kind = (s: string, k: string) => sql`update sessions set kind = ${k} where id = ${s}`;

describe("board modes", () => {
  test("a new board starts in design mode and reports it", async () => {
    const me = await user();
    const r = await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "# Modes" } });
    expect(r.data.board.mode).toBe("design");
    expect((await api(base, `/api/boards/${r.data.board.id}`, { token: me.token })).data.board.mode).toBe("design");
  });

  test("owners and members switch the mode, and every member sees it live", async () => {
    const owner = await user(), m = await user(), w = await user();
    const b = await board(owner.id);
    await member(b, m.id, "member");
    await member(b, w.id, "watcher");
    const watcher = await connect(wsUrl, w.token);
    watcher.send({ op: "join", room: `board:${b}` });
    await watcher.next((x) => x.op === "joined");
    const r = await setMode(b, m.token, "review");
    expect(r.status).toBe(200);
    expect(r.data.mode).toBe("review");
    const ev = await watcher.next((x) => x.op === "event" && x.type === "board.mode");
    expect(ev.data).toEqual({ mode: "review" });
    expect(ev.actor).toBe(m.id);
    expect((await setMode(b, owner.token, "build")).data.mode).toBe("build");
    expect((await watcher.next((x) => x.op === "event" && x.type === "board.mode")).data.mode).toBe("build");
    watcher.close();
  });

  test("watchers, agents and strangers cannot switch the mode; bad modes are refused", async () => {
    const owner = await user(), w = await user(), stranger = await user();
    const b = await board(owner.id);
    await member(b, w.id, "watcher");
    const s = await session(b, owner.id);
    const { token: agent } = await issueAgentToken(owner.id, s, "test");
    expect((await setMode(b, w.token, "build")).status).toBe(403);
    expect((await setMode(b, agent, "build")).status).toBe(403); // S-21: agents read their board, never change it
    expect((await setMode(b, stranger.token, "build")).status).toBe(404);
    expect((await setMode(b, owner.token, "ship")).status).toBe(400);
    const [row] = await sql`select mode from boards where id = ${b}`;
    expect(row.mode).toBe("design");
  });

  test("design mode lets only design sessions queue or start", async () => {
    const me = await user();
    const b = await board(me.id);
    const design = await session(b, me.id, "Design the board", "pending");
    const code = await session(b, me.id, "Build the board", "pending");
    await kind(design, "design");
    expect((await move(design, me.token, "queued")).status).toBe(200);
    expect((await move(design, me.token, "active")).status).toBe(200);
    const r = await move(code, me.token, "queued");
    expect(r.status).toBe(409);
    expect(r.data.error).toContain("design mode");
    expect((await move(code, me.token, "active")).status).toBe(409);
  });

  test("review mode pauses new work but lets running work finish", async () => {
    const me = await user();
    const b = await board(me.id);
    await setMode(b, me.token, "review");
    const pending = await session(b, me.id, "New", "pending");
    await kind(pending, "design");
    const running = await session(b, me.id, "Running", "active");
    const r = await move(pending, me.token, "queued");
    expect(r.status).toBe(409);
    expect(r.data).toMatchObject({ mode: "review" });
    expect((await move(running, me.token, "blocked")).status).toBe(200);
    expect((await move(running, me.token, "active")).status).toBe(200);
    expect((await move(running, me.token, "completed")).status).toBe(200);
  });

  test("build mode lets any session queue and start", async () => {
    const me = await user();
    const b = await board(me.id);
    await setMode(b, me.token, "build");
    const code = await session(b, me.id, "Build", "pending");
    expect((await move(code, me.token, "queued")).status).toBe(200);
    expect((await move(code, me.token, "active")).status).toBe(200);
  });

  test("the rule table", () => {
    expect(modeRefuses("build", "code", "pending", "queued")).toBeNull();
    expect(modeRefuses("design", "design", "queued", "active")).toBeNull();
    expect(modeRefuses("design", "code", "pending", "queued")).toContain("design mode");
    expect(modeRefuses("review", "design", "queued", "active")).toContain("review mode");
    expect(modeRefuses("review", "code", "blocked", "active")).toBeNull();
    expect(modeRefuses("design", "code", "active", "completed")).toBeNull();
  });
});
