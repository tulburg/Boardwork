// S-15, S-31: the board is Board 5. A floating header whose board name opens Brief and Settings as
// modals, and rows of full session cards by stage and state.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { BoardSession, BoardSummary } from "../src/api";
import { BoardCanvas, BoardHeader, BoardMenu, boardRows, Modal, SessionCard, shortIds } from "../src/pages/Board";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const board = (o: Partial<BoardSummary> = {}): BoardSummary => ({ id: "b1", title: "Boardwork MVP", role: "owner", mode: "build", build_mode: "approval", visibility: "private", draft_state: "drafted", blocked: 0, sessions: 5, updated_at: "", members: [], ...o });
const s = (id: string, f: Partial<BoardSession> = {}): BoardSession => ({
  id, title: `Session ${id}`, description: `Why ${id} matters.`, state: "pending", kind: "code", author: "tolu", author_name: "Tolu", author_id: "me", open_questions: 0,
  owner_id: "me", owner: "tolu", owner_name: "Tolu",
  created_at: `2026-12-03T10:0${id.slice(-1)}:00Z`, section_id: "sec1", ...f,
});
const sections = [{ id: "sec1", title: "Foundation", position: 0 }, { id: "sec2", title: "Sessions", position: 1 }];
const sessions = [
  s("s1", { state: "completed", last_activity: "2026-12-03T10:00:00Z" }),
  s("s2", { state: "active", started_at: "2026-12-03T10:36:00Z", agents: [{ id: "t1", name: "Claude Opus 5.5", author: "tolu", author_name: "Tolu", online: true }],
    steps: [{ text: "Envelope", done: true }, { text: "Rooms", done: true }, { text: "Token check", done: true }, { text: "Fan-out", done: true }, { text: "Ordering", done: true }, { text: "Presence", done: false }, { text: "Replay", done: false }],
    watchers: [{ id: "u2", login: "ada", name: "Ada", avatar_url: null }] }),
  s("s3", { state: "queued", depends_on: ["s2"], parent_id: "s2" }),
  s("s4", { state: "pending", stage: "review", section_id: "sec2", owner_id: null, owner: null, owner_name: null, acceptance: ["Cart total shows"], steps: [{ text: "Table", done: false }], requirements: [{ kind: "tool", name: "Postgres", available: true }] }),
  s("s5", { state: "blocked", owner_id: "u2", owner: "ada", owner_name: "Ada", author_id: "u2", open_questions: 1, question: { text: "How long should a token live?", target: "supervisor" },
    questions: [{ id: "q5", text: "How long should a token live?", target: "supervisor", decision: true, kind: "text", options: [], suggested: null }] }),
  s("s6", { state: "pending", stage: "drafting", owner_id: null, owner: null, owner_name: null }),
];
const ctx = { board: board(), meId: "me", ids: shortIds(sessions), byId: new Map(sessions.map((x) => [x.id, x])), sections, showSection: true, now: NOW };

test("the board name opens a menu with Brief and Settings, and there is no tab bar", () => {
  const closed = renderToString(<BoardHeader board={board()} sessions={sessions} sections={sections} view="yours" onView={() => {}} onPick={() => {}} />);
  expect(closed).toContain("Boardwork MVP");
  expect(closed).not.toContain('role="tablist"');
  expect(closed).toContain('aria-haspopup="menu"');
  const open = renderToString(<BoardMenu board={board()} open onOpen={() => {}} onPick={() => {}} />);
  expect(open).toMatch(/role="menuitem"[^>]*>Brief/);
  expect(open).toMatch(/role="menuitem"[^>]*>Settings/);
  expect(renderToString(<Modal title="Brief" onClose={() => {}}>x</Modal>)).toContain('role="dialog" aria-modal="true" aria-label="Brief"');
});

test("the header carries the Yours / Others toggle, counts by stage, search, members and Invite", () => {
  const h = renderToString(<BoardHeader board={board()} sessions={sessions} sections={sections} view="yours" onView={() => {}} onPick={() => {}} me={{ id: "me", login: "tolu", name: "Tolu", avatar_url: null, agent: null }} />);
  expect(h).toContain("Yours 3");
  expect(h).toContain("Others 1");
  expect(h).toContain("Review 1");
  expect(h).toContain('placeholder="Search sessions"');
  expect(h).toContain(">Invite</button>");
});

test("a running card shows id, state, section, time, watchers, title, description, author, agent and the last 4 steps with the current one", () => {
  const h = renderToString(<SessionCard s={sessions[1]!} ctx={ctx} />);
  expect(h).toContain(">S-2<");
  expect(h).toContain("Running");
  expect(h).toContain('class="bw-card board-card active"');
  expect(h).toContain("Foundation");
  expect(h).toContain("1h 24m");
  expect(h).toContain('aria-label="1 members"');
  expect(h).toContain("Session s2");
  expect(h).toContain("Why s2 matters.");
  expect(h).toContain("Tolu");
  expect(h).toContain("Claude Opus 5.5");
  expect(h).toContain("5 of 7");
  expect(h).not.toContain(">Envelope<");
  expect(h).toContain(">Rooms<");
  expect(h).toMatch(/data-current="true"><i aria-hidden="true"><\/i><span>Presence/);
  expect(h).toContain("1 more after this");
  expect(h).toContain('data-link="Sub-session"');
  expect(h).toContain('data-link="Unblocks"');
});

