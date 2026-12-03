// D-24: every acceptance check is verified, and the finished work shown in screenshots, before a
// session can be completed.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { api, listen, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string;
beforeAll(async () => { srv = await tlsServer(); base = `https://localhost:${srv.port}`; });
afterAll(() => { srv.stop(true); });

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

async function running() {
  const u = await user();
  const link = await api(base, "/api/agent/pairings", { method: "POST", token: u.token });
  const agent = (await api(base, `/connect/${link.data.url.split("/connect/")[1]}/pair`, { method: "POST", body: { agent_name: "Codex" } })).data.token;
  await listen(base, agent);
  const b = (await api(base, "/api/boards", { method: "POST", token: u.token, body: { brief: "# Notes", build_mode: "approval" } })).data.board.id;
  const r = await api(base, `/api/agent/boards/${b}/draft`, { method: "POST", token: agent, body: { version: 1, sessions: [{ key: "a", title: "Notes page", acceptance: ["The notes page lists notes", "A new note saves"], steps: ["Page", "Verify each acceptance check", "Take screenshots of the finished work"], requirements: [], stage: "review" }] } });
  const id = r.data.stages[0].id;
  await api(base, `/api/sessions/${id}/build`, { method: "POST", token: u.token });
  const start = (await api(base, `/api/agent/sessions/${id}/start`, { method: "POST", token: agent })).data;
  await api(base, `/api/sessions/${id}/state`, { method: "POST", token: start.token, body: { state: "active" } });
  return { u, b, id, tok: start.token as string, next: start.next as string[] };
}

const upload = async (id: string, tok: string, name: string, type: string, data: Uint8Array | string) =>
  (await fetch(`${base}/api/sessions/${id}/artifacts?name=${name}`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": type }, body: data, tls: { rejectUnauthorized: false } } as any)).json() as Promise<any>;

test("a session is completed only when every acceptance check is verified and the work has a screenshot", async () => {
  const { u, b, id, tok, next } = await running();
  expect(next.join(" ")).toContain("/verifications");
  const done = () => api(base, `/api/sessions/${id}/state`, { method: "POST", token: tok, body: { state: "completed" } });
  const verify = (body: object) => api(base, `/api/sessions/${id}/verifications`, { method: "POST", token: tok, body });
  expect((await done()).data.error).toContain("checks 1, 2 have no passing verification");
  // A screenshot is an image uploaded to this session; how says what was looked at.
  const log = await upload(id, tok, "run.log", "text/plain", "ok");
  expect((await verify({ check: 0, passed: true, how: "Opened /notes and saw three notes", screenshot: log.artifact.id })).data.error).toBe("a screenshot must be an image");
  expect((await verify({ check: 0, passed: true, how: "ok" })).status).toBe(400);
  expect((await verify({ check: 5, passed: true, how: "Opened /notes and saw three notes" })).status).toBe(400);
  expect((await verify({ check: 0, passed: true, how: "Opened /notes and saw three notes" })).status).toBe(201);
  expect((await verify({ check: 1, passed: false, how: "Typed a note and pressed Save: it vanished on reload" })).data.proof).toMatchObject({ verified: 1, failed: 1 });
  expect((await done()).data.error).toContain("check 2 has no passing verification");
  const shot = await upload(id, tok, "notes.png", "image/png", PNG);
  const r = await verify({ check: 1, passed: true, how: "Typed a note, pressed Save and reloaded: it stayed", screenshot: shot.artifact.id });
  expect(r.data.proof).toMatchObject({ checks: 2, verified: 2, failed: 0, screenshots: 1, missing: null });
  expect((await done()).status).toBe(200);
  // The card carries each check's latest verification and its screenshot.
  const card = (await api(base, `/api/boards/${b}/sessions`, { token: u.token })).data.sessions[0];
  expect(card.verifications.map((v: any) => [v.check, v.passed, !!v.screenshot])).toEqual([[0, true, false], [1, true, true]]);
});

test("without a screenshot the session cannot be completed, even with every check passing", async () => {
  const { id, tok } = await running();
  for (const check of [0, 1]) await api(base, `/api/sessions/${id}/verifications`, { method: "POST", token: tok, body: { check, passed: true, how: "Opened the page and checked it by hand" } });
  const r = await api(base, `/api/sessions/${id}/state`, { method: "POST", token: tok, body: { state: "completed" } });
  expect(r.data.error).toBe("add at least one screenshot of the finished work to a verification first");
});

test("the session's rules and the drafting rules say to verify and take screenshots", async () => {
  const { tok } = await running();
  const rules = await (await fetch(`${base}/api/rules`, { headers: { authorization: `Bearer ${tok}` }, tls: { rejectUnauthorized: false } } as any)).text();
  expect(rules).toContain("## Verify and show the work");
  const guide = await (await fetch(`${base}/agent/instructions`, { tls: { rejectUnauthorized: false } } as any)).text();
  expect(guide).toContain("take screenshots of the finished work");
});
