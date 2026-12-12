// The server sends the screen for each notice. Only these paths open there.
// Anything else, including a missing path, opens the home page.
const NOTICE_PATHS = ['/own.site', '/growth', '/brief'];
const noticePath = (value) => NOTICE_PATHS.includes(value) ? value : '/';

self.addEventListener('push', (event) => {
  const notice = event.data?.json();
  if (!notice || typeof notice.title !== 'string' || typeof notice.body !== 'string') return;
  event.waitUntil(self.registration.showNotification(notice.title, {
    body: notice.body, tag: notice.tag, icon: '/icon-192.png', data: { path: noticePath(notice.path) }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(noticePath(event.notification.data?.path)));
});
