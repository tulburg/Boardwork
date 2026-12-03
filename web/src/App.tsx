// The web app's routes: the dashboard (S-7), a new board, sign-in, the design system reference, and
// the board and session pages.
import { NotificationSettings, useDesktopNotifications } from "./pages/NotificationSettings";
import { AgentRequestPage } from "./pages/AgentInvites";
import { OrgPage, OrgsPage } from "./pages/Orgs";
import { RulebookPage } from "./pages/Rulebook";
import { ArtifactsPage } from "./pages/Artifacts";
import { Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { ApiError, type Me, getMe } from "./api";
import { ConnectAgentPage } from "./pages/ConnectAgent";
import { realtime } from "./realtime";
import { navigate, onNavigate } from "./nav";
import { Dashboard } from "./pages/Dashboard";
import { BoardPage, type BoardTab, SessionRoute, sessionBoards } from "./pages/BoardPages";
import { NewBoard } from "./pages/NewBoard";
import { JoinPage } from "./pages/Sharing";
import type { SessionTab } from "./pages/Session";
import { SharePage } from "./pages/SessionSharing";
import { SignIn } from "./pages/SignIn";
import { Reference } from "./Reference";

function usePath(initial?: string) {
  const [path, setPath] = useState(initial ?? globalThis.location?.pathname ?? "/");
  useEffect(() => {
    if (initial) return;
    const update = () => setPath(location.pathname);
    addEventListener("popstate", update);
    const off = onNavigate(update);
    return () => (removeEventListener("popstate", update), off());
  }, [initial]);
  return path;
}

// undefined while loading, null when signed out.
function useMe(): [Me | null | undefined, (f: (m: Me) => Me) => void, boolean, (v: boolean) => void] {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  // S-30: true from the moment an agent pairs on the pairing step until the user moves on.
  const [justPaired, setJustPaired] = useState(false);
  useEffect(() => {
    getMe().then(setMe, (e) => setMe(e instanceof ApiError && e.status === 401 ? null : null));
  }, []);
  const id = me?.id;
  // S-30: pairing, unpairing and whether the agent is listening arrive on the user's own room.
  useEffect(() => {
    if (!id) return;
    const rt = realtime((e) => {
      if (e.type === "agent.paired") setMe((m) => {
        if (m && !m.agent) setJustPaired(true);
        return m && { ...m, agent: e.data.agent };
      });
      if (e.type === "agent.unpaired") setMe((m) => m && { ...m, agent: null });
      if (e.type === "agent.presence") setMe((m) => m && (m.agent ? { ...m, agent: { ...m.agent, listening: !!e.data.listening } } : m));
    });
    rt.join(`user:${id}`);
    return () => rt.close();
  }, [id]);
  const update = (f: (m: Me) => Me) => setMe((m) => (m ? f(m) : m));
  return [me, update, justPaired, setJustPaired];
}

// S-29: a signed-in user without a personal agent pairs one before the dashboard or a first brief.
export const needsAgent = (me: Me, path: string) => !me.agent && (path === "/" || path === "/new");

export function App({ path: fixed }: { path?: string }) {
  const path = usePath(fixed);
  const [me, setMe, justPaired, setJustPaired] = useMe();
  useDesktopNotifications(me);
  if (path === "/ui" || path === "/ui/") return <Reference />;
  const b = /^\/board\/([\w-]+)(?:\/(brief|settings))?\/?$/.exec(path);
  if (me === undefined) return <div className="app-loading"><Spinner size={16} /></div>;
  const join = /^\/join\/([\w-]+)\/?$/.exec(path);
  const share = /^\/share\/([\w-]+)\/?$/.exec(path);
  if (me === null || path === "/signin") return <SignIn back={join || share ? path : undefined} />;
  if (join) return <JoinPage me={me} token={join[1]!} />;
  if (share) return <SharePage me={me} token={share[1]!} />;
  const art = /^\/artifacts\/([\w-]+)(?:\/([\w-]+))?\/?$/.exec(path);
  if (art) return <ArtifactsPage id={art[1]!} artifact={art[2]} />;
  // D-21: a session opens in a sheet over its board; there is no session page.
  const sp = /^\/session\/([\w-]+)(?:\/(overview|timeline|spec|context|design|details|chat))?\/?$/.exec(path);
  if (sp) {
    const sheet = { id: sp[1]!, tab: (sp[2] as SessionTab | undefined) ?? "overview" };
    const known = sessionBoards.get(sheet.id);
    return known ? <BoardPage me={me} id={known} tab="board" sheet={sheet} /> : <SessionRoute me={me} id={sheet.id} tab={sheet.tab} />;
  }
  if (b) return <BoardPage me={me} id={b[1]!} tab={(b[2] as BoardTab) ?? "board"} />;
  const ar = /^\/agent-requests\/([\w-]+)\/?$/.exec(path);
  if (ar) return <AgentRequestPage me={me} id={ar[1]!} />;
  if (path === "/orgs" || path === "/orgs/") return <OrgsPage me={me} />;
  const rbk = /^\/orgs\/([\w-]+)\/rulebook\/?$/.exec(path);
  if (rbk) return <RulebookPage me={me} id={rbk[1]!} />;
  const org = /^\/orgs\/([\w-]+)\/?$/.exec(path);
  if (org) return <OrgPage me={me} id={org[1]!} />;
  // S-29: pairing a personal agent is the step after sign-in, before the first brief.
  const connect = <ConnectAgentPage me={me} onUnpaired={() => setMe((m) => ({ ...m, agent: null }))} onDone={() => { setJustPaired(false); navigate("/new"); }} />;
  if (path === "/connect-agent") return connect;
  if (needsAgent(me, path) || (justPaired && (path === "/" || path === "/new"))) return connect;
  if (path === "/new") return <NewBoard me={me} />;
  if (path === "/settings/notifications") return <NotificationSettings me={me} />;
  return <Dashboard me={me} />;
}
