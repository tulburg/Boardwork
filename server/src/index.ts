import { migrate } from "./migrate";
import { createServer } from "./server";

// TLS_CERT and TLS_KEY point at PEM files. Without them the server only accepts plain ws when
// BOARDWORK_ALLOW_INSECURE=1, which the dev script sets for localhost.
const cert = process.env.TLS_CERT, key = process.env.TLS_KEY;
await migrate();
const server = createServer({
  port: Number(process.env.PORT ?? 4000),
  tls: cert && key ? { cert: await Bun.file(cert).text(), key: await Bun.file(key).text() } : undefined,
  allowInsecure: process.env.BOARDWORK_ALLOW_INSECURE === "1",
});
console.log(`Boardwork server on ${server.url}`);
