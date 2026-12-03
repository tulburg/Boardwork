// One Postgres client for the server (D-1). DATABASE_URL picks the database; tests use boardwork_test.
import { SQL } from "bun";

export const sql = new SQL(process.env.DATABASE_URL ?? "postgres://localhost/boardwork");
