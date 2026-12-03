// S-26 routes: the design canvas, its review sessions and versions.
import { sessionAccess } from "../access";
import { sql } from "../db";
import { addNote, approveVersion, commitReview, compare, designOf, type FrameInput, noteSession, putFrame, removeFrame, reply, requestApproval, snapshot, versionById } from "../designs";
import { body, err, json } from "../http";
import { canCommunicate } from "../privacy";
import type { Principal } from "../tokens";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.userId);
const by = (p: Principal) => ({ userId: p.userId, byAgent: p.kind === "agent", actor: actorOf(p) });
const MAX_HTML = 1_000_000;

async function gate(p: Principal, id: string, need: "read" | "write") {
  const a = await sessionAccess(p, id);
  if (a === "none") return err(404, "no such session");
  if (need === "write" && a !== "write") return err(403, "you cannot change this session's design");
  return null;
}

export async function get(id: string, p: Principal) {
  return (await gate(p, id, "read")) ?? json(await designOf(id));
}

export async function putFrameRoute(req: Request, id: string, p: Principal) {
  const no = await gate(p, id, "write");
  if (no) return no;
  const f = await body<Partial<FrameInput>>(req);
  const name = String(f.name ?? "").replace(/\s+/g, " ").trim();
  if (!name || name.length > 100) return err(400, "a frame needs a name");
  if (f.kind !== "variant" && f.kind !== "page") return err(400, "kind must be variant or page");
  const html = String(f.html ?? "");
  if (!html.trim()) return err(400, "a frame needs html");
  if (html.length > MAX_HTML) return err(413, "a frame's html is limited to 1 MB");
  const dim = (v: unknown, d: number) => (Number.isInteger(v) && (v as number) >= 200 && (v as number) <= 4000 ? (v as number) : d);
  const frame = await putFrame(id, { name, kind: f.kind, html, width: dim(f.width, 1280), height: dim(f.height, 800) }, actorOf(p));
  return json({ frame, ...(await designOf(id)) }, 201);
}

export async function deleteFrame(id: string, frame: string, p: Principal) {
  const no = await gate(p, id, "write");
  if (no) return no;
  return (await removeFrame(id, frame, actorOf(p))) ? json(await designOf(id)) : err(404, "no such frame");
}

// People pin notes; that is talking to the agent, so S-18's privacy applies.
export async function note(req: Request, id: string, p: Principal) {
  const no = await gate(p, id, "read");
  if (no) return no;
  if (p.kind !== "user") return err(403, "people pin notes; the agent replies to them");
  if (!(await canCommunicate(p, id))) return err(403, "you cannot comment on this session's design");
  const n = await body<{ frame?: string | null; x?: number; y?: number; body?: string }>(req);
  const text = String(n.body ?? "").trim();
  if (!text) return err(400, "a note needs text");
  if (text.length > 4000) return err(413, "the note is too long");
  if (n.frame) {
    const [f] = await sql`select 1 from design_frames where id = ${n.frame} and session_id = ${id}`;
    if (!f) return err(400, "no such frame in this session");
  }
  const frac = (v: unknown) => (typeof v === "number" && v >= 0 && v <= 1 ? v : null);
  const x = n.frame ? frac(n.x) : null, y = n.frame ? frac(n.y) : null;
  const noteId = await addNote(id, { frame: n.frame ?? null, x, y, body: text }, by(p));
  return json({ note: noteId, ...(await designOf(id)) }, 201);
}

export async function replyRoute(req: Request, noteId: string, p: Principal) {
  const n = await noteSession(noteId);
  if (!n || (await sessionAccess(p, n.session_id)) === "none") return err(404, "no such note");
  if (p.kind === "agent" ? (await sessionAccess(p, n.session_id)) !== "write" : !(await canCommunicate(p, n.session_id))) return err(403, "you cannot reply here");
  const text = String((await body<{ body?: string }>(req)).body ?? "").trim();
  if (!text) return err(400, "a reply needs text");
  if (text.length > 4000) return err(413, "the reply is too long");
  await reply(noteId, text, by(p));
  return json(await designOf(n.session_id), 201);
}

// The agent has committed the review's changes.
export async function commit(req: Request, id: string, p: Principal) {
  const no = await gate(p, id, "write");
  if (no) return no;
  if (p.kind !== "agent") return err(403, "the session's agent commits a review once its changes are in");
  const { summary } = await body<{ summary?: string }>(req);
  const r = await commitReview(id, String(summary ?? "").trim().slice(0, 4000), by(p));
  return r ? json({ ...(await designOf(id)), committed: r }) : err(409, "there is no open review");
}

export async function version(req: Request, id: string, p: Principal) {
  const no = await gate(p, id, "write");
  if (no) return no;
  const { label } = await body<{ label?: string }>(req);
  const v = await snapshot(id, String(label ?? "").trim().slice(0, 200), "draft", actorOf(p));
  return v ? json({ version: v, ...(await designOf(id)) }, 201) : err(409, "the canvas is empty");
}

export async function oneVersion(vid: string, p: Principal) {
  const v = await versionById(vid);
  if (!v || (await sessionAccess(p, v.session_id)) === "none") return err(404, "no such version");
  return json({ version: v });
}

export async function compareRoute(a: string, b: string, p: Principal) {
  const [x, y] = [await versionById(a), await versionById(b)];
  if (!x || !y || x.session_id !== y.session_id || (await sessionAccess(p, x.session_id)) === "none") return err(404, "no such versions");
  return json({ from: { id: x.id, version: x.version }, to: { id: y.id, version: y.version }, frames: await compare(x, y) });
}

// The agent asks for approval: a version is kept and a design question blocks the session.
export async function approval(req: Request, id: string, p: Principal) {
  const no = await gate(p, id, "write");
  if (no) return no;
  if (p.kind !== "agent") return err(403, "the session's agent asks for design approval");
  const [s] = await sql`select state from sessions where id = ${id}`;
  if (s.state === "pending" || s.state === "completed") return err(409, `a ${s.state} session cannot block`);
  const { text, label } = await body<{ text?: string; label?: string }>(req);
  const r = await requestApproval(id, String(text ?? "").trim().slice(0, 4000), String(label ?? "").trim().slice(0, 200), by(p));
  return r ? json(r, 201) : err(409, "the canvas is empty");
}

// Approving is a decision, so it needs the right to talk to the session's agent.
export async function approve(vid: string, p: Principal) {
  const v = await versionById(vid);
  if (!v || (await sessionAccess(p, v.session_id)) === "none") return err(404, "no such version");
  if (p.kind !== "user") return err(403, "people approve designs");
  if (!(await canCommunicate(p, v.session_id))) return err(403, "you cannot approve this session's design");
  if (v.state === "approved") return err(409, "this version is already approved");
  const [u] = await sql`select id, login from users where id = ${p.userId}`;
  const r = await approveVersion(v, u);
  return json({ approved: v.id, state: r?.state ?? null, ...(await designOf(v.session_id)) });
}
