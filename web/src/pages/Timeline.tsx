// A session's timeline (S-16): everything that happened in it, in order. Each entry kind has its
// own treatment; a message from a person, with the agent's reply, is the one major event.
import { openViewer } from "./Artifacts";
import { Avatar, Composer, Empty, Markdown, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type TimelineEntry, answerQuestion, getTimeline, postMessage } from "../api";
import { AnswerPicker } from "./Board";
import { openArtifact } from "../desktop";
import { linkClick } from "../nav";
import { realtime } from "../realtime";

const time = (t: string) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const nameOf = (e: TimelineEntry) => (e.who.agent ? `${e.who.name ?? e.who.login}'s agent` : e.who.name ?? e.who.login);
const Who = ({ e }: { e: TimelineEntry }) => <span className={e.who.agent ? "who agent" : "who user"}>{e.who.agent ? "Agent" : `@${e.who.login}`}</span>;

function Line({ e, title }: { e: TimelineEntry; title: string }) {
  return <div className="line"><b>{title}</b><span className="tot">{time(e.created_at)}</span></div>;
}

export function MessageEvent({ e }: { e: TimelineEntry }) {
  const r = e.reply;
  return (
    <article className="bw-msg" data-kind="message" data-id={e.id}>
      <div className="from">
        <Avatar name={e.who.name ?? e.who.login} src={e.who.avatar_url} size={28} />
        <div className="col">
          <div className="meta"><b>{e.who.name ?? e.who.login}</b><span>{`@${e.who.login}`}</span><span>{time(e.created_at)}</span></div>
          <div className="text"><Markdown source={e.body} /></div>
        </div>
      </div>
      <div className={r ? "reply" : "reply waiting"}>
        <Avatar name="Agent" size={28} agent />
        <div className="col">
          <div className="meta"><b>{r ? nameOf(r) : "Agent"}</b>{r && <span>{time(r.created_at)}</span>}</div>
          <div className="text">{r ? <Markdown source={r.body} /> : "Waiting for the agent to respond."}</div>
        </div>
      </div>
    </article>
  );
}

// What the viewer may do: write access answers decisions; any signed-in viewer answers blockers.
export type Viewer = { access: "read" | "write"; talk?: boolean; session?: string };
const TARGET = { author: "the author", supervisor: "the supervisor", watchers: "the watchers" } as const;

// talk: whether the viewer may talk to the agent (S-18), which decision answers need.
export function canAnswer(e: TimelineEntry, viewer?: Viewer) {
  return !!viewer && e.data?.answer == null && !!e.data?.question_id && (!e.data?.decision || (viewer.talk ?? viewer.access === "write"));
}

// D-21: a choice question is answered by picking its options, as on the board card.
function AnswerBox({ e }: { e: TimelineEntry }) {
  if ((e.data?.kind === "choice" || e.data?.kind === "multi") && e.data?.options?.length) {
    return <div className="card-question plain"><AnswerPicker q={{ id: e.data.question_id, text: e.body ?? "", kind: e.data.kind, options: e.data.options, suggested: e.data.suggested ?? null }} canAnswer /></div>;
  }
  return <Composer surface="question" onSend={async (m) => void (await answerQuestion(e.data.question_id, m.markdown))} />;
}

