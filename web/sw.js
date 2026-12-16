// Wallet watch notifications. The push carries no data: on each push this worker asks the server what changed for this
// browser (by its own push address) and shows it. Nothing else is cached or intercepted.
self.addEventListener('push', (e) => e.waitUntil((async () => {
  let notes = [];
  try {
    const sub = await self.registration.pushManager.getSubscription();
    const r = await fetch('/api/v1/notes', { method: 'POST', body: JSON.stringify({ endpoint: sub?.endpoint }) });
    notes = (await r.json()).notes || [];
  } catch { /* still show something: a push that shows nothing gets the permission revoked */ }
  const [n, ...rest] = notes.length ? notes : [{ title: 'A wallet you watch changed', body: 'Open it to see what moved.', url: '/' }];
  await self.registration.showNotification(n.title, {
    body: n.body + (rest.length ? ` And ${rest.length} more.` : ''),
    icon: '/icons/icon-192.png', badge: '/icons/fav-rose.svg', tag: n.url, renotify: true, data: { url: n.url },
  });
})()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow(e.notification.data?.url || '/'));
});
