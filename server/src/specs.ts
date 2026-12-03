// A session's spec.md (S-13). Before build starts the draft is edited in place (version 1 stays
// version 1). From the first time the session goes active, every change is a new version with who
// made it and why: a redirect (what the session is about changes) or an update (it is refined).
import { sql } from "./db";
import { diffLines } from "./diff";
import { emit } from "./events";

export type Reason = "redirect" | "update";
export const REASONS: Reason[] = ["redirect", "update"];

export async function specOf(sessionId: string, version?: number) {
  const [s] = version
    ? await sql`select s.version, s.markdown, s.reason, s.note, s.by_agent, s.created_at, u.login as author from session_specs s join users u on u.id = s.author_id where s.session_id = ${sessionId} and s.version = ${version}`
    : await sql`select s.version, s.markdown, s.reason, s.note, s.by_agent, s.created_at, u.login as author from session_specs s join users u on u.id = s.author_id where s.session_id = ${sessionId} order by s.version desc limit 1`;
  return s ?? null;
}

export async function specVersions(sessionId: string) {
  return sql`select s.version, s.reason, s.note, s.by_agent, s.created_at, u.login as author
    from session_specs s join users u on u.id = s.author_id where s.session_id = ${sessionId} order by s.version desc`;
}

export type Edit = { markdown: string; reason?: Reason; note?: string; authorId: string; byAgent: boolean; actor: string };

export async function editSpec(sessionId: string, e: Edit): Promise<{ error: string } | { version: number; created: boolean }> {
  const r = await sql.begin(async (tx) => {
    const [s] = await tx`select started_at from sessions where id = ${sessionId} for update`;
    const [latest] = await tx`select version, markdown from session_specs where session_id = ${sessionId} order by version desc limit 1`;
    if (!s.started_at) {
      await tx`update session_specs set markdown = ${e.markdown}, author_id = ${e.authorId}, by_agent = ${e.byAgent}, note = ${e.note ?? ""}, created_at = now()
               where session_id = ${sessionId} and version = ${latest.version}`;
      return { version: latest.version as number, created: false };
    }
    if (!e.reason || !REASONS.includes(e.reason)) return { error: "build has started: say why the spec changes (redirect or update)" };
    if (latest.markdown === e.markdown) return { error: "the spec is unchanged" };
    const version = latest.version + 1;
    await tx`insert into session_specs (session_id, version, markdown, author_id, by_agent, reason, note)
             values (${sessionId}, ${version}, ${e.markdown}, ${e.authorId}, ${e.byAgent}, ${e.reason}, ${e.note ?? ""})`;
    return { version, created: true };
  });
  if (!("error" in r)) await emit(`session:${sessionId}`, "session.spec", e.actor, { session: sessionId, version: r.version, reason: e.reason ?? "draft" });
  return r;
}

export async function compareSpecs(sessionId: string, from: number, to: number) {
  const [a, b] = await Promise.all([specOf(sessionId, from), specOf(sessionId, to)]);
  if (!a || !b) return null;
  const lines = diffLines(a.markdown, b.markdown);
  return { from, to, added: lines.filter((l) => l.op === "+").length, removed: lines.filter((l) => l.op === "-").length, lines };
}
