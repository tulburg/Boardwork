// The board (S-15, Board 5): a floating header and rows of full session cards. Rows are session
// stages and states (S-31, D-19): Needs you, Drafting, Review, Ready, Running, Queued, Done. Each row
// scrolls sideways, yours first. Brief and Settings open as modals from the board name (D-18).
import { Avatar, AvatarStack, Button, Kbd, Option, Pill, SectionTag, Segmented } from "@boardwork/ui";
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { answerQuestion, type BoardSession, type BoardSummary, type Me, type OpenQuestion, type Section } from "../api";
import { linkClick, navigate } from "../nav";
import { buildBlocker } from "./SessionDetails";
import { AgentAvatar } from "./Topbar";

export type View = "yours" | "others";

// Short ids in the order sessions were made: S-1, S-2, ...
export function shortIds(sessions: BoardSession[]): Map<string, string> {
  const byAge = [...sessions].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));
  return new Map(byAge.map((s, i) => [s.id, `S-${i + 1}`]));
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 && h < 10 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

// A blocked session needs you when its question is for you: its author, or the board's owner as
// supervisor, or a watcher.
export function needsYou(s: BoardSession, meId: string | undefined, board: BoardSummary): boolean {
  if (!meId || !(s.state === "blocked" || (s.state === "pending" && s.open_questions > 0))) return false;
  const targets = s.questions?.length ? s.questions.map((q) => q.target) : [s.question?.target ?? "author"];
  return targets.some((t) => isFor(t, s, meId, board));
}

export function isFor(t: OpenQuestion["target"], s: BoardSession, meId: string | undefined, board: BoardSummary) {
  if (!meId) return false;
  if (t === "author") return s.author_id === meId;
  if (t === "supervisor") return board.role === "owner";
  return (s.watchers ?? []).some((w) => w.id === meId);
}

const LETTERS = "ABCDEFGHIJ";
const TARGET_NAME = { author: "author", supervisor: "board's owner", watchers: "watchers" } as const;

// D-21: a question is answered on the card. One option, several options, or text, each with an
// optional note for choice questions. The board reloads when the answer lands.
export function CardQuestion({ q, forYou, canAnswer, count }: { q: OpenQuestion; forYou: boolean; canAnswer: boolean; count?: number }) {
  return (
    <div className="card-question" data-for-you={forYou} data-question={q.id}>
      <div className="qh">
        <b>{forYou ? "Question for you" : `Question for the ${TARGET_NAME[q.target]}`}</b>
        {count ? <span>{`${count} open`}</span> : q.kind === "multi" ? <span>Pick any</span> : null}
      </div>
      <p>{q.text}</p>
      <AnswerPicker q={q} canAnswer={canAnswer} />
    </div>
  );
}

// The options of a choice question, and the note or text box, wherever a question is answered.
export function AnswerPicker({ q, canAnswer }: { q: Pick<OpenQuestion, "id" | "text" | "kind" | "options" | "suggested">; canAnswer: boolean }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choice = (q.kind === "choice" || q.kind === "multi") && q.options.length > 0;
  const pick = (i: number) => setPicked((p) => q.kind === "multi" ? (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]) : [i]);
  const ready = choice ? picked.length > 0 : note.trim().length > 0;
  async function send() {
    setBusy(true); setError("");
    try { await answerQuestion(q.id, note.trim(), choice ? picked : undefined); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return (
    <>
      {choice && (
        <div className="opts" role={q.kind === "multi" ? "group" : "radiogroup"} aria-label={q.text}>
          {q.options.map((o, i) => (
            <Option key={i} letter={LETTERS[i]!} multi={q.kind === "multi"} selected={picked.includes(i)} disabled={!canAnswer || busy} aria-pressed={picked.includes(i)} onClick={() => pick(i)}>
              {o}{q.suggested === i && <span className="sugg">Suggested</span>}
            </Option>
          ))}
        </div>
      )}
      {canAnswer && (
        <form className="qa" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) send(); }}>
          {choice
            ? <input className="bw-input" value={note} maxLength={4000} placeholder="Add a note (optional)" aria-label="Note" onChange={(e) => setNote(e.target.value)} />
            : <textarea className="bw-input" value={note} maxLength={4000} rows={2} placeholder="Your answer" aria-label="Your answer" onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready && !busy) { e.preventDefault(); send(); } }} />}
          <Button size="sm" variant="primary" type="submit" disabled={!ready || busy}>{busy ? "Sending" : "Answer"}</Button>
        </form>
      )}
      {error && <span className="bw-field-err">{error}</span>}
    </>
  );
}