test("a drafted session is a full card: unowned, its stage, acceptance, steps, requirements, Edit and Build", () => {
  const h = renderToString(<SessionCard s={sessions[3]!} ctx={{ ...ctx, onBuild: () => {} }} />);
  expect(h).toContain("Session s4");
  expect(h).toContain("Why s4 matters.");
  expect(h).toContain("Unowned");
  expect(h).toContain('data-stage="review">In review');
  expect(h).toContain("1 acceptance check");
  expect(h).toContain("1 step");
  expect(h).toContain("Postgres");
  expect(h).toContain("Ready to build");
  expect(h).toContain(">Edit</a>");
  expect(h).toMatch(/<button[^>]*>Build<\/button>/);
  const drafting = renderToString(<SessionCard s={sessions[5]!} ctx={{ ...ctx, onBuild: () => {} }} />);
  expect(drafting).toContain("Not ready to build: the drafting agent has not finished it");
  expect(drafting).toMatch(/<button[^>]*disabled=""[^>]*>Build<\/button>/);
});

test("rows are Needs you, Drafting, Review, Ready, Running, Queued and Done", () => {
  const rows = boardRows(board(), sessions, sections, "me");
  expect(rows.map((r) => r.key)).toEqual(["needs", "drafting", "review", "ready", "running", "queued", "done"]);
  expect(rows[0]!.mine.map((x) => x.id)).toEqual(["s5"]);
  const asAda = boardRows(board({ role: "member" }), sessions, sections, "u2");
  expect(asAda.find((r) => r.key === "needs")).toBeUndefined();
  expect(asAda.find((r) => r.key === "running")!.mine.map((x) => x.id)).toEqual(["s5"]);
});

test("Others shows only other people's sessions; Needs you stays", () => {
  const h = renderToString(<BoardCanvas board={board()} sessions={sessions} sections={sections} meId="me" view="others" now={NOW} />);
  expect(h).toContain('data-session="s5"');
  expect(h).not.toContain('data-session="s2"');
});

test("cards carry Spill's state borders, and a row holds its cards side by side", () => {
  const h = renderToString(<BoardCanvas board={board()} sessions={sessions} sections={sections} meId="me" view="yours" now={NOW} onReactivate={() => {}} />);
  for (const st of ["active", "queued", "pending", "completed", "blocked"]) expect(h).toContain(`class="bw-card board-card ${st}"`);
  expect(h).toContain('<div class="cards">');
  expect(h).toContain(">Reactivate<");
});

// S-15: the card shows the agent's model, the branch with its diff size, and the pull request.
test("a running card shows the agent's model, the branch with its diff size, and the PR", () => {
  const run: BoardSession = { id: "w1", title: "Notes page", state: "active", kind: "code", author: "ada", author_id: "u2", open_questions: 0,
    agents: [{ id: "t1", name: "Codex", model: "gpt-5-codex", author: "ada", author_name: "Ada", online: true }],
    branch: "bw/notes-page", diff_added: 120, diff_removed: 14, pr_url: "https://github.com/acme/notes/pull/42", pr_number: 42 };
  const html = renderToString(<SessionCard s={run} ctx={{ board: board(), meId: "u1", ids: new Map([["w1", "S-1"]]), byId: new Map([["w1", run]]), sections: [], showSection: false }} />);
  expect(html).toContain("gpt-5-codex");
  expect(html).toContain("bw/notes-page");
  expect(html).toContain("+120");
  expect(html).toContain("-14");
  expect(html).toContain('href="https://github.com/acme/notes/pull/42"');
  expect(html).toContain("PR #42");
});

// After Build the card says whether the owner's agent has it.
test("a queued card says it was sent to the owner's agent and whether that agent is listening", async () => {
  const { queuedNote } = await import("../src/pages/Board");
  const q: BoardSession = { id: "q1", title: "Cart", state: "queued", kind: "code", author: "ada", open_questions: 0, owner_id: "u1", owner_agent: { name: "Codex", listening: true } };
  expect(queuedNote(q, [])).toBe("Sent to Codex, waiting for it to start");
  expect(queuedNote({ ...q, owner_agent: { name: "Codex", listening: false } }, [])).toContain("not connected");
  expect(queuedNote({ ...q, agents: [{ id: "t", name: "Codex", author: "ada", author_name: null, online: true }] }, [])).toBe("Codex has it and is starting");
  expect(queuedNote(q, ["S-2"])).toBe("Starts after S-2");
});

test("the message to send a paired agent points it at the instructions page", async () => {
  const { guideMessage } = await import("../src/pages/ConnectAgent");
  expect(guideMessage("http://localhost:3000")).toBe("Read http://localhost:3000/agent/instructions and follow it now, as my Boardwork agent.");
});

// D-24: the card shows how many checks are verified and the screenshots of the work.
test("a card shows verified checks and screenshots", async () => {
  const { ProofLine } = await import("../src/pages/Board");
  const s: BoardSession = { id: "v1", title: "Notes", state: "active", kind: "code", author: "ada", open_questions: 0, acceptance: ["Lists notes", "Saves notes"],
    verifications: [{ id: "1", check: 0, check_text: "Lists notes", passed: true, how: "Opened it", screenshot: { id: "up1", name: "notes.png", url: "/api/uploads/up1" }, by_agent: true, author: "ada", at: "" }] };
  const html = renderToString(<ProofLine s={s} />);
  expect(html).toContain("1 of 2 checks verified");
  expect(html).toContain("1 screenshot");
  expect(html).toContain('src="/api/uploads/up1"');
});
