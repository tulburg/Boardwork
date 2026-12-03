// S-17: answering questions on the timeline, and blocked sessions on the board.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { BoardSession, BoardSummary, TimelineEntry } from "../src/api";

const board: BoardSummary = { id: "b1", title: "B", role: "owner", mode: "build", build_mode: "approval", visibility: "private", draft_state: "none", blocked: 0, sessions: 2, updated_at: "", members: [] };
import { BoardCanvas } from "../src/pages/Board";
import { canAnswer, Entry, merge } from "../src/pages/Timeline";

const agent = { id: "u1", login: "tolu", name: "Tolu", avatar_url: null, agent: true };
const q = (decision: boolean, o: Partial<TimelineEntry["data"]> = {}): TimelineEntry => ({ id: "7", kind: "question", body: "GitHub only?", created_at: "2026-12-03T12:00:00Z", who: agent, data: { question_id: "q_1", target: "author", decision, answer: null, answered_by: null, ...o } });

test("a viewer without access sees why they cannot answer a decision, but gets an answer box for a blocker", () => {
  const read = { access: "read" as const };
  expect(canAnswer(q(true), read)).toBe(false);
  expect(canAnswer(q(false), read)).toBe(true);
  const decision = renderToString(<Entry e={q(true)} viewer={read} />);
  expect(decision).toContain("Decision question for the author");
  expect(decision).toContain("Only members with access to this session answer its decisions.");
  expect(decision).not.toContain('data-surface="question"');
  const blocker = renderToString(<Entry e={q(false, { target: "watchers" })} viewer={read} />);
  expect(blocker).toContain("Blocked for the watchers");
  expect(blocker).toContain('data-surface="question"');
});

test("members answer decisions; answered questions show the answer instead of a box", () => {
  expect(canAnswer(q(true), { access: "write" })).toBe(true);
  const answered = renderToString(<Entry e={q(true, { answer: "Both", answered_by: "ada" })} viewer={{ access: "write" }} />);
  expect(answered).toContain("Answered by @ada");
  expect(answered).not.toContain('data-surface="question"');
});

test("an answered question replaces its open copy live", () => {
  const open = q(true);
  const list = merge([open], q(true, { answer: "Both", answered_by: "ada" }));
  expect(list).toHaveLength(1);
  expect(list[0]!.data.answer).toBe("Both");
});

test("a blocked session needs you first on the board, with its question", () => {
  const sessions: BoardSession[] = [
    { id: "s1", title: "Sign-in", state: "blocked", kind: "code", author: "tolu", author_id: "u1", open_questions: 2, question: { text: "GitHub only?", target: "author" },
      questions: [
        { id: "q1", text: "GitHub only?", target: "author", decision: true, kind: "choice", options: ["GitHub only", "GitHub and email"], suggested: 0 },
        { id: "q2", text: "Which providers later?", target: "author", decision: true, kind: "multi", options: ["Google", "GitLab", "SAML"], suggested: null },
      ] },
    { id: "s2", title: "Dashboard", state: "active", kind: "code", author: "ada", author_id: "u2", open_questions: 0 },
  ];
  const html = renderToString(<BoardCanvas board={board} sessions={sessions} sections={[]} meId="u1" view="yours" />);
  expect(html.indexOf('data-row="needs"')).toBeLessThan(html.indexOf('data-row="running"'));
  expect(html).toContain("Question for you");
  expect(html).toContain("GitHub only?");
  expect(html).toContain("Blocked on 2 questions");
  expect(html).toContain('href="/session/s1"');
  expect(renderToString(<BoardCanvas board={board} sessions={[sessions[1]!]} sections={[]} meId="u1" view="yours" />)).not.toContain('data-row="needs"');
});

// D-21: questions are answered on the card itself: one choice, several, or open text.
test("a card shows each open question with its options or a text box, answerable in place", () => {
  const base = { id: "s1", title: "Sign-in", state: "pending" as const, stage: "review" as const, kind: "code" as const, author: "tolu", author_id: "u1", open_questions: 3 };
  const s: BoardSession = { ...base, questions: [
    { id: "q1", text: "GitHub only?", target: "author", decision: true, kind: "choice", options: ["GitHub only", "GitHub and email"], suggested: 1 },
    { id: "q2", text: "Which providers later?", target: "supervisor", decision: true, kind: "multi", options: ["Google", "GitLab"], suggested: null },
    { id: "q3", text: "How long should a session last?", target: "author", decision: false, kind: "text", options: [], suggested: null },
  ] };
  const html = renderToString(<BoardCanvas board={board} sessions={[s]} sections={[]} meId="u1" view="yours" />);
  for (const q of ["q1", "q2", "q3"]) expect(html).toContain(`data-question="${q}"`);
  expect(html).toContain("GitHub and email");
  expect(html).toContain("Suggested");
  expect(html).toContain('role="radiogroup"');
  expect(html).toContain('role="group"');
  expect(html).toContain("bw-check");
  expect(html).toContain("Pick any");
  expect(html).toContain('placeholder="Your answer"');
  expect(html).toContain('placeholder="Add a note (optional)"');
  // A watcher sees decision questions but cannot answer them; other questions stay open to them.
  const watcher = renderToString(<BoardCanvas board={{ ...board, role: "watcher" }} sessions={[s]} sections={[]} meId="u9" view="yours" />);
  expect(watcher).toContain("GitHub only?");
  expect(watcher).toContain("Question for the board&#x27;s owner");
  expect(watcher.match(/placeholder=/g)?.length).toBe(1);
});
