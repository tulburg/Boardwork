// Builds the Boardwork server. index.ts runs it; tests start their own on a free port.
import type { Server } from "bun";
import { handle } from "./app";
import { addPublisher } from "./events";
import { handlers, upgrade, type Conn } from "./realtime";

export type Options = { port?: number; tls?: { cert: string; key: string }; allowInsecure?: boolean };

export function createServer(o: Options = {}): Server<Conn> {
  let server: Server<Conn>;
  server = Bun.serve<Conn>({
    port: o.port ?? 0,
    tls: o.tls,
    async fetch(req, srv) {
      if (new URL(req.url).pathname === "/ws") return upgrade(req, srv, !!o.allowInsecure);
      return handle(req);
    },
    websocket: handlers(() => server),
  });
  const remove = addPublisher((room, msg) => server.publish(room, msg));
  const stop = server.stop.bind(server);
  (server as any).stop = (force?: boolean) => (remove(), stop(force));
  return server;
}
