// A session's page. It shows the session's spec.md (S-13): the current text, every version with
// who changed it and why, editing, and a diff between any two versions; its context.md (S-14);
// and its timeline (S-16), the default view. The timeline (S-16)
// and the session window (S-15) build on this page.
import { ChatLoading, ChatPanel, ChatToggle, useChat } from "./Chat";
import { DesignTab } from "./Design";
import { openViewer } from "./Artifacts";
import { Avatar, AvatarStack, Button, Composer, Empty, Input, LiveDot, Markdown, Pill, Segmented, Spinner, Tabs } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type Me, type SessionSummary, type Spec, type SpecDiff, type SpecVersion, type Watcher, compareSpec, getContext, getSession, getSpec, saveSpec, watchSession } from "../api";
import { appLink, inDesktop } from "../desktop";
import { linkClick, navigate } from "../nav";
import { realtime } from "../realtime";
import { DetailsTab, doApprove, doMove, StateControls } from "./SessionDetails";
import { messageOff, PrivacyBadge, SessionSharing } from "./SessionSharing";
import { TimelineTab } from "./Timeline";
import { Topbar } from "./Topbar";

const REASON_LABEL = { draft: "Draft", redirect: "Redirect", update: "Update" } as const;
const when = (t: string) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Who is watching (S-19): their avatars and a watching indicator, top right of the session.
export function WatchersStack({ watchers }: { watchers: Watcher[] }) {
  if (!watchers.length) return <span className="watchers none" data-watchers={0}><LiveDot on={false}>No one watching</LiveDot></span>;
  return (
    <span className="watchers" data-watchers={watchers.length} title={watchers.map((w) => `@${w.login}`).join(", ")}>
      <AvatarStack people={watchers.map((w) => ({ id: w.id, name: w.name ?? w.login, src: w.avatar_url }))} size={22} max={4} />
      <LiveDot>{`${watchers.length} watching`}</LiveDot>
    </span>
  );
}

export function SessionHead({ session, children, onShare, onWatch, controls, chat }: { session: SessionSummary; children?: React.ReactNode; onShare?: () => void; onWatch?: (on: boolean) => void; controls?: React.ReactNode; chat?: React.ReactNode }) {
  return (
    <div className="board-head session-head">
      <div className="crumbs">
        <a className="crumb" href={`/board/${session.board_id}`} onClick={linkClick}>{session.board_title}</a>
        <span className="author"><Avatar name={session.author_name ?? session.author} src={session.author_avatar} size={16} />{session.author_name ?? session.author}</span>
        {(session.agents ?? []).map((a) => (
          <span key={a.id} className="author running-agent" data-agent={a.id} data-online={a.online} title={`An agent acting for @${a.author}${a.online ? ", connected now" : ""}`}>
            <Avatar name={a.name} size={16} agent />{a.name}
          </span>
        ))}
      </div>
      <div className="board-title">
        <h1>{session.title}</h1>
        <Pill state={session.state} />
        {session.kind === "design" && <Pill state="design">Design</Pill>}
        {session.privacy && <PrivacyBadge privacy={session.privacy} from={session.privacy_from ?? "system"} />}
        {controls}
        <span className="sp" />
        <span className="head-right">
        <WatchersStack watchers={session.watchers ?? []} />
        {onWatch && session.can_watch && <Button size="sm" variant={session.watching ? "ghost" : undefined} aria-pressed={!!session.watching} onClick={() => onWatch(!session.watching)}>{session.watching ? "Unwatch" : "Watch"}</Button>}
        {chat}
        <Button size="sm" onClick={() => openViewer(session.id, undefined, `Artifacts: ${session.title}`)}>Artifacts</Button>
        {onShare && session.access === "write" && <Button size="sm" onClick={onShare}>{session.can_manage ? "Share" : "Privacy"}</Button>}
        </span>
      </div>
      {children}
    </div>
  );
}

