// Serves the web app in development: Bun bundles index.html and its scripts on request.
import index from "./index.html";

const port = Number(process.env.PORT ?? 3000);
const apiUrl = process.env.BOARDWORK_API_URL ?? "http://localhost:4000";

// /api goes to the server, so the web app calls it on its own origin.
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
const server = Bun.serve({
  port,
  development: true,
  routes: {
    "/": index,
    "/api/*": proxy,
    "/ui": index,
    "/board/:id": index,
    "/session/:id": index,
    "/favicon.png": new Response(Bun.file(new URL("./public/favicon.png", import.meta.url))),
  },
});
console.log(`Boardwork web on http://localhost:${server.port}`);
