import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { api, board, connect, member, tlsServer, user } from "../../test/helpers";

let srv: Awaited<ReturnType<typeof tlsServer>>, base: string, wsUrl: string;
beforeAll(async () => {
  srv = await tlsServer();
  base = `https://localhost:${srv.port}`;
  wsUrl = `wss://localhost:${srv.port}/ws`;
});
afterAll(() => { srv.stop(true); });

async function upload(token: string, name: string, type: string, body: string) {
  const r = await fetch(`${base}/api/uploads?name=${encodeURIComponent(name)}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": type }, body, tls: { rejectUnauthorized: false } } as any);
  return { status: r.status, data: (await r.json()) as any };
}
const get = (path: string, token: string) => fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}` }, tls: { rejectUnauthorized: false } } as any);

describe("board from a brief", () => {
  test("a new board is visible only to its creator", async () => {
    const me = await user(), other = await user();
    const r = await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "# Bug hunt\nFind the crash." } });
    expect(r.status).toBe(201);
    expect(r.data.board).toMatchObject({ visibility: "private", role: "owner" });
    expect(r.data.board.members.map((m: any) => m.id)).toEqual([me.id]);
    expect((await api(base, `/api/boards/${r.data.board.id}`, { token: other.token })).status).toBe(404);
    expect((await api(base, `/api/boards/${r.data.board.id}/brief`, { token: other.token })).status).toBe(404);
    expect((await api(base, "/api/boards", { token: other.token })).data.boards.map((b: any) => b.id)).not.toContain(r.data.board.id);
  });

  test("a brief with a file, a board link and a URL saves all three", async () => {
    const me = await user();
    const other = await board(me.id, "Design system");
    const f = await upload(me.token, "notes.pdf", "application/pdf", "%PDF-1.4 notes");
    expect(f.status).toBe(201);
    const r = await api(base, "/api/boards", { method: "POST", token: me.token, body: {
      brief: "MVP for the recipe app",
      attachments: [
        { kind: "file", upload: f.data.upload.id },
        { kind: "board", board: other },
        { kind: "link", url: "https://example.com/research", title: "Research", site: "example.com" },
      ],
    } });
    expect(r.status).toBe(201);
    const b = await api(base, `/api/boards/${r.data.board.id}/brief`, { token: me.token });
    expect(b.data.brief.attachments).toEqual([
      { kind: "file", upload: f.data.upload.id, name: "notes.pdf", type: "application/pdf", size: 14 },
      { kind: "board", board: other, title: "Design system" },
      { kind: "link", url: "https://example.com/research", title: "Research", site: "example.com" },
    ]);
  });

  test("attachments must be the caller's own files and boards", async () => {
    const me = await user(), other = await user();
    const theirs = await upload(other.token, "secret.txt", "text/plain", "secret");
    const hidden = await board(other.id, "Hidden");
    const bad = async (attachments: unknown[]) => (await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "x", attachments } })).status;
    expect(await bad([{ kind: "file", upload: theirs.data.upload.id }])).toBe(400);
    expect(await bad([{ kind: "board", board: hidden }])).toBe(400);
    expect(await bad([{ kind: "link", url: "javascript:alert(1)" }])).toBe(400);
  });

  test("the chosen build setting is stored and shown in the board's settings", async () => {
    const me = await user(), m = await user();
    const r = await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "Next release", build_mode: "auto" } });
    const id = r.data.board.id;
    expect(r.data.board.build_mode).toBe("auto");
    expect((await api(base, `/api/boards/${id}/settings`, { token: me.token })).data.settings).toEqual({ build_mode: "auto", visibility: "private", draft_state: "waiting", session_privacy: null, agent_limit: 2, system_session_privacy: "unrestricted" });
    expect((await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "x" } })).data.board.build_mode).toBe("approval");
    await member(id, m.id, "member");
    expect((await api(base, `/api/boards/${id}/settings`, { method: "PATCH", token: m.token, body: { build_mode: "approval" } })).status).toBe(403);
    expect((await api(base, `/api/boards/${id}/settings`, { method: "PATCH", token: me.token, body: { build_mode: "approval" } })).data.settings.build_mode).toBe("approval");
    expect((await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "x", build_mode: "yolo" } })).status).toBe(400);
  });

  test("creating a board hands the brief to the drafting agent", async () => {
    const me = await user();
    const r = await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "Hand me off" } });
    expect(r.data.board.draft_state).toBe("waiting");
    const c = await connect(wsUrl, me.token);
    c.send({ op: "join", room: `board:${r.data.board.id}`, since: "0" });
    const ev = await c.next((m) => m.op === "event" && m.type === "board.brief");
    expect(ev.data).toEqual({ version: 1, handoff: "drafting-agent", draft_state: "waiting" });
    c.close();
  });

  test("editing the brief keeps earlier versions", async () => {
    const me = await user(), watcher = await user();
    const r = await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "First draft" } });
    const id = r.data.board.id;
    const e = await api(base, `/api/boards/${id}/brief`, { method: "PUT", token: me.token, body: { markdown: "Second draft" } });
    expect(e.status).toBe(200);
    expect(e.data.brief).toMatchObject({ version: 2, markdown: "Second draft" });
    expect(e.data.versions.map((v: any) => v.version)).toEqual([2, 1]);
    expect((await api(base, `/api/boards/${id}/brief/1`, { token: me.token })).data.brief.markdown).toBe("First draft");
    await member(id, watcher.id, "watcher");
    expect((await api(base, `/api/boards/${id}/brief`, { method: "PUT", token: watcher.token, body: { markdown: "nope" } })).status).toBe(403);
    expect((await api(base, `/api/boards/${id}/brief`, { token: watcher.token })).data.brief.markdown).toBe("Second draft");
  });

  test("uploads are readable by their owner and the board's members only, and never run as pages", async () => {
    const me = await user(), m = await user(), stranger = await user();
    const img = await upload(me.token, "shot.png", "image/png", "png-bytes");
    const svg = await upload(me.token, "x.svg", "image/svg+xml", "<svg onload=alert(1)>");
    expect((await get(img.data.upload.url, stranger.token)).status).toBe(404);
    const r = await api(base, "/api/boards", { method: "POST", token: me.token, body: { brief: "Pics", attachments: [{ kind: "image", upload: img.data.upload.id }, { kind: "file", upload: svg.data.upload.id }] } });
    await member(r.data.board.id, m.id, "member");
    const ok = await get(img.data.upload.url, m.token);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("png-bytes");
    expect(ok.headers.get("content-type")).toBe("image/png");
    const s = await get(svg.data.upload.url, m.token);
    expect(s.headers.get("content-type")).toBe("application/octet-stream");
    expect(s.headers.get("content-disposition")).toStartWith("attachment");
    expect((await get(img.data.upload.url, stranger.token)).status).toBe(404);
  });
});
