import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { titleFromBrief } from "../src/boards";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

describe("dashboard boards", () => {
  test("lists boards the user owns, belongs to or watches, and no others", async () => {
    const me = await user(), other = await user();
    const mine = await board(me.id, "Mine");
    const theirs = await board(other.id, "Theirs, shared");
    await member(theirs, me.id, "member");
    const watched = await board(other.id, "Watched");
    await member(watched, me.id, "watcher");
    const hidden = await board(other.id, "Not mine");
    const r = await api(base, "/api/boards", { token: me.token });
    expect(r.status).toBe(200);
    const ids = r.data.boards.map((b: any) => b.id);
    expect(ids.sort()).toEqual([mine, theirs, watched].sort());
    expect(ids).not.toContain(hidden);
    expect(r.data.boards.find((b: any) => b.id === watched).role).toBe("watcher");
    expect((await api(base, `/api/boards/${hidden}`, { token: me.token })).status).toBe(404);
  });

  test("member avatars match the board's members", async () => {
    const owner = await user(), a = await user(), w = await user();
    await sql`update users set avatar_url = ${"https://avatars.example/" + a.id} where id = ${a.id}`;
    const b = await board(owner.id);
    await member(b, a.id, "member");
    await member(b, w.id, "watcher");
    const r = await api(base, `/api/boards/${b}`, { token: owner.token });
    const members = r.data.board.members;
    expect(members.map((m: any) => m.id)).toEqual([owner.id, a.id, w.id]);
    expect(members.map((m: any) => m.role)).toEqual(["owner", "member", "watcher"]);
    expect(members[1].avatar_url).toBe("https://avatars.example/" + a.id);
  });

  test("a blocked session shows in the count, and clearing the block removes it live", async () => {
    const me = await user();
    const b = await board(me.id);
    const s = await session(b, me.id, "Waits on a decision", "active");
    await session(b, me.id, "Other work", "queued");
    const count = async () => (await api(base, `/api/boards/${b}`, { token: me.token })).data.board.blocked;
    expect(await count()).toBe(0);
    const c = await connect(wsUrl, me.token);
    c.send({ op: "join", room: `board:${b}` });
    await c.next((m) => m.op === "joined");
    expect((await api(base, `/api/sessions/${s}/state`, { method: "POST", token: me.token, body: { state: "blocked" } })).status).toBe(200);
    expect((await c.next((m) => m.op === "event" && m.type === "session.state")).data).toEqual({ session: s, state: "blocked" });
    expect(await count()).toBe(1);
    await api(base, `/api/sessions/${s}/state`, { method: "POST", token: me.token, body: { state: "active" } });
    expect((await c.next((m) => m.op === "event" && m.type === "session.state")).data.state).toBe("active");
    expect(await count()).toBe(0);
    c.close();
  });

  test("creating a board from a brief makes the caller its owner", async () => {
    const me = await user();
    const r = await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "# Recipe app\n\nShare recipes with friends." } });
    expect(r.status).toBe(201);
    expect(r.data.board).toMatchObject({ title: "Recipe app", role: "owner", blocked: 0, sessions: 0 });
    expect(r.data.board.members.map((m: any) => m.id)).toEqual([me.id]);
    const [row] = await sql`select brief from boards where id = ${r.data.board.id}`;
    expect(row.brief).toContain("Share recipes");
    expect((await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "  " } })).status).toBe(400);
    expect(titleFromBrief("- **Fast** notes for teams")).toBe("Fast notes for teams");
  });

  test("the browser's sign-in cookie opens the socket from the web app's origin only", async () => {
    const me = await user();
    const open = (origin: string) => new Promise<string>((resolve) => {
      const ws = new WebSocket(wsUrl, { headers: { cookie: `bw_token=${me.token}`, origin }, tls: { rejectUnauthorized: false } } as any);
      ws.onopen = () => (ws.close(), resolve("open"));
      ws.onerror = () => resolve("refused");
    });
    expect(await open("http://localhost:3000")).toBe("open");
    expect(await open("https://evil.example")).toBe("refused");
  });
});
