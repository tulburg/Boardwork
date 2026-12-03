// Attachments (S-6 req 2): pasted, dropped or picked files, and pasted links. Pure, so it is unit
// tested; the composer shows them as thumbnails and sends them with the message.
// board is set when the link points at another Boardwork board.
export type LinkPreview = { title?: string; description?: string; image?: string; site?: string; board?: string };
// A file picked or pasted here carries its Blob; one already saved carries its upload id and url.
type FileAttachment = { id: string; name: string; type: string; size: number; file?: Blob; preview?: string; upload?: string; url?: string };
export type Attachment =
  | ({ kind: "image" } & FileAttachment)
  | ({ kind: "file" } & FileAttachment)
  | ({ id: string; kind: "link"; url: string; name: string } & LinkPreview);

export type Message = { markdown: string; mentions: string[]; attachments: Attachment[] };

let seq = 0;
const nextId = () => `att-${Date.now().toString(36)}-${(seq++).toString(36)}`;

// A lone http(s) link, with nothing else pasted around it.
export function loneUrl(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\/[^\s<>"]+$/i.test(t)) return null;
  try {
    return new URL(t).href;
  } catch {
    return null;
  }
}

export function fromFile(f: Blob & { name?: string }, preview?: (f: Blob) => string): Attachment {
  const type = f.type || "application/octet-stream";
  const image = type.startsWith("image/");
  const name = f.name || (image ? `pasted-image.${type.split("/")[1] ?? "png"}` : "pasted-file");
  const base = { id: nextId(), name, type, size: f.size, file: f };
  return image ? { kind: "image", ...base, preview: preview?.(f) } : { kind: "file", ...base };
}

export function fromUrl(url: string): Attachment {
  const u = new URL(url);
  return { id: nextId(), kind: "link", url: u.href, name: u.hostname.replace(/^www\./, ""), site: u.hostname.replace(/^www\./, "") };
}

// What a paste attaches. Files win; then a lone link. Anything else is text for the editor.
export function fromClipboard(data: { files: ArrayLike<Blob & { name?: string }>; text: string }, preview?: (f: Blob) => string): Attachment[] {
  if (data.files.length) return Array.from(data.files, (f) => fromFile(f, preview));
  const url = loneUrl(data.text);
  return url ? [fromUrl(url)] : [];
}

// The file's extension for its tile: PDF, ZIP, TXT.
export function extOf(name: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  return m ? m[1]!.toUpperCase() : "FILE";
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// The handles mentioned in the Markdown, from the people the composer knows.
export function mentionsIn(markdown: string, handles: string[]): string[] {
  const known = new Set(handles.map((h) => h.toLowerCase()));
  const out: string[] = [];
  for (const m of markdown.matchAll(/(^|[^\w`])@([\w-]+)/g)) {
    const h = m[2]!.toLowerCase();
    if (known.has(h) && !out.includes(h)) out.push(h);
  }
  return out;
}
