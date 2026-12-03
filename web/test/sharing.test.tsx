// S-11: members, invites, share links and the join page.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Member } from "../src/api";
import { App } from "../src/App";
import { InviteForm, JoinView, LinksView, MembersView } from "../src/pages/Sharing";
import { SignIn } from "../src/pages/SignIn";

const members: Member[] = [
  { id: "u1", login: "tolu", name: "Tolu", avatar_url: null, role: "owner" },
  { id: "u2", login: "ada", name: "Ada", avatar_url: null, role: "member" },
  { id: "u3", login: "grace", name: null, avatar_url: null, role: "watcher" },
];

test("the owner can remove anyone but the owner; others only see the list", () => {
  const owner = renderToString(<MembersView members={members} isOwner />);
  expect(owner.match(/>Remove</g)?.length).toBe(2);
  expect(owner).toContain('data-member="grace"');
  expect(owner).toContain("Watcher");
  expect(renderToString(<MembersView members={members} isOwner={false} />)).not.toContain(">Remove<");
});

test("the invite form invites by person or by group, as a member or a watcher", () => {
  const html = renderToString(<InviteForm groups={[{ id: "g1", name: "Design", members: ["ada", "grace"] }]} onInvite={async () => {}} />);
  expect(html).toContain(">Person</button>");
  expect(html).toContain(">Group</button>");
  expect(html).toContain('aria-label="GitHub login"');
  expect(html).toContain(">Watcher</button>");
});

test("links show their access, how many joined, and the URL only right after creating it", () => {
  const links = [
    { id: "l1", access: "watch" as const, created_at: "", created_by: "tolu", joined: 2 },
    { id: "l2", access: "full" as const, created_at: "", created_by: "tolu", joined: 0 },
  ];
  const html = renderToString(<LinksView links={links} fresh={{ l2: "http://localhost:3000/join/bwl_x" }} onCreate={() => {}} onRevoke={() => {}} />);
  expect(html).toContain('data-access="watch"');
  expect(html).toContain("2 joined");
  expect(html.match(/>Revoke</g)?.length).toBe(2);
  expect(html.match(/>Copy link</g)?.length).toBe(1);
  expect(html).toContain("/join/bwl_x");
  expect(renderToString(<LinksView links={[]} fresh={{}} onCreate={() => {}} onRevoke={() => {}} />)).toContain("No share links");
});

test("the join page says what the link grants", () => {
  const watch = renderToString(<JoinView preview={{ board: { id: "b1", title: "Recipes" }, access: "watch", role: null }} onJoin={() => {}} />);
  expect(watch).toContain("Recipes");
  expect(watch).toContain("Watch only");
  expect(watch).toContain(">Watch board<");
  expect(renderToString(<JoinView preview={{ board: { id: "b1", title: "R" }, access: "full", role: null }} onJoin={() => {}} />)).toContain(">Join board<");
  expect(renderToString(<JoinView preview={{ board: { id: "b1", title: "R" }, access: "full", role: "watcher" }} onJoin={() => {}} />)).toContain(">Join board<");
  expect(renderToString(<JoinView preview={{ board: { id: "b1", title: "R" }, access: "watch", role: "member" }} onJoin={() => {}} />)).toContain(">Open board<");
});

test("signing in from a share link comes back to it", () => {
  expect(renderToString(<SignIn back="/join/bwl_x" />)).toContain('href="/auth/github?return=%2Fjoin%2Fbwl_x"');
  expect(renderToString(<SignIn />)).toContain('href="/auth/github"');
  expect(renderToString(<App path="/join/bwl_x" />)).toContain("app-loading");
});
