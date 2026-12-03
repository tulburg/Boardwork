// The org rulebook (S-24): rules of engagement, restricted areas, what agents may do, the modes new
// boards start in, who creates sessions, and commit and pull request rules. Superadmins edit it;
// everyone else in the org reads it.
import { Button, Checkbox, Empty, Input, Segmented, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type AgentOp, type Area, type Group, type Me, type Rulebook, type RulebookState, type SessionCreators, getOrg, getRulebook, saveRulebook } from "../api";
import { linkClick } from "../nav";
import { Topbar } from "./Topbar";

type Props = { state: RulebookState; draft: Rulebook; groups: Group[]; onDraft: (r: Rulebook) => void };

function Engagement({ draft, onDraft, edit }: { draft: Rulebook; onDraft: (r: Rulebook) => void; edit: boolean }) {
  return (
    <section>
      <h2>Rules of engagement</h2>
      <p className="note">Every agent on the org's boards loads these before it can change anything.</p>
      {edit ? <textarea className="rules-text" rows={12} value={draft.engagement} aria-label="Rules of engagement" onChange={(e) => onDraft({ ...draft, engagement: e.target.value })} />
        : <pre className="rules-text">{draft.engagement}</pre>}
    </section>
  );
}

export function AreasEditor({ draft, groups, onDraft, edit }: { draft: Rulebook; groups: Group[]; onDraft: (r: Rulebook) => void; edit: boolean }) {
  const set = (i: number, a: Partial<Area>) => onDraft({ ...draft, areas: draft.areas.map((x, j) => (j === i ? { ...x, ...a } : x)) });
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name ?? id;
  return (
    <section>
      <h2>Restricted areas</h2>
      <p className="note">Parts of the work only some groups may start boards for or work sessions in, such as financial infrastructure. An area with no groups is open to everyone. The same holds for their agents.</p>
      {draft.areas.length === 0 && <p className="note">No restricted areas.</p>}
      <ul className="area-list">
        {draft.areas.map((a, i) => (
          <li key={a.id ?? `new-${i}`} data-area={a.name}>
            {edit ? (
              <>
                <div className="area-row">
                  <Input value={a.name} placeholder="Area name" aria-label="Area name" onChange={(e) => set(i, { name: e.target.value })} />
                  <Button size="sm" variant="ghost" onClick={() => onDraft({ ...draft, areas: draft.areas.filter((_, j) => j !== i) })}>Remove</Button>
                </div>
                <Input value={a.description} placeholder="What it covers" aria-label="Area description" onChange={(e) => set(i, { description: e.target.value })} />
                <div className="area-groups">
                  {groups.length === 0 ? <span className="note">Make groups on the org page to restrict areas to them.</span> : groups.map((g) => {
                    const on = a.groups.includes(g.id);
                    return (
                      <button key={g.id} type="button" className="area-group" aria-pressed={on} onClick={() => set(i, { groups: on ? a.groups.filter((x) => x !== g.id) : [...a.groups, g.id] })}>
                        <Checkbox checked={on} />{g.name}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <span className="t">{a.name}</span>
                {a.description && <span className="note">{a.description}</span>}
                <span className="note">{a.groups.length ? `Only ${a.groups.map(groupName).join(", ")}` : "Open to everyone"}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      {edit && <Button size="sm" onClick={() => onDraft({ ...draft, areas: [...draft.areas, { name: "", description: "", groups: [] }] })}>Add an area</Button>}
    </section>
  );
}

export function AgentOpsEditor({ draft, ops, onDraft, edit }: { draft: Rulebook; ops: Record<AgentOp, string>; onDraft: (r: Rulebook) => void; edit: boolean }) {
  return (
    <section>
      <h2>What agents may do</h2>
      <ul className="ops-list">
        {(Object.keys(ops) as AgentOp[]).map((k) => (
          <li key={k} data-op={k}>
            <button type="button" disabled={!edit} aria-pressed={draft.agents[k]} onClick={() => onDraft({ ...draft, agents: { ...draft.agents, [k]: !draft.agents[k] } })}>
              <Checkbox checked={draft.agents[k]} />{ops[k]}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Defaults({ state, draft, onDraft, edit }: { state: RulebookState; draft: Rulebook; onDraft: (r: Rulebook) => void; edit: boolean }) {
  const creators = state.session_creators;
  return (
    <section>
      <h2>Boards and sessions</h2>
      <div className="rule-row">
        <span>New boards build with</span>
        {edit ? <Segmented options={[{ id: "approval", label: "Approval" }, { id: "auto", label: "Auto" }]} value={draft.defaults.build_mode} onChange={(v) => onDraft({ ...draft, defaults: { ...draft.defaults, build_mode: v } })} />
          : <strong>{draft.defaults.build_mode === "auto" ? "Auto" : "Approval"}</strong>}
      </div>
      <div className="rule-row">
        <span>New boards start in</span>
        {edit ? <Segmented options={[{ id: "design", label: "Design" }, { id: "review", label: "Review" }, { id: "build", label: "Build" }]} value={draft.defaults.board_mode} onChange={(v) => onDraft({ ...draft, defaults: { ...draft.defaults, board_mode: v } })} />
          : <strong>{draft.defaults.board_mode[0]!.toUpperCase() + draft.defaults.board_mode.slice(1)}</strong>}
      </div>
      <div className="rule-row">
        <span>Who creates sessions</span>
        {edit ? (
          <select className="role-pick" value={draft.sessions.create} aria-label="Who creates sessions" onChange={(e) => onDraft({ ...draft, sessions: { create: e.target.value as SessionCreators } })}>
            {(Object.keys(creators) as SessionCreators[]).map((k) => <option key={k} value={k}>{creators[k]}</option>)}
          </select>
        ) : <strong>{creators[draft.sessions.create]}</strong>}
      </div>
    </section>
  );
}

function Git({ draft, onDraft, edit }: { draft: Rulebook; onDraft: (r: Rulebook) => void; edit: boolean }) {
  const g = draft.git;
  const set = (x: Partial<Rulebook["git"]>) => onDraft({ ...draft, git: { ...g, ...x } });
  return (
    <section>
      <h2>Commits and pull requests</h2>
      <div className="rule-row">
        <span>Branch names start with</span>
        {edit ? <Input value={g.branch_prefix} aria-label="Branch prefix" onChange={(e) => set({ branch_prefix: e.target.value })} /> : <code>{g.branch_prefix || "anything"}</code>}
      </div>
      <h3>Commits</h3>
      {edit ? <textarea className="rules-text" rows={4} value={g.commits} aria-label="Commit rules" onChange={(e) => set({ commits: e.target.value })} /> : <p>{g.commits || "No commit rules."}</p>}
      <h3>Pull requests</h3>
      {edit ? <textarea className="rules-text" rows={4} value={g.pull_requests} aria-label="Pull request rules" onChange={(e) => set({ pull_requests: e.target.value })} /> : <p>{g.pull_requests || "No pull request rules."}</p>}
    </section>
  );
}

export function RulebookView({ state, draft, groups, onDraft }: Props) {
  const edit = state.can_edit;
  return (
    <>
      <Engagement draft={draft} onDraft={onDraft} edit={edit} />
      <AreasEditor draft={draft} groups={groups} onDraft={onDraft} edit={edit} />
      <AgentOpsEditor draft={draft} ops={state.agent_ops} onDraft={onDraft} edit={edit} />
      <Defaults state={state} draft={draft} onDraft={onDraft} edit={edit} />
      <Git draft={draft} onDraft={onDraft} edit={edit} />
    </>
  );
}

export function RulebookPage({ me, id }: { me: Me; id: string }) {
  const [state, setState] = useState<RulebookState | null>(null);
  const [draft, setDraft] = useState<Rulebook | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const show = (s: RulebookState) => (setState(s), setDraft(s.rulebook));
  useEffect(() => {
    getRulebook(id).then(show, (e) => setError(e.message));
    getOrg(id).then((o) => (setGroups(o.groups), setName(o.org.name)), () => {});
  }, [id]);
  if (!state || !draft) return <div className="app"><Topbar me={me} />{error ? <Empty title="No such org">{error}</Empty> : <Spinner />}</div>;
  const changed = JSON.stringify(draft) !== JSON.stringify(state.rulebook);
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="dash org-page rulebook">
        <p className="crumbs"><a className="crumb" href="/orgs" onClick={linkClick}>Orgs</a> / <a className="crumb" href={`/orgs/${id}`} onClick={linkClick}>{name || "Org"}</a></p>
        <div className="dash-head">
          <h1>Rulebook</h1>
          <span className="note">{state.version ? `Version ${state.version}, by @${state.updated_by}` : "The default rules"}</span>
        </div>
        <p className="note">{state.can_edit ? "Every board in the org follows these rules, and so does every agent working on them." : "Every board in the org follows these rules. Only a superadmin changes them."}</p>
        <RulebookView state={state} draft={draft} groups={groups} onDraft={setDraft} />
        {state.can_edit && (
          <div className="rulebook-save">
            <Button variant="primary" disabled={!changed || saving} onClick={async () => {
              setSaving(true); setError("");
              try { show(await saveRulebook(id, draft)); } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
            }}>Save rulebook</Button>
            {changed && <Button variant="ghost" onClick={() => setDraft(state.rulebook)}>Discard changes</Button>}
            {error && <p className="bw-field-err">{error}</p>}
          </div>
        )}
      </main>
    </div>
  );
}
