// S-20: the agent invite panel, the approval card and the rules editor.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { AgentInvitesView, AgentRequestView, RulesView, expiresText } from "../src/pages/AgentInvites";

const now = Date.parse("2026-12-03T12:00:00Z");
const invite = { id: "inv_1", session_id: "ses_1", board_id: "brd_1", label: "", created_at: "", expires_at: "2026-12-10T12:00:00Z", created_by: "tolu", pending: 1, joined: 2 };
const request = { id: "arq_1", agent_name: "Claude Code", status: "pending" as const, board: { id: "brd_1", title: "Shop" }, session: { id: "ses_1", title: "Checkout" }, board_invite: false, created_at: "", decided_at: null, link_live: true };

test("expiry reads plainly", () => {
  expect(expiresText(null, now)).toBe("Never expires");
  expect(expiresText("2026-12-03T12:30:00Z", now)).toBe("Expires in 30 min");
  expect(expiresText("2026-12-10T12:00:00Z", now)).toBe("Expires in 7 days");
  expect(expiresText("2026-12-03T11:00:00Z", now)).toBe("Expired");
});

test("the panel lists live links, shows a new one once, and revokes", () => {
  const h = renderToString(<AgentInvitesView scope="session" invites={[invite]} fresh={{ inv_1: "http://x/invite/bwi_abc" }} expiry="7d" onExpiry={() => {}} onCreate={() => {}} onRevoke={() => {}} now={now} />);
  expect(h).toContain("Agent invite links");
  expect(h).toContain("1 waiting");
  expect(h).toContain("2 joined, made by @tolu");
  expect(h).toContain("http://x/invite/bwi_abc");
  expect(h).toContain(">Revoke</button>");
  expect(renderToString(<AgentInvitesView scope="board" invites={[]} fresh={{}} expiry="7d" onExpiry={() => {}} onCreate={() => {}} onRevoke={() => {}} />)).toContain("pick the session it works in");
});

test("the approval card says what approving means", () => {
  const h = renderToString(<AgentRequestView request={request} sessions={[]} pick="" onPick={() => {}} onApprove={() => {}} onDeny={() => {}} />);
  expect(h).toContain("Claude Code asks to join Checkout");
  expect(h).toContain("with your permissions and no more");
  expect(h).toContain(">Approve</button>");
  const board = renderToString(<AgentRequestView request={{ ...request, session: null, board_invite: true }} sessions={[{ id: "s1", title: "Cart" }]} pick="s1" onPick={() => {}} onApprove={() => {}} onDeny={() => {}} />);
  expect(board).toContain("Session it works in");
  expect(board).toContain(">Cart</option>");
  expect(renderToString(<AgentRequestView request={{ ...request, link_live: false }} sessions={[]} pick="" onPick={() => {}} onApprove={() => {}} onDeny={() => {}} />)).not.toContain(">Approve</button>");
  expect(renderToString(<AgentRequestView request={{ ...request, status: "delivered" }} sessions={[]} pick="" onPick={() => {}} onApprove={() => {}} onDeny={() => {}} />)).toContain("The agent has joined.");
});

test("owners edit the rules; others read them", () => {
  const rules = { markdown: "# Rules\n\nBe kind.", custom: true };
  const edit = renderToString(<RulesView rules={rules} draft={rules.markdown} canEdit onDraft={() => {}} onSave={() => {}} onReset={() => {}} />);
  expect(edit).toContain("<textarea");
  expect(edit).toContain("Use the default rules");
  expect(renderToString(<RulesView rules={rules} draft="" canEdit={false} onDraft={() => {}} onSave={() => {}} onReset={() => {}} />)).toContain("<pre");
});
