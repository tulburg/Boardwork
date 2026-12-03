// S-3: agent tokens. An author asks for one for a session they can act in; they can list and revoke theirs.
import { sessionAccess } from "../access";
import { sql } from "../db";
import { agentsAllowed } from "../orgs";
import { workRefusal } from "../rulebook";
import { body, err, json } from "../http";
import { issueAgentToken, type Principal } from "../tokens";

export async function create(req: Request, p: Principal): Promise<Response> {
  if (p.kind !== "user") return err(403, "only a signed-in user can issue agent tokens");
  const { session_id, label } = await body<{ session_id?: string; label?: string }>(req);
  if (!session_id) return err(400, "session_id is required");
  if ((await sessionAccess(p, session_id)) !== "write") return err(403, "you cannot act in this session");
  const [s] = await sql`select state, board_id from sessions where id = ${session_id}`;
  if (s.state === "completed") return err(409, "the session is completed");
  // S-23: agents are limited by their author's permissions.
  if (!(await agentsAllowed(p.userId, s.board_id))) return err(403, "your role in this board's org does not run agents");
  const area = await workRefusal(p.userId, session_id);
  if (area) return err(403, area);
  const t = await issueAgentToken(p.userId, session_id, label ?? "");
  return json({ id: t.id, token: t.token, session_id }, 201);
}

export async function list(p: Principal): Promise<Response> {
  if (p.kind !== "user") return err(403, "only a signed-in user can list tokens");
  const rows = await sql`select t.id, t.session_id, s.title as session_title, t.label, t.created_at, t.revoked_at
    from tokens t left join sessions s on s.id = t.session_id where t.user_id = ${p.userId} and t.kind = 'agent' order by t.created_at desc`;
  return json({ tokens: rows });
}

export async function revoke(id: string, p: Principal): Promise<Response> {
  if (p.kind !== "user") return err(403, "only a signed-in user can revoke tokens");
  const r = await sql`update tokens set revoked_at = now() where id = ${id} and user_id = ${p.userId} and revoked_at is null returning id`;
  return r.length ? json({ revoked: id }) : err(404, "no such active token");
}
