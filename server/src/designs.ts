// A session's design canvas (S-26). The agent puts variants and pages (HTML frames) on one canvas.
// Each batch of changes people ask for is a review: they pin notes on frames and comment, the agent
// replies and makes the changes, then commits the review, which clears its notes and records it as
// done. Versions snapshot the frames; approved versions are kept and can be compared. Asking for
// approval snapshots a version and blocks the session with a design question.
import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { emit } from "./events";
import { answer, ask } from "./questions";
import { addEntry } from "./timeline";

const rid = (p: string) => `${p}_${randomBytes(8).toString("base64url")}`;
const iso = (d: any) => (d ? new Date(d).toISOString() : null);

export type FrameInput = { name: string; kind: "variant" | "page"; html: string; width?: number; height?: number };
export type Note = { id: string; frame_id: string | null; x: number | null; y: number | null; body: string; by_agent: boolean; login: string; created_at: string; replies: Note[] };

async function announce(sessionId: string, actor: string, what: string) {
  await emit(`session:${sessionId}`, "session.design", actor, { session: sessionId, what });
}

export async function framesOf(sessionId: string) {
  return sql`select id, name, kind, html, width, height, position, updated_at from design_frames where session_id = ${sessionId}
    order by (kind = 'page'), position, name`;
}

async function notesOf(reviewId: string): Promise<Note[]> {
  const rows = await sql`select n.id, n.frame_id, n.x, n.y, n.body, n.by_agent, n.reply_to, n.created_at, u.login
    from design_notes n join users u on u.id = n.author_id where n.review_id = ${reviewId} order by n.created_at, n.id`;
  type Row = Note & { reply_to: string | null };
  const all: Row[] = rows.map((r: any) => ({ id: r.id, frame_id: r.frame_id, x: r.x, y: r.y, body: r.body, by_agent: r.by_agent, login: r.login, created_at: iso(r.created_at)!, reply_to: r.reply_to, replies: [] as Note[] }));
  const by = new Map<string, Row>(all.map((n) => [n.id, n]));
  const top: Row[] = [];
  for (const n of all) (n.reply_to && by.has(n.reply_to) ? by.get(n.reply_to)!.replies : top).push(n);
  return top.map(({ reply_to, ...n }: any) => ({ ...n, replies: n.replies.map(({ reply_to: _r, ...x }: any) => x) }));
}

export async function designOf(sessionId: string) {
  const [frames, versions, [open], done] = await Promise.all([
    framesOf(sessionId),
    sql`select v.id, v.version, v.label, v.state, v.created_at, v.approved_at, u.login as approved_by, jsonb_array_length(v.frames)::int as frames
        from design_versions v left join users u on u.id = v.approved_by where v.session_id = ${sessionId} order by v.version desc`,
    sql`select id, number, created_at from design_reviews where session_id = ${sessionId} and state = 'open'`,
    sql`select number, notes_count, summary, done_at from design_reviews where session_id = ${sessionId} and state = 'done' order by number desc`,
  ]);
  return {
    frames: frames.map((f: any) => ({ ...f, updated_at: iso(f.updated_at) })),
    versions: versions.map((v: any) => ({ ...v, created_at: iso(v.created_at), approved_at: iso(v.approved_at) })),
    review: open ? { id: open.id, number: open.number, created_at: iso(open.created_at), notes: await notesOf(open.id) } : null,
    reviews: done.map((r: any) => ({ ...r, done_at: iso(r.done_at) })),
  };
}

// Adds a frame, or replaces the one with the same name.
export async function putFrame(sessionId: string, f: FrameInput, actor: string) {
  const [r] = await sql`insert into design_frames (id, session_id, name, kind, html, width, height, position)
    values (${rid("frm")}, ${sessionId}, ${f.name}, ${f.kind}, ${f.html}, ${f.width ?? 1280}, ${f.height ?? 800},
      (select coalesce(max(position), -1) + 1 from design_frames where session_id = ${sessionId} and kind = ${f.kind}))
    on conflict (session_id, name) do update set kind = excluded.kind, html = excluded.html, width = excluded.width, height = excluded.height, updated_at = now()
    returning id`;
  await announce(sessionId, actor, "frames");
  return r.id as string;
}

export async function removeFrame(sessionId: string, id: string, actor: string) {
  const r = await sql`delete from design_frames where id = ${id} and session_id = ${sessionId} returning id`;
  if (r.length) await announce(sessionId, actor, "frames");
  return r.length > 0;
}

// Pins a note on a frame (x and y are fractions of its width and height). The first note of a
// batch opens a review.
export async function addNote(sessionId: string, n: { frame: string | null; x: number | null; y: number | null; body: string }, by: { userId: string; byAgent: boolean; actor: string }) {
  let [open] = await sql`select id from design_reviews where session_id = ${sessionId} and state = 'open'`;
  if (!open) {
    [open] = await sql`insert into design_reviews (id, session_id, number, opened_by)
      values (${rid("rev")}, ${sessionId}, (select coalesce(max(number), 0) + 1 from design_reviews where session_id = ${sessionId}), ${by.userId})
      on conflict (session_id) where state = 'open' do update set state = 'open' returning id`;
  }
  const id = rid("note");
  await sql`insert into design_notes (id, review_id, frame_id, x, y, body, author_id, by_agent) values (${id}, ${open.id}, ${n.frame}, ${n.x}, ${n.y}, ${n.body}, ${by.userId}, ${by.byAgent})`;
  await announce(sessionId, by.actor, "review");
  return id;
}

