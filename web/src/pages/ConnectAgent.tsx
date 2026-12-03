// S-29: the step after GitHub sign-in. The user pairs their personal agent, which receives every
// brief they write, creates the board's sessions, and revises them when the brief changes.
import { Button } from "@boardwork/ui";
import { AgentAvatar } from "./Topbar";
import { useEffect, useState } from "react";
import { type Me, type PersonalAgent, startPairing, unpairAgent } from "../api";
import { navigate } from "../nav";
import { Topbar } from "./Topbar";

export const guideMessage = (origin: string) => `Read ${origin}/agent/instructions and follow it now, as my Boardwork agent.`;

type Link = { url: string; expires_at: string };
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function ConnectAgentView({ me, agent, link, origin, onLink, onUnpair, onDone, busy, error }: {
  me: Me; agent: PersonalAgent | null; link: Link | null; origin: string;
  onLink: () => void; onUnpair: () => void; onDone?: () => void; busy?: boolean; error?: string;
}) {
  const paired = !!agent && !link;
  return (
    <div className="signin-card connect-agent" data-state={paired ? "paired" : link ? "waiting" : "start"}>
      <ol className="steps" aria-label="Getting started">
        <li data-done="true">{`GitHub, @${me.login}`}</li>
        <li data-done={paired} aria-current={paired ? undefined : "step"}>Your agent</li>
        <li aria-current={paired ? "step" : undefined}>First brief</li>
      </ol>
      <h1>{paired ? "Agent connected" : "Connect your agent"}</h1>
      <p>Your agent works with you as a pair. Every brief you write goes to it, and it creates the board's sessions. When you change a brief, it revises the sessions the change affects.</p>
      {paired ? (
        <>
          <div className="agent-card">
            <AgentAvatar agent={agent!} size={36} />
            <span className="who">{agent!.name}<span className="note">{agent!.listening ? "Listening for your briefs, builds and messages" : "Not listening right now. It gets your work when it next runs its listener."}</span></span>
          </div>
          <h2>If your agent misses builds or messages</h2>
          <p className="note">Paste this into your agent. It tells it to drop any schedule, run the listener, and act on everything Boardwork sends.</p>
          <code className="link-url">{guideMessage(origin)}</code>
          <div className="share-new"><Button size="sm" onClick={() => navigator.clipboard?.writeText(guideMessage(origin))}>Copy</Button></div>
          <div className="share-new">
            <Button variant="primary" onClick={onDone ?? (() => navigate("/new"))}>Write a brief</Button>
            <Button variant="ghost" onClick={onLink} disabled={busy}>Connect a different agent</Button>
            <Button variant="ghost" onClick={onUnpair} disabled={busy}>Unpair</Button>
          </div>
        </>
      ) : link ? (
        <>
          <h2>1. Add Boardwork to your agent</h2>
          <p className="note">Once, in your terminal. It needs Node 18 or newer. For agents without MCP, the link below explains the HTTP steps.</p>
          <pre className="rules-text">{`curl -fsSL ${origin}/agent/boardwork-mcp.mjs -o ~/.boardwork-mcp.mjs\nclaude mcp add boardwork -- node ~/.boardwork-mcp.mjs ${origin}`}</pre>
          <h2>2. Paste this into your agent</h2>
          <code className="link-url">{`Connect to Boardwork as my agent: ${link.url}`}</code>
          <div className="share-new">
            <Button size="sm" onClick={() => navigator.clipboard?.writeText(`Connect to Boardwork as my agent: ${link.url}`)}>Copy</Button>
            <span className="note waiting">{`Waiting for your agent. The link works once and expires at ${clock(link.expires_at)}.`}</span>
          </div>
        </>
      ) : (
        <Button variant="primary" onClick={onLink} disabled={busy}>Make a connect link</Button>
      )}
      {error && <p className="bw-field-err">{error}</p>}
    </div>
  );
}

// The agent arrives over the socket (S-30): me.agent changes the moment it pairs, with no refresh.
export function ConnectAgentPage({ me, onUnpaired, onDone }: { me: Me; onUnpaired: () => void; onDone: () => void }) {
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const paired = me.agent?.connected_at;
  useEffect(() => setLink(null), [paired]);
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await f(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="signin">
        <ConnectAgentView me={me} agent={me.agent ?? null} link={link} busy={busy} error={error} origin={typeof location === "undefined" ? "" : location.origin}
          onLink={() => run(async () => setLink(await startPairing()))}
          onDone={onDone}
          onUnpair={() => run(async () => { await unpairAgent(); onUnpaired(); })} />
      </main>
    </div>
  );
}
