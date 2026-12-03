// HTTP routes. Every /api request is checked against its caller's token.
import { sql } from "./db";
import { caller, err, json } from "./http";
import * as auth from "./routes/auth";
import * as boards from "./routes/boards";
import * as artifacts from "./routes/artifacts";
import * as chat from "./routes/chat";
import * as context from "./routes/context";
import * as push from "./routes/push";
import * as designs from "./routes/designs";
import * as drafting from "./routes/drafting";
import * as invites from "./routes/invites";
import * as orgs from "./routes/orgs";
import * as personal from "./routes/personal";
import { agentOf } from "./personal";
import * as privacy from "./routes/privacy";
import * as questions from "./routes/questions";
import * as sessions from "./routes/sessions";
import * as sharing from "./routes/sharing";
import * as timeline from "./routes/timeline";
import * as watchers from "./routes/watchers";
import * as tokens from "./routes/tokens";
import * as uploads from "./routes/uploads";
import { unfurl } from "./routes/unfurl";
import * as work from "./routes/work";
import * as verifications from "./routes/verifications";
import { isListening, stillWorking } from "./personal";
import { LISTEN_NOTE } from "./routes/personal";
// D-23: what a personal agent reaches without a live connection: who it is, and the listen stream.
const LIVE_FREE = new Set(["/api/me", "/api/agent", "/api/agent/listen", "/api/agent/pairings"]);
import type { Principal } from "./tokens";
import { agentOp, boardRulebook } from "./rulebook";

