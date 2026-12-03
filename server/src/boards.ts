// Boards for the dashboard (S-7): the caller's boards with their members and how many sessions are
// blocked, and creating a board from a brief.
import { randomBytes } from "node:crypto";
import { sql } from "./db";

export type BoardSummary = {
  id: string;
  title: string;
  role: "owner" | "member" | "watcher";
  blocked: number;
  sessions: number;
  updated_at: string;
  members: { id: string; login: string; name: string | null; avatar_url: string | null; role: string }[];
};

// Every board the user owns, is a member of or watches, most recently changed first.
export async function boardsFor(userId: string, onlyId?: string): Promise<BoardSummary[]> {
  const rows = await sql`
    select b.id, b.title, m.role, b.updated_at,
      (select count(*)::int from sessions s where s.board_id = b.id and s.state = 'blocked') as blocked,
      (select count(*)::int from sessions s where s.board_id = b.id) as sessions,
      (select coalesce(json_agg(json_build_object('id', u.id, 'login', u.login, 'name', u.name, 'avatar_url', u.avatar_url, 'role', bm.role)
          order by case bm.role when 'owner' then 0 when 'member' then 1 else 2 end, bm.added_at), '[]')
        from board_members bm join users u on u.id = bm.user_id where bm.board_id = b.id) as members
    from boards b join board_members m on m.board_id = b.id and m.user_id = ${userId}
    where ${onlyId ?? null}::text is null or b.id = ${onlyId ?? null}
    order by b.updated_at desc, b.created_at desc`;
  return rows.map((r: any) => ({ ...r, updated_at: new Date(r.updated_at).toISOString() }));
}

export async function createBoard(ownerId: string, title: string, brief: string) {
  const id = `brd_${randomBytes(9).toString("base64url")}`;
  await sql.begin(async (tx) => {
    await tx`insert into boards (id, title, owner_id, brief) values (${id}, ${title}, ${ownerId}, ${brief})`;
    await tx`insert into board_members (board_id, user_id, role) values (${id}, ${ownerId}, 'owner')`;
  });
  return (await boardsFor(ownerId, id))[0]!;
}

// A brief's first heading or line, as the board's title until the user renames it.
export function titleFromBrief(brief: string): string {
  const line = brief.split("\n").map((l) => l.replace(/^#+\s*|^[-*>]\s*|[*_`~]/g, "").trim()).find(Boolean) ?? "";
  return line.length > 60 ? line.slice(0, 57).trimEnd() + "..." : line || "Untitled board";
}
