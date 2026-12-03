// Routes for a session's context.md (S-14).
import { boardRole, sessionAccess } from "../access";
import { contextOf, KINDS, type Kind, record } from "../context";
import { sql } from "../db";
import { body, err, json } from "../http";
import type { Principal } from "../tokens";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.userId);

// Who may read: anyone with access to the session, and an agent working another session when this
// one is completed and the agent's author can open its board. Running sessions stay private.
// S-21: agents read other sessions on their board, but still not a running session's context.md.
async function canRead(p: Principal, id: string) {
  if (p.kind !== "agent" || p.sessionId === id) return (await sessionAccess(p, id)) !== "none";
  const [s] = await sql`select board_id, state from sessions where id = ${id}`;
  return !!s && s.state === "completed" && !!(await boardRole(p.userId, s.board_id));
}

export async function read(id: string, p: Principal) {
  if (!(await canRead(p, id))) return err(404, "no such session");
  return json(await contextOf(id));
}

export async function readMarkdown(id: string, p: Principal) {
  if (!(await canRead(p, id))) return err(404, "no such session");
  const c = await contextOf(id);
  return new Response(c!.markdown, { headers: { "content-type": "text/markdown; charset=utf-8" } });
}

export async function add(req: Request, id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  if (access !== "write") return err(403, "you cannot record in this session");
  const { kind, text, ref } = await body<{ kind?: Kind; text?: string; ref?: string }>(req);
  if (!kind || !KINDS.includes(kind)) return err(400, `kind must be one of ${KINDS.join(", ")}`);
  const t = String(text ?? "").trim(), r = String(ref ?? "").trim();
  if (!t) return err(400, "an entry needs text");
  if (t.length > 4000 || r.length > 1000) return err(413, "the entry is too long");
  return json({ entry: await record(id, kind, t, r, actorOf(p)), ...(await contextOf(id)) }, 201);
}
