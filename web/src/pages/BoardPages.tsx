// A board's pages (S-8, S-15): the board itself, with its brief and settings in modals opened from
// the board name (D-18). /board/:id/brief and /board/:id/settings open the board with that modal up.
import { Attachments, Button, Composer, Empty, Input, Markdown, Pill, Segmented, Spinner } from "@boardwork/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type BoardSession, type BoardSummary, type Brief, type BriefVersion, type Me, type PersonalAgent, type Settings, fromBriefAttachments, addSection, buildSession, createBoardSession, getBoard, getBoardOutline, getSession, issueDraftingToken, moveSession, renameSection, type Section, getBrief, getSettings, saveBrief, saveSettings, toBriefAttachments, unfurlLink } from "../api";
import { appLink, inDesktop } from "../desktop";
import { navigate } from "../nav";
import { realtime } from "../realtime";
import { BoardCanvas, BoardHeader, type MenuAction, Modal, shortIds, type View } from "./Board";
import { SessionSheet, type SessionTab } from "./Session";
import { BUILD_MODES, BuildModeChoice } from "./BuildMode";
import { SharingSection } from "./Sharing";
import { AgentInvites, AgentRules } from "./AgentInvites";
import { AgentAvatar, Topbar } from "./Topbar";

export type BoardTab = "board" | "brief" | "settings";

// Loads the board and keeps its members live.
function useBoard(id: string) {
  const [board, setBoard] = useState<BoardSummary | null>(null);
  const [error, setError] = useState("");
  useEffect(() => void getBoard(id).then(setBoard, (e) => setError(e.message)), [id]);
  useEffect(() => {
    const rt = realtime((e) => {
      if (e.type === "board.members" || e.type === "board.settings") void getBoard(id).then(setBoard, () => {});
    });
    rt.join(`board:${id}`);
    return () => rt.close();
  }, [id]);
  return { board, error };
}

// D-21: which board each session is on, so /session/<id> opens over its board without a round trip.
export const sessionBoards = new Map<string, string>();
export type OpenSheet = { id: string; tab: SessionTab };

export function BoardPage({ me, id, tab, sheet }: { me?: Me | null; id: string; tab: BoardTab; sheet?: OpenSheet }) {
  const { board, error } = useBoard(id);
  if (error) return <div className="app"><Topbar me={me} /><main className="board-body"><Empty title="This board is not available">{error}</Empty></main></div>;
  if (!board) return <div className="board-screen loading"><Spinner /></div>;
  return <BoardScreen me={me} board={board} tab={tab} sheet={sheet} />;
}

// /session/<id> from a link: find the session's board, then show the board with the sheet open.
export function SessionRoute({ me, id, tab }: { me?: Me | null; id: string; tab: SessionTab }) {
  const [boardId, setBoardId] = useState(sessionBoards.get(id));
  const [error, setError] = useState("");
  useEffect(() => {
    if (boardId) return;
    getSession(id).then((s) => (sessionBoards.set(id, s.board_id), setBoardId(s.board_id)), (e) => setError(e.message));
  }, [id]);
  if (error) return <div className="app"><Topbar me={me} /><main className="board-body"><Empty title="This session is not available">{error}</Empty></main></div>;
  if (!boardId) return <div className="board-screen loading"><Spinner /></div>;
  return <BoardPage me={me} id={boardId} tab="board" sheet={{ id, tab }} />;
}