export function Entry({ e, viewer }: { e: TimelineEntry; viewer?: Viewer }) {
  if (e.kind === "message") return <MessageEvent e={e} />;
  const k = e.kind;
  if (k === "step") {
    return (
      <div className="bw-ev step" data-kind="step">
        <span className={e.data?.done === false ? "tick" : "tick done"} aria-label={e.data?.done === false ? "Not done" : "Done"} />
        <div className="body"><div className="line"><span className="d">{e.body}</span><span className="tot">{time(e.created_at)}</span></div></div>
      </div>
    );
  }
  if (k === "todo") {
    const items: { text: string; done: boolean }[] = e.data?.items ?? [];
    return (
      <div className="bw-ev todo" data-kind="todo">
        <Who e={e} />
        <div className="body">
          <Line e={e} title={`Todo ${items.filter((i) => i.done).length} of ${items.length}`} />
          {e.body && <div className="d">{e.body}</div>}
          <ul>{items.map((i, n) => <li key={n} className={i.done ? "done" : ""}><span className="box" />{i.text}</li>)}</ul>
        </div>
      </div>
    );
  }
  if (k === "question") {
    const answered = e.data?.answer != null;
    return (
      <div className={answered ? "bw-ev question" : "bw-ev question open"} data-kind="question">
        <Who e={e} />
        <div className="body">
          <Line e={e} title={`${e.data?.decision ? "Decision question" : "Blocked"}${e.data?.target ? ` for ${TARGET[e.data.target as keyof typeof TARGET]}` : ""}`} />
          <div className="d"><Markdown source={e.body} /></div>
          {e.data?.design?.url && <a className="bw-btn sm design-link" href={e.data.design.url} onClick={linkClick}>View design</a>}
          {answered ? (
            <div className="answer"><Markdown source={e.data.answer} /><span className="by">{`Answered by @${e.data.answered_by}`}</span></div>
          ) : canAnswer(e, viewer) ? (
            <div className="answer"><AnswerBox e={e} /></div>
          ) : (
            <div className="answer"><span className="by">{viewer && e.data?.decision ? "Waiting for an answer. Only members with access to this session answer its decisions." : "Waiting for an answer"}</span></div>
          )}
        </div>
      </div>
    );
  }
  if (k === "design") {
    return (
      <div className="bw-ev design" data-kind="design">
        <Who e={e} />
        <div className="body">
          <span className="lbl">Design decision</span>
          <span className="d">{e.body || e.data?.title}</span>
          <a className="bw-btn sm" href={e.data?.url} target="_blank" rel="noopener noreferrer" onClick={(ev) => (ev.preventDefault(), viewer?.session ? openViewer(viewer.session, `tl_${e.id}`, e.data.title || e.body) : openArtifact(e.data.url, e.data.title || e.body))}>View design</a>
        </div>
      </div>
    );
  }
  if (k === "split") {
    const children: { id: string; title: string }[] = e.data?.children ?? [];
    return (
      <div className="bw-ev split" data-kind="split">
        <Who e={e} />
        <div className="body">
          <Line e={e} title={`Split into ${children.length} ${children.length === 1 ? "session" : "sessions"}`} />
          {e.body && <div className="d">{e.body}</div>}
          <ul className="children">{children.map((c) => <li key={c.id}><a href={`/session/${c.id}`} onClick={linkClick} data-session={c.id}>{c.title}</a></li>)}</ul>
        </div>
      </div>
    );
  }
  const title = k === "report" ? "Report" : k === "decision" ? "Decision" : k === "comment" ? nameOf(e) : "Reply";
  return (
    <div className={`bw-ev ${k}`} data-kind={k}>
      <Who e={e} />
      <div className="body">
        <Line e={e} title={title} />
        <div className="d">{k === "comment" ? e.body : <Markdown source={e.body} />}</div>
      </div>
    </div>
  );
}

export function TimelineView({ entries, viewer }: { entries: TimelineEntry[]; viewer?: Viewer }) {
  if (!entries.length) return <Empty title="Nothing has happened yet">Reports, steps, decisions and messages show here as the session works.</Empty>;
  return <div className="bw-tl">{entries.map((e) => <Entry key={e.id} e={e} viewer={viewer} />)}</div>;
}

// Live: a new entry is appended; an updated one (an answered question) replaces itself; a reply
// to a message joins that message's event.
export function merge(list: TimelineEntry[], e: TimelineEntry): TimelineEntry[] {
  const at = list.findIndex((x) => x.id === e.id);
  if (at >= 0) return JSON.stringify(list[at]) === JSON.stringify({ ...e, reply: list[at]!.reply }) ? list : list.map((x, n) => (n === at ? { ...e, reply: x.reply } : x));
  const inReply = list.findIndex((x) => x.reply?.id === e.id);
  if (inReply >= 0) return list;
  if (e.kind === "reply" && e.reply_to) {
    const i = list.findIndex((x) => x.id === e.reply_to);
    if (i >= 0 && !list[i]!.reply) return list.map((x, n) => (n === i ? { ...x, reply: e } : x));
  }
  return [...list, e];
}

// off: why the viewer cannot message the agent (S-18), shown in place of the message box.
export function TimelineTab({ id, access, off }: { id: string; access: Viewer["access"]; off?: string }) {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    getTimeline(id).then(setEntries, (e) => setError(e.message));
    const rt = realtime((ev) => { if (ev.type === "timeline.entry") setEntries((l) => (l ? merge(l, ev.data) : l)); });
    rt.join(`session:${id}`);
    return () => rt.close();
  }, [id]);
  if (error) return <Empty title="Could not load the timeline">{error}</Empty>;
  if (!entries) return <Spinner />;
  return (
    <div className="timeline-page">
      <TimelineView entries={entries} viewer={{ access, talk: !off, session: id }} />
      <Composer surface="session" disabled={off} onSend={async (m) => { const r = await postMessage(id, m.markdown); setEntries((l) => merge(l ?? [], r)); }} />
    </div>
  );
}
