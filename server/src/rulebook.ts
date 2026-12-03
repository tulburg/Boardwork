// The org rulebook (S-24). It says how sessions are created and who creates them, the modes new
// boards start in, which areas of a project belong to which groups, what agents may do, how
// commits and pull requests are made, and the rules of engagement agents load before acting.
// Boards in the org inherit it; only a superadmin (rules.edit) changes it. Every rule that applies
// to a person applies to their agents, because agents are checked as their author.
import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { DEFAULT_RULES } from "./invites";

export const AGENT_OPS = {
  report: "Post reports, steps, decisions and replies to the timeline",
  ask: "Ask questions that block a session",
  chat: "Send chat messages",
  create_sessions: "Create sessions",
  split: "Split sessions",
  edit_spec: "Edit specs",
  change_state: "Change a session's state",
  upload: "Add artifacts and uploads",
  design: "Change designs",
  draft: "Draft a board's sessions from its brief",
} as const;
export type AgentOp = keyof typeof AGENT_OPS;

export const SESSION_CREATORS = { members: "The board's owner and members", owners: "Only the board's owner", admins: "Only the org's admins and superadmins" } as const;
export type SessionCreators = keyof typeof SESSION_CREATORS;

export type Area = { id: string; name: string; description: string; groups: string[] };
export type Rulebook = {
  engagement: string;
  areas: Area[];
  agents: Record<AgentOp, boolean>;
  defaults: { build_mode: "approval" | "auto"; board_mode: "design" | "review" | "build" };
  sessions: { create: SessionCreators };
  git: { branch_prefix: string; commits: string; pull_requests: string };
};

export const DEFAULT_RULEBOOK: Rulebook = {
  engagement: DEFAULT_RULES,
  areas: [],
  agents: Object.fromEntries(Object.keys(AGENT_OPS).map((k) => [k, true])) as Record<AgentOp, boolean>,
  defaults: { build_mode: "approval", board_mode: "design" },
  sessions: { create: "members" },
  git: {
    branch_prefix: "boardwork/",
    commits: "Small commits, each with one purpose. The message says what changed and why, and names the session.",
    pull_requests: "One pull request per session. Its description links the session and lists the acceptance checks it meets. Never merge your own pull request.",
  },
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : null);

// Checks a rulebook sent by a superadmin. Returns the cleaned rulebook, or what is wrong.
export async function validate(orgId: string, input: any): Promise<{ rulebook: Rulebook } | { error: string }> {
  if (!input || typeof input !== "object") return { error: "send the rulebook as an object" };
  const engagement = str(input.engagement, 20_000);
  if (!engagement) return { error: "the rules of engagement cannot be empty" };
  if (!Array.isArray(input.areas) || input.areas.length > 50) return { error: "areas must be a list of at most 50" };
  const groups = new Set((await sql`select id from user_groups where org_id = ${orgId}`).map((g: any) => g.id));
  const areas: Area[] = [];
  for (const a of input.areas) {
    const name = str(a?.name, 80);
    if (!name) return { error: "every area needs a name" };
    const gs = Array.isArray(a.groups) ? [...new Set(a.groups.map(String))] as string[] : [];
    const unknown = gs.filter((g) => !groups.has(g));
    if (unknown.length) return { error: `area "${name}" names groups that are not in this org` };
    const id = str(a.id, 40) && /^area_[\w-]+$/.test(a.id) ? a.id : `area_${randomBytes(6).toString("base64url")}`;
    if (areas.some((x) => x.id === id || x.name.toLowerCase() === name.toLowerCase())) return { error: `two areas share the name or id "${name}"` };
    areas.push({ id, name, description: str(a.description, 500) ?? "", groups: gs });
  }
  const agents = { ...DEFAULT_RULEBOOK.agents };
  for (const k of Object.keys(AGENT_OPS) as AgentOp[]) if (typeof input.agents?.[k] === "boolean") agents[k] = input.agents[k];
  const build_mode = input.defaults?.build_mode ?? "approval";
  const board_mode = input.defaults?.board_mode ?? "design";
  if (!["approval", "auto"].includes(build_mode)) return { error: "defaults.build_mode must be approval or auto" };
  if (!["design", "review", "build"].includes(board_mode)) return { error: "defaults.board_mode must be design, review or build" };
  const create = input.sessions?.create ?? "members";
  if (!(create in SESSION_CREATORS)) return { error: `sessions.create must be one of ${Object.keys(SESSION_CREATORS).join(", ")}` };
  const git = {
    branch_prefix: str(input.git?.branch_prefix, 60) ?? "",
    commits: str(input.git?.commits, 10_000) ?? "",
    pull_requests: str(input.git?.pull_requests, 10_000) ?? "",
  };
  return { rulebook: { engagement, areas, agents, defaults: { build_mode, board_mode }, sessions: { create }, git } };
}

export async function rulebookOf(orgId: string): Promise<{ rulebook: Rulebook; version: number; updated_by: string | null; updated_at: string | null }> {
  const [r] = await sql`select r.version, r.rules, r.updated_at, u.login from org_rulebooks r join users u on u.id = r.updated_by
    where r.org_id = ${orgId} order by r.version desc limit 1`;
  if (!r) return { rulebook: DEFAULT_RULEBOOK, version: 0, updated_by: null, updated_at: null };
  return { rulebook: { ...DEFAULT_RULEBOOK, ...r.rules }, version: r.version, updated_by: r.login, updated_at: new Date(r.updated_at).toISOString() };
}

