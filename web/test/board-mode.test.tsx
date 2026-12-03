// S-10: the mode switch in the board header.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { BoardSummary } from "../src/api";
import { BoardHeader } from "../src/pages/Board";
import { BOARD_MODES, ModeSwitch } from "../src/pages/BoardMode";

const board = (o: Partial<BoardSummary> = {}): BoardSummary => ({ id: "b1", title: "Boardwork", role: "owner", mode: "design", build_mode: "approval", visibility: "private", draft_state: "none", blocked: 0, sessions: 3, updated_at: new Date(0).toISOString(), members: [], ...o });

test("the switch offers design, review and build and marks the current mode with its rule", () => {
  expect(BOARD_MODES.map((m) => m.id)).toEqual(["design", "review", "build"]);
  const html = renderToString(<ModeSwitch mode="review" canSwitch onSwitch={() => {}} />);
  expect(html).toContain('data-mode="review"');
  expect(html).toContain('aria-checked="true" class="on">Review</button>');
  expect(html).toContain('aria-checked="false" class="">Build</button>');
  expect(html).toContain("New builds pause while designs and specs are reviewed.");
});

test("the board header shows counts by stage instead of a board mode (D-19)", () => {
  const h = renderToString(<BoardHeader board={board({ mode: "build" })} sessions={[]} sections={[]} view="yours" onView={() => {}} onPick={() => {}} />);
  expect(h).toContain('aria-label="Sessions by stage"');
  expect(h).not.toContain("mode-chip");
});

test("a refused switch shows the reason", () => {
  const html = renderToString(<ModeSwitch mode="design" canSwitch onSwitch={() => {}} error="only the board's owner and members switch its mode" />);
  expect(html).toContain('class="note err"');
});
