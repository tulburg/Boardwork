// Orgs (S-23): the orgs you belong to, and an org's people, roles, status and groups.
import { Avatar, Button, Empty, Input, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import {
  type Me, type OrgDetail, type OrgMember, type OrgRole, type OrgStatus, type OrgSummary, type Permission,
  createOrg, createOrgGroup, getOrg, getOrgs, inviteToOrg, removeOrgMember, updateOrgMember,
} from "../api";
import { linkClick, navigate } from "../nav";
import { Topbar } from "./Topbar";

export const ROLE_NAME: Record<OrgRole, string> = { superadmin: "Superadmin", admin: "Admin", member: "Member", guest: "Guest" };
const ROLES: OrgRole[] = ["superadmin", "admin", "member", "guest"];
const STATUS_NAME: Record<OrgStatus, string> = { active: "Active", suspended: "Suspended", blocked: "Blocked" };

export function OrgListView({ orgs, onCreate }: { orgs: OrgSummary[]; onCreate: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main className="dash orgs">
      <div className="dash-head"><h1>Orgs</h1>{orgs.length > 0 && <span className="bw-mono count">{orgs.length}</span>}</div>
      <p className="note">An org owns its boards, people and groups. Its superadmins give out roles.</p>
      {orgs.length === 0 ? <Empty title="You are not in an org yet">Start one, or ask an org's admin to invite you.</Empty> : (
        <ul className="org-list">
          {orgs.map((o) => (
            <li key={o.id} data-org={o.id}>
              <a href={`/orgs/${o.id}`} onClick={linkClick}>
                <span className="t">{o.name}</span>
                <span className="note">{`${ROLE_NAME[o.role]}${o.status !== "active" ? `, ${STATUS_NAME[o.status].toLowerCase()}` : ""}`}</span>
                <span className="sp" />
                <span className="bw-mono note">{`${o.members} people, ${o.boards} boards`}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <form className="org-new" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await onCreate(name.trim()); setName(""); } finally { setBusy(false); } }}>
        <Input placeholder="New org name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New org name" />
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Start an org</Button>
      </form>
    </main>
  );
}

export function OrgsPage({ me }: { me: Me }) {
  const [orgs, setOrgs] = useState<OrgSummary[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => void getOrgs().then(setOrgs, (e) => setError(e.message)), []);
  return (
    <div className="app">
      <Topbar me={me} />
      {!orgs ? (error ? <Empty title="Could not load your orgs">{error}</Empty> : <Spinner />) : (
        <OrgListView orgs={orgs} onCreate={async (name) => {
          setError("");
          try { const o = await createOrg(name); navigate(`/orgs/${o.id}`); } catch (e) { setError((e as Error).message); }
        }} />
      )}
      {orgs && error && <p className="bw-field-err">{error}</p>}
    </div>
  );
}

type Actions = {
  onRole: (m: OrgMember, r: OrgRole) => void; onStatus: (m: OrgMember, s: OrgStatus) => void; onRemove: (m: OrgMember) => void;
};

export function OrgMembersView({ detail, me, ...a }: { detail: OrgDetail; me: string } & Actions) {
  const manage = detail.permissions.includes("members.manage");
  const roles = detail.permissions.includes("roles.manage");
  // An admin manages members and guests; only a superadmin touches admins and superadmins.
  const reach = (m: OrgMember) => manage && m.id !== me && (roles || (m.role !== "admin" && m.role !== "superadmin"));
  return (
    <ul className="member-list org-members">
      {detail.members.map((m) => (
        <li key={m.id} data-member={m.login} data-status={m.status}>
          <Avatar name={m.name ?? m.login} src={m.avatar_url} size={24} />
          <span className="who">{m.name ?? m.login}<span className="login">@{m.login}</span></span>
          {m.status !== "active" && <span className="status-tag" data-status={m.status}>{STATUS_NAME[m.status]}</span>}
          {reach(m) ? (
            <select className="role-pick" value={m.role} aria-label={`Role of ${m.login}`} onChange={(e) => a.onRole(m, e.target.value as OrgRole)}>
              {ROLES.filter((r) => roles || (r !== "admin" && r !== "superadmin")).map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}
            </select>
          ) : <span className="role">{ROLE_NAME[m.role]}</span>}
          {reach(m) && (
            <span className="member-actions">
              {m.status === "active" && <Button size="sm" variant="ghost" onClick={() => a.onStatus(m, "suspended")}>Suspend</Button>}
              {m.status !== "active" && <Button size="sm" variant="ghost" onClick={() => a.onStatus(m, "active")}>{m.status === "blocked" ? "Unblock" : "Restore"}</Button>}
              {m.status !== "blocked" && <Button size="sm" variant="ghost" onClick={() => a.onStatus(m, "blocked")}>Block</Button>}
              <Button size="sm" variant="ghost" onClick={() => a.onRemove(m)}>Remove</Button>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function RolesTable({ roles, names }: { roles: Record<OrgRole, Permission[]>; names: Record<Permission, string> }) {
  const perms = Object.keys(names) as Permission[];
  return (
    <table className="roles-table">
      <thead><tr><th>Permission</th>{ROLES.map((r) => <th key={r}>{ROLE_NAME[r]}</th>)}</tr></thead>
      <tbody>
        {perms.map((p) => (
          <tr key={p}><td>{names[p]}</td>{ROLES.map((r) => <td key={r} data-on={roles[r].includes(p)}>{roles[r].includes(p) ? "Yes" : ""}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

function OrgInvite({ detail, onInvite }: { detail: OrgDetail; onInvite: (login: string, role: OrgRole) => Promise<void> }) {
  const [login, setLogin] = useState("");
  const [role, setRole] = useState<OrgRole>("member");
  const [busy, setBusy] = useState(false);
  const roles = detail.permissions.includes("roles.manage");
  return (
    <form className="invite-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await onInvite(login.trim().replace(/^@/, ""), role); setLogin(""); } finally { setBusy(false); } }}>
      <Input placeholder="GitHub login" value={login} onChange={(e) => setLogin(e.target.value)} aria-label="Login to invite" />
      <select className="role-pick" value={role} onChange={(e) => setRole(e.target.value as OrgRole)} aria-label="Role">
        {ROLES.filter((r) => roles || (r !== "admin" && r !== "superadmin")).map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}
      </select>
      <Button type="submit" disabled={busy || !login.trim()}>Invite</Button>
    </form>
  );
}

function OrgGroups({ detail, onCreate }: { detail: OrgDetail; onCreate: (name: string, logins: string[]) => Promise<void> }) {
  const [name, setName] = useState("");
  const [logins, setLogins] = useState("");
  const [busy, setBusy] = useState(false);
  const manage = detail.permissions.includes("members.manage");
  return (
    <section>
      <h2>Groups</h2>
      <p className="note">Invite a group to a board to give everyone in it the same role there at once.</p>
      {detail.groups.length === 0 ? <p className="note">No groups yet.</p> : (
        <ul className="group-list">
          {detail.groups.map((g) => <li key={g.id} data-group={g.id}><span className="t">{g.name}</span><span className="note">{g.members.map((l) => `@${l}`).join(", ") || "No one yet"}</span></li>)}
        </ul>
      )}
      {manage && (
        <form className="invite-form" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true);
          try { await onCreate(name.trim(), logins.split(/[\s,]+/).map((l) => l.replace(/^@/, "")).filter(Boolean)); setName(""); setLogins(""); } finally { setBusy(false); }
        }}>
          <Input placeholder="Group name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Group name" />
          <Input placeholder="Logins, separated by commas" value={logins} onChange={(e) => setLogins(e.target.value)} aria-label="Group members" />
          <Button type="submit" disabled={busy || !name.trim()}>Make group</Button>
        </form>
      )}
    </section>
  );
}

export function OrgPage({ me, id }: { me: Me; id: string }) {
  const [detail, setDetail] = useState<OrgDetail | null>(null);
  const [error, setError] = useState("");
  const [loadErr, setLoadErr] = useState("");
  const reload = () => getOrg(id).then(setDetail, (e) => setLoadErr(e.message));
  useEffect(() => void reload(), [id]);
  const run = async (f: () => Promise<unknown>) => {
    setError("");
    try { await f(); await reload(); } catch (e) { setError((e as Error).message); }
  };
  if (!detail) return <div className="app"><Topbar me={me} />{loadErr ? <Empty title="No such org">{loadErr}</Empty> : <Spinner />}</div>;
  const manage = detail.permissions.includes("members.manage");
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="dash org-page">
        <p className="crumbs"><a className="crumb" href="/orgs" onClick={linkClick}>Orgs</a></p>
        <div className="dash-head">
          <h1>{detail.org.name}</h1>
          <span className="note">{`You are ${ROLE_NAME[detail.role].toLowerCase()}`}</span>
          <span className="sp" />
          <a className="bw-btn sm" href={`/orgs/${id}/rulebook`} onClick={linkClick}>Rulebook</a>
        </div>
        <section>
          <h2>People</h2>
          <p className="note">Suspending pauses someone's access to the org's boards, ends their live connections and revokes their agents' tokens. Blocking does the same and keeps them out until unblocked.</p>
          <OrgMembersView detail={detail} me={me.id}
            onRole={(m, r) => run(() => updateOrgMember(id, m.id, { role: r }))}
            onStatus={(m, s) => run(() => updateOrgMember(id, m.id, { status: s }))}
            onRemove={(m) => run(() => removeOrgMember(id, m.id))} />
          {manage ? <OrgInvite detail={detail} onInvite={(l, r) => run(() => inviteToOrg(id, l, r))} /> : <p className="note">Admins and superadmins invite people.</p>}
          {error && <p className="bw-field-err">{error}</p>}
        </section>
        <OrgGroups detail={detail} onCreate={(n, l) => run(() => createOrgGroup(id, n, l))} />
        <section>
          <h2>Roles</h2>
          <RolesTable roles={detail.roles} names={detail.permission_names} />
        </section>
      </main>
    </div>
  );
}
