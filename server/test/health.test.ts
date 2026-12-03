import { expect, test } from "bun:test";
import { handle } from "../src/app";

test("GET /health answers ok", async () => {
  const res = handle(new Request("http://localhost/health"));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, name: "boardwork" });
});

test("unknown routes are 404", () => {
  expect(handle(new Request("http://localhost/nope")).status).toBe(404);
});
