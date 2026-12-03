// Agent invite links (S-20): make and revoke the links you paste into an agent, approve the agents
// that ask to join through them, and edit the board's rules of engagement.
import { Button, Empty, Pill, Segmented, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import {
  type AgentInvite, type AgentRequest, type AgentRules, type InviteExpiry, type Me,
  approveAgentRequest, createAgentInvite, denyAgentRequest, getAgentInvites, getAgentRequest, getAgentRules, revokeAgentInvite, saveAgentRules,
} from "../api";
import { linkClick, navigate } from "../nav";
import { Topbar } from "./Topbar";

export const EXPIRY_OPTIONS: { id: InviteExpiry; label: string }[] = [
  { id: "1h", label: "1 hour" }, { id: "1d", label: "1 day" }, { id: "7d", label: "7 days" }, { id: "30d", label: "30 days" }, { id: "never", label: "Never" },
];

export function expiresText(at: string | null, now = Date.now()): string {
  if (!at) return "Never expires";
  const mins = Math.round((new Date(at).getTime() - now) / 60_000);
  if (mins <= 0) return "Expired";
  if (mins < 60) return `Expires in ${mins} min`;
  const h = Math.round(mins / 60);
  return h < 48 ? `Expires in ${h} h` : `Expires in ${Math.round(h / 24)} days`;
}

export function AgentInvitesView({ scope, invites, fresh, expiry, onExpiry, onCreate, onRevoke, now }: {
  scope: "session" | "board"; invites: AgentInvite[]; fresh: Record<string, string>; expiry: InviteExpiry;
  onExpiry: (e: InviteExpiry) => void; onCreate: () => void; onRevoke: (i: AgentInvite) => void; now?: number;
}) {
  return (
    <section className="share-links agent-invites">
      <h2>Agent invite links</h2>
      <p className="note">
        {scope === "session"
          ? "Paste a link into any agent window. The agent asks to join this session, and you approve it. It then acts for you, with your permissions."
          : "Paste a link into any agent window. The agent asks to join this board; when you approve, you pick the session it works in."}
      </p>
      <div className="share-new">
        <Segmented<InviteExpiry> options={EXPIRY_OPTIONS} value={expiry} onChange={onExpiry} />
        <Button size="sm" onClick={onCreate}>New agent invite</Button>
      </div>
      {invites.length === 0 ? <p className="note">No live invite links.</p> : (
        <ul className="link-list">
          {invites.map((i) => (
            <li key={i.id} data-invite={i.id}>
              <Pill state={i.pending ? "blocked" : "active"}>{i.pending ? `${i.pending} waiting` : "Live"}</Pill>
              <span className="what">
                {expiresText(i.expires_at, now)}
                <span className="note">{`${i.joined} joined, made by @${i.created_by}`}</span>
              </span>
              {fresh[i.id] && <Button size="sm" onClick={() => navigator.clipboard?.writeText(fresh[i.id]!)}>Copy link</Button>}
              <Button size="sm" variant="ghost" onClick={() => onRevoke(i)}>Revoke</Button>
              {fresh[i.id] && <code className="link-url">{fresh[i.id]}</code>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The panel, for a session (in its Share sheet) or a board (in its settings).
export function AgentInvites({ session, board }: { session?: string; board?: string }) {
  const scope = session ? { session } : { board: board! };
  const [invites, setInvites] = useState<AgentInvite[] | null>(null);
  const [fresh, setFresh] = useState<Record<string, string>>({});
  const [expiry, setExpiry] = useState<InviteExpiry>("7d");
  const [error, setError] = useState("");
  const reload = () => getAgentInvites(scope).then(setInvites, (e) => setError(e.message));
  useEffect(() => void reload(), [session, board]);
  const run = async (f: () => Promise<unknown>) => {
    setError("");
    try { await f(); } catch (e) { setError((e as Error).message); }
  };
  if (!invites) return error ? <p className="bw-field-err">{error}</p> : <Spinner />;
  return (
    <>
      <AgentInvitesView scope={session ? "session" : "board"} invites={invites} fresh={fresh} expiry={expiry} onExpiry={setExpiry}
        onCreate={() => run(async () => { const r = await createAgentInvite(scope, expiry); setFresh((f) => ({ ...f, [r.invite.id]: r.url })); await reload(); })}
        onRevoke={(i) => run(async () => (await revokeAgentInvite(i.id), await reload()))} />
      {error && <p className="bw-field-err">{error}</p>}
    </>
  );
}

const DONE: Record<Exclude<AgentRequest["status"], "pending">, string> = {
  approved: "Approved. The agent collects its token the next time it checks.",
  delivered: "Approved. The agent has joined.",
  denied: "Denied. The agent was not let in.",
};

export function AgentRequestView({ request, sessions, pick, onPick, onApprove, onDeny, busy }: {
  request: AgentRequest; sessions: { id: string; title: string }[]; pick: string; onPick: (id: string) => void;
  onApprove: () => void; onDeny: () => void; busy?: boolean;
}) {
  const name = request.agent_name || "An agent";
  const where = request.session ? request.session.title : request.board.title;
  return (
    <div className="signin-card join-card agent-request" data-status={request.status}>
      <p className="note">{request.board.title}</p>
      <h1>{`${name} asks to join ${where}`}</h1>
      {request.status === "pending" && !request.link_live && <p>The invite link was revoked or expired, so this request can no longer be approved.</p>}
      {request.status === "pending" && request.link_live && (
        <>
          <p>If you approve, it acts for you in one session, with your permissions and no more. It never signs in as you, and you can revoke its token at any time.</p>
          {request.board_invite && (
            sessions.length === 0 ? <p className="note">The board has no open sessions for it to work in.</p> : (
              <label className="agent-pick">
                <span className="note">Session it works in</span>
                <select value={pick} onChange={(e) => onPick(e.target.value)}>
                  {sessions.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                </select>
              </label>
            )
          )}
          <div className="share-new agent-actions">
            <Button variant="primary" onClick={onApprove} disabled={busy || (request.board_invite && !pick)}>Approve</Button>
            <Button variant="ghost" onClick={onDeny} disabled={busy}>Deny</Button>
          </div>
        </>
      )}
      {request.status !== "pending" && <p>{DONE[request.status]}</p>}
      {request.session && request.status !== "pending" && <Button onClick={() => navigate(`/session/${request.session!.id}`)}>Open session</Button>}
    </div>
  );
}

// /agent-requests/<id>: where a join request's notification leads.
export function AgentRequestPage({ me, id }: { me: Me; id: string }) {
  const [data, setData] = useState<{ request: AgentRequest; sessions: { id: string; title: string }[] } | null>(null);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => void getAgentRequest(id).then((d) => { setData(d); setPick(d.sessions[0]?.id ?? ""); }, (e) => setError(e.message)), [id]);
  const decide = async (f: () => Promise<AgentRequest>) => {
    setBusy(true);
    setError("");
    try { const request = await f(); setData((d) => d && { ...d, request }); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="signin">
        {!data ? (error ? <Empty title="No such request">It may have been for someone else's invite link.</Empty> : <Spinner />) : (
          <AgentRequestView request={data.request} sessions={data.sessions} pick={pick} onPick={setPick} busy={busy}
            onApprove={() => decide(() => approveAgentRequest(id, data.request.board_invite ? pick : undefined))}
            onDeny={() => decide(() => denyAgentRequest(id))} />
        )}
        {data && error && <p className="bw-field-err">{error}</p>}
      </main>
    </div>
  );
}

export function RulesView({ rules, draft, canEdit, onDraft, onSave, onReset, saving }: {
  rules: AgentRules; draft: string; canEdit: boolean; onDraft: (s: string) => void; onSave: () => void; onReset: () => void; saving?: boolean;
}) {
  return (
    <section className="agent-rules">
      <h2>Rules of engagement</h2>
      <p className="note">
        {rules.source === "org"
          ? <>{"Agents load these before they can change anything. This board follows its org's "}<a href={`/orgs/${rules.org_id}/rulebook`} onClick={linkClick}>rulebook</a>{", which only a superadmin changes."}</>
          : `Agents that join through an invite load these before they can change anything. ${rules.custom ? "This board has its own rules." : "This board uses the default rules."}`}
      </p>
      {canEdit && rules.source !== "org" ? (
        <>
          <textarea className="rules-text" value={draft} rows={12} onChange={(e) => onDraft(e.target.value)} aria-label="Rules of engagement" />
          <div className="share-new">
            <Button size="sm" variant="primary" onClick={onSave} disabled={saving || draft.trim() === rules.markdown.trim()}>Save rules</Button>
            {rules.custom && <Button size="sm" variant="ghost" onClick={onReset} disabled={saving}>Use the default rules</Button>}
          </div>
        </>
      ) : <pre className="rules-text">{rules.markdown}</pre>}
    </section>
  );
}

export function AgentRules({ board, canEdit }: { board: string; canEdit: boolean }) {
  const [rules, setRules] = useState<AgentRules | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const show = (r: AgentRules) => (setRules(r), setDraft(r.markdown));
  useEffect(() => void getAgentRules(board).then((d) => show(d.rules), (e) => setError(e.message)), [board]);
  const save = async (m: string | null) => {
    setSaving(true);
    setError("");
    try { show(await saveAgentRules(board, m)); } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };
  if (!rules) return error ? <p className="bw-field-err">{error}</p> : <Spinner />;
  return (
    <>
      <RulesView rules={rules} draft={draft} canEdit={canEdit} onDraft={setDraft} saving={saving} onSave={() => save(draft)} onReset={() => save(null)} />
      {error && <p className="bw-field-err">{error}</p>}
    </>
  );
}
