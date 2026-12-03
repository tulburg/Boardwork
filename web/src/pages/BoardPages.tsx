// A board's pages (S-8): its home (the board view comes with S-15), its brief with versions, and
// its settings. They share a header with the board's title and tabs.
import { Attachments, Button, Composer, Empty, Input, Markdown, Pill, Segmented, Spinner, Tabs } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type BoardMode, type BoardSession, type BoardSummary, type Brief, type BriefVersion, type Me, type PersonalAgent, type Settings, fromBriefAttachments, addSection, createBoardSession, getBoard, getBoardOutline, getBoardSessions, issueDraftingToken, renameSection, type Section, getBrief, getSettings, saveBrief, saveSettings, setBoardMode, toBriefAttachments, unfurlLink } from "../api";
import { appLink, inDesktop } from "../desktop";
import { linkClick, navigate } from "../nav";
import { realtime } from "../realtime";
import { ModeSwitch } from "./BoardMode";
import { BUILD_MODES, BuildModeChoice } from "./BuildMode";
import { SharingSection } from "./Sharing";
import { AgentInvites, AgentRules } from "./AgentInvites";
import { AgentAvatar, Topbar } from "./Topbar";

export type BoardTab = "board" | "brief" | "settings";

export function BoardShell({ me, board, tab, children, onMode, modeError }: { me?: Me | null; board: BoardSummary | null; tab: BoardTab; children: React.ReactNode; onMode?: (m: BoardMode) => void; modeError?: string }) {
  const id = board?.id;
  return (
    <div className="app">
      <Topbar me={me}>{id && !inDesktop() && <a className="bw-btn ghost sm" href={appLink("board", id)}>Open in the desktop app</a>}</Topbar>
      <div className="board-head">
        <div className="board-title">
          <h1>{board?.title ?? " "}</h1>
          {board && <ModeSwitch mode={board.mode} canSwitch={board.role !== "watcher" && !!onMode} onSwitch={(m) => onMode?.(m)} error={modeError} />}
        </div>
        {id && (
          <Tabs<BoardTab> value={tab} onChange={(t) => navigate(t === "board" ? `/board/${id}` : `/board/${id}/${t}`)} tabs={[{ id: "board", label: "Board" }, { id: "brief", label: "Brief" }, { id: "settings", label: "Settings" }]} />
        )}
      </div>
      <main className="board-body">{children}</main>
    </div>
  );
}

// Loads the board and keeps its mode live: anyone's switch arrives as a board.mode event.
function useBoard(id: string) {
  const [board, setBoard] = useState<BoardSummary | null>(null);
  const [error, setError] = useState("");
  const [modeError, setModeError] = useState("");
  useEffect(() => void getBoard(id).then(setBoard, (e) => setError(e.message)), [id]);
  useEffect(() => {
    const rt = realtime((e) => {
      if (e.type === "board.mode") setBoard((b) => (b ? { ...b, mode: e.data.mode } : b));
    });
    rt.join(`board:${id}`);
    return () => rt.close();
  }, [id]);
  const switchMode = (mode: BoardMode) => {
    setModeError("");
    const was = board?.mode;
    setBoard((b) => (b ? { ...b, mode } : b));
    setBoardMode(id, mode).catch((e) => (setModeError(e.message), setBoard((b) => (b && was ? { ...b, mode: was } : b))));
  };
  return { board, error, switchMode, modeError };
}

export function BoardPage({ me, id, tab }: { me?: Me | null; id: string; tab: BoardTab }) {
  const { board, error, switchMode, modeError } = useBoard(id);
  if (error) return <BoardShell me={me} board={null} tab={tab}><Empty title="This board is not available">{error}</Empty></BoardShell>;
  return (
    <BoardShell me={me} board={board} tab={tab} onMode={switchMode} modeError={modeError}>
      {!board ? <Spinner /> : tab === "brief" ? <BriefPage board={board} /> : tab === "settings" ? <SettingsPage board={board} /> : <BoardHome board={board} agent={board.role === "owner" ? me?.agent ?? null : null} />}
    </BoardShell>
  );
}