export type Row = { key: string; title: string; note?: string; color?: number; section?: Section; mine: BoardSession[]; others: BoardSession[] };

const ROWS: { key: string; title: string; note: string; match: (s: BoardSession) => boolean }[] = [
  { key: "drafting", title: "Drafting", note: "the agent is still writing these", match: (s) => s.state === "pending" && (s.stage ?? "drafting") === "drafting" },
  { key: "review", title: "Review", note: "waiting on questions or approval", match: (s) => s.state === "pending" && s.stage === "review" },
  { key: "ready", title: "Ready", note: "complete; agents can claim them", match: (s) => s.state === "pending" && s.stage === "ready" },
  { key: "running", title: "Running", note: "", match: (s) => s.state === "active" || s.state === "blocked" },
  { key: "queued", title: "Queued", note: "in build order", match: (s) => s.state === "queued" },
  { key: "done", title: "Done", note: "", match: (s) => s.state === "completed" },
];

// Yours are the sessions you own; unowned drafted sessions belong to everyone, so they show in both.
export const isMine = (s: BoardSession, meId?: string) => !!meId && s.owner_id === meId;
const isOthers = (s: BoardSession, meId?: string) => !!s.owner_id && s.owner_id !== meId;

// Rows by stage and state. Every session appears once; within a row, yours come first.
export function boardRows(board: BoardSummary, sessions: BoardSession[], _sections: Section[], meId?: string): Row[] {
  const split = (l: BoardSession[]) => ({ mine: l.filter((s) => !isOthers(s, meId)).sort((a, b) => Number(isMine(b, meId)) - Number(isMine(a, meId))), others: l.filter((s) => isOthers(s, meId)) });
  const you = sessions.filter((s) => needsYou(s, meId, board));
  const rest = sessions.filter((s) => !you.includes(s));
  const rows: Row[] = [];
  if (you.length) rows.push({ key: "needs", title: "Needs you", note: "questions only you can answer", mine: you, others: [] });
  for (const r of ROWS) rows.push({ key: r.key, title: r.title, note: r.note, ...split(rest.filter(r.match)) });
  return rows;
}

// Children follow their parent within a row.
function ordered(list: BoardSession[]): BoardSession[] {
  const ids = new Set(list.map((s) => s.id));
  const out: BoardSession[] = [];
  const walk = (s: BoardSession) => { out.push(s); for (const c of list.filter((x) => x.parent_id === s.id)) walk(c); };
  for (const s of list.filter((x) => !x.parent_id || !ids.has(x.parent_id))) walk(s);
  return out;
}

type CardCtx = {
  board: BoardSummary; meId?: string; ids: Map<string, string>; byId: Map<string, BoardSession>; sections: Section[]; showSection: boolean;
  onBuild?: (id: string) => void; onReactivate?: (id: string) => void; now?: number; openId?: string;
};

const STAGE_LABEL: Record<string, string> = { drafting: "Drafting", review: "In review", ready: "Ready" };

function LinkChip({ label, s, ctx, arrow }: { label: string; s: BoardSession; ctx: CardCtx; arrow: string }) {
  return (
    <a className="link-chip" href={`/session/${s.id}`} onClick={linkClick} data-link={label}>
      <span className="ar" aria-hidden="true">{arrow}</span>
      <span>{label}</span>
      <i className="st" data-state={s.state} aria-hidden="true" />
      <b>{ctx.ids.get(s.id)}</b>
      <span className="t">{s.title}</span>
    </a>
  );
}

