// The design canvas (S-26): every variant and page of a session's design on one surface, with the
// open review's pinned notes, the agent's replies, and the design's versions to approve and compare.
import { Button, Empty, Spinner } from "@boardwork/ui";
import { useEffect, useRef, useState } from "react";
import { type Design, type DesignFrame, type DesignNote, type FrameChange, type SessionSummary, approveDesignVersion, compareDesignVersions, getDesign, pinNote, replyToNote, snapshotDesign } from "../api";
import { realtime } from "../realtime";

// Rows leave room for their label and the frame names above them, which keep their screen size.
const GAP = 80, ROW_GAP = 400;

// Variants share the first row, pages the second, each left to right.
export function layout(frames: DesignFrame[]) {
  const rows: { kind: DesignFrame["kind"]; label: string; y: number; frames: (DesignFrame & { x: number; y: number })[] }[] = [];
  let y = 0;
  for (const [kind, label] of [["variant", "Variants"], ["page", "Pages"]] as const) {
    const list = frames.filter((f) => f.kind === kind);
    if (!list.length) continue;
    let x = 0;
    const placed = list.map((f) => { const p = { ...f, x, y }; x += f.width + GAP; return p; });
    rows.push({ kind, label, y, frames: placed });
    y += Math.max(...list.map((f) => f.height)) + ROW_GAP;
  }
  const width = Math.max(0, ...rows.flatMap((r) => r.frames.map((f) => f.x + f.width)));
  return { rows, width, height: Math.max(0, y - ROW_GAP) };
}

// A frame's HTML runs sandboxed: scripts, but no access to Boardwork's origin.
export const Frame = ({ f, title }: { f: Pick<DesignFrame, "html" | "width" | "height" | "name">; title?: string }) => (
  <iframe className="dz-frame" title={title ?? f.name} srcDoc={f.html} sandbox="allow-scripts" style={{ width: f.width, height: f.height }} />
);

