// Link previews for the composer (S-6 req 2): GET /api/unfurl?url= returns the page's title,
// description, image and site name. Only public http(s) addresses are fetched: every hop of a
// redirect is resolved and refused if it points at a private, loopback or link-local address.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { err, json } from "../http";

const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 4000;
const MAX_REDIRECTS = 3;

function v4(ip: string): number[] {
  return ip.split(".").map(Number);
}
// True for addresses a server should never fetch on a user's behalf.
export function isPrivateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPrivateAddress(mapped[1]!);
  if (isIP(ip) === 4) {
    const [a, b] = v4(ip) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (isIP(ip) === 6) {
    const s = ip.toLowerCase();
    return s === "::" || s === "::1" || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s);
  }
  return true;
}

async function publicUrl(raw: string): Promise<URL | string> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "not a valid url";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "only http and https links have previews";
  if (u.username || u.password) return "links with credentials have no preview";
  if (process.env.BOARDWORK_UNFURL_ALLOW_PRIVATE === "1") return u;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) return "the link's host does not resolve";
  if (addrs.some((a) => isPrivateAddress(a.address))) return "the link points at a private address";
  return u;
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(2).find((x) => x !== undefined);
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).trim();

export function readPreview(html: string, base: URL) {
  const meta = new Map<string, string>();
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attr(m[0], "property") ?? attr(m[0], "name"))?.toLowerCase();
    const content = attr(m[0], "content");
    if (key && content && !meta.has(key)) meta.set(key, decode(content));
  }
  const title = meta.get("og:title") ?? meta.get("twitter:title") ?? (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] && decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)![1]!.replace(/\s+/g, " ")));
  const description = meta.get("og:description") ?? meta.get("twitter:description") ?? meta.get("description");
  let image = meta.get("og:image") ?? meta.get("twitter:image");
  if (image) {
    try {
      const u = new URL(image, base);
      image = u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
    } catch {
      image = undefined;
    }
  }
  const site = meta.get("og:site_name") ?? base.hostname.replace(/^www\./, "");
  return { title: title || undefined, description: description?.slice(0, 300), image, site };
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let n = 0;
  while (n < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
  }
  void reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}

export async function unfurl(req: Request): Promise<Response> {
  const raw = new URL(req.url).searchParams.get("url") ?? "";
  let target = await publicUrl(raw);
  if (typeof target === "string") return err(400, target);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await fetch(target, { redirect: "manual", signal, headers: { accept: "text/html", "user-agent": "BoardworkPreview/1.0" } });
    } catch {
      return err(502, "the link could not be fetched");
    }
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = await publicUrl(new URL(loc, target).href);
      if (typeof next === "string") return err(400, next);
      target = next;
      continue;
    }
    if (!res.ok) return err(502, `the link answered ${res.status}`);
    if (!/text\/html|application\/xhtml/i.test(res.headers.get("content-type") ?? "")) {
      void res.body?.cancel();
      return json({ url: target.href, site: target.hostname.replace(/^www\./, "") });
    }
    return json({ url: target.href, ...readPreview(await readCapped(res), target) });
  }
  return err(502, "too many redirects");
}
