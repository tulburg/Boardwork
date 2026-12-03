// D-24: every acceptance check is verified before a session is completed, and the finished work is
// shown in screenshots. A verification records what was run or looked at, whether the check passed,
// and may carry a screenshot uploaded to the session. The latest verification of each check counts.
import { sql } from "./db";
import { emit } from "./events";

export type Verification = { id: string; check: number; check_text: string; passed: boolean; how: string; screenshot: { id: string; name: string; url: string } | null; by_agent: boolean; author: string; at: string };

export async function verificationsOf(sessionId: string): Promise<Verification[]> {
  const rows = await sql`select distinct on (v.check_index) v.id::text, v.check_index, v.check_text, v.passed, v.how, v.by_agent, v.created_at,
      u.id as shot_id, u.name as shot_name, a.login
    from session_verifications v join users a on a.id = v.author_id left join uploads u on u.id = v.screenshot_id
    where v.session_id = ${sessionId} order by v.check_index, v.id desc`;
  return rows.map((r: any) => ({
    id: r.id, check: r.check_index, check_text: r.check_text, passed: r.passed, how: r.how, by_agent: r.by_agent, author: r.login, at: new Date(r.created_at).toISOString(),
    screenshot: r.shot_id ? { id: r.shot_id, name: r.shot_name, url: `/api/uploads/${r.shot_id}` } : null,
  }));
}

export type Proof = { checks: number; verified: number; failed: number; screenshots: number; missing: string | null };

// What stands between the session and completion: unverified or failed checks, or no screenshot.
export async function proofOf(sessionId: string): Promise<Proof> {
  const [s] = await sql`select acceptance from sessions where id = ${sessionId}`;
  const checks: string[] = s?.acceptance ?? [];
  const vs = (await verificationsOf(sessionId)).filter((v) => v.check < checks.length);
  const verified = vs.filter((v) => v.passed).length, failed = vs.filter((v) => !v.passed).length;
  const screenshots = vs.filter((v) => v.screenshot).length;
  let missing: string | null = null;
  if (!checks.length) missing = null;
  else if (verified < checks.length) {
    const open = checks.map((c, i) => ({ c, i })).filter(({ i }) => !vs.some((v) => v.check === i && v.passed)).map(({ i }) => i + 1);
    missing = `verify every acceptance check first: ${open.length === 1 ? "check" : "checks"} ${open.join(", ")} ${open.length === 1 ? "has" : "have"} no passing verification`;
  } else if (!screenshots) missing = "add at least one screenshot of the finished work to a verification first";
  return { checks: checks.length, verified, failed, screenshots, missing };
}

export async function verify(sessionId: string, v: { check: number; passed: boolean; how: string; screenshot: string | null; userId: string; byAgent: boolean; actor: string }): Promise<Verification | { error: string; status: number }> {
  const [s] = await sql`select board_id, acceptance, state from sessions where id = ${sessionId}`;
  const checks: string[] = s.acceptance ?? [];
  if (!Number.isInteger(v.check) || v.check < 0 || v.check >= checks.length) return { error: `check is the index of one of the session's ${checks.length} acceptance checks`, status: 400 };
  if (v.screenshot) {
    const [u] = await sql`select type from uploads where id = ${v.screenshot} and session_id = ${sessionId}`;
    if (!u) return { error: "screenshot is the id of an image uploaded to this session (POST /api/sessions/<id>/artifacts?name=...)", status: 400 };
    if (!/^image\//.test(u.type)) return { error: "a screenshot must be an image", status: 400 };
  }
  await sql`insert into session_verifications (session_id, check_index, check_text, passed, how, screenshot_id, author_id, by_agent)
    values (${sessionId}, ${v.check}, ${checks[v.check]!}, ${v.passed}, ${v.how}, ${v.screenshot}, ${v.userId}, ${v.byAgent})`;
  const mine = (await verificationsOf(sessionId)).find((x) => x.check === v.check)!;
  await emit(`session:${sessionId}`, "session.updated", v.actor, { session: sessionId, verification: mine.id });
  await emit(`board:${s.board_id}`, "session.updated", v.actor, { session: sessionId, verification: mine.id });
  return mine;
}
