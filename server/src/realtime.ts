// The secure socket layer (S-2). Clients connect to /ws over TLS with a token, join board and
// session rooms they have access to, replay what they missed, and see who else is there.
import { listenStart, listenStop } from "./personal";
import { sql } from "./db";
import type { Server, ServerWebSocket } from "bun";
import { canCommunicate, COMPLETED, isCompleted } from "./privacy";
import { roomAccess } from "./access";
import { config } from "./config";
import { cookies } from "./http";
import { emit, eventsSince, EVENT_TYPES, type EventType } from "./events";
import { principalFor, type Principal } from "./tokens";

export type Conn = { id: string; p: Principal; rooms: Set<string> };
const presence = new Map<string, Map<string, { kind: string; id: string }>>();
let seq = 0;

// Browsers cannot set headers on a WebSocket, so the token may also come as a subprotocol
// "bw-token.<token>", or as the signed-in browser's bw_token cookie.
function tokenFrom(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  const proto = req.headers.get("sec-websocket-protocol") ?? "";
  const t = proto.split(",").map((s) => s.trim()).find((s) => s.startsWith("bw-token."));
  if (t) return t.slice("bw-token.".length);
  // The browser's sign-in cookie, sent with a same-origin WebSocket. Only from the web app's own
  // origin, so another site cannot open a socket with the user's cookie.
  const c = cookies(req).bw_token;
  return c && trustedOrigin(req) ? c : null;
}

function trustedOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    const o = new URL(origin);
    return o.host === host || o.origin === new URL(config.webUrl).origin;
  } catch {
    return false;
  }
}

export const isSecure = (req: Request, server: Server<unknown>) =>
  new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https" || (server as any).protocol === "https";

export async function upgrade(req: Request, server: Server<Conn>, allowInsecure: boolean): Promise<Response | undefined> {
  if (!allowInsecure && !isSecure(req, server)) return new Response("Use wss: plain ws is refused", { status: 426 });
  const p = await principalFor(tokenFrom(req));
  if (!p) return new Response("A valid token is required", { status: 401 });
  const proto = req.headers.get("sec-websocket-protocol")?.includes("boardwork") ? { "Sec-WebSocket-Protocol": "boardwork" } : undefined;
  const ok = server.upgrade(req, { data: { id: `c${++seq}`, p, rooms: new Set<string>() }, headers: proto });
  return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
}

const who = (p: Principal) => (p.kind === "personal" ? { kind: "agent", id: `agent:personal:${p.userId}` } : p.kind === "agent" ? { kind: "agent", id: `agent:${p.sessionId}:${p.userId}` } : p.kind === "drafter" ? { kind: "agent", id: `agent:draft:${p.userId}` } : { kind: "user", id: p.userId });
const send = (ws: ServerWebSocket<Conn>, msg: object): void => { ws.send(JSON.stringify(msg)); };

function presenceOf(room: string) {
  const seen = new Map<string, { kind: string; id: string }>();
  for (const v of presence.get(room)?.values() ?? []) seen.set(v.id, v);
  return [...seen.values()];
}
function announce(server: Server<Conn>, room: string) {
  server.publish(room, JSON.stringify({ op: "presence", room, members: presenceOf(room), at: new Date().toISOString() }));
}

// Every open socket, so a user's live connections (and their agents', which act as them) can be
// ended when they are suspended or blocked (S-23).
const sockets = new Set<ServerWebSocket<Conn>>();
// S-30: ends the sockets of one token, such as a personal agent that was unpaired or replaced.
export function disconnectToken(tokenId: string, reason = "this agent was unpaired"): number {
  let n = 0;
  for (const ws of sockets) {
    const p = ws.data.p;
    if (!("tokenId" in p) || p.tokenId !== tokenId) continue;
    try { ws.close(4003, reason); } catch {}
    n++;
  }
  return n;
}

export function disconnect(userId: string, reason = "your access changed"): number {
  let n = 0;
  for (const ws of sockets) {
    if (ws.data.p.userId !== userId) continue;
    try { ws.close(4003, reason); } catch {}
    n++;
  }
  return n;
}

export function handlers(getServer: () => Server<Conn>) {
  return {
    open(ws: ServerWebSocket<Conn>) {
      sockets.add(ws);
    },
    async message(ws: ServerWebSocket<Conn>, raw: string | Buffer): Promise<void> {
      let msg: any;
      try { msg = JSON.parse(String(raw)); } catch { return send(ws, { op: "error", error: "bad json" }); }
      const { p, rooms } = ws.data;
      if (msg.op === "join") {
        const room = String(msg.room ?? "");
        if ((await roomAccess(p, room)) === "none") return send(ws, { op: "error", room, error: "no access" });
        if (msg.since != null) for (const ev of await eventsSince(room, String(msg.since))) send(ws, { op: "event", ...ev });
        ws.subscribe(room);
        rooms.add(room);
        if (!presence.has(room)) presence.set(room, new Map());
        presence.get(room)!.set(ws.data.id, who(p));
        send(ws, { op: "joined", room });
        // S-30: a personal agent holding its own room is listening for briefs.
        if (room.startsWith("agent:")) listenStart(p.userId);
        announce(getServer(), room);
      } else if (msg.op === "leave") {
        leave(getServer(), ws, String(msg.room ?? ""));
      } else if (msg.op === "publish") {
        const room = String(msg.room ?? "");
        if (!rooms.has(room)) return send(ws, { op: "error", room, error: "join first" });
        // S-20: an invited agent loads the rules before it acts. The socket may predate that, so look again.
        if (p.kind === "agent" && p.rulesPending) {
          const [t] = await sql`select rules_at from tokens where id = ${p.tokenId ?? ""}`;
          if (!t?.rules_at) return send(ws, { op: "error", room, error: "load the board's rules of engagement first: GET /api/rules" });
          p.rulesPending = false;
        }
        if (!EVENT_TYPES.includes(msg.type) || msg.type === "presence") return send(ws, { op: "error", error: "unknown type" });
        // S-27: notifications come from the server only. Stored chat is posted over HTTP; a published
        // chat.message stays a live-only signal.
        if (msg.type === "notification") return send(ws, { op: "error", room, error: "notifications come from the server" });
        // In a session room, chat and answers go to the live agent: S-18's privacy decides who may.
        // S-21: nothing more goes through a completed session.
        if (room.startsWith("session:") && (msg.type === "chat.message" || msg.type === "question") && (await isCompleted(room.slice(8)))) return send(ws, { op: "error", room, error: COMPLETED });
        const talks = room.startsWith("session:") && (msg.type === "chat.message" || msg.type === "question") && p.kind === "user";
        if (talks ? !(await canCommunicate(p, room.slice(8))) : (await roomAccess(p, room)) !== "write") return send(ws, { op: "error", room, error: "read only" });
        await emit(room, msg.type as EventType, who(p).id, msg.data ?? {});
      }
    },
    close(ws: ServerWebSocket<Conn>) {
      sockets.delete(ws);
      for (const room of [...ws.data.rooms]) leave(getServer(), ws, room);
    },
  };
}

function leave(server: Server<Conn>, ws: ServerWebSocket<Conn>, room: string) {
  if (!ws.data.rooms.delete(room)) return;
  if (room.startsWith("agent:")) listenStop(ws.data.p.userId);
  try { ws.unsubscribe(room); } catch {}
  presence.get(room)?.delete(ws.data.id);
  announce(server, room);
}

export const presenceFor = presenceOf;
