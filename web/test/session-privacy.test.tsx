// S-18: session privacy, the disabled message box and session share links.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { Composer } from "@boardwork/ui";
import type { Member, PrivacyState, SessionSummary } from "../src/api";
import { appLink } from "../src/desktop";
import { SessionHead } from "../src/pages/Session";
import { messageOff, PrivacyView, SessionLinksView, ShareView } from "../src/pages/SessionSharing";
import { SettingsView } from "../src/pages/BoardPages";

const base: SessionSummary = { id: "s1", title: "Sign-in", description: "", state: "active", kind: "code", started_at: null, created_at: "", board_id: "b1", board_title: "Boardwork", author: "tolu", author_name: "Tolu", author_avatar: null, access: "write", privacy: "restricted", privacy_from: "session", can_message: false, can_manage: false };
const members: Member[] = [
  { id: "u1", login: "tolu", name: "Tolu", avatar_url: null, role: "owner" },
  { id: "u2", login: "ada", name: "Ada", avatar_url: null, role: "member" },
  { id: "u3", login: "grace", name: null, avatar_url: null, role: "watcher" },
];

test("in a restricted session, an unpermitted member's message box is disabled and says why", () => {
  const why = messageOff(base);
  expect(why).toBe("This session is restricted: only permitted members can message its agent.");
  const html = renderToString(<Composer surface="session" disabled={why} onSend={async () => {}} />);
  expect(html).toContain('aria-disabled="true"');
  expect(html).toContain(why!);
  expect(html).not.toContain("bw-composer-host");
  expect(messageOff({ ...base, can_message: true })).toBeUndefined();
});

test("a view-only link's recipient sees the session but no message box", () => {
  expect(messageOff({ ...base, access: "read", privacy: "unrestricted" })).toBe("You can view this session but not message its agent.");
});

test("the header shows the session's privacy and a share button for members", () => {
  const html = renderToString(<SessionHead session={{ ...base, can_manage: true }} onShare={() => {}} />);
  expect(html).toContain('data-privacy="restricted"');
  expect(html).toContain(">Share<");
  expect(renderToString(<SessionHead session={{ ...base, access: "read" }} onShare={() => {}} />)).not.toContain(">Share<");
});

test("managers switch privacy and pick permitted members; others only read it", () => {
  const state: PrivacyState = { privacy: "restricted", from: "board", permits: [{ id: "u2", login: "ada", name: "Ada", avatar_url: null }], can_message: true, can_manage: true };
  const html = renderToString(<PrivacyView state={state} members={members} completed={false} onPrivacy={() => {}} onPermits={() => {}} />);
  expect(html).toContain("From the board&#x27;s rule.");
  expect(html).toContain(">Restricted</button>");
  expect(html).toContain('data-permit="ada"');
  expect(html).not.toContain('data-permit="grace"');
  expect(html).toContain('aria-pressed="true"');
  const reader = renderToString(<PrivacyView state={{ ...state, can_manage: false }} members={members} completed={false} onPrivacy={() => {}} onPermits={() => {}} />);
  expect(reader).toContain("Only the session&#x27;s author and the board&#x27;s owner change this.");
  expect(reader).not.toContain(">Restricted</button>");
  expect(renderToString(<PrivacyView state={state} members={members} completed onPrivacy={() => {}} onPermits={() => {}} />)).toContain("no longer changes");
});

test("session links list their access and open in the browser or the desktop app", () => {
  const html = renderToString(<SessionLinksView links={[{ id: "l1", access: "view", created_at: "", created_by: "tolu", joined: 1 }]} fresh={{ l1: "http://localhost:3000/share/bws_x" }} onCreate={() => {}} onRevoke={() => {}} />);
  expect(html).toContain("View only: can open the session, cannot message its agent");
  expect(html).toContain("/share/bws_x");
  const page = renderToString(<ShareView preview={{ session: { id: "s1", title: "Sign-in", board_title: "Boardwork" }, access: "talk" }} token="bws_x" onOpen={() => {}} />);
  expect(page).toContain("View and talk");
  expect(page).toContain(">Open session<");
  expect(page).toContain(`href="${appLink("share", "bws_x")}"`);
  expect(appLink("share", "bws_x")).toBe("boardwork://share/bws_x");
});

test("board settings show the default session privacy", () => {
  const html = renderToString(<SettingsView settings={{ build_mode: "approval", visibility: "private", draft_state: "none", session_privacy: null, system_session_privacy: "unrestricted" }} canChange />);
  expect(html).toContain("New sessions are unrestricted (the system rule).");
  expect(html).toContain(">System rule</button>");
});
