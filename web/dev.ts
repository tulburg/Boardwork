// Serves the web app in development: Bun bundles index.html and its scripts on request.
import index from "./index.html";

const port = Number(process.env.PORT ?? 3000);
const server = Bun.serve({
  port,
  development: true,
  routes: {
    "/": index,
    "/ui": index,
    "/board/:id": index,
    "/session/:id": index,
    "/favicon.png": new Response(Bun.file(new URL("./public/favicon.png", import.meta.url))),
  },
});
console.log(`Boardwork web on http://localhost:${server.port}`);
