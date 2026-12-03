// Drafting a board (S-22). The agent that receives a board's brief creates its sections (by
// feature or area, D-3) and every necessary and anticipated session in one draft: titles,
// descriptions, spec.md files, parents and dependencies. Questions the brief leaves open block the
// sessions they concern. Sessions then follow the board's build setting. An agent working a session
// can split it: the new sessions become its children and the split goes on its timeline.
import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { emit } from "./events";
import { createSession } from "./lifecycle";
import { ask, cleanShape, type Shape, TARGETS, type Target } from "./questions";
import { editSpec } from "./specs";
import { cleanAcceptance, cleanRequirements, cleanSteps, setStage, STAGES, type Stage } from "./stages";
import { addEntry } from "./timeline";

export type DraftQuestion = { text: string; target?: Target; decision?: boolean; kind?: "text" | "choice" | "multi"; options?: string[]; suggested?: number };
export type DraftSession = {
  key?: string; title: string; description?: string; spec?: string; kind?: "design" | "code";
  section?: string | null; parent?: string | null; depends_on?: string[]; questions?: DraftQuestion[];
  // S-31: what a complete session carries, and the stage the agent asks for.
  acceptance?: string[]; steps?: (string | { text: string; done?: boolean })[]; requirements?: { kind: "tool" | "permission"; name: string; available: boolean; note?: string }[]; stage?: Stage;
};
export type StageResult = { id: string; key?: string; title: string; stage: Stage; refused?: string };
export type Draft = { sections?: { key?: string; title: string }[]; sessions?: DraftSession[]; done?: boolean };

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const sectionId = () => `sec_${randomBytes(6).toString("base64url")}`;

export async function sectionsOf(boardId: string) {
  return sql`select id, title, position from board_sections where board_id = ${boardId} order by position, created_at`;
}

export async function addSection(boardId: string, title: string, actor: string) {
  const id = sectionId();
  await sql`insert into board_sections (id, board_id, title, position)
    values (${id}, ${boardId}, ${title}, (select coalesce(max(position), -1) + 1 from board_sections where board_id = ${boardId}))`;
  await emit(`board:${boardId}`, "board.sections", actor, { sections: await sectionsOf(boardId) });
  return id;
}

export async function changeSection(id: string, f: { title?: string; position?: number }, actor: string) {
  const [s] = await sql`update board_sections set title = coalesce(${f.title ?? null}, title), position = coalesce(${f.position ?? null}::int, position)
    where id = ${id} returning board_id`;
  await emit(`board:${s.board_id}`, "board.sections", actor, { sections: await sectionsOf(s.board_id) });
}

// Its sessions stay on the board, outside any section.
export async function removeSection(id: string, actor: string) {
  const [s] = await sql`delete from board_sections where id = ${id} returning board_id`;
  await emit(`board:${s.board_id}`, "board.sections", actor, { sections: await sectionsOf(s.board_id) });
}

// Checks a whole draft before anything is written. References (section, parent, depends_on) name a
// key from this draft or an existing id on the board. Returns an error message, or null.
export async function checkDraft(boardId: string, d: Draft): Promise<string | null> {
  const sections = d.sections ?? [], sessions = d.sessions ?? [];
  if (!Array.isArray(sections) || !Array.isArray(sessions)) return "sections and sessions must be lists";
  if (sections.length > 50) return "a draft has at most 50 sections";
  if (sessions.length > 200) return "a draft has at most 200 sessions";
  const sectionKeys = new Set<string>(), sessionKeys = new Set<string>();
  for (const s of sections) {
    if (clean(s?.title, 100).length < 2) return "every section needs a title";
    if (s.key) { if (sectionKeys.has(s.key)) return `section key ${s.key} is used twice`; sectionKeys.add(s.key); }
  }
  for (const s of sessions) {
    if (clean(s?.title, 200).length < 3) return "every session needs a clear, complete title";
    if (String(s.title).length > 200) return "a session title is too long";
    if (s.kind && s.kind !== "design" && s.kind !== "code") return "kind must be design or code";
    if (s.key) { if (sessionKeys.has(s.key)) return `session key ${s.key} is used twice`; sessionKeys.add(s.key); }
    for (const [k, f] of [["acceptance", cleanAcceptance], ["steps", cleanSteps], ["requirements", cleanRequirements]] as const) {
      const v = (s as any)[k];
      if (v !== undefined && typeof (f as (x: unknown) => unknown)(v) === "string") return `"${s.title}": ${(f as (x: unknown) => string)(v)}`;
    }
    if (s.stage !== undefined && !STAGES.includes(s.stage)) return `stage must be one of ${STAGES.join(", ")}`;
    for (const q of s.questions ?? []) {
      if (clean(q?.text, 4000).length < 3) return `a question on "${s.title}" has no text`;
      if (q.target && !TARGETS.includes(q.target)) return `question target must be one of ${TARGETS.join(", ")}`;
      const sh = cleanShape(q);
      if (typeof sh === "string") return `"${s.title}": ${sh}`;
    }
  }
  const existingSections = new Set((await sectionsOf(boardId)).map((r: any) => r.id));
  const existingSessions = new Set((await sql`select id from sessions where board_id = ${boardId}`).map((r: any) => r.id));
  for (const s of sessions) {
    if (s.section && !sectionKeys.has(s.section) && !existingSections.has(s.section)) return `no section ${s.section} on this board`;
    for (const ref of [s.parent, ...(s.depends_on ?? [])]) {
      if (ref && !sessionKeys.has(ref) && !existingSessions.has(ref)) return `no session ${ref} on this board`;
    }
    if (s.key && (s.parent === s.key || s.depends_on?.includes(s.key))) return `"${s.title}" cannot be its own parent or dependency`;
  }
  // Existing sessions cannot point at new ones, so loops can only run through this draft's keys.
  const loops = (edges: (s: DraftSession) => string[]) => {
    const by = new Map(sessions.filter((s) => s.key).map((s) => [s.key!, s]));
    const seen = new Set<string>(), path = new Set<string>();
    const visit = (k: string): boolean => {
      if (path.has(k)) return true;
      if (seen.has(k)) return false;
      seen.add(k); path.add(k);
      const hit = edges(by.get(k)!).some((n) => by.has(n) && visit(n));
      path.delete(k);
      return hit;
    };
    return [...by.keys()].some(visit);
  };
  if (loops((s) => (s.parent ? [s.parent] : []))) return "the parents in this draft make a loop";
  if (loops((s) => s.depends_on ?? [])) return "the dependencies in this draft make a loop";
  return null;
}

