// S-23: orgs, roles and groups; suspending and blocking people.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { issueAgentToken } from "../src/tokens";
import { api, connect, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, ws: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  ws = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const login = async (id: string) => (await sql`select login from users where id = ${id}`)[0].login as string;

// An org with a superadmin and a member, and a board in it that both are on.
async function setup() {
  const admin = await user(), dev = await user();
  const org = (await api(base, "/api/orgs", { method: "POST", token: admin.token, body: { name: "Acme" } })).data.org;
  expect((await api(base, `/api/orgs/${org.id}/members`, { method: "POST", token: admin.token, body: { login: await login(dev.id), role: "member" } })).status).toBe(201);
  const b = (await api(base, "/api/boards", { method: "POST", token: admin.token, body: { brief: "# Payments", org_id: org.id } })).data.board;
  expect(b.org_id).toBe(org.id);
  expect((await api(base, `/api/boards/${b.id}/members`, { method: "POST", token: admin.token, body: { login: await login(dev.id) } })).status).toBe(200);
  const s = await session(b.id, dev.id, "Ledger");
  return { admin, dev, org, b: b.id as string, s };
}

describe("orgs and roles", () => {
  test("the creator is a superadmin; roles are named sets of permissions", async () => {
    const { admin, dev, org } = await setup();
    const one = await api(base, `/api/orgs/${org.id}`, { token: admin.token });
    expect(one.data.role).toBe("superadmin");
    expect(one.data.permissions).toContain("rules.edit");
    expect(one.data.members.map((m: any) => [m.role, m.status])).toEqual([["superadmin", "active"], ["member", "active"]]);
    expect(one.data.roles.guest).toEqual([]);
    expect((await api(base, "/api/orgs", { token: dev.token })).data.orgs.map((o: any) => o.name)).toEqual(["Acme"]);
    // A stranger cannot see it.
    const stranger = await user();
    expect((await api(base, `/api/orgs/${org.id}`, { token: stranger.token })).status).toBe(404);
  });

  test("members do not manage people; admins cannot make admins; the last superadmin stays", async () => {
    const { admin, dev, org } = await setup();
    const third = await user();
    expect((await api(base, `/api/orgs/${org.id}/members`, { method: "POST", token: dev.token, body: { login: await login(third.id) } })).status).toBe(403);
    await api(base, `/api/orgs/${org.id}/members/${dev.id}`, { method: "PATCH", token: admin.token, body: { role: "admin" } });
    expect((await api(base, `/api/orgs/${org.id}/members`, { method: "POST", token: dev.token, body: { login: await login(third.id), role: "admin" } })).status).toBe(403);
    expect((await api(base, `/api/orgs/${org.id}/members`, { method: "POST", token: dev.token, body: { login: await login(third.id), role: "guest" } })).status).toBe(201);
    expect((await api(base, `/api/orgs/${org.id}/members/${admin.id}`, { method: "PATCH", token: dev.token, body: { status: "suspended" } })).status).toBe(403);
    const last = await api(base, `/api/orgs/${org.id}/members/${admin.id}`, { method: "PATCH", token: admin.token, body: { role: "member" } });
    expect(last.status).toBe(409);
    expect(last.data.error).toContain("at least one active superadmin");
  });

  test("boards in an org need the permission to start them, and take only its active members", async () => {
    const { admin, org, b } = await setup();
    const guest = await user(), outsider = await user();
    await api(base, `/api/orgs/${org.id}/members`, { method: "POST", token: admin.token, body: { login: await login(guest.id), role: "guest" } });
    expect((await api(base, "/api/boards", { method: "POST", token: guest.token, body: { brief: "x", org_id: org.id } })).status).toBe(403);
    expect((await api(base, "/api/boards", { method: "POST", token: outsider.token, body: { brief: "x", org_id: org.id } })).status).toBe(404);
    const inv = await api(base, `/api/boards/${b}/members`, { method: "POST", token: admin.token, body: { login: await login(outsider.id) } });
    expect(inv.status).toBe(400);
    expect(inv.data.error).toContain("not an active member of the board's org");
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: admin.token, body: { login: await login(guest.id) } })).data.error).toContain("can only watch");
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: admin.token, body: { login: await login(guest.id), role: "watcher" } })).status).toBe(200);
  });

  test("an org group is invited to a board and given its role together", async () => {
    const { admin, org, b } = await setup();
    const p1 = await user(), p2 = await user();
    for (const p of [p1, p2]) await api(base, `/api/orgs/${org.id}/members`, { method: "POST", token: admin.token, body: { login: await login(p.id) } });
    const g = await api(base, `/api/orgs/${org.id}/groups`, { method: "POST", token: admin.token, body: { name: "Finance", logins: [await login(p1.id), await login(p2.id)] } });
    expect(g.status).toBe(201);
    expect((await api(base, "/api/groups", { token: p1.token })).data.groups.map((x: any) => x.name)).toContain("Finance");
    const r = await api(base, `/api/boards/${b}/members`, { method: "POST", token: admin.token, body: { group: g.data.group.id, role: "watcher" } });
    expect(r.data.added).toBe(2);
    const roles = await sql`select role from board_members where board_id = ${b} and user_id in ${sql([p1.id, p2.id])}`;
    expect(roles.map((x: any) => x.role)).toEqual(["watcher", "watcher"]);
  });

  test("a guest cannot run agents; losing the permission revokes the agent's token", async () => {
    const { admin, dev, org, s } = await setup();
    const t = await api(base, "/api/agent-tokens", { method: "POST", token: dev.token, body: { session_id: s } });
    expect(t.status).toBe(201);
    await api(base, `/api/orgs/${org.id}/members/${dev.id}`, { method: "PATCH", token: admin.token, body: { role: "guest" } });
    expect((await api(base, "/api/me", { token: t.data.token })).status).toBe(401);
    // Guests cannot start agents, though they can still read the board as members of it.
    expect((await api(base, "/api/agent-tokens", { method: "POST", token: dev.token, body: { session_id: s } })).status).toBe(403);
    expect((await api(base, `/api/sessions/${s}/agent-invites`, { method: "POST", token: dev.token, body: {} })).status).toBe(403);
  });
});

