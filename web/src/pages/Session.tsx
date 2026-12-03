// A session's sheet over its board (D-21). It shows the session's timeline (S-16), the default view;
// its details; its spec.md (S-13) with every version, editing and diffs; its context.md (S-14); its
// design; and its chat.
import { ChatLoading, ChatPanel, useChat } from "./Chat";
import { CardQuestion, isFor, WorkChips } from "./Board";
import { DesignTab } from "./Design";
import { openViewer } from "./Artifacts";
import { Avatar, AvatarStack, Button, Composer, Empty, IconButton, Input, LiveDot, Markdown, Pill, Segmented, Spinner, Tabs } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type BoardSession, type BoardSummary, type Me, type SessionSummary, type Spec, type SpecDiff, type SpecVersion, type Watcher, compareSpec, getContext, getSession, getSpec, saveSpec, watchSession } from "../api";
import { appLink, inDesktop } from "../desktop";
import { linkClick, navigate } from "../nav";
import { realtime } from "../realtime";
import { DetailsTab, doBuild, doMove, StateControls } from "./SessionDetails";
import { messageOff, PrivacyBadge, SessionSharing } from "./SessionSharing";
import { TimelineTab } from "./Timeline";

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

export type SessionTab = "overview" | "timeline" | "spec" | "context" | "design" | "details" | "chat";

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

