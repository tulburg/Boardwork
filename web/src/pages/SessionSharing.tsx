// Who can talk to a session's agent, and session share links (S-18).
import { Avatar, Button, Checkbox, Empty, Pill, Segmented, Sheet, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type Me, type Member, type Privacy, type PrivacyState, type SessionLink, type SessionLinkPreview, type SessionSummary, createSessionLink, getBoard, getPrivacy, getSessionLinks, joinSessionLink, previewSessionLink, revokeSessionLink, setPermits, setSessionPrivacy, type Blocked, blockWatcher, getSessionBlocks, getWatchers, unblockWatcher } from "../api";
import { appLink, inDesktop } from "../desktop";
import { navigate } from "../nav";
import { AgentInvites } from "./AgentInvites";
import { Topbar } from "./Topbar";

const FROM = { session: "set on this session", board: "the board's rule", system: "the system rule" } as const;
export const PRIVACY_TEXT: Record<Privacy, string> = {
  unrestricted: "Any board member can talk to the agent.",
  restricted: "Only permitted members, the author and the board's owner can talk to the agent.",
};
const ACCESS_TEXT = { view: "View only: can open the session, cannot message its agent", talk: "View and talk: can open the session and message its agent" } as const;

// Why the message box is off, or undefined when the viewer can talk to the agent.
export function messageOff(s: Pick<SessionSummary, "can_message" | "privacy" | "access" | "state">): string | undefined {
  if (s.can_message !== false) return undefined;
  if (s.access === "read") return "You can view this session but not message its agent.";
  return s.privacy === "restricted" ? "This session is restricted: only permitted members can message its agent." : "You cannot message this session's agent.";
}

export function PrivacyBadge({ privacy, from }: { privacy: Privacy; from: keyof typeof FROM }) {
  return <span className="privacy-badge" data-privacy={privacy} title={`${PRIVACY_TEXT[privacy]} (${FROM[from]})`}>{privacy === "restricted" ? "Restricted" : "Unrestricted"}</span>;
}

