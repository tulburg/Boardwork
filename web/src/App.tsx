// The app page. Later specs replace this with the dashboard, the board and the session page.
import { appLink, inDesktop, route } from "./desktop";
import { Reference } from "./Reference";

export function App({ path = globalThis.location?.pathname ?? "/" }: { path?: string }) {
  if (path === "/ui" || path === "/ui/") return <Reference />;
  const r = route(path);
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, background: "#f6f6f4", color: "#18181b" }}>
      <div style={{ display: "grid", justifyItems: "center", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <img src="/favicon.png" alt="" width={32} height={32} />
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>Boardwork</h1>
        </div>
        {r && <p style={{ margin: 0 }} data-route={`${r.kind}/${r.id}`}>{r.kind === "board" ? "Board" : "Session"} {r.id}</p>}
        {r && !inDesktop() && <a href={appLink(r.kind, r.id)} style={{ color: "#18181b" }}>Open in the desktop app</a>}
      </div>
    </main>
  );
}