// D-21: there is no session page. A session opens in a sheet over its board, like Spill's details
// viewer: id, state and stage on top, the title, who wrote it and who works on it, its controls,
// then tabs. Open questions are answered at the top of the sheet, as on the card. Escape closes it,
// the arrow keys step through the board's cards.
export function SessionSheet({ me, id, tab = "overview", label, card, board, onClose, onStep }: {
  me?: Me | null; id: string; tab?: SessionTab; label?: string; card?: BoardSession; board?: BoardSummary;
  onClose: () => void; onStep?: (dir: 1 | -1) => void;
}) {
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);
  const refresh = () => (setError(""), getSession(id).then(setSession, () => {}));
  const chat = useChat(id, me?.id);
  useEffect(() => {
    getSession(id).then(setSession, (e) => setError(e.message));
    const rt = realtime((e) => {
      if (e.type === "session.state" || e.type === "session.privacy" || e.type === "session.updated") getSession(id).then(setSession, () => {});
      if (e.type === "session.watchers") setSession((s) => (s ? { ...s, watchers: e.data.watchers, watching: e.data.watchers.some((w: Watcher) => w.id === me?.id) } : s));
    });
    rt.join(`session:${id}`);
    return () => rt.close();
  }, [id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable=true], .ProseMirror") || document.querySelector(".modal-scrim"))) return;
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      else if (onStep && (e.key === "ArrowDown" || e.key === "ArrowUp") && !e.metaKey && !e.altKey) { e.preventDefault(); onStep(e.key === "ArrowDown" ? 1 : -1); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose, onStep]);
  const go = (t: SessionTab) => navigate(t === "overview" ? `/session/${id}` : `/session/${id}/${t}`);
  const questions = card?.questions ?? [];
  return (
    <aside className="session-sheet" role="dialog" aria-label={session?.title ?? card?.title ?? "Session"} data-session={id} data-tab={tab}>
      <header className="sheet-head">
        <div className="sheet-meta">
          {label && <span className="id">{label}</span>}
          {session && (session.state === "pending" ? <span className="stage-pill" data-stage={session.stage ?? "drafting"}>{STAGE_NAME[session.stage ?? "drafting"]}</span> : <Pill state={session.state} />)}
          {session?.kind === "design" && <Pill state="design">Design</Pill>}
          {session?.privacy && <PrivacyBadge privacy={session.privacy} from={session.privacy_from ?? "system"} />}
          <span className="sp" />
          {onStep && <span className="kb"><button type="button" aria-label="Previous session" title="Previous (Up)" onClick={() => onStep(-1)}>&uarr;</button><button type="button" aria-label="Next session" title="Next (Down)" onClick={() => onStep(1)}>&darr;</button></span>}
          {!inDesktop() && <a className="bw-btn ghost sm" href={appLink("session", id)}>Desktop app</a>}
          <IconButton label="Close" className="sheet-x" onClick={onClose}>&times;</IconButton>
        </div>
        <h2>{session?.title ?? card?.title ?? ""}</h2>
        {session && (
          <div className="prov">
            <span className="author"><Avatar name={session.author_name ?? session.author} src={session.author_avatar} size={18} />{session.author_name ?? session.author}</span>
            {(session.agents ?? []).map((a) => (
              <span key={a.id} className="author running-agent" data-agent={a.id} data-online={a.online} title={`An agent acting for @${a.author}${a.online ? ", connected now" : ""}`}><Avatar name={a.name} size={18} agent />{a.name}</span>
            ))}
            <span className="sp" />
            <WatchersStack watchers={session.watchers ?? []} />
          </div>
        )}
        {session && (
          <div className="sheet-actions">
            <StateControls session={session} me={me}
              onMove={(to) => doMove(id, to).then(refresh, (e) => setError(e.message))}
              onBuild={() => doBuild(id).then(setSession, (e) => setError(e.message))} />
            <span className="sp" />
            {session.can_watch && <Button size="sm" variant={session.watching ? "ghost" : undefined} aria-pressed={!!session.watching} onClick={() => {
              const on = !session.watching;
              setSession((s) => (s ? { ...s, watching: on } : s));
              watchSession(id, on).then((r) => setSession((s) => (s ? { ...s, watching: r.watching, watchers: r.watchers } : s)), (e) => setError(e.message));
            }}>{session.watching ? "Unwatch" : "Watch"}</Button>}
            <Button size="sm" onClick={() => openViewer(session.id, undefined, `Artifacts: ${session.title}`)}>Artifacts</Button>
            {session.access === "write" && <Button size="sm" onClick={() => setSharing(true)}>{session.can_manage ? "Share" : "Privacy"}</Button>}
          </div>
        )}
        <Tabs<SessionTab> value={tab} onChange={go} tabs={[{ id: "overview", label: "Overview" }, { id: "timeline", label: "Timeline" }, { id: "details", label: "Details" }, { id: "spec", label: "Spec" }, { id: "context", label: "Context" }, { id: "design", label: "Design" }, { id: "chat", label: chat.chat?.unread ? `Chat (${chat.chat.unread})` : "Chat" }]} />
      </header>
      <div className="sheet-body">
        {error && <p className="bw-field-err">{error}</p>}
        {card && board && questions.length > 0 && (
          <div className="sheet-questions">
            {questions.map((q) => <CardQuestion key={q.id} q={q} forYou={isFor(q.target, card, me?.id, board)} canAnswer={!!me && (board.role !== "watcher" || !q.decision)} />)}
          </div>
        )}
        {!session ? (error ? <Empty title="This session is not available">{error}</Empty> : <Spinner />)
          : tab === "design" ? <DesignTab session={session} />
          : tab === "details" ? <DetailsTab session={session} onChanged={refresh} />
          : tab === "context" ? <ContextTab id={id} />
          : tab === "spec" ? <SpecTab id={id} session={session} />
          : tab === "chat" ? (chat.chat ? <ChatPanel chat={chat.chat} onSend={chat.send} onClose={() => go("overview")} /> : <ChatLoading />)
          : tab === "overview" ? <Overview session={session} card={card} />
          : <TimelineTab id={id} access={session.access} off={messageOff(session)} />}
      </div>
      {sharing && session && <SessionSharing session={session} onClose={() => (setSharing(false), refresh())} />}
    </aside>
  );
}

