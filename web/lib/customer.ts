import { followupDueText, followupReasons, type Followup } from './followups.ts';
import { formatPounds, growthChannels, isOpenStage, londonToday, type Opportunity } from './growth.ts';
import { workflowForProjectType, workflowTemplate } from './project-workflow.ts';
import { questionCategories, questionStatuses, type StudioQuestion } from './questions.ts';
import type { EnquirySummary } from './studio.ts';

export interface CustomerProject {
  id: string;
  title: string;
  project_type: string;
  workflow_key?: string | null;
  client_name: string | null;
  status: string;
  current_stage: number;
  completed_on?: string | null;
  updated_at?: string | null;
}

export type CustomerItemKind = 'enquiry' | 'project' | 'question' | 'follow-up' | 'lead' | 'email' | 'note';

export interface CustomerNote {
  id: string;
  body: string;
  customer_name: string | null;
  customer_email: string | null;
  project_id: string | null;
  created_at: string;
}

export interface CustomerEmail {
  id: string;
  direction: 'in' | 'out';
  email: string;
  subject: string;
  body: string;
  at: string;
  status?: string | null;
  failure_reason?: string | null;
  delivery_status?: string | null;
  task_id?: string | null;
  message_id?: string | null;
  references?: string | null;
}

export interface CustomerTimelineItem {
  id: string;
  kind: CustomerItemKind;
  at: string;
  title: string;
  detail: string;
  href: string;
  /** Review task in Today for a queued reply or an inbound email task. */
  taskHref?: string;
}

export type CustomerWaitingOn = 'you' | 'client' | 'studio' | 'none';

export interface CustomerNextStep {
  label: string;
  detail: string;
  href: string;
  tone: 'now' | 'grow' | 'web';
  /** Plain reason this action is first, including who it waits on. */
  why?: string;
  waitingOn?: CustomerWaitingOn;
  waitingDays?: number;
  since?: string;
  /** An action the customer page can open without leaving the record. */
  quick?: 'reply' | 'followup' | 'lead' | null;
}

export interface CustomerProfile {
  name: string;
  email: string | null;
  enquiries: EnquirySummary[];
  projects: CustomerProject[];
  questions: StudioQuestion[];
  followups: Followup[];
  leads: Opportunity[];
  emails: CustomerEmail[];
  timeline: CustomerTimelineItem[];
  nextStep: CustomerNextStep | null;
}

export interface CustomerInput {
  name?: string | null;
  email?: string | null;
  enquiries: EnquirySummary[];
  projects: CustomerProject[];
  questions: StudioQuestion[];
  followups: Followup[];
  leads: Opportunity[];
  emails?: CustomerEmail[];
  notes?: CustomerNote[];
  /** Sample links stay inside the preview workspace. */
  preview?: boolean;
}

const clean = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');

const normalise = (value: string | null | undefined) => clean(value).toLowerCase();

const firstWord = (value: string) => clean(value).split(/\s+/)[0] || 'them';

const short = (value: string, max = 150) =>
  value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;

/**
 * A record belongs to the customer when its email matches, or when the record
 * has no email and the name matches. An email-only lookup never pulls in every
 * row that happens to have no email.
 */
export function customerMatch(
  row: { name?: string | null; email?: string | null },
  name?: string | null,
  email?: string | null
) {
  const wantedName = normalise(name);
  const wantedEmail = normalise(email);
  if (!wantedName && !wantedEmail) return false;
  const rowName = normalise(row.name);
  const rowEmail = normalise(row.email);
  if (wantedEmail && rowEmail) return rowEmail === wantedEmail;
  if (wantedName && rowName) return rowName === wantedName;
  return false;
}

export function customerHref(name?: string | null, email?: string | null, preview = false) {
  const params = new URLSearchParams();
  if (clean(name)) params.set('name', clean(name));
  if (clean(email)) params.set('email', clean(email).toLowerCase());
  const base = preview ? '/preview?view=customer' : '/customers';
  const query = params.toString();
  return query ? `${base}${preview ? '&' : '?'}${query}` : base;
}

const stageLabel = (projectType: string, workflowKey: string | null | undefined, stage: number) =>
  workflowTemplate(workflowForProjectType(projectType, workflowKey)).stages[stage]?.title ?? 'In progress';

