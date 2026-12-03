// S-22: sections, relationships on the board home, the drafting agent and splits.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { BoardSession, BoardSummary, SessionSummary, TimelineEntry } from "../src/api";
import { BoardCanvas } from "../src/pages/Board";
import { DraftingAgent, SectionsPanel } from "../src/pages/BoardPages";
import { DetailsView } from "../src/pages/SessionDetails";
import { Entry } from "../src/pages/Timeline";

const s = (id: string, title: string, f: Partial<BoardSession> = {}): BoardSession => ({ id, title, state: "pending", kind: "code", author: "tolu", author_id: "me", open_questions: 0, ...f });
const sections = [{ id: "a", title: "Accounts", position: 0 }, { id: "b", title: "Shop", position: 1 }];
const sessions = [
  s("s1", "Sign-in", { section_id: "a" }),
  s("s2", "GitHub sign-in", { section_id: "a", parent_id: "s1" }),
  s("s3", "Schema", { section_id: "b" }),
  s("s4", "Cart", { section_id: "b", depends_on: ["s3", "s1"], state: "blocked", open_questions: 1 }),
  s("s5", "Loose end"),
];

const board: BoardSummary = { id: "b1", title: "B", role: "owner", mode: "design", build_mode: "approval", visibility: "private", draft_state: "drafted", blocked: 0, sessions: 5, updated_at: "", members: [] };
const canvas = (o: Partial<Parameters<typeof BoardCanvas>[0]> = {}) => renderToString(<BoardCanvas board={board} sessions={sessions} sections={sections} meId="me" view="yours" {...o} />);

test("drafted sessions sit in the Drafting row with their section tags, children after their parent", () => {
  const html = canvas();
  expect(html).toContain('data-row="drafting"');
  expect(html.indexOf('data-session="s1"')).toBeLessThan(html.indexOf('data-session="s2"'));
  expect(html).toContain("Accounts");
  expect(html).toContain("Shop");
});

test("links show what a session is a sub-session of, waits on and unblocks", () => {
  const html = canvas();
  expect(html).toContain('data-link="Sub-session of"');
  expect(html).toContain('data-link="Waits on"');
  expect(html).toContain('data-link="Unblocks"');
});

test("writers rename and add sections in the Sections modal", () => {
  const h = renderToString(<SectionsPanel sections={sections} onRename={() => {}} onAdd={async () => {}} />);
  expect(h).toContain('aria-label="Rename Accounts"');
  expect(h).toContain(">Add section</button>");
  expect(renderToString(<SectionsPanel sections={sections} />)).not.toContain("Add section");
});

test("a waiting board offers to connect a drafting agent; a drafted one does not", () => {
  expect(renderToString(<DraftingAgent boardId="b1" state="waiting" />)).toContain("Connect a drafting agent");
  expect(renderToString(<DraftingAgent boardId="b1" state="drafting" />)).toContain("An agent is drafting");
  expect(renderToString(<DraftingAgent boardId="b1" state="drafted" />)).toBe("");
});

test("a split shows on the timeline with links to the children", () => {
  const e: TimelineEntry = { id: "1", kind: "split", body: "Too large.", data: { children: [{ id: "c1", title: "Card payments" }, { id: "c2", title: "Refunds" }] }, created_at: "2026-12-03T10:00:00Z", who: { id: "u", login: "tolu", name: null, avatar_url: null, agent: true } };
  const html = renderToString(<Entry e={e} />);
  expect(html).toContain("Split into 2 sessions");
  expect(html).toContain('href="/session/c1"');
  expect(html).toContain("Refunds");
});

test("details let writers move a session to another section", () => {
  const session = { id: "s1", title: "Sign-in", description: "", state: "pending", kind: "code", started_at: null, created_at: "", board_id: "b", board_title: "B", author: "tolu", author_name: null, author_avatar: null, access: "write", section_id: "b" } as SessionSummary;
  const noop = () => {};
  const html = renderToString(<DetailsView session={session} members={[]} others={[]} history={[]} onAssign={noop} onParent={noop} onDepend={noop} sections={sections} onSection={noop} />);
  expect(html).toContain('aria-label="Section"');
  expect(html).toContain('value="b" selected=""');
  expect(renderToString(<DetailsView session={{ ...session, access: "read", section_title: "Shop" }} members={[]} others={[]} history={[]} onAssign={noop} onParent={noop} onDepend={noop} sections={sections} />)).toContain("Shop");
});
