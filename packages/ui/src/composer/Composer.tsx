// The composer (S-6): one rich text box for every place a user writes to agents or people. Markdown
// converts as you type (Spill's brief editor); pasted files, images and links attach as thumbnails;
// @ mentions people and agents; : opens emoji. Cmd+Enter or the button sends.
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { type Attachment, type LinkPreview, type Message, extOf, formatSize, fromClipboard, fromFile, mentionsIn } from "./attachments";
import { type Editor, createEditor } from "./editor";
import { EMOJI, emojiMatches } from "./emoji";

export type Surface = "brief" | "spec" | "session" | "chat" | "question" | "comment";
export const COMPOSER_SURFACES: Record<Surface, { label: string; placeholder: string; send: string }> = {
  brief: { label: "Board brief", placeholder: "Describe what this board should build. Markdown works.", send: "Send brief" },
  spec: { label: "Session spec", placeholder: "What this session is about, exactly. Markdown works.", send: "Save spec" },
  session: { label: "Message to the session", placeholder: "Message the session's agent", send: "Send" },
  chat: { label: "Chat message", placeholder: "Message", send: "Send" },
  question: { label: "Answer", placeholder: "Answer in your own words", send: "Answer" },
  comment: { label: "Comment", placeholder: "Comment", send: "Comment" },
};

export type Person = { handle: string; name: string; kind: "user" | "agent" };

type Popup = { kind: "mention"; query: string; items: Person[] } | { kind: "emoji"; query: string; items: [string, string][] };

const preview = (f: Blob) => (typeof URL !== "undefined" && URL.createObjectURL ? URL.createObjectURL(f) : "");

