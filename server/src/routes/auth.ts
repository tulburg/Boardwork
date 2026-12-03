// GitHub sign-in (D-2). /auth/github sends the browser to GitHub; the callback creates or updates
// the user, issues an access token and sets it as a secure cookie for the web app.
import { config } from "../config";
import { sql } from "../db";
import { cookies, err, setCookie } from "../http";
import { issueUserToken, newToken } from "../tokens";

export function start(): Response {
  const state = newToken("bwu").slice(4, 28);
  const q = new URLSearchParams({ client_id: config.githubClientId, redirect_uri: `${config.publicUrl}/auth/github/callback`, scope: "read:user", state });
  return new Response(null, { status: 302, headers: { location: `${config.githubOAuthUrl}/login/oauth/authorize?${q}`, "set-cookie": setCookie("bw_oauth_state", state, 600) } });
}

export async function callback(req: Request): Promise<Response> {
  const url = new URL(req.url), code = url.searchParams.get("code"), state = url.searchParams.get("state");
  if (!code || !state || cookies(req).bw_oauth_state !== state) return err(400, "sign-in expired, try again");
  const tr = await fetch(`${config.githubOAuthUrl}/login/oauth/access_token`, {
    method: "POST", headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: config.githubClientId, client_secret: config.githubClientSecret, code }),
  });
  const { access_token } = (await tr.json()) as { access_token?: string };
  if (!access_token) return err(401, "GitHub refused the sign-in");
  const ur = await fetch(`${config.githubApiUrl}/user`, { headers: { authorization: `Bearer ${access_token}`, accept: "application/vnd.github+json" } });
  if (!ur.ok) return err(401, "could not read the GitHub account");
  const gh = (await ur.json()) as { id: number; login: string; name?: string; avatar_url?: string };
  const id = `gh_${gh.id}`;
  await sql`insert into users (id, login, name, avatar_url) values (${id}, ${gh.login}, ${gh.name || gh.login}, ${gh.avatar_url ?? null})
            on conflict (id) do update set login = excluded.login, name = excluded.name, avatar_url = excluded.avatar_url`;
  const token = await issueUserToken(id, "web sign-in");
  const headers = new Headers({ location: config.webUrl });
  headers.append("set-cookie", setCookie("bw_token", token, 60 * 60 * 24 * 30));
  headers.append("set-cookie", setCookie("bw_oauth_state", "", 0));
  return new Response(null, { status: 302, headers });
}
