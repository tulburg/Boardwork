// The artifacts viewer (S-25): a window of its own (a new tab on the web, a native window in the
// desktop app) that lists a session's artifacts and previews common file types. Designs open in
// the design canvas frame; files it cannot show download.
import { Empty, Markdown, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type Artifact, type SessionSummary, getArtifacts, getSession } from "../api";
import { openArtifact } from "../desktop";
import { navigate } from "../nav";
import { realtime } from "../realtime";

export const viewerPath = (sessionId: string, artifactId?: string) => `/artifacts/${sessionId}${artifactId ? `/${encodeURIComponent(artifactId)}` : ""}`;

// Opens the viewer in its own tab or window, at one artifact when given.
export const openViewer = (sessionId: string, artifactId?: string, title?: string) =>
  openArtifact(`${globalThis.location?.origin ?? ""}${viewerPath(sessionId, artifactId)}`, title ?? "Artifacts");

const LABEL: Record<Artifact["kind"], string> = { design: "Design", image: "Image", video: "Video", audio: "Audio", markdown: "Markdown", code: "Code", text: "Text", pdf: "PDF", file: "File", link: "Link" };

export function size(n: number | null) {
  if (n == null) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const local = (url: string) => url.startsWith("/api/");

// Text, code and markdown from the session's own files are fetched and shown.
function TextPreview({ a }: { a: Artifact }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setText(null);
    fetch(a.url, { credentials: "same-origin" }).then((r) => (r.ok ? r.text() : Promise.reject(new Error("Could not load the file")))).then((t) => setText(t.slice(0, 500_000)), (e) => setError(e.message));
  }, [a.url]);
  if (error) return <Empty title="Could not load the file">{error}</Empty>;
  if (text == null) return <Spinner />;
  return a.kind === "markdown" ? <div className="art-doc"><Markdown source={text} /></div> : <pre className="art-code bw-mono">{text}</pre>;
}

export function Preview({ a }: { a: Artifact }) {
  const open = <a className="bw-btn sm" href={a.url} target="_blank" rel="noopener noreferrer">{local(a.url) ? "Download" : "Open original"}</a>;
  if (a.kind === "design") {
    return (
      <div className="art-canvas" data-canvas>
        {/* The session's own canvas is Boardwork itself; other designs are external pages, sandboxed. */}
        {a.url.startsWith("/session/") ? <iframe title={a.title} src={a.url} /> : <iframe title={a.title} src={a.url} sandbox="allow-scripts allow-same-origin allow-popups allow-forms" referrerPolicy="no-referrer" />}
        <div className="art-bar"><span>Design canvas</span>{open}</div>
      </div>
    );
  }
  if (a.kind === "image") return <div className="art-media"><img src={a.url} alt={a.title} /></div>;
  if (a.kind === "video") return <div className="art-media"><video src={a.url} controls /></div>;
  if (a.kind === "audio") return <div className="art-media"><audio src={a.url} controls /></div>;
  if ((a.kind === "markdown" || a.kind === "code" || a.kind === "text") && local(a.url)) return <TextPreview a={a} />;
  return (
    <Empty title={a.kind === "link" ? "A link to an output" : `${LABEL[a.kind]} files are not previewed here`}>
      <span style={{ display: "block", marginBottom: 16 }}>{a.kind === "link" ? a.url : `${a.title}${a.size != null ? `, ${size(a.size)}` : ""}`}</span>
      {open}
    </Empty>
  );
}

export function ArtifactsView({ session, artifacts, current, onPick }: { session: Pick<SessionSummary, "id" | "title" | "board_title">; artifacts: Artifact[]; current?: string; onPick: (id: string) => void }) {
  const a = artifacts.find((x) => x.id === current) ?? artifacts[0];
  return (
    <div className="artifacts">
      <aside className="art-list">
        <div className="art-head">
          <span className="crumb">{session.board_title}</span>
          <h1>{session.title}</h1>
          <span className="count">{artifacts.length === 1 ? "1 artifact" : `${artifacts.length} artifacts`}</span>
        </div>
        {artifacts.length ? (
          <ul>
            {artifacts.map((x) => (
              <li key={x.id}>
                <button type="button" className={x.id === a?.id ? "on" : ""} aria-current={x.id === a?.id || undefined} data-artifact={x.id} onClick={() => onPick(x.id)}>
                  <span className="t">{x.title}</span>
                  <span className="m">{[LABEL[x.kind], size(x.size), x.by_agent ? "by the agent" : ""].filter(Boolean).join(" · ")}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="note">Nothing yet. Files, designs and outputs the agent generates show here.</p>}
      </aside>
      <main className="art-view">{a ? <Preview a={a} /> : <Empty title="No artifacts yet">Files, designs and outputs the session's agent generates show here.</Empty>}</main>
    </div>
  );
}

export function ArtifactsPage({ id, artifact }: { id: string; artifact?: string }) {
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [list, setList] = useState<Artifact[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    getSession(id).then(setSession, (e) => setError(e.message));
    const load = () => getArtifacts(id).then(setList, (e) => setError(e.message));
    load();
    const rt = realtime((e) => { if (e.type === "session.artifact" || (e.type === "timeline.entry" && (e.data as { kind?: string })?.kind === "design")) load(); });
    rt.join(`session:${id}`);
    return () => rt.close();
  }, [id]);
  useEffect(() => { if (session) document.title = `Artifacts: ${session.title}`; }, [session]);
  if (error) return <Empty title="Could not open the artifacts">{error}</Empty>;
  if (!session || !list) return <div className="app-loading"><Spinner size={16} /></div>;
  return <ArtifactsView session={session} artifacts={list} current={artifact} onPick={(a) => navigate(viewerPath(id, a))} />;
}