/** Characters that change the meaning of a PostgREST filter value. */
const unsafeFilterValue = /[,\(\)\*"\\%\u0000-\u001f]/;

/**
 * PERF-06: values safe to send as a database filter before capping rows. The
 * page still applies customerMatch in memory, so an unusual name simply falls
 * back to the bounded unfiltered read.
 */
export function customerLookupFilters(input: { name?: string | null; email?: string | null }) {
  const rawEmail = clean(input.email).toLowerCase();
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) && rawEmail.length <= 254
    && !unsafeFilterValue.test(rawEmail) ? rawEmail : null;
  const rawName = clean(input.name);
  const name = rawName && rawName.length <= 120 && !unsafeFilterValue.test(rawName) ? rawName : null;
  return { email, name };
}

/**
 * The email that owns the customer's email thread. An explicit email wins;
 * otherwise the first record with the matched name supplies it.
 */
export function customerSeedEmail(input: {
  name?: string | null; email?: string | null;
  enquiries: { contact_name?: string | null; email?: string | null }[];
  questions: { asker_name?: string | null; asker_email?: string | null }[];
  followups: { customer_name?: string | null; customer_email?: string | null }[];
}) {
  const wantedName = clean(input.name);
  const wantedEmail = clean(input.email).toLowerCase();
  const emailName = input.enquiries.find((row) => normalise(row.email) === wantedEmail)?.contact_name
    ?? input.questions.find((row) => normalise(row.asker_email) === wantedEmail)?.asker_name
    ?? input.followups.find((row) => normalise(row.customer_email) === wantedEmail)?.customer_name
    ?? '';
  const matchName = wantedName || clean(emailName);
  return wantedEmail
    || normalise(input.enquiries.find((row) => normalise(row.contact_name) === normalise(matchName))?.email)
    || normalise(input.questions.find((row) => normalise(row.asker_name) === normalise(matchName))?.asker_email)
    || normalise(input.followups.find((row) => normalise(row.customer_name) === normalise(matchName))?.customer_email)
    || '';
}

const projectLabel = (status: string) =>
  status === 'completed' ? 'Completed' : status === 'paused' ? 'Paused' : 'Active';

const timelineDate = (value: string) => value.length === 10 ? `${value}T12:00:00Z` : value;

const followupAnchor = (item: Followup, today: string) => {
  if (item.status === 'contacted') return 'contacted';
  if (item.status === 'snoozed') return 'snoozed';
  if (item.status === 'closed') return 'closed';
  return item.due_on > today ? 'upcoming' : 'due';
};

const profileHasEmail = (value: string | null | undefined) => Boolean(value && value.trim());

