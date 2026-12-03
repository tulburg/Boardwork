// S-22: agents draft a board's sessions from its brief and split sessions.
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

async function drafting() {
  const me = await user();
  const b = await board(me.id);
  await sql`insert into board_briefs (board_id, version, markdown, author_id) values (${b}, 1, '# Shop\n\nSell things.', ${me.id})`;
  const t = await api(base, `/api/boards/${b}/drafting-tokens`, { method: "POST", token: me.token, body: {} });
  expect(t.status).toBe(201);
  return { me, b, token: t.data.token as string };
}

const draft = {
  sections: [{ key: "auth", title: "Accounts" }, { key: "shop", title: "Shop" }],
  sessions: [
    { key: "schema", title: "Database schema", section: "shop", spec: "# Database schema\n\nTables for products and orders.\n" },
    { key: "signin", title: "Sign-in with email", section: "auth", description: "People sign in." },
    { key: "oauth", title: "Sign-in with GitHub", section: "auth", parent: "signin" },
    { key: "cart", title: "Shopping cart", section: "shop", depends_on: ["schema", "signin"], questions: [{ text: "Do carts survive signing out?" }] },
  ],
};

describe("drafting a board", () => {
  test("a brief produces a board of sessions with sections, specs and relationships", async () => {
    const { me, b, token } = await drafting();
    const brief = await api(base, "/api/draft", { token });
    expect(brief.status).toBe(200);
    expect(brief.data.brief.markdown).toContain("Sell things.");
    expect((await sql`select draft_state from boards where id = ${b}`)[0].draft_state).toBe("drafting");

    const r = await api(base, "/api/draft", { method: "POST", token, body: draft });
    expect(r.status).toBe(201);
    const ids = r.data.sessions;
    expect(Object.keys(ids).sort()).toEqual(["cart", "oauth", "schema", "signin"]);

    const list = await api(base, `/api/boards/${b}/sessions`, { token: me.token });
    expect(list.data.sections.map((s: any) => s.title)).toEqual(["Accounts", "Shop"]);
    const byId = Object.fromEntries(list.data.sessions.map((s: any) => [s.id, s]));
    expect(byId[ids.oauth].parent_id).toBe(ids.signin);
    expect(byId[ids.cart].depends_on.sort()).toEqual([ids.schema, ids.signin].sort());
    expect(byId[ids.cart].section_id).toBe(r.data.sections.shop);
    expect(byId[ids.signin].section_id).toBe(r.data.sections.auth);

    const spec = await api(base, `/api/sessions/${ids.schema}/spec`, { token: me.token });
    expect(spec.data.spec.markdown).toContain("Tables for products and orders.");
    expect((await sql`select by_agent from session_specs where session_id = ${ids.schema} order by version desc limit 1`)[0].by_agent).toBe(true);
    expect((await sql`select draft_state from boards where id = ${b}`)[0].draft_state).toBe("drafted");
  });

  test("questions the brief leaves open block the sessions they concern", async () => {
    const { b, token } = await drafting();
    const r = await api(base, "/api/draft", { method: "POST", token, body: draft });
    const states = Object.fromEntries((await sql`select id, state from sessions where board_id = ${b}`).map((s: any) => [s.id, s.state]));
    expect(states[r.data.sessions.cart]).toBe("blocked");
    expect(states[r.data.sessions.schema]).toBe("pending");
    const [q] = await sql`select text, previous_state from session_questions where session_id = ${r.data.sessions.cart}`;
    expect(q).toEqual({ text: "Do carts survive signing out?", previous_state: "pending" });
  });

  test("drafted sessions follow the board's build setting", async () => {
    const { me, b, token } = await drafting();
    await sql`update boards set build_mode = 'auto', mode = 'build' where id = ${b}`;
    const r = await api(base, "/api/draft", { method: "POST", token, body: { sessions: [{ key: "a", title: "Assigned work" }, { key: "b", title: "Unassigned work" }] } });
    await api(base, `/api/sessions/${r.data.sessions.a}`, { method: "PATCH", token: me.token, body: { assignee: me.id } });
    const st = async (k: string) => (await sql`select state from sessions where id = ${r.data.sessions[k]}`)[0].state;
    expect(await st("a")).toBe("queued");
    expect(await st("b")).toBe("pending");

    const { b: b2, token: t2 } = await drafting();
    const r2 = await api(base, "/api/draft", { method: "POST", token: t2, body: { sessions: [{ key: "a", title: "Needs approval" }] } });
    expect((await sql`select state from sessions where id = ${r2.data.sessions.a}`)[0].state).toBe("pending");
    expect((await sql`select build_mode from boards where id = ${b2}`)[0].build_mode).toBe("approval");
  });

  test("bad drafts write nothing", async () => {
    const { b, token } = await drafting();
    const bad = [
      { sessions: [{ title: "x" }] },
      { sessions: [{ key: "a", title: "First", parent: "b" }, { key: "b", title: "Second", parent: "a" }] },
      { sessions: [{ key: "a", title: "First", depends_on: ["b"] }, { key: "b", title: "Second", depends_on: ["a"] }] },
      { sessions: [{ title: "Somewhere", section: "nope" }] },
      { sessions: [{ title: "Elsewhere", parent: "ses_not_here" }] },
    ];
    for (const d of bad) expect((await api(base, "/api/draft", { method: "POST", token, body: d })).status).toBe(400);
    expect((await sql`select count(*)::int as n from sessions where board_id = ${b}`)[0].n).toBe(0);
  });

  test("a drafting token reaches only its board's draft", async () => {
    const { me, b, token } = await drafting();
    const other = await board(me.id);
    const s = await session(other, me.id);
    expect((await api(base, `/api/boards/${b}`, { token })).status).toBe(403);
    expect((await api(base, `/api/sessions/${s}`, { token })).status).toBe(403);
    expect((await api(base, `/api/boards/${other}/sessions`, { method: "POST", token, body: { title: "Sneaky" } })).status).toBe(403);
    expect((await api(base, "/api/me", { token })).data.board_id).toBe(b);
    // Losing the board revokes it.
    const ada = await user();
    await member(b, ada.id);
    const t = await api(base, `/api/boards/${b}/drafting-tokens`, { method: "POST", token: ada.token, body: {} });
    await sql`delete from board_members where board_id = ${b} and user_id = ${ada.id}`;
    expect((await api(base, "/api/draft", { token: t.data.token })).status).toBe(401);
  });

  test("watchers and agents cannot get drafting tokens", async () => {
    const me = await user(), eve = await user();
    const b = await board(me.id);
    await member(b, eve.id, "watcher");
    expect((await api(base, `/api/boards/${b}/drafting-tokens`, { method: "POST", token: eve.token, body: {} })).status).toBe(403);
    const s = await session(b, me.id);
    const agent = await issueAgentToken(me.id, s);
    expect((await api(base, `/api/boards/${b}/drafting-tokens`, { method: "POST", token: agent.token, body: {} })).status).toBe(404);
  });
});

