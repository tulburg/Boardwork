// S-15: the board's sessions carry everything a card shows, and a session's steps reach the board live.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "../src/db";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

test("each session comes with its card's details: description, author, watchers, steps, question and links", async () => {
  const me = await user();
  const b = await board(me.id);
  const s1 = await session(b, me.id, "Secure realtime socket layer");
  const s2 = await session(b, me.id, "Presence and heartbeats", "pending");
  await sql`update sessions set description = 'One socket per client.', parent_id = ${s1} where id = ${s2}`;
  await sql`insert into session_dependencies (session_id, depends_on) values (${s2}, ${s1})`;
  await sql`insert into session_watchers (session_id, user_id) values (${s1}, ${me.id})`;
  const { token: agent } = await issueAgentToken(me.id, s1, "Claude Opus 5.5");
  const post = (body: object) => api(base, `/api/sessions/${s1}/timeline`, { method: "POST", token: agent, body });
  await post({ kind: "step", body: "Typed event envelope", data: { done: true } });
  await post({ kind: "step", body: "Board and session rooms", data: { done: false } });
  await api(base, `/api/sessions/${s1}/questions`, { method: "POST", token: agent, body: { text: "How long should a token live?", target: "author" } });
  const { sessions } = (await api(base, `/api/boards/${b}/sessions`, { token: me.token })).data;
  const one = sessions.find((x: any) => x.id === s1);
  const two = sessions.find((x: any) => x.id === s2);
  expect(one.author_id).toBe(me.id);
  expect(one.author_name).toBeTruthy();
  expect(one.description).toBe("");
  expect(one.watchers.map((w: any) => w.id)).toEqual([me.id]);
  expect(one.steps).toEqual([{ text: "Typed event envelope", done: true }, { text: "Board and session rooms", done: false }]);
  expect(one.agents[0].name).toBe("Claude Opus 5.5");
  expect(one.question).toEqual({ text: "How long should a token live?", target: "author" });
  expect(one.created_at).toBeTruthy();
  expect(two).toMatchObject({ description: "One socket per client.", parent_id: s1, depends_on: [s1], author_id: me.id });
});

test("a todo list replaces the step entries as a card's steps", async () => {
  const me = await user();
  const b = await board(me.id);
  const s = await session(b, me.id, "Checkout flow");
  const { token: agent } = await issueAgentToken(me.id, s, "test");
  await api(base, `/api/sessions/${s}/timeline`, { method: "POST", token: agent, body: { kind: "todo", body: "Plan", data: { items: [{ text: "Cart", done: true }, { text: "Pay", done: false }] } } });
  const { sessions } = (await api(base, `/api/boards/${b}/sessions`, { token: me.token })).data;
  expect(sessions[0].steps).toEqual([{ text: "Cart", done: true }, { text: "Pay", done: false }]);
});

test("a new step reaches everyone on the board, so cards update live", async () => {
  const me = await user();
  const b = await board(me.id);
  const s = await session(b, me.id, "Replay missed events");
  const { token: agent } = await issueAgentToken(me.id, s, "test");
  const c = await connect(wsUrl, me.token);
  c.send({ op: "join", room: `board:${b}` });
  await c.next((m) => m.op === "joined");
  await api(base, `/api/sessions/${s}/timeline`, { method: "POST", token: agent, body: { kind: "step", body: "Read the log" } });
  const e = await c.next((m) => m.op === "event" && m.type === "session.updated");
  expect(e.data).toEqual({ session: s, steps: true });
  c.close();
});
