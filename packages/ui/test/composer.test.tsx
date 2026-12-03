import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { Attachments } from "../src/composer/Composer";
import { extOf, fromClipboard, loneUrl, mentionsIn } from "../src/composer/attachments";
import { emojiMatches } from "../src/composer/emoji";
import { blockShortcut, inlineTail, parseMarkdown, serializeMarkdown } from "../src/composer/markdown";
import { htmlToMarkdown } from "../src/composer/paste";

test("typing **bold** and - item converts in place", () => {
  // The editor runs these on each keystroke: the closing mark converts the text before the caret,
  // and the space after "-" turns the line into a list item.
  expect(inlineTail("make it **bold**")).toEqual({ at: 8, len: 8, tag: "b", text: "bold", href: undefined });
  expect(inlineTail("make it **bold*")).toBeNull();
  expect(inlineTail("see `code`")?.tag).toBe("code");
  expect(inlineTail("[docs](https://x.dev)")).toMatchObject({ tag: "a", text: "docs", href: "https://x.dev" });
  expect(blockShortcut("- ")).toEqual({ line: { type: "ul", indent: 0 }, len: 2 });
  expect(blockShortcut("1. ")?.line).toEqual({ type: "ol", indent: 0, start: 1 });
  expect(blockShortcut("## ")?.line.type).toBe("h2");
  expect(blockShortcut("[ ] ")?.line.type).toBe("task");
  expect(blockShortcut("-item")).toBeNull();
});

test("Markdown round-trips through the editor's lines", () => {
  const md = "# Plan\n\n- one\n    - nested **bold**\n1. first\n2. second\n- [x] done\n> quote\n```ts\nconst a = 1;\n```\n---\nplain *it* `c`";
  expect(serializeMarkdown(parseMarkdown(md))).toBe(md);
});

test("pasted HTML keeps code as code and lists as lists", () => {
  const html = `<meta charset="utf-8"><h2>Steps</h2><p>Run <b>this</b> and <a href="https://bun.sh">read</a>.</p>
<ul><li>first<ul><li>nested <code>x</code></li></ul></li><li>second</li></ul>
<ol start="3"><li>three</li><li>four</li></ol>
<pre><code class="language-ts">const a = 1;
if (a) {
  go();
}</code></pre><blockquote><p>quoted</p></blockquote><script>alert(1)</script>`;
  expect(htmlToMarkdown(html)).toBe([
    "## Steps",
    "Run **this** and [read](https://bun.sh).",
    "- first",
    "    - nested `x`",
    "- second",
    "3. three",
    "4. four",
    "```ts",
    "const a = 1;",
    "if (a) {",
    "  go();",
    "}",
    "```",
    "> quoted",
  ].join("\n"));
});

test("pasted Google Docs style spans and task lists carry over", () => {
  expect(htmlToMarkdown('<p><span style="font-weight:700">Bold</span> and <span style="font-style:italic">it</span></p>')).toBe("**Bold** and *it*");
  expect(htmlToMarkdown('<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> todo</li></ul>')).toBe("- [x] done\n- [ ] todo");
  expect(htmlToMarkdown("<p>a &amp; b &lt;c&gt;</p>")).toBe("a & b <c>");
  expect(htmlToMarkdown('<a href="javascript:alert(1)">x</a>')).toBe("x");
});

test("pasting a screenshot, a URL and a PDF makes three attachments with thumbnails", () => {
  const shot = Object.assign(new Blob(["png"], { type: "image/png" }), { name: "" });
  const pdf = new File(["%PDF"], "spec.pdf", { type: "application/pdf" });
  const a = fromClipboard({ files: [shot], text: "" }, () => "blob:shot");
  const b = fromClipboard({ files: [], text: "  https://github.com/tulburg/Boardwork  " });
  const c = fromClipboard({ files: [pdf], text: "" });
  const all = [...a, ...b, ...c];
  expect(all.map((x) => x.kind)).toEqual(["image", "link", "file"]);
  expect(all[0]).toMatchObject({ name: "pasted-image.png", type: "image/png", preview: "blob:shot" });
  expect(all[1]).toMatchObject({ url: "https://github.com/tulburg/Boardwork", site: "github.com" });
  expect(all[2]).toMatchObject({ name: "spec.pdf", type: "application/pdf", size: 4 });
  const html = renderToString(<Attachments items={[...all.slice(0, 1), { ...all[1]!, title: "Boardwork", image: "https://x.dev/og.png" } as never, all[2]!]} onRemove={() => {}} />);
  expect(html.match(/class="bw-att /g)?.length).toBe(3);
  expect(html).toContain('url(&quot;blob:shot&quot;)');
  expect(html).toContain(">Boardwork<");
  expect(html).toContain(">PDF<");
  expect(html.match(/aria-label="Remove /g)?.length).toBe(3);
});

test("text with more than a link stays text", () => {
  expect(fromClipboard({ files: [], text: "see https://x.dev" })).toEqual([]);
  expect(loneUrl("ftp://x.dev")).toBeNull();
  expect(extOf("archive.tar.gz")).toBe("GZ");
});

test("mentions and emoji", () => {
  expect(mentionsIn("hi @tolu and @Claude, not `@code` or a@b.c", ["tolu", "claude", "codex"])).toEqual(["tolu", "claude"]);
  expect(emojiMatches("thu").map(([n]) => n)).toEqual(["thumbsup", "thumbsdown"]);
  expect(emojiMatches("fire")[0]![1]).toBe("🔥");
});
