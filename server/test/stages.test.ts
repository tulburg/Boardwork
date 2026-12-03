// S-31: design, review and build are stages of each session. Drafts are complete before review or
// ready, drafted sessions are unowned until Build (or an agent's claim on an auto board), and people
// talking on a drafted session reach the drafting agent.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "../src/db";
import { api, member, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
});
afterAll(() => { srv.stop(true); });

async function paired() {
  const u = await user();
  const link = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
  const r = await api(base, `/connect/${link.data.url.split("/connect/")[1]}/pair`, { method: "POST", body: { agent_name: "Claude Code" } });
  return { u, agent: r.data.token as string };
}

async function boardOf(o: { build_mode?: "auto" | "approval" } = {}) {
  const p = await paired();
  const b = (await api(base, "/api/boards", { method: "POST", token: p.u.token, body: { brief: "# Shop\n\nA small shop.", build_mode: o.build_mode ?? "approval" } })).data.board.id as string;
  const draft = (sessions: object[]) => api(base, `/api/agent/boards/${b}/draft`, { method: "POST", token: p.agent, body: { version: 1, sessions } });
  return { ...p, b, draft };
}

const complete = { acceptance: ["A shopper sees the cart total"], steps: ["Cart table", "Cart page"], requirements: [{ kind: "tool", name: "Postgres", available: true }] };
const row = async (id: string) => (await sql`select state, stage, assignee_id from sessions where id = ${id}`)[0];

test("a session without acceptance checks or steps stays in drafting, and the agent is told what is missing", async () => {
  const { draft } = await boardOf();
  const r = await draft([{ key: "a", title: "Cart page", stage: "review" }, { key: "b", title: "Checkout page", stage: "review", ...complete }]);
  expect(r.status).toBe(201);
  const [a, b] = r.data.stages;
  expect(a).toMatchObject({ stage: "drafting", refused: "this session still needs acceptance checks and steps" });
  expect(b).toMatchObject({ stage: "review" });
  expect(b.refused).toBeUndefined();
});

test("an open question or an unavailable tool keeps a session in review, and it cannot be built", async () => {
  const { u, draft } = await boardOf({ build_mode: "auto" });
  const missing = { ...complete, requirements: [{ kind: "permission", name: "Stripe test keys", available: false }] };
  const r = await draft([
    { key: "q", title: "Cart page", ...complete, questions: [{ text: "Do carts survive signing out?" }], stage: "ready" },
    { key: "t", title: "Payments", ...missing, stage: "review" },
    { key: "t2", title: "Refunds", ...missing, questions: [{ text: "Can you add Stripe test keys?" }], stage: "review" },
  ]);
  const [q, t, t2] = r.data.stages;
  expect(q).toMatchObject({ stage: "drafting", refused: "an open question keeps this session in review" });
  expect(t.refused).toContain("raise each unavailable requirement (permission Stripe test keys) as a question first");
  expect(t2.stage).toBe("review");
  const build = await api(base, `/api/sessions/${t2.id}/build`, { method: "POST", token: u.token });
  expect(build.status).toBe(409);
  expect(build.data.error).toContain("answer its open questions first");
  expect((await row(t2.id)).state).toBe("pending");
});

test("on an approval board a complete session waits in review, and Build makes the clicker its owner and hands it to their agent", async () => {
  const { u, agent, b, draft } = await boardOf();
  const ada = await paired();
  await member(b, ada.u.id);
  const r = await draft([{ key: "a", title: "Cart page", ...complete, stage: "ready" }]);
  expect(r.data.stages[0]).toMatchObject({ stage: "drafting", refused: expect.stringContaining("requires approval") });
  const id = r.data.stages[0].id;
  expect((await api(base, `/api/agent/sessions/${id}/messages`, { method: "POST", token: agent, body: { stage: "review" } })).data.stage).toEqual({ stage: "review" });
  expect((await row(id)).assignee_id).toBeNull();
  const built = await api(base, `/api/sessions/${id}/build`, { method: "POST", token: ada.u.token });
  expect(built.status).toBe(200);
  expect(await row(id)).toEqual({ state: "queued", stage: "review", assignee_id: ada.u.id });
  expect((await api(base, `/api/sessions/${id}/build`, { method: "POST", token: u.token })).status).toBe(409);
  // Ada's agent hears about it and takes a token for that one session.
  const inbox = await api(base, "/api/agent/inbox", { token: ada.agent });
  expect(inbox.data.builds).toEqual([expect.objectContaining({ session_id: id, title: "Cart page" })]);
  const start = await api(base, `/api/agent/sessions/${id}/start`, { method: "POST", token: ada.agent });
  expect(start.status).toBe(201);
  expect(start.data.token).toStartWith("bwa_");
  expect((await api(base, `/api/sessions/${id}/state`, { method: "POST", token: start.data.token, body: { state: "active" } })).status).toBe(200);
  expect((await api(base, "/api/agent/inbox", { token: ada.agent })).data.builds).toEqual([]);
  // The drafting agent (the owner's) cannot start someone else's session.
  expect((await api(base, `/api/agent/sessions/${id}/start`, { method: "POST", token: agent })).status).toBe(404);
});