export function SpecVersions({ versions, viewing, onView, compare, onCompare }: { versions: SpecVersion[]; viewing: number; onView: (v: number) => void; compare: [number, number] | null; onCompare: (pair: [number, number] | null) => void }) {
  const latest = versions[0]?.version ?? 1;
  return (
    <aside className="brief-versions spec-versions">
      <h2>Versions</h2>
      <ol>
        {versions.map((v) => (
          <li key={v.version} data-version={v.version}>
            <button type="button" className={!compare && v.version === viewing ? "on" : ""} onClick={() => (onCompare(null), onView(v.version))}>
              <span className="bw-mono">v{v.version}</span>
              <span>{`${REASON_LABEL[v.reason]} by @${v.author}${v.by_agent ? "'s agent" : ""}`}</span>
              <span className="when">{when(v.created_at)}</span>
              {v.note && <span className="why">{v.note}</span>}
            </button>
          </li>
        ))}
      </ol>
      {versions.length > 1 && (
        <div className="compare">
          <span className="note">Compare</span>
          <select className="bw-input" aria-label="Compare from" value={compare?.[0] ?? latest - 1} onChange={(e) => onCompare([Number(e.target.value), compare?.[1] ?? latest])}>
            {versions.map((v) => <option key={v.version} value={v.version}>v{v.version}</option>)}
          </select>
          <span className="note">with</span>
          <select className="bw-input" aria-label="Compare to" value={compare?.[1] ?? latest} onChange={(e) => onCompare([compare?.[0] ?? latest - 1, Number(e.target.value)])}>
            {versions.map((v) => <option key={v.version} value={v.version}>v{v.version}</option>)}
          </select>
          {!compare && <Button size="sm" onClick={() => onCompare([latest - 1, latest])}>Show changes</Button>}
        </div>
      )}
    </aside>
  );
}

