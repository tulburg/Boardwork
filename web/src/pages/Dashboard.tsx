// The dashboard (S-7): every board the user belongs to, with its members and a badge for blocked
// sessions that updates live, and a way to start a new board.
import { AvatarStack, Badge, Button, Empty, Pill, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type BoardSummary, type Me, type Watched, getBoard, getBoards, getWorkspace } from "../api";
import { linkClick, navigate } from "../nav";
import { realtime } from "../realtime";
import { Topbar } from "./Topbar";

function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} d ago` : new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function BoardCard({ board, now }: { board: BoardSummary; now?: number }) {
  const people = board.members.map((m) => ({ id: m.id, name: m.name ?? m.login, src: m.avatar_url }));
  return (
    <a className="dash-card" href={`/board/${board.id}`} onClick={linkClick} data-board={board.id} data-blocked={board.blocked}>
      <div className="dash-card-head">
        <h2>{board.title}</h2>
        <Badge count={board.blocked} label={board.blocked === 1 ? "blocked session" : "blocked sessions"} />
      </div>
      <div className="dash-card-meta">
        <span className="bw-mono">{board.sessions} {board.sessions === 1 ? "session" : "sessions"}</span>
        {board.blocked > 0 && <span className="blocked">{board.blocked} blocked</span>}
        {board.role === "watcher" && <span>Watching</span>}
        <span className="sp" />
        <span>{ago(board.updated_at, now)}</span>
      </div>
      <AvatarStack people={people} />
    </a>
  );
}

// The user's workspace (S-19): the sessions they watch.
export function Workspace({ sessions }: { sessions: Watched[] }) {
  if (!sessions.length) return null;
  return (
    <section className="workspace">
      <div className="dash-head"><h2>Watching</h2><span className="bw-mono count">{sessions.length}</span></div>
      <ul>
        {sessions.map((s) => (
          <li key={s.id} data-session={s.id}>
            <a href={`/session/${s.id}`} onClick={linkClick}>
              <Pill state={s.state} />
              <span className="t">{s.title}</span>
              <span className="b">{s.board_title}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DashboardView({ me, boards, now, watching = [] }: { me: Me | null; boards: BoardSummary[] | null; now?: number; watching?: Watched[] }) {
  return (
    <div className="app">
      <Topbar me={me}>
        <Button variant="primary" size="sm" onClick={() => navigate("/new")}>New board</Button>
      </Topbar>
      <main className="dash">
        <Workspace sessions={watching} />
        <div className="dash-head">
          <h1>Boards</h1>
          {boards && boards.length > 0 && <span className="bw-mono count">{boards.length}</span>}
        </div>
        {!boards ? (
          <div className="dash-loading"><Spinner /> Loading boards</div>
        ) : boards.length === 0 ? (
          <Empty title="No boards yet">
            Start one from a brief, or open a board someone shares with you.
            <span style={{ display: "block", marginTop: 16 }}><Button variant="primary" onClick={() => navigate("/new")}>New board</Button></span>
          </Empty>
        ) : (
          <div className="dash-grid">{boards.map((b) => <BoardCard key={b.id} board={b} now={now} />)}</div>
        )}
      </main>
    </div>
  );
}

export function Dashboard({ me }: { me: Me }) {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [error, setError] = useState("");
  const [watching, setWatching] = useState<Watched[]>([]);

  useEffect(() => {
    getBoards().then(setBoards, (e) => setError(String(e.message)));
    getWorkspace().then(setWatching, () => {});
  }, []);

  // Each board's room: a session changing state refreshes that board's card.
  const ids = boards?.map((b) => b.id).join(",") ?? "";
  useEffect(() => {
    if (!ids) return;
    const rt = realtime((e) => {
      if ((e.type === "session.watchers" && e.actor === me.id) || e.type === "session.state") getWorkspace().then(setWatching, () => {});
      if (e.type !== "session.state" || !e.room.startsWith("board:")) return;
      const id = e.room.slice(6);
      getBoard(id).then((b) => setBoards((bs) => bs?.map((x) => (x.id === id ? b : x)) ?? bs), () => {});
    });
    for (const id of ids.split(",")) rt.join(`board:${id}`);
    return () => rt.close();
  }, [ids]);

  if (error) return <div className="app"><Topbar me={me} /><Empty title="Could not load your boards">{error}</Empty></div>;
  return <DashboardView me={me} boards={boards} watching={watching} />;
}
