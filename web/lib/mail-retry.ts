export interface RetryableMail {
  id: string;
  recipient: string;
  subject: string;
  status: string;
  failure_reason: string | null;
  approved_at: string;
  task_id: string | null;
  question_id: string | null;
  followup_id: string | null;
  quote_document_id: string | null;
}

export const mailDeliveryLabels: Record<string, string> = {
  delivered: 'Delivered',
  delayed: 'Delayed',
  bounced: 'Bounced',
  complained: 'Spam complaint'
};

export const mailDeliveryLabel = (value: string | null | undefined) =>
  value ? mailDeliveryLabels[value] ?? null : null;

export const mailRetryNotices: Record<string, string> = {
  'retry-sent': 'Email sent again. Resend returned a message id.',
  'retry-already-sent': 'This email is already sent. No second copy was sent.',
  'retry-refused': 'Resend refused the retry. The exact reason stays on the email below.',
  'retry-pending': 'The retry is in progress or waits for the worker. Check the queue again shortly.',
  'retry-unavailable': 'This email cannot be retried. It may already be sent or in flight.',
  'retry-setup': 'Fix the sending key above before you retry.',
  'suppression-cleared': 'The address can receive studio email again.',
  'suppression-failed': 'The suppression could not be removed. Try again.',
  'suppression-invalid': 'Enter a valid email address.'
};

export const mailRetryNoticeOk = (code: string) =>
  code === 'retry-sent' || code === 'retry-already-sent' || code === 'suppression-cleared';