// Until the board view (S-15) is built, the board's home lists its sessions, blocked first (S-17).
// The board's sessions (S-17, S-22): blocked first, then each section in order with children
// under their parent and what each depends on. Sessions outside every section come last.
export function SessionList({ sessions, sections = [], onRename }: { sessions: BoardSession[]; sections?: Section[]; onRename?: (id: string, title: string) => void }) {
  const titles = new Map(sessions.map((s) => [s.id, s.title]));
  const blocked = sessions.filter((s) => s.state === "blocked");
  const rest = sessions.filter((s) => s.state !== "blocked");
  const row = (s: BoardSession, depth = 0) => {
    const after = (s.depends_on ?? []).map((d) => titles.get(d)).filter(Boolean);
    return (
      <li key={s.id} className={[s.state === "blocked" ? "blocked" : "", depth ? "child" : ""].join(" ").trim() || undefined} data-session={s.id} data-depth={depth || undefined}>
        <a href={`/session/${s.id}`} onClick={linkClick}>
          <Pill state={s.state} />
          <span className="t">{s.title}{after.length > 0 && <span className="after">{`After ${after.join(", ")}`}</span>}</span>
          {s.open_questions > 0 && <span className="q">{s.open_questions === 1 ? "1 open question" : `${s.open_questions} open questions`}</span>}
          <span className="by">{`@${s.author}`}</span>
        </a>
      </li>
    );
  };
  // Children follow their parent when both are in the group; otherwise they stand on their own.
  const tree = (group: BoardSession[]) => {
    const ids = new Set(group.map((s) => s.id));
    const out: React.ReactNode[] = [];
    const walk = (s: BoardSession, depth: number) => {
      out.push(row(s, depth));
      for (const c of group.filter((x) => x.parent_id === s.id)) walk(c, Math.min(depth + 1, 3));
    };
    for (const s of group.filter((x) => !x.parent_id || !ids.has(x.parent_id))) walk(s, 0);
    return out;
  };
  const known = new Set(sections.map((x) => x.id));
  const loose = rest.filter((s) => !s.section_id || !known.has(s.section_id));
  return (
    <div className="session-list">
      {blocked.length > 0 && (<section><h2>{`Blocked (${blocked.length})`}</h2><ul>{blocked.map((s) => row(s))}</ul></section>)}
      {sections.map((sec) => {
        const mine = rest.filter((s) => s.section_id === sec.id);
        return (
          <section key={sec.id} data-section={sec.id}>
            <SectionTitle title={sec.title} count={mine.length} onRename={onRename && ((t) => onRename(sec.id, t))} />
            {mine.length ? <ul>{tree(mine)}</ul> : <p className="note">No sessions in this section.</p>}
          </section>
        );
      })}
      {(loose.length > 0 || !sections.length) && (
        <section>
          <h2>{sections.length ? "Not in a section" : blocked.length ? "Other sessions" : "Sessions"}</h2>
          {loose.length ? <ul>{tree(loose)}</ul> : <p className="note">No other sessions.</p>}
        </section>
      )}
    </div>
  );
}

