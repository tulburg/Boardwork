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

export type Upload = { id: string; owner_id: string; board_id: string | null; name: string; type: string; size: number };

export async function saveUpload(ownerId: string, name: string, type: string, data: ArrayBuffer): Promise<Upload> {
  const id = `upl_${randomBytes(12).toString("base64url")}`;
  await mkdir(dir(), { recursive: true });
  await Bun.write(uploadPath(id), data);
  const clean = name.replace(/[\\/\0\r\n"]/g, "_").slice(0, 200) || "file";
  const t = /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type.toLowerCase() : "application/octet-stream";
  const [u] = await sql`insert into uploads (id, owner_id, name, type, size) values (${id}, ${ownerId}, ${clean}, ${t}, ${data.byteLength}) returning id, owner_id, board_id, name, type, size::int`;
  return u as Upload;
}

export async function getUpload(id: string): Promise<Upload | null> {
  const [u] = await sql`select id, owner_id, board_id, name, type, size::int from uploads where id = ${id}`;
  return (u as Upload) ?? null;
}

export async function canRead(userId: string, u: Upload): Promise<boolean> {
  if (u.owner_id === userId) return true;
  if (!u.board_id) return false;
  const [m] = await sql`select 1 from board_members where board_id = ${u.board_id} and user_id = ${userId}`;
  return !!m;
}

// Only images that cannot carry script show inline; everything else downloads.
export const inlineSafe = (type: string) => /^image\/(png|jpe?g|gif|webp|avif)$/.test(type);
