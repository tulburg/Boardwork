// The browser's realtime connection (S-2's socket, signed in by cookie). Joins rooms, hands each
// event to the listener and reconnects with backoff, rejoining its rooms.
export type RealtimeEvent = { op: "event"; id: string; room: string; type: string; actor: string; data: any; at: string };

export function realtime(onEvent: (e: RealtimeEvent) => void) {
  const rooms = new Set<string>();
  let ws: WebSocket | null = null;
  let retry = 0;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function open() {
    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
    ws = new WebSocket(url, ["boardwork"]);
    ws.onopen = () => {
      retry = 0;
      for (const r of rooms) ws!.send(JSON.stringify({ op: "join", room: r }));
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.op === "event") onEvent(msg);
    };
    ws.onclose = () => {
      if (closed) return;
      timer = setTimeout(open, Math.min(10_000, 500 * 2 ** retry++));
    };
  }
  open();

  return {
    join(room: string) {
      if (rooms.has(room)) return;
      rooms.add(room);
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: "join", room }));
    },
    leave(room: string) {
      if (!rooms.delete(room)) return;
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: "leave", room }));
    },
    close() {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    },
  };
}