// Writes a checked draft. Returns the ids made for each key.
export async function applyDraft(boardId: string, userId: string, d: Draft, actor: string) {
  const sections: Record<string, string> = {}, sessions: Record<string, string> = {};
  for (const s of d.sections ?? []) {
    const id = await addSection(boardId, clean(s.title, 100), actor);
    if (s.key) sections[s.key] = id;
  }
  const ref = (map: Record<string, string>, r?: string | null) => (r ? map[r] ?? r : null);
  const made: [DraftSession, string][] = [];
  for (const s of d.sessions ?? []) {
    const id = await createSession(boardId, userId, { title: clean(s.title, 200), description: String(s.description ?? "").trim().slice(0, 20_000), kind: s.kind ?? "code", section: ref(sections, s.section) }, actor);
    if (s.key) sessions[s.key] = id;
    made.push([s, id]);
  }
  for (const [s, id] of made) {
    const parent = ref(sessions, s.parent);
    if (parent) await sql`update sessions set parent_id = ${parent} where id = ${id}`;
    for (const dep of s.depends_on ?? []) await sql`insert into session_dependencies (session_id, depends_on) values (${id}, ${ref(sessions, dep)}) on conflict do nothing`;
    if (s.spec?.trim()) await editSpec(id, { markdown: s.spec.slice(0, 100_000), authorId: userId, byAgent: true, actor });
  }
  const stages: StageResult[] = [];
  for (const [s, id] of made) {
    await complete(id, s, userId, actor);
    for (const q of s.questions ?? []) await ask(id, { text: clean(q.text, 4000), target: q.target ?? "author", decision: q.decision !== false, userId, actor, shape: cleanShape(q) as Shape });
    stages.push({ id, key: s.key, title: clean(s.title, 200), ...(await stageTo(id, s.stage, actor)) });
  }
  if (made.length) await emit(`board:${boardId}`, "session.updated", actor, { drafted: made.map(([, id]) => id) });
  return { sections, sessions, stages };
}

// S-31: writes a session's acceptance checks, requirements and checklist (as the agent's todo list).
export async function complete(id: string, s: Pick<DraftSession, "acceptance" | "steps" | "requirements">, userId: string, actor: string) {
  if (s.acceptance !== undefined) await sql`update sessions set acceptance = (${{ v: cleanAcceptance(s.acceptance) }}::jsonb)->'v' where id = ${id}`;
  if (s.requirements !== undefined) await sql`update sessions set requirements = (${{ v: cleanRequirements(s.requirements) }}::jsonb)->'v' where id = ${id}`;
  if (s.steps !== undefined) {
    const items = cleanSteps(s.steps) as { text: string; done: boolean }[];
    await addEntry(id, { kind: "todo", body: "Checklist", data: { items }, authorId: userId, byAgent: true, actor });
  }
}

// Asks for the stage; a refusal leaves the session where it was and says why.
export async function stageTo(id: string, want: Stage | undefined, actor: string): Promise<{ stage: Stage; refused?: string }> {
  const [cur] = await sql`select stage from sessions where id = ${id}`;
  if (!want) return { stage: cur.stage };
  const r = await setStage(id, want, actor);
  return "error" in r ? { stage: cur.stage, refused: r.error } : { stage: r.stage };
}

export async function setDraftState(boardId: string, state: "drafting" | "drafted", actor: string) {
  const [b] = await sql`update boards set draft_state = ${state}, updated_at = now() where id = ${boardId} and draft_state <> ${state} returning id`;
  if (b) await emit(`board:${boardId}`, "board.brief", actor, { draft_state: state });
}

// Splits a session into children under it, in its section, and records the split on its timeline.
export async function split(sessionId: string, parts: DraftSession[], note: string, by: { userId: string; byAgent: boolean; actor: string }) {
  const [s] = await sql`select board_id, section_id from sessions where id = ${sessionId}`;
  const children: { id: string; title: string }[] = [];
  for (const part of parts) {
    const title = clean(part.title, 200);
    const id = await createSession(s.board_id, by.userId, { title, description: String(part.description ?? "").trim().slice(0, 20_000), kind: part.kind ?? "code", parent: sessionId, section: s.section_id }, by.actor);
    if (part.spec?.trim()) await editSpec(id, { markdown: part.spec.slice(0, 100_000), authorId: by.userId, byAgent: by.byAgent, actor: by.actor });
    children.push({ id, title });
  }
  const entry = await addEntry(sessionId, {
    kind: "split", body: note || `Split into ${children.length} ${children.length === 1 ? "session" : "sessions"}.`,
    data: { children }, authorId: by.userId, byAgent: by.byAgent, actor: by.actor,
  });
  await emit(`session:${sessionId}`, "session.updated", by.actor, { session: sessionId, children: children.map((c) => c.id) });
  return { children, entry };
}
