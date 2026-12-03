// S-28 routes: the push key, a browser's push subscription, and which events notify you.
import { body, err, json } from "../http";
import { NOTIFY_KINDS, type NotifyKind, prefsOf, setPrefs } from "../notifications";
import { pushHostAllowed, subscribe, unsubscribe, vapidKeys } from "../push";
import type { Principal } from "../tokens";

const userOnly = (p: Principal) => (p.kind === "user" ? null : err(403, "people manage their own notifications"));

export async function key() {
  return json({ public_key: (await vapidKeys()).publicKey });
}

export async function add(req: Request, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const s = await body<{ endpoint?: string; keys?: { p256dh?: string; auth?: string } }>(req);
  const endpoint = String(s.endpoint ?? ""), p256dh = String(s.keys?.p256dh ?? ""), auth = String(s.keys?.auth ?? "");
  if (!pushHostAllowed(endpoint)) return err(400, "that is not a known push service");
  if (!/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,32}$/.test(auth)) return err(400, "keys.p256dh and keys.auth are base64url");
  await subscribe(p.userId, { endpoint, p256dh, auth });
  return json({ subscribed: true }, 201);
}

export async function remove(req: Request, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  await unsubscribe(p.userId, String((await body<{ endpoint?: string }>(req)).endpoint ?? ""));
  return json({ subscribed: false });
}

export async function getSettings(p: Principal) {
  return userOnly(p) ?? json({ notify: await prefsOf(p.userId), kinds: NOTIFY_KINDS });
}

export async function putSettings(req: Request, p: Principal) {
  const no = userOnly(p);
  if (no) return no;
  const { notify } = await body<{ notify?: Partial<Record<NotifyKind, boolean>> }>(req);
  if (!notify || typeof notify !== "object") return err(400, "send { notify: { mention, question, message, completed } }");
  return json({ notify: await setPrefs(p.userId, notify), kinds: NOTIFY_KINDS });
}
