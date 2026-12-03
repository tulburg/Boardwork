import { handle } from "./app";

const port = Number(process.env.PORT ?? 4000);
const server = Bun.serve({ port, fetch: handle });
console.log(`Boardwork server on http://localhost:${server.port}`);
