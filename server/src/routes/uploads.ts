import { err, json } from "../http";
import type { Principal } from "../tokens";
import { MAX_UPLOAD, canRead, getUpload, inlineSafe, saveUpload, uploadPath } from "../uploads";

// POST /api/uploads?name=<file name> with the file as the body and its type as content-type.
export async function create(req: Request, p: Principal) {
  if (p.kind !== "user") return err(403, "agents cannot upload here yet");
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_UPLOAD) return err(413, "files are limited to 25 MB");
  const data = await req.arrayBuffer();
  if (data.byteLength > MAX_UPLOAD) return err(413, "files are limited to 25 MB");
  if (!data.byteLength) return err(400, "the file is empty");
  const name = new URL(req.url).searchParams.get("name") ?? "file";
  const u = await saveUpload(p.userId, name, req.headers.get("content-type") ?? "", data);
  return json({ upload: { id: u.id, name: u.name, type: u.type, size: u.size, url: `/api/uploads/${u.id}` } }, 201);
}

export async function read(id: string, p: Principal) {
  const u = await getUpload(id);
  if (!u || !(await canRead(p.userId, u))) return err(404, "no such file");
  const inline = inlineSafe(u.type);
  return new Response(Bun.file(uploadPath(u.id)), {
    headers: {
      "content-type": inline ? u.type : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(u.name)}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=3600",
    },
  });
}
