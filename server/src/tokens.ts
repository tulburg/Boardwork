// Tokens are random strings shown once; only their SHA-256 hash is stored.
import { sql } from "./db";

export type Principal =
  | { kind: "user"; userId: string }
  | { kind: "agent"; userId: string; sessionId: string }
  // S-22: drafts one board's sessions for its author, and does nothing else.
  | { kind: "drafter"; userId: string; boardId: string };

export const hashToken = (raw: string) => new Bun.CryptoHasher("sha256").update(raw).digest("hex");

export function newToken(prefix: "bwu" | "bwa" | "bwd"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `${prefix}_${Buffer.from(bytes).toString("base64url")}`;
}

const idOf = (hash: string) => hash.slice(0, 16);

export async function issueUserToken(userId: string, label = ""): Promise<string> {
  const raw = newToken("bwu"), h = hashToken(raw);
  await sql`insert into tokens (id, hash, kind, user_id, label) values (${idOf(h)}, ${h}, 'user', ${userId}, ${label})`;
  return raw;
}

// An agent token acts for its author inside one session only. Callers check the author's access first.
export async function issueAgentToken(userId: string, sessionId: string, label = ""): Promise<{ id: string; token: string }> {
  const raw = newToken("bwa"), h = hashToken(raw);
  await sql`insert into tokens (id, hash, kind, user_id, session_id, label) values (${idOf(h)}, ${h}, 'agent', ${userId}, ${sessionId}, ${label})`;
  return { id: idOf(h), token: raw };
}

export async function issueDraftingToken(userId: string, boardId: string, label = ""): Promise<{ id: string; token: string }> {
  const raw = newToken("bwd"), h = hashToken(raw);
  await sql`insert into tokens (id, hash, kind, user_id, board_id, label) values (${idOf(h)}, ${h}, 'drafter', ${userId}, ${boardId}, ${label})`;
  return { id: idOf(h), token: raw };
}

// Resolves a raw token to who it acts as, or null when unknown or revoked.
export async function principalFor(raw: string | null | undefined): Promise<Principal | null> {
  if (!raw) return null;
  const [t] = await sql`select kind, user_id, session_id, board_id from tokens where hash = ${hashToken(raw)} and revoked_at is null`;
  if (!t) return null;
  if (t.kind === "drafter") return { kind: "drafter", userId: t.user_id, boardId: t.board_id };
  return t.kind === "agent" ? { kind: "agent", userId: t.user_id, sessionId: t.session_id } : { kind: "user", userId: t.user_id };
}