test("on an auto board agents claim ready sessions up to the board's limit", async () => {
  const { u, agent, b, draft } = await boardOf({ build_mode: "auto" });
  const r = await draft([1, 2, 3].map((n) => ({ key: `s${n}`, title: `Shop page ${n}`, ...complete, stage: "ready" })));
  expect(r.data.stages.map((s: any) => s.stage)).toEqual(["ready", "ready", "ready"]);
  const box = await api(base, "/api/agent/inbox", { token: agent });
  expect(box.data.claimable).toHaveLength(3);
  const [a, c, d] = r.data.stages.map((s: any) => s.id);
  expect((await api(base, `/api/agent/sessions/${a}/claim`, { method: "POST", token: agent })).status).toBe(201);
  expect((await api(base, `/api/agent/sessions/${c}/claim`, { method: "POST", token: agent })).status).toBe(201);
  const third = await api(base, `/api/agent/sessions/${d}/claim`, { method: "POST", token: agent });
  expect(third.status).toBe(429);
  expect(third.data.error).toContain("limit");
  expect(await row(a)).toMatchObject({ state: "queued", assignee_id: u.id });
  expect((await api(base, "/api/agent/inbox", { token: agent })).data.claimable).toEqual([]);
  // The owner raises the limit in Settings.
  expect((await api(base, `/api/boards/${b}/settings`, { method: "PATCH", token: u.token, body: { agent_limit: 3 } })).data.settings.agent_limit).toBe(3);
  expect((await api(base, `/api/agent/sessions/${d}/claim`, { method: "POST", token: agent })).status).toBe(201);
});

test("switching the board to approval puts ready sessions back in review, and claims are refused", async () => {
  const { u, agent, b, draft } = await boardOf({ build_mode: "auto" });
  const r = await draft([{ key: "a", title: "Cart page", ...complete, stage: "ready" }]);
  const id = r.data.stages[0].id;
  await api(base, `/api/boards/${b}/settings`, { method: "PATCH", token: u.token, body: { build_mode: "approval" } });
  expect((await row(id)).stage).toBe("review");
  expect((await api(base, `/api/agent/sessions/${id}/claim`, { method: "POST", token: agent })).status).toBe(403);
  await api(base, `/api/boards/${b}/settings`, { method: "PATCH", token: u.token, body: { build_mode: "auto" } });
  expect((await row(id)).stage).toBe("ready");
});

test("a message or an answer on a drafted session reaches the drafting agent, which replies", async () => {
  const { u, agent, draft } = await boardOf();
  const r = await draft([{ key: "a", title: "Cart page", ...complete, questions: [{ text: "Guest checkout too?" }], stage: "review" }]);
  const id = r.data.stages[0].id;
  expect((await api(base, "/api/agent/inbox", { token: agent })).data.conversations).toEqual([]);
  await api(base, `/api/sessions/${id}/timeline`, { method: "POST", token: u.token, body: { kind: "message", body: "Keep the cart for a week." } });
  const box = await api(base, "/api/agent/inbox?wait=1", { token: agent });
  expect(box.data.conversations).toEqual([expect.objectContaining({ session_id: id })]);
  const read = await api(base, `/api/agent/sessions/${id}`, { token: agent });
  expect(read.data.session.acceptance).toEqual(["A shopper sees the cart total"]);
  expect(read.data.readiness).toMatchObject({ open_questions: 1, can_build: false });
  expect(read.data.timeline.at(-1).body).toBe("Keep the cart for a week.");
  expect((await api(base, `/api/agent/sessions/${id}/messages`, { method: "POST", token: agent, body: { body: "Done: carts last 7 days." } })).status).toBe(201);
  expect((await api(base, "/api/agent/inbox", { token: agent })).data.conversations).toEqual([]);
  // Answering the question reaches it too.
  const [q] = await sql`select id from session_questions where session_id = ${id}`;
  await api(base, `/api/questions/${q.id}/answer`, { method: "POST", token: u.token, body: { answer: "Yes" } });
  expect((await api(base, "/api/agent/inbox", { token: agent })).data.conversations).toEqual([expect.objectContaining({ session_id: id })]);
  expect((await row(id)).state).toBe("pending");
});
