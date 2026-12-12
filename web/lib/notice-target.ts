/**
 * Where an owner notice opens in Studio Desk. The email link, the push payload
 * and the service worker all read this map, so a notice never lands on the
 * home page by accident. A kind without a screen opens the home page.
 */
export const noticePaths = {
  site_preview: '/own.site',
  new_enquiry: '/growth',
  weekly_brief: '/brief'
} as const;

export type NoticePathKind = keyof typeof noticePaths;

export function noticePath(kind: string): string {
  return Object.hasOwn(noticePaths, kind) ? noticePaths[kind as NoticePathKind] : '/';
}
