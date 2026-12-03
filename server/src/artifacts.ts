// A session's artifacts (S-25): the files its agent generates (uploaded to the session), the
// designs it posts on the timeline, and output files or documents it records in context.md as
// links. The artifacts viewer lists them and previews common types.
import { sql } from "./db";

export type ArtifactKind = "design" | "image" | "video" | "audio" | "markdown" | "code" | "text" | "pdf" | "file" | "link";
export type Artifact = { id: string; kind: ArtifactKind; title: string; type: string; size: number | null; url: string; at: string; by_agent: boolean };

const CODE = /\.(ts|tsx|js|jsx|mjs|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|cs|php|sh|sql|css|scss|html|xml|yaml|yml|toml|json|vue|svelte)$/i;
const TEXT = /\.(txt|log|csv|tsv|ini|env\.example)$/i;

// Tells an artifact's kind from its content type and name.
export function kindOf(type: string, name: string): ArtifactKind {
  if (/^image\//.test(type)) return "image";
  if (/^video\//.test(type)) return "video";
  if (/^audio\//.test(type)) return "audio";
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  if (type === "text/markdown" || /\.(md|markdown)$/i.test(name)) return "markdown";
  if (CODE.test(name) || type === "application/json") return "code";
  if (/^text\//.test(type) || TEXT.test(name)) return "text";
  return "file";
}

const iso = (d: any) => new Date(d).toISOString();
const isHttp = (u: string) => /^https?:\/\//i.test(u);

export async function artifactsOf(sessionId: string): Promise<Artifact[]> {
  const [files, designs, links] = await Promise.all([
    sql`select u.id, u.name, u.type, u.size::int, u.created_at, (u.owner_id is not null and exists (select 1 from session_context c where c.session_id = ${sessionId} and c.ref = '/api/uploads/' || u.id and c.actor like 'agent:%')) as by_agent
        from uploads u where u.session_id = ${sessionId}`,
    sql`select id::text, body, data, by_agent, created_at from timeline_entries where session_id = ${sessionId} and kind = 'design'`,
    sql`select id::text, kind, text, ref, actor, created_at from session_context where session_id = ${sessionId} and kind in ('output', 'document') and ref ~* '^https?://'`,
  ]);
  const [canvas] = await sql`select count(*)::int as n, max(updated_at) as at from design_frames where session_id = ${sessionId}`;
  const out: Artifact[] = [
    // S-26: the session's design canvas, when it has frames.
    ...(canvas.n ? [{ id: "canvas", kind: "design" as const, title: "Design canvas", type: "", size: null, url: `/session/${sessionId}/design`, at: iso(canvas.at), by_agent: true }] : []),
    ...files.map((u: any): Artifact => ({ id: u.id, kind: kindOf(u.type, u.name), title: u.name, type: u.type, size: u.size, url: `/api/uploads/${u.id}`, at: iso(u.created_at), by_agent: u.by_agent })),
    ...designs.filter((d: any) => isHttp(String(d.data?.url ?? ""))).map((d: any): Artifact => ({ id: `tl_${d.id}`, kind: "design", title: d.data?.title || d.body || "Design", type: "", size: null, url: d.data.url, at: iso(d.created_at), by_agent: d.by_agent })),
    ...links.map((c: any): Artifact => {
      const name = c.ref.split(/[?#]/)[0].split("/").pop() || c.ref;
      const k = kindOf("", name);
      return { id: `ctx_${c.id}`, kind: k === "file" ? "link" : k, title: c.text.split("\n")[0].slice(0, 200), type: "", size: null, url: c.ref, at: iso(c.created_at), by_agent: c.actor.startsWith("agent:") };
    }),
  ];
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
