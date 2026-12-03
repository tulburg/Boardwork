import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { BoardSummary, Me } from "../src/api";
import { BoardCard, DashboardView } from "../src/pages/Dashboard";

const me: Me = { id: "u1", login: "tolu", name: "Tolu", avatar_url: null };
const members = [
  { id: "u1", login: "tolu", name: "Tolu", avatar_url: null, role: "owner" },
  { id: "u2", login: "ada", name: "Ada", avatar_url: "https://avatars.example/ada.png", role: "member" },
  { id: "u3", login: "grace", name: null, avatar_url: null, role: "watcher" },
];
const board = (o: Partial<BoardSummary>): BoardSummary => ({ id: "b1", title: "Boardwork", role: "owner", mode: "design", build_mode: "approval", visibility: "private", draft_state: "none", blocked: 0, sessions: 12, updated_at: new Date(0).toISOString(), members, ...o });

test("a board with one blocked session shows a badge; clearing the block removes it", () => {
  const blocked = renderToString(<BoardCard board={board({ blocked: 1 })} />);
  expect(blocked).toContain('class="bw-badge" aria-label="1 blocked session"');
  expect(blocked).toContain("1 blocked");
  const cleared = renderToString(<BoardCard board={board({ blocked: 0 })} />);
  expect(cleared).not.toContain("bw-badge");
  expect(cleared).not.toContain("blocked<");
});

test("member avatars match the board's members", () => {
  const html = renderToString(<BoardCard board={board({})} />);
  const names = [...html.matchAll(/class="bw-avatar" [^>]*title="([^"]+)"/g)].map((m) => m[1]);
  expect(names).toEqual(["Tolu", "Ada", "grace"]);
  expect(html).toContain('src="https://avatars.example/ada.png"');
  expect(html).toContain('aria-label="3 members"');
});

test("the dashboard lists every board, links each one, and offers a new board", () => {
  const html = renderToString(<DashboardView me={me} boards={[board({ id: "b1" }), board({ id: "b2", title: "Spill", role: "watcher" })]} />);
  expect(html).toContain('href="/board/b1"');
  expect(html).toContain('href="/board/b2"');
  expect(html).toContain("Watching");
  expect(html).toContain("New board");
  expect(renderToString(<DashboardView me={me} boards={[]} />)).toContain("No boards yet");
});
