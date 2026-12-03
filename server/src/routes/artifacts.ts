// S-25 routes: a session's artifacts, and its agent uploading one.
import { sessionAccess } from "../access";
import { artifactsOf, kindOf } from "../artifacts";
import { record } from "../context";
import { sql } from "../db";
import { emit } from "../events";
import { err, json } from "../http";
import type { Principal } from "../tokens";
import { MAX_UPLOAD, saveUpload } from "../uploads";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.userId);

export async function list(id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  return json({ artifacts: await artifactsOf(id) });
}

// POST /api/sessions/<id>/artifacts?name=<file name>, the file as the body. The session's agent or
// a member adds a generated file; it is listed in context.md as an output file.
export async function upload(req: Request, id: string, p: Principal) {
  const a = await sessionAccess(p, id);
  if (a === "none") return err(404, "no such session");
  if (a !== "write") return err(403, "you cannot add artifacts to this session");
  if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD) return err(413, "files are limited to 25 MB");
  const data = await req.arrayBuffer();
  if (data.byteLength > MAX_UPLOAD) return err(413, "files are limited to 25 MB");
  if (!data.byteLength) return err(400, "the file is empty");
  const [s] = await sql`select board_id from sessions where id = ${id}`;
  const name = new URL(req.url).searchParams.get("name") ?? "file";
  const u = await saveUpload(p.userId, name, req.headers.get("content-type") ?? "", data, { id, boardId: s.board_id });
  await record(id, "output", u.name, `/api/uploads/${u.id}`, actorOf(p));
  const artifact = (await artifactsOf(id)).find((x) => x.id === u.id)!;
  await emit(`session:${id}`, "session.artifact", actorOf(p), { artifact });
  return json({ artifact, kind: kindOf(u.type, u.name) }, 201);
}
