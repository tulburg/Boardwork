// Browser push (S-28): registers the service worker and subscribes this browser with the server's
// VAPID key. The desktop app shows notifications natively instead (see useDesktopNotifications).
import { deletePushSubscription, getPushKey, savePushSubscription } from "./api";

export type PushState = "unsupported" | "denied" | "on" | "off";

const supported = () => typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof globalThis.PushManager !== "undefined" && typeof Notification !== "undefined";

export async function pushState(): Promise<PushState> {
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ? "on" : "off";
}

export const keyBytes = (b64u: string) => {
  const s = atob(b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export async function enablePush(): Promise<PushState> {
  if (!supported()) return "unsupported";
  if ((await Notification.requestPermission()) !== "granted") return "denied";
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(await getPushKey()) }));
  await savePushSubscription(sub.toJSON());
  return "on";
}

export async function disablePush(): Promise<PushState> {
  const reg = supported() ? await navigator.serviceWorker.getRegistration("/") : undefined;
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await deletePushSubscription(sub.endpoint).catch(() => {}); await sub.unsubscribe(); }
  return supported() ? "off" : "unsupported";
}
