// S-11: board membership and share links.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const loginOf = async (id: string) => (await sql`select login from users where id = ${id}`)[0].login as string;
const roleOn = async (b: string, u: string) => (await sql`select role from board_members where board_id = ${b} and user_id = ${u}`)[0]?.role ?? null;
const tokenOf = (url: string) => url.split("/join/")[1]!;
const link = async (b: string, token: string, access: string) => (await api(base, `/api/boards/${b}/links`, { method: "POST", token, body: { access } })).data.link;

// Joins the session room and tries to act: send a chat message and answer a question.
async function tryToAct(token: string, sessionId: string) {
  const c = await connect(wsUrl, token);
  const room = `session:${sessionId}`;
  c.send({ op: "join", room });
  const joined = await c.next((m) => (m.op === "joined" || m.op === "error") && m.room === room);
  if (joined.op === "error") { c.close(); return { opened: false, chat: false, answer: false }; }
  const attempt = async (type: string, data: object) => {
    c.send({ op: "publish", room, type, data });
    const r = await c.next((m) => (m.op === "event" && m.type === type) || (m.op === "error" && m.room === room));
    return r.op === "event";
  };
  const chat = await attempt("chat.message", { text: "hello" });
  const answer = await attempt("question", { answer: "B" });
  c.close();
  return { opened: true, chat, answer };
}

describe("invitations", () => {
  test("the owner invites one person by login, as a member or a watcher", async () => {
    const owner = await user(), a = await user(), w = await user();
    const b = await board(owner.id);
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: owner.token, body: { login: await loginOf(a.id) } })).data).toEqual({ added: 1 });
    await api(base, `/api/boards/${b}/members`, { method: "POST", token: owner.token, body: { login: await loginOf(w.id), role: "watcher" } });
    expect(await roleOn(b, a.id)).toBe("member");
    expect(await roleOn(b, w.id)).toBe("watcher");
    expect((await api(base, `/api/boards/${b}`, { token: a.token })).status).toBe(200);
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: owner.token, body: { login: "nobody-here" } })).status).toBe(400);
  });

  test("the owner invites a whole user group", async () => {
    const owner = await user(), a = await user(), c = await user();
    const g = await api(base, "/api/groups", { method: "POST", token: owner.token, body: { name: "Design", logins: [await loginOf(a.id), await loginOf(c.id)] } });
    expect(g.status).toBe(201);
    expect((await api(base, "/api/groups", { token: owner.token })).data.groups.map((x: any) => x.name)).toContain("Design");
    const b = await board(owner.id);
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: owner.token, body: { group: g.data.group.id } })).data).toEqual({ added: 2 });
    expect([await roleOn(b, a.id), await roleOn(b, c.id)]).toEqual(["member", "member"]);
  });

  test("only the owner invites and removes; nobody lowers the owner", async () => {
    const owner = await user(), m = await user(), w = await user(), x = await user();
    const b = await board(owner.id);
    await member(b, m.id, "member");
    await member(b, w.id, "watcher");
    const body = { login: await loginOf(x.id) };
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: m.token, body })).status).toBe(403);
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: w.token, body })).status).toBe(403);
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: x.token, body })).status).toBe(404);
    expect((await api(base, `/api/boards/${b}/members/${owner.id}`, { method: "DELETE", token: owner.token })).status).toBe(404);
    expect((await api(base, `/api/boards/${b}/members/${w.id}`, { method: "DELETE", token: m.token })).status).toBe(403);
    expect((await api(base, `/api/boards/${b}/members/${w.id}`, { method: "DELETE", token: owner.token })).status).toBe(200);
    expect(await roleOn(b, w.id)).toBeNull();
    await api(base, `/api/boards/${b}/members`, { method: "POST", token: owner.token, body: { login: await loginOf(m.id), role: "watcher" } });
    expect(await roleOn(b, m.id)).toBe("member");
  });

  test("members see invites live", async () => {
    const owner = await user(), m = await user(), x = await user();
    const b = await board(owner.id);
    await member(b, m.id);
    const c = await connect(wsUrl, m.token);
    c.send({ op: "join", room: `board:${b}` });
    await c.next((e) => e.op === "joined");
    await api(base, `/api/boards/${b}/members`, { method: "POST", token: owner.token, body: { login: await loginOf(x.id) } });
    expect((await c.next((e) => e.op === "event" && e.type === "board.members")).data).toEqual({ added: 1 });
    c.close();
  });
});