export async function saveRulebook(orgId: string, rulebook: Rulebook, by: string) {
  await sql`insert into org_rulebooks (org_id, version, rules, updated_by)
    values (${orgId}, (select coalesce(max(version), 0) + 1 from org_rulebooks where org_id = ${orgId}), ${rulebook}, ${by})`;
  return rulebookOf(orgId);
}

// The rulebook a board follows: its org's, or none for a personal board.
export async function boardRulebook(boardId: string): Promise<{ orgId: string; rulebook: Rulebook } | null> {
  const [b] = await sql`select org_id from boards where id = ${boardId}`;
  if (!b?.org_id) return null;
  return { orgId: b.org_id, rulebook: (await rulebookOf(b.org_id)).rulebook };
}

// Areas: someone may work in an area when they are in one of its groups. An area with no groups is
// open to everyone in the org.
export async function areaRefusal(userId: string, orgId: string, rulebook: Rulebook, areaId: string | null): Promise<string | null> {
  if (!areaId) return null;
  const area = rulebook.areas.find((a) => a.id === areaId);
  if (!area) return "no such area in the org's rulebook";
  if (!area.groups.length) return null;
  const [m] = await sql`select 1 from user_group_members gm join user_groups g on g.id = gm.group_id
    where gm.user_id = ${userId} and g.org_id = ${orgId} and gm.group_id in ${sql(area.groups)}`;
  return m ? null : `the org's rulebook restricts the area "${area.name}" to its groups`;
}

// The area a session works in: its own, or its board's.
export async function sessionArea(sessionId: string): Promise<{ boardId: string; area: string | null } | null> {
  const [s] = await sql`select s.board_id, coalesce(s.area, b.area) as area from sessions s join boards b on b.id = s.board_id where s.id = ${sessionId}`;
  return s ? { boardId: s.board_id, area: s.area } : null;
}

// May this person (or their agent) work in this session? Checks the area of the session's board.
export async function workRefusal(userId: string, sessionId: string): Promise<string | null> {
  const s = await sessionArea(sessionId);
  if (!s) return null;
  const rb = await boardRulebook(s.boardId);
  return rb ? areaRefusal(userId, rb.orgId, rb.rulebook, s.area) : null;
}

// Who may create sessions on an org's board (the person, or the author of an agent).
export async function creationRefusal(userId: string, boardId: string, rb: { orgId: string; rulebook: Rulebook }): Promise<string | null> {
  const rule = rb.rulebook.sessions.create;
  if (rule === "members") return null;
  if (rule === "owners") {
    const [o] = await sql`select 1 from board_members where board_id = ${boardId} and user_id = ${userId} and role = 'owner'`;
    return o ? null : "the org's rulebook lets only the board's owner create sessions";
  }
  const { can } = await import("./orgs");
  return (await can(userId, rb.orgId, "members.manage")) ? null : "the org's rulebook lets only admins create sessions";
}

// What an agent does through a route, for the rulebook's agent operations.
export function agentOp(method: string, path: string): AgentOp | null {
  if (method === "GET") return null;
  if (/^\/api\/sessions\/[\w-]+\/timeline$/.test(path)) return "report";
  if (/^\/api\/sessions\/[\w-]+\/questions$/.test(path)) return "ask";
  if (/^\/api\/sessions\/[\w-]+\/chat$/.test(path)) return "chat";
  if (/^\/api\/boards\/[\w-]+\/sessions$/.test(path)) return "create_sessions";
  if (/^\/api\/sessions\/[\w-]+\/split$/.test(path)) return "split";
  if (/^\/api\/sessions\/[\w-]+\/spec$/.test(path)) return "edit_spec";
  if (/^\/api\/sessions\/[\w-]+\/state$/.test(path)) return "change_state";
  if (/^\/api\/sessions\/[\w-]+\/artifacts$/.test(path) || path === "/api/uploads") return "upload";
  if (/^\/api\/sessions\/[\w-]+\/design\//.test(path) || /^\/api\/design-(notes|versions)\//.test(path)) return "design";
  if (path === "/api/draft") return "draft";
  return null;
}

// What an agent on an org's board loads before acting: the rules of engagement, then the
// rulebook's other rules for agents.
export function agentRulesMarkdown(rb: Rulebook): string {
  const out = [rb.engagement.trim(), "", "## What agents may do on this org's boards", ""];
  for (const [k, label] of Object.entries(AGENT_OPS)) out.push(`- ${label}: ${rb.agents[k as AgentOp] ? "allowed" : "not allowed"}`);
  if (rb.git.branch_prefix || rb.git.commits || rb.git.pull_requests) {
    out.push("", "## Commits and pull requests", "");
    if (rb.git.branch_prefix) out.push(`- Branch names start with \`${rb.git.branch_prefix}\`.`);
    if (rb.git.commits) out.push("", "### Commits", "", rb.git.commits);
    if (rb.git.pull_requests) out.push("", "### Pull requests", "", rb.git.pull_requests);
  }
  if (rb.areas.length) {
    out.push("", "## Restricted areas", "", "Work in these areas only when your author is in one of the area's groups:", "");
    for (const a of rb.areas) out.push(`- ${a.name}${a.description ? `: ${a.description}` : ""}`);
  }
  return out.join("\n") + "\n";
}
