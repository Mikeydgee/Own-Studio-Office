/** Pure owner-notification copy helpers. Safe to import in tests. */

const notes = {
  task_review: ['A Studio Desk item needs review', 'Work is ready for review in Studio Desk.'],
  task_failed: ['A Studio Desk draft needs attention', 'Drafting failed after three attempts. Open Studio Desk to review the item manually.'],
  worker_failed: ['Studio Desk processing needs attention', 'Three scheduled runs failed consecutively. Open Integrations to check the worker.'],
  usage_near_cap: ['Studio Desk is approaching its model limit', 'This month’s confirmed model usage has reached 80% of the token budget.'],
  usage_cap: ['Studio Desk model budget reached', 'The monthly token budget cannot admit more drafting work. Tasks can still be reviewed manually.'],
  mail_attention: ['An approved email needs attention', 'Check the email status in Studio Desk and verify delivery in Resend before sending again.'],
  site_preview: ['An own.site preview is ready', 'Open own.site in Studio Desk to view and test the website change before approving it.'],
  new_enquiry: ['New website enquiry', 'A new enquiry has arrived. Reply today to keep the lead warm.'],
  weekly_brief: ['Your studio brief for this week', 'Open the brief for the week ahead.'],
  security_alert: ['Studio Desk security alert', 'Several session or passkey checks failed. Open Integrations to review access.'],
  response_alert: ['A first-response deadline needs attention', 'Open Follow-ups to see the enquiry response deadline.'],
  client_decision: ['A client has responded', 'Open the project to review the client response.']
} as const;

export interface OwnerNoticePayload {
  source?: string;
  action?: string;
  error?: string;
  decisions?: number;
  due?: number;
  name?: string;
  reference?: string;
  enquiries?: number;
  questions?: number;
  followups?: number;
  won?: number;
  lost?: number;
  pipeline?: string;
  focus?: string;
  threshold?: unknown;
  task_id?: unknown;
  project_id?: unknown;
  project_title?: string;
}

export function ownerNoticeCopy(kind: string, payload: OwnerNoticePayload) {
  if (kind === 'daily_summary') {
    return ['Studio Desk morning summary', `${Number(payload.decisions)} open decisions. ${Number(payload.due)} items due today or overdue.`] as const;
  }
  if (kind === 'new_enquiry') {
    const name = payload.name?.trim() || 'A visitor';
    const reference = payload.reference?.trim();
    return ['New website enquiry', `${name} sent a new enquiry${reference ? ` (${reference})` : ''}. Reply today to keep the lead warm.`] as const;
  }
  if (kind === 'response_alert') {
    return payload.threshold === 'breach'
      ? ['A first-response deadline has passed', 'An enquiry passed its first-response deadline. Open Follow-ups to review it.'] as const
      : ['A first-response deadline is due soon', 'An enquiry is due for a first response within the hour. Open Follow-ups to review it.'] as const;
  }
  if (kind === 'client_decision') {
    const labels: Record<string, string> = {
      decision_approved: 'approved a project decision',
      decision_declined: 'declined a project decision',
      review_accepted: 'accepted a design revision',
      review_declined: 'declined a design revision',
      variation_accepted: 'accepted a variation',
      variation_declined: 'declined a variation',
      sourcing_approved: 'approved a sourcing item',
      sourcing_declined: 'declined a sourcing item',
      signed_off: 'signed off the project',
      handover_accepted: 'accepted the handover'
    };
    const action = typeof payload.action === 'string' ? labels[payload.action] ?? 'responded' : 'responded';
    const who = payload.name?.trim() || 'A client';
    const project = payload.project_title?.trim();
    return ['A client has responded',
      `${who} ${action}${project ? ` for ${project}` : ''}. Open Studio Desk to review the project.`] as const;
  }
  if (kind === 'weekly_brief') {
    const focus = payload.focus?.trim();
    return ['Your studio brief for this week',
      `${Number(payload.enquiries ?? 0)} new enquiries. ${Number(payload.questions ?? 0)} customer questions waiting. `
      + `${Number(payload.followups ?? 0)} customers to follow up. ${Number(payload.won ?? 0)} won and `
      + `${Number(payload.lost ?? 0)} lost this week.${payload.pipeline ? ` Possible work: ${payload.pipeline}.` : ''}`
      + `${focus ? ` Focus: ${focus}` : ''}`] as const;
  }
  return notes[kind as keyof typeof notes];
}