// S-15: what the session is for and where it stands, at a glance: its description, acceptance
// checks, steps, what the build needs, and where the work is.
export function Overview({ session, card }: { session: SessionSummary; card?: BoardSession }) {
  const steps = card?.steps ?? [];
  const acceptance = card?.acceptance ?? session.acceptance ?? [];
  const reqs = card?.requirements ?? session.requirements ?? [];
  const agents = session.agents ?? [];
  return (
    <div className="overview">
      {(card?.description ?? session.description) ? <p className="lead">{card?.description ?? session.description}</p> : <p className="note">No description yet.</p>}
      {(card?.branch || card?.pr_url || agents.length > 0) && (
        <section>
          <h4>Work</h4>
          {agents.map((a) => <p key={a.id} className="agent-line">{`${a.name}${a.model ? `, ${a.model}` : ""}, ${a.online ? "online" : "offline"}`}</p>)}
          {card && <WorkChips s={card} />}
        </section>
      )}
      <section>
        <h4>{`Acceptance checks (${card?.verifications?.filter((v) => v.passed && v.check < acceptance.length).length ?? 0} of ${acceptance.length} verified)`}</h4>
        {acceptance.length ? (
          <ul className="checks-list">
            {acceptance.map((a, i) => {
              const v = card?.verifications?.find((x) => x.check === i);
              return (
                <li key={i} data-state={v ? (v.passed ? "pass" : "fail") : "open"}>
                  <span className="c">{a}</span>
                  {v ? <span className="v">{`${v.passed ? "Verified" : "Failed"} by @${v.author}${v.by_agent ? "'s agent" : ""}: ${v.how}`}</span> : <span className="v">Not verified yet</span>}
                  {v?.screenshot && <a className="shot" href={v.screenshot.url} target="_blank" rel="noreferrer"><img src={v.screenshot.url} alt={`Screenshot: ${v.screenshot.name}`} loading="lazy" /></a>}
                </li>
              );
            })}
          </ul>
        ) : <p className="note">None yet.</p>}
      </section>
      <section>
        <h4>{`Steps (${steps.filter((x) => x.done).length} of ${steps.length})`}</h4>
        {steps.length ? <ol className="steps-list">{steps.map((x, i) => <li key={i} data-done={x.done}><span className="n">{i + 1}</span>{x.text}</li>)}</ol> : <p className="note">None yet.</p>}
      </section>
      {reqs.length > 0 && (
        <section>
          <h4>What the build needs</h4>
          <ul>{reqs.map((r) => <li key={`${r.kind}:${r.name}`} data-ok={r.available}>{`${r.kind === "tool" ? "Tool" : "Permission"}: ${r.name}${r.available ? "" : ", not available yet"}${r.note ? `. ${r.note}` : ""}`}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

const STAGE_NAME = { drafting: "Drafting", review: "In review", ready: "Ready" } as const;

// spec.md (S-13): the current text, its versions, editing, and a diff between two versions.
function SpecTab({ id, session }: { id: string; session: SessionSummary }) {
  const [data, setData] = useState<{ spec: Spec; versions: SpecVersion[] } | null>(null);
  const [old, setOld] = useState<Spec | null>(null);
  const [compare, setCompare] = useState<[number, number] | null>(null);
  const [diff, setDiff] = useState<SpecDiff | null>(null);
  const [edit, setEdit] = useState(false);
  const [error, setError] = useState("");
  const load = () => getSpec(id).then(setData, (e) => setError(e.message));
  useEffect(() => {
    load();
    const rt = realtime((e) => { if (e.type === "session.spec") load(); });
    rt.join(`session:${id}`);
    return () => rt.close();
  }, [id]);
  useEffect(() => {
    if (!compare) return setDiff(null);
    compareSpec(id, compare[0], compare[1]).then(setDiff, (e) => setError(e.message));
  }, [id, compare?.[0], compare?.[1]]);
  if (!data) return error ? <Empty title="Could not load spec.md">{error}</Empty> : <Spinner />;
  const shown = old ?? data.spec;
  return (
    <div className="brief-page spec-tab">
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
    </div>
  );
}
