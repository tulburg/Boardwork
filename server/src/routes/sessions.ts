import { boardAccess, sessionAccess } from "../access";
import { sql } from "../db";
import { canWatch, watchersOf } from "../watchers";
import { canCommunicate, canManage, privacyOf } from "../privacy";
import { approve, createSession, dependencyLoops, dependOn, linksOf, move, parentLoops, refuseMove, setDetails, stateLog, TRANSITIONS, withdraw } from "../lifecycle";
import { body, err, json } from "../http";
import { agentsOf, sessionSummary, STATES, type State } from "../sessions";
import { areaRefusal, boardRulebook, creationRefusal, workRefusal } from "../rulebook";
import { sectionsOf } from "../drafting";
import { compareSpecs, editSpec, type Reason, specOf, specVersions } from "../specs";
import type { Principal } from "../tokens";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.kind === "drafter" ? `agent:draft:${p.userId}` : p.userId);

export async function changeState(req: Request, id: string, p: Principal): Promise<Response> {
  const { state } = await body<{ state?: State }>(req);
  if (!state || !STATES.includes(state)) return err(400, `state must be one of ${STATES.join(", ")}`);
  if ((await sessionAccess(p, id)) !== "write") return err(403, "you cannot act in this session");
  // S-24: starting work in a restricted area needs one of the area's groups.
  if (state === "active") {
    const no = await workRefusal(p.userId, id);
    if (no) return err(403, no);
  }
  // S-12: the transitions table, the board's readiness (S-10) and D-6's approval rule.
  const refused = await refuseMove(id, state, { kind: p.kind, userId: p.userId, actor: actorOf(p) });
  if (refused) {
    const [b] = await sql`select b.mode from sessions s join boards b on b.id = s.board_id where s.id = ${id}`;
    return json({ error: refused, mode: b?.mode }, 409);
  }
  return json(await move(id, state, { kind: p.kind, userId: p.userId, actor: actorOf(p) }));
}

// S-12: creating a session on a board. Members and agents working on the board create them.
export async function create(req: Request, boardId: string, p: Principal) {
  if (p.kind === "agent") {
    const [own] = await sql`select board_id from sessions where id = ${p.sessionId}`;
    if (own?.board_id !== boardId || (await boardAccess({ kind: "user", userId: p.userId }, boardId)) !== "write") return err(404, "no such board");
  } else {
    const a = await boardAccess(p, boardId);
    if (a === "none") return err(404, "no such board");
    if (a !== "write") return err(403, "watchers cannot create sessions");
  }
  const f = await body<{ title?: string; description?: string; kind?: "design" | "code"; assignee?: string | null; parent?: string | null; area?: string | null }>(req);
  // S-24: the org's rulebook says who creates sessions and who works in each area. An agent is
  // held to the same rules as its author.
  const rb = await boardRulebook(boardId);
  const [bd] = await sql`select area from boards where id = ${boardId}`;
  const area = f.area ? String(f.area) : (bd?.area ?? null);
  if (f.area && !rb) return err(400, "areas belong to an org's rulebook");
  if (rb) {
    const no = (await creationRefusal(p.userId, boardId, rb)) ?? (await areaRefusal(p.userId, rb.orgId, rb.rulebook, area));
    if (no) return err(403, no);
  }
  const title = String(f.title ?? "").replace(/\s+/g, " ").trim();
  if (title.length < 3) return err(400, "a session needs a clear, complete title");
  if (title.length > 200) return err(413, "the title is too long");
  const kind = f.kind ?? "code";
  if (kind !== "design" && kind !== "code") return err(400, "kind must be design or code");
  const bad = await checkLinks(boardId, f.assignee, f.parent);
  if (bad) return err(400, bad);
  const id = await createSession(boardId, p.userId, { title, description: String(f.description ?? "").trim().slice(0, 20_000), kind, assignee: f.assignee ?? null, parent: f.parent ?? null }, actorOf(p));
  if (f.area) await sql`update sessions set area = ${area} where id = ${id}`;
  return json({ session: await sessionSummary(id) }, 201);
}

async function checkLinks(boardId: string, assignee?: string | null, parent?: string | null): Promise<string | null> {
  if (assignee) {
    const [m] = await sql`select role from board_members where board_id = ${boardId} and user_id = ${assignee}`;
    if (!m || m.role === "watcher") return "the assignee must be an owner or member of the board";
  }
  if (parent) {
    const [s] = await sql`select board_id from sessions where id = ${parent}`;
    if (s?.board_id !== boardId) return "the parent must be a session on the same board";
  }
  return null;
}