export function Composer({ surface, people = [], unfurl, onSend, onChange, initial = "", initialAttachments = [], autoFocus, keepAfterSend, disabled }: {
  surface: Surface;
  people?: Person[];
  unfurl?: (url: string) => Promise<LinkPreview | null>;
  onSend?: (m: Message) => void | Promise<void>;
  onChange?: (markdown: string) => void;
  initial?: string;
  initialAttachments?: Attachment[];
  autoFocus?: boolean;
  // Editing something that stays, like a brief: sending saves and keeps the text.
  keepAfterSend?: boolean;
  // When set, the box is off and says why (S-18: a restricted session, a view-only link).
  disabled?: string;
}) {
  const cfg = COMPOSER_SURFACES[surface];
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);
  const [markdown, setMarkdown] = useState(initial);
  const [attachments, setAttachments] = useState<Attachment[]>(initialAttachments);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [pick, setPick] = useState(0);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [drag, setDrag] = useState(false);
  // The editor's handlers are made once; they read the latest state through this ref.
  const live = useRef({ popup, pick, attachments, markdown, people });
  live.current = { popup, pick, attachments, markdown, people };

  function add(list: Attachment[]) {
    if (!list.length) return;
    setAttachments((a) => [...a, ...list]);
    for (const at of list) {
      if (at.kind !== "link" || !unfurl) continue;
      unfurl(at.url).then((p) => p && setAttachments((a) => a.map((x) => (x.id === at.id ? { ...x, ...p } : x))), () => {});
    }
  }
  function remove(id: string) {
    setAttachments((a) => {
      const gone = a.find((x) => x.id === id);
      if (gone && gone.kind === "image" && gone.preview && gone.file) URL.revokeObjectURL?.(gone.preview);
      return a.filter((x) => x.id !== id);
    });
  }

  function lookup() {
    const ed = editor.current;
    if (!ed) return setPopup(null);
    const before = ed.before();
    let m = /(?:^|\s)@([\w-]*)$/.exec(before);
    if (m) {
      const q = m[1]!.toLowerCase();
      const items = live.current.people.filter((p) => p.handle.toLowerCase().startsWith(q) || p.name.toLowerCase().includes(q)).slice(0, 8);
      setPick(0);
      return setPopup(items.length ? { kind: "mention", query: m[1]!, items } : null);
    }
    m = /(?:^|\s):([a-z0-9_+-]{2,})$/i.exec(before);
    if (m) {
      const items = emojiMatches(m[1]!);
      setPick(0);
      return setPopup(items.length ? { kind: "emoji", query: m[1]!, items } : null);
    }
    setPopup(null);
  }

  function choose(i: number) {
    const p = live.current.popup;
    const ed = editor.current;
    if (!p || !ed) return;
    const n = p.query.length + 1;
    if (p.kind === "mention") ed.replaceBefore(n, `@${p.items[i]!.handle} `);
    else ed.replaceBefore(n, p.items[i]![1]);
    setPopup(null);
  }

  async function send() {
    const { markdown: md, attachments: atts, people: ps } = live.current;
    if ((!md.trim() && !atts.length) || sending) return;
    const message: Message = { markdown: md.trim(), mentions: mentionsIn(md, ps.map((p) => p.handle)), attachments: atts };
    setSending(true);
    try {
      await onSend?.(message);
      if (!keepAfterSend) {
        editor.current?.set("");
        setMarkdown("");
        setAttachments([]);
        onChange?.("");
      }
    } catch {
      // The surface shows the error; the draft stays so the user can send it again.
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    const ed = createEditor({
      label: cfg.label,
      onChange(md) {
        setMarkdown(md);
        onChange?.(md);
        lookup();
      },
      onSend: () => void send(),
      onPaste(e) {
        const d = e.clipboardData;
        if (!d) return false;
        const list = fromClipboard({ files: d.files, text: d.getData("text/plain") }, preview);
        add(list);
        return list.length > 0;
      },
      onKey(e) {
        const { popup: p, pick: i } = live.current;
        if (!p) return false;
        const n = p.items.length;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") setPick((i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
        else if (e.key === "Enter" || e.key === "Tab") choose(i);
        else if (e.key === "Escape") setPopup(null);
        else return false;
        e.preventDefault();
        return true;
      },
    });
    ed.set(initial);
    ed.el.addEventListener("keyup", (e) => {
      if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key)) lookup();
    });
    ed.el.addEventListener("blur", () => setTimeout(() => setPopup(null), 120));
    host.current?.replaceChildren(ed.el);
    editor.current = ed;
    if (autoFocus) ed.focus();
    return () => void (editor.current = null);
    // The editor lives for the component's life; surface changes remount it.
  }, [surface]);

  const files = (list: FileList | null) => list && add(Array.from(list, (f) => fromFile(f, preview)));
  const empty = !markdown.trim();

  if (disabled) {
    return (
      <div className="bw-composer off" data-surface={surface} aria-disabled="true">
        <div className="bw-composer-box"><p className="bw-composer-off">{disabled}</p></div>
      </div>
    );
  }

  return (
    <div
      className={["bw-composer", drag && "drag"].filter(Boolean).join(" ")}
      data-surface={surface}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) (e.preventDefault(), setDrag(true));
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDrag(false);
        files(e.dataTransfer.files);
      }}
    >
      <div className="bw-composer-box">
        <div ref={host} className="bw-composer-host" />
        {empty && <div className="bw-composer-ph" aria-hidden="true">{cfg.placeholder}</div>}
        {popup && (
          <div className="bw-composer-pop" role="listbox" aria-label={popup.kind === "mention" ? "People and agents" : "Emoji"}>
            {popup.kind === "mention"
              ? popup.items.map((p, i) => (
                  <button key={p.handle} type="button" role="option" aria-selected={i === pick} className={i === pick ? "on" : ""} onMouseDown={(e) => (e.preventDefault(), choose(i))}>
                    <span className={`bw-who ${p.kind}`}>{p.name.slice(0, 1).toUpperCase()}</span>
                    <span className="nm">{p.name}</span>
                    <span className="hd">@{p.handle}</span>
                    <span className="k">{p.kind === "agent" ? "Agent" : ""}</span>
                  </button>
                ))
              : popup.items.map(([name, ch], i) => (
                  <button key={name} type="button" role="option" aria-selected={i === pick} className={i === pick ? "on" : ""} onMouseDown={(e) => (e.preventDefault(), choose(i))}>
                    <span className="em">{ch}</span>
                    <span className="hd">:{name}:</span>
                  </button>
                ))}
          </div>
        )}
      </div>
      {attachments.length > 0 && <Attachments items={attachments} onRemove={remove} />}
      <div className="bw-composer-bar">
        <label className="bw-composer-tool" title="Attach files">
          <input type="file" multiple hidden onChange={(e) => (files(e.target.files), (e.target.value = ""))} />
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M13 7.5 8 12.5a3.2 3.2 0 0 1-4.5-4.5l5.3-5.3a2.1 2.1 0 0 1 3 3L6.5 11a1.1 1.1 0 0 1-1.5-1.5L10 4.5" /></svg>
          <span className="sr">Attach files</span>
        </label>
        <div className="bw-composer-emoji">
          <button type="button" className="bw-composer-tool" title="Emoji" aria-expanded={emojiOpen} onClick={() => setEmojiOpen((o) => !o)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M5.8 9.6a2.8 2.8 0 0 0 4.4 0" /><path d="M6 6.5h.01M10 6.5h.01" strokeWidth="2" /></svg>
            <span className="sr">Emoji</span>
          </button>
          {emojiOpen && (
            <div className="bw-emoji-grid" role="listbox" aria-label="Emoji">
              {EMOJI.map(([n, ch]) => (
                <button key={n} type="button" title={`:${n}:`} onMouseDown={(e) => e.preventDefault()} onClick={() => (editor.current?.focus(), editor.current?.replaceBefore(0, ch), setEmojiOpen(false))}>{ch}</button>
              ))}
            </div>
          )}
        </div>
        <span className="sp" />
        <span className="bw-composer-hint"><kbd className="bw-kbd">⌘</kbd><kbd className="bw-kbd">↵</kbd></span>
        <button type="button" className="bw-btn primary sm" disabled={(empty && !attachments.length) || sending} onClick={() => void send()}>{cfg.send}</button>
      </div>
    </div>
  );
}

