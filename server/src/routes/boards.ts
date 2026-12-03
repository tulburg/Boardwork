import { boardAccess } from "../access";
import { boardsFor, createBoard, titleFromBrief } from "../boards";
import { body, err, json } from "../http";
import type { Principal } from "../tokens";

export async function list(p: Principal) {
  if (p.kind !== "user") return err(403, "agents cannot list boards");
  return json({ boards: await boardsFor(p.userId) });
}

export async function one(id: string, p: Principal) {
  if ((await boardAccess(p, id)) === "none") return err(404, "no such board");
  return json({ board: (await boardsFor(p.userId, id))[0] });
}

export async function create(req: Request, p: Principal) {
  if (p.kind !== "user") return err(403, "agents cannot create boards");
  const { title, brief } = await body<{ title?: string; brief?: string }>(req);
  const b = String(brief ?? "").trim();
  if (!b) return err(400, "a board starts from a brief");
  if (b.length > 100_000) return err(413, "the brief is too long");
  const t = String(title ?? "").trim().slice(0, 120) || titleFromBrief(b);
  return json({ board: await createBoard(p.userId, t, b) }, 201);
}