export function buildCustomerProfile(input: CustomerInput, today = londonToday()): CustomerProfile {
  const preview = Boolean(input.preview);
  const followupHref = (item: Followup) => preview
    ? `/preview?view=follow-ups#${followupAnchor(item, today)}`
    : `/follow-ups?followup=${encodeURIComponent(item.id)}#${followupAnchor(item, today)}`;
  const enquiryHref = (id: string) => preview
    ? `/preview?view=enquiries&enquiry=${encodeURIComponent(id)}#enquiry-detail`
    : `/enquiries?enquiry=${encodeURIComponent(id)}#enquiry-detail`;
  const projectHref = (id: string) => preview
    ? `/preview?view=projects&project=${encodeURIComponent(id)}`
    : `/projects/${encodeURIComponent(id)}`;
  const questionHref = (status: StudioQuestion['status'], id?: string) => preview
    ? `/preview?view=questions#${status === 'waiting' ? 'waiting' : 'answered'}`
    : `/questions${id ? `?question=${encodeURIComponent(id)}` : ''}#${status === 'waiting' ? 'waiting' : 'answered'}`;
  const leadHref = preview ? '/preview?view=growth#pipeline' : '/growth#pipeline';
  const wantedName = clean(input.name);
  const wantedEmail = clean(input.email).toLowerCase();
  const emailName = input.enquiries.find((row) => normalise(row.email) === wantedEmail)?.contact_name
    ?? input.questions.find((row) => normalise(row.asker_email) === wantedEmail)?.asker_name
    ?? input.followups.find((row) => normalise(row.customer_email) === wantedEmail)?.customer_name
    ?? '';
  const matchName = wantedName || clean(emailName);
  const seedEmail = customerSeedEmail({ name: input.name, email: input.email,
    enquiries: input.enquiries, questions: input.questions, followups: input.followups });

  const enquiries = input.enquiries.filter((row) => customerMatch(
    { name: row.contact_name, email: row.email }, matchName, wantedEmail
  ));
  const projects = input.projects.filter((row) => customerMatch(
    { name: row.client_name, email: null }, matchName, wantedEmail
  ));
  const questions = input.questions.filter((row) => customerMatch(
    { name: row.asker_name, email: row.asker_email }, matchName, wantedEmail
  ));
  const followups = input.followups.filter((row) => customerMatch(
    { name: row.customer_name, email: row.customer_email }, matchName, wantedEmail
  ));
  const leads = input.leads.filter((row) => customerMatch(
    { name: row.contact_name || row.name, email: null }, matchName, wantedEmail
  ));
  // Keep the newest 100 messages in time order (oldest first inside the thread).
  const emails = (input.emails ?? [])
    .filter((row) => Boolean(seedEmail) && normalise(row.email) === seedEmail)
    .sort((a, b) => timelineDate(a.at).localeCompare(timelineDate(b.at)))
    .slice(-100);
  const notes = (input.notes ?? [])
    .filter((row) => customerMatch({ name: row.customer_name, email: row.customer_email }, matchName, wantedEmail))
    .sort((a, b) => timelineDate(b.created_at).localeCompare(timelineDate(a.created_at)))
    .slice(0, 100);

  const foundName = [...enquiries.map((row) => row.contact_name), ...questions.map((row) => row.asker_name),
    ...followups.map((row) => row.customer_name), ...leads.map((row) => row.contact_name),
    ...projects.map((row) => row.client_name)].find((value) => clean(value));
  const name = wantedName ? clean(input.name) : clean(foundName) || 'Customer';
  const email = wantedEmail || enquiries.find((row) => row.email)?.email
    || questions.find((row) => row.asker_email)?.asker_email
    || followups.find((row) => row.customer_email)?.customer_email || null;

  const timeline: CustomerTimelineItem[] = [
    ...enquiries.map((row) => ({
      id: `enquiry-${row.id}`,
      kind: 'enquiry' as const,
      at: row.received_at ?? '',
      title: row.reference ? `Enquiry ${row.reference}` : 'Website enquiry',
      detail: [row.enquiry_type, row.status].filter(Boolean).join(' · ') || 'Website enquiry',
      href: enquiryHref(row.id)
    })),
    ...projects.map((row) => ({
      id: `project-${row.id}`,
      kind: 'project' as const,
      at: row.completed_on || row.updated_at || '',
      title: row.title,
      detail: [row.project_type, stageLabel(row.project_type, row.workflow_key, row.current_stage), projectLabel(row.status)].filter(Boolean).join(' · '),
      href: projectHref(row.id)
    })),
    ...questions.map((row) => ({
      id: `question-${row.id}`,
      kind: 'question' as const,
      at: row.created_at,
      title: row.question,
      detail: `${questionStatuses[row.status]} · ${questionCategories[row.category]}`,
      href: questionHref(row.status, row.id)
    })),
    ...followups.map((row) => ({
      id: `followup-${row.id}`,
      kind: 'follow-up' as const,
      at: row.status === 'contacted' ? row.last_contact_on ?? row.updated_at
        : row.status === 'closed' ? row.closed_on ?? row.updated_at
          : row.status === 'snoozed' ? row.snoozed_until ?? row.updated_at : row.due_on,
      title: followupReasons[row.reason],
      detail: row.status === 'open'
        ? `${short(row.detail)} · ${followupDueText(row.due_on, today)}`
        : short(row.detail),
      href: followupHref(row)
    })),
    ...leads.map((row) => ({
      id: `lead-${row.id}`,
      kind: 'lead' as const,
      at: row.outcome_on || row.updated_at || row.created_at,
      title: row.name,
      detail: [row.stage === 'new' ? 'New lead' : row.stage === 'scoping' ? 'Scoping'
        : row.stage === 'proposal' ? 'Proposal sent' : row.stage === 'won' ? 'Won' : 'Lost',
      formatPounds(row.value_pence), growthChannels[row.channel]].join(' · '),
      href: leadHref
    })),
    ...notes.map((row) => ({
      id: `note-${row.id}`,
      kind: 'note' as const,
      at: row.created_at,
      title: 'Studio note',
      detail: short(row.body, 160),
      href: row.project_id ? projectHref(row.project_id) : '#customer-timeline'
    })),
    ...emails.map((row) => ({
      id: `email-${row.id}`,
      kind: 'email' as const,
      at: row.at,
      title: row.direction === 'out' ? `Email sent: ${row.subject}` : `Email received: ${row.subject}`,
      detail: [row.direction === 'out' ? 'From the studio' : 'From the client',
        row.direction === 'out' && row.status ? row.status : null,
        row.delivery_status === 'delivered' ? 'Delivered'
          : row.delivery_status === 'delayed' ? 'Delayed'
            : row.delivery_status === 'bounced' ? 'Bounced'
              : row.delivery_status === 'complained' ? 'Spam complaint' : null,
        row.failure_reason].filter(Boolean).join(' · ') || 'Email',
      href: '#email-thread',
      ...(row.direction === 'out' && row.task_id
        ? { taskHref: `/?task=${encodeURIComponent(row.task_id)}#review` } : {})
    }))
  ].sort((a, b) => timelineDate(b.at).localeCompare(timelineDate(a.at)));

  const waitingQuestion = questions.find((row) => row.status === 'waiting');
  const dueFollowup = followups.find((row) => row.status === 'open' && row.due_on <= today);
  const newEnquiry = enquiries.find((row) => !row.status || /new|open|await/i.test(row.status));
  const openLead = leads.filter((row) => isOpenStage(row.stage))
    .sort((a, b) => (a.next_on ?? '9999').localeCompare(b.next_on ?? '9999')
      || (b.value_pence ?? 0) - (a.value_pence ?? 0))[0];
  const activeProject = projects.find((row) => row.status === 'active' || row.status === 'paused');
  const latestInbound = [...emails].reverse().find((row) => row.direction === 'in');

  const nextStep: CustomerNextStep | null = waitingQuestion
    ? {
      label: 'Answer the question',
      detail: `${name} is waiting for an answer. ${waitingText(daysWaiting(waitingQuestion.created_at, today))}. A suggested reply is ready.`,
      href: questionHref('waiting', waitingQuestion.id), tone: 'now',
      why: `A customer question is first because ${firstWord(name)} is waiting on you to answer it. Answering first keeps the reply promise.`,
      waitingOn: 'you', waitingDays: daysWaiting(waitingQuestion.created_at, today) ?? undefined,
      since: waitingQuestion.created_at, quick: null
    }
    : dueFollowup
      ? {
        label: `Contact ${firstWord(name)}`,
        detail: `${followupReasons[dueFollowup.reason]} · ${followupDueText(dueFollowup.due_on, today)}.`,
        href: preview ? '/preview?view=follow-ups#due' : `/follow-ups?followup=${encodeURIComponent(dueFollowup.id)}#due`, tone: 'now',
        why: `A follow-up is first because it is due and waiting on you to contact ${firstWord(name)}.`,
        waitingOn: 'you', waitingDays: daysWaiting(dueFollowup.due_on, today) ?? undefined,
        since: dueFollowup.due_on, quick: null
      }
      : newEnquiry
        ? {
          label: latestInbound ? 'Write a reply' : 'Reply to the enquiry',
          detail: `${firstWord(name)} has not had a reply yet. ${waitingText(daysWaiting(newEnquiry.received_at, today))}. A quick answer keeps the lead warm.`,
          href: latestInbound && !preview ? '#email-thread' : enquiryHref(newEnquiry.id), tone: 'now',
          why: `A new enquiry is first because ${firstWord(name)} is waiting on you for a first reply.`,
          waitingOn: 'you', waitingDays: daysWaiting(newEnquiry.received_at, today) ?? undefined,
          since: newEnquiry.received_at ?? undefined,
          quick: latestInbound && profileHasEmail(seedEmail) ? 'reply' : null
        }
        : openLead
          ? {
            label: openLead.next_step ? short(openLead.next_step, 60) : 'Move the lead',
            detail: `${formatPounds(openLead.value_pence)} of possible work. ${openLead.next_on ? `Next date ${openLead.next_on}.` : 'Set the next date.'}`,
            href: leadHref, tone: 'grow',
            why: `No question or follow-up is waiting, so the open lead is next. ${openLead.next_on && openLead.next_on < today ? `Its next date was ${openLead.next_on}, so it is overdue.` : openLead.next_on === today ? 'Its next date is today.' : 'It waits on the studio to move it forward.'}`,
            waitingOn: 'studio', waitingDays: daysWaiting(openLead.last_contact_on ?? openLead.updated_at, today) ?? undefined,
            since: openLead.last_contact_on ?? openLead.updated_at ?? undefined, quick: null
          }
          : activeProject
            ? {
              label: 'Open the project',
              detail: `${activeProject.title} is ${projectLabel(activeProject.status).toLowerCase()} at ${stageLabel(activeProject.project_type, activeProject.workflow_key, activeProject.current_stage)}.`,
              href: projectHref(activeProject.id), tone: 'web',
              why: `Nothing is waiting on you. The ${projectLabel(activeProject.status).toLowerCase()} project is the only open work, last updated ${waitingText(daysWaiting(activeProject.updated_at, today)).toLowerCase()}.`,
              waitingOn: 'none', waitingDays: daysWaiting(activeProject.updated_at, today) ?? undefined,
              since: activeProject.updated_at ?? undefined, quick: null
            }
            : null;

  return { name, email, enquiries, projects, questions, followups, leads, emails, timeline, nextStep };
}

const londonDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
});

/** The Europe/London calendar day for a date or timestamp, as YYYY-MM-DD. */
export function customerLondonDay(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return londonDay.format(date);
}

/** Whole days between a record date and the London today value. Never negative. */
export function daysWaiting(value: string | null | undefined, today: string): number | null {
  const day = customerLondonDay(value);
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const from = Date.parse(`${day}T00:00:00Z`);
  const to = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/** Short plain-English waiting time for a next-step reason. */
export function waitingText(days: number | null | undefined): string {
  if (days === null || days === undefined) return 'Waiting for a date';
  if (days <= 0) return 'Waiting since today';
  return days === 1 ? 'Waiting 1 day' : `Waiting ${days} days`;
}

export interface CustomerCandidate {
  name: string;
  email: string | null;
  enquiries: number;
  projects: number;
  questions: number;
  followups: number;
  leads: number;
  total: number;
  lastAt: string | null;
  href: string;
}

export type CustomerSourceInput = Pick<CustomerInput, 'enquiries' | 'projects' | 'questions' | 'followups' | 'leads'>;

/** Every person the studio records know about, grouped by email then name. */
export function customerRoster(input: CustomerSourceInput): CustomerCandidate[] {
  const groups = new Map<string, CustomerCandidate>();
  const ensure = (name: string, email: string | null): CustomerCandidate => {
    const cleanName = clean(name) || 'Unnamed contact';
    const cleanEmail = normalise(email) || null;
    const key = cleanEmail ? `email:${cleanEmail}` : `name:${cleanName.toLowerCase()}`;
    const existing = groups.get(key);
    if (existing) return existing;
    const created: CustomerCandidate = {
      name: cleanName, email: cleanEmail, enquiries: 0, projects: 0, questions: 0, followups: 0, leads: 0,
      total: 0, lastAt: null, href: customerHref(cleanName, cleanEmail ?? undefined)
    };
    groups.set(key, created);
    return created;
  };
  const bump = (candidate: CustomerCandidate, kind: keyof Pick<CustomerCandidate, 'enquiries' | 'projects' | 'questions' | 'followups' | 'leads'>, at?: string | null) => {
    candidate[kind] += 1;
    candidate.total += 1;
    if (at && (!candidate.lastAt || timelineDate(at) > timelineDate(candidate.lastAt))) candidate.lastAt = at;
  };
  const attachNameOnly = (base: { name: string; email: string | null }) => {
    const matches = [...groups.values()].filter((row) => row.name.toLowerCase() === clean(base.name).toLowerCase());
    return matches.length ? matches : [ensure(base.name, base.email)];
  };

  for (const row of input.enquiries) {
    if (!clean(row.contact_name) && !normalise(row.email)) continue;
    bump(ensure(row.contact_name ?? '', row.email ?? null), 'enquiries', row.received_at);
  }
  for (const row of input.questions) {
    if (!clean(row.asker_name) && !normalise(row.asker_email)) continue;
    bump(ensure(row.asker_name ?? '', row.asker_email ?? null), 'questions', row.created_at);
  }
  for (const row of input.followups) {
    if (!clean(row.customer_name) && !normalise(row.customer_email)) continue;
    bump(ensure(row.customer_name ?? '', row.customer_email ?? null), 'followups', row.updated_at);
  }
  for (const row of input.projects) {
    if (!clean(row.client_name)) continue;
    for (const candidate of attachNameOnly({ name: row.client_name ?? '', email: null })) {
      bump(candidate, 'projects', row.updated_at ?? row.completed_on);
    }
  }
  for (const row of input.leads) {
    const name = row.contact_name || row.name;
    if (!clean(name)) continue;
    for (const candidate of attachNameOnly({ name, email: null })) {
      bump(candidate, 'leads', row.updated_at ?? row.created_at);
    }
  }
  return [...groups.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name) || (a.email ?? '').localeCompare(b.email ?? ''));
}

