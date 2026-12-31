import { followupDueText, followupReasons, type Followup } from './followups.ts';
import { formatPounds, growthChannels, isOpenStage, londonToday, type Opportunity } from './growth.ts';
import { stages } from './project.ts';
import { questionCategories, questionStatuses, type StudioQuestion } from './questions.ts';
import type { EnquirySummary } from './studio.ts';

export interface CustomerProject {
  id: string;
  title: string;
  project_type: string;
  client_name: string | null;
  status: string;
  current_stage: number;
  completed_on?: string | null;
  updated_at?: string | null;
}

export type CustomerItemKind = 'enquiry' | 'project' | 'question' | 'follow-up' | 'lead' | 'email';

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
}

export interface CustomerNextStep {
  label: string;
  detail: string;
  href: string;
  tone: 'now' | 'grow' | 'web';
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

const stageLabel = (stage: number) => stages[stage]?.[0] ?? 'In progress';

const projectLabel = (status: string) =>
  status === 'completed' ? 'Completed' : status === 'paused' ? 'Paused' : 'Active';

const timelineDate = (value: string) => value.length === 10 ? `${value}T12:00:00Z` : value;

const followupAnchor = (item: Followup, today: string) => {
  if (item.status === 'contacted') return 'contacted';
  if (item.status === 'snoozed') return 'snoozed';
  if (item.status === 'closed') return 'closed';
  return item.due_on > today ? 'upcoming' : 'due';
};

export function buildCustomerProfile(input: CustomerInput, today = londonToday()): CustomerProfile {
  const preview = Boolean(input.preview);
  const followupHref = (item: Followup) => preview
    ? `/preview?view=follow-ups#${followupAnchor(item, today)}`
    : `/follow-ups#${followupAnchor(item, today)}`;
  const enquiryHref = (id: string) => preview
    ? `/preview?view=enquiries&enquiry=${encodeURIComponent(id)}#enquiry-detail`
    : `/enquiries?enquiry=${encodeURIComponent(id)}#enquiry-detail`;
  const projectHref = (id: string) => preview
    ? `/preview?view=projects&project=${encodeURIComponent(id)}`
    : `/projects/${encodeURIComponent(id)}`;
  const questionHref = (status: StudioQuestion['status']) => preview
    ? `/preview?view=questions#${status === 'waiting' ? 'waiting' : 'answered'}`
    : `/questions#${status === 'waiting' ? 'waiting' : 'answered'}`;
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
  const emails = (input.emails ?? [])
    .filter((row) => Boolean(seedEmail) && normalise(row.email) === seedEmail)
    .sort((a, b) => timelineDate(a.at).localeCompare(timelineDate(b.at)))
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
      detail: [row.project_type, stageLabel(row.current_stage), projectLabel(row.status)].filter(Boolean).join(' · '),
      href: projectHref(row.id)
    })),
    ...questions.map((row) => ({
      id: `question-${row.id}`,
      kind: 'question' as const,
      at: row.created_at,
      title: row.question,
      detail: `${questionStatuses[row.status]} · ${questionCategories[row.category]}`,
      href: questionHref(row.status)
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
      href: '#email-thread'
    }))
  ].sort((a, b) => timelineDate(b.at).localeCompare(timelineDate(a.at)));

  const waitingQuestion = questions.find((row) => row.status === 'waiting');
  const dueFollowup = followups.find((row) => row.status === 'open' && row.due_on <= today);
  const newEnquiry = enquiries.find((row) => !row.status || /new|open|await/i.test(row.status));
  const openLead = leads.filter((row) => isOpenStage(row.stage))
    .sort((a, b) => (a.next_on ?? '9999').localeCompare(b.next_on ?? '9999')
      || (b.value_pence ?? 0) - (a.value_pence ?? 0))[0];
  const activeProject = projects.find((row) => row.status === 'active' || row.status === 'paused');

  const nextStep: CustomerNextStep | null = waitingQuestion
    ? {
      label: 'Answer the question',
      detail: `${name} is waiting for an answer. A suggested reply is ready.`,
      href: questionHref('waiting'), tone: 'now'
    }
    : dueFollowup
      ? {
        label: `Contact ${firstWord(name)}`,
        detail: `${followupReasons[dueFollowup.reason]} · ${followupDueText(dueFollowup.due_on, today)}.`,
        href: preview ? '/preview?view=follow-ups#due' : '/follow-ups#due', tone: 'now'
      }
      : newEnquiry
        ? {
          label: 'Reply to the enquiry',
          detail: `${firstWord(name)} has not had a reply yet. A quick answer keeps the lead warm.`,
          href: enquiryHref(newEnquiry.id), tone: 'now'
        }
        : openLead
          ? {
            label: openLead.next_step ? short(openLead.next_step, 60) : 'Move the lead',
            detail: `${formatPounds(openLead.value_pence)} of possible work. ${openLead.next_on ? `Next date ${openLead.next_on}.` : 'Set the next date.'}`,
            href: leadHref, tone: 'grow'
          }
          : activeProject
            ? {
              label: 'Open the project',
              detail: `${activeProject.title} is ${projectLabel(activeProject.status).toLowerCase()} at ${stageLabel(activeProject.current_stage)}.`,
              href: projectHref(activeProject.id), tone: 'web'
            }
            : null;

  return { name, email, enquiries, projects, questions, followups, leads, emails, timeline, nextStep };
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
