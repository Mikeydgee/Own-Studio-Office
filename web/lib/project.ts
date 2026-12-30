import { studioDate } from './studio.ts';
import { decisionGuidance, decisionImpact, type DecisionTone, type ProjectDecision } from './project-decisions.ts';
import { isEstablishedProjectQuote, isProvisionalProjectText } from './studio-project-context.ts';

export const projectTypes = ['Residential', 'Commercial', 'eDesign'] as const;

/** Suggested form default only; the studio still chooses the project type. */
export function projectTypeFromEnquiry(label: string | null | undefined): Project['project_type'] | '' {
  const type = (label ?? '').normalize('NFKC').replace(/[_\s\u2010-\u2015-]+/gu, ' ').trim();
  // Keep whole service words: the final 'e' in 'home design' is not eDesign.
  const suggestions = [
    ['eDesign', /\be ?design\b/iu],
    ['Residential', /\b(?:residential|homes?)\b/iu],
    ['Commercial', /\b(?:commercial|retail|hospitality|workplace|office)\b/iu]
  ] as const;
  const matches = suggestions.filter(([, service]) => service.test(type));
  return matches.length === 1 ? matches[0][0] : '';
}
export const stages = [
  ['Discovery', 'Brief, site survey and programme'],
  ['Concept', 'Moodboards and spatial concept'],
  ['Design Development', 'Plans, FF&E and detailing'],
  ['3D Visualisation', 'Photoreal renders'],
  ['Client Approval', 'Review and sign-off'],
  ['Implementation', 'Procurement and install'],
  ['Handover', 'Styling and completion']
] as const;

export interface Project {
  id: string;
  title: string;
  project_type: typeof projectTypes[number];
  description: string | null;
  rooms: string[];
  location: string | null;
  budget: string | null;
  budget_label: string | null;
  start_date: string | null;
  target_date: string | null;
  client_name: string | null;
  client_company: string | null;
  team: string[];
  current_stage: number;
  workflow_key?: string | null;
  brief_summary?: string | null;
  progress: number;
  status: 'active' | 'paused' | 'completed';
  open_snags: number | null;
  renders_url: string | null;
  cover_image_path?: string | null;
  signoff_status: 'pending' | 'signed' | null;
  signoff_note: string | null;
  completed_on?: string | null;
  source_ref: string | null;
  source_enquiry_id?: string | null;
  source_brief: string | null;
  version: number;
}

export interface ProjectActivity { id: number; actor: string; text: string; created_at: string }

export const fields = {
  description: { label: 'About the project', prompt: 'What are we designing, and what should the work achieve?', max: 2000 },
  rooms: { label: 'Rooms', prompt: 'Which rooms or areas are in scope?', max: 110 },
  location: { label: 'Location', prompt: 'Where is the project based?', max: 200 },
  budget: { label: 'Budget', prompt: 'What budget has been agreed?', max: 80 },
  budget_label: { label: 'Budget scope', prompt: 'What does the budget cover?', max: 160 },
  start_date: { label: 'Started', prompt: 'What is the project start date?', max: 10 },
  target_date: { label: 'Target completion', prompt: 'What is the target completion date?', max: 10 },
  client_name: { label: 'Client', prompt: 'Who is the client for this project?', max: 160 },
  client_company: { label: 'Client company', prompt: 'Which company is the client representing, if applicable?', max: 160 },
  team: { label: 'Studio team', prompt: 'Who is on the studio team, and what are their roles?', max: 160 }
} as const;

export type Field = keyof typeof fields;
export type Proposal = Partial<Record<Field, { value: string | string[]; evidence: string }>>;

export interface ProjectReview {
  id: string;
  status: 'queued' | 'running' | 'review' | 'failed';
  project_proposal: Proposal | null;
  project_version: number | null;
}