/** People matching the selected name or exact email. Several rows means the name is ambiguous. */
export function customerCandidates(input: CustomerSourceInput, name?: string | null, email?: string | null): CustomerCandidate[] {
  const roster = customerRoster(input);
  const wantedEmail = normalise(email);
  const wantedName = normalise(name);
  if (wantedEmail) {
    const byEmail = roster.filter((row) => row.email === wantedEmail);
    if (byEmail.length) return byEmail;
  }
  if (wantedName) return roster.filter((row) => row.name.toLowerCase() === wantedName);
  return [];
}

/** Free-text directory search over names and emails, best matches first. */
export function searchCustomers(input: CustomerSourceInput, query: string): CustomerCandidate[] {
  const term = normalise(query);
  if (!term) return [];
  const rank = (row: CustomerCandidate) => row.email === term || row.name.toLowerCase() === term ? 0
    : row.email?.startsWith(term) || row.name.toLowerCase().startsWith(term) ? 1 : 2;
  return customerRoster(input)
    .filter((row) => row.name.toLowerCase().includes(term) || (row.email ?? '').includes(term))
    .sort((a, b) => rank(a) - rank(b) || b.total - a.total || a.name.localeCompare(b.name));
}

/** True when the profile should not merge two people who share a name. */
export function customerIsAmbiguous(candidates: CustomerCandidate[], email?: string | null): boolean {
  return !normalise(email) && candidates.length > 1;
}