// After Build, the session waits for its owner's agent to start it; say whether that agent can hear.
export function queuedNote(s: BoardSession, waits: string[]): string {
  if (waits.length) return `Starts after ${waits.join(", ")}`;
  const a = s.owner_agent;
  if (!a) return s.owner_id ? "Waiting for its owner to connect an agent" : "Starts when an agent is free";
  if ((s.agents ?? []).length) return `${a.name} has it and is starting`;
  return a.listening ? `Sent to ${a.name}, waiting for it to start` : `Sent to ${a.name}. It is not connected, so it starts once its listener runs`;
}

// D-24: how many acceptance checks are verified, and the screenshots of the work.
export function proofOf(s: BoardSession) {
  const checks = s.acceptance?.length ?? 0;
  const vs = (s.verifications ?? []).filter((v) => v.check < checks);
  return { checks, verified: vs.filter((v) => v.passed).length, failed: vs.filter((v) => !v.passed).length, shots: vs.filter((v) => v.screenshot).map((v) => v.screenshot!) };
}

export function ProofLine({ s }: { s: BoardSession }) {
  const p = proofOf(s);
  if (!p.checks) return null;
  const done = p.verified === p.checks && p.shots.length > 0;
  return (
    <div className="proof" data-done={done}>
      <span>{`${p.verified} of ${p.checks} checks verified`}</span>
      {p.failed > 0 && <span className="failed">{`${p.failed} failing`}</span>}
      <span>{p.shots.length === 1 ? "1 screenshot" : `${p.shots.length} screenshots`}</span>
      {p.shots.slice(0, 3).map((x) => <a key={x.id} className="shot" href={x.url} target="_blank" rel="noreferrer" title={x.name}><img src={x.url} alt={x.name} loading="lazy" /></a>)}
    </div>
  );
}

// S-15: the branch with its diff size, and the pull request, as the agent reports them.
export function WorkChips({ s }: { s: BoardSession }) {
  if (!s.branch && !s.pr_url) return null;
  return (
    <div className="work">
      {s.branch && (
        <span className="branch" title={s.branch}>
          <span className="name">{s.branch}</span>
          {s.diff_added != null && <span className="add">{`+${s.diff_added}`}</span>}
          {s.diff_removed != null && <span className="del">{`-${s.diff_removed}`}</span>}
        </span>
      )}
      {s.pr_url && <a className="pr" href={s.pr_url} target="_blank" rel="noreferrer">{s.pr_number ? `PR #${s.pr_number}` : "Pull request"}</a>}
    </div>
  );
}

