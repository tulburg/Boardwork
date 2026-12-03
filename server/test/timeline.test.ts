// S-16: the session timeline.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const post = (s: string, token: string, b: object) => api(base, `/api/sessions/${s}/timeline`, { method: "POST", token, body: b });
async function setup() {
  const me = await user();
  const b = await board(me.id);
  const s = await session(b, me.id, "Sign-in");
  const { token: agent } = await issueAgentToken(me.id, s, "test");
  return { me, b, s, agent };
}

describe("session timeline", () => {
  test("a user message and the agent's reply come back as one event", async () => {
    const { me, s, agent } = await setup();
    const m = await post(s, me.token, { kind: "message", body: "Use GitLab too" });
    expect(m.status).toBe(201);
    expect(m.data.entry).toMatchObject({ kind: "message", body: "Use GitLab too", who: { id: me.id, agent: false } });
    await post(s, agent, { kind: "step", body: "Read the auth routes" });
    expect((await post(s, agent, { kind: "reply", body: "Adding GitLab to the spec now.", reply_to: m.data.entry.id })).status).toBe(201);
    await post(s, agent, { kind: "reply", body: "Done.", reply_to: m.data.entry.id });
    const { entries } = (await api(base, `/api/sessions/${s}/timeline`, { token: me.token })).data;
    expect(entries.map((e: any) => e.kind)).toEqual(["message", "step", "reply"]);
    expect(entries[0].reply).toMatchObject({ kind: "reply", body: "Adding GitLab to the spec now.", who: { agent: true } });
    expect(entries[2].body).toBe("Done.");
  });

  test("every entry kind is kept in order with its data", async () => {
    const { me, s, agent } = await setup();
    await post(s, agent, { kind: "report", body: "## Plan\nThree steps." });
    await post(s, agent, { kind: "todo", data: { items: [{ text: "Callback", done: true }, { text: "Tests" }] } });
    await post(s, agent, { kind: "step", body: "Wrote the callback", data: { done: true } });
    await post(s, agent, { kind: "decision", body: "Hash tokens with SHA-256" });
    await post(s, agent, { kind: "question", body: "GitHub only?", data: { answer: "GitHub and GitLab", answered_by: "tolu", decision: true } });
    await post(s, agent, { kind: "comment", body: "The OAuth app needs a callback URL." });
    await post(s, agent, { kind: "design", body: "Pick a sign-in layout", data: { url: "https://example.com/design/1", title: "Sign-in, 3 variants" } });
    const { entries } = (await api(base, `/api/sessions/${s}/timeline`, { token: me.token })).data;
    expect(entries.map((e: any) => e.kind)).toEqual(["report", "todo", "step", "decision", "question", "comment", "design"]);
    expect(entries[1].data.items).toEqual([{ text: "Callback", done: true }, { text: "Tests", done: false }]);
    expect(entries[4].data).toMatchObject({ answer: "GitHub and GitLab", decision: true });
    expect(entries[6].data).toEqual({ url: "https://example.com/design/1", title: "Sign-in, 3 variants" });
  });

  test("people post messages and agents post the rest", async () => {
    const { me, s, agent } = await setup();
    expect((await post(s, me.token, { kind: "report", body: "x" })).status).toBe(403);
    expect((await post(s, agent, { kind: "message", body: "x" })).status).toBe(403);
    expect((await post(s, agent, { kind: "reply", body: "x", reply_to: "999999999" })).status).toBe(400);
    expect((await post(s, agent, { kind: "design", data: { url: "javascript:alert(1)" } })).status).toBe(400);
    expect((await post(s, agent, { kind: "todo", data: {} })).status).toBe(400);
    expect((await post(s, me.token, { kind: "message", body: "  " })).status).toBe(400);
    expect((await post(s, me.token, { kind: "shout", body: "x" })).status).toBe(400);
  });

  test("a reply must answer a message in the same session", async () => {
    const a = await setup(), b = await setup();
    const m = await post(a.s, a.me.token, { kind: "message", body: "Hi" });
    expect((await post(b.s, b.agent, { kind: "reply", body: "x", reply_to: m.data.entry.id })).status).toBe(400);
  });

  test("watchers read but cannot post; others in the board post messages; strangers see nothing", async () => {
    const { me, b, s } = await setup();
    const w = await user(), m = await user(), x = await user();
    await member(b, w.id, "watcher");
    await member(b, m.id);
    expect((await api(base, `/api/sessions/${s}/timeline`, { token: w.token })).status).toBe(200);
    expect((await post(s, w.token, { kind: "message", body: "hi" })).status).toBe(403);
    expect((await post(s, m.token, { kind: "message", body: "hi from Ada" })).data.entry.who.id).toBe(m.id);
    expect((await api(base, `/api/sessions/${s}/timeline`, { token: x.token })).status).toBe(404);
    expect(me.id).toBeTruthy();
  });

  test("new entries arrive live", async () => {
    const { me, s, agent } = await setup();
    const c = await connect(wsUrl, me.token);
    c.send({ op: "join", room: `session:${s}` });
    await c.next((x) => x.op === "joined");
    await post(s, agent, { kind: "comment", body: "Starting" });
    const ev = await c.next((x) => x.op === "event" && x.type === "timeline.entry");
    expect(ev.data).toMatchObject({ kind: "comment", body: "Starting", who: { agent: true } });
    c.close();
  });
});
