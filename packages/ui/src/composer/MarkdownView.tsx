// Read-only Markdown (S-8): the same lines and inline marks the composer writes, as React.
import { Fragment, type CSSProperties, type ReactNode } from "react";
import { type Inline, type Line, numberLines, parseInline, parseMarkdown } from "./markdown";

function inline(toks: Inline[]): ReactNode[] {
  return toks.map((t, i) => {
    if (typeof t === "string") return t;
    if (t.tag === "code") return <code key={i}>{t.text}</code>;
    if (t.tag === "a") {
      const safe = /^(https?:|mailto:|\/)/i.test(t.href) ? t.href : undefined;
      return <a key={i} href={safe} target="_blank" rel="noreferrer noopener">{inline(t.kids)}</a>;
    }
    const Tag = t.tag;
    return <Tag key={i}>{inline(t.kids)}</Tag>;
  });
}

function line(l: Line, n: number | undefined): ReactNode {
  const props = { className: `bl ${l.type}`, "data-n": n, style: l.indent ? ({ "--ind": l.indent } as CSSProperties) : undefined };
  if (l.type === "hr") return <div {...props} />;
  if (l.type === "code") return <div {...props}>{l.text || "​"}</div>;
  if (l.type === "task") return <div {...props} data-checked={l.checked ? "" : undefined}>{inline(parseInline(l.text))}</div>;
  return <div {...props}>{l.text ? inline(parseInline(l.text)) : <br />}</div>;
}

export function Markdown({ source }: { source: string }) {
  const lines = parseMarkdown(source);
  const nums = numberLines(lines);
  return <div className="bw-editor bw-markdown">{lines.map((l, i) => <Fragment key={i}>{line(l, nums[i])}</Fragment>)}</div>;
}
