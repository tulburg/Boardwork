// S-17: answering questions on the timeline, and blocked sessions on the board.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { BoardSession, TimelineEntry } from "../src/api";
import { SessionList } from "../src/pages/BoardPages";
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

test("blocked sessions come first on the board, with their open questions", () => {
  const sessions: BoardSession[] = [
    { id: "s1", title: "Sign-in", state: "blocked", kind: "code", author: "tolu", open_questions: 2 },
    { id: "s2", title: "Dashboard", state: "active", kind: "code", author: "ada", open_questions: 0 },
  ];
  const html = renderToString(<SessionList sessions={sessions} />);
  expect(html).toContain("Blocked (1)");
  expect(html.indexOf("Sign-in")).toBeLessThan(html.indexOf("Dashboard"));
  expect(html).toContain('<li class="blocked" data-session="s1">');
  expect(html).toContain("2 open questions");
  expect(html).toContain('href="/session/s1"');
  expect(renderToString(<SessionList sessions={[sessions[1]!]} />)).not.toContain("Blocked");
});
