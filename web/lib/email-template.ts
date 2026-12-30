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

/** Fields the authentication provider fills. A studio template must not send them. */
export const protectedMergeField = /(^|_)(password|passcode|otp|one_time_code|verification_code|reset_token|access_token|secret|two_factor_code)($|_)/;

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

/** Form state shared by the template dialogs and their server actions. */
export interface TemplateFormState {
  error?: string;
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

/** What each field in a template needs: standard, custom, or managed by sign-in. */
export interface TemplateFieldReport {
  fields: string[];
  custom: string[];
  protectedFields: string[];
  missing: string[];
}

export function templateFieldReport(
  subject: string, body: string, values: Record<string, string> = {}
): TemplateFieldReport {
  const fields = mergeFields(subject, body);
  const suggested = new Set<string>(suggestedMergeFields);
  return {
    fields,
    custom: fields.filter((key) => !suggested.has(key) && !protectedMergeField.test(key)),
    protectedFields: fields.filter((key) => protectedMergeField.test(key)),
    missing: fields.filter((key) => !(values[key] ?? '').trim())
  };
}

/**
 * Sample values for the preview. Standard fields get realistic values; custom
 * fields stay as visible placeholders so nobody mistakes a sample for the
 * finished message.
 */
export function sampleTemplateValues(useCase: EmailUseCase, today: string): Record<string, string> {
  const base: Record<string, string> = {
    client_name: 'Alex Reed', project_name: 'Garden Room', task_title: 'Reply to enquiry',
    reference: 'OWN-1042', sender_name: 'John', studio_name: 'Own.', today,
    greeting: 'Hello', sign_off: 'Warm regards', date: today, time: '10:00', location: 'Bath',
    contract: 'Design agreement, version 2',
    details: 'The joinery drawings are ready for your review.',
    terms: '40% on order and 60% on completion.',
    custom_wording: 'We will send the next update on Friday.',
    username: 'alex', error_message: 'That code has expired. Request a new one.',
    amount: '£4,800'
  };
  if (useCase === 'enquiry_reply') return { ...base, reference: 'ENQ-1042' };
  if (useCase === 'consultation') return { ...base, time: '10:00', location: 'Bath studio' };
  if (useCase === 'quote') return { ...base, reference: 'Q-1042' };
  if (useCase === 'payment') return { ...base, reference: 'INV-1042', amount: '£1,200' };
  if (useCase === 'handover') {
    return { ...base, details: 'The handover pack and aftercare details are attached.' };
  }
  return base;
}

export interface PreviewPart { text: string; token?: string; missing?: boolean }

/** Split text into plain runs and merge-field runs so missing fields can be marked. */
export function templatePreviewParts(text: string, values: Record<string, string>): PreviewPart[] {
  const normalized = normaliseMergeTokens(text);
  const parts: PreviewPart[] = [];
  let last = 0;
  for (const match of normalized.matchAll(exactToken)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ text: normalized.slice(last, index) });
    const key = match[1];
    const value = (values[key] ?? '').trim();
    if (value) parts.push({ text: value });
    else parts.push({ text: match[0], token: key, missing: true });
    last = index + match[0].length;
  }
  if (last < normalized.length) parts.push({ text: normalized.slice(last) });
  return parts;
}

export interface TemplateLineDiff { kind: 'same' | 'added' | 'removed'; text: string }

export interface TemplateCompare {
  subjectBefore: string | null;
  subjectAfter: string;
  subjectChanged: boolean;
  added: number;
  removed: number;
  unchanged: number;
  lines: TemplateLineDiff[];
  truncated: boolean;
  changed: boolean;
  summary: string;
}

const compareLineCap = 300;

