// S-29: the step after GitHub sign-in. The user pairs their personal agent, which receives every
// brief they write, creates the board's sessions, and revises them when the brief changes.
import { Button } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type Me, type PersonalAgent, getAgent, startPairing, unpairAgent } from "../api";
import { navigate } from "../nav";
import { Topbar } from "./Topbar";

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
      <h1>{paired ? `${agent!.name} is your agent` : "Connect your agent"}</h1>
      <p>Your agent works with you as a pair. Every brief you write goes to it, and it creates the board's sessions. When you change a brief, it revises the sessions the change affects.</p>
      {paired ? (
        <>
          <p className="note">{`Connected ${new Date(agent!.connected_at).toLocaleString()}. ${agent!.last_seen_at ? `Last checked in ${new Date(agent!.last_seen_at).toLocaleString()}.` : "It has not checked for briefs yet."}`}</p>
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

export function ConnectAgentPage({ me, onPaired }: { me: Me; onPaired: (a: PersonalAgent | null) => void }) {
  const [agent, setAgent] = useState<PersonalAgent | null>(me.agent ?? null);
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => void getAgent().then(setAgent, () => {}), []);
  // While a link is out, check every two seconds for an agent paired after it was made. The app
  // learns of the new agent when the user moves on, so this page stays to confirm the pairing.
  useEffect(() => {
    if (!link) return;
    const before = agent?.connected_at ?? null;
    const t = setInterval(() => getAgent().then((a) => {
      if (a && a.connected_at !== before) { setAgent(a); setLink(null); }
    }, () => {}), 2000);
    return () => clearInterval(t);
  }, [link]);
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await f(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="signin">
        <ConnectAgentView me={me} agent={agent} link={link} busy={busy} error={error} origin={typeof location === "undefined" ? "" : location.origin}
          onLink={() => run(async () => setLink(await startPairing()))}
          onDone={() => { onPaired(agent); navigate("/new"); }}
          onUnpair={() => run(async () => { await unpairAgent(); setAgent(null); onPaired(null); })} />
      </main>
    </div>
  );
}