export function SessionCard({ s, ctx }: { s: BoardSession; ctx: CardCtx }) {
  const { board, meId, ids, byId } = ctx;
  const now = ctx.now ?? Date.now();
  const edit = board.role !== "watcher";
  const all = [...byId.values()];
  const parent = s.parent_id ? byId.get(s.parent_id) : undefined;
  const children = all.filter((x) => x.parent_id === s.id);
  const waitsOn = (s.depends_on ?? []).map((d) => byId.get(d)).filter((x): x is BoardSession => !!x);
  const unblocks = all.filter((x) => (x.depends_on ?? []).includes(s.id));
  const secIndex = ctx.sections.findIndex((x) => x.id === s.section_id);
  const steps = s.steps ?? [];
  const doneSteps = steps.filter((x) => x.done).length;
  const current = steps.findIndex((x) => !x.done);
  const working = s.state === "active" || s.state === "blocked";
  // The last few done steps, the current one, and how many follow it.
  const from = Math.max(0, (current < 0 ? steps.length : current) - 4);
  const shown = steps.slice(from, current < 0 ? steps.length : current + 1);
  const after = current < 0 ? 0 : steps.length - current - 1;
  const time = s.state === "pending" ? `drafted ${ago(s.created_at, now)} ago` : s.state === "completed" ? `done ${ago(s.last_activity, now)} ago` : working ? ago(s.started_at, now) : s.state === "queued" ? `queued ${ago(s.approved_at ?? s.created_at, now)} ago` : "";
  const agent = s.agents?.[0];
  const forYou = needsYou(s, meId, board);
  const pendingWaits = waitsOn.filter((w) => w.state !== "completed");
  const blocker = s.state === "pending" ? buildBlocker(s) : null;
  return (
    <article className={`bw-card board-card ${s.state}`} data-state={s.state} data-session={s.id} data-open={ctx.openId === s.id || undefined} style={{ "--agent": "var(--agent-claude)" } as CSSProperties}>
      <div className="bw-card-head">
        <span className="id">{ids.get(s.id)}</span>
        {s.state === "pending" ? <span className="stage-pill" data-stage={s.stage ?? "drafting"}>{STAGE_LABEL[s.stage ?? "drafting"]}</span> : <Pill state={s.state} />}
        {ctx.showSection && secIndex >= 0 && <SectionTag name={ctx.sections[secIndex]!.title} color={secIndex + 1} />}
        {s.kind === "design" && <Pill state="design" />}
        {time && <span className="when">{time}</span>}
        <span className="sp" />
        {(s.watchers?.length ?? 0) > 0 && <AvatarStack people={s.watchers!.map((w) => ({ id: w.id, name: w.name ?? w.login, src: w.avatar_url }))} max={3} size={20} />}
      </div>
      <h3 className="bw-card-title"><a href={`/session/${s.id}`} onClick={linkClick}>{s.title}</a></h3>
      {s.description && <p className="bw-card-body desc">{s.description}</p>}
      <div className="who">
        {s.owner_id ? <span className="author"><Avatar name={s.owner_name ?? s.owner ?? "?"} src={s.owner_avatar} size={20} />{s.owner_name ?? `@${s.owner}`}</span> : <span className="author unowned">Unowned</span>}
        {(s.agents ?? []).map((a) => (
          <span key={a.id} className="agent-chip" data-online={a.online}><i aria-hidden="true" />{a.name}{a.model && <span className="model">{a.model}</span>}<span className="where">{a.online ? "online" : "offline"}</span></span>
        ))}
      </div>
      <WorkChips s={s} />
      {s.state !== "pending" && <ProofLine s={s} />}
      {working && steps.length > 0 && (
        <div className="steps">
          <div className="steps-head"><span>Steps</span><span className="n">{`${doneSteps} of ${steps.length}`}</span><span className="sp" /><span>{`${s.state === "blocked" ? "Worked" : "Working"} for ${ago(s.started_at, now)}`}</span></div>
          <ol>
            {shown.map((x, i) => (
              <li key={from + i} data-done={x.done} data-current={from + i === current || undefined}>
                <i aria-hidden="true" />
                <span>{x.text}</span>
                {from + i === current && s.state === "blocked" && <span className="r">waiting</span>}
              </li>
            ))}
          </ol>
          {after > 0 && <p className="more">{`${after} more after this`}</p>}
        </div>
      )}
      {s.state === "pending" && (
        <div className="completeness">
          <span data-ok={(s.acceptance?.length ?? 0) > 0}>{`${s.acceptance?.length ?? 0} acceptance ${s.acceptance?.length === 1 ? "check" : "checks"}`}</span>
          <span data-ok={steps.length > 0}>{`${steps.length} ${steps.length === 1 ? "step" : "steps"}`}</span>
          {(s.requirements ?? []).map((r) => <span key={`${r.kind}:${r.name}`} className="req" data-ok={r.available} title={r.note}>{`${r.name}${r.available ? "" : ", not available"}`}</span>)}
        </div>
      )}
      {(parent || children.length > 0 || waitsOn.length > 0 || unblocks.length > 0) && (
        <div className="links">
          {parent && <LinkChip label="Sub-session of" arrow="↳" s={parent} ctx={ctx} />}
          {children.map((c) => <LinkChip key={c.id} label="Sub-session" arrow="↳" s={c} ctx={ctx} />)}
          {waitsOn.map((w) => <LinkChip key={w.id} label="Waits on" arrow="←" s={w} ctx={ctx} />)}
          {unblocks.map((u) => <LinkChip key={u.id} label="Unblocks" arrow="→" s={u} ctx={ctx} />)}
        </div>
      )}
      {(s.state === "blocked" || s.state === "pending") && (s.questions ?? []).map((q) => (
        <CardQuestion key={q.id} q={q} forYou={isFor(q.target, s, meId, board)} canAnswer={!!meId && (edit || !q.decision)} />
      ))}
      <div className="bw-card-foot">
        {s.state === "pending" && (
          <>
            <span>{blocker ? `Not ready to build: ${blocker}` : "Ready to build"}</span>
            <span className="sp" />
            <a className="bw-btn sm" href={`/session/${s.id}`} onClick={linkClick}>{edit ? "Edit" : "Open"}</a>
            {edit && ctx.onBuild && <Button size="sm" variant="primary" disabled={!!blocker} onClick={() => ctx.onBuild!(s.id)}>Build</Button>}
          </>
        )}
        {s.state === "queued" && (
          <>
            <span className="handoff" data-listening={s.owner_agent?.listening}>{queuedNote(s, pendingWaits.map((w) => ids.get(w.id)!))}</span>
            <span className="sp" />
            <a className="bw-btn sm" href={`/session/${s.id}`} onClick={linkClick}>Open session</a>
          </>
        )}
        {s.state === "active" && (
          <>
            <span className="now"><i aria-hidden="true" />{`Now${agent ? `, ${agent.name}` : ""}`}</span>
            {s.last_activity && <span>{`last update ${ago(s.last_activity, now)} ago`}</span>}
            <span className="sp" />
            <a className="bw-btn sm" href={`/session/${s.id}`} onClick={linkClick}>Open session</a>
          </>
        )}
        {s.state === "blocked" && (
          <>
            <span>{s.open_questions === 1 ? "Blocked on 1 question" : `Blocked on ${s.open_questions} questions`}</span>
            <span className="sp" />
            <a className="bw-btn sm" href={`/session/${s.id}`} onClick={linkClick}>Open session</a>
          </>
        )}
        {s.state === "completed" && (
          <>
            <span>Completed</span>
            <span className="sp" />
            {edit && ctx.onReactivate && <Button size="sm" onClick={() => ctx.onReactivate!(s.id)}>Reactivate</Button>}
          </>
        )}
      </div>
    </article>
  );
}

