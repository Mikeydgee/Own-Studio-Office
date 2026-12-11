self.addEventListener('push', (event) => {
  const notice = event.data?.json();
  if (!notice || typeof notice.title !== 'string' || typeof notice.body !== 'string') return;
  event.waitUntil(self.registration.showNotification(notice.title, {
    body: notice.body, tag: notice.tag, icon: '/icon-192.png', data: { path: notice.path === '/own.site' ? '/own.site' : '/' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data?.path === '/own.site' ? '/own.site' : '/'));
});
