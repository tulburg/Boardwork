// S-15: the agent working a session reports its model, branch, diff size and pull request, and the
// board's cards carry them.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { api, listen, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string;
beforeAll(async () => { srv = await tlsServer(); base = `https://localhost:${srv.port}`; });
afterAll(() => { srv.stop(true); });

const complete = { acceptance: ["Notes save"], steps: ["Table", "Page"], requirements: [] };

async function building() {
  const u = await user();
  const link = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
  const agent = (await api(base, `/connect/${link.data.url.split("/connect/")[1]}/pair`, { method: "POST", body: { agent_name: "Codex" } })).data.token;
  await listen(base, agent);
  const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Notes", build_mode: "approval" } })).data.board.id;
  const r = await api(base, `/api/agent/boards/${b}/draft`, { method: "POST", token: agent, body: { version: 1, sessions: [{ key: "a", title: "Notes page", ...complete, stage: "review" }] } });
  const id = r.data.stages[0].id;
  await api(base, `/api/sessions/${id}/build`, { method: "POST", token: u.token });
  const tok = (await api(base, `/api/agent/sessions/${id}/start`, { method: "POST", token: agent })).data.token;
  return { u, b, id, tok };
}

test("the session's agent reports its model, branch, diff size and pull request, and the card shows them", async () => {
  const { u, b, id, tok } = await building();
  const put = (body: object, token = tok) => api(base, `/api/sessions/${id}/work`, { method: "PUT", token, body });
  expect((await put({ model: "gpt-5-codex" })).status).toBe(200);
  expect((await put({ branch: "bw/notes page" })).status).toBe(400);
  expect((await put({ added: -3 })).status).toBe(400);
  expect((await put({ pr_url: "javascript:alert(1)" })).status).toBe(400);
  expect((await put({})).status).toBe(400);
  const r = await put({ branch: "bw/notes-page", added: 120, removed: 14, pr_url: "https://github.com/acme/notes/pull/42" });
  expect(r.data.work).toEqual({ branch: "bw/notes-page", added: 120, removed: 14, pr_url: "https://github.com/acme/notes/pull/42", pr_number: 42 });
  // People do not report an agent's work.
  expect((await put({ branch: "x" }, u.token)).status).toBe(403);
  const card = (await api(base, `/api/boards/${b}/sessions`, { token: u.token })).data.sessions[0];
  expect(card).toMatchObject({ branch: "bw/notes-page", diff_added: 120, diff_removed: 14, pr_number: 42 });
  expect(card.agents[0]).toMatchObject({ name: "Codex", model: "gpt-5-codex" });
  // null clears a field.
  expect((await put({ pr_url: null })).data.work).toMatchObject({ pr_url: null, pr_number: null, branch: "bw/notes-page" });
});

test("a session agent's rules say how to report its work", async () => {
  const { tok } = await building();
  const res = await fetch(`${base}/api/rules`, { headers: { authorization: `Bearer ${tok}` }, tls: { rejectUnauthorized: false } } as any);
  const text = await res.text();
  expect(text).toContain("## Report your work");
  expect(text).toContain("/work");
});
