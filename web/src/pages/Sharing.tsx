// Who can open a board (S-11): its members, invites by login or user group, and share links.
// Only the owner changes any of it; everyone else sees the member list.
import { Avatar, Button, Empty, Input, Pill, Segmented, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type BoardSummary, type Group, type LinkPreview_, type Member, type ShareLink, createLink, getBoard, getGroups, getLinks, invite, joinLink, previewLink, removeMember, revokeLink, type Blocked, blockFromBoard, getBoardBlocks, setBoardMemberStatus, unblockFromBoard } from "../api";
import { navigate } from "../nav";
import { Topbar } from "./Topbar";
import type { Me } from "../api";

const ACCESS = { watch: "Watch only: can view the board and its sessions, cannot act", full: "Full access: joins as a member and works in sessions" } as const;
const ROLE_LABEL: Record<string, string> = { owner: "Owner", member: "Member", watcher: "Watcher" };

export function MembersView({ members, isOwner, onRemove, onStatus, onBlock }: {
  members: Member[]; isOwner: boolean; onRemove?: (m: Member) => void; onStatus?: (m: Member, s: "active" | "suspended") => void; onBlock?: (m: Member) => void;
}) {
  return (
    <ul className="member-list">
      {members.map((m) => (
        <li key={m.id} data-member={m.login} data-status={m.status ?? "active"}>
          <Avatar name={m.name ?? m.login} src={m.avatar_url} size={24} />
          <span className="who">{m.name ?? m.login}<span className="login">@{m.login}</span></span>
          {m.status === "suspended" && <span className="status-tag" data-status="suspended">Suspended</span>}
          <span className="role">{ROLE_LABEL[m.role] ?? m.role}</span>
          {isOwner && m.role !== "owner" && (
            <span className="member-actions">
              {onStatus && <Button size="sm" variant="ghost" onClick={() => onStatus(m, m.status === "suspended" ? "active" : "suspended")}>{m.status === "suspended" ? "Restore" : "Suspend"}</Button>}
              {onBlock && <Button size="sm" variant="ghost" onClick={() => onBlock(m)}>Block</Button>}
              <Button size="sm" variant="ghost" onClick={() => onRemove?.(m)}>Remove</Button>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

// People blocked from the board: they cannot be invited or come back through a link.
export function BlockedView({ blocked, onUnblock }: { blocked: Blocked[]; onUnblock: (b: Blocked) => void }) {
  if (!blocked.length) return null;
  return (
    <div className="blocked-list">
      <h3>Blocked</h3>
      <ul className="member-list">
        {blocked.map((b) => (
          <li key={b.id} data-blocked={b.login}>
            <Avatar name={b.name ?? b.login} src={b.avatar_url} size={24} />
            <span className="who">{b.name ?? b.login}<span className="login">@{b.login}</span></span>
            <Button size="sm" variant="ghost" onClick={() => onUnblock(b)}>Unblock</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function InviteForm({ groups, onInvite }: { groups: Group[]; onInvite: (who: { login?: string; group?: string }, role: "member" | "watcher") => Promise<void> }) {
  const [by, setBy] = useState<"login" | "group">("login");
  const [login, setLogin] = useState("");
  const [group, setGroup] = useState("");
  const [role, setRole] = useState<"member" | "watcher">("member");
  const [busy, setBusy] = useState(false);
  const ready = by === "login" ? login.trim() !== "" : group !== "";
  const send = async () => {
    setBusy(true);
    try { await onInvite(by === "login" ? { login: login.trim().replace(/^@/, "") } : { group }, role); setLogin(""); } finally { setBusy(false); }
  };
  return (
    <form className="invite-form" onSubmit={(e) => (e.preventDefault(), ready && !busy && send())}>
      <Segmented<"login" | "group"> options={[{ id: "login", label: "Person" }, { id: "group", label: "Group" }]} value={by} onChange={setBy} />
      {by === "login" ? (
        <Input placeholder="GitHub login" value={login} onChange={(e) => setLogin(e.target.value)} aria-label="GitHub login" />
      ) : groups.length ? (
        <select className="bw-input" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="User group">
          <option value="">Choose a group</option>
          {groups.map((g) => <option key={g.id} value={g.id}>{`${g.name} (${g.members.length})`}</option>)}
        </select>
      ) : (
        <span className="note">No user groups yet.</span>
      )}
      <Segmented<"member" | "watcher"> options={[{ id: "member", label: "Member" }, { id: "watcher", label: "Watcher" }]} value={role} onChange={setRole} />
      <Button type="submit" variant="primary" size="sm" disabled={!ready || busy}>Invite</Button>
    </form>
  );
}

export function LinksView({ links, fresh, onCreate, onRevoke }: { links: ShareLink[]; fresh: Record<string, string>; onCreate: (a: "watch" | "full") => void; onRevoke: (l: ShareLink) => void }) {
  return (
    <div className="share-links">
      <div className="share-new">
        <Button size="sm" onClick={() => onCreate("watch")}>New watch-only link</Button>
        <Button size="sm" onClick={() => onCreate("full")}>New full-access link</Button>
      </div>
      {links.length === 0 ? <p className="note">No share links. Anyone with a link can open the board until you revoke it.</p> : (
        <ul className="link-list">
          {links.map((l) => (
            <li key={l.id} data-link={l.id} data-access={l.access}>
              <Pill state={l.access === "full" ? "active" : "queued"}>{l.access === "full" ? "Full access" : "Watch only"}</Pill>
              <span className="what">{ACCESS[l.access]}<span className="note">{`${l.joined} joined, made by @${l.created_by}`}</span></span>
              {fresh[l.id] && <Button size="sm" onClick={() => navigator.clipboard?.writeText(fresh[l.id]!)}>Copy link</Button>}
              <Button size="sm" variant="ghost" onClick={() => onRevoke(l)}>Revoke</Button>
              {fresh[l.id] && <code className="link-url">{fresh[l.id]}</code>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SharingSection({ board }: { board: BoardSummary }) {
  const isOwner = board.role === "owner";
  const [members, setMembers] = useState(board.members);
  const [links, setLinks] = useState<ShareLink[] | null>(isOwner ? null : []);
  const [groups, setGroups] = useState<Group[]>([]);
  const [fresh, setFresh] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<Blocked[]>([]);
  const refresh = () => Promise.all([getBoard(board.id).then((b) => setMembers(b.members)), isOwner ? getBoardBlocks(board.id).then(setBlocked, () => {}) : null]);
  useEffect(() => {
    if (!isOwner) return;
    getLinks(board.id).then(setLinks, (e) => setError(e.message));
    getGroups().then((gs) => setGroups(gs.filter((g) => !g.org_id || g.org_id === board.org_id)), () => {});
    getBoardBlocks(board.id).then(setBlocked, () => {});
  }, [board.id, isOwner]);
  const run = async (f: () => Promise<unknown>) => {
    setError("");
    try { await f(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      <section>
        <h2>Members</h2>
        <MembersView members={members} isOwner={isOwner}
          onRemove={(m) => run(async () => (await removeMember(board.id, m.id), await refresh()))}
          onStatus={(m, st) => run(async () => (await setBoardMemberStatus(board.id, m.id, st), await refresh()))}
          onBlock={(m) => run(async () => (await blockFromBoard(board.id, m.id), await refresh()))} />
        {isOwner && <BlockedView blocked={blocked} onUnblock={(b) => run(async () => (await unblockFromBoard(board.id, b.id), await refresh()))} />}
        {isOwner ? <InviteForm groups={groups} onInvite={(who, role) => run(async () => (await invite(board.id, who, role), await refresh()))} /> : <p className="note">Only the board's owner invites people.</p>}
      </section>
      {isOwner && (
        <section>
          <h2>Share links</h2>
          {links === null ? <Spinner /> : (
            <LinksView
              links={links}
              fresh={fresh}
              onCreate={(a) => run(async () => {
                const l = await createLink(board.id, a);
                setFresh((f) => ({ ...f, [l.id]: l.url }));
                setLinks(await getLinks(board.id));
              })}
              onRevoke={(l) => run(async () => (await revokeLink(board.id, l.id), setLinks(await getLinks(board.id)), await refresh()))}
            />
          )}
        </section>
      )}
      {error && <p className="bw-field-err">{error}</p>}
    </>
  );
}

// /join/<token>: what the link opens, and a button to join.
export function JoinView({ preview, onJoin, busy }: { preview: LinkPreview_; onJoin: () => void; busy?: boolean }) {
  const already = preview.role && (preview.role !== "watcher" || preview.access === "watch");
  return (
    <div className="signin-card join-card" data-access={preview.access}>
      <h1>{preview.board.title}</h1>
      <p>{ACCESS[preview.access]}.</p>
      <Button variant="primary" onClick={onJoin} disabled={busy}>{already ? "Open board" : preview.access === "full" ? "Join board" : "Watch board"}</Button>
    </div>
  );
}

export function JoinPage({ me, token }: { me: Me; token: string }) {
  const [preview, setPreview] = useState<LinkPreview_ | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => void previewLink(token).then(setPreview, (e) => setError(e.message)), [token]);
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="signin">
        {error ? <Empty title="This link does not open a board">It may have been revoked. Ask the board's owner for a new one.</Empty>
          : !preview ? <Spinner />
          : <JoinView preview={preview} busy={busy} onJoin={async () => {
              setBusy(true);
              try { const r = await joinLink(token); navigate(`/board/${r.board.id}`); } catch (e) { setError((e as Error).message); setBusy(false); }
            }} />}
      </main>
    </div>
  );
}