export const isListField = (field: Field) => field === 'rooms' || field === 'team';
export const isDateField = (field: Field) => field === 'start_date' || field === 'target_date';
export const isField = (value: string): value is Field => Object.hasOwn(fields, value);
export const hasValue = (value: string | string[] | null) => (value?.length ?? 0) > 0;

export function projectQuestions(project: Pick<Project, Field>, proposal?: Proposal | null): Field[] {
  return (Object.keys(fields) as Field[]).filter((field) =>
    field !== 'client_company' && !hasValue(project[field]) && !proposal?.[field]
  );
}

export function projectStatus(project: Pick<Project, 'signoff_status' | 'current_stage' | 'progress'>) {
  if (project.signoff_status === 'signed') return 'Signed off';
  if (project.signoff_status === 'pending') return 'Sign-off pending';
  if (project.progress >= 60 || project.current_stage >= 4) return 'Ready to sign';
  return 'Not started';
}

const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });
const longDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
export function showProjectDate(value: string | null) {
  const date = value ? studioDate(value) : null;
  return date ? shortDate.format(new Date(date)) : 'To confirm';
}

export function projectValue(field: Field, raw: string): string | string[] | null | undefined {
  const text = raw.trim();
  if (isListField(field)) {
    const items = [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))];
    return items.length <= 24 && items.every((item) => item.length <= fields[field].max) ? items : undefined;
  }
  if (!text) return null;
  if (isDateField(field)) return studioDate(text) ? text : undefined;
  return text.length <= fields[field].max ? text : undefined;
}

const spaced = (value: string) => value.replace(/\s+/g, ' ').trim();

