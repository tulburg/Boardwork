// S-26: the design canvas, review sessions, versions and design questions.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { issueAgentToken } from "../src/tokens";
import { api, board, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
});
afterAll(() => { srv.stop(true); });

async function setup() {
  const me = await user();
  const b = await board(me.id);
  const s = await session(b, me.id, "Checkout design", "active");
  const agent = (await issueAgentToken(me.id, s)).token;
  const frame = (name: string, kind: string, html = `<h1>${name}</h1>`) => api(base, `/api/sessions/${s}/design/frames`, { method: "PUT", token: agent, body: { name, kind, html } });
  return { me, b, s, agent, frame };
}
const stateOf = async (s: string) => (await sql`select state from sessions where id = ${s}`)[0].state;

describe("the design canvas", () => {
  test("two variants and three pages appear on one canvas", async () => {
    const { me, s, frame } = await setup();
    for (const [n, k] of [["Variant A", "variant"], ["Variant B", "variant"], ["Cart", "page"], ["Payment", "page"], ["Receipt", "page"]]) expect((await frame(n!, k!)).status).toBe(201);
    await frame("Variant A", "variant", "<h1>A, revised</h1>");
    const d = await api(base, `/api/sessions/${s}/design`, { token: me.token });
    expect(d.data.frames.map((f: any) => [f.kind, f.name])).toEqual([["variant", "Variant A"], ["variant", "Variant B"], ["page", "Cart"], ["page", "Payment"], ["page", "Receipt"]]);
    expect(d.data.frames[0].html).toBe("<h1>A, revised</h1>");
  });

  test("watchers cannot change frames; bad frames are refused", async () => {
    const { b, s, agent } = await setup();
    const eve = await user();
    await member(b, eve.id, "watcher");
    expect((await api(base, `/api/sessions/${s}/design/frames`, { method: "PUT", token: eve.token, body: { name: "X", kind: "page", html: "<p>x</p>" } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${s}/design/frames`, { method: "PUT", token: agent, body: { name: "X", kind: "poster", html: "<p>x</p>" } })).status).toBe(400);
    expect((await api(base, `/api/sessions/${s}/design/frames`, { method: "PUT", token: agent, body: { name: "X", kind: "page", html: " " } })).status).toBe(400);
  });
});

describe("review sessions", () => {
  test("people pin notes, the agent replies and commits, and the review's notes are cleared and recorded as done", async () => {
    const { me, s, agent, frame } = await setup();
    const f = (await frame("Cart", "page")).data.frame;
    const n = await api(base, `/api/sessions/${s}/design/notes`, { method: "POST", token: me.token, body: { frame: f, x: 0.25, y: 0.5, body: "Make the total bolder." } });
    expect(n.status).toBe(201);
    await api(base, `/api/sessions/${s}/design/notes`, { method: "POST", token: me.token, body: { frame: f, x: 0.8, y: 0.1, body: "Drop the coupon field." } });
    expect(n.data.review.number).toBe(1);
    expect(n.data.review.notes[0]).toMatchObject({ x: 0.25, y: 0.5, body: "Make the total bolder.", by_agent: false });
    const r = await api(base, `/api/design-notes/${n.data.note}/replies`, { method: "POST", token: agent, body: { body: "Done in the next push." } });
    expect(r.data.review.notes[0].replies[0]).toMatchObject({ body: "Done in the next push.", by_agent: true });
    expect((await api(base, `/api/sessions/${s}/design/review/commit`, { method: "POST", token: me.token, body: {} })).status).toBe(403);

    const c = await api(base, `/api/sessions/${s}/design/review/commit`, { method: "POST", token: agent, body: { summary: "Bolder total, no coupon field." } });
    expect(c.status).toBe(200);
    expect(c.data.review).toBeNull();
    expect(c.data.reviews[0]).toMatchObject({ number: 1, notes_count: 2, summary: "Bolder total, no coupon field." });
    expect((await sql`select count(*)::int as n from design_notes n join design_reviews r on r.id = n.review_id where r.session_id = ${s}`)[0].n).toBe(0);
    const tl = await api(base, `/api/sessions/${s}/timeline`, { token: me.token });
    expect(tl.data.entries.at(-1).body).toContain("Design review 1 done: 2 notes addressed.");
    // The next note opens review 2.
    const next = await api(base, `/api/sessions/${s}/design/notes`, { method: "POST", token: me.token, body: { body: "One more thing." } });
    expect(next.data.review.number).toBe(2);
  });

  test("notes follow the session's privacy, and agents do not pin them", async () => {
    const { b, s, agent } = await setup();
    const ada = await user();
    await member(b, ada.id);
    await sql`update sessions set privacy = 'restricted' where id = ${s}`;
    expect((await api(base, `/api/sessions/${s}/design/notes`, { method: "POST", token: ada.token, body: { body: "Hi" } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${s}/design/notes`, { method: "POST", token: agent, body: { body: "Hi" } })).status).toBe(403);
  });
});

describe("versions", () => {
  test("approved versions are kept and can be compared; drafts are replaced", async () => {
    const { me, s, frame } = await setup();
    await frame("Cart", "page", "<p>one</p>");
    const v1 = (await api(base, `/api/sessions/${s}/design/versions`, { method: "POST", token: me.token, body: { label: "First" } })).data.version;
    await api(base, `/api/design-versions/${v1.id}/approve`, { method: "POST", token: me.token });
    await frame("Cart", "page", "<p>two</p>");
    await frame("Receipt", "page");
    await api(base, `/api/sessions/${s}/design/versions`, { method: "POST", token: me.token, body: {} });
    const v3 = (await api(base, `/api/sessions/${s}/design/versions`, { method: "POST", token: me.token, body: {} })).data;
    expect(v3.versions.map((v: any) => [v.version, v.state])).toEqual([[3, "draft"], [1, "approved"]]);
    const cmp = await api(base, `/api/design-versions/${v1.id}/compare/${v3.version.id}`, { token: me.token });
    expect(cmp.data.frames).toEqual([
      { name: "Cart", kind: "page", a: "<p>one</p>", b: "<p>two</p>", changed: true },
      { name: "Receipt", kind: "page", a: null, b: "<h1>Receipt</h1>", changed: true },
    ]);
  });
});

describe("design questions", () => {
  test("an unanswered design question keeps the session blocked; approving answers it", async () => {
    const { me, s, agent, frame } = await setup();
    await frame("Cart", "page");
    const r = await api(base, `/api/sessions/${s}/design/approval`, { method: "POST", token: agent, body: { text: "Is this cart ready?" } });
    expect(r.status).toBe(201);
    expect(await stateOf(s)).toBe("blocked");
    const tl = await api(base, `/api/sessions/${s}/timeline`, { token: me.token });
    const q = tl.data.entries.find((e: any) => e.kind === "question");
    expect(q.data.design).toEqual({ url: `/session/${s}/design`, version: r.data.version.id });
    const resume = await api(base, `/api/sessions/${s}/state`, { method: "POST", token: me.token, body: { state: "active" } });
    expect(resume.status).toBe(409);
    expect(await stateOf(s)).toBe("blocked");

    const ok = await api(base, `/api/design-versions/${r.data.version.id}/approve`, { method: "POST", token: me.token });
    expect(ok.data.state).toBe("active");
    expect(ok.data.versions[0]).toMatchObject({ state: "approved", approved_by: expect.any(String) });
    expect(await stateOf(s)).toBe("active");
  });

  test("a design question from the questions API links the design; answering with feedback leaves the version a draft", async () => {
    const { me, s, agent, frame } = await setup();
    await frame("Cart", "page");
    const q = await api(base, `/api/sessions/${s}/questions`, { method: "POST", token: agent, body: { text: "Rounded or square buttons?", design: true } });
    expect(q.status).toBe(201);
    const r = await api(base, `/api/sessions/${s}/design/approval`, { method: "POST", token: agent, body: {} });
    for (const x of (await api(base, `/api/sessions/${s}/questions`, { token: me.token })).data.questions) {
      await api(base, `/api/questions/${x.id}/answer`, { method: "POST", token: me.token, body: { answer: "Rounded, and change the header." } });
    }
    expect(await stateOf(s)).toBe("active");
    expect((await sql`select state from design_versions where id = ${r.data.version.id}`)[0].state).toBe("draft");
  });
});
