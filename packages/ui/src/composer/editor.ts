// The composer's editor (S-6), ported from Spill's brief editor (Spill S-55). A contenteditable box
// of lines (div.bl), each a block (paragraph, heading, list item, checklist item, quote, code line
// or divider) holding rich inline text (b, i, u, s, code, a). Markdown shortcuts convert as you type and their marks disappear; the
// text read back out is Markdown (markdown.ts). No dependency.
import { htmlToMarkdown } from "./paste";
import { type Inline, type Line, type LineType, LIST_TYPES, MARKS, blockShortcut, inlineTail, numberLines, parseMarkdown, parseInline, serializeMarkdown } from "./markdown";

export type Pos = { line: number; off: number };
export type Editor = {
  el: HTMLElement;
  text(): string;
  set(md: string): void;
  pos(): Pos | null;
  place(p: Pos | "end"): void;
  insertText(t: string): void;
  // The text of the caret's line before the caret (for @ and : popups).
  before(): string;
  // Replaces the last n characters before the caret with text.
  replaceBefore(n: number, text: string): void;
  focus(): void;
};

const INLINE_TAGS = new Set(["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "DEL", "CODE", "A", "BR"]);

function appendInline(parent: Node, toks: Inline[]) {
  for (const t of toks) {
    if (typeof t === "string") parent.appendChild(document.createTextNode(t));
    else if (t.tag === "code") {
      const c = document.createElement("code");
      c.textContent = t.text;
      parent.appendChild(c);
    } else {
      const e = document.createElement(t.tag);
      if (t.tag === "a") e.setAttribute("href", t.href);
      appendInline(e, t.kids);
      parent.appendChild(e);
    }
  }
}

function setLine(el: HTMLElement, l: Omit<Line, "text">) {
  el.className = `bl ${l.type}`;
  el.dataset.type = l.type;
  for (const k of ["indent", "start", "checked", "lang", "n"]) delete el.dataset[k];
  el.style.removeProperty("--ind");
  if (LIST_TYPES.has(l.type)) {
    el.dataset.indent = String(l.indent ?? 0);
    el.style.setProperty("--ind", String(l.indent ?? 0));
  }
  if (l.type === "ol" && l.start !== undefined) el.dataset.start = String(l.start);
  if (l.type === "task" && l.checked) el.dataset.checked = "";
  if (l.type === "code" && l.lang) el.dataset.lang = l.lang;
  if (l.type === "hr") el.contentEditable = "false";
  else el.removeAttribute("contenteditable");
}
function lineEl(l: Line): HTMLElement {
  const el = document.createElement("div");
  setLine(el, l);
  if (l.type === "code") el.textContent = l.text;
  else if (l.type !== "hr") appendInline(el, parseInline(l.text));
  fixBr(el);
  return el;
}
// An empty line holds one <br> so it has height; a line with text holds none.
function fixBr(el: HTMLElement) {
  if (el.dataset.type === "hr") return el.replaceChildren();
  const brs = el.querySelectorAll("br");
  if ((el.textContent ?? "") === "") {
    if (brs.length !== 1 || el.childNodes.length !== 1) el.replaceChildren(document.createElement("br"));
  } else brs.forEach((b) => b.remove());
}

// Inline DOM back to Markdown. Spans the browser adds are read by their style.
function tagOf(e: HTMLElement): keyof typeof MARKS | "a" | null {
  switch (e.tagName) {
    case "B":
    case "STRONG":
      return "b";
    case "I":
    case "EM":
      return "i";
    case "U":
      return "u";
    case "S":
    case "STRIKE":
    case "DEL":
      return "s";
    case "CODE":
      return "code";
    case "A":
      return "a";
  }
  const s = e.style;
  if (s.fontWeight === "bold" || Number(s.fontWeight) >= 600) return "b";
  if (s.fontStyle === "italic") return "i";
  if (/underline/.test(s.textDecoration || s.textDecorationLine)) return "u";
  if (/line-through/.test(s.textDecoration || s.textDecorationLine)) return "s";
  return null;
}
function inlineMd(node: Node): string {
  const parts: { tag: string | null; md: string; href?: string }[] = [];
  for (const n of node.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) parts.push({ tag: null, md: (n.textContent ?? "").replace(/[​\n]/g, "") });
    else if (n instanceof HTMLElement) {
      if (n.tagName === "BR") continue;
      const tag = tagOf(n);
      const md = tag === "code" ? (n.textContent ?? "") : inlineMd(n);
      const last = parts[parts.length - 1];
      // Neighbors with the same style join, so <b>a</b><b>b</b> is **ab**, not **a****b**.
      if (tag && tag !== "a" && last?.tag === tag) last.md += md;
      else parts.push({ tag, md, href: tag === "a" ? (n.getAttribute("href") ?? "") : undefined });
    }
  }
  return parts
    .map(({ tag, md, href }) => {
      if (!tag || !md) return md;
      if (tag === "a") return `[${md}](${href})`;
      // Marks hug the text: spaces move outside them, or they would not parse back.
      const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(md)!;
      if (!core) return md;
      const m = MARKS[tag as keyof typeof MARKS];
      return lead + m + core + m + trail;
    })
    .join("");
}
function lineOf(el: HTMLElement): Line {
  const type = (el.dataset.type ?? "p") as LineType;
  const d = el.dataset;
  return {
    type,
    text: type === "code" ? (el.textContent ?? "").replace(/​/g, "") : type === "hr" ? "" : inlineMd(el),
    indent: d.indent ? Number(d.indent) : undefined,
    start: d.start ? Number(d.start) : undefined,
    checked: d.checked !== undefined ? true : undefined,
    lang: d.lang,
  };
}

const textLen = (el: Node) => (el.textContent ?? "").length;
function textNodes(el: Node): Text[] {
  const out: Text[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = w.nextNode())) out.push(n as Text);
  return out;
}
const depth = (n: Node, line: Node) => {
  let d = 0;
  for (let p = n.parentNode; p && p !== line; p = p.parentNode) d++;
  return d;
};
// The DOM point at a visible offset in a line. At a boundary between two text nodes it takes the
// less formatted one, so the caret after "plain" before <b>bold</b> types plain.
function pointAt(line: HTMLElement, off: number): [Node, number] {
  const ts = textNodes(line);
  let at = off;
  for (let i = 0; i < ts.length; i++) {
    const l = ts[i].data.length;
    const next = ts[i + 1];
    if (at < l || (at === l && (!next || depth(ts[i], line) <= depth(next, line)))) return [ts[i], at];
    at -= l;
  }
  return [line, 0];
}