function BoardRow({ row, view, ctx, onRename, collapsed, onToggle }: { row: Row; view: View; ctx: CardCtx; onRename?: (id: string, t: string) => void; collapsed: boolean; onToggle: () => void }) {
  const list = ordered(view === "yours" ? row.mine : row.others);
  const hidden = view === "yours" ? row.others.length : row.mine.length;
  const total = row.mine.length + row.others.length;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(row.title);
  const note = [
    row.note,
    hidden ? `${hidden} ${view === "yours" ? "more by others" : "more by you"}` : "",
  ].filter(Boolean).join(", ");
  return (
    <section className="board-row" data-row={row.key} data-section={row.section?.id}>
      <header>
        <button type="button" className="tw" aria-expanded={!collapsed} aria-label={collapsed ? `Show ${row.title}` : `Hide ${row.title}`} onClick={onToggle}>{collapsed ? "▸" : "▾"}</button>
        {row.color && <i className="sec" style={{ "--sec": `var(--sec-${((row.color - 1) % 6) + 1})` } as CSSProperties} aria-hidden="true" />}
        {editing && onRename && row.section ? (
          <form onSubmit={(e) => { e.preventDefault(); if (value.trim().length >= 2) onRename(row.section!.id, value.trim()); setEditing(false); }}>
            <input className="bw-input sm" aria-label="Section title" value={value} onChange={(e) => setValue(e.target.value)} autoFocus onBlur={() => setEditing(false)} />
          </form>
        ) : <h2>{row.title}</h2>}
        <span className="count">{total}</span>
        {note && <span className="note">{note}</span>}
        {onRename && row.section && !editing && <button type="button" className="rename" onClick={() => (setValue(row.title), setEditing(true))}>Rename</button>}
      </header>
      {!collapsed && (list.length ? (
        <>
          <div className="cards">{list.map((s) => <SessionCard key={s.id} s={s} ctx={ctx} />)}</div>
        </>
      ) : (
        <p className="empty-row">{total ? (view === "yours" ? "None of yours here. Switch to Others to see them." : "Only yours here.") : row.section ? "No sessions in this section yet." : "None right now."}</p>
      ))}
    </section>
  );
}

