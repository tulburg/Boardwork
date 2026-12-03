import { expect, test } from "bun:test";
import * as ui from "@boardwork/ui";
import { renderToString } from "react-dom/server";
import { App } from "../src/App";
import { REFERENCE_COMPONENTS } from "../src/Reference";

const html = renderToString(<App path="/ui" />);
const panes = html.split('data-theme="').slice(1);

test("the reference page renders every component in light and dark", () => {
  expect(panes.map((p) => p.slice(0, p.indexOf('"')))).toEqual(["light", "dark"]);
  for (const pane of panes) {
    for (const name of REFERENCE_COMPONENTS) expect(pane).toContain(`data-component="${name}"`);
  }
});

test("every component the package exports appears on the reference page", () => {
  const parts = new Set(["MenuItem", "MenuSeparator", "SearchGroup", "SearchRow", "Checkbox", "Attachments"]);
  const exported = Object.entries(ui).filter(([n, v]) => typeof v === "function" && /^[A-Z]/.test(n)).map(([n]) => n);
  for (const n of exported) if (!parts.has(n)) expect(REFERENCE_COMPONENTS as readonly string[]).toContain(n);
});

test("cards show each session state, and running cards carry the agent's color", () => {
  for (const s of ui.SESSION_STATES) expect(html).toContain(`data-state="${s}"`);
  expect(html).toContain("--agent:var(--agent-claude)");
  expect(html).toContain("--agent:var(--agent-openai)");
});

test("setTheme sets or clears data-theme", () => {
  const attrs = new Map<string, string>();
  const root = { setAttribute: (n: string, v: string) => void attrs.set(n, v), removeAttribute: (n: string) => void attrs.delete(n) };
  ui.setTheme("dark", root);
  expect(attrs.get("data-theme")).toBe("dark");
  ui.setTheme("system", root);
  expect(attrs.has("data-theme")).toBe(false);
});

test("the same composer is used on the brief, session message and chat surfaces", () => {
  for (const pane of panes) {
    for (const s of ["brief", "session", "chat"]) {
      const demo = pane.slice(pane.indexOf(`data-surface-demo="${s}"`));
      expect(demo).toContain(`class="bw-composer" data-surface="${s}"`);
      expect(demo).toContain(ui.COMPOSER_SURFACES[s as "brief"].placeholder.replace(/'/g, "&#x27;"));
    }
  }
});
