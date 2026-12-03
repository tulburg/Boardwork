// S-25: the artifacts viewer.
import { afterEach, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Artifact } from "../src/api";
import { ArtifactsView, openViewer, Preview, size, viewerPath } from "../src/pages/Artifacts";

const g = globalThis as any;
afterEach(() => { delete g.__TAURI__; delete g.open; });

const art = (id: string, kind: Artifact["kind"], f: Partial<Artifact> = {}): Artifact => ({ id, kind, title: id, type: "", size: null, url: `/api/uploads/${id}`, at: "2026-12-03T10:00:00Z", by_agent: true, ...f });
const session = { id: "s1", title: "Checkout", board_title: "Shop" };

test("opening an artifact on the web opens a new tab", async () => {
  const opened: unknown[] = [];
  g.open = (...a: unknown[]) => void opened.push(a);
  await openViewer("s1", "tl_4", "Checkout");
  expect(opened).toEqual([[`${g.location?.origin ?? ""}/artifacts/s1/tl_4`, "_blank", "noopener"]]);
});

test("on desktop it opens a new window", async () => {
  const calls: unknown[] = [];
  g.__TAURI__ = { core: { invoke: async (cmd: string, args: unknown) => void calls.push([cmd, args]) } };
  await openViewer("s1");
  expect(calls).toEqual([["open_artifact", { url: `${g.location?.origin ?? ""}/artifacts/s1`, title: "Artifacts" }]]);
});

test("the viewer lists the session's artifacts and shows the chosen one", () => {
  const list = [art("upl_a", "image", { title: "shot.png", size: 2048 }), art("upl_b", "code", { title: "main.rs" })];
  const html = renderToString(<ArtifactsView session={session} artifacts={list} current="upl_b" onPick={() => {}} />);
  expect(html).toContain("2 artifacts");
  expect(html).toContain("Image · 2 KB · by the agent");
  expect(html).toContain('aria-current="true" data-artifact="upl_b"');
  expect(viewerPath("s1", "upl_b")).toBe("/artifacts/s1/upl_b");
});

test("common types preview; designs open in the design canvas; others download", () => {
  expect(renderToString(<Preview a={art("i", "image")} />)).toContain('<img src="/api/uploads/i"');
  expect(renderToString(<Preview a={art("v", "video")} />)).toContain("<video");
  expect(renderToString(<Preview a={art("a", "audio")} />)).toContain("<audio");
  const design = renderToString(<Preview a={art("tl_1", "design", { url: "https://design.example/x" })} />);
  expect(design).toContain("data-canvas");
  expect(design).toContain('src="https://design.example/x"');
  expect(design).toContain("sandbox=");
  const zip = renderToString(<Preview a={art("z", "file", { title: "a.zip", size: 5 })} />);
  expect(zip).toContain(">Download</a>");
  expect(renderToString(<Preview a={art("l", "link", { url: "https://ci.example/r" })} />)).toContain(">Open original</a>");
});

test("an empty session says what will show", () => {
  expect(renderToString(<ArtifactsView session={session} artifacts={[]} onPick={() => {}} />)).toContain("No artifacts yet");
  expect(size(3 * 1024 * 1024)).toBe("3.0 MB");
});
