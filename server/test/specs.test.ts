// S-13: a session's spec.md, its versions and the diff between them.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { diffLines } from "../src/diff";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const SPEC = "# Sign-in\n\n## Requirements\n1. GitHub sign-in.\n2. Tokens are hashed.\n";
const edit = (s: string, token: string, b: object) => api(base, `/api/sessions/${s}/spec`, { method: "PUT", token, body: b });
const build = async (s: string, token: string) => {
  await sql`update boards set mode = 'build' where id = (select board_id from sessions where id = ${s})`;
  for (const state of ["queued", "active"]) expect((await api(base, `/api/sessions/${s}/state`, { method: "POST", token, body: { state } })).status).toBe(200);
};

describe("session spec.md", () => {
  test("every session has a spec.md, starting from its title", async () => {
    const me = await user();
    const s = await session(await board(me.id), me.id, "Sign-in", "pending");
    const r = await api(base, `/api/sessions/${s}/spec`, { token: me.token });
    expect(r.status).toBe(200);
    expect(r.data.spec).toMatchObject({ version: 1, markdown: "# Sign-in\n", reason: "draft" });
    expect(r.data.versions).toHaveLength(1);
    expect((await api(base, `/api/sessions/${s}`, { token: me.token })).data.session).toMatchObject({ id: s, title: "Sign-in", state: "pending", started_at: null, access: "write" });
  });

  test("before build starts, editing replaces the draft and stays version 1", async () => {
    const me = await user();
    const s = await session(await board(me.id), me.id, "Sign-in", "pending");
    const r = await edit(s, me.token, { markdown: SPEC });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ version: 1, created: false });
    expect(r.data.versions).toHaveLength(1);
    expect(r.data.spec.markdown).toBe(SPEC);
  });

  test("editing the spec of an active session creates version 2, with who and why", async () => {
    const me = await user(), m = await user();
    const b = await board(me.id);
    await member(b, m.id);
    const s = await session(b, me.id, "Sign-in", "pending");
    await edit(s, me.token, { markdown: SPEC });
    await build(s, me.token);
    const c = await connect(wsUrl, me.token);
    c.send({ op: "join", room: `session:${s}` });
    await c.next((x) => x.op === "joined");
    expect((await edit(s, m.token, { markdown: SPEC + "3. Sessions expire.\n" })).status).toBe(400);
    const r = await edit(s, m.token, { markdown: SPEC.replace("2. Tokens are hashed.", "2. Tokens are hashed with SHA-256.") + "3. Sessions expire.\n", reason: "update", note: "From the security review" });
    expect(r.status).toBe(201);
    expect(r.data.version).toBe(2);
    expect(r.data.spec).toMatchObject({ version: 2, reason: "update", note: "From the security review", by_agent: false });
    expect(r.data.versions.map((v: any) => v.version)).toEqual([2, 1]);
    const login = (await sql`select login from users where id = ${m.id}`)[0].login;
    expect(r.data.versions[0].author).toBe(login);
    expect((await c.next((x) => x.op === "event" && x.type === "session.spec")).data).toEqual({ session: s, version: 2, reason: "update" });
    c.close();
    expect((await api(base, `/api/sessions/${s}/spec/1`, { token: me.token })).data.spec.markdown).toBe(SPEC);
    expect((await edit(s, me.token, { markdown: r.data.spec.markdown, reason: "update" })).status).toBe(400);
  });

  test("comparing versions 1 and 2 shows the changed lines", async () => {
    const me = await user();
    const s = await session(await board(me.id), me.id, "Sign-in", "pending");
    await edit(s, me.token, { markdown: SPEC });
    await build(s, me.token);
    await edit(s, me.token, { markdown: SPEC.replace("1. GitHub sign-in.", "1. GitHub and GitLab sign-in."), reason: "redirect" });
    const d = await api(base, `/api/sessions/${s}/spec/diff?from=1&to=2`, { token: me.token });
    expect(d.status).toBe(200);
    expect(d.data).toMatchObject({ from: 1, to: 2, added: 1, removed: 1 });
    expect(d.data.lines.filter((l: any) => l.op !== " ")).toEqual([
      { op: "-", text: "1. GitHub sign-in.", a: 4 },
      { op: "+", text: "1. GitHub and GitLab sign-in.", b: 4 },
    ]);
    expect((await api(base, `/api/sessions/${s}/spec/diff?from=1&to=9`, { token: me.token })).status).toBe(404);
    expect((await api(base, `/api/sessions/${s}/spec/diff?from=x`, { token: me.token })).status).toBe(400);
  });

  test("watchers read the spec but cannot edit; strangers see nothing; the session's agent edits", async () => {
    const me = await user(), w = await user(), x = await user();
    const b = await board(me.id);
    await member(b, w.id, "watcher");
    const s = await session(b, me.id, "Sign-in", "active");
    expect((await api(base, `/api/sessions/${s}/spec`, { token: w.token })).status).toBe(200);
    expect((await edit(s, w.token, { markdown: "# Mine\n", reason: "update" })).status).toBe(403);
    expect((await api(base, `/api/sessions/${s}/spec`, { token: x.token })).status).toBe(404);
    expect((await edit(s, x.token, { markdown: "# Mine\n", reason: "update" })).status).toBe(404);
    const { token } = await issueAgentToken(me.id, s, "test");
    const r = await edit(s, token, { markdown: "# Sign-in\n\nBy the agent.\n", reason: "update" });
    expect(r.data.spec.by_agent).toBe(true);
    expect((await edit(s, me.token, { markdown: "  " })).status).toBe(400);
  });
});

describe("line diff", () => {
  test("keeps, removes and adds lines with numbers on both sides", () => {
    expect(diffLines("a\nb\nc\n", "a\nc\nd\n")).toEqual([
      { op: " ", text: "a", a: 1, b: 1 },
      { op: "-", text: "b", a: 2 },
      { op: " ", text: "c", a: 3, b: 2 },
      { op: "+", text: "d", b: 3 },
    ]);
    expect(diffLines("same\n", "same\n").every((l) => l.op === " ")).toBe(true);
  });
});
