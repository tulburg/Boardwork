import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { handle } from "../src/app";
import { isPrivateAddress, readPreview } from "../src/routes/unfurl";
import { user } from "../../test/helpers";

let site: ReturnType<typeof Bun.serve>, token: string;
const page = `<!doctype html><html><head><title>Fallback title</title>
<meta property="og:title" content="Boardwork &amp; friends">
<meta name="description" content="Plan with agents">
<meta property="og:image" content="/card.png"></head><body>hi</body></html>`;

beforeAll(async () => {
  site = Bun.serve({ port: 0, fetch(req) {
    const p = new URL(req.url).pathname;
    if (p === "/page") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (p === "/hop") return new Response(null, { status: 302, headers: { location: "/page" } });
    if (p === "/doc.pdf") return new Response("%PDF", { headers: { "content-type": "application/pdf" } });
    return new Response("no", { status: 404 });
  } });
  token = (await user()).token;
});
afterAll(() => { site.stop(true); delete process.env.BOARDWORK_UNFURL_ALLOW_PRIVATE; });

const call = (url: string, t: string | null = token) =>
  handle(new Request(`http://x/api/unfurl?url=${encodeURIComponent(url)}`, { headers: t ? { authorization: `Bearer ${t}` } : {} }));

describe("link previews", () => {
  test("needs a signed-in caller", async () => {
    expect((await call("https://example.com", null)).status).toBe(401);
  });

  test("refuses private, loopback and non-http addresses", async () => {
    delete process.env.BOARDWORK_UNFURL_ALLOW_PRIVATE;
    for (const u of [`http://localhost:${site.port}/page`, "http://127.0.0.1/", "http://10.0.0.5/", "http://[::1]/", "http://169.254.169.254/latest/meta-data", "file:///etc/passwd", "http://user:pw@example.com/"]) {
      const r = await call(u);
      expect(r.status).toBe(400);
    }
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
  });

  test("returns the title, description, image and site, following redirects", async () => {
    process.env.BOARDWORK_UNFURL_ALLOW_PRIVATE = "1";
    const r = await call(`http://localhost:${site.port}/hop`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      url: `http://localhost:${site.port}/page`,
      title: "Boardwork & friends",
      description: "Plan with agents",
      image: `http://localhost:${site.port}/card.png`,
      site: "localhost",
    });
  });

  test("a link to a file returns just its site", async () => {
    process.env.BOARDWORK_UNFURL_ALLOW_PRIVATE = "1";
    const r = await call(`http://localhost:${site.port}/doc.pdf`);
    expect(await r.json()).toEqual({ url: `http://localhost:${site.port}/doc.pdf`, site: "localhost" });
  });

  test("falls back to the page title", () => {
    expect(readPreview("<title>\n  Plain  page </title>", new URL("https://www.example.com/a")).title).toBe("Plain page");
    expect(readPreview("<title>x</title>", new URL("https://www.example.com/a")).site).toBe("example.com");
  });
});
