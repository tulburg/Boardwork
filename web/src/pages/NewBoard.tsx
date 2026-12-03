// A new board from a brief (S-8): the brief in the composer with its files and links, and the
// board's build setting. The board is private to its creator until they share it.
import { Composer } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type Area, type BuildMode, type Me, type OrgSummary, createBoard, getOrgs, getRulebook, toBriefAttachments, unfurlLink } from "../api";
import { navigate } from "../nav";
import { BuildModeChoice } from "./BuildMode";
import { Topbar } from "./Topbar";

export function NewBoard({ me }: { me: Me }) {
  const [mode, setMode] = useState<BuildMode>("approval");
  const [error, setError] = useState("");
  // S-23: a board can start in an org the user may start boards in, or stay personal.
  const [orgs, setOrgs] = useState<OrgSummary[]>([]);
  const [org, setOrg] = useState("");
  // S-24: the org's rulebook may set restricted areas; a board can be for one of them.
  const [areas, setAreas] = useState<Area[]>([]);
  const [area, setArea] = useState("");
  useEffect(() => {
    setArea("");
    setAreas([]);
    if (org) getRulebook(org).then((r) => { setAreas(r.rulebook.areas); setMode(r.rulebook.defaults.build_mode); }, () => {});
  }, [org]);
  useEffect(() => void getOrgs().then((os) => setOrgs(os.filter((o) => o.status === "active" && o.role !== "guest")), () => {}), []);
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="new-board">
        <h1>New board</h1>
        <p>Describe what this board is for, like an MVP, the next release or a bug hunt. Attach files, links to other boards and anything else the project needs.</p>
        {me.agent && <p className="note">{`The brief goes to ${me.agent.name}, your agent, which creates the board's sessions. When you edit the brief later, it revises them.`}</p>}
        <Composer
          surface="brief"
          unfurl={unfurlLink}
          autoFocus
          onSend={async (m) => {
            setError("");
            try {
              const b = await createBoard(m.markdown, { build_mode: mode, attachments: await toBriefAttachments(m.attachments), org_id: org || null, area: area || null });
              navigate(`/board/${b.id}`);
            } catch (e) {
              setError((e as Error).message);
              throw e;
            }
          }}
        />
        {error && <p className="bw-field-err">{error}</p>}
        <section className="new-board-settings">
          <h2>Build setting</h2>
          <BuildModeChoice value={mode} onChange={setMode} />
          {orgs.length > 0 && (
            <label className="org-pick">
              <span>Owned by</span>
              <select value={org} onChange={(e) => setOrg(e.target.value)} aria-label="Owned by">
                <option value="">Just me</option>
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>
          )}
          {areas.length > 0 && (
            <label className="org-pick">
              <span>Area</span>
              <select value={area} onChange={(e) => setArea(e.target.value)} aria-label="Area">
                <option value="">None</option>
                {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          <p className="note">{org ? "The board belongs to the org: only its people can be invited, and its admins can manage who is on it." : "The board is private: only you can see it until you share it."}</p>
        </section>
      </main>
    </div>
  );
}
