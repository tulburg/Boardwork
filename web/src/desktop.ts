import { navigate } from "./nav";

// The desktop bridge (S-4). Inside the Tauri shell these calls go to the native app; in a
// browser they fall back to a new tab and the browser's own notifications.
type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function tauriInvoke(): Invoke | undefined {
  const t = (globalThis as { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__;
  return t?.core?.invoke;
}

export function inDesktop(): boolean {
  return tauriInvoke() !== undefined;
}

// Artifacts open in their own window: a native window in the desktop app, a new tab otherwise.
export async function openArtifact(url: string, title?: string): Promise<void> {
  const invoke = tauriInvoke();
  if (invoke) {
    await invoke("open_artifact", { url, title });
    return;
  }
  globalThis.open?.(url, "_blank", "noopener");
}

// System notifications in the desktop app; the browser Notification API otherwise. A click on the
// notification opens url, an app path such as /session/<id>.
export async function notify(title: string, body: string, url?: string): Promise<void> {
  const invoke = tauriInvoke();
  if (invoke) {
    await invoke("notify", url ? { title, body, url } : { title, body });
    return;
  }
  const N = (globalThis as { Notification?: typeof Notification }).Notification;
  if (!N) return;
  if (N.permission === "default") await N.requestPermission();
  if (N.permission !== "granted") return;
  const n = new N(title, { body });
  if (url?.startsWith("/") && !url.startsWith("//")) n.onclick = () => { globalThis.focus?.(); navigate(url); n.close(); };
}

// The boardwork:// link that opens a board, a session or a session share link in the desktop app.
export function appLink(kind: "board" | "session" | "share", id: string): string {
  return `boardwork://${kind}/${encodeURIComponent(id)}`;
}

// Reads /board/<id> and /session/<id> from a path.
export function route(path: string): { kind: "board" | "session"; id: string } | null {
  const m = /^\/(board|session)\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  return m ? { kind: m[1] as "board" | "session", id: m[2]! } : null;
}
