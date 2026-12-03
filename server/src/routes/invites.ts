// Routes for agent invite links (S-20). The /invite/* routes are for agents and need no sign-in:
// the link, the request's secret and the author's approval are what let an agent in.
import { boardAccess, boardRole, sessionAccess } from "../access";
import { sql } from "../db";
import { body, err, json } from "../http";
import * as inv from "../invites";
import { agentsAllowed } from "../orgs";
import { workRefusal } from "../rulebook";
import type { Principal } from "../tokens";

const userOnly = (p: Principal) => (p.kind === "user" ? null : err(403, "only a signed-in person manages agent invites"));
const expiryOf = (e: unknown): inv.Expiry | null => (e == null ? "7d" : typeof e === "string" && e in inv.EXPIRIES ? (e as inv.Expiry) : null);

export async function createForSession(req: Request, id: string, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  if (access !== "write") return err(403, "you cannot invite agents to this session");
  const [s] = await sql`select board_id, state from sessions where id = ${id}`;
  if (s.state === "completed") return err(409, "the session is completed");
  if (!(await agentsAllowed(p.userId, s.board_id))) return err(403, "your role in this board's org does not run agents");
  const area = await workRefusal(p.userId, id);
  if (area) return err(403, area);
  const b = await body<{ expires?: string; label?: string }>(req);
  const expires = expiryOf(b.expires);
  if (!expires) return err(400, `expires must be one of ${Object.keys(inv.EXPIRIES).join(", ")}`);
  return json(await inv.createInvite({ boardId: s.board_id, sessionId: id, actor: p.userId, expires, label: String(b.label ?? "") }), 201);
}

export async function createForBoard(req: Request, id: string, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const access = await boardAccess(p, id);
  if (access === "none") return err(404, "no such board");
  if (access !== "write") return err(403, "you cannot invite agents to this board");
  if (!(await agentsAllowed(p.userId, id))) return err(403, "your role in this board's org does not run agents");
  const b = await body<{ expires?: string; label?: string }>(req);
  const expires = expiryOf(b.expires);
  if (!expires) return err(400, `expires must be one of ${Object.keys(inv.EXPIRIES).join(", ")}`);
  return json(await inv.createInvite({ boardId: id, sessionId: null, actor: p.userId, expires, label: String(b.label ?? "") }), 201);
}

export async function listForSession(id: string, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  return json({ invites: await inv.invitesOf({ sessionId: id }) });
}

export async function listForBoard(id: string, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  return json({ invites: await inv.invitesOf({ boardId: id }) });
}

// The invite's author or the board's owner revokes it.
export async function revoke(id: string, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const i = await inv.inviteById(id);
  if (!i || !(await boardRole(p.userId, i.board_id))) return err(404, "no such invite");
  if (i.created_by !== p.userId && (await boardRole(p.userId, i.board_id)) !== "owner") return err(403, "only the invite's author or the board's owner revokes it");
  return (await inv.revokeInvite(id)) ? json({ revoked: id }) : err(404, "the invite is already revoked");
}

