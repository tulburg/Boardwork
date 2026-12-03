// A board's brief (S-8): written in the composer, versioned on every edit, with its attachments
// (uploaded files, links to other boards, external URLs). Creating a board hands the brief to the
// drafting agent: the board waits for one (draft_state "waiting") and a board.brief event says so.
import { sql } from "./db";
import { boardAccess } from "./access";
import { emit } from "./events";
import type { Principal } from "./tokens";

export type BriefAttachment =
  | { kind: "file" | "image"; upload: string; name: string; type: string; size: number }
  | { kind: "link"; url: string; title?: string; description?: string; image?: string; site?: string }
  | { kind: "board"; board: string; title: string };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
const httpUrl = (v: unknown) => {
  try {
    const u = new URL(String(v));
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : undefined;
  } catch {
    return undefined;
  }
};

// Checks each attachment against what the caller may reference. Returns an error message or the
// cleaned list.
export async function checkAttachments(p: Principal, boardId: string | null, raw: unknown): Promise<BriefAttachment[] | string> {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 50) return "attachments must be a list of at most 50";
  const out: BriefAttachment[] = [];
  for (const a of raw) {
    if (a?.kind === "file" || a?.kind === "image") {
      const [u] = await sql`select id, owner_id, board_id, name, type, size::int from uploads where id = ${String(a.upload ?? "")}`;
      if (!u || !(u.owner_id === p.userId || (boardId && u.board_id === boardId))) return "an attached file was not found";
      out.push({ kind: u.type.startsWith("image/") ? "image" : "file", upload: u.id, name: u.name, type: u.type, size: u.size });
    } else if (a?.kind === "link") {
      const url = httpUrl(a.url);
      if (!url) return "a link attachment needs an http or https url";
      out.push({ kind: "link", url, title: str(a.title, 300), description: str(a.description, 300), image: httpUrl(a.image), site: str(a.site, 100) });
    } else if (a?.kind === "board") {
      const id = String(a.board ?? "");
      if ((await boardAccess(p, id)) === "none") return "a linked board was not found";
      const [b] = await sql`select title from boards where id = ${id}`;
      out.push({ kind: "board", board: id, title: b.title });
    } else return "unknown attachment kind";
  }
  return out;
}

export async function saveBrief(tx: typeof sql, boardId: string, authorId: string, markdown: string, attachments: BriefAttachment[]) {
  const [{ v }] = await tx`select coalesce(max(version), 0)::int + 1 as v from board_briefs where board_id = ${boardId}`;
  await tx`insert into board_briefs (board_id, version, markdown, attachments, author_id) values (${boardId}, ${v}, ${markdown}, ${attachments}, ${authorId})`;
  await tx`update boards set brief = ${markdown}, updated_at = now() where id = ${boardId}`;
  const files = attachments.flatMap((a) => (a.kind === "file" || a.kind === "image" ? [a.upload] : []));
  if (files.length) await tx`update uploads set board_id = ${boardId} where id in ${tx(files)} and board_id is null`;
  return v as number;
}

export async function briefOf(boardId: string, version?: number) {
  const [b] = version
    ? await sql`select version, markdown, attachments, author_id, created_at from board_briefs where board_id = ${boardId} and version = ${version}`
    : await sql`select version, markdown, attachments, author_id, created_at from board_briefs where board_id = ${boardId} order by version desc limit 1`;
  return b ? { ...b, created_at: new Date(b.created_at).toISOString() } : null;
}

export async function versionsOf(boardId: string) {
  const rows = await sql`select bb.version, bb.author_id, u.login as author, bb.created_at from board_briefs bb join users u on u.id = bb.author_id where bb.board_id = ${boardId} order by bb.version desc`;
  return rows.map((r: any) => ({ ...r, created_at: new Date(r.created_at).toISOString() }));
}

export async function handOff(boardId: string, actor: string, version: number) {
  await sql`update boards set draft_state = 'waiting' where id = ${boardId} and draft_state in ('none', 'drafted')`;
  await emit(`board:${boardId}`, "board.brief", actor, { version, handoff: "drafting-agent", draft_state: "waiting" });
  // S-30: the board owner's personal agent hears of it at once.
  await (await import("./personal")).briefSent(boardId, version, actor);
}
