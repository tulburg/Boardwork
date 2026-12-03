// Serves the web app in development: Bun bundles index.html and its scripts on request. /api,
// /auth and the /ws socket go to the Boardwork server, so the app and its sign-in cookie live on
// one origin.
import type { ServerWebSocket } from "bun";
import index from "./index.html";

const port = Number(process.env.PORT ?? 3000);
const apiUrl = process.env.BOARDWORK_API_URL ?? "http://localhost:4000";
const wsUrl = apiUrl.replace(/^http/, "ws") + "/ws";

async function proxy(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const headers = new Headers(req.headers);
  headers.delete("host");
  try {
    return await fetch(apiUrl + u.pathname + u.search, { method: req.method, headers, body: req.body, redirect: "manual", tls: { rejectUnauthorized: false } } as RequestInit);
  } catch {
    return Response.json({ error: "the Boardwork server is not running" }, { status: 502 });
  }
}

// One upstream socket per browser socket; messages queue until the upstream is open.
type Pipe = { cookie: string; origin: string; auth: string; protocols: string[]; up?: WebSocket; queue: string[] };

const server = Bun.serve<Pipe>({
  port,
  development: true,
  idleTimeout: 70,
  routes: {
    "/": index,
    "/ui": index,
    "/new": index,
    "/signin": index,
    "/board/:id": index,
    "/board/:id/:tab": index,
    "/session/:id": index,
    "/session/:id/:tab": index,
    "/join/:token": index,
    "/share/:token": index,
    "/artifacts/:id": index,
    "/artifacts/:id/:artifact": index,
    "/api/*": proxy,
    "/auth/*": proxy,
    // S-20: agent invite links and the MCP script are served by the Boardwork server.
    "/invite/*": proxy,
    "/agent/*": proxy,
    // S-29: the one-time links that pair a personal agent.
    "/connect/*": proxy,
    "/connect-agent": index,
    "/agent-requests/:id": index,
    "/orgs": index,
    "/orgs/:id": index,
    "/orgs/:id/rulebook": index,
    "/settings/notifications": index,
    // The service worker must be served from the root to control the whole app (S-28).
    "/sw.js": new Response(Bun.file(new URL("./public/sw.js", import.meta.url)), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" } }),
    "/favicon.png": new Response(Bun.file(new URL("./public/favicon.png", import.meta.url))),
  },
  fetch(req, srv) {
    if (new URL(req.url).pathname === "/ws") {
      // S-30: agents send their token as a Bearer header or a "bw-token.<token>" subprotocol; pass both on.
      const protocols = (req.headers.get("sec-websocket-protocol") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
      const ok = srv.upgrade(req, {
        data: { cookie: req.headers.get("cookie") ?? "", origin: req.headers.get("origin") ?? "", auth: req.headers.get("authorization") ?? "", protocols, queue: [] },
        headers: protocols.includes("boardwork") ? { "Sec-WebSocket-Protocol": "boardwork" } : undefined,
      });
      return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
    }
    return new Response("Not found", { status: 404 });
  },
  websocket: {
    open(ws: ServerWebSocket<Pipe>) {
      const headers: Record<string, string> = { cookie: ws.data.cookie, origin: ws.data.origin };
      if (ws.data.auth) headers.authorization = ws.data.auth;
      const up = new WebSocket(wsUrl, { headers, protocols: ws.data.protocols.length ? ws.data.protocols : undefined, tls: { rejectUnauthorized: false } } as any);
      ws.data.up = up;
      up.onopen = () => { for (const m of ws.data.queue.splice(0)) up.send(m); };
      up.onmessage = (e) => ws.send(String(e.data));
      up.onclose = (e) => ws.close(e.code === 1005 ? 1000 : e.code, e.reason);
      up.onerror = () => ws.close(1011, "the Boardwork server is not running");
    },
    message(ws: ServerWebSocket<Pipe>, msg) {
      const m = String(msg);
      if (ws.data.up?.readyState === WebSocket.OPEN) ws.data.up.send(m);
      else ws.data.queue.push(m);
    },
    close(ws: ServerWebSocket<Pipe>) {
      ws.data.up?.close();
    },
  },
});
console.log(`Boardwork web on http://localhost:${server.port}`);
