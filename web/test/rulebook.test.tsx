// S-24: the rulebook page, editable for superadmins and read-only for everyone else.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Rulebook, RulebookState } from "../src/api";
import { RulebookView } from "../src/pages/Rulebook";
import { RulesView } from "../src/pages/AgentInvites";

const ops = { report: "Post reports", ask: "Ask questions", chat: "Send chat messages", create_sessions: "Create sessions", split: "Split sessions", edit_spec: "Edit specs", change_state: "Change state", upload: "Upload", design: "Change designs", draft: "Draft boards" };
const rb: Rulebook = {
  engagement: "# Rules of engagement\n\nBe careful.",
  areas: [{ id: "area_1", name: "Financial infrastructure", description: "Payments", groups: ["grp_fin"] }],
  agents: Object.fromEntries(Object.keys(ops).map((k) => [k, k !== "chat"])) as Rulebook["agents"],
  defaults: { build_mode: "approval", board_mode: "design" }, sessions: { create: "members" },
  git: { branch_prefix: "acme/", commits: "Small commits.", pull_requests: "One PR per session." },
};
const state = (can_edit: boolean): RulebookState => ({ rulebook: rb, version: 2, updated_by: "boss", updated_at: "", can_edit, agent_ops: ops as any, session_creators: { members: "Owner and members", owners: "Only the owner", admins: "Only admins" }, default: rb });
const groups = [{ id: "grp_fin", name: "Finance", members: [] }];

test("superadmins edit every part of the rulebook", () => {
  const h = renderToString(<RulebookView state={state(true)} draft={rb} groups={groups} onDraft={() => {}} />);
  expect(h).toContain('aria-label="Rules of engagement"');
  expect(h).toContain('value="Financial infrastructure"');
  expect(h).toContain("Add an area");
  expect(h).toContain('aria-label="Who creates sessions"');
  expect(h).toContain('aria-label="Pull request rules"');
  expect(h).toMatch(/data-op="chat"><button type="button" aria-pressed="false"/);
});

test("everyone else reads it", () => {
  const h = renderToString(<RulebookView state={state(false)} draft={rb} groups={groups} onDraft={() => {}} />);
  expect(h).not.toContain("<textarea");
  expect(h).not.toContain("Add an area");
  expect(h).toContain("Only Finance");
  expect(h).toContain("<code>acme/</code>");
  expect(h).toContain('disabled=""');
});

test("a board in an org shows the org's rules and links the rulebook", () => {
  const h = renderToString(<RulesView rules={{ markdown: "# Rules", custom: false, source: "org", org_id: "org_1" }} draft="" canEdit onDraft={() => {}} onSave={() => {}} onReset={() => {}} />);
  expect(h).toContain('href="/orgs/org_1/rulebook"');
  expect(h).not.toContain("<textarea");
});
