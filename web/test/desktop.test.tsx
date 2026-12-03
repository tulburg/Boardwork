import { afterEach, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { SessionSheet } from "../src/pages/Session";
import { appLink, inDesktop, notify, openArtifact, route } from "../src/desktop";

const g = globalThis as Record<string, unknown>;
afterEach(() => {
  delete g.__TAURI__;
  delete g.open;
  delete g.Notification;
});

test("board and session paths map to boardwork:// links", () => {
  expect(route("/session/s_42")).toEqual({ kind: "session", id: "s_42" });
  expect(route("/board/b1/")).toEqual({ kind: "board", id: "b1" });
  expect(route("/session/../x")).toBeNull();
  expect(appLink("session", "s_42")).toBe("boardwork://session/s_42");
});

test("a session sheet offers to open it in the desktop app", () => {
  const html = renderToString(<SessionSheet id="s_42" onClose={() => {}} />);
  expect(html).toContain('href="boardwork://session/s_42"');
});

test("in the desktop app, artifacts and notifications go to native commands", async () => {
  const calls: [string, unknown][] = [];
  g.__TAURI__ = { core: { invoke: async (cmd: string, args: unknown) => void calls.push([cmd, args]) } };
  expect(inDesktop()).toBe(true);
  await openArtifact("https://example.com/a", "Mock");
  await notify("Blocked", "S-4 needs you");
  expect(calls).toEqual([
    ["open_artifact", { url: "https://example.com/a", title: "Mock" }],
    ["notify", { title: "Blocked", body: "S-4 needs you" }],
  ]);
  expect(renderToString(<SessionSheet id="s_42" onClose={() => {}} />)).not.toContain("boardwork://");
});

test("in a browser, artifacts open a new tab and notifications use the Notification API", async () => {
  const opened: unknown[] = [];
  const shown: unknown[] = [];
  g.open = (...a: unknown[]) => void opened.push(a);
  g.Notification = Object.assign(function (this: unknown, t: string, o: unknown) { shown.push([t, o]); }, {
    permission: "granted",
    requestPermission: async () => "granted",
  });
  expect(inDesktop()).toBe(false);
  await openArtifact("https://example.com/a");
  await notify("Blocked", "S-4 needs you");
  expect(opened).toEqual([["https://example.com/a", "_blank", "noopener"]]);
  expect(shown).toEqual([["Blocked", { body: "S-4 needs you" }]]);
});

// S-15: the sheet opens on Overview: description, acceptance checks, steps and what the build needs.
test("the session sheet's overview shows the session at a glance", async () => {
  const { Overview } = await import("../src/pages/Session");
  const html = renderToString(<Overview session={{ id: "s1", title: "Notes page", description: "Lists notes." } as any}
    card={{ id: "s1", title: "Notes page", state: "pending", kind: "code", author: "ada", open_questions: 0, acceptance: ["Notes save"], steps: [{ text: "Table", done: true }, { text: "Page", done: false }], requirements: [{ kind: "permission", name: "Postgres", available: false }], branch: "bw/notes", diff_added: 3 } as any} />);
  for (const t of ["Lists notes.", "Acceptance checks (0 of 1 verified)", "Notes save", "Not verified yet", "Steps (1 of 2)", "Permission: Postgres, not available yet", "bw/notes", "+3"]) expect(html).toContain(t);
});
