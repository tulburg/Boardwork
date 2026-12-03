// The app's header (S-7): logo and name on the left, actions and the signed-in user on the right.
import { Avatar } from "@boardwork/ui";
import type { ReactNode } from "react";
import type { Me, PersonalAgent } from "../api";
import { linkClick } from "../nav";

// S-30: the user's personal agent, with a dot while it is listening for briefs.
export function AgentAvatar({ agent, size = 28 }: { agent: PersonalAgent; size?: number }) {
  return (
    <span className="agent-avatar" data-listening={agent.listening} title={`${agent.name}, ${agent.listening ? "listening" : "not listening"}`}>
      <Avatar name={agent.name} size={size} agent />
      <span className="dot" aria-hidden="true" />
    </span>
  );
}

export function Topbar({ me, children }: { me?: Me | null; children?: ReactNode }) {
  return (
    <header className="app-top">
      <a className="app-logo" href="/" onClick={linkClick}>
        <img src="/favicon.png" alt="" width={24} height={24} />
        <span>Boardwork</span>
      </a>
      <span className="sp" />
      {children}
      {me && <a className="bw-btn ghost sm" href="/connect-agent" onClick={linkClick}>Agent</a>}
      {me && <a className="bw-btn ghost sm" href="/orgs" onClick={linkClick}>Orgs</a>}
      {me && <a className="bw-btn ghost sm" href="/settings/notifications" onClick={linkClick}>Notifications</a>}
      <span className="pair">
        {me && <Avatar name={me.name ?? me.login} src={me.avatar_url} size={28} />}
        {me?.agent && <a href="/connect-agent" onClick={linkClick} aria-label={`Your agent, ${me.agent.name}`}><AgentAvatar agent={me.agent} /></a>}
      </span>
    </header>
  );
}
