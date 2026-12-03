// Small HTTP helpers shared by the routes.
import { principalFor, type Principal } from "./tokens";

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
export const err = (status: number, error: string) => json({ error }, status);

export function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export const setCookie = (name: string, value: string, maxAge: number) =>
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

// The caller: a Bearer token (agents, CLI) or the signed-in browser's cookie.
export async function caller(req: Request): Promise<Principal | null> {
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return principalFor(auth.slice(7));
  return principalFor(cookies(req).bw_token);
}

export async function body<T = any>(req: Request): Promise<T> {
  try { return (await req.json()) as T; } catch { return {} as T; }
}