// The board's rows, for the view the header picked.
export function BoardCanvas({ board, sessions, sections, meId, view, onBuild, onReactivate, onRename, now, openId }: {
  board: BoardSummary; sessions: BoardSession[]; sections: Section[]; meId?: string; view: View;
  onBuild?: (id: string) => void; onReactivate?: (id: string) => void; onRename?: (id: string, t: string) => void; now?: number; openId?: string;
}) {
  const ids = useMemo(() => shortIds(sessions), [sessions]);
  const byId = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const rows = boardRows(board, sessions, sections, meId);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const ctx: CardCtx = { board, meId, ids, byId, sections, showSection: true, onBuild, onReactivate, now, openId };
  return (
    <div className="board-rows" data-mode={board.mode} data-view={view}>
      {rows.map((r) => (
        <BoardRow key={r.key} row={r} view={r.key === "needs" ? "yours" : view} ctx={ctx} onRename={onRename} collapsed={closed.has(r.key)}
          onToggle={() => setClosed((c) => { const n = new Set(c); n.has(r.key) ? n.delete(r.key) : n.add(r.key); return n; })} />
      ))}
    </div>
  );
}

// A dialog over a scrim. Escape and the scrim close it.
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><span className="sp" /><button type="button" className="bw-icon-btn" aria-label="Close" onClick={onClose}>×</button></header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("mousedown", f);
    addEventListener("keydown", k);
    return () => (removeEventListener("mousedown", f), removeEventListener("keydown", k));
  }, [open, close]);
  return ref;
}

export type MenuAction = "brief" | "settings" | "new-session" | "sections" | "desktop";

// The board name opens the board's menu, as in Spill (D-18).
export function BoardMenu({ board, open, onOpen, onPick, desktop }: { board: BoardSummary; open: boolean; onOpen: (o: boolean) => void; onPick: (a: MenuAction) => void; desktop?: boolean }) {
  const ref = useOutside(open, () => onOpen(false));
  const edit = board.role !== "watcher";
  const item = (a: MenuAction, label: string, hint?: string) => (
    <button type="button" role="menuitem" className="bw-menu-item" onClick={() => (onOpen(false), onPick(a))}>{label}<span className="sp" />{hint && <span className="r">{hint}</span>}</button>
  );
  return (
    <div className="board-name" ref={ref}>
      <a className="logo" href="/" onClick={linkClick} aria-label="All boards"><img src="/favicon.png" alt="" width={22} height={22} /></a>
      <button type="button" className="name" aria-haspopup="menu" aria-expanded={open} onClick={() => onOpen(!open)}>
        <span className="crumb">Boards</span>
        <span className="t">{board.title}<span className="caret" aria-hidden="true">▾</span></span>
      </button>
      {open && (
        <div className="bw-menu board-menu" role="menu">
          {item("brief", "Brief", "B")}
          {item("settings", "Settings", ",")}
          <div className="bw-menu-sep" role="separator" />
          {edit && item("new-session", "New session")}
          {item("sections", "Sections")}
          {desktop && <div className="bw-menu-sep" role="separator" />}
          {desktop && item("desktop", "Open in the desktop app")}
        </div>
      )}
    </div>
  );
}

// Counts by stage and state (D-19): the board itself has no mode.
function StageCounts({ sessions }: { sessions: BoardSession[] }) {
  const n = (f: (s: BoardSession) => boolean) => sessions.filter(f).length;
  const items: [string, string, number][] = [
    ["drafting", "Drafting", n((s) => s.state === "pending" && (s.stage ?? "drafting") === "drafting")],
    ["review", "Review", n((s) => s.state === "pending" && s.stage === "review")],
    ["ready", "Ready", n((s) => s.state === "pending" && s.stage === "ready")],
    ["active", "Running", n((s) => s.state === "active" || s.state === "blocked")],
    ["completed", "Done", n((s) => s.state === "completed")],
  ];
  return (
    <span className="stage-counts" aria-label="Sessions by stage">
      {items.map(([k, label, c]) => <span key={k} data-state={k} title={label}>{`${label} ${c}`}</span>)}
    </span>
  );
}