export function Canvas({ frames, notes = [], pinning, onPin }: { frames: DesignFrame[]; notes?: DesignNote[]; pinning?: boolean; onPin?: (frame: string, x: number, y: number) => void }) {
  const { rows, width, height } = layout(frames);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 40, y: 40, z: 0.25 });
  const fit = () => {
    const el = box.current;
    if (!el || !width) return;
    const z = Math.min(1, (el.clientWidth - 80) / width, (el.clientHeight - 120) / (height + 60));
    setView({ x: 40, y: 72, z: Math.max(0.05, z) });
  };
  useEffect(fit, [width, height]);
  const zoom = (f: number) => setView((v) => ({ ...v, z: Math.min(2, Math.max(0.05, v.z * f)) }));
  const numbered = notes.map((n, i) => ({ ...n, n: i + 1 }));
  return (
    <div className={pinning ? "dz-canvas pinning" : "dz-canvas"} ref={box} data-frames={frames.length}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) { const f = Math.exp(-e.deltaY * 0.01); setView((v) => ({ ...v, z: Math.min(2, Math.max(0.05, v.z * f)) })); }
        else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }}>
      <div className="dz-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
        {rows.map((r) => (
          <div key={r.kind} className="dz-row" data-row={r.kind}>
            <span className="dz-row-label" style={{ left: 0, top: r.y - 48 / view.z, fontSize: 13 / view.z }}>{r.label}</span>
            {r.frames.map((f) => (
              <div key={f.id} className="dz-slot" data-frame={f.id} style={{ left: f.x, top: f.y, width: f.width, height: f.height }}>
                <span className="dz-name" style={{ fontSize: 12 / view.z, top: -22 / view.z }}>{f.name}</span>
                <Frame f={f} />
                {pinning && onPin && (
                  <div className="dz-pin-layer" onClick={(e) => {
                    const r2 = e.currentTarget.getBoundingClientRect();
                    onPin(f.id, (e.clientX - r2.left) / r2.width, (e.clientY - r2.top) / r2.height);
                  }} />
                )}
                {numbered.filter((n) => n.frame_id === f.id && n.x != null && n.y != null).map((n) => (
                  <span key={n.id} className="dz-pin" style={{ left: `${n.x! * 100}%`, top: `${n.y! * 100}%`, transform: `translate(-50%, -100%) scale(${1 / view.z})` }} title={n.body}>{n.n}</span>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="dz-tools">
        <Button size="sm" variant="ghost" onClick={() => zoom(1 / 1.25)} aria-label="Zoom out">-</Button>
        <span className="bw-mono">{`${Math.round(view.z * 100)}%`}</span>
        <Button size="sm" variant="ghost" onClick={() => zoom(1.25)} aria-label="Zoom in">+</Button>
        <Button size="sm" variant="ghost" onClick={fit}>Fit</Button>
      </div>
    </div>
  );
}

function NoteItem({ n, i, onReply }: { n: DesignNote; i?: number; onReply?: (id: string, body: string) => void }) {
  const [text, setText] = useState("");
  return (
    <li className="dz-note" data-note={n.id}>
      <div className="head">{i != null && <span className="num">{i}</span>}<span className="who">{n.by_agent ? `@${n.login}'s agent` : `@${n.login}`}</span></div>
      <p>{n.body}</p>
      {n.replies.length > 0 && <ul className="replies">{n.replies.map((r) => <NoteItem key={r.id} n={r} />)}</ul>}
      {onReply && (
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onReply(n.id, text.trim()); setText(""); } }}>
          <input className="bw-input" aria-label="Reply" placeholder="Reply" value={text} onChange={(e) => setText(e.target.value)} />
        </form>
      )}
    </li>
  );
}

export function ReviewPanel({ design, canTalk, pinning, onPinning, onNote, onReply, draft, onDraft }: {
  design: Design; canTalk: boolean; pinning: boolean; onPinning: (on: boolean) => void;
  onNote: (body: string) => void; onReply: (id: string, body: string) => void;
  draft?: { frame: string; x: number; y: number } | null; onDraft?: (d: null) => void;
}) {
  const [text, setText] = useState("");
  const r = design.review;
  return (
    <section className="dz-review">
      <div className="dz-panel-head">
        <h2>{r ? `Review ${r.number}` : "Review"}</h2>
        {canTalk && <Button size="sm" variant={pinning ? "primary" : undefined} aria-pressed={pinning} onClick={() => onPinning(!pinning)}>{pinning ? "Click a frame to pin" : "Pin a note"}</Button>}
      </div>
      {draft && canTalk ? (
        <form className="dz-draft" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onNote(text.trim()); setText(""); } }}>
          <textarea className="bw-input" rows={3} aria-label="Note" placeholder="What should change here?" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <div className="row"><Button type="submit" size="sm" variant="primary" disabled={!text.trim()}>Pin note</Button><Button size="sm" variant="ghost" onClick={() => onDraft?.(null)}>Cancel</Button></div>
        </form>
      ) : null}
      {r?.notes.length ? <ol className="dz-notes">{r.notes.map((n, i) => <NoteItem key={n.id} n={n} i={i + 1} onReply={canTalk ? onReply : undefined} />)}</ol>
        : <p className="note">{canTalk ? "No open review. Pin a note on a frame to start one; the agent replies and makes the changes." : "No open review."}</p>}
      {design.reviews.length > 0 && (
        <div className="dz-done">
          <h3>Done</h3>
          <ul>{design.reviews.map((d) => <li key={d.number}>{`Review ${d.number}: ${d.notes_count} ${d.notes_count === 1 ? "note" : "notes"} addressed`}{d.summary && <span className="s">{d.summary}</span>}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

export function VersionsPanel({ design, canTalk, canWrite, onApprove, onSnapshot, onCompare }: {
  design: Design; canTalk: boolean; canWrite: boolean; onApprove: (id: string) => void; onSnapshot: () => void; onCompare: (a: string, b: string) => void;
}) {
  const [pick, setPick] = useState<string[]>([]);
  const toggle = (id: string) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id]));
  return (
    <section className="dz-versions">
      <div className="dz-panel-head"><h2>Versions</h2>{canWrite && design.frames.length > 0 && <Button size="sm" onClick={onSnapshot}>Save version</Button>}</div>
      {design.versions.length ? (
        <ul>
          {design.versions.map((v) => (
            <li key={v.id} data-version={v.id} data-state={v.state}>
              <label><input type="checkbox" checked={pick.includes(v.id)} onChange={() => toggle(v.id)} aria-label={`Compare version ${v.version}`} /><span className="bw-mono">{`v${v.version}`}</span></label>
              <span className="l">{v.label || `${v.frames} ${v.frames === 1 ? "frame" : "frames"}`}</span>
              <span className={`st ${v.state}`}>{v.state === "approved" ? `Approved by @${v.approved_by}` : v.state === "pending" ? "Awaiting approval" : "Draft"}</span>
              {v.state !== "approved" && canTalk && <Button size="sm" onClick={() => onApprove(v.id)}>Approve</Button>}
            </li>
          ))}
        </ul>
      ) : <p className="note">No versions yet. Approved versions are kept here to compare.</p>}
      {pick.length === 2 && <Button size="sm" onClick={() => onCompare(pick[0]!, pick[1]!)}>Compare</Button>}
    </section>
  );
}

export function CompareView({ from, to, frames, onClose }: { from: number; to: number; frames: FrameChange[]; onClose: () => void }) {
  const side = (html: string | null, name: string) => (html == null ? <div className="dz-missing">Not in this version</div> : <div className="dz-thumb"><Frame f={{ html, width: 1280, height: 800, name }} /></div>);
  return (
    <div className="sheet-scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bw-sheet dz-compare" role="dialog" aria-label={`Compare v${from} and v${to}`}>
        <div className="dz-panel-head"><h2>{`v${from} and v${to}`}</h2><Button size="sm" variant="ghost" onClick={onClose}>Close</Button></div>
        {frames.map((f) => (
          <section key={f.name} data-changed={f.changed}>
            <h3>{f.name}<span className="ch">{f.changed ? "Changed" : "Same"}</span></h3>
            <div className="pair">{side(f.a, f.name)}{side(f.b, f.name)}</div>
          </section>
        ))}
      </div>
    </div>
  );
}

export function DesignTab({ session }: { session: SessionSummary }) {
  const [design, setDesign] = useState<Design | null>(null);
  const [error, setError] = useState("");
  const [pinning, setPinning] = useState(false);
  const [draft, setDraft] = useState<{ frame: string; x: number; y: number } | null>(null);
  const [side, setSide] = useState<"review" | "versions">("review");
  const [cmp, setCmp] = useState<{ from: number; to: number; frames: FrameChange[] } | null>(null);
  const id = session.id;
  useEffect(() => {
    const load = () => getDesign(id).then(setDesign, (e) => setError(e.message));
    load();
    const rt = realtime((e) => { if (e.type === "session.design") load(); });
    rt.join(`session:${id}`);
    return () => rt.close();
  }, [id]);
  const run = (p: Promise<Design>) => (setError(""), p.then(setDesign, (e) => setError(e.message)));
  if (!design) return error ? <Empty title="Could not load the design">{error}</Empty> : <Spinner />;
  if (!design.frames.length) return <Empty title="No designs yet">The session's agent puts its variants and pages here, on one canvas.</Empty>;
  // The server enforces S-18's privacy; this only hides what would be refused.
  const canTalk = session.can_message !== false;
  const pins = design.review?.notes ?? [];
  return (
    <div className="dz">
      <Canvas frames={design.frames} notes={draft ? [...pins, { id: "draft", frame_id: draft.frame, x: draft.x, y: draft.y, body: "", by_agent: false, login: "", created_at: "", replies: [] }] : pins}
        pinning={pinning} onPin={(frame, x, y) => { setDraft({ frame, x, y }); setPinning(false); setSide("review"); }} />
      <aside className="dz-side">
        <div className="bw-seg" role="radiogroup">
          {(["review", "versions"] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={side === k} className={side === k ? "on" : ""} onClick={() => setSide(k)}>{k === "review" ? "Review" : "Versions"}</button>)}
        </div>
        {side === "review" ? (
          <ReviewPanel design={design} canTalk={canTalk} pinning={pinning} onPinning={setPinning} draft={draft} onDraft={setDraft}
            onNote={(body) => run(pinNote(id, { frame: draft?.frame ?? null, x: draft?.x ?? null, y: draft?.y ?? null, body })).then(() => setDraft(null))}
            onReply={(nid, body) => run(replyToNote(nid, body))} />
        ) : (
          <VersionsPanel design={design} canTalk={canTalk} canWrite={session.access === "write"}
            onApprove={(v) => run(approveDesignVersion(v))} onSnapshot={() => run(snapshotDesign(id))}
            onCompare={(a, b) => compareDesignVersions(a, b).then((r) => setCmp({ from: r.from.version, to: r.to.version, frames: r.frames }), (e) => setError(e.message))} />
        )}
        {error && <p className="bw-field-err">{error}</p>}
      </aside>
      {cmp && <CompareView {...cmp} onClose={() => setCmp(null)} />}
    </div>
  );
}
