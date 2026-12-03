// S-14: the session page's context.md.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { SessionSummary } from "../src/api";
import { ContextView, SessionHead } from "../src/pages/Session";
import { Tabs } from "@boardwork/ui";

const md = "# Context: Sign-in\n\n## Files edited\n\n- `server/src/tokens.ts`: Hashes tokens\n\n## Decisions\n\n- Store only hashes\n\n## Current state\n\nState: active.\n";

test("context.md renders its sections and says how many entries it holds", () => {
  const html = renderToString(<ContextView markdown={md} entries={2} />);
  expect(html).toContain("context.md");
  expect(html).toContain("2 entries, updated as the session works");
  expect(html).toContain("Files edited");
  expect(html).toContain("<code>server/src/tokens.ts</code>");
  expect(html).toContain("Store only hashes");
  expect(renderToString(<ContextView markdown={md} entries={1} />)).toContain("1 entry,");
});

test("the session header carries the Spec and Context tabs", () => {
  const session: SessionSummary = { id: "s1", title: "Sign-in", description: "", state: "completed", kind: "code", started_at: null, created_at: "", board_id: "b1", board_title: "B", author: "tolu", author_name: null, author_avatar: null, access: "read" };
  const html = renderToString(<SessionHead session={session}><Tabs value="context" onChange={() => {}} tabs={[{ id: "spec", label: "Spec" }, { id: "context", label: "Context" }]} /></SessionHead>);
  expect(html).toContain(">Spec<");
  expect(html).toContain(">Context<");
});
