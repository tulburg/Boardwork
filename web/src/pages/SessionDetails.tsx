// A session's model and lifecycle on its page (S-12): the moves its state allows, approval on
// approval-required boards, and its details: description, assignee, parent, children,
// dependencies and every state change with who made it.
import { Button, Empty, Markdown, Pill, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type BoardSession, type Me, type Member, type SessionLinkRef, type SessionSummary, type StateChange, buildSession, getBoard, getBoardOutline, getStates, type Section, moveSession, setDependency, updateSession } from "../api";
import { linkClick } from "../nav";

type St = SessionSummary["state"];
// What a move is called from each state.
export function moveLabel(from: St, to: St): string {
  if (from === "completed") return to === "active" ? "Reactivate" : "Reactivate to queue";
  if (to === "queued") return "Queue";
  if (to === "pending") return "Unqueue";
  if (to === "active") return from === "blocked" ? "Resume" : "Start";
  if (to === "blocked") return "Block";
  return "Complete";
}

// S-31: why a drafted session cannot be built yet, or null.
export function buildBlocker(s: { state: string; stage?: string; acceptance?: unknown[]; requirements?: { available: boolean; kind: string; name: string }[]; open_questions?: number; assignee_id?: string | null; owner_id?: string | null }): string | null {
  if (s.state !== "pending") return "already being built";
  if (s.assignee_id ?? s.owner_id) return "already has an owner";
  if (!s.stage || s.stage === "drafting") return "the drafting agent has not finished it";
  if (s.open_questions) return s.open_questions === 1 ? "1 open question" : `${s.open_questions} open questions`;
  const missing = (s.requirements ?? []).filter((r) => !r.available);
  if (missing.length) return `waiting on ${missing.map((r) => r.name).join(", ")}`;
  return null;
}

export function StateControls({ session, onMove, onBuild }: { session: SessionSummary; me?: Me | null; onMove: (to: St) => void; onBuild: () => void }) {
  const moves = session.moves ?? [];
  const canBuild = session.state === "pending" && session.access === "write" && !session.assignee_id;
  const blocker = canBuild ? buildBlocker(session) : null;
  return (
    <span className="state-controls">
      {canBuild && <Button size="sm" variant="primary" disabled={!!blocker} title={blocker ?? "You own it and your agent builds it"} onClick={onBuild}>{blocker ? `Build (${blocker})` : "Build"}</Button>}
      {moves.map((to) => <Button key={to} size="sm" variant={to === "completed" || to === "active" ? "primary" : undefined} data-move={to} onClick={() => onMove(to)}>{moveLabel(session.state, to)}</Button>)}
    </span>
  );
}

const Ref = ({ s }: { s: SessionLinkRef }) => (
  <a className="ref" href={`/session/${s.id}`} onClick={linkClick} data-session={s.id}><Pill state={s.state} /><span>{s.title}</span></a>
);

const who = (c: StateChange) => (c.actor.startsWith("agent:auto:") ? `@${c.login}'s agent, automatically` : c.actor.startsWith("agent:") ? `@${c.login}'s agent` : `@${c.login ?? c.actor}`);

