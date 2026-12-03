// Tokens are random strings shown once; only their SHA-256 hash is stored.
import { sql } from "./db";

export type Principal = { kind: "user"; userId: string } | { kind: "agent"; userId: string; sessionId: string };

export const hashToken = (raw: string) => new Bun.CryptoHasher("sha256").update(raw).digest("hex");

export function newToken(prefix: "bwu" | "bwa"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `${prefix}_${Buffer.from(bytes).toString("base64url")}`;
}

export async function issueUserToken(userId: string, label = ""): Promise<string> {
  const raw = newToken("bwu");
  await sql`insert into tokens (hash, kind, user_id, label) values (${hashToken(raw)}, 'user', ${userId}, ${label})`;
  return raw;
}

// Resolves a raw token to who it acts as, or null when unknown or revoked.
export async function principalFor(raw: string | null | undefined): Promise<Principal | null> {
  if (!raw) return null;
  const [t] = await sql`select kind, user_id, session_id from tokens where hash = ${hashToken(raw)} and revoked_at is null`;
  if (!t) return null;
  return t.kind === "agent" ? { kind: "agent", userId: t.user_id, sessionId: t.session_id } : { kind: "user", userId: t.user_id };
}
