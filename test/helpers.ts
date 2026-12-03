// Small fixtures shared by server tests.
import { sql } from "../server/src/db";
import { createServer } from "../server/src/server";
import { issueUserToken } from "../server/src/tokens";

let n = 0;
const uid = (p: string) => `${p}${Date.now().toString(36)}${++n}`;

export async function user(login = uid("u")) {
  const id = uid("usr_");
  await sql`insert into users (id, login, name) values (${id}, ${login}, ${login})`;
  return { id, token: await issueUserToken(id, "test") };
}
export async function board(ownerId: string, title = "Test board") {
  const id = uid("brd_");
  await sql`insert into boards (id, title, owner_id) values (${id}, ${title}, ${ownerId})`;
  await sql`insert into board_members (board_id, user_id, role) values (${id}, ${ownerId}, 'owner')`;
  return id;
}
export async function member(boardId: string, userId: string, role: "member" | "watcher" | "owner" = "member") {
  await sql`insert into board_members (board_id, user_id, role) values (${boardId}, ${userId}, ${role})`;
}
export async function session(boardId: string, authorId: string, title = "Test session", state = "active") {
  const id = uid("ses_");
  await sql`insert into sessions (id, board_id, title, author_id, state) values (${id}, ${boardId}, ${title}, ${authorId}, ${state})`;
  return id;
}

export async function tlsServer() {
  return createServer({ tls: { cert: await Bun.file(process.env.TEST_TLS_CERT!).text(), key: await Bun.file(process.env.TEST_TLS_KEY!).text() } });
}

// A socket client that queues every message and lets a test wait for one that matches.
export type Client = { ws: WebSocket; msgs: any[]; send: (m: object) => void; next: (f: (m: any) => boolean, ms?: number) => Promise<any>; close: () => void };
export function connect(url: string, token?: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { protocols: token ? ["boardwork", `bw-token.${token}`] : ["boardwork"], tls: { rejectUnauthorized: false } } as any);
    const msgs: any[] = [], waiters: { f: (m: any) => boolean; r: (m: any) => void }[] = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      const w = waiters.findIndex((x) => x.f(m));
      if (w >= 0) waiters.splice(w, 1)[0].r(m); else msgs.push(m);
    };
    ws.onerror = () => reject(new Error("socket refused"));
    ws.onclose = (e) => reject(new Error(`closed ${e.code}`));
    ws.onopen = () => resolve({
      ws, msgs,
      send: (m) => ws.send(JSON.stringify(m)),
      next: (f, ms = 1000) => new Promise((res, rej) => {
        const i = msgs.findIndex(f);
        if (i >= 0) return res(msgs.splice(i, 1)[0]);
        const t = setTimeout(() => rej(new Error("timed out waiting for message")), ms);
        waiters.push({ f, r: (m) => { clearTimeout(t); res(m); } });
      }),
      close: () => ws.close(),
    });
  });
}

// Calls the server over https with a token (Bearer) or a cookie header.
export async function api(base: string, path: string, o: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, { method: o.method ?? "GET", headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), redirect: "manual", tls: { rejectUnauthorized: false } } as any);
  const text = await res.text();
  let data: any = text; try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, headers: res.headers };
}

// D-23: a personal agent works only while it holds a live connection. Opens its listen stream (held
// open with follow) and waits until Boardwork has it; close() drops it.
export async function listen(base: string, token: string) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/api/agent/listen?follow=1`, { headers: { authorization: `Bearer ${token}` }, signal: ctl.signal, tls: { rejectUnauthorized: false } } as any);
  if (res.status !== 200) throw new Error(`listen answered ${res.status}`);
  const reader = res.body!.getReader();
  const { value } = await reader.read();
  if (!new TextDecoder().decode(value).includes("event: ready")) throw new Error("listen did not get ready");
  void (async () => { try { for (;;) { const r = await reader.read(); if (r.done) break; } } catch {} })();
  return { close: () => ctl.abort() };
}
