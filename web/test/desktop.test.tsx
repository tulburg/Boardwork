import { afterEach, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { App } from "../src/App";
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

test("a session page offers to open it in the desktop app", () => {
  const html = renderToString(<App path="/session/s_42" />);
  expect(html).toContain("Session<!-- --> <!-- -->s_42");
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
  expect(renderToString(<App path="/session/s_42" />)).not.toContain("boardwork://");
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