describe("suspending and blocking", () => {
  test("suspending a user ends their live connections and their agents' tokens", async () => {
    const { admin, dev, org, b, s } = await setup();
    const agent = (await issueAgentToken(dev.id, s, "Dev's agent")).token;
    const mine = await connect(ws, dev.token), theirs = await connect(ws, agent);
    const closed = (c: { ws: WebSocket }) => new Promise<number>((r) => c.ws.addEventListener("close", (e) => r((e as CloseEvent).code)));
    const [c1, c2] = [closed(mine), closed(theirs)];
    mine.send({ op: "join", room: `board:${b}` });
    await mine.next((m) => m.op === "joined");

    const r = await api(base, `/api/orgs/${org.id}/members/${dev.id}`, { method: "PATCH", token: admin.token, body: { status: "suspended" } });
    expect(r.status).toBe(200);
    expect(r.data.cut.revoked).toBe(1);
    expect(await c1).toBe(4003);
    expect(await c2).toBe(4003);
    expect((await api(base, "/api/me", { token: agent })).status).toBe(401);

    // While suspended they have no access to the org's boards, and cannot get back in live.
    expect((await api(base, `/api/boards/${b}`, { token: dev.token })).status).toBe(404);
    expect((await api(base, "/api/boards", { token: dev.token })).data.boards).toEqual([]);
    const again = await connect(ws, dev.token);
    again.send({ op: "join", room: `board:${b}` });
    expect((await again.next((m) => m.op === "error")).error).toBe("no access");
    again.close();

    // Restored, their membership is as it was. The old agent token stays revoked.
    await api(base, `/api/orgs/${org.id}/members/${dev.id}`, { method: "PATCH", token: admin.token, body: { status: "active" } });
    expect((await api(base, `/api/boards/${b}`, { token: dev.token })).status).toBe(200);
    expect((await api(base, "/api/me", { token: agent })).status).toBe(401);
  });

  test("a board's owner suspends a member from that board only", async () => {
    const { admin, dev, b, s } = await setup();
    const agent = (await issueAgentToken(dev.id, s, "x")).token;
    const r = await api(base, `/api/boards/${b}/members/${dev.id}`, { method: "PATCH", token: admin.token, body: { status: "suspended" } });
    expect(r.data.cut.revoked).toBe(1);
    expect((await api(base, `/api/boards/${b}`, { token: dev.token })).status).toBe(404);
    expect((await api(base, "/api/me", { token: agent })).status).toBe(401);
    expect((await api(base, `/api/boards/${b}`, { token: admin.token })).data.board.members.find((m: any) => m.id === dev.id).status).toBe("suspended");
    await api(base, `/api/boards/${b}/members/${dev.id}`, { method: "PATCH", token: admin.token, body: { status: "active" } });
    expect((await api(base, `/api/boards/${b}`, { token: dev.token })).status).toBe(200);
    expect((await api(base, `/api/boards/${b}/members/${admin.id}`, { method: "PATCH", token: dev.token, body: { status: "suspended" } })).status).toBe(403);
  });

  test("a blocked user is removed and cannot come back through an invite or a link", async () => {
    const { admin, dev, b } = await setup();
    const link = (await api(base, `/api/boards/${b}/links`, { method: "POST", token: admin.token, body: { access: "full" } })).data.link;
    expect((await api(base, `/api/boards/${b}/blocks/${dev.id}`, { method: "PUT", token: admin.token })).status).toBe(200);
    expect((await api(base, `/api/boards/${b}`, { token: dev.token })).status).toBe(404);
    expect((await api(base, `/api/links/${link.token}/join`, { method: "POST", token: dev.token })).status).toBe(404);
    expect((await api(base, `/api/boards/${b}/members`, { method: "POST", token: admin.token, body: { login: await login(dev.id) } })).data.error).toContain("blocked from this board");
    expect((await api(base, `/api/boards/${b}/blocks`, { token: admin.token })).data.blocked.map((u: any) => u.id)).toEqual([dev.id]);
    await api(base, `/api/boards/${b}/blocks/${dev.id}`, { method: "DELETE", token: admin.token });
    expect((await api(base, `/api/links/${link.token}/join`, { method: "POST", token: dev.token })).status).toBe(200);
  });

  test("a user blocked from a session cannot watch it", async () => {
    const { admin, dev, s } = await setup();
    expect((await api(base, `/api/sessions/${s}/watch`, { method: "PUT", token: admin.token })).status).toBe(200);
    // The session's author blocks the board's owner from watching it.
    const r = await api(base, `/api/sessions/${s}/blocks/${admin.id}`, { method: "PUT", token: dev.token });
    expect(r.status).toBe(200);
    expect(r.data.watchers.map((w: any) => w.id)).not.toContain(admin.id);
    const w = await api(base, `/api/sessions/${s}/watch`, { method: "PUT", token: admin.token });
    expect(w.status).toBe(403);
    expect(w.data.error).toBe("you are blocked from watching this session");
    expect((await api(base, `/api/sessions/${s}`, { token: admin.token })).data.session.can_watch).toBe(false);
    // Only the author or the board's owner blocks; unblocking lets them watch again.
    const m = await user();
    expect((await api(base, `/api/sessions/${s}/blocks/${dev.id}`, { method: "PUT", token: m.token })).status).toBe(404);
    expect((await api(base, `/api/sessions/${s}/blocks/${admin.id}`, { method: "DELETE", token: dev.token })).status).toBe(200);
    expect((await api(base, `/api/sessions/${s}/watch`, { method: "PUT", token: admin.token })).status).toBe(200);
  });

  test("removing someone from the org takes them off its boards and hands over their boards", async () => {
    const { admin, dev, org, b } = await setup();
    const theirs = (await api(base, "/api/boards", { method: "POST", token: dev.token, body: { brief: "# Mine", org_id: org.id } })).data.board.id;
    expect((await api(base, `/api/orgs/${org.id}/members/${dev.id}`, { method: "DELETE", token: admin.token })).status).toBe(200);
    expect((await sql`select count(*)::int as n from board_members where user_id = ${dev.id}`)[0].n).toBe(0);
    expect((await sql`select owner_id from boards where id = ${theirs}`)[0].owner_id).toBe(admin.id);
    expect((await api(base, `/api/boards/${theirs}`, { token: admin.token })).data.board.role).toBe("owner");
    expect((await api(base, `/api/boards/${b}`, { token: dev.token })).status).toBe(404);
  });
});
