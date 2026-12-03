// The web app's routes: the dashboard (S-7), a new board, sign-in, the design system reference, and
// the board and session pages (built by later specs).
import { Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { ApiError, type Me, getMe } from "./api";
import { appLink, inDesktop, route } from "./desktop";
import { onNavigate } from "./nav";
import { Dashboard } from "./pages/Dashboard";
import { NewBoard } from "./pages/NewBoard";
import { SignIn } from "./pages/SignIn";
import { Topbar } from "./pages/Topbar";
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
function useMe(): Me | null | undefined {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    getMe().then(setMe, (e) => setMe(e instanceof ApiError && e.status === 401 ? null : null));
  }, []);
  return me;
}

export function App({ path: fixed }: { path?: string }) {
  const path = usePath(fixed);
  const me = useMe();
  if (path === "/ui" || path === "/ui/") return <Reference />;
  const r = route(path);
  if (r) return <Placeholder kind={r.kind} id={r.id} me={me} />;
  if (me === undefined) return <div className="app-loading"><Spinner size={16} /></div>;
  if (me === null || path === "/signin") return <SignIn />;
  if (path === "/new") return <NewBoard me={me} />;
  return <Dashboard me={me} />;
}

// Board and session pages until S-15 and the session specs build them.
function Placeholder({ kind, id, me }: { kind: "board" | "session"; id: string; me?: Me | null }) {
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="placeholder">
        <p data-route={`${kind}/${id}`}>{kind === "board" ? "Board" : "Session"} {id}</p>
        {!inDesktop() && <a href={appLink(kind, id)}>Open in the desktop app</a>}
      </main>
    </div>
  );
}
