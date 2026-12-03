// Calls to the Boardwork server. In development web/dev.ts proxies /api to it, so the browser's
// sign-in cookie goes along on the same origin.
import type { LinkPreview } from "@boardwork/ui";

export async function unfurlLink(url: string): Promise<LinkPreview | null> {
  const r = await fetch(`/api/unfurl?url=${encodeURIComponent(url)}`, { credentials: "same-origin" }).catch(() => null);
  return r?.ok ? ((await r.json()) as LinkPreview) : null;
}
