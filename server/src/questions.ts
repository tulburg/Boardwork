// Blocked sessions and questions (S-17). An agent blocks its session with a question to the
// session's author, its supervisor (the board's owner) or its watchers. Decision questions can
// only be answered by users with access to the session; other blockers are open to all viewers.
// Answering puts the answer on the timeline and in context.md; answering the last open question
// returns the session to the state it had before it blocked.
import { randomBytes } from "node:crypto";
import { record } from "./context";
import { sql } from "./db";
import { emit } from "./events";
import { setState, type State } from "./sessions";
import { notifyAll } from "./notifications";
import { addEntry, updateEntryData } from "./timeline";
import { watchersOf } from "./watchers";

export const TARGETS = ["author", "supervisor", "watchers"] as const;
export type Target = (typeof TARGETS)[number];

// D-21: open text, one choice, or several choices, answered on the session card.
export const KINDS = ["text", "choice", "multi"] as const;
export type Kind = (typeof KINDS)[number];
export type Shape = { kind: Kind; options: string[]; suggested: number | null };

// Checks what an asker sent: a kind, its options, and the suggested option. Returns an error or the shape.
export function cleanShape(q: { kind?: unknown; options?: unknown; suggested?: unknown }): Shape | string {
  const kind = (q.kind ?? (Array.isArray(q.options) && q.options.length ? "choice" : "text")) as Kind;
  if (!KINDS.includes(kind)) return `question kind must be one of ${KINDS.join(", ")}`;
  if (kind === "text") return { kind, options: [], suggested: null };
  if (!Array.isArray(q.options)) return "a choice question needs options";
  const options = q.options.map((o) => String(o ?? "").replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean);
  if (options.length < 2 || options.length > 10) return "a choice question needs 2 to 10 options";
  if (new Set(options).size !== options.length) return "a choice question's options must differ";
  const suggested = q.suggested == null ? null : Number(q.suggested);
  if (suggested !== null && !(Number.isInteger(suggested) && suggested >= 0 && suggested < options.length)) return "suggested must be the index of one of the options";
  return { kind, options, suggested };
}

export type Question = { id: string; session_id: string; entry_id: string; target: Target; decision: boolean; text: string; kind: Kind; options: string[]; suggested: number | null; choices: number[] | null; answer: string | null; answered_by: string | null; answered_at: string | null; created_at: string };
const shape = (q: any): Question => ({
  id: q.id, session_id: q.session_id, entry_id: String(q.entry_id), target: q.target, decision: q.decision, text: q.text,
  kind: q.kind ?? "text", options: q.options ?? [], suggested: q.suggested ?? null, choices: q.choices ?? null,
  answer: q.answer, answered_by: q.answered_login ?? null, answered_at: q.answered_at, created_at: q.created_at,
});

export async function questionsOf(sessionId: string): Promise<Question[]> {
  const rows = await sql`select q.*, u.login as answered_login from session_questions q left join users u on u.id = q.answered_by
    where q.session_id = ${sessionId} order by q.created_at`;
  return rows.map(shape);
}