export function PrivacyView({ state, members, completed, onPrivacy, onPermits }: { state: PrivacyState; members: Member[]; completed: boolean; onPrivacy: (p: Privacy | null) => void; onPermits: (ids: string[]) => void }) {
  const permitted = new Set(state.permits.map((p) => p.id));
  const candidates = members.filter((m) => m.role === "member");
  const locked = !state.can_manage || completed;
  return (
    <section className="privacy-view">
      <h2>Who can talk to the agent</h2>
      <p className="current" data-privacy={state.privacy}>{`${PRIVACY_TEXT[state.privacy]} From ${FROM[state.from]}.`}</p>
      {!locked && (
        <div className="privacy-row">
          <Segmented<Privacy> options={[{ id: "unrestricted", label: "Unrestricted" }, { id: "restricted", label: "Restricted" }]} value={state.privacy} onChange={(p) => p !== state.privacy && onPrivacy(p)} />
          {state.from === "session" && <Button size="sm" variant="ghost" onClick={() => onPrivacy(null)}>Use the board's rule</Button>}
        </div>
      )}
      {completed && <p className="note">The session is completed, so its privacy no longer changes.</p>}
      {!state.can_manage && !completed && <p className="note">Only the session's author and the board's owner change this.</p>}
      {state.privacy === "restricted" && (
        <div className="permits">
          <h3>Permitted members</h3>
          {candidates.length === 0 ? <p className="note">The board has no other members to permit.</p> : (
            <ul>
              {candidates.map((m) => (
                <li key={m.id} data-permit={m.login}>
                  <button type="button" disabled={locked} aria-pressed={permitted.has(m.id)} onClick={() => onPermits(permitted.has(m.id) ? [...permitted].filter((x) => x !== m.id) : [...permitted, m.id])}>
                    <Checkbox checked={permitted.has(m.id)} />
                    <Avatar name={m.name ?? m.login} src={m.avatar_url} size={20} />
                    <span>{m.name ?? m.login}</span>
                    <span className="note">{`@${m.login}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

export function SessionLinksView({ links, fresh, onCreate, onRevoke }: { links: SessionLink[]; fresh: Record<string, string>; onCreate: (a: "view" | "talk") => void; onRevoke: (l: SessionLink) => void }) {
  return (
    <section className="share-links">
      <h2>Share links</h2>
      <div className="share-new">
        <Button size="sm" onClick={() => onCreate("view")}>New view-only link</Button>
        <Button size="sm" onClick={() => onCreate("talk")}>New view-and-talk link</Button>
      </div>
      {links.length === 0 ? <p className="note">No share links. A link opens only this session, in the browser or the desktop app.</p> : (
        <ul className="link-list">
          {links.map((l) => (
            <li key={l.id} data-link={l.id} data-access={l.access}>
              <Pill state={l.access === "talk" ? "active" : "queued"}>{l.access === "talk" ? "View and talk" : "View only"}</Pill>
              <span className="what">{ACCESS_TEXT[l.access]}<span className="note">{`${l.joined} opened, made by @${l.created_by}`}</span></span>
              {fresh[l.id] && <Button size="sm" onClick={() => navigator.clipboard?.writeText(fresh[l.id]!)}>Copy link</Button>}
              <Button size="sm" variant="ghost" onClick={() => onRevoke(l)}>Revoke</Button>
              {fresh[l.id] && <code className="link-url">{fresh[l.id]}</code>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// S-23: the author or the board's owner blocks people from watching the session.
export function WatchBlocksView({ watchers, blocked, me, onBlock, onUnblock }: {
  watchers: { id: string; login: string; name: string | null; avatar_url: string | null }[]; blocked: Blocked[]; me?: string;
  onBlock: (id: string) => void; onUnblock: (id: string) => void;
}) {
  const others = watchers.filter((w) => w.id !== me);
  return (
    <section className="share-links watch-blocks">
      <h2>Who can watch</h2>
      <p className="note">Someone blocked here stops watching and cannot watch this session again until unblocked.</p>
      {others.length === 0 && blocked.length === 0 ? <p className="note">No one else is watching.</p> : (
        <ul className="member-list">
          {others.map((w) => (
            <li key={w.id} data-watcher={w.login}>
              <Avatar name={w.name ?? w.login} src={w.avatar_url} size={24} />
              <span className="who">{w.name ?? w.login}<span className="login">@{w.login}</span></span>
              <span className="role">Watching</span>
              <Button size="sm" variant="ghost" onClick={() => onBlock(w.id)}>Block</Button>
            </li>
          ))}
          {blocked.map((b) => (
            <li key={b.id} data-blocked={b.login}>
              <Avatar name={b.name ?? b.login} src={b.avatar_url} size={24} />
              <span className="who">{b.name ?? b.login}<span className="login">@{b.login}</span></span>
              <span className="status-tag" data-status="blocked">Blocked</span>
              <Button size="sm" variant="ghost" onClick={() => onUnblock(b.id)}>Unblock</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The sheet behind the session header's Share button.
export function SessionSharing({ session, onClose }: { session: SessionSummary; onClose: () => void }) {
  const [state, setState] = useState<PrivacyState | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [links, setLinks] = useState<SessionLink[] | null>(null);
  const [fresh, setFresh] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const reload = () => getPrivacy(session.id).then(setState, (e) => setError(e.message));
  const [watchers, setWatchers] = useState(session.watchers ?? []);
  const [blocked, setBlocked] = useState<Blocked[]>([]);
  const reloadBlocks = () => Promise.all([getSessionBlocks(session.id).then(setBlocked), getWatchers(session.id).then(setWatchers)]);
  useEffect(() => {
    reload();
    if (session.can_manage) reloadBlocks().catch(() => {});
    getBoard(session.board_id).then((b) => setMembers(b.members), () => {});
    if (session.can_manage) getSessionLinks(session.id).then(setLinks, (e) => setError(e.message));
  }, [session.id]);
  const run = async (f: () => Promise<unknown>) => {
    setError("");
    try { await f(); } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, []);
  return (
    <div className="sheet-scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
    <Sheet title="Share and privacy" meta={<span>{session.title}</span>} foot={<Button size="sm" onClick={onClose}>Close</Button>}>
      <div className="session-sharing">
        {!state ? <Spinner /> : (
          <PrivacyView state={state} members={members} completed={session.state === "completed"}
            onPrivacy={(p) => run(async () => (await setSessionPrivacy(session.id, p), await reload()))}
            onPermits={(ids) => run(async () => (await setPermits(session.id, ids), await reload()))} />
        )}
        {session.can_manage && (links === null ? <Spinner /> : (
          <SessionLinksView links={links} fresh={fresh}
            onCreate={(a) => run(async () => { const l = await createSessionLink(session.id, a); setFresh((f) => ({ ...f, [l.id]: l.url })); setLinks(await getSessionLinks(session.id)); })}
            onRevoke={(l) => run(async () => (await revokeSessionLink(session.id, l.id), setLinks(await getSessionLinks(session.id))))} />
        ))}
        {session.access === "write" && session.state !== "completed" && <AgentInvites session={session.id} />}
        {session.can_manage && <WatchBlocksView watchers={watchers} blocked={blocked}
          onBlock={(id) => run(async () => (await blockWatcher(session.id, id), await reloadBlocks()))}
          onUnblock={(id) => run(async () => (await unblockWatcher(session.id, id), await reloadBlocks()))} />}
        {error && <p className="bw-field-err">{error}</p>}
      </div>
    </Sheet>
    </div>
  );
}

// /share/<token>: what a session link opens, in the browser or the desktop app.
export function ShareView({ preview, token, onOpen, busy }: { preview: SessionLinkPreview; token: string; onOpen: () => void; busy?: boolean }) {
  return (
    <div className="signin-card join-card" data-access={preview.access}>
      <p className="note">{preview.session.board_title}</p>
      <h1>{preview.session.title}</h1>
      <p>{`${ACCESS_TEXT[preview.access]}.`}</p>
      <Button variant="primary" onClick={onOpen} disabled={busy}>Open session</Button>
      {!inDesktop() && <a className="bw-btn ghost" href={appLink("share", token)}>Open in the desktop app</a>}
    </div>
  );
}

export function SharePage({ me, token }: { me: Me; token: string }) {
  const [preview, setPreview] = useState<SessionLinkPreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => void previewSessionLink(token).then(setPreview, (e) => setError(e.message)), [token]);
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="signin">
        {error ? <Empty title="This link does not open a session">It may have been revoked. Ask whoever shared it for a new one.</Empty>
          : !preview ? <Spinner />
          : <ShareView preview={preview} token={token} busy={busy} onOpen={async () => {
              setBusy(true);
              try { const r = await joinSessionLink(token); navigate(`/session/${r.session.id}`); } catch (e) { setError((e as Error).message); setBusy(false); }
            }} />}
      </main>
    </div>
  );
}
