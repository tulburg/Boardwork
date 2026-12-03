// A session's context.md (S-14): a point-by-point history of why the session exists, what was
// built and where it stands, so any agent or person can pick it up. It is built from entries
// recorded as the session works, listed in a fixed order: files edited, decisions made, attached
// documents, output files and the current state.
import { sql } from "./db";
import { emit } from "./events";

export const KINDS = ["file", "decision", "document", "output", "state"] as const;
export type Kind = (typeof KINDS)[number];
export type Entry = { id: string; kind: Kind; text: string; ref: string; actor: string; created_at: string };

const SECTIONS: [Kind, string][] = [["file", "Files edited"], ["decision", "Decisions"], ["document", "Attached documents"], ["output", "Output files"]];

export async function record(sessionId: string, kind: Kind, text: string, ref: string, actor: string) {
  const [e] = await sql`insert into session_context (session_id, kind, text, ref, actor) values (${sessionId}, ${kind}, ${text}, ${ref}, ${actor})
                        returning id::text, kind, text, ref, actor, created_at`;
  await emit(`session:${sessionId}`, "session.context", actor, { session: sessionId, kind, id: e.id });
  return e as Entry;
}

export async function entriesOf(sessionId: string): Promise<Entry[]> {
  return (await sql`select id::text, kind, text, ref, actor, created_at from session_context where session_id = ${sessionId} order by session_context.id`) as Entry[];
}

const one = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

// A file edited more than once is listed once, at its first edit, with every reason in order.
export function contextMarkdown(session: { id: string; title: string; description: string; state: string }, entries: Entry[]): string {
  const out = [`# Context: ${session.title}`, "", `Session ${session.id}.${session.description ? ` ${one(session.description)}` : ""}`];
  for (const [kind, title] of SECTIONS) {
    const list = entries.filter((e) => e.kind === kind);
    out.push("", `## ${title}`, "");
    if (!list.length) { out.push("None yet."); continue; }
    if (kind === "file") {
      const byPath = new Map<string, string[]>();
      for (const e of list) {
        const path = e.ref || e.text;
        const why = e.ref ? one(e.text) : "";
        if (!byPath.has(path)) byPath.set(path, []);
        if (why) byPath.get(path)!.push(why);
      }
      for (const [path, why] of byPath) out.push(`- \`${path}\`${why.length ? `: ${why.join("; ")}` : ""}`);
    } else {
      for (const e of list) out.push(`- ${one(e.text)}${e.ref ? ` (${e.ref})` : ""}`);
    }
  }
  const state = entries.filter((e) => e.kind === "state").at(-1);
  out.push("", "## Current state", "", `State: ${session.state}.${state ? ` ${one(state.text)}` : ""}`, "");
  return out.join("\n");
}

export async function contextOf(sessionId: string) {
  const [s] = await sql`select id, title, description, state from sessions where id = ${sessionId}`;
  if (!s) return null;
  const entries = await entriesOf(sessionId);
  return { markdown: contextMarkdown(s, entries), entries };
}
