export const emailUseCases = {
  enquiry_reply: 'Enquiry reply',
  consultation: 'Consultation booking',
  quote: 'Quote or estimate',
  project_update: 'Project update',
  payment: 'Payment or invoice',
  handover: 'Handover and aftercare',
  general: 'General'
} as const;

export type EmailUseCase = keyof typeof emailUseCases;

export const isEmailUseCase = (value: string): value is EmailUseCase => Object.hasOwn(emailUseCases, value);

export const emailTemplateStatuses = {
  needs_review: 'Needs review',
  approved: 'Approved to send',
  rejected: 'Rejected'
} as const;

export const maxMergeFields = 20;
export const maxMergeValue = 500;

export const suggestedMergeFields = [
  'client_name', 'project_name', 'task_title', 'reference', 'sender_name', 'studio_name', 'today',
  'greeting', 'sign_off', 'date', 'time', 'location', 'contract', 'details', 'terms', 'custom_wording',
  'username', 'error_message', 'amount'
] as const;

export interface EmailTemplateRecord {
  id: string;
  name: string;
  use_case: EmailUseCase;
  status: keyof typeof emailTemplateStatuses;
  version: number;
  review_note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmailTemplateRevision {
  id: string;
  template_id: string;
  revision: number;
  subject: string;
  body: string;
  change_note: string;
  status: 'needs_review' | 'approved' | 'rejected' | 'superseded';
  submitted_by: string | null;
  submitted_at: string;
  approved_by: string | null;
  approved_at: string | null;
  review_note: string | null;
}

/** One approved template with the text that may be sent. */
export interface EmailTemplate {
  id: string;
  name: string;
  use_case: EmailUseCase;
  version: number;
  subject: string;
  body: string;
}

const looseToken = /\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}/g;
const exactToken = /\{\{([a-z][a-z0-9_]{0,39})\}\}/g;

/** Stored templates always use the exact {{field_name}} form. */
export const normaliseMergeTokens = (text: string) => text.replace(looseToken, '{{$1}}');

export function mergeFields(...texts: string[]) {
  const names = new Set<string>();
  for (const text of texts) {
    for (const match of normaliseMergeTokens(text).matchAll(exactToken)) names.add(match[1]);
  }
  return [...names].sort();
}

export function hasInvalidMergeToken(text: string) {
  return normaliseMergeTokens(text).replace(exactToken, '').includes('{{');
}

/** Leaves an unfilled field visible, so a preview shows what is missing. */
export function renderEmail(text: string, values: Record<string, string>) {
  return text.replace(exactToken, (whole, key: string) => Object.hasOwn(values, key) ? values[key].trim() || whole : whole);
}

export function mergeFieldLabel(key: string) {
  const label = key.replaceAll('_', ' ').trim();
  return label ? label[0].toUpperCase() + label.slice(1) : key;
}

export function emailDate(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London'
  }).format(new Date(value));
}

export function templateRevisions(templateId: string, revisions: EmailTemplateRevision[]) {
  return revisions.filter((revision) => revision.template_id === templateId)
    .sort((a, b) => b.revision - a.revision);
}

export function approvedTemplateRevision(template: EmailTemplateRecord, revisions: EmailTemplateRevision[]) {
  return revisions.find((revision) => revision.template_id === template.id
    && revision.revision === template.version && revision.status === 'approved') ?? null;
}

export function pendingTemplateRevision(templateId: string, revisions: EmailTemplateRevision[]) {
  return revisions.find((revision) => revision.template_id === templateId
    && revision.status === 'needs_review') ?? null;
}

/** PERF-06: revision ids whose subject and body must be read for this page. */
export function templateBodyIds(
  templates: EmailTemplateRecord[],
  revisions: Array<Pick<EmailTemplateRevision, 'id' | 'template_id' | 'revision' | 'status'>>,
  max = 300
): string[] {
  const ids = new Set<string>();
  const byTemplate = new Map<string, Array<Pick<EmailTemplateRevision, 'id' | 'template_id' | 'revision' | 'status'>>>();
  for (const revision of revisions) {
    const list = byTemplate.get(revision.template_id) ?? [];
    list.push(revision);
    byTemplate.set(revision.template_id, list);
  }
  for (const template of templates) {
    const list = byTemplate.get(template.id) ?? [];
    const approved = list.find((revision) => revision.revision === template.version && revision.status === 'approved');
    if (approved) ids.add(approved.id);
    for (const revision of list) if (revision.status === 'needs_review') ids.add(revision.id);
    if (template.status !== 'approved') {
      const newest = [...list].sort((a, b) => b.revision - a.revision)[0];
      if (newest) ids.add(newest.id);
    }
  }
  return [...ids].slice(0, max);
}
