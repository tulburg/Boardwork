// S-26: the design canvas, reviews, versions and design questions.
import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Design, DesignFrame, TimelineEntry } from "../src/api";
import { Canvas, CompareView, layout, ReviewPanel, VersionsPanel } from "../src/pages/Design";
import { Entry } from "../src/pages/Timeline";

const f = (id: string, kind: DesignFrame["kind"], position = 0): DesignFrame => ({ id, name: id, kind, html: `<h1>${id}</h1>`, width: 1280, height: 800, position, updated_at: "" });
const frames = [f("Variant A", "variant"), f("Variant B", "variant", 1), f("Cart", "page"), f("Payment", "page", 1), f("Receipt", "page", 2)];
const noop = () => {};

test("two variants and three pages appear on one canvas", () => {
  const html = renderToString(<Canvas frames={frames} />);
  expect(html).toContain('data-frames="5"');
  expect(html.match(/class="dz-frame"/g)!.length).toBe(5);
  expect(html).toContain('data-row="variant"');
  expect(html).toContain('data-row="page"');
  const l = layout(frames);
  expect(l.rows.map((r) => r.frames.length)).toEqual([2, 3]);
  expect(l.rows[1]!.y).toBeGreaterThan(l.rows[0]!.y);
  expect(l.rows[1]!.frames[2]!.x).toBe(2 * (1280 + 80));
});

test("frames run sandboxed without Boardwork's origin", () => {
  const html = renderToString(<Canvas frames={[f("A", "page")]} />);
  expect(html).toContain('sandbox="allow-scripts"');
  expect(html).not.toContain("allow-same-origin");
});

test("pinned notes show on their frames, numbered", () => {
  const notes = [{ id: "n1", frame_id: "Cart", x: 0.5, y: 0.25, body: "Bolder total", by_agent: false, login: "tolu", created_at: "", replies: [] }];
  const html = renderToString(<Canvas frames={frames} notes={notes} />);
  expect(html).toContain('class="dz-pin" style="left:50%;top:25%');
  expect(html).toContain('title="Bolder total">1</span>');
});

const design: Design = {
  frames, versions: [
    { id: "v2", version: 2, label: "", state: "pending", created_at: "", approved_at: null, approved_by: null, frames: 5 },
    { id: "v1", version: 1, label: "First pass", state: "approved", created_at: "", approved_at: "", approved_by: "tolu", frames: 3 },
  ],
  review: { id: "r", number: 2, created_at: "", notes: [{ id: "n1", frame_id: "Cart", x: 0.5, y: 0.5, body: "Bolder total", by_agent: false, login: "tolu", created_at: "", replies: [{ id: "n2", frame_id: null, x: null, y: null, body: "On it.", by_agent: true, login: "tolu", created_at: "", replies: [] }] }] },
  reviews: [{ number: 1, notes_count: 3, summary: "Spacing fixed.", done_at: "" }],
};

test("the review panel shows notes, the agent's replies and finished reviews", () => {
  const html = renderToString(<ReviewPanel design={design} canTalk pinning={false} onPinning={noop} onNote={noop} onReply={noop} />);
  expect(html).toContain("Review 2");
  expect(html).toContain("Bolder total");
  expect(html).toContain("@tolu&#x27;s agent");
  expect(html).toContain("Review 1: 3 notes addressed");
  expect(html).toContain(">Pin a note</button>");
  expect(renderToString(<ReviewPanel design={design} canTalk={false} pinning={false} onPinning={noop} onNote={noop} onReply={noop} />)).not.toContain("Pin a note");
});

test("versions show approval, and only unapproved ones offer Approve", () => {
  const html = renderToString(<VersionsPanel design={design} canTalk canWrite onApprove={noop} onSnapshot={noop} onCompare={noop} />);
  expect(html).toContain("Awaiting approval");
  expect(html).toContain("Approved by @tolu");
  expect(html.match(/>Approve<\/button>/g)!.length).toBe(1);
});

test("comparing shows each frame side by side and what changed", () => {
  const html = renderToString(<CompareView from={1} to={2} onClose={noop} frames={[{ name: "Cart", kind: "page", a: "<p>1</p>", b: "<p>2</p>", changed: true }, { name: "Receipt", kind: "page", a: null, b: "<p>r</p>", changed: true }]} />);
  expect(html).toContain("v1 and v2");
  expect(html).toContain("Not in this version");
  expect(html).toContain('data-changed="true"');
});

test("design questions are prompted on the timeline with a link to the design", () => {
  const e: TimelineEntry = { id: "9", kind: "question", body: "Approve design version 2?", created_at: "2026-12-03T10:00:00Z", who: { id: "u", login: "tolu", name: null, avatar_url: null, agent: true },
    data: { decision: true, target: "author", answer: null, design: { url: "/session/s1/design", version: "v2" } } };
  const html = renderToString(<Entry e={e} />);
  expect(html).toContain('href="/session/s1/design"');
  expect(html).toContain("View design");
});
