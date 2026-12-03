// Pasted HTML to Markdown (S-6 req 3): code stays code, lists stay lists, headings, quotes, links and
// inline styles carry over; everything else becomes plain text. Pure (a small HTML tree builder, no
// DOM), so it is unit tested and runs anywhere.
type El = { tag: string; attrs: Record<string, string>; kids: Node[] };
type Node = El | string;

const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "col", "area", "base", "wbr", "source"]);
const SKIP = new Set(["script", "style", "head", "title", "template", "noscript", "svg"]);
const BLOCK = new Set(["p", "div", "section", "article", "header", "footer", "main", "aside", "nav", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "blockquote", "hr", "table", "tr", "dl", "dt", "dd"]);
// Opening one of these closes an open element of the listed kinds first (implied end tags).
const CLOSES: Record<string, string[]> = { li: ["li"], p: ["p"], tr: ["tr", "td", "th"], td: ["td", "th"], th: ["td", "th"], dt: ["dt", "dd"], dd: ["dt", "dd"] };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>)[e.toLowerCase()] ?? m;
  });
}

export function parseHtml(html: string): El {
  const root: El = { tag: "#root", attrs: {}, kids: [] };
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1]!;
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!doctype[^>]*>|<\/\s*([a-z][a-z0-9-]*)\s*>|<([a-z][a-z0-9-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+|<)/gi;
  let skipping: string | null = null;
  for (const m of html.matchAll(re)) {
    const [, close, open, rawAttrs, selfClose, text] = m;
    if (skipping) {
      if (close?.toLowerCase() === skipping) skipping = null;
      continue;
    }
    if (text !== undefined) {
      top().kids.push(decode(text));
    } else if (open) {
      const tag = open.toLowerCase();
      if (SKIP.has(tag)) {
        if (!selfClose) skipping = tag;
        continue;
      }
      const attrs: Record<string, string> = {};
      for (const a of (rawAttrs ?? "").matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[a[1]!.toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? "");
      for (const t of CLOSES[tag] ?? []) {
        const i = stack.findLastIndex((e) => e.tag === t);
        // Only close within the nearest list or table, never an outer one.
        const fence = stack.findLastIndex((e) => ["ul", "ol", "table", "dl"].includes(e.tag));
        if (i > 0 && i > fence) stack.length = i;
      }
      const el: El = { tag, attrs, kids: [] };
      top().kids.push(el);
      if (!VOID.has(tag) && !selfClose) stack.push(el);
    } else if (close) {
      const i = stack.findLastIndex((e) => e.tag === close.toLowerCase());
      if (i > 0) stack.length = i;
    }
  }
  return root;
}

const MARK: Record<string, string> = { b: "**", strong: "**", i: "*", em: "*", u: "__", s: "~~", del: "~~", strike: "~~" };

function textOf(n: Node): string {
  if (typeof n === "string") return n;
  if (n.tag === "br") return "\n";
  return n.kids.map(textOf).join("");
}
// Google Docs and others style spans instead of using tags.
function styleMark(el: El): string | null {
  const st = (el.attrs.style ?? "").toLowerCase();
  if (/font-weight:\s*(bold|[6-9]00)/.test(st)) return "**";
  if (/font-style:\s*italic/.test(st)) return "*";
  if (/line-through/.test(st)) return "~~";
  return null;
}

function inline(nodes: Node[]): string {
  let out = "";
  for (const n of nodes) {
    if (typeof n === "string") {
      out += n.replace(/\s+/g, " ");
      continue;
    }
    if (n.tag === "br") out += "\n";
    else if (n.tag === "code" || n.tag === "kbd" || n.tag === "samp") {
      const t = textOf(n).replace(/\s+/g, " ");
      if (t.trim()) out += "`" + t.replace(/`/g, "'") + "`";
    } else if (n.tag === "a") {
      const t = inline(n.kids).trim();
      const href = n.attrs.href ?? "";
      out += /^https?:|^mailto:/i.test(href) && t ? `[${t}](${href})` : t;
    } else if (n.tag === "img") {
      continue;
    } else {
      const m = MARK[n.tag] ?? styleMark(n);
      const t = inline(n.kids);
      if (!m) out += t;
      else {
        // Marks hug the text: spaces move outside them, or they would not parse back.
        const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t)!;
        out += core ? lead + m + core + m + trail : t;
      }
    }
  }
  return out;
}

function blocks(nodes: Node[], out: string[], depth: number): void {
  let run: Node[] = [];
  const flush = () => {
    const t = inline(run).replace(/[ \t]+\n/g, "\n").trim();
    if (t) for (const l of t.split("\n")) out.push(l.trim());
    run = [];
  };
  for (const n of nodes) {
    if (typeof n !== "string" && n.tag === "li") {
      // A list item outside a list: read it as a one-item list.
      flush();
      list({ tag: "ul", attrs: {}, kids: [n] }, out, depth);
      continue;
    }
    if (typeof n === "string" || !BLOCK.has(n.tag)) {
      run.push(n);
      continue;
    }
    flush();
    const tag = n.tag;
    if (/^h[1-6]$/.test(tag)) {
      const t = inline(n.kids).trim();
      if (t) out.push("#".repeat(Math.min(Number(tag[1]), 3)) + " " + t.replace(/\n/g, " "));
    } else if (tag === "pre") {
      const code = n.kids.find((k): k is El => typeof k !== "string" && k.tag === "code");
      const lang = /(?:language|lang)-([\w+#.-]+)/.exec(`${code?.attrs.class ?? ""} ${n.attrs.class ?? ""}`)?.[1] ?? "";
      out.push("```" + lang, ...textOf(n).replace(/\n$/, "").split("\n"), "```");
    } else if (tag === "ul" || tag === "ol") {
      list(n, out, depth);
    } else if (tag === "blockquote") {
      const inner: string[] = [];
      blocks(n.kids, inner, 0);
      for (const l of inner) out.push("> " + l);
    } else if (tag === "hr") {
      out.push("---");
    } else if (tag === "table") {
      for (const row of rows(n)) out.push(row.join(" | "));
    } else {
      blocks(n.kids, out, depth);
    }
  }
  flush();
}

function list(el: El, out: string[], depth: number) {
  let n = Number(el.attrs.start ?? 1) || 1;
  const pad = "    ".repeat(depth);
  for (const li of el.kids) {
    if (typeof li === "string" || li.tag !== "li") {
      if (typeof li !== "string" && (li.tag === "ul" || li.tag === "ol")) list(li, out, depth + 1);
      continue;
    }
    const nested = li.kids.filter((k): k is El => typeof k !== "string" && (k.tag === "ul" || k.tag === "ol"));
    const own = li.kids.filter((k) => !nested.includes(k as El));
    const box = own.find((k): k is El => typeof k !== "string" && k.tag === "input" && (k.attrs.type ?? "") === "checkbox");
    const inner: string[] = [];
    blocks(own, inner, 0);
    const text = inner.filter((l) => !/^```/.test(l)).join(" ").trim();
    const bullet = el.tag === "ol" ? `${n++}. ` : "- ";
    const task = box ? (box.attrs.checked !== undefined ? "[x] " : "[ ] ") : "";
    out.push(pad + bullet + task + text);
    for (const sub of nested) list(sub, out, depth + 1);
  }
}

function rows(table: El): string[][] {
  const out: string[][] = [];
  const walk = (e: El) => {
    for (const k of e.kids) {
      if (typeof k === "string") continue;
      if (k.tag === "tr") out.push(k.kids.filter((c): c is El => typeof c !== "string" && (c.tag === "td" || c.tag === "th")).map((c) => inline(c.kids).trim()));
      else walk(k);
    }
  };
  walk(table);
  return out;
}

export function htmlToMarkdown(html: string): string {
  const out: string[] = [];
  blocks(parseHtml(html).kids, out, 0);
  return out.join("\n").trim();
}
