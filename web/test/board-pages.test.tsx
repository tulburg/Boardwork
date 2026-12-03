import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { BriefView, SettingsView } from "../src/pages/BoardPages";
import { BuildModeChoice } from "../src/pages/BuildMode";
import { NewBoard } from "../src/pages/NewBoard";

const me = { id: "u1", login: "tolu", name: "Tolu", avatar_url: null };

test("a new board is written in the brief composer with a build setting, private by default", () => {
  const html = renderToString(<NewBoard me={me} />);
  expect(html).toContain('class="bw-composer" data-surface="brief"');
  expect(html).toContain('aria-checked="true" data-mode="approval"');
  expect(html).toContain('aria-checked="false" data-mode="auto"');
  expect(html).toContain("only you can see it");
});

test("the build setting choice marks the chosen mode", () => {
  const html = renderToString(<BuildModeChoice value="auto" />);
  expect(html).toContain('aria-checked="true" data-mode="auto"');
  expect(html).toContain("claim them a few at a time");
});

test("settings show the stored build setting and privacy", () => {
  const auto = renderToString(<SettingsView settings={{ build_mode: "auto", visibility: "private", draft_state: "waiting" }} canChange />);
  expect(auto).toContain('data-build-mode="auto"');
  expect(auto).toContain("Auto build: Complete sessions are ready, and agents claim them a few at a time.");
  expect(auto).toContain('data-visibility="private"');
  expect(auto).toContain("waiting for an agent");
  const member = renderToString(<SettingsView settings={{ build_mode: "approval", visibility: "private", draft_state: "none" }} canChange={false} />);
  expect(member).toContain("Approve before build");
  expect(member).toContain("Only the board&#x27;s owner changes this.");
  expect(member).toContain("disabled");
});

test("the brief lists its versions, newest first", () => {
  const brief = { version: 1, markdown: "First", attachments: [], author_id: "u1", created_at: new Date(0).toISOString() };
  const versions = [{ version: 2, author: "tolu", created_at: new Date(1).toISOString() }, { version: 1, author: "tolu", created_at: new Date(0).toISOString() }];
  const html = renderToString(<BriefView brief={brief} versions={versions} viewing={1} onView={() => {}} />);
  expect([...html.matchAll(/>v(?:<!-- -->)?(\d)</g)].map((m) => m[1])).toEqual(["2", "1"]);
  expect(html).toContain("Viewing v1. Editing saves a new version.");
});