export function DetailsView({ session, members, others, history, onAssign, onParent, onDepend, sections = [], onSection }: {
  session: SessionSummary; members: Member[]; others: BoardSession[]; history: StateChange[];
  onAssign: (id: string | null) => void; onParent: (id: string | null) => void; onDepend: (id: string, on: boolean) => void;
  sections?: Section[]; onSection?: (id: string | null) => void;
}) {
  const edit = session.access === "write";
  const candidates = others.filter((o) => o.id !== session.id);
  const deps = new Set((session.depends_on ?? []).map((d) => d.id));
  return (
    <div className="details">
      <section>
        <h2>Why it needs doing</h2>
        {session.description ? <Markdown source={session.description} /> : <p className="note">No description yet.</p>}
      </section>
      <section className="readiness" data-stage={session.stage}>
        <h2>Acceptance checks</h2>
        {session.acceptance?.length ? <ol className="acceptance">{session.acceptance.map((a, i) => <li key={i}>{a}</li>)}</ol> : <p className="note">None yet. The drafting agent adds them before the session can be built.</p>}
        <h2>What the build needs</h2>
        {session.requirements?.length ? (
          <ul className="requirements">
            {session.requirements.map((r, i) => (
              <li key={i} data-available={r.available}><span className="k">{r.kind}</span><span>{r.name}</span><span className="st">{r.available ? "available" : "not available"}</span>{r.note && <span className="note">{r.note}</span>}</li>
            ))}
          </ul>
        ) : <p className="note">No tools or permissions listed.</p>}
      </section>
      <section className="facts">
        <div><span className="k">Author</span><span>{`@${session.author}`}</span></div>
        <div>
          <span className="k">Owner</span>
          {edit ? (
            <select className="bw-input" aria-label="Assignee" value={session.assignee_id ?? ""} onChange={(e) => onAssign(e.target.value || null)}>
              <option value="">Unowned</option>
              {members.filter((m) => m.role !== "watcher").map((m) => <option key={m.id} value={m.id}>{`@${m.login}`}</option>)}
            </select>
          ) : <span>{session.assignee ? `@${session.assignee}` : "Unowned"}</span>}
        </div>
        <div>
          <span className="k">Parent</span>
          {edit ? (
            <select className="bw-input" aria-label="Parent session" value={session.parent?.id ?? ""} onChange={(e) => onParent(e.target.value || null)}>
              <option value="">None</option>
              {candidates.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
            </select>
          ) : session.parent ? <Ref s={session.parent} /> : <span>None</span>}
        </div>
        <div>
          <span className="k">Section</span>
          {edit && onSection && sections.length ? (
            <select className="bw-input" aria-label="Section" value={session.section_id ?? ""} onChange={(e) => onSection(e.target.value || null)}>
              <option value="">None</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          ) : <span>{session.section_title ?? "None"}</span>}
        </div>
      </section>
      <section>
        <h2>Children</h2>
        {session.children?.length ? <ul className="refs">{session.children.map((c) => <li key={c.id}><Ref s={c} /></li>)}</ul> : <p className="note">No child sessions.</p>}
      </section>
      <section>
        <h2>Depends on</h2>
        {session.depends_on?.length ? (
          <ul className="refs">{session.depends_on.map((d) => <li key={d.id}><Ref s={d} />{edit && <Button size="sm" variant="ghost" onClick={() => onDepend(d.id, false)}>Remove</Button>}</li>)}</ul>
        ) : <p className="note">No dependencies.</p>}
        {edit && candidates.some((o) => !deps.has(o.id)) && (
          <select className="bw-input" aria-label="Add a dependency" value="" onChange={(e) => e.target.value && onDepend(e.target.value, true)}>
            <option value="">Add a dependency</option>
            {candidates.filter((o) => !deps.has(o.id)).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
          </select>
        )}
        {session.needed_by?.length ? <p className="note">{`Needed by ${session.needed_by.map((n) => n.title).join(", ")}.`}</p> : null}
      </section>
      <section>
        <h2>State history</h2>
        {history.length ? (
          <ol className="history">
            {history.map((c, i) => (
              <li key={i}>
                <Pill state={c.from_state as St} /><span className="arr">to</span><Pill state={c.to_state as St} />
                <span className="by">{who(c)}</span>
                <span className="when">{new Date(c.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
              </li>
            ))}
          </ol>
        ) : <p className="note">No state changes yet.</p>}
      </section>
    </div>
  );
}

export function DetailsTab({ session, onChanged }: { session: SessionSummary; onChanged: () => void }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [others, setOthers] = useState<BoardSession[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [history, setHistory] = useState<StateChange[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    getBoard(session.board_id).then((b) => setMembers(b.members), () => {});
    getBoardOutline(session.board_id).then((d) => (setOthers(d.sessions), setSections(d.sections)), () => {});
  }, [session.board_id]);
  useEffect(() => void getStates(session.id).then(setHistory, (e) => setError(e.message)), [session.id, session.state]);
  const run = (f: () => Promise<unknown>) => (setError(""), f().then(onChanged, (e) => setError(e.message)));
  if (!history) return error ? <Empty title="Could not load the details">{error}</Empty> : <Spinner />;
  return (
    <>
      <DetailsView session={session} members={members} others={others} history={history}
        onAssign={(id) => run(() => updateSession(session.id, { assignee: id }))}
        onParent={(id) => run(() => updateSession(session.id, { parent: id }))}
        onDepend={(id, on) => run(() => setDependency(session.id, id, on))}
        sections={sections} onSection={(id) => run(() => updateSession(session.id, { section: id }))} />
      {error && <p className="bw-field-err">{error}</p>}
    </>
  );
}

export const doMove = (id: string, to: St) => moveSession(id, to);
export const doBuild = (id: string) => buildSession(id);
