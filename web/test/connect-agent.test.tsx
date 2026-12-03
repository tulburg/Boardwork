// S-29: pairing a personal agent after sign-in, and where the brief goes once it is paired.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Me, PersonalAgent } from "../src/api";
import { ConnectAgentView } from "../src/pages/ConnectAgent";
import { DraftingAgent } from "../src/pages/BoardPages";
import { NewBoard } from "../src/pages/NewBoard";
import { needsAgent } from "../src/App";
import { Topbar } from "../src/pages/Topbar";

const me: Me = { id: "u1", login: "tolu", name: "Tolu", avatar_url: null, agent: null };
const agent: PersonalAgent = { name: "Claude Code", connected_at: "2026-12-03T20:00:00.000Z", last_seen_at: null };
const view = (o: Partial<Parameters<typeof ConnectAgentView>[0]>) =>
  renderToString(<ConnectAgentView me={me} agent={null} link={null} origin="http://localhost:3000" onLink={() => {}} onUnpair={() => {}} {...o} />);

test("after sign-in, the agent is the current step and a link is one click away", () => {
  const h = view({});
  expect(h).toContain("Connect your agent");
  expect(h).toContain("GitHub, @tolu");
  expect(h).toMatch(/aria-current="step"[^>]*>Your agent/);
  expect(h).toContain("Make a connect link");
});

test("a link shows the MCP setup and the line to paste, while waiting for the agent", () => {
  const h = view({ link: { url: "http://localhost:3000/connect/bwc_abc", expires_at: "2026-12-03T20:15:00.000Z" } });
  expect(h).toContain("claude mcp add boardwork -- node ~/.boardwork-mcp.mjs http://localhost:3000");
  expect(h).toContain("Connect to Boardwork as my agent: http://localhost:3000/connect/bwc_abc");
  expect(h).toContain("Waiting for your agent");
});

test("once paired, the step turns into Agent connected, and the agent can be replaced or unpaired", () => {
  const h = view({ agent });
  expect(h).toContain("Agent connected");
  expect(h).toContain("Claude Code");
  expect(h).toContain("Not connected. Boardwork answers it only while its listener runs.");
  expect(view({ agent: { ...agent, listening: true } })).toContain("Listening for your briefs");
  expect(h).toContain("Write a brief");
  expect(h).toContain("Connect a different agent");
  expect(h).toContain("Unpair");
});

test("the new board page and the board home name the paired agent", () => {
  expect(renderToString(<NewBoard me={{ ...me, agent }} />)).toContain("The brief goes to Claude Code, your agent");
  expect(renderToString(<DraftingAgent boardId="b1" state="waiting" agent={agent} />)).toContain("The brief is waiting for Claude Code. It is not connected right now");
  const live = renderToString(<DraftingAgent boardId="b1" state="waiting" agent={{ ...agent, listening: true }} />);
  expect(live).toContain("Claude Code has the brief and is starting");
  expect(live).toContain("working-dots");
  const drafting = renderToString(<DraftingAgent boardId="b1" state="drafting" agent={agent} />);
  expect(drafting).toContain("Claude Code is drafting this board");
  expect(drafting).toContain("working-dots");
  // Without a paired agent (or on someone else's board) the one-board token is still there.
  expect(renderToString(<DraftingAgent boardId="b1" state="waiting" />)).toContain("Connect a drafting agent");
});

test("a user signed in without a paired agent lands on the pairing step", () => {
  expect(needsAgent(me, "/")).toBe(true);
  expect(needsAgent(me, "/new")).toBe(true);
  // Shared links and boards they were invited to still open.
  expect(needsAgent(me, "/share/bwl_x")).toBe(false);
  expect(needsAgent(me, "/board/b1")).toBe(false);
  expect(needsAgent({ ...me, agent }, "/new")).toBe(false);
});

test("the agent's avatar sits beside the user's in the top bar, with a dot while it listens", () => {
  expect(renderToString(<Topbar me={me} />)).not.toContain("agent-avatar");
  const h = renderToString(<Topbar me={{ ...me, agent: { ...agent, listening: true } }} />);
  expect(h).toContain('class="agent-avatar" data-listening="true"');
  expect(h).toContain("Claude Code, listening");
});
