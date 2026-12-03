// S-28: notifications by push, and the events that send them.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "../src/db";
import { pushHostAllowed, unb64u } from "../src/push";
import { issueAgentToken } from "../src/tokens";
import { api, board, member, session, tlsServer, user } from "../../test/helpers";

const subtle = crypto.subtle;
const enc = new TextEncoder();
const bs = (u: Uint8Array | ArrayBuffer) => u as BufferSource;
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt: Uint8Array, ikm: ArrayBuffer | Uint8Array, info: Uint8Array, n: number) {
  const k = await subtle.importKey("raw", bs(ikm), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: bs(salt), info: bs(info) }, k, n * 8));
}

// A browser: its key pair and auth secret, and what it would decrypt from a push.
async function browser() {
  const kp = (await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const pub = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const decrypt = async (body: Uint8Array) => {
    const salt = body.slice(0, 16), idlen = body[20]!, as = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
    const asKey = await subtle.importKey("raw", bs(as), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = await subtle.deriveBits({ name: "ECDH", public: asKey }, kp.privateKey, 256);
    const ikm = await hkdf(auth, shared, cat(enc.encode("WebPush: info\0"), pub, as), 32);
    const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
    const key = await subtle.importKey("raw", bs(cek), "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: bs(nonce) }, key, bs(ct)));
    expect(plain.at(-1)).toBe(2);
    return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
  };
  return { keys: { p256dh: Buffer.from(pub).toString("base64url"), auth: Buffer.from(auth).toString("base64url") }, decrypt };
}

// A push service on localhost that keeps what it receives.
type Got = { path: string; headers: Headers; body: Uint8Array };
const got: Got[] = [];
let waiters: (() => void)[] = [];
const service = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/gone")) return new Response("", { status: 410 });
    got.push({ path, headers: req.headers, body: new Uint8Array(await req.arrayBuffer()) });
    for (const w of waiters.splice(0)) w();
    return new Response("", { status: 201 });
  },
});
const pushFor = async (path: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const g = got.find((x) => x.path === path);
    if (g) return g;
    await new Promise<void>((r) => { waiters.push(r); setTimeout(r, 100); });
  }
  throw new Error(`no push to ${path}`);
};

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string;
beforeAll(async () => {
  process.env.BOARDWORK_PUSH_HOSTS = `localhost:${service.port}`;
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
});
afterAll(() => { srv.stop(true); service.stop(true); delete process.env.BOARDWORK_PUSH_HOSTS; });

async function subscribed(token: string, path: string) {
  const b = await browser();
  const r = await api(base, "/api/push/subscriptions", { method: "POST", token, body: { endpoint: `http://localhost:${service.port}${path}`, keys: b.keys } });
  expect(r.status).toBe(201);
  return b;
}