export function createEditor(opts: { label: string; onChange(md: string): void; onSend(): void; onPaste(e: ClipboardEvent): boolean; onKey?(e: KeyboardEvent): boolean }): Editor {
  const ed = document.createElement("div");
  ed.className = "bw-editor empty";
  ed.contentEditable = "true";
  ed.spellcheck = true;
  ed.setAttribute("role", "textbox");
  ed.setAttribute("aria-multiline", "true");
  ed.setAttribute("aria-label", opts.label);

  const lines = () => [...ed.children] as HTMLElement[];
  let fresh: { el: HTMLElement; tag: string; href?: string } | null = null; // a style the last keystroke made

  function render(ls: Line[]) {
    const empty = !ls.length || (ls.length === 1 && ls[0].type === "p" && !ls[0].text);
    // Empty, the box has no lines at all: WebKit draws no caret in an empty box's first <br> line.
    ed.replaceChildren(...(empty ? [] : ls.map(lineEl)));
    renumber();
  }
  function renumber() {
    const ls = lines();
    const nums = numberLines(ls.map((l) => ({ ...lineOf(l), text: "" })));
    ls.forEach((l, i) => (nums[i] !== undefined ? (l.dataset.n = String(nums[i])) : delete l.dataset.n));
    ed.classList.toggle("empty", !ls.length || (ls.length === 1 && ls[0].dataset.type === "p" && !textLen(ls[0])));
  }
  const text = () => serializeMarkdown(lines().map(lineOf));

  function lineIndexOf(node: Node | null): number {
    let n = node;
    while (n && n.parentNode !== ed) n = n.parentNode;
    return n ? lines().indexOf(n as HTMLElement) : -1;
  }
  function posOf(node: Node, off: number): Pos | null {
    if (node === ed) {
      const ls = lines();
      if (!ls.length) return { line: 0, off: 0 };
      return off >= ls.length ? { line: ls.length - 1, off: textLen(ls[ls.length - 1]) } : { line: off, off: 0 };
    }
    const i = lineIndexOf(node);
    if (i < 0) return null;
    const r = document.createRange();
    r.setStart(lines()[i], 0);
    r.setEnd(node, off);
    return { line: i, off: r.toString().length };
  }
  function pos(): Pos | null {
    const sel = getSelection();
    if (!sel?.rangeCount) return null;
    const r = sel.getRangeAt(0);
    if (!ed.contains(r.startContainer)) return null;
    return posOf(r.startContainer, r.startOffset);
  }
  function selLines(): HTMLElement[] {
    const sel = getSelection();
    if (!sel?.rangeCount) return [];
    const r = sel.getRangeAt(0);
    const a = posOf(r.startContainer, r.startOffset);
    const b = posOf(r.endContainer, r.endOffset);
    if (!a || !b) return [];
    return lines().slice(a.line, b.line + 1);
  }
  function caretAt(node: Node, off: number) {
    const sel = getSelection();
    if (!sel) return;
    const r = document.createRange();
    r.setStart(node, off);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  function place(p: Pos | "end") {
    const ls = lines();
    if (!ls.length) return caretAt(ed, 0);
    let i = p === "end" ? ls.length - 1 : Math.max(0, Math.min(p.line, ls.length - 1));
    let off = p === "end" ? Infinity : p.off;
    // The caret cannot sit in a divider: take the line after it, else the one before.
    if (ls[i].dataset.type === "hr") {
      const j = ls.findIndex((l, k) => k > i && l.dataset.type !== "hr");
      i = j >= 0 ? j : i;
      off = 0;
      if (ls[i].dataset.type === "hr") return caretAt(ed, i + 1);
    }
    caretAt(...pointAt(ls[i], Math.min(off, textLen(ls[i]))));
  }

  // ---- history: our edits replace the browser's, so undo is ours too.
  let hist: { md: string; at: Pos | null }[] = [];
  let hi = -1;
  let lastPush = 0;
  let lastTyping = false;
  function remember(typing: boolean) {
    const md = text();
    const at = pos();
    const now = Date.now();
    if (hi >= 0 && hist[hi].md === md) return void (hist[hi].at = at);
    hist = hist.slice(0, hi + 1);
    if (typing && lastTyping && now - lastPush < 800 && hi > 0) hist[hi] = { md, at };
    else hist.push({ md, at }), hi++;
    if (hist.length > 300) (hist.shift(), hi--);
    lastPush = now;
    lastTyping = typing;
  }
  function travel(d: number) {
    const j = hi + d;
    if (j < 0 || j >= hist.length) return;
    hi = j;
    lastTyping = false;
    fresh = null;
    render(parseMarkdown(hist[j].md));
    // Undo puts the caret where the undone edit was: the newer state's caret when going back.
    place(hist[d < 0 ? j + 1 : j].at ?? "end");
    opts.onChange(hist[j].md);
  }
  function changed(typing = false) {
    renumber();
    remember(typing);
    opts.onChange(text());
  }

  // ---- after a native edit: every child is a line, and lines hold only inline formatting.
  function normalize() {
    const sel = getSelection();
    const keep = sel?.rangeCount ? ([sel.anchorNode, sel.anchorOffset] as const) : null;
    let stray: HTMLElement | null = null;
    for (const n of [...ed.childNodes]) {
      const isLine = n instanceof HTMLElement && n.tagName === "DIV" && n.classList.contains("bl");
      if (isLine) {
        stray = null;
        continue;
      }
      if (n instanceof HTMLElement && n.tagName === "DIV") {
        // A line the browser made by itself: a paragraph.
        setLine(n, { type: "p" });
        stray = null;
        continue;
      }
      if (!stray) {
        stray = document.createElement("div");
        setLine(stray, { type: "p" });
        ed.insertBefore(stray, n);
      }
      stray.appendChild(n);
    }
    let rebuilt = false;
    for (const l of lines()) {
      const odd = [...l.querySelectorAll("*")].some((e) => !INLINE_TAGS.has(e.tagName) && !tagOf(e as HTMLElement));
      if (odd || (l.dataset.type === "code" && l.querySelector("*:not(br)"))) {
        const p = pos();
        const fresh2 = lineEl(lineOf(l));
        l.replaceWith(fresh2);
        if (p) place(p);
        rebuilt = true;
      } else fixBr(l);
    }
    if (!rebuilt && keep?.[0]?.isConnected && ed.contains(keep[0])) {
      const s = getSelection();
      if (s && (s.anchorNode !== keep[0] || s.anchorOffset !== keep[1])) caretAt(keep[0], Math.min(keep[1], keep[0].nodeType === Node.TEXT_NODE ? (keep[0] as Text).data.length : keep[0].childNodes.length));
    }
  }

  // ---- shortcuts
  // A block shortcut the inserted text completed: the space after "##", "-", "1." and so on.
  function tryBlock(data: string): boolean {
    const p = pos();
    if (!p) return false;
    const l = lines()[p.line];
    if (l?.dataset.type !== "p") return false;
    const hit = blockShortcut(l.textContent ?? "");
    if (!hit || p.off < hit.len || p.off - data.length >= hit.len) return false;
    const r = document.createRange();
    r.setStart(l, 0);
    r.setEnd(...pointAt(l, hit.len));
    r.deleteContents();
    stripEmpty(l);
    setLine(l, hit.line);
    fixBr(l);
    place({ line: p.line, off: p.off - hit.len });
    return true;
  }
  // Inline shortcuts the inserted text closed, right to left (one key closes at most one).
  function tryInline(data: string): boolean {
    const sel = getSelection();
    if (!sel?.isCollapsed || sel.anchorNode?.nodeType !== Node.TEXT_NODE) return false;
    let node = sel.anchorNode as Text;
    const l = lines()[lineIndexOf(node)];
    if (!l || l.dataset.type === "code" || node.parentElement?.closest("code")) return false;
    let caret: [Node, number] = [node, sel.anchorOffset];
    let end = sel.anchorOffset;
    const lo = Math.max(0, end - data.length);
    let any = false;
    for (let k = end; k > lo; k--) {
      if (!"*_~`)".includes(node.data[k - 1])) continue;
      const hit = inlineTail(node.data.slice(0, k));
      if (!hit) continue;
      const after = node.splitText(k);
      const mid = node.splitText(hit.at);
      const el = document.createElement(hit.tag);
      if (hit.tag === "code") el.textContent = hit.text;
      else {
        if (hit.tag === "a") el.setAttribute("href", hit.href!);
        appendInline(el, parseInline(hit.text));
      }
      mid.replaceWith(el);
      if (caret[0] === node && caret[1] >= k) caret = [after, caret[1] - k];
      if (!any && caret[0] === after && caret[1] === 0) fresh = { el, tag: hit.tag, href: hit.href };
      any = true;
      if (!after.data && caret[0] !== after) after.remove();
      k = hit.at + 1;
      end = hit.at;
    }
    if (!any) return false;
    if (caret[0] instanceof Text && !caret[0].data && fresh) {
      const el = fresh.el;
      caret[0].remove();
      const r = document.createRange();
      r.setStartAfter(el);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    } else caretAt(...caret);
    if (!node.data) node.remove();
    return true;
  }
  const endOf = (el: HTMLElement, line: HTMLElement) => {
    const r = document.createRange();
    r.setStart(line, 0);
    r.setEndAfter(el);
    return r.toString().length;
  };
  // Right after a style the last keystroke made: is the caret there?
  function atFresh(): HTMLElement | null {
    if (!fresh?.el.isConnected) return (fresh = null);
    const p = pos();
    const l = lines()[lineIndexOf(fresh.el)];
    const sel = getSelection();
    if (!p || !l || !sel?.isCollapsed || lines()[p.line] !== l || p.off !== endOf(fresh.el, l)) return null;
    return l;
  }

  function stripEmpty(l: HTMLElement) {
    for (const e of [...l.querySelectorAll("b,strong,i,em,u,s,strike,del,code,a,span")]) if (!e.textContent) e.remove();
  }
  function newLine(l: Omit<Line, "text">): HTMLElement {
    const el = document.createElement("div");
    setLine(el, l);
    return el;
  }
  function deleteSelection() {
    const sel = getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) return;
    const r = sel.getRangeAt(0);
    const a = lines()[lineIndexOf(r.startContainer)];
    const b = lines()[lineIndexOf(r.endContainer)];
    r.deleteContents();
    if (a && b && a !== b && a.isConnected && b.isConnected) {
      // Between them: whatever deleteContents left of the lines in the middle goes too.
      while (a.nextElementSibling && a.nextElementSibling !== b) a.nextElementSibling.remove();
      const p = pos();
      for (const n of [...b.childNodes]) if (!(n instanceof HTMLBRElement)) a.appendChild(n);
      b.remove();
      if (p) place(p);
    }
    if (a?.isConnected) {
      const p = pos();
      stripEmpty(a);
      fixBr(a);
      if (p) place(p);
    }
  }
  // Join line b onto the end of line a; the caret goes to the join.
  function merge(a: HTMLElement, b: HTMLElement) {
    const at = { line: lines().indexOf(a), off: textLen(a) };
    if (!textLen(a) && a.dataset.type === "p") {
      a.remove();
      return place({ line: at.line, off: 0 });
    }
    if (a.dataset.type === "code" || b.dataset.type === "code") a.append(b.textContent ?? "");
    else for (const n of [...b.childNodes]) if (!(n instanceof HTMLBRElement)) a.appendChild(n);
    b.remove();
    a.normalize();
    fixBr(a);
    place(at);
  }

  function enter() {
    fresh = null;
    deleteSelection();
    let p = pos();
    if (!lines().length) {
      render([
        { type: "p", text: "" },
        { type: "p", text: "" },
      ]);
      ed.classList.remove("empty");
      return place({ line: 1, off: 0 });
    }
    if (!p) return;
    const l = lines()[p.line];
    const type = l.dataset.type as LineType;
    const t = l.textContent ?? "";
    const atEnd = p.off === t.length;
    const indent = Number(l.dataset.indent ?? 0);
    if (type === "code") {
      const next = l.nextElementSibling as HTMLElement | null;
      if (t.trim() === "```" || (!t && next?.dataset.type !== "code" && l.previousElementSibling?.getAttribute("data-type") === "code")) {
        // A closing fence, or Enter twice at the end: the block ends here and this line is plain.
        setLine(l, { type: "p" });
        l.replaceChildren(document.createElement("br"));
        return place({ line: p.line, off: 0 });
      }
    } else if (type === "p" && atEnd && /^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      setLine(l, { type: "hr" });
      fixBr(l);
      const n = newLine({ type: "p" });
      fixBr(n);
      l.after(n);
      return place({ line: p.line + 1, off: 0 });
    } else if (type === "p" && atEnd && /^```[\w+#.-]*$/.test(t)) {
      setLine(l, { type: "code", lang: t.slice(3) || undefined });
      l.replaceChildren(document.createElement("br"));
      return place({ line: p.line, off: 0 });
    } else if ((LIST_TYPES.has(type) || type === "quote") && !t) {
      // Enter on an empty item: out one level, or out of the list.
      if (indent > 0) setLine(l, { ...lineOf(l), indent: indent - 1 });
      else setLine(l, { type: "p" });
      return place(p);
    } else if (type.startsWith("h") && p.off === 0 && t) {
      const n = newLine({ type: "p" });
      fixBr(n);
      l.before(n);
      return place({ line: p.line + 1, off: 0 });
    }
    const r = document.createRange();
    r.setStart(...pointAt(l, p.off));
    r.setEnd(l, l.childNodes.length);
    const tail = r.extractContents();
    const next: Omit<Line, "text"> =
      type === "code"
        ? { type, lang: l.dataset.lang }
        : LIST_TYPES.has(type)
          ? { type, indent }
          : type === "quote"
            ? { type }
            : { type: "p" };
    const n = newLine(next);
    n.append(tail);
    for (const x of [l, n]) (stripEmpty(x), fixBr(x));
    l.after(n);
    p = { line: p.line + 1, off: 0 };
    place(p);
  }

  function backspace(): boolean {
    const sel = getSelection();
    if (!sel?.isCollapsed) return false;
    const f = atFresh();
    if (f && fresh) {
      // Backspace right after a style just made: its marks come back, less the last one typed.
      const { el, tag, href } = fresh;
      const inner = tag === "code" ? (el.textContent ?? "") : inlineMd(el);
      const src = tag === "a" ? `[${inner}](${href}` : `${MARKS[tag as keyof typeof MARKS]}${inner}${MARKS[tag as keyof typeof MARKS].slice(0, -1)}`;
      const t = document.createTextNode(src);
      el.replaceWith(t);
      fresh = null;
      f.normalize();
      const p = pos();
      place({ line: lines().indexOf(f), off: endOfText(f, src, p) });
      return true;
    }
    const p = pos();
    if (!p || p.off !== 0) return false;
    const l = lines()[p.line];
    if (!l) return false;
    const type = l.dataset.type as LineType;
    const prev = l.previousElementSibling as HTMLElement | null;
    if (type !== "p" && !(type === "code" && prev?.dataset.type === "code")) {
      setLine(l, { type: "p" });
      if (type === "code") {
        const t = l.textContent ?? "";
        l.replaceChildren(t ? document.createTextNode(t) : document.createElement("br"));
      }
      place(p);
      return true;
    }
    if (!prev) return true;
    if (prev.dataset.type === "hr") {
      prev.remove();
      place({ line: p.line - 1, off: 0 });
      return true;
    }
    merge(prev, l);
    return true;
  }
  // Where the restored marks end, for the caret: the line's text up to and including them.
  function endOfText(line: HTMLElement, src: string, p: Pos | null): number {
    const t = line.textContent ?? "";
    const i = p ? t.lastIndexOf(src, p.off + src.length) : t.lastIndexOf(src);
    return i >= 0 ? i + src.length : t.length;
  }
  function forwardDelete(): boolean {
    const sel = getSelection();
    if (!sel?.isCollapsed) return false;
    const p = pos();
    if (!p) return false;
    const l = lines()[p.line];
    if (!l || p.off !== textLen(l)) return false;
    const next = l.nextElementSibling as HTMLElement | null;
    if (!next) return true;
    if (next.dataset.type === "hr") (next.remove(), place(p));
    else merge(l, next);
    return true;
  }
  function tab(out: boolean) {
    const p = pos();
    const ls = selLines();
    let any = false;
    for (const l of ls) {
      const type = l.dataset.type as LineType;
      if (type === "code" && ls.length === 1 && !out) {
        document.execCommand("insertText", false, "  ");
        return;
      }
      if (!LIST_TYPES.has(type)) continue;
      const cur = Number(l.dataset.indent ?? 0);
      const prev = l.previousElementSibling as HTMLElement | null;
      const max = prev && LIST_TYPES.has(prev.dataset.type as LineType) ? Number(prev.dataset.indent ?? 0) + 1 : 0;
      const to = out ? Math.max(0, cur - 1) : Math.min(max, cur + 1);
      if (to !== cur) (setLine(l, { ...lineOf(l), indent: to }), (any = true));
    }
    if (any) {
      if (p) place(p);
      changed();
    }
  }

  // Paste: Markdown becomes blocks and styles at the caret.
  function insertMarkdown(md: string) {
    fresh = null;
    deleteSelection();
    let p = pos();
    if (!lines().length) {
      render(parseMarkdown(md));
      place("end");
      return changed();
    }
    if (!p) return;
    const l = lines()[p.line];
    const inCode = l.dataset.type === "code";
    const parsed: Line[] = inCode ? md.split("\n").map((t) => ({ type: "code", text: t, lang: l.dataset.lang })) : parseMarkdown(md);
    if (!parsed.length) return;
    const r = document.createRange();
    r.setStart(...pointAt(l, p.off));
    r.setEnd(l, l.childNodes.length);
    const tail = r.extractContents();
    const [first, ...rest] = parsed;
    if (!textLen(l) && l.dataset.type === "p" && !inCode) setLine(l, first);
    const firstEl = lineEl(first);
    l.querySelectorAll("br").forEach((b) => b.remove());
    l.append(...firstEl.childNodes);
    let last = l;
    for (const x of rest) {
      const e = lineEl(x);
      last.after(e);
      last = e;
    }
    const off = textLen(last);
    last.querySelectorAll("br").forEach((b) => b.remove());
    last.append(tail);
    last.normalize();
    for (const x of new Set([l, last])) (stripEmpty(x), fixBr(x));
    p = { line: lines().indexOf(last), off };
    place(p);
    changed();
  }

  // ---- events
  ed.addEventListener("beforeinput", (e) => {
    if (e.isComposing) return;
    switch (e.inputType) {
      case "historyUndo":
        e.preventDefault();
        return travel(-1);
      case "historyRedo":
        e.preventDefault();
        return travel(1);
      case "insertParagraph":
      case "insertLineBreak":
        e.preventDefault();
        enter();
        return changed();
      case "deleteContentBackward":
        if (backspace()) (e.preventDefault(), changed());
        return;
      case "deleteContentForward":
        if (forwardDelete()) (e.preventDefault(), changed());
        return;
      case "insertText": {
        // After a style the last keystroke made, typing goes on in plain text, not inside it.
        const l = atFresh();
        if (!l || !fresh || !e.data) return;
        e.preventDefault();
        const el = fresh.el;
        fresh = null;
        let t = el.nextSibling;
        if (!(t instanceof Text)) el.after((t = document.createTextNode("")));
        (t as Text).insertData(0, e.data);
        caretAt(t, e.data.length);
        afterTyping(e.data);
        return;
      }
    }
  });
  function afterTyping(data: string | null) {
    if (data?.includes(" ") && tryBlock(data)) fresh = null;
    if (data && /[*_~`)]/.test(data)) tryInline(data);
    changed(true);
  }
  ed.addEventListener("input", (e) => {
    const ie = e as InputEvent;
    if (ie.isComposing) return;
    normalize();
    if (ie.inputType === "insertText") {
      fresh = null;
      return afterTyping(ie.data);
    }
    fresh = null;
    changed(ie.inputType?.startsWith("delete"));
  });
  ed.addEventListener("compositionend", () => (normalize(), changed(true)));
  ed.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (opts.onKey?.(e)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Enter" && mod) {
      e.preventDefault();
      return opts.onSend();
    }
    if (e.key === "Enter") {
      e.preventDefault();
      enter();
      return changed();
    }
    if (e.key === "Tab") {
      e.preventDefault();
      return tab(e.shiftKey);
    }
    if (mod && !e.altKey && (e.key === "z" || e.key === "Z")) {
      e.preventDefault();
      return travel(e.shiftKey ? 1 : -1);
    }
    if (mod && !e.altKey && !e.shiftKey && /^[biu]$/.test(e.key)) {
      e.preventDefault();
      if (selLines().some((l) => l.dataset.type === "code" || l.dataset.type === "hr")) return;
      document.execCommand(e.key === "b" ? "bold" : e.key === "i" ? "italic" : "underline");
      normalize();
      return changed();
    }
    if (/^(Arrow|Home|End|Page|Escape)/.test(e.key)) fresh = null;
  });
  ed.addEventListener("mousedown", (e) => {
    fresh = null;
    const l = (e.target as HTMLElement).closest?.(".bl.task") as HTMLElement | null;
    // The checklist box is the line's ::before, in its left padding.
    if (l && e.target === l && e.offsetX < parseFloat(getComputedStyle(l).paddingLeft)) {
      e.preventDefault();
      if (l.dataset.checked !== undefined) delete l.dataset.checked;
      else l.dataset.checked = "";
      changed();
    }
  });
  // Paste: the composer takes files and lone links as attachments (onPaste returns true); other
  // text arrives as Markdown, converted from HTML when the clipboard has it.
  ed.addEventListener("paste", (e) => {
    e.preventDefault();
    if (opts.onPaste(e)) return;
    const html = e.clipboardData?.getData("text/html") ?? "";
    const t = (html ? htmlToMarkdown(html) : "") || (e.clipboardData?.getData("text/plain") ?? "");
    if (t) insertMarkdown(t.replace(/\r/g, ""));
  });
  ed.addEventListener("drop", (e) => {
    if (!e.dataTransfer?.files.length) e.preventDefault();
  });

  return {
    el: ed,
    text,
    set(md: string) {
      render(md ? parseMarkdown(md) : []);
      hist = [{ md: text(), at: null }];
      hi = 0;
      lastTyping = false;
    },
    pos,
    place,
    insertText: (t: string) => insertMarkdown(t),
    before() {
      const p = pos();
      const l = p && lines()[p.line];
      return l ? (l.textContent ?? "").slice(0, p.off) : "";
    },
    replaceBefore(n: number, t: string) {
      const p = pos();
      const l = p && lines()[p.line];
      const sel = getSelection();
      if (!p || !l || !sel) return;
      const start = Math.max(0, p.off - n);
      const r = document.createRange();
      r.setStart(...pointAt(l, start));
      r.setEnd(...pointAt(l, p.off));
      r.deleteContents();
      const [node, off] = pointAt(l, start);
      if (node instanceof Text) node.insertData(off, t);
      else {
        l.querySelectorAll("br").forEach((b) => b.remove());
        l.appendChild(document.createTextNode(t));
      }
      stripEmpty(l);
      fixBr(l);
      place({ line: p.line, off: start + t.length });
      changed();
    },
    focus() {
      ed.focus();
      if (!pos()) place("end");
    },
  };
}
