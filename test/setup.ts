// Runs before every test file: points the server at the test database, resets it, migrates it,
// and makes a self-signed TLS certificate so socket tests run over wss.
import { $ } from "bun";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.DATABASE_URL ??= "postgres://localhost/boardwork_test";
// Uploads go to a temporary folder, not the project.
process.env.BOARDWORK_DATA = join(tmpdir(), `boardwork-test-data-${process.pid}`);
const { sql } = await import("../server/src/db");
const { migrate } = await import("../server/src/migrate");
await sql.unsafe("drop schema public cascade; create schema public;");
await migrate();

const dir = join(tmpdir(), "boardwork-test-tls");
if (!existsSync(join(dir, "cert.pem"))) {
  mkdirSync(dir, { recursive: true });
  await $`openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost -keyout ${join(dir, "key.pem")} -out ${join(dir, "cert.pem")}`.quiet();
}
process.env.TEST_TLS_CERT = join(dir, "cert.pem");
process.env.TEST_TLS_KEY = join(dir, "key.pem");
