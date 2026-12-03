// S-18: session privacy and session share links.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });
afterEach(() => { delete process.env.BOARDWORK_SESSION_PRIVACY; });

const say = (s: string, token: string, body = "hello") => api(base, `/api/sessions/${s}/timeline`, { method: "POST", token, body: { kind: "message", body } });
const privacy = (s: string, token: string, v: string | null) => api(base, `/api/sessions/${s}/privacy`, { method: "PUT", token, body: { privacy: v } });
const summary = async (s: string, token: string) => (await api(base, `/api/sessions/${s}`, { token })).data.session;
const tokenOf = (url: string) => url.split("/share/")[1]!;

async function setup() {
  const owner = await user(), author = await user(), m = await user(), w = await user();
  const b = await board(owner.id);
  await member(b, author.id);
  await member(b, m.id);
  await member(b, w.id, "watcher");
  const s = await session(b, author.id, "Sign-in");
  return { owner, author, m, w, b, s };
}

describe("session privacy", () => {
  test("a session inherits its privacy from the board, and the board from the system", async () => {
    const { owner, b, s } = await setup();
    expect(await summary(s, owner.token)).toMatchObject({ privacy: "unrestricted", privacy_from: "system" });
    process.env.BOARDWORK_SESSION_PRIVACY = "restricted";
    expect(await summary(s, owner.token)).toMatchObject({ privacy: "restricted", privacy_from: "system" });
    await api(base, `/api/boards/${b}/settings`, { method: "PATCH", token: owner.token, body: { session_privacy: "unrestricted" } });
    expect(await summary(s, owner.token)).toMatchObject({ privacy: "unrestricted", privacy_from: "board" });
    await privacy(s, owner.token, "restricted");
    expect(await summary(s, owner.token)).toMatchObject({ privacy: "restricted", privacy_from: "session" });
    await privacy(s, owner.token, null);
    expect(await summary(s, owner.token)).toMatchObject({ privacy: "unrestricted", privacy_from: "board" });
  });

  test("in a restricted session, an unpermitted member cannot message the agent", async () => {
    const { owner, author, m, s } = await setup();
    expect((await say(s, m.token)).status).toBe(201);
    expect((await privacy(s, author.token, "restricted")).data).toMatchObject({ privacy: "restricted", from: "session" });
    expect((await summary(s, m.token)).can_message).toBe(false);
    expect((await say(s, m.token)).status).toBe(403);
    const c = await connect(wsUrl, m.token);
    c.send({ op: "join", room: `session:${s}` });
    await c.next((x) => x.op === "joined");
    c.send({ op: "publish", room: `session:${s}`, type: "chat.message", data: { text: "hi" } });
    expect((await c.next((x) => x.op === "error")).error).toBe("read only");
    c.close();
    expect((await say(s, author.token)).status).toBe(201);
    expect((await say(s, owner.token)).status).toBe(201);
  });

  test("permitted members talk in a restricted session; watchers never do", async () => {
    const { owner, m, w, s } = await setup();
    await privacy(s, owner.token, "restricted");
    const r = await api(base, `/api/sessions/${s}/permits`, { method: "PUT", token: owner.token, body: { user_ids: [m.id, w.id] } });
    expect(r.data.permits.map((x: any) => x.id)).toEqual([m.id]);
    expect((await say(s, m.token)).status).toBe(201);
    expect((await summary(s, m.token)).can_message).toBe(true);
    expect((await say(s, w.token)).status).toBe(403);
  });

  test("an unpermitted member cannot answer a decision in a restricted session, but can respond to a blocker", async () => {
    const { owner, author, m, s } = await setup();
    await privacy(s, owner.token, "restricted");
    const { token: agent } = await issueAgentToken(author.id, s, "test");
    const d = (await api(base, `/api/sessions/${s}/questions`, { method: "POST", token: agent, body: { text: "Which?", decision: true } })).data.question;
    const i = (await api(base, `/api/sessions/${s}/questions`, { method: "POST", token: agent, body: { text: "Key?", decision: false } })).data.question;
    expect((await api(base, `/api/questions/${d.id}/answer`, { method: "POST", token: m.token, body: { answer: "A" } })).status).toBe(403);
    expect((await api(base, `/api/questions/${i.id}/answer`, { method: "POST", token: m.token, body: { answer: "Here" } })).status).toBe(200);
  });

  test("privacy changes while the session is active, not once it is completed; only the author and owner change it", async () => {
    const { owner, author, m, b } = await setup();
    const active = await session(b, author.id, "Running", "active");
    expect((await privacy(active, m.token, "restricted")).status).toBe(403);
    expect((await privacy(active, author.token, "restricted")).status).toBe(200);
    expect((await privacy(active, owner.token, "unrestricted")).status).toBe(200);
    expect((await privacy(active, owner.token, "secret")).status).toBe(400);
    const done = await session(b, author.id, "Done", "completed");
    expect((await privacy(done, owner.token, "restricted")).status).toBe(409);
  });

  test("message boxes learn about privacy changes live", async () => {
    const { owner, m, s } = await setup();
    const c = await connect(wsUrl, m.token);
    c.send({ op: "join", room: `session:${s}` });
    await c.next((x) => x.op === "joined");
    await privacy(s, owner.token, "restricted");
    expect((await c.next((x) => x.op === "event" && x.type === "session.privacy")).data).toMatchObject({ session: s, privacy: "restricted" });
    c.close();
  });
});