function compareLines(before: string[], after: string[]): TemplateLineDiff[] {
  const rows = before.length + 1;
  const cols = after.length + 1;
  const table = Array.from({ length: rows }, () => new Uint16Array(cols));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i][j] = before[i] === after[j]
        ? table[i + 1][j + 1] + 1
        : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const lines: TemplateLineDiff[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      lines.push({ kind: 'same', text: before[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      lines.push({ kind: 'removed', text: before[i] });
      i += 1;
    } else {
      lines.push({ kind: 'added', text: after[j] });
      j += 1;
    }
  }
  while (i < before.length) lines.push({ kind: 'removed', text: before[i++] });
  while (j < after.length) lines.push({ kind: 'added', text: after[j++] });
  return lines;
}

/** Plain line-by-line comparison of the approved copy and a proposed revision. */
export function templateRevisionCompare(
  base: { subject: string; body: string } | null,
  proposed: { subject: string; body: string }
): TemplateCompare {
  const split = (body: string) => body.replace(/\r\n/g, '\n').split('\n');
  const proposedLines = split(proposed.body);
  const truncated = proposedLines.length > compareLineCap || (base ? split(base.body).length > compareLineCap : false);
  const after = proposedLines.slice(0, compareLineCap);
  if (!base) {
    return {
      subjectBefore: null, subjectAfter: proposed.subject, subjectChanged: true,
      added: after.length, removed: 0, unchanged: 0,
      lines: after.map((text) => ({ kind: 'added', text })), truncated, changed: true,
      summary: 'First version — there is no approved copy yet.'
    };
  }
  const before = split(base.body).slice(0, compareLineCap);
  const lines = compareLines(before, after);
  const added = lines.filter((line) => line.kind === 'added').length;
  const removed = lines.filter((line) => line.kind === 'removed').length;
  const unchanged = lines.filter((line) => line.kind === 'same').length;
  const subjectChanged = base.subject !== proposed.subject;
  const subjectNote = subjectChanged ? 'Subject changed.' : 'Subject unchanged.';
  const bodyNote = added + removed === 0
    ? 'Message unchanged.'
    : `${added} ${added === 1 ? 'line' : 'lines'} added, ${removed} ${removed === 1 ? 'line' : 'lines'} removed.`;
  return {
    subjectBefore: base.subject, subjectAfter: proposed.subject, subjectChanged,
    added, removed, unchanged, lines, truncated, changed: subjectChanged || added + removed > 0,
    summary: `${subjectNote} ${bodyNote}${truncated ? ` Showing the first ${compareLineCap} lines only.` : ''}`
  };
}

/** Plain one-line status for a template card. */
export interface TemplateNextStep {
  kind: 'approved' | 'review' | 'pending' | 'rejected';
  label: string;
  text: string;
  tone: 'done' | 'review' | 'failed' | 'muted';
}

export function templateNextStep(template: EmailTemplateRecord, revisions: EmailTemplateRevision[]): TemplateNextStep {
  const pending = pendingTemplateRevision(template.id, revisions);
  if (template.status === 'approved') {
    if (pending) {
      return {
        kind: 'review', tone: 'review',
        label: `Revision ${pending.revision} waits for owner review`,
        text: `Version ${template.version} stays in use for sends until the owner approves the revision.`
      };
    }
    return {
      kind: 'approved', tone: 'done',
      label: 'Ready to send from Today',
      text: `Only approved version ${template.version} can send. Open a review task on Today, choose this template, fill the fields and approve the exact message.`
    };
  }
  if (template.status === 'rejected') {
    return {
      kind: 'rejected', tone: 'failed',
      label: 'Rejected — revise and resubmit',
      text: template.review_note?.trim()
        ? `Reason: ${template.review_note.trim()}. Nothing can send from this template yet.`
        : 'Nothing can send from this template yet. Revise it and resubmit for owner approval.'
    };
  }
  return {
    kind: 'pending', tone: 'review',
    label: 'Waiting for owner approval',
    text: 'Only the owner can approve it. Nothing can send from this template yet.'
  };
}

/** Say what a decision on a revision does, in plain words. */
export function templateReviewImpact(template: EmailTemplateRecord, revision: EmailTemplateRevision): string {
  if (template.version > 0) {
    return `Approving revision ${revision.revision} makes it the only version that can send. Rejecting keeps version ${template.version} in use. Until you decide, version ${template.version} stays available to send.`;
  }
  return `Nothing can send from this template until you approve a version. Approving revision ${revision.revision} makes it the approved version. Rejecting keeps it unsendable until it is revised.`;
}

/** A plain label for a member id, using names the viewer is allowed to know. */
export function authorLabel(
  userId: string | null | undefined, viewer: string, roles: Record<string, string> = {}
): string {
  if (!userId) return 'Studio member';
  if (userId === viewer) return 'You';
  const role = roles[userId];
  if (role === 'owner') return 'Studio owner';
  if (role === 'staff') return 'Staff member';
  return 'Studio member';
}

export interface TemplateSendRow {
  id: string;
  template_id: string;
  template_version: number | null;
  recipient: string;
  subject: string;
  status: string;
  delivery_status: string | null;
  sent_at: string | null;
  approved_at: string;
  failure_reason: string | null;
}

export const templateSendStatusLabels: Record<string, string> = {
  queued: 'Queued', sending: 'Sending', sent: 'Sent', attention: 'Needs attention'
};

export function templateSendsFor(templateId: string, rows: TemplateSendRow[], limit = 3): TemplateSendRow[] {
  return rows.filter((row) => row.template_id === templateId).slice(0, limit);
}

/** Filter the approved list by use case and a plain search over the wording. */
export function filterTemplateRecords(
  templates: EmailTemplateRecord[], revisions: EmailTemplateRevision[],
  filter: { useCase?: EmailUseCase | null; query?: string } = {}
): EmailTemplateRecord[] {
  const query = (filter.query ?? '').trim().toLowerCase();
  const order = Object.keys(emailUseCases);
  return templates
    .filter((template) => {
      if (filter.useCase && template.use_case !== filter.useCase) return false;
      if (!query) return true;
      const texts = revisions.filter((revision) => revision.template_id === template.id)
        .map((revision) => `${revision.subject} ${revision.body}`);
      const haystack = [template.name, emailUseCases[template.use_case] ?? '', template.use_case,
        emailTemplateStatuses[template.status] ?? '', ...texts].join(' ').toLowerCase();
      return haystack.includes(query);
    })
    .sort((first, second) => {
      const useCase = order.indexOf(first.use_case) - order.indexOf(second.use_case);
      return useCase !== 0 ? useCase : first.name.localeCompare(second.name);
    });
}

/** URL state for /templates. Dialogs, filters and search all survive refresh and Back. */
export type TemplatePanel = 'read' | 'compare' | 'revise' | 'new' | 'library';

const templatePanels: readonly TemplatePanel[] = ['read', 'compare', 'revise', 'new', 'library'];

export function parseTemplatePanel(value: unknown): TemplatePanel | null {
  return typeof value === 'string' && (templatePanels as readonly string[]).includes(value)
    ? value as TemplatePanel : null;
}

export function parseTemplateUseCase(value: unknown): EmailUseCase | null {
  return typeof value === 'string' && isEmailUseCase(value) ? value : null;
}

export function parseTemplateQuery(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) : '';
}

