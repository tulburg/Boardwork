// Session state changes, shown live on the board and in the session.
import { sql } from "./db";
import { emit } from "./events";

export const STATES = ["pending", "queued", "active", "blocked", "completed"] as const;
export type State = (typeof STATES)[number];

export async function setState(sessionId: string, state: State, actor: string) {
  const [s] = await sql`update sessions set state = ${state} where id = ${sessionId} returning id, board_id, state`;
  if (!s) return null;
  await sql`update boards set updated_at = now() where id = ${s.board_id}`;
  const data = { session: s.id, state: s.state };
  await emit(`session:${s.id}`, "session.state", actor, data);
  await emit(`board:${s.board_id}`, "session.state", actor, data);
  return s;
}