describe("share links", () => {
  test("a watch-only recipient views the board and its sessions but cannot send a message or answer a question", async () => {
    const owner = await user(), r = await user();
    const b = await board(owner.id);
    const s = await session(b, owner.id);
    const l = await link(b, owner.token, "watch");
    expect(l.url).toMatch(/\/join\/bwl_/);
    expect((await api(base, `/api/links/${tokenOf(l.url)}`, { token: r.token })).data).toMatchObject({ board: { id: b }, access: "watch", role: null });
    expect((await api(base, `/api/links/${tokenOf(l.url)}/join`, { method: "POST", token: r.token })).data.role).toBe("watcher");
    expect((await api(base, `/api/boards/${b}`, { token: r.token })).status).toBe(200);
    expect(await tryToAct(r.token, s)).toEqual({ opened: true, chat: false, answer: false });
    expect((await api(base, `/api/sessions/${s}/state`, { method: "POST", token: r.token, body: { state: "blocked" } })).status).toBe(403);
  });

  test("a full-access recipient joins and interacts with sessions", async () => {
    const owner = await user(), r = await user();
    const b = await board(owner.id);
    const s = await session(b, owner.id);
    const l = await link(b, owner.token, "full");
    expect((await api(base, `/api/links/${tokenOf(l.url)}/join`, { method: "POST", token: r.token })).data.role).toBe("member");
    expect(await tryToAct(r.token, s)).toEqual({ opened: true, chat: true, answer: true });
  });

  test("a watcher who opens a full-access link becomes a member; a member who opens a watch link stays one", async () => {
    const owner = await user(), r = await user();
    const b = await board(owner.id);
    const watch = await link(b, owner.token, "watch"), full = await link(b, owner.token, "full");
    await api(base, `/api/links/${tokenOf(watch.url)}/join`, { method: "POST", token: r.token });
    expect((await api(base, `/api/links/${tokenOf(full.url)}/join`, { method: "POST", token: r.token })).data.role).toBe("member");
    expect((await api(base, `/api/links/${tokenOf(watch.url)}/join`, { method: "POST", token: r.token })).data.role).toBe("member");
    expect((await api(base, `/api/links/${tokenOf(watch.url)}/join`, { method: "POST", token: owner.token })).data.role).toBe("owner");
  });

  test("a revoked link no longer opens the board", async () => {
    const owner = await user(), early = await user(), late = await user(), invited = await user();
    const b = await board(owner.id);
    const s = await session(b, owner.id);
    const l = await link(b, owner.token, "full");
    const t = tokenOf(l.url);
    await api(base, `/api/links/${t}/join`, { method: "POST", token: early.token });
    await api(base, `/api/links/${t}/join`, { method: "POST", token: invited.token });
    await api(base, `/api/boards/${b}/members`, { method: "POST", token: owner.token, body: { login: await loginOf(invited.id) } });
    const links = (await api(base, `/api/boards/${b}/links`, { token: owner.token })).data.links;
    expect(links).toEqual([expect.objectContaining({ id: l.id, access: "full", joined: 1 })]);
    expect(JSON.stringify(links)).not.toContain(t);
    expect((await api(base, `/api/boards/${b}/links/${l.id}`, { method: "DELETE", token: owner.token })).data).toEqual({ removed: 1 });
    expect((await api(base, `/api/links/${t}`, { token: late.token })).status).toBe(404);
    expect((await api(base, `/api/links/${t}/join`, { method: "POST", token: late.token })).status).toBe(404);
    expect((await api(base, `/api/boards/${b}`, { token: late.token })).status).toBe(404);
    expect((await api(base, `/api/boards/${b}`, { token: early.token })).status).toBe(404);
    expect((await tryToAct(early.token, s)).opened).toBe(false);
    expect(await roleOn(b, invited.id)).toBe("member");
    expect((await api(base, `/api/boards/${b}/links`, { token: owner.token })).data.links).toEqual([]);
    expect((await api(base, `/api/boards/${b}/links/${l.id}`, { method: "DELETE", token: owner.token })).status).toBe(404);
  });

  test("only the owner makes, lists and revokes links; bad access is refused", async () => {
    const owner = await user(), m = await user();
    const b = await board(owner.id);
    await member(b, m.id);
    expect((await api(base, `/api/boards/${b}/links`, { method: "POST", token: m.token, body: { access: "full" } })).status).toBe(403);
    expect((await api(base, `/api/boards/${b}/links`, { token: m.token })).status).toBe(403);
    expect((await api(base, `/api/boards/${b}/links`, { method: "POST", token: owner.token, body: { access: "admin" } })).status).toBe(400);
    const l = await link(b, owner.token, "watch");
    expect((await api(base, `/api/boards/${b}/links/${l.id}`, { method: "DELETE", token: m.token })).status).toBe(403);
  });
});