export async function update(req: Request, id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  if (access !== "write") return err(403, "you cannot change this session");
  const f = await body<{ title?: string; description?: string; assignee?: string | null; parent?: string | null; section?: string | null }>(req);
  const [s] = await sql`select board_id from sessions where id = ${id}`;
  if (f.section) {
    const [sec] = await sql`select board_id from board_sections where id = ${f.section}`;
    if (sec?.board_id !== s.board_id) return err(400, "the section must be on the same board");
  }
  if (f.title !== undefined) {
    f.title = String(f.title).replace(/\s+/g, " ").trim();
    if (f.title.length < 3 || f.title.length > 200) return err(400, "a session needs a clear, complete title");
  }
  if (f.description !== undefined) f.description = String(f.description).slice(0, 20_000);
  const bad = await checkLinks(s.board_id, f.assignee, f.parent);
  if (bad) return err(400, bad);
  if (f.parent && (f.parent === id || (await parentLoops(id, f.parent)))) return err(409, "that parent would make the session its own ancestor");
  await setDetails(id, f, actorOf(p));
  return one(id, p);
}

export async function depend(id: string, other: string, on: boolean, p: Principal) {
  if ((await sessionAccess(p, id)) !== "write") return err(404, "no such session");
  const [a] = await sql`select board_id from sessions where id = ${id}`;
  const [b] = await sql`select board_id from sessions where id = ${other}`;
  if (!b || b.board_id !== a.board_id) return err(400, "a session depends only on sessions on its own board");
  if (on && (other === id || (await dependencyLoops(id, other)))) return err(409, "that dependency would make a loop");
  await dependOn(id, other, on, actorOf(p));
  return json(await linksOf(id));
}

// D-6: on approval-required boards a user approves a session before their agent can queue it.
export async function approveRoute(id: string, p: Principal, on: boolean) {
  if ((await sessionAccess(p, id)) !== "write") return err(404, "no such session");
  if (p.kind !== "user") return err(403, "people approve sessions for their agents");
  if (!on) return (await withdraw(id, p.userId), one(id, p));
  const r = await approve(id, p.userId);
  return "error" in r ? err(409, r.error!) : one(id, p);
}

// S-31: a user clicks Build on a drafted session: they own it and their agent builds it.
export async function buildRoute(id: string, p: Principal) {
  if ((await sessionAccess(p, id)) !== "write") return err(404, "no such session");
  if (p.kind !== "user") return err(403, "a person clicks Build");
  const r = await (await import("../stages")).build(id, p.userId);
  return "error" in r ? err(r.status, r.error) : one(id, p);
}

export async function states(id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  return json({ states: await stateLog(id) });
}

export async function one(id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  const pv = await privacyOf(id);
  const ws = await watchersOf(id);
  const sum = await sessionSummary(id);
  const [extra] = await sql`select s.assignee_id, s.section_id, (select title from board_sections where id = s.section_id) as section_title, s.approved_by, s.approved_at, b.build_mode, b.mode as board_mode, u.login as assignee, u.name as assignee_name, u.avatar_url as assignee_avatar
    from sessions s join boards b on b.id = s.board_id left join users u on u.id = s.assignee_id where s.id = ${id}`;
  const moves: string[] = [];
  if (access === "write") for (const to of TRANSITIONS[sum.state as State]) if (!(await refuseMove(id, to, { kind: p.kind, userId: p.userId, actor: "" }))) moves.push(to);
  return json({ session: {
    ...extra, ...(await linksOf(id)), moves,
    ...sum, access, agents: await agentsOf(id), privacy: pv!.privacy, privacy_from: pv!.from, can_message: await canCommunicate(p, id), can_manage: await canManage(p, id),
    watchers: ws, watching: ws.some((x) => x.id === p.userId), can_watch: p.kind === "user" && (await canWatch(p.userId, id)),
  } });
}

export async function spec(id: string, p: Principal, v?: string) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  const s = await specOf(id, v ? Number(v) : undefined);
  if (!s) return err(404, "no such version");
  return json({ spec: s, versions: await specVersions(id) });
}

