import { sessionAccess } from "../access";
import { sql } from "../db";
import { modeRefuses } from "../modes";
import { body, err, json } from "../http";
import { setState, STATES, type State } from "../sessions";
import type { Principal } from "../tokens";

const actorOf = (p: Principal) => (p.kind === "agent" ? `agent:${p.sessionId}:${p.userId}` : p.userId);

export async function changeState(req: Request, id: string, p: Principal): Promise<Response> {
  const { state } = await body<{ state?: State }>(req);
  if (!state || !STATES.includes(state)) return err(400, `state must be one of ${STATES.join(", ")}`);
  if ((await sessionAccess(p, id)) !== "write") return err(403, "you cannot act in this session");
  const [s] = await sql`select s.kind, s.state, b.mode from sessions s join boards b on b.id = s.board_id where s.id = ${id}`;
  const refused = s ? modeRefuses(s.mode, s.kind, s.state, state) : null;
  if (refused) return json({ error: refused, mode: s.mode }, 409);
  return json(await setState(id, state, actorOf(p)));
}