export async function noteSession(noteId: string) {
  const [n] = await sql`select r.session_id, n.reply_to, r.state from design_notes n join design_reviews r on r.id = n.review_id where n.id = ${noteId}`;
  return n ?? null;
}

export async function reply(noteId: string, body: string, by: { userId: string; byAgent: boolean; actor: string }) {
  const [n] = await sql`select n.review_id, coalesce(n.reply_to, n.id) as thread, r.session_id from design_notes n join design_reviews r on r.id = n.review_id where n.id = ${noteId}`;
  const id = rid("note");
  await sql`insert into design_notes (id, review_id, body, author_id, by_agent, reply_to) values (${id}, ${n.review_id}, ${body}, ${by.userId}, ${by.byAgent}, ${n.thread})`;
  await announce(n.session_id, by.actor, "review");
  return id;
}

// The agent has made and committed a review's changes: its notes are cleared, and the review is
// recorded as done, with a report on the timeline.
export async function commitReview(sessionId: string, summary: string, by: { userId: string; actor: string }) {
  const [open] = await sql`select id, number from design_reviews where session_id = ${sessionId} and state = 'open'`;
  if (!open) return null;
  const [{ n }] = await sql`select count(*)::int as n from design_notes where review_id = ${open.id} and reply_to is null`;
  await sql.begin(async (tx) => {
    await tx`delete from design_notes where review_id = ${open.id}`;
    await tx`update design_reviews set state = 'done', notes_count = ${n}, summary = ${summary}, done_at = now() where id = ${open.id}`;
  });
  await addEntry(sessionId, {
    kind: "report", body: `Design review ${open.number} done: ${n} ${n === 1 ? "note" : "notes"} addressed.${summary ? `\n\n${summary}` : ""}`,
    data: { design_review: open.number, notes: n }, authorId: by.userId, byAgent: true, actor: by.actor,
  });
  await announce(sessionId, by.actor, "review");
  return { number: open.number as number, notes: n as number };
}

// Snapshots the frames as a new version. Earlier drafts are dropped; approved versions (and one
// awaiting approval) are kept.
export async function snapshot(sessionId: string, label: string, state: "draft" | "pending", actor: string) {
  const frames = (await framesOf(sessionId)).map((f: any) => ({ name: f.name, kind: f.kind, html: f.html, width: f.width, height: f.height }));
  if (!frames.length) return null;
  // Numbers keep counting past dropped drafts.
  const [{ n }] = await sql`select coalesce(max(version), 0)::int + 1 as n from design_versions where session_id = ${sessionId}`;
  await sql`delete from design_versions where session_id = ${sessionId} and state = 'draft'`;
  const id = rid("dv");
  const [v] = await sql`insert into design_versions (id, session_id, version, label, frames, state)
    values (${id}, ${sessionId}, ${n}, ${label}, ${frames}, ${state}) returning id, version`;
  await announce(sessionId, actor, "versions");
  return { id: v.id as string, version: v.version as number };
}

export async function versionById(id: string) {
  const [v] = await sql`select id, session_id, version, label, state, frames from design_versions where id = ${id}`;
  return v ?? null;
}

// Frame by frame, by name: what each version has and whether it changed.
export async function compare(a: any, b: any) {
  const fa = new Map<string, any>(a.frames.map((f: any) => [f.name, f])), fb = new Map<string, any>(b.frames.map((f: any) => [f.name, f]));
  const names = [...new Set([...fa.keys(), ...fb.keys()])];
  return names.map((name) => {
    const x = fa.get(name), y = fb.get(name);
    return { name, kind: (y ?? x).kind, a: x?.html ?? null, b: y?.html ?? null, changed: !x || !y || x.html !== y.html };
  });
}

// Snapshots a version and asks for its approval. The question blocks the session until answered.
export async function requestApproval(sessionId: string, text: string, label: string, by: { userId: string; actor: string }) {
  const v = await snapshot(sessionId, label, "pending", by.actor);
  if (!v) return null;
  const q = await ask(sessionId, { text: text || `Approve design version ${v.version}?`, target: "author", decision: true, userId: by.userId, actor: by.actor, design: { version: v.id } });
  return { version: v, question: q };
}

// Approving a version answers the question that asked for it.
export async function approveVersion(v: any, user: { id: string; login: string }) {
  await sql`update design_versions set state = 'approved', approved_by = ${user.id}, approved_at = now() where id = ${v.id}`;
  const [q] = await sql`select * from session_questions where design_version = ${v.id} and answer is null`;
  const r = q ? await answer(q, `Approved design version ${v.version}.`, user) : null;
  await announce(v.session_id, user.id, "versions");
  return r;
}