export async function editSpecRoute(req: Request, id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  if (access !== "write") return err(403, "you cannot edit this session's spec");
  const { markdown, reason, note } = await body<{ markdown?: string; reason?: Reason; note?: string }>(req);
  const md = String(markdown ?? "");
  if (!md.trim()) return err(400, "the spec cannot be empty");
  if (md.length > 200_000) return err(413, "the spec is too long");
  const r = await editSpec(id, { markdown: md, reason, note: String(note ?? "").slice(0, 500), authorId: p.userId, byAgent: p.kind === "agent", actor: actorOf(p) });
  if ("error" in r) return err(400, r.error);
  return json({ ...r, spec: await specOf(id, r.version), versions: await specVersions(id) }, r.created ? 201 : 200);
}

export async function diff(req: Request, id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  const q = new URL(req.url).searchParams;
  const from = Number(q.get("from")), to = Number(q.get("to"));
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < 1) return err(400, "compare two versions: ?from=1&to=2");
  const d = await compareSpecs(id, from, to);
  return d ? json(d) : err(404, "no such version");
}

// A board's sessions, blocked first, with how many questions each has open (S-17).
export async function ofBoard(id: string, p: Principal) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  // S-15: everything a board card shows. Steps come from the timeline (the latest todo list, or the
  // step entries); the open question is the oldest unanswered one.
  const rows = await sql`select s.id, s.title, s.description, s.state, s.stage, s.acceptance, s.requirements, s.assignee_id as owner_id,
      o.login as owner, o.name as owner_name, o.avatar_url as owner_avatar, s.kind, s.created_at, s.started_at, s.approved_at,
      u.login as author, u.name as author_name, u.avatar_url as author_avatar, s.author_id, s.section_id, s.parent_id,
      (select count(*)::int from session_questions q where q.session_id = s.id and q.answer is null) as open_questions,
      coalesce((select array_agg(d.depends_on order by d.depends_on) from session_dependencies d where d.session_id = s.id), '{}') as depends_on,
      (select json_build_object('text', q.text, 'target', q.target) from session_questions q where q.session_id = s.id and q.answer is null order by q.created_at limit 1) as question,
      coalesce((select json_agg(json_build_object('id', q.id, 'text', q.text, 'target', q.target, 'decision', q.decision, 'kind', q.kind, 'options', q.options, 'suggested', q.suggested) order by q.created_at)
        from session_questions q where q.session_id = s.id and q.answer is null), '[]') as questions,
      (select data->'items' from timeline_entries where session_id = s.id and kind = 'todo' order by id desc limit 1) as todo,
      coalesce((select json_agg(json_build_object('text', body, 'done', (data->>'done')::boolean, 'at', created_at) order by id)
        from timeline_entries where session_id = s.id and kind = 'step'), '[]') as step_entries,
      coalesce((select json_agg(json_build_object('id', w.id, 'login', w.login, 'name', w.name, 'avatar_url', w.avatar_url) order by sw.created_at)
        from session_watchers sw join users w on w.id = sw.user_id where sw.session_id = s.id), '[]') as watchers,
      (select max(created_at) from timeline_entries where session_id = s.id) as last_activity,
      s.branch, s.diff_added, s.diff_removed, s.pr_url, s.pr_number,
      (select pa.name from personal_agents pa where pa.user_id = s.assignee_id) as owner_agent_name
    from sessions s join users u on u.id = s.author_id left join users o on o.id = s.assignee_id where s.board_id = ${id}
    order by (s.state = 'blocked') desc, s.created_at`;
  for (const r of rows) {
    // S-21: who works each session: its author (above) and its running agents.
    r.agents = await agentsOf(r.id);
    // D-24: each acceptance check's latest verification, and its screenshot.
    r.verifications = await (await import("../verifications")).verificationsOf(r.id);
    // A built session waits for its owner's agent: the card says whether it is listening.
    r.owner_agent = r.owner_agent_name ? { name: r.owner_agent_name, listening: (await import("../personal")).isListening(r.owner_id) } : null;
    delete r.owner_agent_name;
    const todo = Array.isArray(r.todo) ? r.todo : null;
    r.steps = todo ? todo.map((t: any) => ({ text: String(t.text ?? ""), done: !!t.done })) : r.step_entries.map((t: any) => ({ text: t.text, done: t.done !== false }));
    delete r.todo;
    delete r.step_entries;
  }
  return json({ sessions: rows, sections: await sectionsOf(id) });
}