function SectionTitle({ title, count, onRename }: { title: string; count: number; onRename?: (t: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);
  if (editing && onRename) {
    return (
      <form className="section-rename" onSubmit={(e) => { e.preventDefault(); if (value.trim().length >= 2) onRename(value.trim()); setEditing(false); }}>
        <Input aria-label="Section title" value={value} onChange={(e) => setValue(e.target.value)} autoFocus onBlur={() => setEditing(false)} />
      </form>
    );
  }
  return (
    <h2 className="section-title">
      <span>{title}</span><span className="bw-mono count">{count}</span>
      {onRename && <button type="button" className="rename" onClick={() => (setValue(title), setEditing(true))}>Rename</button>}
    </h2>
  );
}

// S-30: what the board owner's agent is doing with the brief, in one line.
export function agentStatus(agent: PersonalAgent, state: string): string {
  if (state === "drafting") return `${agent.name} is drafting this board's sessions`;
  return agent.listening ? `${agent.name} has the brief and is starting` : `The brief is waiting for ${agent.name}. It is not listening right now and picks the brief up when it next checks in.`;
}

// S-22, S-29: the brief goes to the owner's personal agent. A board-scoped drafting token can still
// hand this one board to a different agent; it is shown once and drafts this board only.
export function DraftingAgent({ boardId, state, agent, origin = typeof location === "undefined" ? "" : location.origin }: { boardId: string; state: string; agent?: PersonalAgent | null; origin?: string }) {
  const [token, setToken] = useState("");
  const [other, setOther] = useState(false);
  const [error, setError] = useState("");
  if (state === "drafted") return null;
  const issue = () => issueDraftingToken(boardId).then((t) => setToken(t.token), (e) => setError(e.message));
  return (
    <div className="drafting-agent">
      {token ? (
        <>
          <p>Give the agent this token. It is shown once and drafts this board only.</p>
          <code className="bw-mono tok">{token}</code>
          <p className="note">{`The agent reads the brief with GET ${origin}/api/draft and posts every section and session, with specs, parents, dependencies and open questions, to POST ${origin}/api/draft. Both take the token as a Bearer header.`}</p>
        </>
      ) : agent && !other ? (
        <>
          <div className="agent-working" data-state={state} data-listening={!!agent.listening}>
            <AgentAvatar agent={agent} size={24} />
            <span>{agentStatus(agent, state)}</span>
            {(state === "drafting" || agent.listening) && <span className="working-dots" aria-hidden="true"><i /><i /><i /></span>}
          </div>
          <Button size="sm" variant="ghost" onClick={() => setOther(true)}>Use a different agent for this board</Button>
        </>
      ) : (
        <>
          <p>{state === "drafting" ? "An agent is drafting this board's sessions." : "This board's brief is waiting for an agent to draft its sessions."}</p>
          <Button size="sm" onClick={issue}>Connect a drafting agent</Button>
          {error && <span className="bw-field-err">{error}</span>}
        </>
      )}
    </div>
  );
}

// S-12: a new session from its title and why it needs doing.
export function NewSession({ onCreate }: { onCreate: (f: { title: string; description: string }) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  if (!open) return <div className="new-session-bar"><Button size="sm" onClick={() => setOpen(true)}>New session</Button></div>;
  return (
    <form className="new-session" onSubmit={async (e) => {
      e.preventDefault();
      setError("");
      try { await onCreate({ title, description }); setOpen(false); setTitle(""); setDescription(""); } catch (x) { setError((x as Error).message); }
    }}>
      <Input placeholder="A clear, complete title" aria-label="Session title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      <textarea className="bw-input" placeholder="Why it needs doing" aria-label="Why it needs doing" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
      <div className="row">
        <Button type="submit" variant="primary" size="sm" disabled={title.trim().length < 3}>Create session</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        {error && <span className="bw-field-err">{error}</span>}
      </div>
    </form>
  );
}

function BoardHome({ board, agent }: { board: BoardSummary; agent: PersonalAgent | null }) {
  const [sessions, setSessions] = useState<BoardSession[] | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [adding, setAdding] = useState("");
  const edit = board.role !== "watcher";
  const [draftState, setDraftState] = useState(board.draft_state);
  useEffect(() => {
    const load = () => getBoardOutline(board.id).then((d) => (setSessions(d.sessions), setSections(d.sections)), () => setSessions([]));
    load();
    const rt = realtime((e) => {
      if (e.type === "session.state" || e.type === "session.updated" || e.type === "board.sections") load();
      const st = (e.data as { draft_state?: string } | null)?.draft_state;
      if (e.type === "board.brief" && st) setDraftState(st);
    });
    rt.join(`board:${board.id}`);
    return () => rt.close();
  }, [board.id]);
  return (
    <div data-route={`board/${board.id}`}>
      {edit && draftState !== "none" && <DraftingAgent boardId={board.id} state={draftState} agent={agent} />}
      {edit && (
        <div className="board-home-bar">
          <NewSession onCreate={async (f) => { const s = await createBoardSession(board.id, f); navigate(`/session/${s.id}/details`); }} />
          <form className="add-section" onSubmit={(e) => { e.preventDefault(); if (adding.trim().length >= 2) addSection(board.id, adding.trim()).then((l) => (setSections(l), setAdding("")), () => {}); }}>
            <Input aria-label="New section" placeholder="New section" value={adding} onChange={(e) => setAdding(e.target.value)} />
          </form>
        </div>
      )}
      {!sessions ? <Spinner /> : sessions.length || sections.length ? <SessionList sessions={sessions} sections={sections} onRename={edit ? (id, t) => renameSection(id, t).then(setSections, () => {}) : undefined} /> : (
        <Empty title={agent && (draftState === "waiting" || draftState === "drafting") ? `Sessions appear here as ${agent.name} drafts them` : draftState === "waiting" ? "Waiting for an agent to draft this board's sessions" : "No sessions yet"}>The brief and settings are in the tabs above.</Empty>
      )}
    </div>
  );
}

export function BriefView({ brief, versions, viewing, onView }: { brief: Brief; versions: BriefVersion[]; viewing: number; onView: (v: number) => void }) {
  return (
    <aside className="brief-versions">
      <h2>Versions</h2>
      <ol>
        {versions.map((v) => (
          <li key={v.version}>
            <button type="button" className={v.version === viewing ? "on" : ""} onClick={() => onView(v.version)}>
              <span className="bw-mono">v{v.version}</span>
              <span>{v.author}</span>
              <span className="when">{new Date(v.created_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
            </button>
          </li>
        ))}
      </ol>
      {viewing !== versions[0]?.version && <p className="note">{`Viewing v${brief.version}. Editing saves a new version.`}</p>}
    </aside>
  );
}

function BriefPage({ board }: { board: BoardSummary }) {
  const [data, setData] = useState<{ brief: Brief; versions: BriefVersion[] } | null>(null);
  const [old, setOld] = useState<Brief | null>(null);
  const [edit, setEdit] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => void getBrief(board.id).then(setData, (e) => setError(e.message)), [board.id]);
  if (error) return <Empty title="Could not load the brief">{error}</Empty>;
  if (!data) return <Spinner />;
  const latest = data.brief;
  const shown = old ?? latest;
  const canEdit = board.role !== "watcher";
  return (
    <div className="brief-page">
      <section className="brief-main">
        <div className="brief-bar">
          <Pill state="queued">v{shown.version}</Pill>
          {old && <span className="note">An earlier version</span>}
          <span className="sp" />
          {canEdit && !edit && <Button size="sm" onClick={() => (setOld(null), setEdit(true))}>Edit brief</Button>}
          {edit && <Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancel</Button>}
        </div>
        {edit ? (
          <Composer
            surface="brief"
            initial={latest.markdown}
            initialAttachments={fromBriefAttachments(latest.attachments)}
            unfurl={unfurlLink}
            keepAfterSend
            autoFocus
            onSend={async (m) => {
              setError("");
              const next = await saveBrief(board.id, m.markdown, await toBriefAttachments(m.attachments));
              setData(next);
              setEdit(false);
            }}
          />
        ) : (
          <>
            <Markdown source={shown.markdown} />
            {shown.attachments.length > 0 && <Attachments items={fromBriefAttachments(shown.attachments)} />}
          </>
        )}
      </section>
      <BriefView brief={shown} versions={data.versions} viewing={shown.version} onView={(v) => (v === latest.version ? setOld(null) : getBrief(board.id, v).then((d) => setOld(d.brief)), setEdit(false))} />
    </div>
  );
}

export function SettingsView({ settings, canChange, onChange, saving, children }: { settings: Settings; canChange: boolean; onChange?: (s: Settings) => void; saving?: boolean; children?: React.ReactNode }) {
  const mode = BUILD_MODES.find((m) => m.id === settings.build_mode)!;
  return (
    <div className="settings-page">
      <section>
        <h2>Build setting</h2>
        <p className="current" data-build-mode={settings.build_mode}>{`${mode.title}: ${mode.text}`}</p>
        <BuildModeChoice value={settings.build_mode} disabled={!canChange || saving} onChange={(m) => onChange?.({ ...settings, build_mode: m })} />
        {!canChange && <p className="note">Only the board's owner changes this.</p>}
      </section>
      <section>
        <h2>Visibility</h2>
        <p className="current" data-visibility={settings.visibility}>Private: only the board's members, and people with a share link, can see it.</p>
      </section>
      <section>
        <h2>Session privacy</h2>
        <p className="current" data-session-privacy={settings.session_privacy ?? "inherit"}>{`New sessions are ${(settings.session_privacy ?? settings.system_session_privacy ?? "unrestricted")}${settings.session_privacy ? "" : " (the system rule)"}. A session's author can change its own.`}</p>
        {canChange && (
          <Segmented<"inherit" | "unrestricted" | "restricted"> options={[{ id: "inherit", label: "System rule" }, { id: "unrestricted", label: "Unrestricted" }, { id: "restricted", label: "Restricted" }]}
            value={settings.session_privacy ?? "inherit"} onChange={(v) => onChange?.({ ...settings, session_privacy: v === "inherit" ? null : v })} />
        )}
      </section>
      {children}
      <section>
        <h2>Drafting</h2>
        <p className="current">{settings.draft_state === "waiting" ? "The brief is waiting for an agent to draft the board's sessions." : settings.draft_state === "drafting" ? "An agent is drafting the board's sessions." : settings.draft_state === "drafted" ? "The board's sessions are drafted." : "No drafting requested."}</p>
      </section>
    </div>
  );
}

function SettingsPage({ board }: { board: BoardSummary }) {
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => void getSettings(board.id).then(setS, (e) => setError(e.message)), [board.id]);
  if (!s) return error ? <Empty title="Could not load settings">{error}</Empty> : <Spinner />;
  return (
    <>
      <SettingsView settings={s} canChange={board.role === "owner"} saving={saving} onChange={async (next) => {
        setSaving(true);
        setError("");
        try { setS(await saveSettings(board.id, next.session_privacy !== s.session_privacy ? { session_privacy: next.session_privacy ?? null } : { build_mode: next.build_mode })); } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
      }}>
        <SharingSection board={board} />
        {board.role !== "watcher" && <AgentInvites board={board.id} />}
        <AgentRules board={board.id} canEdit={board.role === "owner"} />
      </SettingsView>
      {error && <p className="bw-field-err">{error}</p>}
    </>
  );
}