export function DiffView({ diff }: { diff: SpecDiff }) {
  return (
    <div className="spec-diff" data-from={diff.from} data-to={diff.to}>
      <p className="note">{`v${diff.from} to v${diff.to}: ${diff.added} added, ${diff.removed} removed`}</p>
      <table>
        <tbody>
          {diff.lines.map((l, i) => (
            <tr key={i} className={l.op === "+" ? "add" : l.op === "-" ? "del" : ""}>
              <td className="n">{l.a ?? ""}</td>
              <td className="n">{l.b ?? ""}</td>
              <td className="op">{l.op}</td>
              <td className="t">{l.text || " "}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Once build has started, a change needs a reason; the note says what prompted it.
export function SpecEditor({ spec, started, onSave, onCancel }: { spec: Spec; started: boolean; onSave: (markdown: string, reason?: "redirect" | "update", note?: string) => Promise<void>; onCancel: () => void }) {
  const [reason, setReason] = useState<"redirect" | "update">("update");
  const [note, setNote] = useState("");
  return (
    <div className="spec-editor">
      {started ? (
        <div className="spec-why">
          <Segmented<"redirect" | "update"> options={[{ id: "update", label: "Update" }, { id: "redirect", label: "Redirect" }]} value={reason} onChange={setReason} />
          <Input placeholder="Why it changes (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Why the spec changes" />
          <span className="note">{reason === "redirect" ? "The session's goal changes." : "The goal stays; the spec gets more exact."}{` Saves v${spec.version + 1}.`}</span>
        </div>
      ) : (
        <p className="note">Build has not started: edits replace the draft. Once the session goes active, every change becomes a new version.</p>
      )}
      <Composer surface="spec" initial={spec.markdown} keepAfterSend autoFocus onSend={(m) => onSave(m.markdown, started ? reason : undefined, note || undefined)} />
      <div><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </div>
  );
}

export type SessionTab = "timeline" | "spec" | "context" | "design" | "details";

// context.md as the session keeps it, refreshed whenever the session records something.
export function ContextView({ markdown, entries }: { markdown: string; entries: number }) {
  return (
    <section className="brief-main context-view" data-entries={entries}>
      <div className="brief-bar">
        <span className="bw-mono">context.md</span>
        <span className="note">{`${entries === 1 ? "1 entry" : `${entries} entries`}, updated as the session works`}</span>
      </div>
      <Markdown source={markdown} />
    </section>
  );
}

function ContextTab({ id }: { id: string }) {
  const [c, setC] = useState<{ markdown: string; entries: unknown[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const load = () => getContext(id).then(setC, (e) => setError(e.message));
    load();
    const rt = realtime((e) => { if (e.type === "session.context" || e.type === "session.state") load(); });
    rt.join(`session:${id}`);
    return () => rt.close();
  }, [id]);
  if (error) return <Empty title="Could not load context.md">{error}</Empty>;
  return c ? <ContextView markdown={c.markdown} entries={c.entries.length} /> : <Spinner />;
}

export function SessionPage({ me, id, tab = "timeline" }: { me?: Me | null; id: string; tab?: SessionTab }) {
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [data, setData] = useState<{ spec: Spec; versions: SpecVersion[] } | null>(null);
  const [old, setOld] = useState<Spec | null>(null);
  const [compare, setCompare] = useState<[number, number] | null>(null);
  const [diff, setDiff] = useState<SpecDiff | null>(null);
  const [edit, setEdit] = useState(false);
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);
  const load = () => getSpec(id).then(setData, (e) => setError(e.message));
  const refresh = () => (setError(""), getSession(id).then(setSession, () => {}));
  const chat = useChat(id, me?.id);
  useEffect(() => {
    getSession(id).then(setSession, (e) => setError(e.message));
    load();
    const rt = realtime((e) => {
      if (e.type === "session.spec") load();
      if (e.type === "session.state" || e.type === "session.privacy" || e.type === "session.updated") getSession(id).then(setSession, () => {});
      if (e.type === "session.watchers") setSession((s) => (s ? { ...s, watchers: e.data.watchers, watching: e.data.watchers.some((w: Watcher) => w.id === me?.id) } : s));
    });
    rt.join(`session:${id}`);
    return () => rt.close();
  }, [id]);
  useEffect(() => {
    if (!compare) return setDiff(null);
    compareSpec(id, compare[0], compare[1]).then(setDiff, (e) => setError(e.message));
  }, [id, compare?.[0], compare?.[1]]);
  const top = <Topbar me={me}>{!inDesktop() && <a className="bw-btn ghost sm" href={appLink("session", id)}>Open in the desktop app</a>}</Topbar>;
  if (error && !session) return <div className="app">{top}<main className="board-body"><Empty title="This session is not available">{error}</Empty></main></div>;
  if (!session || !data) return <div className="app">{top}<div className="app-loading"><Spinner size={16} /></div></div>;
  const shown = old ?? data.spec;
  return (
    <div className="app" data-route={`session/${id}`}>
      {top}
      <SessionHead session={session} onShare={() => setSharing(true)}
        chat={<ChatToggle unread={chat.chat?.unread ?? 0} latest={chat.latest} open={chat.open} onClick={() => chat.setOpen(!chat.open)} />}
        controls={<StateControls session={session} me={me}
          onMove={(to) => doMove(id, to).then(refresh, (e) => setError(e.message))}
          onApprove={(on) => doApprove(id, on).then(setSession, (e) => setError(e.message))} />}
        onWatch={(on) => {
        setSession((s) => (s ? { ...s, watching: on } : s));
        watchSession(id, on).then((r) => setSession((s) => (s ? { ...s, watching: r.watching, watchers: r.watchers } : s)), (e) => setError(e.message));
      }}>
        <Tabs<SessionTab> value={tab} onChange={(t) => navigate(t === "timeline" ? `/session/${id}` : `/session/${id}/${t}`)} tabs={[{ id: "timeline", label: "Timeline" }, { id: "spec", label: "Spec" }, { id: "context", label: "Context" }, { id: "design", label: "Design" }, { id: "details", label: "Details" }]} />
      </SessionHead>
      <div className={chat.open ? "session-body with-chat" : "session-body"}>
      <main className="board-body">
        {error && session && <p className="bw-field-err">{error}</p>}
        {tab === "design" ? <DesignTab session={session} /> : tab === "details" ? <DetailsTab session={session} onChanged={refresh} /> : tab === "timeline" ? <TimelineTab id={id} access={session.access} off={messageOff(session)} /> : tab === "context" ? <ContextTab id={id} /> : <div className="brief-page">
          <section className="brief-main">
            <div className="brief-bar">
              <span className="bw-mono">spec.md</span>
              <Pill state="queued">v{shown.version}</Pill>
              {old && <span className="note">An earlier version</span>}
              <span className="sp" />
              {session.access === "write" && !edit && !compare && <Button size="sm" onClick={() => (setOld(null), setEdit(true))}>Edit spec</Button>}
              {compare && <Button size="sm" variant="ghost" onClick={() => setCompare(null)}>Close comparison</Button>}
            </div>
            {edit ? (
              <SpecEditor spec={data.spec} started={!!session.started_at} onCancel={() => setEdit(false)} onSave={async (md, reason, note) => {
                setError("");
                const r = await saveSpec(id, md, { reason, note });
                setData({ spec: r.spec, versions: r.versions });
                setEdit(false);
              }} />
            ) : compare ? (diff ? <DiffView diff={diff} /> : <Spinner />) : <Markdown source={shown.markdown} />}
            {error && <p className="bw-field-err">{error}</p>}
          </section>
          <SpecVersions versions={data.versions} viewing={shown.version} compare={compare} onCompare={(c) => (setEdit(false), setCompare(c))}
            onView={(v) => (v === data.spec.version ? setOld(null) : getSpec(id, v).then((d) => setOld(d.spec)), setEdit(false))} />
        </div>}
      </main>
      {chat.open && (chat.chat ? <ChatPanel chat={chat.chat} onSend={chat.send} onClose={() => chat.setOpen(false)} /> : <ChatLoading />)}
      </div>
      {sharing && <SessionSharing session={session} onClose={() => (setSharing(false), getSession(id).then(setSession, () => {}))} />}
    </div>
  );
}
