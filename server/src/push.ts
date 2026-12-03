// Web push (S-28), by the standards, with WebCrypto: VAPID (RFC 8292) signs an ES256 token for the
// push service, and the payload is encrypted for the browser with aes128gcm (RFC 8291). Pushes go
// only to known push services, so a subscription cannot point the server at arbitrary hosts.
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "./db";

const subtle = crypto.subtle;
export const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
export const unb64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const enc = new TextEncoder();
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// Known push services. BOARDWORK_PUSH_HOSTS adds hosts (tests use a local one).
const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function pushHostAllowed(endpoint: string) {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  const extra = (process.env.BOARDWORK_PUSH_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean);
  if (extra.includes(u.host)) return true;
  return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname));
}

type Vapid = { publicKey: string; privateJwk: JsonWebKey };
let vapid: Promise<Vapid> | null = null;

// From BOARDWORK_VAPID_PUBLIC_KEY and BOARDWORK_VAPID_PRIVATE_KEY (base64url, raw), else made once
// and kept under BOARDWORK_DATA.
export function vapidKeys(): Promise<Vapid> {
  return (vapid ??= (async () => {
    const pub = process.env.BOARDWORK_VAPID_PUBLIC_KEY, priv = process.env.BOARDWORK_VAPID_PRIVATE_KEY;
    if (pub && priv) {
      const raw = unb64u(pub);
      return { publicKey: pub, privateJwk: { kty: "EC", crv: "P-256", x: b64u(raw.slice(1, 33)), y: b64u(raw.slice(33, 65)), d: priv, ext: true } };
    }
    const file = join(process.env.BOARDWORK_DATA ?? ".data", "vapid.json");
    const f = Bun.file(file);
    if (await f.exists()) return (await f.json()) as Vapid;
    const kp = (await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const v: Vapid = { publicKey: b64u(await subtle.exportKey("raw", kp.publicKey)), privateJwk: await subtle.exportKey("jwk", kp.privateKey) };
    await mkdir(join(file, ".."), { recursive: true });
    await Bun.write(file, JSON.stringify(v));
    return v;
  })());
}
export const resetVapidForTests = () => { vapid = null; };

// The VAPID header for one push service: an ES256 token for its origin and our public key.
export async function vapidHeader(endpoint: string, subject: string) {
  const v = await vapidKeys();
  const key = await subtle.importKey("jwk", v.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, bs(enc.encode(`${head}.${body}`)));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.publicKey}`;
}

const bs = (u: Uint8Array | ArrayBuffer) => u as BufferSource;
async function hkdf(salt: Uint8Array, ikm: Uint8Array | ArrayBuffer, info: Uint8Array, bytes: number) {
  const k = await subtle.importKey("raw", bs(ikm), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: bs(salt), info: bs(info) }, k, bytes * 8));
}

// RFC 8291: one aes128gcm record for the browser holding the subscription.
export async function encrypt(payload: Uint8Array, p256dh: string, auth: string) {
  const ua = unb64u(p256dh), secret = unb64u(auth);
  const eph = (await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const as = new Uint8Array(await subtle.exportKey("raw", eph.publicKey));
  const uaKey = await subtle.importKey("raw", bs(ua), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = await subtle.deriveBits({ name: "ECDH", public: uaKey }, eph.privateKey, 256);
  const ikm = await hkdf(secret, shared, cat(enc.encode("WebPush: info\0"), ua, as), 32);
  const salt = new Uint8Array(randomBytes(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await subtle.importKey("raw", bs(cek), "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: bs(nonce) }, key, bs(cat(payload, new Uint8Array([2])))));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return cat(salt, rs, new Uint8Array([as.length]), as, ct);
}

export type Subscription = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };

// Sends one push. A push service answering 404 or 410 has dropped the subscription, so we do too.
export async function sendPush(s: Subscription, data: object, subject: string) {
  if (!pushHostAllowed(s.endpoint)) return { ok: false, status: 0 };
  const body = await encrypt(enc.encode(JSON.stringify(data)), s.p256dh, s.auth);
  const r = await fetch(s.endpoint, {
    method: "POST",
    headers: { authorization: await vapidHeader(s.endpoint, subject), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "normal" },
    body, tls: { rejectUnauthorized: !process.env.BOARDWORK_PUSH_HOSTS },
  } as RequestInit).catch(() => null);
  if (r && (r.status === 404 || r.status === 410)) await sql`delete from push_subscriptions where id = ${s.id}`;
  return { ok: !!r && r.ok, status: r?.status ?? 0 };
}

export async function subscribe(userId: string, sub: { endpoint: string; p256dh: string; auth: string }) {
  const id = `push_${randomBytes(8).toString("base64url")}`;
  await sql`insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values (${id}, ${userId}, ${sub.endpoint}, ${sub.p256dh}, ${sub.auth})
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`;
}

export async function unsubscribe(userId: string, endpoint: string) {
  await sql`delete from push_subscriptions where user_id = ${userId} and endpoint = ${endpoint}`;
}

export async function subscriptionsOf(userId: string): Promise<Subscription[]> {
  return (await sql`select id, user_id, endpoint, p256dh, auth from push_subscriptions where user_id = ${userId}`) as Subscription[];
}