export interface CustomerReplyDraft {
  recipient: string;
  subject: string;
  body: string;
  parent: string;
  references: string;
}

/** The parent headers for a reply: the newest client message on record. */
export function customerReplyParent(emails: CustomerEmail[]): { parent: string; references: string } {
  const latestInbound = [...emails].reverse().find((message) => message.direction === 'in');
  return { parent: latestInbound?.message_id ?? '', references: latestInbound?.references ?? '' };
}

/** Default subject for a reply, without stacking Re: prefixes. */
export function customerReplySubject(emails: CustomerEmail[]): string {
  const latestInbound = [...emails].reverse().find((message) => message.direction === 'in');
  if (!latestInbound) return 'Re: your enquiry';
  const subject = (latestInbound.subject ?? '').trim() || 'your enquiry';
  return (subject.toLowerCase().startsWith('re:') ? subject : `Re: ${subject}`).slice(0, 160);
}

export interface CustomerReplyProblem {
  field: 'recipient' | 'subject' | 'body' | 'confirm';
  message: string;
}

/** Validation shared by the reply composer and the server action. */
export function customerReplyProblem(input: {
  recipient?: string | null; subject?: string | null; body?: string | null; confirmed?: boolean;
}): CustomerReplyProblem | null {
  const recipient = clean(input.recipient).toLowerCase();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient) || recipient.length > 254) {
    return { field: 'recipient', message: 'The customer has no valid email address.' };
  }
  const subject = clean(input.subject);
  if (subject.length < 1 || subject.length > 160 || /[\u0000-\u001f]/.test(subject)) {
    return { field: 'subject', message: 'Add a subject under 160 characters.' };
  }
  const body = (input.body ?? '').trim();
  if (body.length < 1 || body.length > 8000) {
    return { field: 'body', message: 'Write a message under 8,000 characters.' };
  }
  if (!input.confirmed) {
    return { field: 'confirm', message: 'Confirm that you checked the exact recipient, subject and message before queueing.' };
  }
  return null;
}

