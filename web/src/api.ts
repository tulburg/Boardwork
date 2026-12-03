// Calls to the Boardwork server. In development web/dev.ts proxies /api and /auth to it, so the
// browser's sign-in cookie goes along on the same origin.
import type { LinkPreview } from "@boardwork/ui";

export type Me = { id: string; login: string; name: string | null; avatar_url: string | null };
export type Member = { id: string; login: string; name: string | null; avatar_url: string | null; role: string };
export type BoardSummary = { id: string; title: string; role: "owner" | "member" | "watcher"; blocked: number; sessions: number; updated_at: string; members: Member[] };

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { credentials: "same-origin", ...init, headers: { "content-type": "application/json", ...init.headers } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, (data as { error?: string }).error ?? `request failed (${r.status})`);
  return data as T;
}

export const getMe = () => call<{ user: Me }>("/api/me").then((d) => d.user);
export const getBoards = () => call<{ boards: BoardSummary[] }>("/api/boards").then((d) => d.boards);
export const getBoard = (id: string) => call<{ board: BoardSummary }>(`/api/boards/${id}`).then((d) => d.board);
export const createBoard = (brief: string, title?: string) =>
  call<{ board: BoardSummary }>("/api/boards", { method: "POST", body: JSON.stringify({ brief, title }) }).then((d) => d.board);

export async function unfurlLink(url: string): Promise<LinkPreview | null> {
  const r = await fetch(`/api/unfurl?url=${encodeURIComponent(url)}`, { credentials: "same-origin" }).catch(() => null);
  return r?.ok ? ((await r.json()) as LinkPreview) : null;
}
