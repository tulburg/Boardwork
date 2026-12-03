// Routes for a session's timeline (S-16).
import { sessionAccess } from "../access";
import { canCommunicate, COMPLETED, isCompleted } from "../privacy";
import { body, err, json } from "../http";
import { addEntry, AGENT_KINDS, checkData, KINDS, type Kind, messageIn, timelineOf } from "../timeline";
import type { Principal } from "../tokens";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.userId);

export async function list(id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  return json({ entries: await timelineOf(id) });
}

// People post messages; the session's agent posts everything else.
export async function add(req: Request, id: string, p: Principal) {
  const access = await sessionAccess(p, id);
  if (access === "none") return err(404, "no such session");
  const { kind, body: text, data, reply_to } = await body<{ kind?: Kind; body?: string; data?: unknown; reply_to?: string }>(req);
  if (!kind || !KINDS.includes(kind)) return err(400, `kind must be one of ${KINDS.join(", ")}`);
  if (p.kind === "user" && kind !== "message") return err(403, "people post messages; the other entries come from the session's agent");
  // Messages go to the live agent: S-18's privacy decides who may send them.
  if (p.kind === "user" && !(await canCommunicate(p, id))) return err(403, "you cannot message this session's agent");
  if (p.kind === "agent" && access !== "write") return err(403, "you cannot post in this session");
  if (kind === "question") return err(400, "ask questions with POST /api/sessions/<id>/questions");
  if (await isCompleted(id)) return err(409, COMPLETED);
  if (p.kind === "agent" && !(AGENT_KINDS as readonly string[]).includes(kind)) return err(403, "agents reply to messages rather than post them");
  const b = String(text ?? "").trim();
  if (!b && kind !== "todo" && kind !== "design") return err(400, "an entry needs a body");
  if (b.length > 20_000) return err(413, "the entry is too long");
  const checked = checkData(kind, data);
  if ("error" in checked) return err(400, checked.error);
  let replyTo: string | null = null;
  if (kind === "reply") {
    if (!reply_to || !(await messageIn(id, String(reply_to)))) return err(400, "a reply answers a message in this session");
    replyTo = String(reply_to);
  }
  const entry = await addEntry(id, { kind, body: b, data: checked.data, authorId: p.userId, byAgent: p.kind === "agent", replyTo, actor: actorOf(p) });
  return json({ entry }, 201);
}
