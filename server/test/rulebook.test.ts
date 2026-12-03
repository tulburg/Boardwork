// S-24: the org rulebook.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { issueAgentToken } from "../src/tokens";
import { api, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
});
afterAll(() => { srv.stop(true); });

const login = async (id: string) => (await sql`select login from users where id = ${id}`)[0].login as string;

// An org with a superadmin, an admin and two members, one of them in the Finance group.
async function setup() {
  const sa = await user(), admin = await user(), fin = await user(), dev = await user();
  const org = (await api(base, "/api/orgs", { method: "POST", token: sa.token, body: { name: "Acme" } })).data.org.id as string;
  await api(base, `/api/orgs/${org}/members`, { method: "POST", token: sa.token, body: { login: await login(admin.id), role: "admin" } });
  for (const u of [fin, dev]) await api(base, `/api/orgs/${org}/members`, { method: "POST", token: sa.token, body: { login: await login(u.id) } });
  const group = (await api(base, `/api/orgs/${org}/groups`, { method: "POST", token: sa.token, body: { name: "Finance", logins: [await login(fin.id)] } })).data.group.id as string;
  return { sa, admin, fin, dev, org, group };
}

async function save(org: string, token: string, change: (rb: any) => void) {
  const cur = (await api(base, `/api/orgs/${org}/rulebook`, { token })).data.rulebook;
  change(cur);
  return api(base, `/api/orgs/${org}/rulebook`, { method: "PUT", token, body: { rulebook: cur } });
}

