export const sourcingNotices: Record<string, string> = {
  added: 'Product saved to the schedule.',
  'added-manual': 'Saved from the details you entered. The product page could not be read, so no image was added.',
  updated: 'The item decision is saved.',
  ordered: 'Order reference and commitment date saved.',
  details: 'Schedule details saved.',
  sample: 'Sample marked as ordered.',
  delivered: 'Delivery recorded.',
  installed: 'Installation recorded.',
  voided: 'Item voided and removed from the active schedule.',
  invalid: 'Check the fields and try again. Nothing was changed.',
  failed: 'The change could not be saved. Refresh and try again.'
};

const goodNotices = new Set(['added', 'added-manual', 'updated', 'ordered', 'details', 'sample', 'delivered', 'installed', 'voided']);

export function sourcingNoticeRole(notice?: string): 'status' | 'alert' | undefined {
  if (!notice || !Object.hasOwn(sourcingNotices, notice)) return undefined;
  return goodNotices.has(notice) ? 'status' : 'alert';
}