function supportsDate(value: string, evidence: string) {
  if (!studioDate(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  const [year, month, day] = value.split('-');
  const shortYear = year.slice(-2);
  const formats = [value, shortDate.format(date), longDate.format(date), `${day}/${month}/${year}`,
    `${Number(day)}/${Number(month)}/${year}`, `${day}/${month}/${shortYear}`, `${Number(day)}/${Number(month)}/${shortYear}`];
  return formats.some((format) => evidence.toLowerCase().includes(format.toLowerCase()));
}

export function verifiedProposal(raw: unknown, project: Pick<Project, Field | 'source_brief'>): Proposal {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !project.source_brief) return {};
  const proposal: Proposal = {};
  for (const [key, candidate] of Object.entries(raw)) {
    if (!isField(key) || hasValue(project[key]) || !candidate || typeof candidate !== 'object') continue;
    const { value, evidence } = candidate as { value?: unknown; evidence?: unknown };
    if (typeof evidence !== 'string' || evidence.length < 2 || evidence.length > 2400
      || !isEstablishedProjectQuote(project.source_brief, evidence)) continue;
    // A quote may wrap across lines, so compare values and lists with single spaces.
    const quote = spaced(evidence);
    if (isListField(key) && Array.isArray(value) && value.length > 0 &&
      value.length <= 24 && value.every((item) => typeof item === 'string' && item.trim() === item &&
        item.length > 0 && item.length <= fields[key].max && !isProvisionalProjectText(item) && quote.includes(spaced(item)))) {
      const list = [...new Set(value as string[])];
      if (new TextEncoder().encode(list.join('\n')).length <= 3000) proposal[key] = { value: list, evidence };
    } else if (!isListField(key) && typeof value === 'string' && value.trim() === value && value.length > 0 &&
      value.length <= fields[key].max && !isProvisionalProjectText(value) && (isDateField(key) ? supportsDate(value, quote) : quote.includes(spaced(value)))) {
      proposal[key] = { value, evidence };
    }
  }
  const from = project.start_date ?? proposal.start_date?.value;
  const to = project.target_date ?? proposal.target_date?.value;
  if (typeof from === 'string' && typeof to === 'string' && from > to) {
    delete proposal.start_date;
    delete proposal.target_date;
  }
  return proposal;
}

/* ------------------------------------------------------------------ *
 * Project overview: compact status, attention list, sign-off steps and
 * URL-driven panel links. Everything here is pure so it can be tested and
 * shared by server and client components.
 * ------------------------------------------------------------------ */

export const projectPanels = [
  'decision-new', 'decision-edit', 'decision-outcome',
  'drawing-new', 'drawing-void',
  'supervisor-answer', 'supervisor-apply', 'supervisor-dismiss',
  'portal-update', 'portal-payment', 'portal-enquiry',
  'client-link', 'client-preview',
  'project-edit', 'signoff-request', 'signoff-record'
] as const;
export type ProjectPanel = typeof projectPanels[number];

export function isProjectPanel(value: unknown): value is ProjectPanel {
  return typeof value === 'string' && (projectPanels as readonly string[]).includes(value);
}

export interface ProjectPanelState {
  panel: ProjectPanel;
  decision?: string;
  issue?: string;
  field?: Field;
}

const uuidLike = (value: unknown) => typeof value === 'string' && /^[\da-f-]{36}$/i.test(value) ? value : undefined;

/** Read the open panel and its target from URL search params. */
export function parseProjectPanel(params: {
  panel?: string; decision?: string; issue?: string; field?: string;
}): ProjectPanelState | null {
  if (!isProjectPanel(params.panel)) return null;
  return {
    panel: params.panel,
    decision: uuidLike(params.decision),
    issue: uuidLike(params.issue),
    field: typeof params.field === 'string' && isField(params.field) ? params.field : undefined
  };
}

/** Canonical URL for one project dialog so refresh, Back and sharing work. */
export function projectPanelHref(projectId: string, panel: ProjectPanel, extra: {
  decision?: string; issue?: string; field?: Field; hash?: string;
} = {}) {
  const params = new URLSearchParams({ panel });
  if (extra.decision) params.set('decision', extra.decision);
  if (extra.issue) params.set('issue', extra.issue);
  if (extra.field) params.set('field', extra.field);
  return `/projects/${projectId}?${params.toString()}#${extra.hash ?? 'attention'}`;
}

export function projectLane(projectType: Project['project_type']): 'Home' | 'Commercial' | 'eDesign' {
  return projectType === 'Residential' ? 'Home' : projectType;
}

/** Link to the source enquiry when it is linked, otherwise find it by reference. */
export function projectEnquiryHref(project: Pick<Project, 'source_enquiry_id' | 'source_ref'>) {
  if (project.source_enquiry_id) return `/enquiries?enquiry=${encodeURIComponent(project.source_enquiry_id)}`;
  if (project.source_ref) return `/search?q=${encodeURIComponent(project.source_ref)}`;
  return null;
}

/** Prefilled Today new-task link for this project. */
export function projectNewTaskHref(project: Pick<Project, 'source_ref' | 'title' | 'project_type'>) {
  const params = new URLSearchParams({ new: '1', lane: projectLane(project.project_type),
    reference: project.source_ref || project.title });
  return `/?${params.toString()}#new-task`;
}

export interface ProjectStageView {
  index: number;
  label: string;
  description: string;
  state: 'done' | 'current' | 'future';
}

export function stageOverview(project: Pick<Project, 'current_stage' | 'status'>): ProjectStageView[] {
  return stages.map(([label, description], index) => ({
    index, label, description,
    state: project.status === 'completed' ? 'done'
      : index < project.current_stage ? 'done' : index === project.current_stage ? 'current' : 'future'
  }));
}

export function projectProgressText(project: Pick<Project, 'current_stage' | 'progress' | 'status'>) {
  if (project.status === 'completed') return 'Completed · all seven stages done';
  const index = Math.min(stages.length - 1, Math.max(0, project.current_stage));
  return `Stage ${index + 1} of ${stages.length} · ${stages[index][0]} · ${project.progress}% complete`;
}

export interface SignoffStep {
  key: 'snags' | 'stage' | 'request' | 'approval';
  label: string;
  state: 'done' | 'blocked' | 'next' | 'waiting';
  detail: string;
  who: 'owner' | 'staff' | 'client';
}

export function signoffSteps(project: Project): SignoffStep[] {
  const signed = project.signoff_status === 'signed';
  const pending = project.signoff_status === 'pending';
  const eligible = project.progress >= 60 || project.current_stage >= 4;
  const snagsDone = project.open_snags === 0;
  const snagText = project.open_snags === null ? 'The open snag count is not confirmed.'
    : snagsDone ? 'No open snags are recorded.'
    : `${project.open_snags} open ${project.open_snags === 1 ? 'snag is' : 'snags are'} still recorded.`;
  return [
    { key: 'snags', label: 'Open snags cleared', who: 'staff', state: snagsDone ? 'done' : 'blocked', detail: snagText },
    { key: 'stage', label: 'Client Approval point reached', who: 'staff', state: eligible ? 'done' : 'waiting',
      detail: eligible ? 'The project is at 60% progress or the Client Approval stage.' : 'Sign-off opens at 60% progress or the Client Approval stage.' },
    { key: 'request', label: 'Sign-off requested', who: 'staff',
      state: signed || pending ? 'done' : snagsDone && eligible ? 'next' : 'waiting',
      detail: signed || pending ? 'Sign-off has been requested.' : snagsDone && eligible
        ? 'Staff mark sign-off requested so the client can approve on their link.'
        : 'Available once snags are clear and the project is ready.' },
    { key: 'approval', label: 'Client approval evidence recorded', who: 'owner',
      state: signed ? 'done' : 'waiting',
      detail: signed ? (project.signoff_note || 'Approval evidence is recorded.')
        : pending ? 'The studio owner records the client approval evidence to complete the project.'
        : 'The owner records approval evidence after sign-off is requested.' }
  ];
}

export type AttentionTone = DecisionTone;

export interface ProjectAttentionItem {
  key: string;
  tone: AttentionTone;
  title: string;
  why: string;
  nextStep: string;
  who: 'owner' | 'staff' | 'client' | 'nobody';
  ownerOnly: boolean;
  due: string | null;
  action: string;
  href: string;
}

export interface ProjectDrawingRef {
  id: string;
  drawing_ref: string;
  revision: string;
  issued_on: string;
  voided_at: string | null;
}

export interface ProjectAttentionInput {
  project: Project;
  decisions?: ProjectDecision[];
  drawings?: ProjectDrawingRef[];
  review?: ProjectReview | null;
  owner: boolean;
  today: string;
  preview?: boolean;
}

const toneRank: Record<AttentionTone, number> = { urgent: 0, attention: 1, info: 2, clear: 3 };

/**
 * What needs a person now, in plain words: blockers, overdue decisions, facts
 * waiting for confirmation, missing facts, drawing register gaps and sign-off
 * readiness. Each item names who must act and the one next step.
 */
export function projectAttention(input: ProjectAttentionInput): ProjectAttentionItem[] {
  const { project, owner, today } = input;
  const preview = Boolean(input.preview);
  const items: ProjectAttentionItem[] = [];
  const link = (panel: ProjectPanel, extra: { decision?: string; field?: Field; hash?: string } = {}) =>
    preview ? `#${extra.hash ?? 'attention'}` : projectPanelHref(project.id, panel, extra);
  const signed = project.signoff_status === 'signed';
  const active = project.status === 'active' && !signed;

  const open = (input.decisions ?? []).filter((decision) => decision.status === 'open')
    .sort((a, b) => Number(b.blocks_work) - Number(a.blocks_work)
      || (a.needed_by ?? '9999-12-31').localeCompare(b.needed_by ?? '9999-12-31')
      || a.title.localeCompare(b.title));
  const urgentDecisions = open.filter((decision) => decision.blocks_work
    || (decision.needed_by !== null && decision.needed_by < today)).slice(0, 3);
  for (const decision of urgentDecisions) {
    const guidance = decisionGuidance(decision, today, owner);
    items.push({
      key: `decision-${decision.id}`, tone: 'urgent',
      title: `${guidance.overdue ? 'Overdue decision' : 'Work is blocked'}: ${decision.title}`,
      why: `${decision.needed_by ? `${guidance.overdue ? 'Was needed by' : 'Needed by'} ${showProjectDate(decision.needed_by)}. ` : 'No deadline set. '}${guidance.impact.unconfirmed ? 'Cost or time impact still needs confirmation.' : `Impact: ${guidance.impact.cost}; ${guidance.impact.programme}.`}`,
      nextStep: owner ? 'Record the client outcome, its date and the evidence.'
        : 'Keep the entry current and follow up the decision. The studio owner records the outcome.',
      who: 'owner', ownerOnly: true, due: decision.needed_by,
      action: owner ? 'Record outcome' : 'View decision',
      href: owner
        ? link('decision-outcome', { decision: decision.id, hash: `decision-${decision.id}` })
        : `#decision-${decision.id}`
    });
  }
  const remainingDecisions = open.length - urgentDecisions.length;
  if (remainingDecisions > 0) {
    const next = open.find((decision) => !urgentDecisions.includes(decision));
    items.push({
      key: 'decisions-open', tone: next?.needed_by && next.needed_by < today ? 'urgent' : 'attention',
      title: `${remainingDecisions} more open ${remainingDecisions === 1 ? 'decision needs' : 'decisions need'} an outcome`,
      why: next?.needed_by ? `${next.needed_by < today ? 'The earliest was due' : 'The earliest is due'} ${showProjectDate(next.needed_by)}.`
        : 'None of them has a deadline yet.',
      nextStep: owner ? 'Record each client outcome, its date and the evidence in the register.'
        : 'Keep the open entries current. The studio owner records the outcomes.',
      who: 'owner', ownerOnly: true, due: next?.needed_by ?? null, action: 'Open decisions register', href: '#decisions'
    });
  }

  const currentProposal = input.review && input.review.status === 'review'
    && input.review.project_version === project.version ? input.review.project_proposal : null;
  const proposed = currentProposal ? (Object.keys(currentProposal) as string[]).filter(isField) : [];
  const questions = projectQuestions(project, currentProposal);
  if (active && currentProposal && proposed.length > 0) {
    items.push({
      key: 'brief-facts', tone: 'attention',
      title: `${proposed.length} brief ${proposed.length === 1 ? 'fact is' : 'facts are'} waiting for confirmation`,
      why: `Meredith found ${proposed.map((field) => fields[field].label.toLowerCase()).join(', ')} in the brief. Nothing is applied until a person confirms each passage.`,
      nextStep: 'Review the evidence and apply only the confirmed facts.',
      who: 'staff', ownerOnly: false, due: null, action: 'Review brief facts',
      href: link('supervisor-apply', { hash: 'supervisor' })
    });
  }
  if (active && questions.length > 0) {
    const first = questions[0];
    items.push({
      key: 'missing-facts', tone: 'attention',
      title: `${questions.length} project ${questions.length === 1 ? 'fact is' : 'facts are'} still to confirm`,
      why: `Missing: ${questions.slice(0, 4).map((field) => fields[field].label.toLowerCase()).join(', ')}${questions.length > 4 ? ` and ${questions.length - 4} more` : ''}. Answering a Project Supervisor question is owner only.`,
      nextStep: owner ? `Answer “${fields[first].prompt}” and any other gaps.` : 'Ask the studio owner or client to confirm the missing facts.',
      who: 'owner', ownerOnly: true, due: null,
      action: owner ? 'Answer question' : 'View questions',
      href: owner ? link('supervisor-answer', { field: first, hash: 'supervisor' }) : '#supervisor'
    });
  }

  const activeDrawings = (input.drawings ?? []).filter((drawing) => !drawing.voided_at);
  if (active && activeDrawings.length === 0 && (project.current_stage >= 2 || project.progress >= 30)) {
    items.push({
      key: 'drawings-none', tone: 'info', title: 'No drawing revisions recorded yet',
      why: 'Drawing revisions emailed to the client are logged so decisions and orders point at the right version.',
      nextStep: 'After emailing a DWG, record its reference, revision and sent date.',
      who: 'staff', ownerOnly: false, due: null, action: 'Record drawing issue',
      href: link('drawing-new', { hash: 'drawing-issues' })
    });
  }

  if (!signed) {
    if (project.open_snags === null || project.open_snags > 0) {
      items.push({
        key: 'snags', tone: 'attention',
        title: project.open_snags === null ? 'Open snag count not confirmed'
          : `${project.open_snags} open ${project.open_snags === 1 ? 'snag' : 'snags'} before sign-off`,
        why: 'Sign-off opens only when the recorded open snag count is zero.',
        nextStep: project.open_snags === null ? 'Confirm the open snag count in the project details.'
          : 'Resolve the snags, then update the open snag count.',
        who: 'staff', ownerOnly: false, due: null, action: 'Edit project',
        href: link('project-edit', { hash: 'sign-off' })
      });
    } else if (project.signoff_status === null && (project.progress >= 60 || project.current_stage >= 4)) {
      items.push({
        key: 'signoff-ready', tone: 'attention', title: 'Ready to request sign-off',
        why: 'Snags are clear and the project has reached the Client Approval point. The client signs on their project link after sign-off is requested.',
        nextStep: 'Mark sign-off as requested, then ask the client to approve on their link.',
        who: 'staff', ownerOnly: false, due: null, action: 'Mark sign-off requested',
        href: link('signoff-request', { hash: 'sign-off' })
      });
    } else if (project.signoff_status === 'pending') {
      items.push({
        key: 'signoff-pending', tone: owner ? 'attention' : 'info',
        title: owner ? 'Sign-off is waiting for your approval evidence' : 'Waiting for the owner to record sign-off',
        why: 'The client can approve on their project link. The studio owner records the client approval evidence to complete the project.',
        nextStep: owner ? 'Check the client approval, then record the evidence and complete the project.'
          : 'Ask the studio owner to record the client approval evidence.',
        who: 'owner', ownerOnly: true, due: null, action: owner ? 'Record sign-off' : 'View sign-off',
        href: owner ? link('signoff-record', { hash: 'sign-off' }) : '#sign-off'
      });
    }
  }

  if (project.status === 'paused' && !signed) {
    items.push({
      key: 'paused', tone: 'info', title: 'Project paused',
      why: 'Work is paused, so deadlines and stages are not moving.',
      nextStep: 'Resume the project when work restarts, or keep it paused.',
      who: 'staff', ownerOnly: false, due: null, action: 'Edit project',
      href: link('project-edit', { hash: 'attention' })
    });
  }

  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => toneRank[a.item.tone] - toneRank[b.item.tone] || a.index - b.index)
    .map(({ item }) => item);
}

export function projectAttentionCounts(items: Pick<ProjectAttentionItem, 'tone'>[]) {
  return {
    urgent: items.filter((item) => item.tone === 'urgent').length,
    attention: items.filter((item) => item.tone === 'attention').length,
    info: items.filter((item) => item.tone === 'info').length,
    total: items.length
  };
}

export function projectAttentionLine(items: Pick<ProjectAttentionItem, 'tone'>[]) {
  const counts = projectAttentionCounts(items);
  if (!counts.total) return 'Nothing needs attention right now.';
  if (counts.urgent) return `${counts.urgent} ${counts.urgent === 1 ? 'urgent item needs' : 'urgent items need'} action now.`;
  if (counts.attention) return `${counts.attention} ${counts.attention === 1 ? 'item needs' : 'items need'} a decision or check.`;
  return `${counts.info} ${counts.info === 1 ? 'note' : 'notes'} to keep in view.`;
}

/** Plain impact and next-step helpers are also exported from here for the project UI. */
export { decisionGuidance, decisionImpact };