describe("the rulebook", () => {
  test("every org starts with the default rulebook, rules of engagement included", async () => {
    const { org, dev } = await setup();
    const r = await api(base, `/api/orgs/${org}/rulebook`, { token: dev.token });
    expect(r.status).toBe(200);
    expect(r.data.version).toBe(0);
    expect(r.data.can_edit).toBe(false);
    expect(r.data.rulebook.engagement).toContain("# Rules of engagement");
    expect(r.data.rulebook.git.pull_requests).toContain("Never merge your own pull request");
    expect(Object.values(r.data.rulebook.agents).every(Boolean)).toBe(true);
  });

  test("a non-superadmin cannot edit the rulebook", async () => {
    const { org, sa, admin, dev } = await setup();
    for (const who of [admin, dev]) {
      const r = await save(org, who.token, (rb) => { rb.engagement = "Anything goes."; });
      expect(r.status).toBe(403);
      expect(r.data.error).toBe("only a superadmin edits the rulebook");
    }
    const outsider = await user();
    expect((await save(org, sa.token, () => {})).status).toBe(200);
    expect((await api(base, `/api/orgs/${org}/rulebook`, { method: "PUT", token: outsider.token, body: { rulebook: {} } })).status).toBe(404);
    const now = (await api(base, `/api/orgs/${org}/rulebook`, { token: dev.token })).data;
    expect(now.version).toBe(1);
    expect(now.rulebook.engagement).not.toBe("Anything goes.");
  });

  test("bad rulebooks are refused", async () => {
    const { org, sa } = await setup();
    expect((await save(org, sa.token, (rb) => { rb.engagement = " "; })).status).toBe(400);
    expect((await save(org, sa.token, (rb) => { rb.areas = [{ name: "Ledger", groups: ["grp_nope"] }]; })).data.error).toContain("not in this org");
    expect((await save(org, sa.token, (rb) => { rb.sessions.create = "anyone"; })).status).toBe(400);
  });

  test("an area restricted to a group stops a non-member from creating a board for it, and stops their agent too", async () => {
    const { org, sa, fin, dev, group } = await setup();
    const saved = await save(org, sa.token, (rb) => { rb.areas = [{ name: "Financial infrastructure", description: "Payments and ledgers", groups: [group] }]; });
    expect(saved.status).toBe(200);
    const area = saved.data.rulebook.areas[0].id as string;

    // People: only Finance starts a board for the area.
    const no = await api(base, "/api/boards", { method: "POST", token: dev.token, body: { brief: "# Ledger", org_id: org, area } });
    expect(no.status).toBe(403);
    expect(no.data.error).toContain('restricts the area "Financial infrastructure"');
    const yes = await api(base, "/api/boards", { method: "POST", token: fin.token, body: { brief: "# Ledger", org_id: org, area } });
    expect(yes.status).toBe(201);

    // Agents: dev's agent on an open board cannot create a session for the area either.
    const open = (await api(base, "/api/boards", { method: "POST", token: dev.token, body: { brief: "# Shop", org_id: org } })).data.board.id;
    const s = (await api(base, `/api/boards/${open}/sessions`, { method: "POST", token: dev.token, body: { title: "Cart page" } })).data.session.id;
    const agent = (await issueAgentToken(dev.id, s, "dev's agent")).token;
    const blocked = await api(base, `/api/boards/${open}/sessions`, { method: "POST", token: agent, body: { title: "Settle payouts", area } });
    expect(blocked.status).toBe(403);
    expect(blocked.data.error).toContain("restricts the area");
    expect((await api(base, `/api/boards/${open}/sessions`, { method: "POST", token: agent, body: { title: "Wishlist page" } })).status).toBe(201);

    // On the area's board, a non-member gets no agent token, invite or start.
    const ledger = yes.data.board.id;
    await api(base, `/api/boards/${ledger}/members`, { method: "POST", token: fin.token, body: { login: await login(dev.id) } });
    const ls = (await api(base, `/api/boards/${ledger}/sessions`, { method: "POST", token: fin.token, body: { title: "Double-entry ledger" } })).data.session.id;
    expect((await api(base, `/api/boards/${ledger}/sessions`, { method: "POST", token: dev.token, body: { title: "Refunds ledger" } })).status).toBe(403);
    expect((await api(base, "/api/agent-tokens", { method: "POST", token: dev.token, body: { session_id: ls } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${ls}/agent-invites`, { method: "POST", token: dev.token, body: {} })).status).toBe(403);
    expect((await api(base, "/api/agent-tokens", { method: "POST", token: fin.token, body: { session_id: ls } })).status).toBe(201);
  });

  test("the rulebook switches agent operations off, and agents load its rules", async () => {
    const { org, sa, dev } = await setup();
    await save(org, sa.token, (rb) => { rb.agents.chat = false; rb.git.branch_prefix = "acme/"; });
    const b = (await api(base, "/api/boards", { method: "POST", token: dev.token, body: { brief: "# Shop", org_id: org } })).data.board.id;
    const s = (await api(base, `/api/boards/${b}/sessions`, { method: "POST", token: dev.token, body: { title: "Cart page" } })).data.session.id;
    const agent = (await issueAgentToken(dev.id, s, "x")).token;
    const chat = await api(base, `/api/sessions/${s}/chat`, { method: "POST", token: agent, body: { body: "hi" } });
    expect(chat.status).toBe(403);
    expect(chat.data.error).toContain("(chat)");
    expect((await api(base, `/api/sessions/${s}/timeline`, { method: "POST", token: agent, body: { kind: "report", body: "Started." } })).status).toBe(201);
    // People are not agents: the switch is for agents only.
    expect((await api(base, `/api/sessions/${s}/chat`, { method: "POST", token: dev.token, body: { body: "hi" } })).status).toBe(201);

    const rules = await api(base, "/api/rules", { token: agent });
    expect(rules.data).toContain("# Rules of engagement");
    expect(rules.data).toContain("- Send chat messages: not allowed");
    expect(rules.data).toContain("Branch names start with `acme/`");
    // The board's rules come from the org; its owner cannot replace them.
    const br = await api(base, `/api/boards/${b}/rules`, { token: dev.token });
    expect(br.data.rules.source).toBe("org");
    expect((await api(base, `/api/boards/${b}/rules`, { method: "PUT", token: dev.token, body: { markdown: "# Mine" } })).status).toBe(409);
  });

  test("new boards start in the rulebook's modes, and it says who creates sessions", async () => {
    const { org, sa, admin, dev } = await setup();
    await save(org, sa.token, (rb) => { rb.defaults = { build_mode: "auto", board_mode: "build" }; rb.sessions.create = "admins"; });
    const b = (await api(base, "/api/boards", { method: "POST", token: dev.token, body: { brief: "# Shop", org_id: org } })).data.board;
    expect(b.build_mode).toBe("auto");
    expect((await sql`select mode from boards where id = ${b.id}`)[0].mode).toBe("build");
    const r = await api(base, `/api/boards/${b.id}/sessions`, { method: "POST", token: dev.token, body: { title: "Cart page" } });
    expect(r.status).toBe(403);
    expect(r.data.error).toContain("only admins create sessions");
    await api(base, `/api/boards/${b.id}/members`, { method: "POST", token: dev.token, body: { login: await login(admin.id) } });
    expect((await api(base, `/api/boards/${b.id}/sessions`, { method: "POST", token: admin.token, body: { title: "Cart page" } })).status).toBe(201);
    // A personal board follows no rulebook.
    const mine = (await api(base, "/api/boards", { method: "POST", token: dev.token, body: { brief: "# Side project" } })).data.board.id;
    expect((await api(base, `/api/boards/${mine}/sessions`, { method: "POST", token: dev.token, body: { title: "Anything" } })).status).toBe(201);
  });
});
