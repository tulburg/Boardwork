// The blank app page. Later specs replace this with the dashboard and the board.
export function App() {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, background: "#f6f6f4", color: "#18181b" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <img src="/favicon.png" alt="" width={32} height={32} />
        <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>Boardwork</h1>
      </div>
    </main>
  );
}
