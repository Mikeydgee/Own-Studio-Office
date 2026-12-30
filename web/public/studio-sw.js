// The server sends the screen for each notice. Only these exact screens and
// task, enquiry or project links open there. Anything else, including a
// missing path, opens the home page.
const NOTICE_PATHS = [
  '/own.site', '/growth', '/brief', '/enquiries', '/security', '/?filter=review#work-queue',
  '/follow-ups#response-due', '/projects',
  '/integrations#sync-health', '/integrations#usage', '/integrations#email-delivery'
];
const TASK_NOTICE = /^\/\?task=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}#review$/i;
const ENQUIRY_NOTICE = /^\/enquiries\?enquiry=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}#enquiry-detail$/i;
const RESPONSE_NOTICE = /^\/enquiries\?enquiry=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}#response-panel$/i;
const PROJECT_NOTICE = /^\/projects\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}#client-portal$/i;
const noticePath = (value) => typeof value === 'string' &&
  (NOTICE_PATHS.includes(value) || TASK_NOTICE.test(value) || ENQUIRY_NOTICE.test(value)
    || RESPONSE_NOTICE.test(value) || PROJECT_NOTICE.test(value)) ? value : '/';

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
