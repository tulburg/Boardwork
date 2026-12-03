// S-17: blocked sessions and questions.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const ask = (s: string, token: string, b: object) => api(base, `/api/sessions/${s}/questions`, { method: "POST", token, body: b });
const reply = (q: string, token: string, answer: string) => api(base, `/api/questions/${q}/answer`, { method: "POST", token, body: { answer } });
const stateOf = async (s: string) => (await sql`select state from sessions where id = ${s}`)[0].state;

async function setup(state = "active") {
  const owner = await user(), m = await user(), w = await user();
  const b = await board(owner.id);
  await member(b, m.id);
  await member(b, w.id, "watcher");
  const s = await session(b, owner.id, "Sign-in", state);
  const { token: agent } = await issueAgentToken(owner.id, s, "test");
  return { owner, m, w, b, s, agent };
}

describe("questions", () => {
  test("a viewer without access cannot answer a decision question but can respond to a non-decision blocker", async () => {
    const { m, w, s, agent } = await setup();
    const d = await ask(s, agent, { text: "GitHub only, or GitLab too?", target: "author", decision: true });
    expect(d.status).toBe(201);
    const issue = await ask(s, agent, { text: "The staging OAuth app is missing. Can someone create it?", target: "watchers", decision: false });
    const listed = (await api(base, `/api/sessions/${s}/questions`, { token: w.token })).data.questions;
    expect(listed.map((q: any) => q.can_answer)).toEqual([false, true]);
    expect((await reply(d.data.question.id, w.token, "Both")).status).toBe(403);
    const r = await reply(issue.data.question.id, w.token, "Created it: bw-staging");
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ state: "blocked", open: 1 });
    expect((await reply(d.data.question.id, m.token, "Both")).data).toMatchObject({ state: "active", open: 0 });
  });

  test("asking blocks the session; answering the last open question returns it to its previous state", async () => {
    for (const start of ["active", "queued"]) {
      const { owner, s, agent } = await setup(start);
      const q1 = (await ask(s, agent, { text: "First?" })).data.question;
      expect(await stateOf(s)).toBe("blocked");
      const q2 = (await ask(s, agent, { text: "Second?" })).data.question;
      expect((await reply(q1.id, owner.token, "Yes")).data.state).toBe("blocked");
      expect(await stateOf(s)).toBe("blocked");
      expect((await reply(q2.id, owner.token, "No")).data.state).toBe(start);
      expect(await stateOf(s)).toBe(start);
      expect((await reply(q2.id, owner.token, "Again")).status).toBe(409);
    }
  });

  test("a session blocked by hand goes back to active once its questions are answered", async () => {
    const { owner, s, agent } = await setup("blocked");
    const q = (await ask(s, agent, { text: "Which?" })).data.question;
    expect((await reply(q.id, owner.token, "This one")).data.state).toBe("active");
  });

  test("the answer lands on the timeline, in place, and in context.md", async () => {
    const { owner, s, agent } = await setup();
    const c = await connect(wsUrl, owner.token);
    c.send({ op: "join", room: `session:${s}` });
    await c.next((x) => x.op === "joined");
    const q = (await ask(s, agent, { text: "Hash with SHA-256 or bcrypt?", decision: true })).data.question;
    expect((await c.next((x) => x.op === "event" && x.type === "question")).data).toMatchObject({ state: "blocked", question: { id: q.id, decision: true } });
    await reply(q.id, owner.token, "SHA-256: tokens are random");
    const updated = await c.next((x) => x.op === "event" && x.type === "timeline.entry" && x.data.data?.answer);
    expect(updated.data).toMatchObject({ id: q.entry_id, kind: "question", data: { answer: "SHA-256: tokens are random", decision: true } });
    c.close();
    const tl = (await api(base, `/api/sessions/${s}/timeline`, { token: owner.token })).data.entries;
    expect(tl.filter((e: any) => e.kind === "question")).toHaveLength(1);
    const login = (await sql`select login from users where id = ${owner.id}`)[0].login;
    expect(tl[0].data).toMatchObject({ question_id: q.id, answered_by: login });
    const md = (await api(base, `/api/sessions/${s}/context`, { token: owner.token })).data.markdown;
    expect(md).toContain(`- Hash with SHA-256 or bcrypt? Answer: SHA-256: tokens are random (@${login})`);
  });

  test("an answered blocker is recorded as the current state in context.md", async () => {
    const { w, s, agent, owner } = await setup();
    const q = (await ask(s, agent, { text: "Need the staging key", decision: false })).data.question;
    const login = (await sql`select login from users where id = ${w.id}`)[0].login;
    await reply(q.id, w.token, "Added it");
    expect((await api(base, `/api/sessions/${s}/context`, { token: owner.token })).data.markdown).toContain(`Unblocked by @${login}: Added it`);
  });

  test("only the session's agent asks, about a session that can block", async () => {
    const { owner, b, s, agent } = await setup();
    expect((await ask(s, owner.token, { text: "x" })).status).toBe(403);
    expect((await ask(s, agent, { text: "x", target: "everyone" })).status).toBe(400);
    expect((await ask(s, agent, { text: " " })).status).toBe(400);
    const done = await session(b, owner.id, "Done", "completed");
    const { token: a2 } = await issueAgentToken(owner.id, done, "test");
    expect((await ask(done, a2, { text: "x" })).status).toBe(409);
    expect((await ask(done, agent, { text: "x" })).status).toBe(403); // S-21: it reads other sessions but asks only in its own
    const q = (await ask(s, agent, { text: "x" })).data.question;
    expect((await reply(q.id, agent, "self")).status).toBe(403);
    const stranger = await user();
    expect((await reply(q.id, stranger.token, "hi")).status).toBe(404);
  });

  test("blocked sessions show on the board and in the dashboard count, live", async () => {
    const { owner, b, s, agent } = await setup();
    await session(b, owner.id, "Other");
    const c = await connect(wsUrl, owner.token);
    c.send({ op: "join", room: `board:${b}` });
    await c.next((x) => x.op === "joined");
    const q = (await ask(s, agent, { text: "Which?" })).data.question;
    expect((await c.next((x) => x.op === "event" && x.type === "session.state")).data).toEqual({ session: s, state: "blocked" });
    expect((await api(base, `/api/boards/${b}`, { token: owner.token })).data.board.blocked).toBe(1);
    const list = (await api(base, `/api/boards/${b}/sessions`, { token: owner.token })).data.sessions;
    expect(list[0]).toMatchObject({ id: s, state: "blocked", open_questions: 1 });
    await reply(q.id, owner.token, "That");
    expect((await c.next((x) => x.op === "event" && x.type === "session.state")).data).toEqual({ session: s, state: "active" });
    expect((await api(base, `/api/boards/${b}`, { token: owner.token })).data.board.blocked).toBe(0);
    c.close();
  });
});