export function Attachments({ items, onRemove }: { items: Attachment[]; onRemove?: (id: string) => void }) {
  return (
    <ul className="bw-atts" aria-label="Attachments">
      {items.map((a) => (
        <li key={a.id} className={`bw-att ${a.kind}`} data-kind={a.kind}>
          {a.kind === "image" ? (
            <span className="th" style={a.preview || a.url ? ({ backgroundImage: `url("${a.preview ?? a.url}")` } as CSSProperties) : undefined} />
          ) : a.kind === "file" ? (
            <span className="th ext">{extOf(a.name)}</span>
          ) : a.board ? (
            <span className="th board" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M6 2.5v11M10 2.5v11" /></svg>
            </span>
          ) : (
            <span className="th link" style={a.image ? ({ backgroundImage: `url("${a.image}")` } as CSSProperties) : undefined}>{!a.image && "↗"}</span>
          )}
          <span className="meta">
            {a.url && !onRemove ? (
              <a className="nm" href={a.url} target={a.kind === "link" && a.board ? undefined : "_blank"} rel="noreferrer noopener">{a.kind === "link" ? (a.title ?? a.url) : a.name}</a>
            ) : (
              <span className="nm">{a.kind === "link" ? (a.title ?? a.url) : a.name}</span>
            )}
            <span className="sub">{a.kind === "link" ? (a.board ? "Board" : (a.description ?? a.site)) : formatSize(a.size)}</span>
          </span>
          {onRemove && <button type="button" className="x" aria-label={`Remove ${a.kind === "link" ? a.url : a.name}`} onClick={() => onRemove(a.id)}>×</button>}
        </li>
      ))}
    </ul>
  );
}
