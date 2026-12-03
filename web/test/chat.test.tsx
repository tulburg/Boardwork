// S-27: the session chat.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Chat, ChatMessage } from "../src/api";
import { ChatMessages, ChatPanel, ChatToggle, slack } from "../src/pages/Chat";

const who = { id: "u2", login: "ada", name: "Ada", avatar_url: "https://avatars.example/ada.png", agent: false };
const msg = (id: string, body: string, w = who): ChatMessage => ({ id, body, mentions: [], attachments: [], created_at: "2026-12-03T10:00:00Z", who: w });

test("an unread message shows a badge with the latest sender while the chat is collapsed", () => {
  const html = renderToString(<ChatToggle unread={3} latest={who} open={false} onClick={() => {}} />);
  expect(html).toContain('data-unread="3"');
  expect(html).toContain('src="https://avatars.example/ada.png"');
  expect(html).toContain('aria-label="Chat, 3 unread"');
  expect(renderToString(<ChatToggle unread={3} latest={who} open onClick={() => {}} />)).not.toContain("chat-badge");
  expect(renderToString(<ChatToggle unread={0} open={false} onClick={() => {}} />)).not.toContain("chat-badge");
});

test("Slack-style formatting, emoji shortcodes and mentions", () => {
  expect(slack("*bold* _it_ ~gone~ :wave:")).toBe("**bold** *it* ~~gone~~ 👋");
  expect(slack("`*not bold*` and *bold*")).toBe("`*not bold*` and **bold**");
  expect(slack("hi @ada and @nobody", ["ada"])).toBe("hi __@ada__ and @nobody");
  const html = renderToString(<ChatMessages messages={[msg("1", "*Ship it* @ada :rocket:")]} handles={["ada"]} />);
  expect(html).toContain("<b>Ship it</b>");
  expect(html).toContain("<u>@ada</u>");
});

test("messages from one sender group, and agents are named as agents", () => {
  const agent = { ...who, id: "u1", login: "tolu", agent: true };
  const html = renderToString(<ChatMessages messages={[msg("1", "a"), msg("2", "b"), msg("3", "c", agent)]} handles={[]} />);
  expect(html.match(/class="chat-msg cont"/g)!.length).toBe(1);
  expect(html).toContain("@tolu&#x27;s agent");
});

test("the panel uses the rich composer, off for people who cannot talk", () => {
  const chat: Chat = { messages: [], people: [], can_post: true, unread: 0, last_read: "0" };
  const on = renderToString(<ChatPanel chat={chat} onSend={async () => {}} onClose={() => {}} />);
  expect(on).toContain("bw-composer");
  expect(on).toContain("No messages yet");
  expect(renderToString(<ChatPanel chat={{ ...chat, can_post: false }} onSend={async () => {}} onClose={() => {}} />)).toContain("Only people who can talk");
});
