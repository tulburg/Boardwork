// S-19: watching sessions.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { issueAgentToken } from "../src/tokens";
import { watchersOf } from "../src/watchers";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const watch = (s: string, token: string) => api(base, `/api/sessions/${s}/watch`, { method: "PUT", token });
const unwatch = (s: string, token: string) => api(base, `/api/sessions/${s}/watch`, { method: "DELETE", token });

async function setup() {
  const owner = await user(), m = await user(), w = await user();
  const b = await board(owner.id);
  await member(b, m.id);
  await member(b, w.id, "watcher");
  const s = await session(b, owner.id, "Sign-in");
  return { owner, m, w, b, s };
}

describe("watching sessions", () => {
  test("watching adds the user's avatar to the session's header for everyone, live; unwatching removes it", async () => {
    const { owner, m, w, s } = await setup();
    const other = await connect(wsUrl, w.token);
    other.send({ op: "join", room: `session:${s}` });
    await other.next((x) => x.op === "joined");
    const r = await watch(s, m.token);
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ watching: true, watchers: [{ id: m.id }] });
    expect((await other.next((x) => x.op === "event" && x.type === "session.watchers")).data.watchers.map((x: any) => x.id)).toEqual([m.id]);
    expect((await api(base, `/api/sessions/${s}`, { token: owner.token })).data.session).toMatchObject({ watching: false, watchers: [{ id: m.id }] });
    expect((await api(base, `/api/sessions/${s}`, { token: m.token })).data.session.watching).toBe(true);
    expect((await unwatch(s, m.token)).data).toEqual({ watching: false, watchers: [] });
    expect((await other.next((x) => x.op === "event" && x.type === "session.watchers")).data.watchers).toEqual([]);
    other.close();
  });

  test("any invited board member watches, board watchers included; watching twice changes nothing", async () => {
    const { owner, w, s } = await setup();
    await watch(s, owner.token);
    await watch(s, w.token);
    expect((await watch(s, w.token)).data.watchers.map((x: any) => x.id)).toEqual([owner.id, w.id]);
    expect((await watchersOf(s)).map((x) => x.id)).toEqual([owner.id, w.id]);
  });

  test("the board room hears about watchers too", async () => {
    const { owner, m, b, s } = await setup();
    const c = await connect(wsUrl, owner.token);
    c.send({ op: "join", room: `board:${b}` });
    await c.next((x) => x.op === "joined");
    await watch(s, m.token);
    expect((await c.next((x) => x.op === "event" && x.type === "session.watchers")).data).toMatchObject({ session: s });
    c.close();
  });

  test("people who only hold a session link, agents and strangers cannot watch", async () => {
    const { owner, s } = await setup();
    const link = (await api(base, `/api/sessions/${s}/links`, { method: "POST", token: owner.token, body: { access: "talk" } })).data.link;
    const viewer = await user();
    await api(base, `/api/session-links/${link.url.split("/share/")[1]}/join`, { method: "POST", token: viewer.token });
    expect((await watch(s, viewer.token)).status).toBe(403);
    expect((await api(base, `/api/sessions/${s}`, { token: viewer.token })).data.session.can_watch).toBe(false);
    const { token: agent } = await issueAgentToken(owner.id, s, "test");
    expect((await watch(s, agent)).status).toBe(403);
    expect((await watch(s, (await user()).token)).status).toBe(404);
  });

  test("watched sessions make up the user's workspace", async () => {
    const { m, b, s, owner } = await setup();
    const s2 = await session(b, owner.id, "Dashboard");
    await watch(s, m.token);
    await watch(s2, m.token);
    const ws = (await api(base, "/api/me/watching", { token: m.token })).data.sessions;
    expect(ws.map((x: any) => x.id)).toEqual([s2, s]);
    expect(ws[0]).toMatchObject({ title: "Dashboard", board_id: b });
    await unwatch(s2, m.token);
    expect((await api(base, "/api/me/watching", { token: m.token })).data.sessions.map((x: any) => x.id)).toEqual([s]);
  });
});
