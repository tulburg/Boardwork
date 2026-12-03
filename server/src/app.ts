// The Boardwork server. Routes are added by later specs; for now it answers a health check.
export function handle(req: Request): Response {
  const url = new URL(req.url);
  if (req.method === "GET" && url.pathname === "/health") {
    return Response.json({ ok: true, name: "boardwork" });
  }
  return new Response("Not found", { status: 404 });
}