const sampleEnquiries: EnquirySummary[] = [{
  id: 'sample-enquiry-home', reference: 'ENQ-024', contact_name: 'Alex Sample', email: 'alex@example.com',
  enquiry_type: 'Residential', status: 'New', received_at: '2026-12-08T10:00:00Z'
}];

const sampleProjects: CustomerProject[] = [{
  id: 'sample-residential', title: 'Garden Room Residence', project_type: 'Residential',
  client_name: 'Alex Sample', status: 'active', current_stage: 3, updated_at: '2026-12-10T10:00:00Z'
}];

const sampleQuestions: StudioQuestion[] = [{
  id: 'sample-question-fees', question: 'Do you charge for the first consultation?',
  public_question: null, asker_name: 'Alex Sample', asker_email: 'alex@example.com', source: 'email',
  category: 'pricing', status: 'waiting', answer: null, answered_at: null,
  reply_status: 'not_sent', reply_sent_at: null,
  created_at: '2026-12-09T09:20:00Z', updated_at: '2026-12-09T09:20:00Z'
}];

const sampleFollowups: Followup[] = [{
  id: 'sample-followup-alex', customer_name: 'Alex Sample', customer_email: 'alex@example.com',
  reason: 'reply', detail: 'Asked whether the first consultation is charged, and what the fee includes.',
  due_on: '2026-12-09', status: 'open', source: 'manual', source_id: null,
  last_contact_on: null, snoozed_until: null, closed_on: null,
  message_status: 'none', message_sent_at: null,
  created_at: '2026-12-09T09:00:00Z', updated_at: '2026-12-09T09:00:00Z'
}];

const sampleEmails: CustomerEmail[] = [{
  id: 'sample-email-in', direction: 'in', email: 'alex@example.com',
  subject: 'Re: Your quote from Own. Interior Design (v1 · ENQ-024)',
  body: 'Thank you. The scope looks right. Can we keep the garden room in the first phase?',
  at: '2026-12-10T16:40:00Z', status: 'review'
}, {
  id: 'sample-email-out', direction: 'out', email: 'alex@example.com',
  subject: 'Your quote from Own. Interior Design (v1 · ENQ-024)',
  body: 'Hello Alex,\n\nYour quote is attached. It is valid for 30 days.',
  at: '2026-12-09T11:10:00Z', status: 'sent', delivery_status: 'delivered'
}];

const sampleLeads: Opportunity[] = [{
  id: 'sample-lead-garden', name: 'Garden room, West Bridgford', channel: 'website', stage: 'scoping',
  value_pence: 1_850_000, contact_name: 'Alex Sample', source_note: 'Website enquiry, 8 December',
  next_step: 'Send the fee proposal', next_on: '2026-12-12', last_contact_on: '2026-12-08',
  lesson: null, outcome_on: null, campaign_id: null, source_enquiry_id: 'sample-enquiry-home',
  created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-10T10:00:00Z'
}];

/** Preview records for one customer. The same builder runs in the real page. */
export function demoCustomer(name = 'Alex Sample') {
  return buildCustomerProfile({
    name, email: name === 'Alex Sample' ? 'alex@example.com' : null,
    enquiries: sampleEnquiries, projects: sampleProjects, questions: sampleQuestions,
    followups: sampleFollowups, leads: sampleLeads, emails: sampleEmails, preview: true
  }, '2026-12-11');
}
