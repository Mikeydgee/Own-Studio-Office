import { studioDate } from './studio.ts';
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
