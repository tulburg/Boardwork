// Notification settings (S-28): which events notify you, and push in this browser. In the desktop
// app notifications are system notifications, so there is nothing to turn on there.
import { Button, Spinner } from "@boardwork/ui";
import { useEffect, useState } from "react";
import { type Me, type NotifyKind, getNotifySettings, saveNotifySettings } from "../api";
import { inDesktop, notify } from "../desktop";
import { realtime } from "../realtime";
import { disablePush, enablePush, type PushState, pushState } from "../push";
import { Topbar } from "./Topbar";

export const KINDS: { id: NotifyKind; label: string; hint: string }[] = [
  { id: "question", label: "A session is blocked on a question for you", hint: "Questions to you as the author, as the board's owner, or to a session's watchers." },
  { id: "mention", label: "Someone mentions you", hint: "@ mentions in a session's chat." },
  { id: "message", label: "A message on a session you watch", hint: "Chat, and messages to and from the session's agent." },
  { id: "completed", label: "A session you watch completes", hint: "" },
  { id: "agent", label: "An agent asks to join through your invite link", hint: "You approve or deny each one." },
];

const PUSH_TEXT: Record<PushState, string> = {
  on: "Push is on in this browser.",
  off: "Push is off in this browser. Turn it on to hear about these while Boardwork is closed.",
  denied: "This browser blocks Boardwork's notifications. Allow them in the site settings to turn push on.",
  unsupported: "This browser does not support push notifications.",
};

export function SettingsView({ prefs, push, desktop, onToggle, onPush }: { prefs: Record<NotifyKind, boolean>; push: PushState | null; desktop: boolean; onToggle: (k: NotifyKind, on: boolean) => void; onPush: (on: boolean) => void }) {
  return (
    <main className="settings-page">
      <h1>Notifications</h1>
      <section>
        <h2>Notify me when</h2>
        <ul className="notify-kinds">
          {KINDS.map((k) => (
            <li key={k.id}>
              <label>
                <input type="checkbox" checked={prefs[k.id]} onChange={(e) => onToggle(k.id, e.target.checked)} data-kind={k.id} />
                <span><span className="l">{k.label}</span>{k.hint && <span className="h">{k.hint}</span>}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>{desktop ? "Desktop app" : "This browser"}</h2>
        {desktop ? <p className="note">The desktop app shows these as system notifications.</p> : push == null ? <Spinner /> : (
          <div className="push-row">
            <p className="note">{PUSH_TEXT[push]}</p>
            {push === "off" && <Button size="sm" variant="primary" onClick={() => onPush(true)}>Turn on push</Button>}
            {push === "on" && <Button size="sm" onClick={() => onPush(false)}>Turn off push</Button>}
          </div>
        )}
      </section>
    </main>
  );
}

export function NotificationSettings({ me }: { me: Me }) {
  const [prefs, setPrefs] = useState<Record<NotifyKind, boolean> | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    getNotifySettings().then(setPrefs, (e) => setError(e.message));
    if (!inDesktop()) pushState().then(setPush, () => setPush("unsupported"));
  }, []);
  return (
    <div className="app">
      <Topbar me={me} />
      {!prefs ? <div className="app-loading"><Spinner size={16} /></div> : (
        <SettingsView prefs={prefs} push={push} desktop={inDesktop()}
          onToggle={(k, on) => { setPrefs({ ...prefs, [k]: on }); saveNotifySettings({ [k]: on }).then(setPrefs, (e) => setError(e.message)); }}
          onPush={(on) => (setError(""), (on ? enablePush() : disablePush()).then(setPush, (e) => setError(e.message)))} />
      )}
      {error && <p className="bw-field-err settings-err">{error}</p>}
    </div>
  );
}

// A live notification as a system notification (the desktop bridge's notify).
export async function toSystemNotification(e: { type: string; data?: { title?: string; body?: string; url?: string } }) {
  if (e.type === "notification" && e.data?.title) await notify(e.data.title, e.data.body ?? "", e.data.url);
}

// In the desktop app, the user's live notifications become system notifications.
export function useDesktopNotifications(me: Me | null | undefined) {
  useEffect(() => {
    if (!me || !inDesktop()) return;
    const rt = realtime((e) => void toSystemNotification(e));
    rt.join(`user:${me.id}`);
    return () => rt.close();
  }, [me?.id]);
}
