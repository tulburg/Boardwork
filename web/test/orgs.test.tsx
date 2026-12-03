// S-23: the org page, and suspending and blocking on boards and sessions.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { OrgDetail } from "../src/api";
import { OrgListView, OrgMembersView, RolesTable } from "../src/pages/Orgs";
import { BlockedView, MembersView } from "../src/pages/Sharing";
import { WatchBlocksView } from "../src/pages/SessionSharing";

const person = (id: string, role: any, status: any = "active") => ({ id, login: id, name: null, avatar_url: null, role, status, added_at: "" });
const roles = { superadmin: ["boards.create", "agents.use", "members.manage", "roles.manage", "rules.edit"], admin: ["boards.create", "agents.use", "members.manage"], member: ["boards.create", "agents.use"], guest: [] } as any;
const names = { "boards.create": "Start boards", "agents.use": "Run agents", "members.manage": "Manage members", "roles.manage": "Give roles", "rules.edit": "Edit the rulebook" } as any;
const detail = (role: "superadmin" | "admin"): OrgDetail => ({
  org: { id: "org_1", name: "Acme", created_at: "" }, groups: [], role, permissions: roles[role], roles, permission_names: names,
  members: [person("boss", "superadmin"), person("ada", "admin"), person("dev", "member"), person("gone", "member", "suspended")],
});
const noop = () => {};

test("the org list links each org and offers to start one", () => {
  const h = renderToString(<OrgListView orgs={[{ id: "org_1", name: "Acme", role: "admin", status: "active", members: 4, boards: 2 }]} onCreate={async () => {}} />);
  expect(h).toContain('href="/orgs/org_1"');
  expect(h).toContain("4 people, 2 boards");
  expect(h).toContain("Start an org");
});

test("a superadmin manages everyone but themself; an admin only members and guests", () => {
  const sa = renderToString(<OrgMembersView detail={detail("superadmin")} me="boss" onRole={noop} onStatus={noop} onRemove={noop} />);
  expect(sa).toContain('aria-label="Role of ada"');
  expect(sa).not.toContain('aria-label="Role of boss"');
  expect(sa).toContain(">Suspended</span>");
  expect(sa).toContain(">Restore</button>");
  const ad = renderToString(<OrgMembersView detail={detail("admin")} me="ada" onRole={noop} onStatus={noop} onRemove={noop} />);
  expect(ad).not.toContain('aria-label="Role of boss"');
  expect(ad).toContain('aria-label="Role of dev"');
  expect(ad).not.toContain('<option value="superadmin">');
});

test("the roles table lists each role's permissions", () => {
  const h = renderToString(<RolesTable roles={roles} names={names} />);
  expect(h).toContain("Edit the rulebook");
  expect(h.match(/data-on="true"/g)!.length).toBe(10);
});

test("board owners suspend, block and unblock members", () => {
  const h = renderToString(<MembersView members={[{ id: "u", login: "dev", name: null, avatar_url: null, role: "member", status: "suspended" }]} isOwner onRemove={noop} onStatus={noop} onBlock={noop} />);
  expect(h).toContain(">Restore</button>");
  expect(h).toContain(">Block</button>");
  expect(renderToString(<BlockedView blocked={[{ id: "u", login: "dev", name: null, avatar_url: null }]} onUnblock={noop} />)).toContain(">Unblock</button>");
  expect(renderToString(<BlockedView blocked={[]} onUnblock={noop} />)).toBe("");
});

test("the session's manager blocks watchers", () => {
  const h = renderToString(<WatchBlocksView watchers={[{ id: "a", login: "ann", name: null, avatar_url: null }, { id: "me", login: "me", name: null, avatar_url: null }]} blocked={[{ id: "b", login: "bob", name: null, avatar_url: null }]} me="me" onBlock={noop} onUnblock={noop} />);
  expect(h).toContain('data-watcher="ann"');
  expect(h).not.toContain('data-watcher="me"');
  expect(h).toContain('data-blocked="bob"');
});
