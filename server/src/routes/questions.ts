// Routes for S-17: asking and answering the questions that block a session.
import { sessionAccess } from "../access";
import { sql } from "../db";
import { body, err, json } from "../http";
import { canCommunicate } from "../privacy";
import { answer, ask, cleanShape, questionById, questionsOf, TARGETS, type Target } from "../questions";
import type { Principal } from "../tokens";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.userId);

// Only the agent working the session blocks it with a question.
export async function create(req: Request, id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  if (p.kind !== "agent") return err(403, "the session's agent asks questions; people send messages");
  // S-21: an agent reads other sessions on its board but asks only in its own.
  if (access !== "write") return err(403, "an agent asks questions only in its own session");
  const { text, target, decision, design, kind, options, suggested } = await body<{ text?: string; target?: Target; decision?: boolean; design?: boolean; kind?: string; options?: string[]; suggested?: number }>(req);
  const shape = cleanShape({ kind, options, suggested });
  if (typeof shape === "string") return err(400, shape);
  const t = String(text ?? "").trim();
  if (!t) return err(400, "a question needs text");
  if (t.length > 4000) return err(413, "the question is too long");
  const to = target ?? "author";
  if (!TARGETS.includes(to)) return err(400, `target must be one of ${TARGETS.join(", ")}`);
  const [s] = await sql`select state from sessions where id = ${id}`;
  if (s.state === "pending" || s.state === "completed") return err(409, `a ${s.state} session cannot block`);
  return json({ question: await ask(id, { text: t, target: to, decision: decision !== false, userId: p.userId, actor: actorOf(p), design: design ? {} : null, shape }) }, 201);
}

export async function list(id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  const qs = await questionsOf(id);
  const talk = await canCommunicate(p, id);
  return json({ questions: qs.map((q) => ({ ...q, can_answer: q.answer == null && p.kind === "user" && (!q.decision || talk) })) });
}

// Decision questions need access to the session; other blockers are open to every viewer.
export async function answerRoute(req: Request, qid: string, p: Principal) {
  const q = await questionById(qid);
  const access = q ? await sessionAccess(p, q.session_id) : "none";
  if (!q || access === "none") return err(404, "no such question");
  if (p.kind !== "user") return err(403, "people answer questions");
  // Answering a decision is talking to the agent, so S-18's privacy applies to it.
  if (q.decision && !(await canCommunicate(p, q.session_id))) return err(403, "only people with access to this session answer its decisions");
  if (q.answer != null) return err(409, "this question is already answered");
  // D-21: a choice question takes one option, a multi question one or more, each with an optional note.
  const b = await body<{ answer?: string; choices?: number[] }>(req);
  const note = String(b.answer ?? "").trim();
  if (note.length > 4000) return err(413, "the answer is too long");
  let a = note, choices: number[] | null = null;
  if (q.kind === "choice" || q.kind === "multi") {
    const opts: string[] = q.options ?? [];
    choices = [...new Set((Array.isArray(b.choices) ? b.choices : []).map(Number))].sort((x, y) => x - y);
    if (choices.some((c) => !Number.isInteger(c) || c < 0 || c >= opts.length)) return err(400, "choices must be indexes of the question's options");
    if (!choices.length) return err(400, q.kind === "choice" ? "pick one option" : "pick at least one option");
    if (q.kind === "choice" && choices.length > 1) return err(400, "pick one option");
    a = choices.map((c) => opts[c]).join("; ") + (note ? `. ${note}` : "");
  } else if (!a) return err(400, "an answer needs text");
  const [u] = await sql`select login from users where id = ${p.userId}`;
  const r = await answer(q, a, { id: p.userId, login: u.login }, choices);
  return r ? json(r) : err(409, "this question is already answered");
}
