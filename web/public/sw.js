// Boardwork's service worker (S-28): shows web push notifications and opens their page on click.
self.addEventListener("push", (event) => {
  let n = {};
  try { n = event.data ? event.data.json() : {}; } catch { n = { title: "Boardwork", body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(n.title || "Boardwork", {
    body: n.body || "",
    icon: "/favicon.png",
    tag: n.id ? `bw-${n.id}` : undefined,
    data: { url: n.url || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const same = tabs.find((t) => t.url === url) || tabs.find((t) => new URL(t.url).origin === self.location.origin);
    if (same) { await same.focus(); if (same.url !== url && "navigate" in same) await same.navigate(url); return; }
    await self.clients.openWindow(url);
  })());
});
