// S-19: who is watching a session, and the user's workspace.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { SessionSummary, Watcher } from "../src/api";
import { Workspace } from "../src/pages/Dashboard";
import { SessionHead, WatchersStack } from "../src/pages/Session";

const ada: Watcher = { id: "u2", login: "ada", name: "Ada", avatar_url: "https://avatars.example/ada.png" };
const grace: Watcher = { id: "u3", login: "grace", name: null, avatar_url: null };
const session: SessionSummary = { id: "s1", title: "Sign-in", description: "", state: "active", kind: "code", started_at: null, created_at: "", board_id: "b1", board_title: "Boardwork", author: "tolu", author_name: "Tolu", author_avatar: null, access: "write", watchers: [ada], watching: false, can_watch: true };

test("the header's top right shows the watchers' avatars and a watching indicator", () => {
  const html = renderToString(<SessionHead session={session} onWatch={() => {}} />);
  const right = html.slice(html.indexOf('class="sp"'));
  expect(right).toContain('data-watchers="1"');
  expect(right).toContain('src="https://avatars.example/ada.png"');
  expect(right).toContain("1 watching");
  expect(right).toContain('class="bw-live"');
  expect(right).toContain(">Watch</button>");
});

test("watching shows the viewer among the watchers and offers to unwatch", () => {
  const html = renderToString(<SessionHead session={{ ...session, watchers: [ada, grace], watching: true }} onWatch={() => {}} />);
  expect(html).toContain("2 watching");
  expect(html).toContain('title="@ada, @grace"');
  expect(html).toContain('aria-pressed="true"');
  expect(html).toContain(">Unwatch</button>");
});

test("no watchers says so; people who cannot watch get no button", () => {
  expect(renderToString(<WatchersStack watchers={[]} />)).toContain("No one watching");
  expect(renderToString(<SessionHead session={{ ...session, can_watch: false }} onWatch={() => {}} />)).not.toContain(">Watch</button>");
});

test("the dashboard workspace lists watched sessions", () => {
  const html = renderToString(<Workspace sessions={[{ id: "s1", title: "Sign-in", state: "blocked", board_id: "b1", board_title: "Boardwork", watched_at: "" }]} />);
  expect(html).toContain("Watching");
  expect(html).toContain('href="/session/s1"');
  expect(html).toContain("Boardwork");
  expect(renderToString(<Workspace sessions={[]} />)).toBe("");
});
