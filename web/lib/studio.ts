export const lanes = ['eDesign', 'Home', 'Commercial', 'Studio'] as const;
export const team = {
  michael: { name: 'Michael', role: 'Studio Coordinator', instruction: 'Summarise priorities and surface decisions for John.' },
  pam: { name: 'Pam', role: 'Client & Briefs', instruction: 'Check brief, measured plan and photos. Flag missing measurements or unclear scope. For eDesign, flag the two-working-day review target and check scope against the purchased terms.' },
  meredith: { name: 'Meredith', role: 'Project Delivery & Sourcing', instruction: 'Review design milestones, revisions, supplier quotes, lead times and release decisions.' },
  oscar: { name: 'Oscar', role: 'Finance & Bookkeeping', instruction: 'Summarise supplied GBP figures, flag missing receipts or reconciliation differences and distinguish commitments from payments. Ask for evidence where necessary.' },
  nick: { name: 'Nick', role: 'Digital & IT', instruction: 'Draft maintenance notes and prioritise website or portal issues from the provided evidence. Summarise dependencies, user impact and safe verification checks.' }
} as const;

export type Agent = keyof typeof team;
export type Lane = typeof lanes[number];
export type Status = 'queued' | 'running' | 'review' | 'done' | 'failed';

export interface Task {
  id: string;
  title: string;
  detail: string;
  lane: Lane;
  agent: Agent;
  status: Status;
  due_at: string | null;
  result: string | null;
  source_ref: string | null;
  source_email: string | null;
  created_at: string;
}

export interface Mail {
  task_id: string;
  recipient: string;
  subject: string;
  body: string;
  status: 'queued' | 'sending' | 'sent' | 'attention';
}

export interface Project {
  reference: string;
  lane: string;
  stage: string;
  updated_at: string;
}

export function isEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

export const ukDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric'
});

export function studioDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date.toISOString() : null;
}