describe("session share links", () => {
  test("a view-only link opens the session but cannot send messages", async () => {
    const { owner, s } = await setup();
    const r = await user();
    const link = (await api(base, `/api/sessions/${s}/links`, { method: "POST", token: owner.token, body: { access: "view" } })).data.link;
    expect(link.url).toMatch(/\/share\/bws_/);
    expect((await api(base, `/api/sessions/${s}`, { token: r.token })).status).toBe(404);
    expect((await api(base, `/api/session-links/${tokenOf(link.url)}`, { token: r.token })).data).toMatchObject({ session: { id: s, title: "Sign-in" }, access: "view" });
    expect((await api(base, `/api/session-links/${tokenOf(link.url)}/join`, { method: "POST", token: r.token })).status).toBe(200);
    expect(await summary(s, r.token)).toMatchObject({ id: s, access: "read", can_message: false });
    expect((await api(base, `/api/sessions/${s}/timeline`, { token: r.token })).status).toBe(200);
    expect((await say(s, r.token)).status).toBe(403);
    const c = await connect(wsUrl, r.token);
    c.send({ op: "join", room: `session:${s}` });
    expect((await c.next((x) => x.op === "joined" || x.op === "error")).op).toBe("joined");
    c.send({ op: "publish", room: `session:${s}`, type: "chat.message", data: { text: "hi" } });
    expect((await c.next((x) => x.op === "error")).error).toBe("read only");
    c.close();
    const sb = (await api(base, `/api/sessions/${s}`, { token: r.token })).data.session.board_id;
    expect((await api(base, `/api/boards/${sb}`, { token: r.token })).status).toBe(404);
  });

  test("a talk link lets the recipient message the agent, even in a restricted session", async () => {
    const { owner, s } = await setup();
    await privacy(s, owner.token, "restricted");
    const r = await user();
    const link = (await api(base, `/api/sessions/${s}/links`, { method: "POST", token: owner.token, body: { access: "talk" } })).data.link;
    await api(base, `/api/session-links/${tokenOf(link.url)}/join`, { method: "POST", token: r.token });
    expect((await summary(s, r.token)).can_message).toBe(true);
    expect((await say(s, r.token)).status).toBe(201);
  });

  test("revoking a session link closes the session to whoever came through it", async () => {
    const { owner, m, s } = await setup();
    const r = await user();
    const link = (await api(base, `/api/sessions/${s}/links`, { method: "POST", token: owner.token, body: { access: "view" } })).data.link;
    await api(base, `/api/session-links/${tokenOf(link.url)}/join`, { method: "POST", token: r.token });
    expect((await api(base, `/api/sessions/${s}/links`, { token: owner.token })).data.links).toEqual([expect.objectContaining({ id: link.id, joined: 1 })]);
    expect((await api(base, `/api/sessions/${s}/links`, { token: m.token })).status).toBe(403);
    expect((await api(base, `/api/sessions/${s}/links/${link.id}`, { method: "DELETE", token: owner.token })).data).toEqual({ removed: 1 });
    expect((await api(base, `/api/sessions/${s}`, { token: r.token })).status).toBe(404);
    expect((await api(base, `/api/session-links/${tokenOf(link.url)}`, { token: r.token })).status).toBe(404);
    expect((await api(base, `/api/sessions/${s}/links`, { method: "POST", token: owner.token, body: { access: "edit" } })).status).toBe(400);
  });
});