// For agents: the instructions, the join request, and collecting the token.
export async function read(token: string) {
  const i = await inv.liveInvite(token);
  if (!i) return inv.notValid();
  return new Response(inv.instructions(token, i), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" } });
}

export async function join(req: Request, token: string) {
  const { agent } = await body<{ agent?: string }>(req);
  const r = await inv.requestJoin(token, String(agent ?? ""));
  if (!r) return inv.notValid();
  if ("error" in r) return err(429, r.error!);
  return json(r, 201);
}

export async function poll(req: Request, id: string) {
  const auth = req.headers.get("authorization");
  const s = auth?.startsWith("Bearer ") ? auth.slice(7) : "";
  const r = s ? await inv.collect(id, s) : null;
  return r ? json(r, 200, { "cache-control": "no-store" } as Record<string, string>) : err(404, "no such request");
}

// For the invite's author: pending requests, one request, approve and deny.
export async function pending(p: Principal) {
  return userOnly(p) ?? json({ requests: await inv.pendingFor(p.userId) });
}

async function mine(id: string, p: Principal) {
  const r = await inv.requestById(id);
  if (!r || p.kind !== "user" || r.created_by !== p.userId) return null;
  return r;
}

export async function one(id: string, p: Principal) {
  const r = await mine(id, p);
  if (!r) return err(404, "no such request");
  // A board invite's author picks the session: the board's open sessions they can act in.
  const sessions = r.invite_session ? [] : await sql`select id, title, state from sessions where board_id = ${r.board_id} and state <> 'completed' order by created_at`;
  return json({ request: inv.publicRequest(r), sessions });
}

export async function approve(req: Request, id: string, p: Principal) {
  const r = await mine(id, p);
  if (!r) return err(404, "no such request");
  if (r.status !== "pending") return err(409, `the request is already ${r.status === "delivered" ? "approved" : r.status}`);
  if (r.revoked_at || (r.expires_at && new Date(r.expires_at) <= new Date())) return err(410, "the invite link was revoked or expired");
  const { session_id } = await body<{ session_id?: string }>(req);
  const sid = r.invite_session ?? (session_id ? String(session_id) : null);
  if (!sid) return err(400, "pick the session the agent works in (session_id)");
  const [s] = await sql`select board_id, state from sessions where id = ${sid}`;
  if (!s || s.board_id !== r.board_id) return err(400, "the session is not on this board");
  if (s.state === "completed") return err(409, "the session is completed");
  // The agent acts for the approver, so the approver must be able to act in the session now.
  if ((await sessionAccess(p, sid)) !== "write") return err(403, "you cannot act in this session");
  if (!(await agentsAllowed(p.userId, s.board_id))) return err(403, "your role in this board's org does not run agents");
  const area = await workRefusal(p.userId, sid);
  if (area) return err(403, area);
  if (!(await inv.decide(id, true, p.userId, sid))) return err(409, "the request was already decided");
  return json({ request: inv.publicRequest(await inv.requestById(id)) });
}

export async function deny(id: string, p: Principal) {
  const r = await mine(id, p);
  if (!r) return err(404, "no such request");
  if (!(await inv.decide(id, false, p.userId, null))) return err(409, "the request was already decided");
  return json({ request: inv.publicRequest(await inv.requestById(id)) });
}

// The rules of engagement: an agent reads its board's, which unlocks its changes.
// S-15: every session agent hears how to put its branch, diff size, pull request and model on the card.
export const REPORT_WORK = `## Report your work

The session's card shows the model you run on, your branch with its diff size, and your pull request.
Send them with \`PUT /api/sessions/<id>/work\` and \`{"model", "branch", "added", "removed", "pr_url"}\`
(the report_work tool): the model when you start, the branch when you create it, the diff size when
you push, and the pull request when you open it. Each field is optional; null clears it.

## Verify and show the work

Before you complete the session, verify every acceptance check and show the finished work in
screenshots. For each check: run or open what it names, take a screenshot of the result, upload it
(\`POST /api/sessions/<id>/artifacts?name=<file>.png\`, the image as the body), then record
\`POST /api/sessions/<id>/verifications\` with \`{"check": <index>, "passed", "how", "screenshot": "<upload id>"}\`
(the verify_check tool). \`how\` says what you ran or looked at. Boardwork refuses to complete the
session until every check has a passing verification and at least one has a screenshot.
`;

export async function myRules(p: Principal) {
  if (p.kind !== "agent") return err(400, "people read a board's rules at /api/boards/<id>/rules");
  const [s] = await sql`select board_id from sessions where id = ${p.sessionId}`;
  if (!s) return err(404, "no such session");
  if (p.tokenId) await inv.markRulesLoaded(p.tokenId);
  const r = await inv.rulesOf(s.board_id);
  return new Response(r.markdown.trimEnd() + "\n\n" + REPORT_WORK, { headers: { "content-type": "text/markdown; charset=utf-8" } });
}

export async function boardRules(id: string, p: Principal) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  return json({ rules: await inv.rulesOf(id), default: inv.DEFAULT_RULES });
}

export async function setBoardRules(req: Request, id: string, p: Principal) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  if (p.kind !== "user" || (await boardRole(p.userId, id)) !== "owner") return err(403, "only the board's owner changes its rules");
  if ((await inv.rulesOf(id)).source === "org") return err(409, "this board follows its org's rulebook; a superadmin changes the rules there");
  const { markdown } = await body<{ markdown?: string | null }>(req);
  if (markdown !== null && typeof markdown !== "string") return err(400, "markdown must be text, or null for the default rules");
  const m = markdown == null ? null : markdown.trim();
  if (m !== null && !m) return err(400, "the rules cannot be empty; send null for the default rules");
  if (m && m.length > 20_000) return err(413, "the rules are too long");
  return json({ rules: await inv.setRules(id, m) });
}