function BoardScreen({ me, board, tab, sheet }: { me?: Me | null; board: BoardSummary; tab: BoardTab; sheet?: OpenSheet }) {
  const [sessions, setSessions] = useState<BoardSession[] | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [view, setView] = useState<View>("yours");
  const [local, setLocal] = useState<"new-session" | "sections" | null>(null);
  const [error, setError] = useState("");
  const edit = board.role !== "watcher";
  const agent = board.role === "owner" ? me?.agent ?? null : null;
  const [draftState, setDraftState] = useState(board.draft_state);
  const load = useCallback(() => getBoardOutline(board.id).then((d) => {
    for (const x of d.sessions) sessionBoards.set(x.id, board.id);
    setSessions(d.sessions); setSections(d.sections);
  }, () => setSessions((s) => s ?? [])), [board.id]);
  useEffect(() => {
    void load();
    const rt = realtime((e) => {
      if (e.type === "session.state" || e.type === "session.updated" || e.type === "board.sections" || e.type === "session.watchers") void load();
      const st = (e.data as { draft_state?: string } | null)?.draft_state;
      if (e.type === "board.brief" && st) setDraftState(st);
    });
    rt.join(`board:${board.id}`);
    return () => rt.close();
  }, [board.id, load]);
  const close = () => navigate(`/board/${board.id}`);
  const pick = (a: MenuAction) => {
    if (a === "brief" || a === "settings") navigate(`/board/${board.id}/${a}`);
    else if (a === "desktop") location.href = appLink("board", board.id);
    else setLocal(a);
  };
  const act = (p: Promise<unknown>) => p.then(() => load(), (e) => setError((e as Error).message));
  const list = sessions ?? [];
  const ids = useMemo(() => shortIds(list), [sessions]);
  const closeSheet = useCallback(() => navigate(`/board/${board.id}`), [board.id]);
  // Up and down step through the cards in the order the board shows them.
  const step = useCallback((dir: 1 | -1) => {
    const cards = [...document.querySelectorAll<HTMLElement>(".board-card[data-session]")].map((el) => el.dataset.session!);
    const at = cards.indexOf(sheet?.id ?? "");
    const next = cards[at < 0 ? 0 : (at + dir + cards.length) % cards.length];
    if (next && next !== sheet?.id) {
      navigate(sheet?.tab && sheet.tab !== "overview" ? `/session/${next}/${sheet.tab}` : `/session/${next}`);
      document.querySelector(`.board-card[data-session="${next}"]`)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [sheet?.id, sheet?.tab]);
  return (
    <div className="board-screen" data-route={`board/${board.id}`} data-sheet={sheet ? "open" : undefined}>
      <BoardHeader board={board} me={me} sessions={list} sections={sections} view={view} onView={setView} onPick={pick} desktop={!inDesktop()} />
      <main className="board-canvas">
        {edit && draftState !== "none" && draftState !== "drafted" && <div className="board-banner"><DraftingAgent boardId={board.id} state={draftState} agent={agent} /></div>}
        {error && <p className="bw-field-err board-error">{error}</p>}
        {!sessions ? <Spinner /> : sessions.length || sections.length ? (
          <BoardCanvas board={board} sessions={sessions} sections={sections} meId={me?.id} view={view}
            onBuild={edit ? (sid) => act(buildSession(sid)) : undefined}
            onReactivate={edit ? (sid) => act(moveSession(sid, "queued")) : undefined}
            openId={sheet?.id}
            />
        ) : (
          <Empty title={agent && (draftState === "waiting" || draftState === "drafting") ? `Sessions appear here as ${agent.name} drafts them` : draftState === "waiting" ? "Waiting for an agent to draft this board's sessions" : "No sessions yet"}>The brief and settings are in the menu under the board's name.</Empty>
        )}
      </main>
      {sheet && <SessionSheet key={sheet.id} me={me} id={sheet.id} tab={sheet.tab} label={ids.get(sheet.id)} card={list.find((x) => x.id === sheet.id)} board={board} onClose={closeSheet} onStep={step} />}
      {tab === "brief" && <Modal title="Brief" wide onClose={close}><BriefPage board={board} /></Modal>}
      {tab === "settings" && <Modal title="Settings" onClose={close}><SettingsPage board={board} /></Modal>}
      {local === "new-session" && (
        <Modal title="New session" onClose={() => setLocal(null)}>
          <NewSession open onCancel={() => setLocal(null)} onCreate={async (f) => { const s = await createBoardSession(board.id, f); sessionBoards.set(s.id, board.id); setLocal(null); navigate(`/session/${s.id}/details`); }} />
        </Modal>
      )}
      {local === "sections" && (
        <Modal title="Sections" onClose={() => setLocal(null)}>
          <SectionsPanel sections={sections} counts={new Map(sections.map((x) => [x.id, list.filter((s) => s.section_id === x.id).length]))}
            onRename={edit ? (sid, t) => renameSection(sid, t).then(setSections, (e) => setError(e.message)) : undefined}
            onAdd={edit ? async (t) => setSections(await addSection(board.id, t)) : undefined} />
        </Modal>
      )}
    </div>
  );
}

// The board's sections (S-22, D-3): the agent makes them; people rename and add them. Cards carry
// their section tag.
export function SectionsPanel({ sections, counts, onRename, onAdd }: { sections: Section[]; counts?: Map<string, number>; onRename?: (id: string, title: string) => void; onAdd?: (title: string) => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="sections-panel">
      {sections.length ? (
        <ul>
          {sections.map((x) => (
            <li key={x.id} data-section={x.id}>
              {onRename ? <Input aria-label={`Rename ${x.title}`} defaultValue={x.title} onBlur={(e) => { const t = e.target.value.trim(); if (t.length >= 2 && t !== x.title) onRename(x.id, t); }} /> : <span>{x.title}</span>}
              <span className="count">{`${counts?.get(x.id) ?? 0} sessions`}</span>
            </li>
          ))}
        </ul>
      ) : <p className="note">No sections yet. The drafting agent makes them from the brief.</p>}
      {onAdd && (
        <form className="new-section" onSubmit={(e) => { e.preventDefault(); setError(""); onAdd(title.trim()).then(() => setTitle(""), (x) => setError((x as Error).message)); }}>
          <Input aria-label="New section" placeholder="New section" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Button type="submit" size="sm" disabled={title.trim().length < 2}>Add section</Button>
          {error && <span className="bw-field-err">{error}</span>}
        </form>
      )}
    </div>
  );
}

// S-30: what the board owner's agent is doing with the brief, in one line.
export function agentStatus(agent: PersonalAgent, state: string): string {
  if (state === "drafting") return `${agent.name} is drafting this board's sessions`;
  return agent.listening ? `${agent.name} has the brief and is starting` : `The brief is waiting for ${agent.name}. It is not connected right now; Boardwork answers it only once its listener is running.`;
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
export function NewSession({ onCreate, open: always, onCancel }: { onCreate: (f: { title: string; description: string }) => Promise<void>; open?: boolean; onCancel?: () => void }) {
  const [opened, setOpen] = useState(false);
  const open = always || opened;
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
        <Button size="sm" variant="ghost" onClick={() => (setOpen(false), onCancel?.())}>Cancel</Button>
        {error && <span className="bw-field-err">{error}</span>}
      </div>
    </form>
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
        <h2>Agent limit</h2>
        <p className="current" data-agent-limit={settings.agent_limit ?? 2}>{`On an auto board, each agent holds at most ${settings.agent_limit ?? 2} queued, running or blocked sessions here.`}</p>
        {canChange && (
          <Segmented<string> options={[1, 2, 3, 5, 8].map((n) => ({ id: String(n), label: String(n) }))} value={String(settings.agent_limit ?? 2)} onChange={(v) => onChange?.({ ...settings, agent_limit: Number(v) })} />
        )}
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
        try { setS(await saveSettings(board.id, next.session_privacy !== s.session_privacy ? { session_privacy: next.session_privacy ?? null } : next.agent_limit !== s.agent_limit ? { agent_limit: next.agent_limit } : { build_mode: next.build_mode })); } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
      }}>
        <SharingSection board={board} />
        {board.role !== "watcher" && <AgentInvites board={board.id} />}
        <AgentRules board={board.id} canEdit={board.role === "owner"} />
      </SettingsView>
      {error && <p className="bw-field-err">{error}</p>}
    </>
  );
}
