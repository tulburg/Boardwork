// The secure socket layer (S-2). Clients connect to /ws over TLS with a token, join board and
// session rooms they have access to, replay what they missed, and see who else is there.
import type { Server, ServerWebSocket } from "bun";
import { roomAccess } from "./access";
import { emit, eventsSince, EVENT_TYPES, type EventType } from "./events";
import { principalFor, type Principal } from "./tokens";

export type Conn = { id: string; p: Principal; rooms: Set<string> };
const presence = new Map<string, Map<string, { kind: string; id: string }>>();
let seq = 0;

// Browsers cannot set headers on a WebSocket, so the token may also come as a subprotocol "bw-token.<token>".
function tokenFrom(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  const proto = req.headers.get("sec-websocket-protocol") ?? "";
  const t = proto.split(",").map((s) => s.trim()).find((s) => s.startsWith("bw-token."));
  return t ? t.slice("bw-token.".length) : null;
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

const who = (p: Principal) => (p.kind === "agent" ? { kind: "agent", id: `agent:${p.sessionId}:${p.userId}` } : { kind: "user", id: p.userId });
const send = (ws: ServerWebSocket<Conn>, msg: object): void => { ws.send(JSON.stringify(msg)); };

function presenceOf(room: string) {
  const seen = new Map<string, { kind: string; id: string }>();
  for (const v of presence.get(room)?.values() ?? []) seen.set(v.id, v);
  return [...seen.values()];
}
function announce(server: Server<Conn>, room: string) {
  server.publish(room, JSON.stringify({ op: "presence", room, members: presenceOf(room), at: new Date().toISOString() }));
}

export function handlers(getServer: () => Server<Conn>) {
  return {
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
        announce(getServer(), room);
      } else if (msg.op === "leave") {
        leave(getServer(), ws, String(msg.room ?? ""));
      } else if (msg.op === "publish") {
        const room = String(msg.room ?? "");
        if (!rooms.has(room)) return send(ws, { op: "error", room, error: "join first" });
        if (!EVENT_TYPES.includes(msg.type) || msg.type === "presence") return send(ws, { op: "error", error: "unknown type" });
        if ((await roomAccess(p, room)) !== "write") return send(ws, { op: "error", room, error: "read only" });
        await emit(room, msg.type as EventType, who(p).id, msg.data ?? {});
      }
    },
    close(ws: ServerWebSocket<Conn>) {
      for (const room of [...ws.data.rooms]) leave(getServer(), ws, room);
    },
  };
}

function leave(server: Server<Conn>, ws: ServerWebSocket<Conn>, room: string) {
  if (!ws.data.rooms.delete(room)) return;
  try { ws.unsubscribe(room); } catch {}
  presence.get(room)?.delete(ws.data.id);
  announce(server, room);
}

export const presenceFor = presenceOf;