export function parseTemplateRevision(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{1,6}$/.test(value)) return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision >= 1 ? revision : null;
}

export interface TemplateHrefState {
  useCase?: EmailUseCase | null;
  query?: string | null;
  template?: string | null;
  revision?: number | null;
  panel?: TemplatePanel | null;
  libraryGroup?: string | null;
  libraryQuery?: string | null;
  anchor?: string | null;
}

export function templateHref(state: TemplateHrefState = {}): string {
  const params = new URLSearchParams();
  if (state.useCase) params.set('use_case', state.useCase);
  const query = parseTemplateQuery(state.query);
  if (query) params.set('q', query);
  const panel = state.panel ?? null;
  if ((panel === 'read' || panel === 'compare' || panel === 'revise') && state.template) {
    params.set('panel', panel);
    params.set('template', state.template);
    if (panel === 'compare' && state.revision) params.set('revision', String(state.revision));
  } else if (panel === 'new' || panel === 'library') {
    params.set('panel', panel);
    if (panel === 'library') {
      const group = parseTemplateQuery(state.libraryGroup);
      const libraryQuery = parseTemplateQuery(state.libraryQuery);
      if (group) params.set('group', group);
      if (libraryQuery) params.set('library_q', libraryQuery);
    }
  }
  const search = params.toString();
  const anchor = state.anchor ? `#${state.anchor.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
  return `/templates${search ? `?${search}` : ''}${anchor}`;
}

/** Brand library entries, grouped and marked as studio-ready or system reference. */
export interface BrandLibraryEntry {
  key: string; id: string; title: string; group: string; area: string; pdf: string | null;
}

export interface BrandLibraryItem extends BrandLibraryEntry {
  isSystem: boolean; hasPdf: boolean; imported: boolean;
}

export const systemEmailGroups = ['Account access', 'Security', 'Desk notifications'] as const;

const libraryGroupOrder = ['Documents', 'Account access', 'Security', 'Desk notifications'];

export function isSystemBrandEntry(entry: { group: string }) {
  return (systemEmailGroups as readonly string[]).includes(entry.group);
}

export function brandLibraryEntries(entries: BrandLibraryEntry[], importedNames: Iterable<string>) {
  const imported = new Set(importedNames);
  return entries.map((entry) => ({
    ...entry,
    isSystem: isSystemBrandEntry(entry),
    hasPdf: Boolean(entry.pdf),
    imported: imported.has(entry.title)
  })) as BrandLibraryItem[];
}

export function brandLibraryGroups(
  entries: BrandLibraryEntry[], importedNames: Iterable<string>,
  filter: { group?: string | null; query?: string } = {}
) {
  const query = (filter.query ?? '').trim().toLowerCase();
  const all = brandLibraryEntries(entries, importedNames);
  const items = all
    .filter((item) => !filter.group || item.group === filter.group)
    .filter((item) => !query || `${item.id} ${item.title} ${item.group} ${item.area} ${item.key}`.toLowerCase().includes(query))
    .sort((first, second) => first.id.localeCompare(second.id));
  const rank = (group: string) => {
    const index = libraryGroupOrder.indexOf(group);
    return index === -1 ? libraryGroupOrder.length : index;
  };
  const groups = [...new Set(items.map((item) => item.group))]
    .sort((first, second) => rank(first) - rank(second) || first.localeCompare(second));
  return groups.map((group) => ({ group, items: items.filter((item) => item.group === group) }));
}

export function brandLibrarySummary(entries: BrandLibraryEntry[], importedNames: Iterable<string>) {
  const items = brandLibraryEntries(entries, importedNames);
  const studio = items.filter((item) => !item.isSystem);
  const system = items.filter((item) => item.isSystem);
  return {
    total: items.length,
    studioEmails: studio.length,
    systemEmails: system.length,
    pdfMasters: items.filter((item) => item.hasPdf).length,
    imported: studio.filter((item) => item.imported).length,
    missingStudio: studio.filter((item) => !item.imported).length,
    groups: [...new Set(items.map((item) => item.group))].sort((first, second) => {
      const rank = (group: string) => {
        const index = libraryGroupOrder.indexOf(group);
        return index === -1 ? libraryGroupOrder.length : index;
      };
      return rank(first) - rank(second) || first.localeCompare(second);
    })
  };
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
