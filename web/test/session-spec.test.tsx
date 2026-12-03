// S-13: the session page's spec.md, versions, editor and diff.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { SessionSummary, Spec, SpecVersion } from "../src/api";
import { DiffView, SessionHead, SpecEditor, SpecVersions } from "../src/pages/Session";

const session: SessionSummary = { id: "s1", title: "Sign-in", description: "", state: "active", kind: "code", started_at: "2026-12-03T10:00:00Z", created_at: "2026-12-03T09:00:00Z", board_id: "b1", board_title: "Boardwork", author: "tolu", author_name: "Tolu", author_avatar: null, access: "write" };
const versions: SpecVersion[] = [
  { version: 2, reason: "redirect", note: "Add GitLab", by_agent: false, created_at: "2026-12-03T11:00:00Z", author: "ada" },
  { version: 1, reason: "draft", note: "", by_agent: true, created_at: "2026-12-03T09:00:00Z", author: "tolu" },
];
const spec: Spec = { ...versions[0]!, markdown: "# Sign-in\n" };

test("the header shows the session's title, state, board and author", () => {
  const html = renderToString(<SessionHead session={session} />);
  expect(html).toContain("Sign-in");
  expect(html).toContain('class="bw-pill active"');
  expect(html).toContain('href="/board/b1"');
  expect(html).toContain("Tolu");
});

test("each version says who changed it and why", () => {
  const html = renderToString(<SpecVersions versions={versions} viewing={2} onView={() => {}} compare={null} onCompare={() => {}} />);
  expect(html).toContain("Redirect by @ada");
  expect(html).toContain("Add GitLab");
  expect(html).toContain("Draft by @tolu&#x27;s agent");
  expect(html).toContain(">Show changes<");
  expect(renderToString(<SpecVersions versions={[versions[1]!]} viewing={1} onView={() => {}} compare={null} onCompare={() => {}} />)).not.toContain("Compare");
});

test("the diff marks added and removed lines with their line numbers", () => {
  const html = renderToString(<DiffView diff={{ from: 1, to: 2, added: 1, removed: 1, lines: [
    { op: " ", text: "# Sign-in", a: 1, b: 1 },
    { op: "-", text: "1. GitHub sign-in.", a: 2 },
    { op: "+", text: "1. GitHub and GitLab sign-in.", b: 2 },
  ] }} />);
  expect(html).toContain("v1 to v2: 1 added, 1 removed");
  expect(html).toContain('<tr class="del"><td class="n">2</td><td class="n"></td><td class="op">-</td><td class="t">1. GitHub sign-in.</td></tr>');
  expect(html).toContain('<tr class="add"><td class="n"></td><td class="n">2</td><td class="op">+</td><td class="t">1. GitHub and GitLab sign-in.</td></tr>');
});

test("after build starts, the editor asks why the spec changes; before, it edits the draft", () => {
  const started = renderToString(<SpecEditor spec={spec} started onSave={async () => {}} onCancel={() => {}} />);
  expect(started).toContain(">Redirect</button>");
  expect(started).toContain("Saves v3.");
  const draft = renderToString(<SpecEditor spec={{ ...spec, version: 1 }} started={false} onSave={async () => {}} onCancel={() => {}} />);
  expect(draft).toContain("edits replace the draft");
  expect(draft).not.toContain(">Redirect</button>");
});