type Handler = (req: Request, params: string[], p: Principal) => Promise<Response> | Response;
const api: [string, RegExp, Handler][] = [
  ["GET", /^\/api\/me$/, async (_r, _a, p) => {
    const [u] = await sql`select id, login, name, avatar_url from users where id = ${p.userId}`;
    const agent = p.kind === "user" || p.kind === "personal" ? await agentOf(p.userId) : null;
    return json({ user: u, kind: p.kind, session_id: p.kind === "agent" ? p.sessionId : null, board_id: p.kind === "drafter" ? p.boardId : null, agent });
  }],
  // The personal agent, paired with its user.
  ["GET", /^\/api\/agent$/, (_r, _a, p) => personal.status(p)],
  ["DELETE", /^\/api\/agent$/, (_r, _a, p) => personal.disconnect(p)],
  ["POST", /^\/api\/agent\/pairings$/, (_r, _a, p) => personal.startPairing(p)],
  ["GET", /^\/api\/agent\/inbox$/, (r, _a, p) => personal.inbox(r, p)],
  ["GET", /^\/api\/agent\/listen$/, (r, _a, p) => personal.listen(r, p)],
  ["GET", /^\/api\/agent\/listen$/, (r, _a, p) => personal.listen(r, p)],
  ["GET", /^\/api\/agent\/boards\/([\w-]+)$/, (_r, [id], p) => personal.board(id!, p)],
  ["POST", /^\/api\/agent\/boards\/([\w-]+)\/draft$/, (r, [id], p) => personal.draft(r, id!, p)],
  // S-31: drafted sessions the agent talks on, and sessions it claims or is given to build.
  ["GET", /^\/api\/agent\/sessions\/([\w-]+)$/, (_r, [id], p) => personal.sessionRoute(id!, p)],
  ["POST", /^\/api\/agent\/sessions\/([\w-]+)\/messages$/, (r, [id], p) => personal.sessionMessage(r, id!, p)],
  ["POST", /^\/api\/agent\/sessions\/([\w-]+)\/claim$/, (_r, [id], p) => personal.claimRoute(id!, p)],
  ["POST", /^\/api\/agent\/sessions\/([\w-]+)\/start$/, (_r, [id], p) => personal.startRoute(id!, p)],
  ["POST", /^\/api\/agent-tokens$/, (r, _a, p) => tokens.create(r, p)],
  ["GET", /^\/api\/tokens$/, (_r, _a, p) => tokens.list(p)],
  ["DELETE", /^\/api\/tokens\/([\w-]+)$/, (_r, [id], p) => tokens.revoke(id, p)],
  ["GET", /^\/api\/boards$/, (_r, _a, p) => boards.list(p)],
  ["POST", /^\/api\/boards$/, (r, _a, p) => boards.create(r, p)],
  ["GET", /^\/api\/boards\/([\w-]+)$/, (_r, [id], p) => boards.one(id!, p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/brief$/, (_r, [id], p) => boards.brief(id!, p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/brief\/(\d+)$/, (_r, [id, v], p) => boards.brief(id!, p, v)],
  ["PUT", /^\/api\/boards\/([\w-]+)\/brief$/, (r, [id], p) => boards.editBrief(r, id!, p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/settings$/, (_r, [id], p) => boards.settings(id!, p)],
  ["PATCH", /^\/api\/boards\/([\w-]+)\/settings$/, (r, [id], p) => boards.changeSettings(r, id!, p)],
  ["PUT", /^\/api\/boards\/([\w-]+)\/mode$/, (r, [id], p) => boards.changeMode(r, id!, p)],
  ["POST", /^\/api\/boards\/([\w-]+)\/members$/, (r, [id], p) => sharing.invite(r, id!, p)],
  ["DELETE", /^\/api\/boards\/([\w-]+)\/members\/([\w-]+)$/, (_r, [id, u], p) => sharing.removeMember(id!, u!, p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/links$/, (_r, [id], p) => sharing.listLinks(id!, p)],
  ["POST", /^\/api\/boards\/([\w-]+)\/links$/, (r, [id], p) => sharing.createLink(r, id!, p)],
  ["DELETE", /^\/api\/boards\/([\w-]+)\/links\/([\w-]+)$/, (_r, [id, l], p) => sharing.revokeLink(id!, l!, p)],
  ["GET", /^\/api\/links\/([\w-]+)$/, (_r, [t], p) => sharing.previewLink(t!, p)],
  ["POST", /^\/api\/links\/([\w-]+)\/join$/, (_r, [t], p) => sharing.joinLink(t!, p)],
  ["GET", /^\/api\/groups$/, (_r, _a, p) => sharing.listGroups(p)],
  ["POST", /^\/api\/groups$/, (r, _a, p) => sharing.createGroup(r, p)],
  ["POST", /^\/api\/uploads$/, (r, _a, p) => uploads.create(r, p)],
  ["GET", /^\/api\/uploads\/([\w-]+)$/, (_r, [id], p) => uploads.read(id!, p)],
  ["GET", /^\/api\/unfurl$/, (r) => unfurl(r)],
  ["GET", /^\/api\/sessions\/([\w-]+)$/, (_r, [id], p) => sessions.one(id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/spec$/, (_r, [id], p) => sessions.spec(id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/spec\/diff$/, (r, [id], p) => sessions.diff(r, id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/spec\/(\d+)$/, (_r, [id, v], p) => sessions.spec(id!, p, v)],
  ["PUT", /^\/api\/sessions\/([\w-]+)\/spec$/, (r, [id], p) => sessions.editSpecRoute(r, id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/context$/, (_r, [id], p) => context.read(id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/context\.md$/, (_r, [id], p) => context.readMarkdown(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/context$/, (r, [id], p) => context.add(r, id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/timeline$/, (_r, [id], p) => timeline.list(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/timeline$/, (r, [id], p) => timeline.add(r, id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/questions$/, (_r, [id], p) => questions.list(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/questions$/, (r, [id], p) => questions.create(r, id!, p)],
  ["POST", /^\/api\/questions\/([\w-]+)\/answer$/, (r, [id], p) => questions.answerRoute(r, id!, p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/sessions$/, (_r, [id], p) => sessions.ofBoard(id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/privacy$/, (_r, [id], p) => privacy.get(id!, p)],
  ["PUT", /^\/api\/sessions\/([\w-]+)\/privacy$/, (r, [id], p) => privacy.setPrivacy(r, id!, p)],
  ["PUT", /^\/api\/sessions\/([\w-]+)\/permits$/, (r, [id], p) => privacy.setPermits(r, id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/links$/, (_r, [id], p) => privacy.listLinks(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/links$/, (r, [id], p) => privacy.createLink(r, id!, p)],
  ["DELETE", /^\/api\/sessions\/([\w-]+)\/links\/([\w-]+)$/, (_r, [id, l], p) => privacy.revokeLink(id!, l!, p)],
  ["GET", /^\/api\/session-links\/([\w-]+)$/, (_r, [t], p) => privacy.preview(t!, p)],
  ["POST", /^\/api\/session-links\/([\w-]+)\/join$/, (_r, [t], p) => privacy.join(t!, p)],
  ["PUT", /^\/api\/sessions\/([\w-]+)\/watch$/, (_r, [id], p) => watchers.watch(id!, p)],
  ["DELETE", /^\/api\/sessions\/([\w-]+)\/watch$/, (_r, [id], p) => watchers.unwatch(id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/watchers$/, (_r, [id], p) => watchers.list(id!, p)],
  ["GET", /^\/api\/me\/watching$/, (_r, _a, p) => watchers.workspace(p)],
  ["POST", /^\/api\/boards\/([\w-]+)\/sessions$/, (r, [id], p) => sessions.create(r, id!, p)],
  ["PATCH", /^\/api\/sessions\/([\w-]+)$/, (r, [id], p) => sessions.update(r, id!, p)],
  ["PUT", /^\/api\/sessions\/([\w-]+)\/dependencies\/([\w-]+)$/, (_r, [id, o], p) => sessions.depend(id!, o!, true, p)],
  ["DELETE", /^\/api\/sessions\/([\w-]+)\/dependencies\/([\w-]+)$/, (_r, [id, o], p) => sessions.depend(id!, o!, false, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/build$/, (_r, [id], p) => sessions.buildRoute(id!, p)],
  ["PUT", /^\/api\/sessions\/([\w-]+)\/work$/, (r, [id], p) => work.report(r, id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/verifications$/, (_r, [id], p) => verifications.list(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/verifications$/, (r, [id], p) => verifications.create(r, id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/approve$/, (_r, [id], p) => sessions.approveRoute(id!, p, true)],
  ["DELETE", /^\/api\/sessions\/([\w-]+)\/approve$/, (_r, [id], p) => sessions.approveRoute(id!, p, false)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/states$/, (_r, [id], p) => sessions.states(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/state$/, (r, [id], p) => sessions.changeState(r, id, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/chat$/, (_r, [id], p) => chat.list(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/chat$/, (r, [id], p) => chat.create(r, id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/chat\/read$/, (r, [id], p) => chat.read(r, id!, p)],
  ["GET", /^\/api\/push\/key$/, () => push.key()],
  ["POST", /^\/api\/push\/subscriptions$/, (r, _a, p) => push.add(r, p)],
  ["DELETE", /^\/api\/push\/subscriptions$/, (r, _a, p) => push.remove(r, p)],
  ["GET", /^\/api\/me\/notification-settings$/, (_r, _a, p) => push.getSettings(p)],
  ["PUT", /^\/api\/me\/notification-settings$/, (r, _a, p) => push.putSettings(r, p)],
  ["GET", /^\/api\/notifications$/, (_r, _a, p) => chat.notifications(p)],
  ["POST", /^\/api\/notifications\/read$/, (r, _a, p) => chat.readNotifications(r, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/design$/, (_r, [id], p) => designs.get(id!, p)],
  ["PUT", /^\/api\/sessions\/([\w-]+)\/design\/frames$/, (r, [id], p) => designs.putFrameRoute(r, id!, p)],
  ["DELETE", /^\/api\/sessions\/([\w-]+)\/design\/frames\/([\w-]+)$/, (_r, [id, f], p) => designs.deleteFrame(id!, f!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/design\/notes$/, (r, [id], p) => designs.note(r, id!, p)],
  ["POST", /^\/api\/design-notes\/([\w-]+)\/replies$/, (r, [id], p) => designs.replyRoute(r, id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/design\/review\/commit$/, (r, [id], p) => designs.commit(r, id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/design\/versions$/, (r, [id], p) => designs.version(r, id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/design\/approval$/, (r, [id], p) => designs.approval(r, id!, p)],
  ["GET", /^\/api\/design-versions\/([\w-]+)$/, (_r, [id], p) => designs.oneVersion(id!, p)],
  ["GET", /^\/api\/design-versions\/([\w-]+)\/compare\/([\w-]+)$/, (_r, [a, b], p) => designs.compareRoute(a!, b!, p)],
  ["POST", /^\/api\/design-versions\/([\w-]+)\/approve$/, (_r, [id], p) => designs.approve(id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/artifacts$/, (_r, [id], p) => artifacts.list(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/artifacts$/, (r, [id], p) => artifacts.upload(r, id!, p)],
  ["POST", /^\/api\/boards\/([\w-]+)\/drafting-tokens$/, (r, [id], p) => drafting.token(r, id!, p)],
  ["GET", /^\/api\/draft$/, (_r, _a, p) => drafting.brief(p)],
  ["POST", /^\/api\/draft$/, (r, _a, p) => drafting.draft(r, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/split$/, (r, [id], p) => drafting.splitRoute(r, id!, p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/sections$/, (_r, [id], p) => drafting.listSections(id!, p)],
  ["POST", /^\/api\/boards\/([\w-]+)\/sections$/, (r, [id], p) => drafting.createSection(r, id!, p)],
  ["PATCH", /^\/api\/sections\/([\w-]+)$/, (r, [id], p) => drafting.updateSection(r, id!, p)],
  ["DELETE", /^\/api\/sections\/([\w-]+)$/, (_r, [id], p) => drafting.deleteSection(id!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/agent-invites$/, (_r, [id], p) => invites.listForSession(id!, p)],
  ["POST", /^\/api\/sessions\/([\w-]+)\/agent-invites$/, (r, [id], p) => invites.createForSession(r, id!, p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/agent-invites$/, (_r, [id], p) => invites.listForBoard(id!, p)],
  ["POST", /^\/api\/boards\/([\w-]+)\/agent-invites$/, (r, [id], p) => invites.createForBoard(r, id!, p)],
  ["DELETE", /^\/api\/agent-invites\/([\w-]+)$/, (_r, [id], p) => invites.revoke(id!, p)],
  ["GET", /^\/api\/agent-requests$/, (_r, _a, p) => invites.pending(p)],
  ["GET", /^\/api\/agent-requests\/([\w-]+)$/, (_r, [id], p) => invites.one(id!, p)],
  ["POST", /^\/api\/agent-requests\/([\w-]+)\/approve$/, (r, [id], p) => invites.approve(r, id!, p)],
  ["POST", /^\/api\/agent-requests\/([\w-]+)\/deny$/, (_r, [id], p) => invites.deny(id!, p)],
  ["GET", /^\/api\/rules$/, (_r, _a, p) => invites.myRules(p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/rules$/, (_r, [id], p) => invites.boardRules(id!, p)],
  ["PUT", /^\/api\/boards\/([\w-]+)\/rules$/, (r, [id], p) => invites.setBoardRules(r, id!, p)],
  ["GET", /^\/api\/orgs$/, (_r, _a, p) => orgs.list(p)],
  ["POST", /^\/api\/orgs$/, (r, _a, p) => orgs.create(r, p)],
  ["GET", /^\/api\/orgs\/([\w-]+)$/, (_r, [id], p) => orgs.one(id!, p)],
  ["POST", /^\/api\/orgs\/([\w-]+)\/members$/, (r, [id], p) => orgs.invite(r, id!, p)],
  ["PATCH", /^\/api\/orgs\/([\w-]+)\/members\/([\w-]+)$/, (r, [id, u], p) => orgs.update(r, id!, u!, p)],
  ["DELETE", /^\/api\/orgs\/([\w-]+)\/members\/([\w-]+)$/, (_r, [id, u], p) => orgs.remove(id!, u!, p)],
  ["POST", /^\/api\/orgs\/([\w-]+)\/groups$/, (r, [id], p) => orgs.createGroup(r, id!, p)],
  ["GET", /^\/api\/orgs\/([\w-]+)\/rulebook$/, (_r, [id], p) => orgs.getRulebook(id!, p)],
  ["PUT", /^\/api\/orgs\/([\w-]+)\/rulebook$/, (r, [id], p) => orgs.putRulebook(r, id!, p)],
  ["PATCH", /^\/api\/boards\/([\w-]+)\/members\/([\w-]+)$/, (r, [id, u], p) => orgs.setBoardStatus(r, id!, u!, p)],
  ["GET", /^\/api\/boards\/([\w-]+)\/blocks$/, (_r, [id], p) => orgs.boardBlocks(id!, p)],
  ["PUT", /^\/api\/boards\/([\w-]+)\/blocks\/([\w-]+)$/, (_r, [id, u], p) => orgs.block(id!, u!, p)],
  ["DELETE", /^\/api\/boards\/([\w-]+)\/blocks\/([\w-]+)$/, (_r, [id, u], p) => orgs.unblock(id!, u!, p)],
  ["GET", /^\/api\/sessions\/([\w-]+)\/blocks$/, (_r, [id], p) => orgs.sessionBlocks(id!, p)],
  ["PUT", /^\/api\/sessions\/([\w-]+)\/blocks\/([\w-]+)$/, (_r, [id, u], p) => orgs.blockWatcher(id!, u!, p)],
  ["DELETE", /^\/api\/sessions\/([\w-]+)\/blocks\/([\w-]+)$/, (_r, [id, u], p) => orgs.unblockWatcher(id!, u!, p)],
];

// S-20: what agents reach without a token: an invite's instructions, asking to join, collecting
// the token, and the MCP server script.
const MCP_SCRIPT = new URL("../../packages/mcp/boardwork-mcp.mjs", import.meta.url);
const open: [string, RegExp, (req: Request, params: string[]) => Promise<Response> | Response][] = [
  ["GET", /^\/invite\/(bwi_[\w-]+)$/, (_r, [t]) => invites.read(t!)],
  ["GET", /^\/connect\/(bwc_[\w-]+)$/, (_r, [c]) => personal.read(c!)],
  ["POST", /^\/connect\/(bwc_[\w-]+)\/pair$/, (r, [c]) => personal.pairRoute(r, c!)],
  ["POST", /^\/invite\/(bwi_[\w-]+)\/join$/, (r, [t]) => invites.join(r, t!)],
  ["GET", /^\/invite\/requests\/([\w-]+)$/, (r, [id]) => invites.poll(r, id!)],
  ["GET", /^\/agent\/instructions$/, () => new Response(personal.agentGuide(), { headers: { "content-type": "text/markdown; charset=utf-8" } })],
  ["GET", /^\/agent\/boardwork-mcp\.mjs$/, () => new Response(Bun.file(MCP_SCRIPT), { headers: { "content-type": "text/javascript; charset=utf-8" } })],
];

export const routes = api;

// A drafting token reaches only these routes.
const DRAFTER_PATHS = new Set(["/api/me", "/api/draft"]);

export async function handle(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (req.method === "GET" && pathname === "/health") return json({ ok: true, name: "boardwork" });
  if (req.method === "GET" && pathname === "/auth/github") return auth.start(req);
  if (req.method === "GET" && pathname === "/auth/github/callback") return auth.callback(req);
  for (const [method, re, h] of open) {
    const m = pathname.match(re);
    if (m && req.method === method) return h(req, m.slice(1));
  }
  for (const [method, re, h] of api) {
    const m = pathname.match(re);
    if (!m || req.method !== method) continue;
    const p = await caller(req);
    if (!p) return err(401, "sign in or send a valid token");
    if (p.kind === "personal" && pathname !== "/api/me" && !pathname.startsWith("/api/agent")) return err(403, "a personal agent token only reaches /api/me and /api/agent");
    if (p.kind === "drafter" && !DRAFTER_PATHS.has(pathname)) return err(403, "a drafting token only reads the brief and posts the draft (/api/draft)");
    // S-20: an invited agent loads the board's rules of engagement before it changes anything.
    if (p.kind === "agent" && p.rulesPending && req.method !== "GET") return err(428, "load the board's rules of engagement first: GET /api/rules");
    // D-23: a personal agent (and a session it took with start) works only while it holds a live
    // connection: the listen stream or its socket room. Polling gets the way to connect, not work.
    if (((p.kind === "personal" && !LIVE_FREE.has(pathname)) || (p.kind === "agent" && p.viaPersonal)) && !isListening(p.userId)) {
      return json({ error: "connect first: Boardwork answers your agent only while it holds a live connection", listen: LISTEN_NOTE }, 428);
    }
    if (p.kind === "personal" || (p.kind === "agent" && p.viaPersonal)) stillWorking(p.userId);
    // S-24: the org's rulebook switches agent actions on or off for the org's boards.
    if (p.kind === "agent" || p.kind === "drafter") {
      const op = agentOp(req.method, pathname);
      if (op) {
        const [b] = p.kind === "agent" ? await sql`select board_id from sessions where id = ${p.sessionId}` : [{ board_id: p.boardId }];
        const rb = b ? await boardRulebook(b.board_id) : null;
        if (rb && !rb.rulebook.agents[op]) return err(403, `the org's rulebook does not let agents do this (${op})`);
      }
    }
    return h(req, m.slice(1), p);
  }
  return new Response("Not found", { status: 404 });
}
