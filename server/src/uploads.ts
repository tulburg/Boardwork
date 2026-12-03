// Uploaded files (S-8): attachments on briefs and, later, messages. Stored on disk under
// BOARDWORK_DATA (default .data); readable by the uploader and by members of the board the file
// is attached to.
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "./db";

export const MAX_UPLOAD = 25 * 1024 * 1024;
const dir = () => join(process.env.BOARDWORK_DATA ?? ".data", "uploads");
export const uploadPath = (id: string) => join(dir(), id);

export type Upload = { id: string; owner_id: string; board_id: string | null; session_id?: string | null; name: string; type: string; size: number; created_at?: string };

export async function saveUpload(ownerId: string, name: string, type: string, data: ArrayBuffer, session?: { id: string; boardId: string }): Promise<Upload> {
  const id = `upl_${randomBytes(12).toString("base64url")}`;
  await mkdir(dir(), { recursive: true });
  await Bun.write(uploadPath(id), data);
  const clean = name.replace(/[\\/\0\r\n"]/g, "_").slice(0, 200) || "file";
  const t = /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type.toLowerCase() : "application/octet-stream";
  const [u] = await sql`insert into uploads (id, owner_id, name, type, size, board_id, session_id)
    values (${id}, ${ownerId}, ${clean}, ${t}, ${data.byteLength}, ${session?.boardId ?? null}, ${session?.id ?? null})
    returning id, owner_id, board_id, session_id, name, type, size::int, created_at`;
  return u as Upload;
}

export async function getUpload(id: string): Promise<Upload | null> {
  const [u] = await sql`select id, owner_id, board_id, session_id, name, type, size::int, created_at from uploads where id = ${id}`;
  return (u as Upload) ?? null;
}

export async function canRead(userId: string, u: Upload): Promise<boolean> {
  if (u.owner_id === userId) return true;
  if (!u.board_id) return false;
  const [m] = await sql`select 1 from board_members where board_id = ${u.board_id} and user_id = ${userId}`;
  if (m) return true;
  // A session's artifacts are also open to people it was shared with (S-18).
  if (!u.session_id) return false;
  const [x] = await sql`select 1 from session_access where session_id = ${u.session_id} and user_id = ${userId}`;
  return !!x;
}

// Only images that cannot carry script show inline; everything else downloads.
// Video and audio carry no script either, so the artifacts viewer can play them (S-25).
export const inlineSafe = (type: string) => /^(image\/(png|jpe?g|gif|webp|avif)|video\/(mp4|webm|ogg)|audio\/(mpeg|mp4|ogg|wav|webm))$/.test(type);
