// S-16: the session timeline's entries.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { TimelineEntry } from "../src/api";
import { Entry, merge, TimelineView } from "../src/pages/Timeline";

const tolu = { id: "u1", login: "tolu", name: "Tolu", avatar_url: null, agent: false };
const agent = { ...tolu, agent: true };
let n = 0;
const e = (kind: TimelineEntry["kind"], body: string, o: Partial<TimelineEntry> = {}): TimelineEntry => ({ id: String(++n), kind, body, data: {}, created_at: "2026-12-03T12:00:00Z", who: kind === "message" ? tolu : agent, ...o });

test("a user message and the agent's reply render as one event, distinct from routine steps", () => {
  const reply = e("reply", "Adding GitLab now.", { reply_to: "m1" });
  const html = renderToString(<Entry e={e("message", "Use GitLab too", { id: "m1", reply })} />);
  expect(html).toStartWith('<article class="bw-msg" data-kind="message"');
  expect(html).toContain("<b>Tolu</b>");
  expect(html).toContain("Use GitLab too");
  expect(html).toContain('<div class="reply">');
  expect(html).toContain("Tolu&#x27;s agent");
  expect(html).toContain("Adding GitLab now.");
  const step = renderToString(<Entry e={e("step", "Read the auth routes", { data: { done: true } })} />);
  expect(step).toStartWith('<div class="bw-ev step" data-kind="step"');
  expect(step).not.toContain("bw-msg");
});

test("a message waits for the agent until it replies", () => {
  expect(renderToString(<Entry e={e("message", "Hello")} />)).toContain('<div class="reply waiting">');
});

test("each entry type has its own treatment", () => {
  const cases: [TimelineEntry, string, string][] = [
    [e("report", "## Plan"), "bw-ev report", "Report"],
    [e("step", "Wrote it", { data: { done: false } }), "bw-ev step", 'class="tick"'],
    [e("todo", "", { data: { items: [{ text: "Callback", done: true }, { text: "Tests", done: false }] } }), "bw-ev todo", "Todo 1 of 2"],
    [e("decision", "Hash tokens"), "bw-ev decision", "<b>Decision</b>"],
    [e("question", "GitHub only?", { data: { answer: "Both", answered_by: "tolu", decision: true } }), "bw-ev question", "Answered by @tolu"],
    [e("comment", "Needs a callback URL"), "bw-ev comment", "Tolu&#x27;s agent"],
    [e("design", "Pick a layout", { data: { url: "https://example.com/d/1", title: "Sign-in" } }), "bw-ev design", "View design"],
  ];
  const classes = new Set<string>();
  for (const [entry, cls, text] of cases) {
    const html = renderToString(<Entry e={entry} />);
    expect(html).toContain(`class="${cls}`);
    expect(html).toContain(text);
    classes.add(cls);
  }
  expect(classes.size).toBe(7);
  expect(renderToString(<Entry e={cases[6]![0]} />)).toContain('href="https://example.com/d/1"');
  expect(renderToString(<Entry e={e("question", "Open?", { data: { answer: null } })} />)).toContain("bw-ev question open");
});

test("live entries append, and a reply joins its message", () => {
  const m = e("message", "Hi", { id: "m9" });
  const list = merge([m], e("step", "x", { id: "s9" }));
  expect(list.map((x) => x.id)).toEqual(["m9", "s9"]);
  const joined = merge(list, e("reply", "Hello", { id: "r9", reply_to: "m9" }));
  expect(joined).toHaveLength(2);
  expect(joined[0]!.reply?.body).toBe("Hello");
  expect(merge(joined, e("reply", "More", { id: "r10", reply_to: "m9" }))).toHaveLength(3);
  expect(merge(joined, joined[1]!)).toBe(joined);
});

test("an empty timeline says what will show", () => {
  expect(renderToString(<TimelineView entries={[]} />)).toContain("Nothing has happened yet");
});
