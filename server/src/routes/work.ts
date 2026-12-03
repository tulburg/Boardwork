// S-15: the agent working a session reports where its work is: the branch, its diff size, the pull
// request, and the model it runs on. Cards show them. Each field is optional; null clears it.
import { sql } from "../db";
import { emit } from "../events";
import { body, err, json } from "../http";
import type { Principal } from "../tokens";

type Work = { branch?: string | null; added?: number | null; removed?: number | null; pr_url?: string | null; model?: string | null };

const count = (v: unknown) => v === null ? null : Number.isInteger(v) && (v as number) >= 0 && (v as number) < 10_000_000 ? (v as number) : undefined;

export async function report(req: Request, id: string, p: Principal) {
  if (p.kind !== "agent" || p.sessionId !== id) return err(403, "only the agent working this session reports its work");
  const w = await body<Work>(req);
  const set: Record<string, unknown> = {};
  if (w.branch !== undefined) {
    const b = w.branch === null ? null : String(w.branch).trim();
    if (b !== null && (!b || b.length > 200 || /\s/.test(b))) return err(400, "branch is a branch name without spaces, at most 200 characters");
    set.branch = b;
  }
  for (const k of ["added", "removed"] as const) {
    if (w[k] === undefined) continue;
    const n = count(w[k]);
    if (n === undefined) return err(400, `${k} is a count of changed lines`);
    set[`diff_${k}`] = n;
  }
  if (w.pr_url !== undefined) {
    if (w.pr_url === null) { set.pr_url = null; set.pr_number = null; }
    else {
      let u: URL;
      try { u = new URL(String(w.pr_url)); } catch { return err(400, "pr_url is the pull request's URL"); }
      if (!/^https?:$/.test(u.protocol)) return err(400, "pr_url is the pull request's URL");
      set.pr_url = u.toString();
      const m = u.pathname.match(/\/(?:pull|pulls|merge_requests)\/(\d+)/);
      set.pr_number = m ? Number(m[1]) : null;
    }
  }
  let model: string | null | undefined;
  if (w.model !== undefined) {
    model = w.model === null ? null : String(w.model).replace(/\s+/g, " ").trim().slice(0, 60) || null;
  }
  if (!Object.keys(set).length && model === undefined) return err(400, "send branch, added, removed, pr_url or model");
  if (Object.keys(set).length) await sql`update sessions set ${sql(set)} where id = ${id}`;
  if (model !== undefined && p.tokenId) await sql`update tokens set model = ${model} where id = ${p.tokenId}`;
  const [s] = await sql`select board_id, branch, diff_added as added, diff_removed as removed, pr_url, pr_number from sessions where id = ${id}`;
  const actor = `agent:${id}:${p.userId}`;
  await emit(`session:${id}`, "session.updated", actor, { session: id, work: true });
  await emit(`board:${s.board_id}`, "session.updated", actor, { session: id, work: true });
  const { board_id: _, ...work } = s;
  return json({ work: { ...work, ...(model !== undefined ? { model } : {}) } });
}
