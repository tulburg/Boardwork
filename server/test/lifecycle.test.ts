// S-12: the session model and lifecycle.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { TRANSITIONS } from "../src/lifecycle";
import { STATES } from "../src/sessions";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const move = (s: string, token: string, state: string) => api(base, `/api/sessions/${s}/state`, { method: "POST", token, body: { state } });
const stateOf = async (s: string) => (await sql`select state from sessions where id = ${s}`)[0].state;
const ready = (b: string) => sql`update boards set mode = 'build' where id = ${b}`;
const put = (s: string, st: string) => sql`update sessions set state = ${st} where id = ${s}`;

describe("session lifecycle", () => {
  test("each state transition is allowed only as listed, and each is shown live on the board and in the session", async () => {
    const me = await user();
    const b = await board(me.id);
    await ready(b);
    const s = await session(b, me.id, "Sign-in", "pending");
    const onBoard = await connect(wsUrl, me.token), inSession = await connect(wsUrl, me.token);
    onBoard.send({ op: "join", room: `board:${b}` });
    inSession.send({ op: "join", room: `session:${s}` });
    await onBoard.next((x) => x.op === "joined");
    await inSession.next((x) => x.op === "joined");
    for (const from of STATES) {
      for (const to of STATES) {
        if (from === to) continue;
        await put(s, from);
        const r = await move(s, me.token, to);
        const ok = TRANSITIONS[from].includes(to);
        expect([from, to, r.status]).toEqual([from, to, ok ? 200 : 409]);
        expect(await stateOf(s)).toBe(ok ? to : from);
        if (ok) {
          expect((await onBoard.next((x) => x.op === "event" && x.type === "session.state" && x.data.state === to)).data.session).toBe(s);
          expect((await inSession.next((x) => x.op === "event" && x.type === "session.state" && x.data.state === to)).data.session).toBe(s);
        }
      }
    }
    onBoard.close(); inSession.close();
  });

  test("before the board is ready for build, no session can be queued", async () => {
    const me = await user();
    const b = await board(me.id);
    const s = await session(b, me.id, "Sign-in", "pending");
    for (const mode of ["design", "review"]) {
      await sql`update boards set mode = ${mode} where id = ${b}`;
      const r = await move(s, me.token, "queued");
      expect(r.status).toBe(409);
      expect(r.data.error).toContain(`${mode} mode`);
    }
    await ready(b);
    expect((await move(s, me.token, "queued")).status).toBe(200);
  });

  test("on an approval-required board, an agent cannot queue a session its user has not approved", async () => {
    const me = await user(), other = await user();
    const b = await board(me.id);
    await member(b, other.id);
    await ready(b);
    const s = await session(b, me.id, "Sign-in", "pending");
    const { token: agent } = await issueAgentToken(me.id, s, "test");
    const r = await move(s, agent, "queued");
    expect(r.status).toBe(409);
    expect(r.data.error).toContain("requires approval");
    expect((await api(base, `/api/sessions/${s}/approve`, { method: "POST", token: other.token })).data.session).toMatchObject({ approved_by: other.id, assignee_id: other.id });
    expect((await move(s, agent, "queued")).status).toBe(409);
    expect((await api(base, `/api/sessions/${s}/approve`, { method: "POST", token: me.token })).status).toBe(409);
    await sql`update sessions set assignee_id = null where id = ${s}`;
    expect((await api(base, `/api/sessions/${s}/approve`, { method: "POST", token: me.token })).data.session.moves).toEqual(["queued"]);
    expect((await move(s, agent, "queued")).status).toBe(200);
  });

  test("on boards without required approval, an assigned session is queued by the assignee's agent without a click", async () => {
    const me = await user(), ada = await user();
    const b = await board(me.id);
    await member(b, ada.id);
    await sql`update boards set build_mode = 'auto' where id = ${b}`;
    const early = (await api(base, `/api/boards/${b}/sessions`, { method: "POST", token: me.token, body: { title: "Write the OAuth callback", assignee: ada.id } })).data.session;
    expect(early.state).toBe("pending");
    await api(base, `/api/boards/${b}/mode`, { method: "PUT", token: me.token, body: { mode: "build" } });
    expect(await stateOf(early.id)).toBe("queued");
    const log = (await api(base, `/api/sessions/${early.id}/states`, { token: me.token })).data.states;
    expect(log.at(-1)).toMatchObject({ from_state: "pending", to_state: "queued", actor: `agent:auto:${ada.id}` });
    const later = (await api(base, `/api/boards/${b}/sessions`, { method: "POST", token: me.token, body: { title: "Hash the tokens" } })).data.session;
    expect(await stateOf(later.id)).toBe("pending");
    await api(base, `/api/sessions/${later.id}`, { method: "PATCH", token: me.token, body: { assignee: ada.id } });
    expect(await stateOf(later.id)).toBe("queued");
    const approvalBoard = await board(me.id);
    await ready(approvalBoard);
    const held = (await api(base, `/api/boards/${approvalBoard}/sessions`, { method: "POST", token: me.token, body: { title: "Not on its own", assignee: me.id } })).data.session;
    expect(await stateOf(held.id)).toBe("pending");
  });

  test("reactivating a completed session moves it back to active or queued and logs who did it", async () => {
    const me = await user(), m = await user();
    const b = await board(me.id);
    await member(b, m.id);
    await ready(b);
    const s = await session(b, me.id, "Done", "completed");
    expect((await move(s, m.token, "active")).status).toBe(200);
    const log = (await api(base, `/api/sessions/${s}/states`, { token: me.token })).data.states;
    const login = (await sql`select login from users where id = ${m.id}`)[0].login;
    expect(log.at(-1)).toMatchObject({ from_state: "completed", to_state: "active", actor: m.id, login });
    await put(s, "completed");
    expect((await move(s, me.token, "queued")).status).toBe(200);
    expect((await move(s, me.token, "pending")).status).toBe(200);
  });

  test("a session has a title, a description, an author, an optional assignee, a parent, children and dependencies", async () => {
    const me = await user(), w = await user();
    const b = await board(me.id);
    await member(b, w.id, "watcher");
    const mk = (body: object) => api(base, `/api/boards/${b}/sessions`, { method: "POST", token: me.token, body });
    expect((await mk({ title: "x" })).status).toBe(400);
    expect((await mk({ title: "Sign-in", assignee: w.id })).status).toBe(400);
    expect((await api(base, `/api/boards/${b}/sessions`, { method: "POST", token: w.token, body: { title: "Mine" } })).status).toBe(403);
    const parent = (await mk({ title: "Sign-in", description: "People need accounts to share boards." })).data.session;
    expect(parent).toMatchObject({ title: "Sign-in", description: "People need accounts to share boards.", state: "pending" });
    const child = (await mk({ title: "GitHub OAuth callback", parent: parent.id })).data.session;
    const other = (await mk({ title: "Token hashing" })).data.session;
    expect((await api(base, `/api/sessions/${child.id}/dependencies/${other.id}`, { method: "PUT", token: me.token })).data.depends_on.map((x: any) => x.id)).toEqual([other.id]);
    expect((await api(base, `/api/sessions/${other.id}/dependencies/${child.id}`, { method: "PUT", token: me.token })).status).toBe(409);
    expect((await api(base, `/api/sessions/${parent.id}`, { method: "PATCH", token: me.token, body: { parent: child.id } })).status).toBe(409);
    expect((await api(base, `/api/sessions/${parent.id}`, { method: "PATCH", token: me.token, body: { parent: parent.id } })).status).toBe(409);
    const p = (await api(base, `/api/sessions/${parent.id}`, { token: me.token })).data.session;
    expect(p.children.map((x: any) => x.id)).toEqual([child.id]);
    const c = (await api(base, `/api/sessions/${child.id}`, { token: me.token })).data.session;
    expect(c.parent.id).toBe(parent.id);
    expect((await api(base, `/api/sessions/${other.id}`, { token: me.token })).data.session.needed_by.map((x: any) => x.id)).toEqual([child.id]);
    const renamed = (await api(base, `/api/sessions/${child.id}`, { method: "PATCH", token: me.token, body: { title: "GitHub OAuth callback route", assignee: me.id } })).data.session;
    expect(renamed).toMatchObject({ title: "GitHub OAuth callback route", assignee_id: me.id });
    expect((await api(base, `/api/sessions/${child.id}/dependencies/${other.id}`, { method: "DELETE", token: me.token })).data.depends_on).toEqual([]);
  });

  test("an agent creates sessions on its own board", async () => {
    const me = await user();
    const b = await board(me.id), elsewhere = await board(me.id);
    const s = await session(b, me.id);
    const { token: agent } = await issueAgentToken(me.id, s, "test");
    expect((await api(base, `/api/boards/${b}/sessions`, { method: "POST", token: agent, body: { title: "Follow-up: rate limits" } })).status).toBe(201);
    expect((await api(base, `/api/boards/${elsewhere}/sessions`, { method: "POST", token: agent, body: { title: "Somewhere else" } })).status).toBe(404);
  });
});
