// S-28: notification settings, desktop system notifications and the push service worker.
import { afterEach, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { keyBytes } from "../src/push";
import { SettingsView, toSystemNotification } from "../src/pages/NotificationSettings";
import { Topbar } from "../src/pages/Topbar";

const g = globalThis as any;
afterEach(() => { delete g.__TAURI__; });
const prefs = { mention: true, question: true, message: false, completed: true, agent: true };

test("in the desktop app, a question notification becomes a system notification", async () => {
  const calls: unknown[] = [];
  g.__TAURI__ = { core: { invoke: async (cmd: string, args: unknown) => void calls.push([cmd, args]) } };
  await toSystemNotification({ type: "notification", data: { title: "Checkout is blocked on a question for you", body: "Cards or wallets first?", url: "/session/ses_1" } });
  await toSystemNotification({ type: "session.state", data: { title: "ignored" } });
  expect(calls).toEqual([["notify", { title: "Checkout is blocked on a question for you", body: "Cards or wallets first?", url: "/session/ses_1" }]]);
});

test("users choose which events notify them", () => {
  const html = renderToString(<SettingsView prefs={prefs} push="off" desktop={false} onToggle={() => {}} onPush={() => {}} />);
  expect(html).toContain("A session is blocked on a question for you");
  expect(html).toContain('data-kind="question" checked=""');
  expect(html).not.toContain('data-kind="message" checked=""');
  expect(html).toContain(">Turn on push</button>");
});

test("push states read plainly; the desktop app needs nothing turned on", () => {
  expect(renderToString(<SettingsView prefs={prefs} push="on" desktop={false} onToggle={() => {}} onPush={() => {}} />)).toContain(">Turn off push</button>");
  expect(renderToString(<SettingsView prefs={prefs} push="denied" desktop={false} onToggle={() => {}} onPush={() => {}} />)).toContain("blocks Boardwork");
  const d = renderToString(<SettingsView prefs={prefs} push={null} desktop onToggle={() => {}} onPush={() => {}} />);
  expect(d).toContain("system notifications");
  expect(d).not.toContain("Turn on push");
});

test("the top bar links the settings", () => {
  expect(renderToString(<Topbar me={{ id: "u", login: "tolu", name: null, avatar_url: null } as any} />)).toContain('href="/settings/notifications"');
});

test("the VAPID key decodes to a 65-byte P-256 point", () => {
  const raw = new Uint8Array(65); raw[0] = 4; raw[64] = 255;
  const k = keyBytes(Buffer.from(raw).toString("base64url"));
  expect(k.length).toBe(65);
  expect([k[0], k[64]]).toEqual([4, 255]);
});

test("the service worker shows a push and opens its page on click", async () => {
  const handlers: Record<string, (e: any) => void> = {};
  const shown: unknown[] = [], opened: string[] = [];
  const self = {
    location: { origin: "https://app.example" },
    addEventListener: (t: string, h: (e: any) => void) => { handlers[t] = h; },
    registration: { showNotification: async (title: string, o: any) => void shown.push([title, o.body, o.data.url, o.tag]) },
    clients: { matchAll: async () => [], openWindow: async (u: string) => void opened.push(u) },
  };
  new Function("self", await Bun.file(new URL("../public/sw.js", import.meta.url)).text())(self);
  let wait: Promise<unknown> = Promise.resolve();
  handlers.push!({ data: { json: () => ({ id: "7", title: "Checkout is blocked", body: "Cards?", url: "/session/s1" }) }, waitUntil: (p: Promise<unknown>) => { wait = p; } });
  await wait;
  expect(shown).toEqual([["Checkout is blocked", "Cards?", "/session/s1", "bw-7"]]);
  handlers.notificationclick!({ notification: { close() {}, data: { url: "/session/s1" } }, waitUntil: (p: Promise<unknown>) => { wait = p; } });
  await wait;
  expect(opened).toEqual(["https://app.example/session/s1"]);
});
