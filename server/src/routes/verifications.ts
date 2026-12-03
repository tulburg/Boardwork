// D-24 routes: a session's verifications, and recording one.
import { sessionAccess } from "../access";
import { body, err, json } from "../http";
import type { Principal } from "../tokens";
import { proofOf, verificationsOf, verify } from "../verifications";

export async function list(id: string, p: Principal) {
  if ((await sessionAccess(p, id)) === "none") return err(404, "no such session");
  return json({ verifications: await verificationsOf(id), proof: await proofOf(id) });
}

// POST /api/sessions/<id>/verifications with {check, passed, how, screenshot?}: check is the index of
// an acceptance check, how says what was run or looked at, screenshot is an image uploaded to the session.
export async function create(req: Request, id: string, p: Principal) {
  if ((await sessionAccess(p, id)) !== "write") return err(403, "you cannot verify this session");
  const b = await body<{ check?: number; passed?: boolean; how?: string; screenshot?: string | null }>(req);
  const how = String(b.how ?? "").replace(/\s+/g, " ").trim();
  if (how.length < 10) return err(400, "how says what you ran or looked at to verify the check");
  if (how.length > 2000) return err(413, "how is too long");
  if (typeof b.passed !== "boolean") return err(400, "passed is true or false");
  const r = await verify(id, { check: Number(b.check), passed: b.passed, how, screenshot: b.screenshot ? String(b.screenshot) : null,
    userId: p.userId, byAgent: p.kind === "agent", actor: p.kind === "agent" ? `agent:${id}:${p.userId}` : p.userId });
  if ("error" in r) return err(r.status, r.error);
  return json({ verification: r, proof: await proofOf(id) }, 201);
}
