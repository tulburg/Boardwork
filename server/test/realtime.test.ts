import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer } from "../src/server";
import { board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>;
let url: string;
beforeAll(async () => { srv = await tlsServer(); url = `wss://localhost:${srv.port}/ws`; });
afterAll(() => { srv.stop(true); });

describe("connecting", () => {
  test("a connection without a token is refused", async () => {
    await expect(connect(url)).rejects.toThrow();
  });
  test("a connection with an unknown token is refused", async () => {
    await expect(connect(url, "bwu_nope")).rejects.toThrow();
  });
  test("plain ws is refused even with a valid token", async () => {
    const plain = createServer();
    const u = await user();
    const res = await fetch(`http://localhost:${plain.port}/ws`, { headers: { upgrade: "websocket", connection: "Upgrade", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version": "13", authorization: `Bearer ${u.token}` } });
    expect(res.status).toBe(426);
    plain.stop(true);
  });
});

describe("rooms", () => {
  test("two clients in a session room see each other's events within a second; an outsider sees none", async () => {
    const a = await user(), b = await user(), out = await user();
    const bid = await board(a.id); await member(bid, b.id);
    const ob = await board(out.id); // the outsider has a board of their own, not this one
    const sid = await session(bid, a.id);
    const [ca, cb, co] = await Promise.all([connect(url, a.token), connect(url, b.token), connect(url, out.token)]);
    for (const c of [ca, cb]) { c.send({ op: "join", room: `session:${sid}` }); await c.next((m) => m.op === "joined"); }
    co.send({ op: "join", room: `session:${sid}` });
    expect((await co.next((m) => m.op === "error")).error).toBe("no access");
    const t0 = Date.now();
    ca.send({ op: "publish", room: `session:${sid}`, type: "chat.message", data: { text: "hello" } });
    const got = await cb.next((m) => m.op === "event" && m.type === "chat.message");
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(got.data).toEqual({ text: "hello" });
    expect(got.id).toBeTruthy(); expect(got.at).toBeTruthy();
    cb.send({ op: "publish", room: `session:${sid}`, type: "chat.message", data: { text: "hi back" } });
    expect((await ca.next((m) => m.op === "event" && m.data?.text === "hi back")).actor).toBe(b.id);
    await Bun.sleep(150);
    expect(co.msgs.some((m) => m.op === "event")).toBe(false);
    for (const c of [ca, cb, co]) c.close();
    void ob;
  });

  test("a watcher can read but not publish", async () => {
    const a = await user(), w = await user();
    const bid = await board(a.id); await member(bid, w.id, "watcher");
    const cw = await connect(url, w.token);
    cw.send({ op: "join", room: `board:${bid}` }); await cw.next((m) => m.op === "joined");
    cw.send({ op: "publish", room: `board:${bid}`, type: "chat.message", data: {} });
    expect((await cw.next((m) => m.op === "error")).error).toBe("read only");
    cw.close();
  });

  test("reconnecting with the last event id replays missed events in order", async () => {
    const a = await user(), b = await user();
    const bid = await board(a.id); await member(bid, b.id);
    const sid = await session(bid, a.id), room = `session:${sid}`;
    const ca = await connect(url, a.token), cb = await connect(url, b.token);
    for (const c of [ca, cb]) { c.send({ op: "join", room }); await c.next((m) => m.op === "joined"); }
    ca.send({ op: "publish", room, type: "timeline.entry", data: { n: 1 } });
    const first = await cb.next((m) => m.op === "event");
    cb.close();
    for (const n of [2, 3, 4]) { ca.send({ op: "publish", room, type: "timeline.entry", data: { n } }); await ca.next((m) => m.op === "event" && m.data.n === n); }
    const back = await connect(url, b.token);
    back.send({ op: "join", room, since: first.id });
    const replayed = [await back.next((m) => m.op === "event"), await back.next((m) => m.op === "event"), await back.next((m) => m.op === "event")];
    expect(replayed.map((e) => e.data.n)).toEqual([2, 3, 4]);
    ca.close(); back.close();
  });

  test("presence lists the users and agents in a room", async () => {
    const a = await user(), b = await user();
    const bid = await board(a.id); await member(bid, b.id);
    const sid = await session(bid, a.id), room = `session:${sid}`;
    const ca = await connect(url, a.token);
    ca.send({ op: "join", room }); await ca.next((m) => m.op === "joined");
    const cb = await connect(url, b.token);
    cb.send({ op: "join", room });
    const p = await ca.next((m) => m.op === "presence" && m.members.length === 2);
    expect(p.members.map((x: any) => x.id).sort()).toEqual([a.id, b.id].sort());
    cb.close();
    const after = await ca.next((m) => m.op === "presence" && m.members.length === 1);
    expect(after.members[0].id).toBe(a.id);
    ca.close();
  });
});