describe("splitting a session", () => {
  test("splitting creates children under it, in its section, and records the split on its timeline", async () => {
    const { me, b, token } = await drafting();
    const r = await api(base, "/api/draft", { method: "POST", token, body: { sections: [{ key: "x", title: "Checkout" }], sessions: [{ key: "pay", title: "Payments", section: "x" }] } });
    const pay = r.data.sessions.pay;
    await sql`update sessions set state = 'active' where id = ${pay}`;
    const agent = await issueAgentToken(me.id, pay);
    const sp = await api(base, `/api/sessions/${pay}/split`, { method: "POST", token: agent.token, body: { note: "Too large for one pass.", sessions: [{ title: "Card payments", spec: "# Card payments\n\nStripe.\n" }, { title: "Refunds" }] } });
    expect(sp.status).toBe(201);
    const kids = await sql`select id, title, parent_id, section_id, state from sessions where parent_id = ${pay} order by created_at`;
    expect(kids.map((k: any) => k.title)).toEqual(["Card payments", "Refunds"]);
    for (const k of kids) expect([k.section_id, k.state]).toEqual([r.data.sections.x, "pending"]);
    const tl = await api(base, `/api/sessions/${pay}/timeline`, { token: me.token });
    const entry = tl.data.entries.find((e: any) => e.kind === "split");
    expect(entry.body).toBe("Too large for one pass.");
    expect(entry.who.agent).toBe(true);
    expect(entry.data.children.map((c: any) => c.id)).toEqual(kids.map((k: any) => k.id));
    const spec = await api(base, `/api/sessions/${kids[0].id}/spec`, { token: me.token });
    expect(spec.data.spec.markdown).toContain("Stripe.");
  });

  test("only writers split, and not after completion", async () => {
    const me = await user(), eve = await user();
    const b = await board(me.id);
    await member(b, eve.id, "watcher");
    const s = await session(b, me.id);
    expect((await api(base, `/api/sessions/${s}/split`, { method: "POST", token: eve.token, body: { sessions: [{ title: "Part one" }] } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${s}/split`, { method: "POST", token: me.token, body: { sessions: [] } })).status).toBe(400);
    await sql`update sessions set state = 'completed' where id = ${s}`;
    expect((await api(base, `/api/sessions/${s}/split`, { method: "POST", token: me.token, body: { sessions: [{ title: "Part one" }] } })).status).toBe(409);
  });
});

describe("sections", () => {
  test("people rename, reorder and remove sections, and move sessions between them", async () => {
    const me = await user();
    const b = await board(me.id);
    const a = (await api(base, `/api/boards/${b}/sections`, { method: "POST", token: me.token, body: { title: "Design" } })).data.sections[0];
    await api(base, `/api/boards/${b}/sections`, { method: "POST", token: me.token, body: { title: "Build" } });
    const r = await api(base, `/api/sections/${a.id}`, { method: "PATCH", token: me.token, body: { title: "Visual design", position: 5 } });
    expect(r.data.sections.map((s: any) => s.title)).toEqual(["Build", "Visual design"]);
    const s = await session(b, me.id);
    expect((await api(base, `/api/sessions/${s}`, { method: "PATCH", token: me.token, body: { section: a.id } })).data.session.section_title).toBe("Visual design");
    await api(base, `/api/sections/${a.id}`, { method: "DELETE", token: me.token });
    expect((await sql`select section_id from sessions where id = ${s}`)[0].section_id).toBeNull();
    const other = await board(me.id);
    const foreign = (await api(base, `/api/boards/${other}/sections`, { method: "POST", token: me.token, body: { title: "Elsewhere" } })).data.sections[0];
    expect((await api(base, `/api/sessions/${s}`, { method: "PATCH", token: me.token, body: { section: foreign.id } })).status).toBe(400);
  });
});
