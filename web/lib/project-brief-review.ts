import { fields, projectQuestions, type Field, type Proposal } from './project.ts';

/** The project fields a brief review needs to say what is found and what is missing. */
export interface ProjectBriefProject {
  title: string;
  version: number | null;
  signoff_status: string | null;
  client_name: string | null;
  source_brief: string | null;
  description: string | null;
  rooms: string[];
  location: string | null;
  budget: string | null;
  budget_label: string | null;
  start_date: string | null;
  target_date: string | null;
  client_company: string | null;
  team: string[];
}

export interface BriefFact {
  field: Field;
  label: string;
  value: string;
}

export interface BriefQuestion {
  field: Field;
  label: string;
  prompt: string;
}

export interface ProjectBriefState {
  heading: string;
  lead: string | null;
  found: BriefFact[];
  missing: BriefQuestion[];
  sourceBrief: string | null;
  replyText: string | null;
  clientName: string | null;
  canApply: boolean;
  canDismiss: boolean;
  canEmail: boolean;
  stale: boolean;
  signed: boolean;
}

function factText(value: string | string[]) {
  return Array.isArray(value) ? value.join(', ') : value;
}

/** Keep only proposal entries with a usable value, in the order the project form shows fields. */
export function projectBriefProposal(proposal: Proposal | null | undefined): Proposal {
  const clean: Proposal = {};
  for (const field of Object.keys(fields) as Field[]) {
    const entry = proposal?.[field];
    if (!entry || typeof entry !== 'object') continue;
    const value = entry.value;
    if (Array.isArray(value)) {
      const items = [...new Set(value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean))];
      if (!items.length) continue;
      clean[field] = { value: items, evidence: typeof entry.evidence === 'string' ? entry.evidence : '' };
    } else if (typeof value === 'string' && value.trim()) {
      clean[field] = { value: value.trim(), evidence: typeof entry.evidence === 'string' ? entry.evidence : '' };
    }
  }
  return clean;
}

/**
 * What a project brief review needs, in one place: the details Holly Daze found,
 * the details the brief does not give, and what John can do about each.
 */
export function projectBriefReview(
  project: ProjectBriefProject,
  proposal: Proposal | null | undefined,
  taskVersion: number | null,
  activeMail = false,
  replyText: string | null = null
): ProjectBriefState {
  const reply = replyText?.trim() || null;
  const noun = reply ? 'reply' : 'brief';
  const clean = projectBriefProposal(proposal);
  const found: BriefFact[] = (Object.keys(fields) as Field[])
    .filter((field) => clean[field])
    .map((field) => ({ field, label: fields[field].label, value: factText(clean[field]!.value) }));
  const missing: BriefQuestion[] = projectQuestions(project, clean)
    .map((field) => ({ field, label: fields[field].label, prompt: fields[field].prompt }));
  const signed = project.signoff_status === 'signed';
  const stale = taskVersion != null && project.version != null && project.version !== taskVersion;
  const count = found.length;
  const absent = missing.length;
  let heading: string;
  let lead: string | null = null;
  if (signed) {
    heading = 'This project is already signed off';
    lead = 'Close this review. Details cannot be added to a signed-off project.';
  } else if (stale) {
    heading = 'The project changed after this review';
    lead = 'Close this draft and run a new review on the project page.';
  } else if (count > 0) {
    heading = `Apply ${count} ${count === 1 ? 'detail' : 'details'} from the ${noun}`;
  } else if (absent > 0) {
    heading = `The ${noun} does not give ${absent} ${absent === 1 ? 'detail' : 'details'}`;
  } else {
    heading = `The ${noun} covers every project detail`;
    lead = 'Close this review.';
  }
  return {
    heading,
    lead,
    found,
    missing,
    sourceBrief: project.source_brief?.trim() || null,
    replyText: reply,
    clientName: project.client_name?.trim() || null,
    canApply: !signed && !stale && taskVersion != null && count > 0,
    canDismiss: !activeMail,
    canEmail: absent > 0 && !activeMail,
    stale,
    signed
  };
}

/** A short, ready-to-edit client email that asks for each detail the brief or reply did not give. */
export function projectBriefEmail(
  project: Pick<ProjectBriefProject, 'title' | 'client_name'>,
  missing: BriefQuestion[],
  source: 'brief' | 'reply' = 'brief'
): { subject: string; body: string } | null {
  if (!missing.length) return null;
  const title = project.title.trim();
  const firstName = project.client_name?.trim().split(/\s+/)[0] || '';
  const subject = `A few details for ${title}`.slice(0, 160);
  const opening = source === 'reply' ? `Thank you for your reply about ${title}.` : `Thank you for the brief for ${title}.`;
  const body = [
    `Hi ${firstName || 'there'},`,
    '',
    `${opening} Before I finish reviewing it, could you confirm:`,
    '',
    ...missing.map((item) => `- ${item.prompt}`),
    '',
    missing.length === 1 ? 'Once I have this detail, I can move the brief forward.' : 'Once I have these details, I can move the brief forward.',
    '',
    'Best wishes,',
    'John'
  ].join('\n');
  return { subject, body };
}
