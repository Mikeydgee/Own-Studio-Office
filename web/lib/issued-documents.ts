export const issuedNumberPattern = /^OWN-DOC-\d{4}-\d{5}$/;

export interface IssuedDocument {
  id: string;
  number: string;
  title: string;
  version: number;
  issued_on: string;
  sent_at: string | null;
}

export const issuedStatusLabels: Record<string, string> = {
  queued: 'Queued to send',
  sent: 'Sent',
  attention: 'Needs attention'
};

export function issuedStatusLabel(value: string) {
  return issuedStatusLabels[value] ?? 'Queued to send';
}

/** The attachment name is the register number, so a saved file and an emailed
 * copy always carry the same identifier. */
export function issuedFileName(number: string) {
  return `${number}.pdf`;
}
