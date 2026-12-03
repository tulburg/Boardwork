// S-25: a session's artifacts.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { kindOf } from "../src/artifacts";
import { issueAgentToken } from "../src/tokens";
import { api, board, connect, member, session, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

const put = (s: string, token: string, name: string, type: string, body: string) =>
  fetch(`${base}/api/sessions/${s}/artifacts?name=${encodeURIComponent(name)}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": type }, body, tls: { rejectUnauthorized: false } } as any)
    .then(async (r) => ({ status: r.status, data: await r.json() as any }));

test("the session's agent uploads artifacts; they list with designs and output links, newest first", async () => {
  const me = await user();
  const b = await board(me.id);
  const s = await session(b, me.id);
  const agent = await issueAgentToken(me.id, s);
  const ws = await connect(wsUrl, me.token);
  ws.send({ op: "join", room: `session:${s}` });
  await ws.next((x) => x.op === "joined");

  const md = await put(s, agent.token, "notes.md", "text/markdown", "# Notes\n");
  expect(md.status).toBe(201);
  expect(md.data.artifact.kind).toBe("markdown");
  expect((await ws.next((x) => x.op === "event" && x.type === "session.artifact")).data.artifact.title).toBe("notes.md");
  ws.close();
  await api(base, `/api/sessions/${s}/timeline`, { method: "POST", token: agent.token, body: { kind: "design", body: "Checkout", data: { url: "https://design.example/checkout", title: "Checkout" } } });
  await api(base, `/api/sessions/${s}/context`, { method: "POST", token: agent.token, body: { kind: "output", text: "Build report", ref: "https://ci.example/report.html" } });

  const r = await api(base, `/api/sessions/${s}/artifacts`, { token: me.token });
  expect(r.status).toBe(200);
  const kinds = r.data.artifacts.map((a: any) => [a.kind, a.title]);
  expect(kinds).toContainEqual(["markdown", "notes.md"]);
  expect(kinds).toContainEqual(["design", "Checkout"]);
  expect(kinds).toContainEqual(["code", "Build report"]);
  const file = r.data.artifacts.find((a: any) => a.title === "notes.md");
  expect(file.by_agent).toBe(true);
  expect(file.url).toBe(`/api/uploads/${file.id}`);
  // Listed in context.md as an output file.
  expect((await api(base, `/api/sessions/${s}/context.md`, { token: me.token })).data).toContain(`notes.md`);
  // Readable by board members.
  const ada = await user();
  await member(b, ada.id, "watcher");
  const got = await fetch(`${base}${file.url}`, { headers: { authorization: `Bearer ${ada.token}` }, tls: { rejectUnauthorized: false } } as any);
  expect(await got.text()).toBe("# Notes\n");
});

test("people shared into the session read its artifacts; others do not", async () => {
  const me = await user(), guest = await user(), stranger = await user();
  const b = await board(me.id);
  const s = await session(b, me.id);
  const up = await put(s, me.token, "shot.png", "image/png", "png");
  const link = (await api(base, `/api/sessions/${s}/links`, { method: "POST", token: me.token, body: { access: "view" } })).data.link;
  expect((await api(base, `/api/session-links/${link.url.split("/").pop()}/join`, { method: "POST", token: guest.token })).status).toBe(200);
  const get = (t: string) => fetch(`${base}${up.data.artifact.url}`, { headers: { authorization: `Bearer ${t}` }, tls: { rejectUnauthorized: false } } as any);
  expect((await get(guest.token)).status).toBe(200);
  expect((await get(stranger.token)).status).toBe(404);
  expect((await api(base, `/api/sessions/${s}/artifacts`, { token: stranger.token })).status).toBe(404);
});

test("watchers cannot add artifacts, and empty files are refused", async () => {
  const me = await user(), eve = await user();
  const b = await board(me.id);
  await member(b, eve.id, "watcher");
  const s = await session(b, me.id);
  expect((await put(s, eve.token, "a.txt", "text/plain", "hi")).status).toBe(403);
  expect((await put(s, me.token, "a.txt", "text/plain", "")).status).toBe(400);
});

test("video and audio play inline; html and svg still download", async () => {
  const me = await user();
  const b = await board(me.id);
  const s = await session(b, me.id);
  const head = async (name: string, type: string) => {
    const up = await put(s, me.token, name, type, "x");
    const r = await fetch(`${base}${up.data.artifact.url}`, { headers: { authorization: `Bearer ${me.token}` }, tls: { rejectUnauthorized: false } } as any);
    return [r.headers.get("content-type"), r.headers.get("content-disposition")!.split(";")[0]];
  };
  expect(await head("clip.mp4", "video/mp4")).toEqual(["video/mp4", "inline"]);
  expect(await head("v.mp3", "audio/mpeg")).toEqual(["audio/mpeg", "inline"]);
  expect(await head("page.html", "text/html")).toEqual(["application/octet-stream", "attachment"]);
  expect(await head("x.svg", "image/svg+xml")).toEqual(["application/octet-stream", "attachment"]);
});

test("kinds come from the type and the name", () => {
  expect(kindOf("image/png", "a.png")).toBe("image");
  expect(kindOf("application/octet-stream", "main.rs")).toBe("code");
  expect(kindOf("text/plain", "out.log")).toBe("text");
  expect(kindOf("application/pdf", "spec")).toBe("pdf");
  expect(kindOf("", "README.md")).toBe("markdown");
  expect(kindOf("application/zip", "a.zip")).toBe("file");
});
