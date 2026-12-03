// Session stages (S-31, D-19, D-20). A pending session is in drafting, review or ready. The drafting
// agent asks for review or ready and Boardwork checks the session is complete: acceptance checks,
// steps, and every tool and permission its build needs either available or raised as a question.
// Drafted sessions are unowned until a user clicks Build, or an agent claims a ready one on an auto
// board within the board's agent limit.
import { sql } from "./db";
import { emit } from "./events";
import { setState } from "./sessions";

export const STAGES = ["drafting", "review", "ready"] as const;
export type Stage = (typeof STAGES)[number];
export type Requirement = { kind: "tool" | "permission"; name: string; available: boolean; note?: string };

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function cleanAcceptance(v: unknown): string[] | string {
  if (!Array.isArray(v)) return "acceptance must be a list of checks";
  if (v.length > 50) return "a session has at most 50 acceptance checks";
  return v.map((x) => clean(x, 500)).filter((x) => x.length >= 3);
}

export function cleanRequirements(v: unknown): Requirement[] | string {
  if (!Array.isArray(v)) return "requirements must be a list";
  if (v.length > 50) return "a session has at most 50 requirements";
  const out: Requirement[] = [];
  for (const r of v) {
    const kind = r?.kind === "permission" ? "permission" : r?.kind === "tool" ? "tool" : null;
    if (!kind) return "each requirement's kind is tool or permission";
    const name = clean(r.name, 200);
    if (name.length < 2) return "each requirement needs a name";
    out.push({ kind, name, available: r.available === true, ...(r.note ? { note: clean(r.note, 1000) } : {}) });
  }
  return out;
}

export function cleanSteps(v: unknown): { text: string; done: boolean }[] | string {
  if (!Array.isArray(v)) return "steps must be a list";
  if (v.length > 100) return "a session has at most 100 steps";
  return v.map((x) => ({ text: clean(typeof x === "string" ? x : x?.text, 500), done: typeof x === "object" && x?.done === true })).filter((x) => x.text.length >= 2);
}

// The latest checklist the agent wrote for the session, or its step entries.
export async function stepCount(sessionId: string): Promise<number> {
  const [t] = await sql`select jsonb_array_length(coalesce(data->'items', '[]'))::int as n from timeline_entries where session_id = ${sessionId} and kind = 'todo' order by id desc limit 1`;
  if (t) return t.n;
  const [s] = await sql`select count(*)::int as n from timeline_entries where session_id = ${sessionId} and kind = 'step'`;
  return s.n;
}

export type Readiness = { stage: Stage; state: string; missing: string[]; open_questions: number; unavailable: Requirement[]; build_mode: string; owner: string | null };

export async function readiness(sessionId: string): Promise<Readiness | null> {
  const [s] = await sql`select s.stage, s.state, s.acceptance, s.requirements, s.assignee_id, b.build_mode,
      (select count(*)::int from session_questions q where q.session_id = s.id and q.answer is null) as open
    from sessions s join boards b on b.id = s.board_id where s.id = ${sessionId}`;
  if (!s) return null;
  const missing: string[] = [];
  if (!(s.acceptance as string[]).length) missing.push("acceptance checks");
  if (!(await stepCount(sessionId))) missing.push("steps");
  return { stage: s.stage, state: s.state, missing, open_questions: s.open, unavailable: (s.requirements as Requirement[]).filter((r) => !r.available), build_mode: s.build_mode, owner: s.assignee_id };
}

// Why the session cannot move to this stage, or null.
export function refuseStage(r: Readiness, want: Stage): string | null {
  if (r.state !== "pending") return "only a pending session changes stage";
  if (want === "drafting") return null;
  if (r.missing.length) return `this session still needs ${r.missing.join(" and ")}`;
  const names = r.unavailable.map((u) => `${u.kind} ${u.name}`).join(", ");
  if (want === "review") return r.unavailable.length && !r.open_questions ? `raise each unavailable requirement (${names}) as a question first` : null;
  if (r.open_questions) return "an open question keeps this session in review";
  if (r.unavailable.length) return `not available yet: ${names}`;
  if (r.build_mode === "approval") return "this board requires approval: a complete session waits in review until someone clicks Build";
  return null;
}

