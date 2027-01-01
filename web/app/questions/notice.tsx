'use client';

import styles from './questions.module.css';

export const questionNotices: Record<string, { text: string; alert?: boolean }> = {
  emailed: {
    text: 'Answer published on the public answers page and the reply is in the approved email queue. The question has left your waiting list.'
  },
  published: {
    text: 'Answer published on the public answers page. The customer was not emailed.'
  },
  'no-email': {
    text: 'Answer published on the public answers page. No email address was given, so no email was queued.'
  },
  answered: {
    text: 'Answer published on the public answers page. The question has left your waiting list.'
  },
  skipped: {
    text: 'Question closed without an answer. It has left your waiting list and was not published.'
  },
  added: {
    text: 'Question added to the waiting list. A suggested answer is ready to review.'
  },
  'writer-queued': {
    text: 'Asked Iris to draft a Knowledge document for this gap. It will wait for your review in Knowledge.'
  },
  invalid: {
    text: 'Check the question, the answer and the email subject. Public wording cannot contain an email address.',
    alert: true
  },
  failed: {
    text: 'That change could not be saved. Refresh and try again.',
    alert: true
  }
};

export function QuestionNotice({ notice, sample }: { notice?: string; sample?: boolean }) {
  if (!notice || !Object.hasOwn(questionNotices, notice)) return null;
  const item = questionNotices[notice];
  return <p className={`notice ${styles.notice}`} role={item.alert ? 'alert' : 'status'}>
    {item.text}{sample && notice === 'emailed' ? ' In the sample workspace, no real email leaves the Desk.' : ''}
  </p>;
}