// A design question (S-26) links to the canvas and, for an approval, to the version asked about.
export async function ask(sessionId: string, a: { text: string; target: Target; decision: boolean; userId: string; actor: string; design?: { version?: string | null } | null; shape?: Shape }) {
  const sh = a.shape ?? { kind: "text" as Kind, options: [], suggested: null };
  const id = `q_${randomBytes(9).toString("base64url")}`;
  const [s] = await sql`select state from sessions where id = ${sessionId}`;
  // While already blocked, keep the state from before the first open question.
  const [open] = await sql`select previous_state from session_questions where session_id = ${sessionId} and answer is null order by created_at limit 1`;
  const previous: State = open?.previous_state ?? (s.state === "blocked" ? "active" : s.state);
  const entry = await addEntry(sessionId, {
    kind: "question", body: a.text, authorId: a.userId, byAgent: true, actor: a.actor,
    data: { question_id: id, target: a.target, decision: a.decision, kind: sh.kind, options: sh.options, suggested: sh.suggested, answer: null, answered_by: null, ...(a.design ? { design: { url: `/session/${sessionId}/design`, version: a.design.version ?? null } } : {}) },
  });
  await sql`insert into session_questions (id, session_id, entry_id, target, decision, text, asked_by, previous_state, design, design_version, kind, options, suggested)
            values (${id}, ${sessionId}, ${entry.id}::bigint, ${a.target}, ${a.decision}, ${a.text}, ${a.userId}, ${previous}, ${!!a.design}, ${a.design?.version ?? null},
              ${sh.kind}, (${{ v: sh.options }}::jsonb)->'v', ${sh.suggested})`;
  // S-31: a question on a drafted session puts it in review; it stays pending.
  if (s.state === "pending") await (await import("./stages")).toReview(sessionId, a.actor);
  else if (s.state !== "blocked") await setState(sessionId, "blocked", a.actor);
  // S-28: the people the question is for hear about it.
  const [info] = await sql`select s.title, s.author_id, b.owner_id from sessions s join boards b on b.id = s.board_id where s.id = ${sessionId}`;
  const to = a.target === "author" ? [info.author_id] : a.target === "supervisor" ? [info.owner_id] : (await watchersOf(sessionId)).map((w) => w.id);
  await notifyAll(to, { sessionId, kind: "question", actor: a.actor, title: `${info.title} is blocked on a question for you`, body: a.text.slice(0, 300), url: `/session/${sessionId}` });
  const [q] = await questionsOf(sessionId).then((l) => l.filter((x) => x.id === id));
  await emit(`session:${sessionId}`, "question", a.actor, { question: q, state: "blocked" });
  await emit(`board:${(await sql`select board_id from sessions where id = ${sessionId}`)[0].board_id}`, "session.updated", a.actor, { session: sessionId, question: id });
  return q!;
}

export async function questionById(id: string) {
  const [q] = await sql`select * from session_questions where id = ${id}`;
  return q ?? null;
}

export async function answer(q: any, text: string, user: { id: string; login: string }, choices: number[] | null = null) {
  const done = await sql.begin(async (tx) => {
    const [u] = await tx`update session_questions set answer = ${text}, answered_by = ${user.id}, answered_at = now(),
                           choices = case when ${choices === null} then null else (${{ v: choices ?? [] }}::jsonb)->'v' end
                         where id = ${q.id} and answer is null returning id`;
    if (!u) return null;
    const [left] = await tx`select count(*)::int as n from session_questions where session_id = ${q.session_id} and answer is null`;
    return { open: left.n as number };
  });
  if (!done) return null;
  // A design approval answered without approving leaves that version a draft.
  if (q.design_version) await sql`update design_versions set state = 'draft' where id = ${q.design_version} and state = 'pending'`;
  await updateEntryData(q.session_id, String(q.entry_id), { answer: text, answered_by: user.login, choices }, user.id);
  if (q.decision) await record(q.session_id, "decision", `${one(q.text)} Answer: ${one(text)} (@${user.login})`, "", user.id);
  else await record(q.session_id, "state", `Unblocked by @${user.login}: ${one(text)}`, "", user.id);
  let state: string = "blocked";
  if (done.open === 0) {
    const [s] = await sql`select state from sessions where id = ${q.session_id}`;
    if (s.state === "blocked") state = (await setState(q.session_id, q.previous_state as State, user.id))!.state;
    else state = s.state;
  }
  const [out] = (await questionsOf(q.session_id)).filter((x) => x.id === q.id);
  await emit(`session:${q.session_id}`, "question", user.id, { question: out, state, open: done.open });
  await emit(`board:${(await sql`select board_id from sessions where id = ${q.session_id}`)[0].board_id}`, "session.updated", user.id, { session: q.session_id, answered: q.id });
  await (await import("./personal")).draftNews(q.session_id, user.id);
  return { question: out!, state, open: done.open };
}

const one = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();
