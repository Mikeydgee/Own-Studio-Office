/** Feedback after a Work action redirects back to the queue or the review. */
export const workNotices: Record<string, string> = {
  created: 'Work added to the queue.',
  updated: 'Task updated.',
  approved: 'This exact email was approved and queued. Delivery is not confirmed yet.',
  'approval-stale': 'The draft changed after you opened it. Review the latest version before approving.',
  'approval-blocked': 'Review the missing facts or provisional assumptions before approving a client email.',
  duplicate: 'This task already has an approved email.',
  deleted: 'Finished task deleted.',
  failed: 'The change could not be saved. Refresh and try again.',
  denied: 'This action requires the studio owner and a configured integration.',
  invalid: 'Check the required fields and their lengths.',
  'handoff-sent': 'Handoff sent. The next agent’s task is queued.',
  'question-sent': 'Question sent to Robin Banks. The task is waiting for his answer.',
  'question-answered': 'Answer sent back to the desk.',
  'question-continued': 'Answer saved. A new draft is queued for review.',
  'question-continue-refused': 'The task could not be restarted. Check its latest question and email history before trying again.',
  'internal-sent': 'Internal message sent to the chat with Robin Banks.',
  waiting: 'This task is waiting on Robin Banks. Answer the question before sending email.'
};

/** Notices that report a blocked or failed action. The rest confirm a saved change. */
export const workAlertNotices = new Set([
  'approval-stale', 'approval-blocked', 'duplicate', 'failed', 'denied', 'invalid', 'question-continue-refused', 'waiting'
]);
