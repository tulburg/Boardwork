// Board modes (S-10, D-4). Modes gate work:
// - design: only design sessions may be queued or run;
// - review: new builds pause while designs and specs are reviewed (nothing new is queued or started;
//   sessions already running finish);
// - build: agents build queued sessions (D-6: queuing opens once the board is ready for build).
import { sql } from "./db";
import { emit } from "./events";

export const MODES = ["design", "review", "build"] as const;
export type Mode = (typeof MODES)[number];
export type Kind = "design" | "code";

// A move starts work when it queues a session or starts one that was not running. Resuming a
// blocked session, or finishing one, continues work already under way, so no mode stops it.
export function startsWork(from: string, to: string) {
  return to === "queued" || (to === "active" && (from === "pending" || from === "queued"));
}

// Why the mode refuses moving a session of this kind from one state to another, or null.
export function modeRefuses(mode: Mode, kind: Kind, from: string, to: string): string | null {
  if (from === to || !startsWork(from, to)) return null;
  if (mode === "build") return null;
  if (mode === "design") return kind === "design" ? null : "the board is in design mode: only design sessions can be queued or run";
  return "the board is in review mode: new builds are paused until it moves to build";
}

export async function setMode(boardId: string, mode: Mode, actor: string) {
  const [b] = await sql`update boards set mode = ${mode}, updated_at = now() where id = ${boardId} returning id, mode`;
  if (b) await emit(`board:${boardId}`, "board.mode", actor, { mode });
  // Ready for build: assigned sessions on auto boards queue for their assignees' agents (S-12, D-6).
  if (b && mode === "build") await (await import("./lifecycle")).autoQueue(boardId);
  return b;
}
