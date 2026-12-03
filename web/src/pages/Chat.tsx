// A session's chat (S-27): for everyone in the session, people and agents. Collapsed by default;
// it opens to the right of the session. It uses the rich composer (mentions, emoji), renders
// Slack-style formatting, and while collapsed shows unread messages as a badge with who sent the
// latest.
import { Avatar, Button, Composer, EMOJI, Markdown, Spinner } from "@boardwork/ui";
import { useEffect, useRef, useState } from "react";
import { type Chat, type ChatMessage, getChat, postChat, readChat } from "../api";
import { realtime } from "../realtime";

const EMOJI_BY = new Map(EMOJI);

// Slack-style marks into the Markdown the viewer reads: *bold*, _italic_, ~strike~, :emoji:.
// Mentions become underlined chips (Slack has no underline, so it is free for them). Code is left alone.
export function slack(text: string, handles: string[] = []): string {
  const known = new Set(handles.map((h) => h.toLowerCase()));
  return text.split(/(```[\s\S]*?```|`[^`\n]+`)/).map((part, i) => {
    if (i % 2) return part;
    return part
      .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g, "$1**$2**")
      .replace(/(^|[^\w_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w_])/g, "$1*$2*")
      .replace(/(^|[^\w~])~(?=\S)([^~\n]+?)(?<=\S)~(?![\w~])/g, "$1~~$2~~")
      .replace(/:([a-z0-9_+-]+):/g, (m, k) => EMOJI_BY.get(k) ?? m)
      .replace(/(^|[^\w`/])@([\w-]+)/g, (m, pre, h) => (known.has(h.toLowerCase()) ? `${pre}__@${h}__` : m));
  }).join("");
}

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export function ChatMessages({ messages, handles }: { messages: ChatMessage[]; handles: string[] }) {
  if (!messages.length) return <p className="note chat-empty">No messages yet. Everyone in the session, and its agent, can talk here.</p>;
  return (
    <ol className="chat-msgs">
      {messages.map((m, i) => {
        const same = i > 0 && messages[i - 1]!.who.id === m.who.id && messages[i - 1]!.who.agent === m.who.agent;
        return (
          <li key={m.id} className={same ? "chat-msg cont" : "chat-msg"} data-message={m.id}>
            {!same && (
              <div className="head">
                <Avatar name={m.who.name ?? m.who.login} src={m.who.avatar_url} size={20} />
                <span className="who">{m.who.agent ? `@${m.who.login}'s agent` : m.who.name ?? `@${m.who.login}`}</span>
                <span className="at">{time(m.created_at)}</span>
              </div>
            )}
            <div className="body"><Markdown source={slack(m.body, handles)} /></div>
          </li>
        );
      })}
    </ol>
  );
}

// The collapsed chat: a button with the unread count and the latest sender's avatar.
export function ChatToggle({ unread, latest, open, onClick }: { unread: number; latest?: ChatMessage["who"] | null; open: boolean; onClick: () => void }) {
  return (
    <Button size="sm" variant={open ? "ghost" : undefined} aria-pressed={open} aria-label={unread ? `Chat, ${unread} unread` : "Chat"} onClick={onClick} className="chat-toggle">
      Chat
      {unread > 0 && !open && (
        <span className="chat-badge" data-unread={unread}>
          {latest && <Avatar name={latest.name ?? latest.login} src={latest.avatar_url} size={16} />}
          <span className="n">{unread > 99 ? "99+" : unread}</span>
        </span>
      )}
    </Button>
  );
}

export function ChatPanel({ chat, onSend, onClose }: { chat: Chat; onSend: (body: string) => Promise<void>; onClose: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { void end.current?.scrollIntoView?.({ block: "end" }); }, [chat.messages.length]);
  const handles = [...chat.people.map((p) => p.login), "agent"];
  const people = [{ handle: "agent", name: "The session's agent", kind: "agent" as const }, ...chat.people.map((p) => ({ handle: p.login, name: p.name ?? p.login, kind: "user" as const }))];
  return (
    <aside className="chat-panel" aria-label="Session chat">
      <div className="chat-head"><h2>Chat</h2><Button size="sm" variant="ghost" onClick={onClose}>Collapse</Button></div>
      <div className="chat-scroll"><ChatMessages messages={chat.messages} handles={handles} /><div ref={end} /></div>
      <Composer surface="chat" people={people} disabled={chat.can_post ? undefined : "Only people who can talk to this session's agent post in its chat."} onSend={async (m) => onSend(m.markdown)} />
    </aside>
  );
}

const KEY = "bw_chat_open";
const stored = () => { try { return globalThis.localStorage?.getItem(KEY) === "1"; } catch { return false; } };

// The chat's state for a session page: loaded once, live, marked read while open.
export function useChat(id: string, meId?: string) {
  const [chat, setChat] = useState<Chat | null>(null);
  const [open, setOpenState] = useState(stored);
  const openRef = useRef(open);
  openRef.current = open;
  const setOpen = (o: boolean) => { setOpenState(o); try { globalThis.localStorage?.setItem(KEY, o ? "1" : "0"); } catch {} };
  useEffect(() => {
    getChat(id).then(setChat, () => {});
    const rt = realtime((e) => {
      const m: ChatMessage | undefined = e.type === "chat.message" ? e.data?.message : undefined;
      if (!m?.id) return;
      setChat((c) => {
        if (!c || c.messages.some((x) => x.id === m.id)) return c;
        const mine = m.who.id === meId && !m.who.agent;
        return { ...c, messages: [...c.messages, m], unread: mine || openRef.current ? c.unread : c.unread + 1 };
      });
    });
    rt.join(`session:${id}`);
    return () => rt.close();
  }, [id]);
  const lastId = chat?.messages.at(-1)?.id;
  useEffect(() => {
    if (!open || !lastId || !chat?.unread) return;
    setChat((c) => (c ? { ...c, unread: 0 } : c));
    readChat(id, lastId).catch(() => {});
  }, [open, lastId, chat?.unread]);
  const latest = chat?.messages.filter((m) => !(m.who.id === meId && !m.who.agent)).at(-1)?.who ?? null;
  const send = async (body: string) => {
    const m = await postChat(id, body);
    setChat((c) => (c && !c.messages.some((x) => x.id === m.id) ? { ...c, messages: [...c.messages, m] } : c));
  };
  return { chat, open, setOpen, latest, send };
}

export const ChatLoading = () => <aside className="chat-panel"><Spinner /></aside>;