// Search across the board, grouped by section; Enter opens the first match.
function BoardSearch({ sessions, sections, ids }: { sessions: BoardSession[]; sections: Section[]; ids: Map<string, string> }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); setOpen(true); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  const t = q.trim().toLowerCase();
  const hits = t ? sessions.filter((s) => s.title.toLowerCase().includes(t) || (ids.get(s.id) ?? "").toLowerCase() === t || (s.description ?? "").toLowerCase().includes(t)) : [];
  const groups = [...sections.map((sec, i) => ({ key: sec.id, name: sec.title, color: i + 1, list: hits.filter((h) => h.section_id === sec.id) })),
    { key: "loose", name: "Not in a section", color: 0, list: hits.filter((h) => !h.section_id || !sections.some((x) => x.id === h.section_id)) }].filter((g) => g.list.length);
  return (
    <div className="board-search" ref={ref}>
      <label>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" strokeLinecap="round" /></svg>
        <input ref={input} type="search" placeholder="Search sessions" aria-label="Search sessions" value={q} onFocus={() => setOpen(true)} onChange={(e) => (setQ(e.target.value), setOpen(true))}
          onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) navigate(`/session/${hits[0].id}`); }} />
        <Kbd>⌘K</Kbd>
      </label>
      {open && t && (
        <div className="search-pop">
          <div className="sh"><span className="sp" />{`${hits.length} ${hits.length === 1 ? "result" : "results"}`}</div>
          {groups.map((g) => (
            <div key={g.key}>
              <div className="bw-search-group" style={g.color ? ({ "--sec": `var(--sec-${((g.color - 1) % 6) + 1})` } as CSSProperties) : undefined}><i />{g.name}</div>
              {g.list.map((s) => (
                <a key={s.id} className="bw-search-row" href={`/session/${s.id}`} onClick={linkClick}>
                  <i className="st" data-state={s.state} aria-hidden="true" /><span className="id">{ids.get(s.id)}</span><span className="t">{s.title}</span><Pill state={s.state} />
                </a>
              ))}
            </div>
          ))}
          {!hits.length && <p className="none">No sessions match.</p>}
          <div className="sf"><span>Enter to open</span><span>Esc to close</span></div>
        </div>
      )}
    </div>
  );
}

export function BoardHeader({ board, me, sessions, sections, view, onView, onPick, desktop }: {
  board: BoardSummary; me?: Me | null; sessions: BoardSession[]; sections: Section[]; view: View; onView: (v: View) => void;
  onPick: (a: MenuAction) => void; desktop?: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const ids = useMemo(() => shortIds(sessions), [sessions]);
  const mine = sessions.filter((s) => isMine(s, me?.id)).length;
  const others = sessions.filter((s) => isOthers(s, me?.id)).length;
  const working = new Map<string, string>();
  for (const s of sessions) for (const a of s.agents ?? []) working.set(a.id, a.name);
  const agents = working.size + (me?.agent ? 1 : 0);
  return (
    <>
      <div className="board-float left">
        <BoardMenu board={board} open={menu} onOpen={setMenu} onPick={onPick} desktop={desktop} />
        <Segmented<View> options={[{ id: "yours", label: `Yours ${mine}` }, { id: "others", label: `Others ${others}` }]} value={view} onChange={onView} />
        <StageCounts sessions={sessions} />
        <BoardSearch sessions={sessions} sections={sections} ids={ids} />
      </div>
      <div className="board-float right">
        <AvatarStack people={board.members.map((m) => ({ id: m.id, name: m.name ?? m.login, src: m.avatar_url }))} max={5} size={24} />
        {me?.agent && <a href="/connect-agent" onClick={linkClick} aria-label={`Your agent, ${me.agent.name}`}><AgentAvatar agent={me.agent} size={24} /></a>}
        <span className="agents-n">{agents === 1 ? "1 agent" : `${agents} agents`}</span>
        {board.role !== "watcher" && <Button size="sm" variant="primary" onClick={() => onPick("settings")}>Invite</Button>}
      </div>
    </>
  );
}
