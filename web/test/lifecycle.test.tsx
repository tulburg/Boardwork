// S-12: state controls, approval, the details tab and a new session.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Me, Member, SessionSummary, StateChange } from "../src/api";
import { NewSession } from "../src/pages/BoardPages";
import { DetailsView, moveLabel, StateControls } from "../src/pages/SessionDetails";

const me = { id: "u1", login: "tolu" } as Me;
const base: SessionSummary = { id: "s1", title: "Sign-in", description: "Users need to **sign in**.", state: "pending", kind: "code", started_at: null, created_at: "", board_id: "b1", board_title: "Boardwork", author: "tolu", author_name: "Tolu", author_avatar: null, access: "write", moves: ["queued"], build_mode: "approval", assignee_id: null, approved_by: null };
const noop = () => {};

test("each state offers only the moves the lifecycle allows", () => {
  const html = renderToString(<StateControls session={{ ...base, state: "active", moves: ["blocked", "completed"] }} me={me} onMove={noop} onApprove={noop} />);
  expect(html).toContain('data-move="blocked"');
  expect(html).toContain(">Complete</button>");
  expect(html).not.toContain('data-move="queued"');
  expect(moveLabel("blocked", "active")).toBe("Resume");
  expect(moveLabel("completed", "active")).toBe("Reactivate");
  expect(moveLabel("completed", "queued")).toBe("Reactivate to queue");
  expect(moveLabel("queued", "pending")).toBe("Unqueue");
});

test("readers get no state controls", () => {
  const html = renderToString(<StateControls session={{ ...base, access: "read", moves: [] }} me={me} onMove={noop} onApprove={noop} />);
  expect(html).not.toContain("<button");
});

test("approval boards offer Approve on a pending session, and show who approved", () => {
  expect(renderToString(<StateControls session={base} me={me} onMove={noop} onApprove={noop} />)).toContain("Approve for my agent");
  expect(renderToString(<StateControls session={{ ...base, approved_by: "u1" }} me={me} onMove={noop} onApprove={noop} />)).toContain("Approved for your agent");
  expect(renderToString(<StateControls session={{ ...base, assignee_id: "u9" }} me={me} onMove={noop} onApprove={noop} />)).not.toContain("Approve");
  expect(renderToString(<StateControls session={{ ...base, build_mode: "auto" }} me={me} onMove={noop} onApprove={noop} />)).not.toContain("Approve");
});

const members: Member[] = [{ id: "u1", login: "tolu", name: null, avatar_url: null, role: "owner" }, { id: "u2", login: "ada", name: null, avatar_url: null, role: "member" }, { id: "u3", login: "eve", name: null, avatar_url: null, role: "watcher" }];
const history: StateChange[] = [
  { from_state: "pending", to_state: "queued", actor: "agent:auto:u2", at: "2026-12-03T10:00:00Z", login: "ada" },
  { from_state: "queued", to_state: "active", actor: "u1", at: "2026-12-03T11:00:00Z", login: "tolu" },
];

test("details show the description, assignee, parent, children, dependencies and history", () => {
  const s = { ...base, assignee_id: "u2", assignee: "ada", parent: { id: "p1", title: "Auth", state: "active" as const }, children: [{ id: "c1", title: "OAuth", state: "queued" as const }], depends_on: [{ id: "d1", title: "Schema", state: "completed" as const }], needed_by: [{ id: "n1", title: "Billing", state: "pending" as const }] };
  const html = renderToString(<DetailsView session={s} members={members} others={[]} history={history} onAssign={noop} onParent={noop} onDepend={noop} />);
  expect(html).toContain("<b>sign in</b>");
  expect(html).toContain('value="u2" selected=""');
  expect(html).not.toContain("@eve");
  expect(html).toContain('href="/session/c1"');
  expect(html).toContain("Schema");
  expect(html).toContain("Needed by Billing.");
  expect(html).toContain("@ada&#x27;s agent, automatically");
  expect(html).toContain("@tolu");
});

test("readers see the details without editors", () => {
  const html = renderToString(<DetailsView session={{ ...base, access: "read" }} members={members} others={[]} history={[]} onAssign={noop} onParent={noop} onDepend={noop} />);
  expect(html).not.toContain("<select");
  expect(html).toContain("No state changes yet.");
});

test("the board home offers a new session", () => {
  expect(renderToString(<NewSession onCreate={async () => {}} />)).toContain(">New session</button>");
});
