// Builds the Boardwork server. index.ts runs it; tests start their own on a free port.
import type { Server } from "bun";
import { handle } from "./app";
import { addPublisher } from "./events";
import { handlers, isSecure, upgrade, type Conn } from "./realtime";

export type Options = { port?: number; tls?: { cert: string; key: string }; allowInsecure?: boolean };

export function createServer(o: Options = {}): Server<Conn> {
  let server: Server<Conn>;
  server = Bun.serve<Conn>({
    port: o.port ?? 0,
    tls: o.tls,
    // S-30: an agent's inbox request may wait up to 55 seconds for a brief.
    idleTimeout: 70,
    async fetch(req, srv) {
      const path = new URL(req.url).pathname;
      if (path === "/ws") return upgrade(req, srv, !!o.allowInsecure);
      // Everything but the health check is TLS only.
      if (path !== "/health" && !o.allowInsecure && !isSecure(req, srv)) return new Response("Use https", { status: 426 });
      return handle(req);
    },
    websocket: handlers(() => server),
  });
  const remove = addPublisher((room, msg) => server.publish(room, msg));
  const stop = server.stop.bind(server);
  (server as any).stop = (force?: boolean) => (remove(), stop(force));
  return server;
}
