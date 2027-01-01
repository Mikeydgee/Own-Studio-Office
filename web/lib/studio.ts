import type { Proposal } from './project.ts';

export const lanes = ['eDesign', 'Home', 'Commercial', 'Studio'] as const;
export const team = {
  michael: { name: 'Robin Banks', role: 'Studio Coordinator', instruction: 'Summarise priorities and surface decisions for John.' },
  pam: { name: 'Ella Vator', role: 'Client & Briefs', instruction: 'Check brief, measured plan and photos. Flag missing measurements or unclear scope. For eDesign, flag the two-working-day review target and check scope against the purchased terms.' },
  meredith: { name: 'Holly Daze', role: 'Project Supervisor', instruction: 'Review the brief, fill the project overview with supported details and ask John only for facts that block the next step. Track design milestones, revisions, supplier quotes and handover decisions.' },
  oscar: { name: 'Justin Thyme', role: 'Finance & Bookkeeping', instruction: 'Summarise supplied GBP figures, flag missing receipts or reconciliation differences and distinguish commitments from payments. Ask for evidence where necessary.' },
  nick: { name: 'Kent C Strait', role: 'Digital & IT', instruction: 'Draft maintenance notes and prioritise website or portal issues from the provided evidence. Summarise dependencies, user impact and safe verification checks.' },
  iris: { name: 'Pat Mabaq', role: 'Documentation Writer', instruction: 'Write clear Markdown for company policy, terms and process. State the decision, who made it, the steps and any limits. Mark anything unconfirmed as to confirm. Never invent a policy the owner has not decided.' },
  angela: { name: 'Thai Poe', role: 'Marketing & Social', instruction: 'Plan clear marketing campaigns for a small interior design studio. Tie each idea to a channel, audience, budget and a simple measure. Suggest social content from the studio’s work and flag missed follow-ups. Never invent results, reach or spend.' }
} as const;

export type Agent = keyof typeof team;
export type Lane = typeof lanes[number];
export type Status = 'queued' | 'running' | 'review' | 'done' | 'failed';

export const taskStatusLabel: Record<Status, string> = {
  queued: 'In queue', running: 'In progress', review: 'Needs review', done: 'Complete', failed: 'Check needed'
};

/** One fact John confirmed in a question card answer, kept on the task. */
export interface TaskFact {
  label: string;
  value: string;
  question_id?: string | null;
  confirmed_at?: string | null;
}

export interface Task {
  id: string;
  title: string;
  detail: string;
  lane: Lane;
  agent: Agent;
  status: Status;
  due_at: string | null;
  result: string | null;
  draft_sections?: StudioDraft | null;
  source_ref: string | null;
  source_email: string | null;
  confirmed_facts?: TaskFact[] | null;
  /** How many task questions John has answered for this task. */
  answered_rounds?: number | null;
  inbound_message_id?: string | null;
  mailbox_id?: string | null;
  reopen_reason?: string | null;
  project_id?: string | null;
  /** Verified details a project brief review found, with the evidence for each. */
  project_proposal?: Proposal | null;
  /** The project version the brief review read. */
  project_version?: number | null;
  context_project_id?: string | null;
  context_room_id?: string | null;
  resume_question_id?: string | null;
  approval_revision?: string;
  work_goal?: string | null;
  done_when?: string | null;
  context_criteria_needs_redraft?: boolean;
  created_at: string;
}

export interface Mail {
  // The queue carries task mail, a question reply or a follow-up message.
  // The database allows exactly one source, so task mail still has a task id.
  id: string;
  task_id: string | null;
  question_id?: string | null;
  followup_id?: string | null;
  mailbox_id?: string | null;
  recipient: string;
  subject: string;
  body: string;
  status: 'queued' | 'sending' | 'sent' | 'attention';
  template_version?: number | null;
  failure_reason?: string | null;
  delivery_status?: 'delivered' | 'delayed' | 'bounced' | 'complained' | null;
  delivery_event_at?: string | null;
}

export interface EnquirySummary {
  id: string;
  reference: string;
  contact_name: string | null;
  email?: string | null;
  enquiry_type: string | null;
  status: string | null;
  received_at: string | null;
  /** First-party source fields when the website feed supplies them (GR-08). */
  source?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_content?: string | null;
  utm_term?: string | null;
  referrer?: string | null;
}

export interface Enquiry extends EnquirySummary {
  email: string | null;
  phone: string | null;
  brief: string | null;
  company: string | null;
  account_status: string | null;
  account_match: 'matched' | 'unmatched' | 'unavailable' | 'ambiguous';
}

export function enquiryLane(value: string | null): Lane {
  const type = (value ?? '').toLowerCase().trim().replace(/[-_]+/g, ' ');
  if (/\be\s?design\b/.test(type)) return 'eDesign';
  if (/\b(commercial|retail|hospitality|workplace)\b/.test(type)) return 'Commercial';
  if (/\b(home|residential)\b/.test(type)) return 'Home';
  return 'Studio';
}

export const isEnquiryId = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function isEmail(value: string): boolean {
  return value.length <= 254 && !/[,;\u0000-\u001f\u007f]/.test(value)
    && /^[^\s@<>]+@[^\s@<>?&#]+\.[^\s@<>?&#]+$/.test(value);
}

export const ukDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric'
});

export function studioDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date.toISOString() : null;
}
import type { StudioDraft } from './draft';