describe("push", () => {
  test("blocking a session on a question to user X sends X a push notification", async () => {
    const x = await user(), owner = await user();
    const b = await board(owner.id);
    await member(b, x.id);
    const s = await session(b, x.id, "Checkout");
    const agent = (await issueAgentToken(x.id, s)).token;
    const br = await subscribed(x.token, `/x-${s}`);
    const q = await api(base, `/api/sessions/${s}/questions`, { method: "POST", token: agent, body: { text: "Cards or wallets first?", target: "author" } });
    expect(q.status).toBe(201);
    const push = await pushFor(`/x-${s}`);
    expect(push.headers.get("content-encoding")).toBe("aes128gcm");
    // The VAPID token is signed by the key the server publishes.
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(push.headers.get("authorization")!)!;
    expect(k).toBe((await api(base, "/api/push/key", { token: x.token })).data.public_key);
    const [h, p, sig] = jwt!.split(".");
    const key = await subtle.importKey("raw", bs(unb64u(k!)), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bs(unb64u(sig!)), bs(enc.encode(`${h}.${p}`)))).toBe(true);
    expect(JSON.parse(Buffer.from(p!, "base64url").toString()).aud).toBe(`http://localhost:${service.port}`);
    // And the browser can read it.
    const data = await br.decrypt(push.body);
    expect(data).toMatchObject({ kind: "question", url: `/session/${s}` });
    expect(data.title).toBe("Checkout is blocked on a question for you");
    expect(data.body).toBe("Cards or wallets first?");
  });

  test("a push service that answers 410 loses the subscription", async () => {
    const x = await user();
    const b = await board(x.id);
    const s = await session(b, x.id);
    await subscribed(x.token, `/gone-${s}`);
    const agent = (await issueAgentToken(x.id, s)).token;
    await api(base, `/api/sessions/${s}/questions`, { method: "POST", token: agent, body: { text: "Which colour?" } });
    for (let i = 0; i < 30 && (await sql`select 1 from push_subscriptions where user_id = ${x.id}`).length; i++) await Bun.sleep(50);
    expect((await sql`select 1 from push_subscriptions where user_id = ${x.id}`).length).toBe(0);
  });

  test("subscriptions only go to known push services", async () => {
    const x = await user();
    const b = await browser();
    for (const endpoint of ["https://evil.example/push", "http://169.254.169.254/x", "not a url"]) {
      expect((await api(base, "/api/push/subscriptions", { method: "POST", token: x.token, body: { endpoint, keys: b.keys } })).status).toBe(400);
    }
    expect(pushHostAllowed("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(pushHostAllowed("https://web.push.apple.com/abc")).toBe(true);
    expect(pushHostAllowed("http://fcm.googleapis.com/x")).toBe(false);
    expect(pushHostAllowed("https://fcm.googleapis.com.evil.example/x")).toBe(false);
  });
});

describe("what notifies", () => {
  const kinds = async (u: string) => (await sql`select kind, title from notifications where user_id = ${u} and not for_agent order by id`).map((r: any) => r.kind);

  test("a question to the supervisor or the watchers notifies them", async () => {
    const owner = await user(), ada = await user(), eve = await user();
    const b = await board(owner.id);
    await member(b, ada.id);
    await member(b, eve.id);
    const s = await session(b, ada.id);
    await api(base, `/api/sessions/${s}/watch`, { method: "PUT", token: eve.token });
    const agent = (await issueAgentToken(ada.id, s)).token;
    await api(base, `/api/sessions/${s}/questions`, { method: "POST", token: agent, body: { text: "Budget?", target: "supervisor" } });
    expect(await kinds(owner.id)).toEqual(["question"]);
    await api(base, `/api/sessions/${s}/questions`, { method: "POST", token: agent, body: { text: "Copy?", target: "watchers" } });
    expect(await kinds(eve.id)).toEqual(["question"]);
    expect(await kinds(ada.id)).toEqual([]);
  });

  test("messages on a watched session and its completion notify watchers, not the sender", async () => {
    const owner = await user(), eve = await user();
    const b = await board(owner.id);
    await member(b, eve.id);
    const s = await session(b, owner.id);
    for (const t of [owner.token, eve.token]) await api(base, `/api/sessions/${s}/watch`, { method: "PUT", token: t });
    await api(base, `/api/sessions/${s}/chat`, { method: "POST", token: owner.token, body: { body: "Starting now" } });
    await api(base, `/api/sessions/${s}/timeline`, { method: "POST", token: owner.token, body: { kind: "message", body: "Use the new palette" } });
    expect(await kinds(eve.id)).toEqual(["message", "message"]);
    expect(await kinds(owner.id)).toEqual([]);
    await api(base, `/api/sessions/${s}/state`, { method: "POST", token: owner.token, body: { state: "completed" } });
    expect(await kinds(eve.id)).toEqual(["message", "message", "completed"]);
    expect(await kinds(owner.id)).toEqual([]);
  });

  test("a mention is not also sent as a message notification", async () => {
    const owner = await user(), eve = await user();
    const b = await board(owner.id);
    await member(b, eve.id);
    const s = await session(b, owner.id);
    await api(base, `/api/sessions/${s}/watch`, { method: "PUT", token: eve.token });
    const [{ login }] = await sql`select login from users where id = ${eve.id}`;
    await api(base, `/api/sessions/${s}/chat`, { method: "POST", token: owner.token, body: { body: `@${login} look` } });
    expect(await kinds(eve.id)).toEqual(["mention"]);
  });

  test("users choose which events notify them", async () => {
    const owner = await user(), eve = await user();
    const b = await board(owner.id);
    await member(b, eve.id);
    const s = await session(b, owner.id);
    await api(base, `/api/sessions/${s}/watch`, { method: "PUT", token: eve.token });
    expect((await api(base, "/api/me/notification-settings", { token: eve.token })).data.notify).toEqual({ mention: true, question: true, message: true, completed: true, agent: true });
    const r = await api(base, "/api/me/notification-settings", { method: "PUT", token: eve.token, body: { notify: { message: false } } });
    expect(r.data.notify.message).toBe(false);
    await api(base, `/api/sessions/${s}/chat`, { method: "POST", token: owner.token, body: { body: "quiet" } });
    expect(await kinds(eve.id)).toEqual([]);
    const agent = (await issueAgentToken(owner.id, s)).token;
    expect((await api(base, "/api/me/notification-settings", { token: agent })).status).toBe(403);
  });
});
