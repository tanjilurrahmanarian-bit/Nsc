self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    const openWindows = await clients.matchAll({ type: "window", includeUncontrolled: true });
    const isViewingSite = openWindows.some((client) => client.visibilityState === "visible" && client.focused);
    if (isViewingSite) return;

    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() || "" }; }
    await self.registration.showNotification(data.title || "NSC Strangers", {
      body: data.body || "A new group message is waiting.",
      icon: "/logo.svg",
      badge: "/logo.svg",
      tag: "nsc-group-message",
      renotify: true,
      data: { url: data.url || "/" },
    });
  })());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin) && "focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target);
        return;
      }
    }
    await clients.openWindow(target);
  })());
});