async function announce(sessionId: string, actor: string, data: object) {
  const [s] = await sql`select board_id from sessions where id = ${sessionId}`;
  await emit(`session:${sessionId}`, "session.updated", actor, { session: sessionId, ...data });
  await emit(`board:${s.board_id}`, "session.updated", actor, { session: sessionId, ...data });
}

export async function setStage(sessionId: string, want: Stage, actor: string): Promise<{ stage: Stage } | { error: string }> {
  const r = await readiness(sessionId);
  if (!r) return { error: "no such session" };
  const no = refuseStage(r, want);
  if (no) return { error: no };
  if (r.stage !== want) {
    await sql`update sessions set stage = ${want} where id = ${sessionId}`;
    await announce(sessionId, actor, { stage: want });
  }
  return { stage: want };
}

// A question on a drafted session puts it in review (it waits on people).
export async function toReview(sessionId: string, actor: string) {
  const [s] = await sql`update sessions set stage = 'review' where id = ${sessionId} and state = 'pending' and stage = 'ready' returning id`;
  if (s) await announce(sessionId, actor, { stage: "review" });
}

// Why it cannot be built now, or null.
export function refuseBuild(r: Readiness): string | null {
  if (r.state !== "pending") return "this session is already being built";
  if (r.owner) return "this session already has an owner";
  if (r.stage === "drafting") return r.missing.length ? `the drafting agent has not finished it: it still needs ${r.missing.join(" and ")}` : "the drafting agent has not finished it";
  if (r.open_questions) return "answer its open questions first";
  if (r.unavailable.length) return `not available yet: ${r.unavailable.map((u) => `${u.kind} ${u.name}`).join(", ")}`;
  return null;
}

async function take(sessionId: string, userId: string, actor: string) {
  // Only one click or claim wins.
  const [won] = await sql`update sessions set assignee_id = ${userId}, approved_by = ${userId}, approved_at = now()
    where id = ${sessionId} and state = 'pending' and assignee_id is null returning id`;
  if (!won) return false;
  await setState(sessionId, "queued", actor);
  await announce(sessionId, actor, { assignee: userId });
  await (await import("./personal")).sessionAssigned(userId, sessionId, actor);
  return true;
}

// A user clicks Build: they own it and their agent builds it.
export async function build(sessionId: string, userId: string): Promise<{ ok: true } | { error: string; status: number }> {
  const r = await readiness(sessionId);
  if (!r) return { error: "no such session", status: 404 };
  const no = refuseBuild(r);
  if (no) return { error: no, status: 409 };
  return (await take(sessionId, userId, userId)) ? { ok: true } : { error: "someone else took this session first", status: 409 };
}

// How many sessions an agent holds on a board: queued, running or blocked.
export async function held(boardId: string, userId: string): Promise<number> {
  const [h] = await sql`select count(*)::int as n from sessions where board_id = ${boardId} and assignee_id = ${userId} and state in ('queued', 'active', 'blocked')`;
  return h.n;
}

// A personal agent claims a ready session on an auto board, within the board's agent limit.
export async function claim(sessionId: string, userId: string): Promise<{ ok: true } | { error: string; status: number }> {
  const [s] = await sql`select board_id from sessions where id = ${sessionId}`;
  if (!s) return { error: "no such session", status: 404 };
  const [b] = await sql`select build_mode, agent_limit from boards where id = ${s.board_id}`;
  if (b.build_mode !== "auto") return { error: "this board requires approval: a person clicks Build", status: 403 };
  const r = (await readiness(sessionId))!;
  if (r.stage !== "ready") return { error: refuseBuild(r) ?? "this session is not ready", status: 409 };
  const no = refuseBuild(r);
  if (no) return { error: no, status: 409 };
  if ((await held(s.board_id, userId)) >= b.agent_limit) return { error: `you already hold ${b.agent_limit} sessions on this board, its limit; finish one first`, status: 429 };
  return (await take(sessionId, userId, `agent:personal:${userId}`)) ? { ok: true } : { error: "someone else took this session first", status: 409 };
}
