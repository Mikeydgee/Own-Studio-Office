import { daysSince, formatPounds, growthDate } from './growth.ts';
import type { QuoteDocumentRecord } from './quote-document.ts';
import { newestQuoteDocument } from './quote-document.ts';

export const enquiryStatuses = {
  new: 'New', contacted: 'Contacted', brief_sent: 'Brief sent', quoted: 'Quoted', won: 'Won', lost: 'Lost'
} as const;

export type EnquiryStatus = keyof typeof enquiryStatuses;

export interface EnquiryProgress {
  enquiry_id: string;
  status: EnquiryStatus;
  owner_note: string;
  quote_pence?: number | null;
  quote_sent_on?: string | null;
}

/** What the studio needs from the browser after a form fails validation. */
export interface EnquiryActionState {
  error?: string;
  values?: Record<string, string>;
}

export interface EnquiryProjectLink {
  id: string;
  title: string;
  status?: string | null;
}

export interface EnquiryLeadLink {
  id: string;
  name: string;
  stage: string;
  valuePence: number | null;
  nextStep: string | null;
  nextOn: string | null;
}

export const enquiryLeadStages: Record<string, string> = {
  new: 'New', scoping: 'Scoping', proposal: 'Proposal', won: 'Won', lost: 'Lost'
};

export type EnquiryFilter = 'all' | 'new' | 'active' | 'won' | 'lost';

export const enquiryFilters: { key: EnquiryFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'new', label: 'New' },
  { key: 'active', label: 'Active' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' }
];

export function parseEnquiryFilter(value: unknown): EnquiryFilter {
  return typeof value === 'string' && enquiryFilters.some((filter) => filter.key === value)
    ? value as EnquiryFilter : 'all';
}

/** The list filter an enquiry belongs to, once its pipeline state is known. */
export function enquiryFilterOf(status: EnquiryStatus | null | undefined): EnquiryFilter | 'unknown' {
  if (!status) return 'unknown';
  if (status === 'new') return 'new';
  if (status === 'contacted' || status === 'brief_sent' || status === 'quoted') return 'active';
  return status;
}

/** A short, one-paragraph preview of the brief for the list. */
export function enquirySummary(brief: string | null | undefined, limit = 140) {
  const clean = (brief ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'No brief was supplied with this enquiry.';
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  const kept = lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${kept.replace(/[\s,.;:–-]+$/, '')}…`;
}

function dateLabel(value: string | null | undefined) {
  const date = value?.slice(0, 10);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T12:00:00Z`))) return '';
  return growthDate(date);
}

function waitingText(receivedAt: string | null | undefined, today: string) {
  const date = receivedAt?.slice(0, 10);
  const label = dateLabel(date);
  if (!date || !label) return '';
  const days = daysSince(date, today);
  if (days <= 0) return ` Received today, ${label}.`;
  return ` Received ${label}, ${days} ${days === 1 ? 'day' : 'days'} ago.`;
}

export type EnquiryWait = 'owner' | 'customer' | 'worker' | 'team' | 'none';
export type EnquiryTone = 'now' | 'wait' | 'good' | 'done';
export type EnquiryAction = 'none' | 'pipeline' | 'quote' | 'proposal' | 'send' | 'project' | 'retry' | 'task' | 'growth' | 'followups';

export interface EnquiryStep {
  /** The plain state shown on the card, such as "No reply yet". */
  state: string;
  /** Why it is here and what is missing or waiting. */
  reason: string;
  /** The one next step. */
  nextStep: string;
  wait: EnquiryWait;
  /** True when only the studio owner can do the next step. */
  ownerOnly: boolean;
  tone: EnquiryTone;
  action: EnquiryAction;
}

export interface EnquiryStepInput {
  status?: EnquiryStatus | null;
  /** False when the pipeline table could not be read. */
  pipelineKnown: boolean;
  owner: boolean;
  outbound: boolean;
  /** Quote documents for this enquiry. Owner data only. */
  documents?: QuoteDocumentRecord[];
  /** False when the documents could not be read. Ignored for staff. */
  documentsKnown?: boolean;
  quotePence?: number | null;
  quoteSentOn?: string | null;
  project?: EnquiryProjectLink | null;
  /** True when the owner marked the enquiry as not a lead. Owner data only. */
  skipped?: boolean;
  skippedAt?: string | null;
  hasEmail: boolean;
  receivedAt?: string | null;
  today: string;
}

/**
 * One plain-English step for an enquiry. Staff get the same stage picture
 * without money, proposal PDF or lead details; the owner gets the exact
 * missing piece and the next action.
 */
export function enquiryStep(input: EnquiryStepInput): EnquiryStep {
  const owner = input.owner;
  if (!input.pipelineKnown) {
    return {
      state: 'Status unavailable', reason: 'The pipeline could not be loaded, so this enquiry may be further along.',
      nextStep: 'Refresh the page to try again.', wait: 'none', ownerOnly: false, tone: 'wait', action: 'none'
    };
  }
  const status = input.status ?? 'new';
  if (input.project) {
    return {
      state: 'Project created', reason: `Converted to the project “${input.project.title}”.`,
      nextStep: 'Open the project to continue the work.', wait: 'team', ownerOnly: false, tone: 'good', action: 'project'
    };
  }
  if (owner && input.skipped) {
    const when = dateLabel(input.skippedAt);
    return {
      state: 'Not a lead',
      reason: `Marked as not a lead${when ? ` on ${when}` : ''}. Future syncs will not create a lead for this enquiry.`,
      nextStep: 'No action needed unless this becomes a real job.', wait: 'none', ownerOnly: true, tone: 'done', action: 'none'
    };
  }

  if (!owner) {
    switch (status) {
      case 'new':
        return {
          state: 'No reply yet', reason: `No reply has been sent yet.${waitingText(input.receivedAt, input.today)}`,
          nextStep: 'Start a task for Pam to draft the reply.', wait: 'team', ownerOnly: false, tone: 'now', action: 'task'
        };
      case 'contacted':
        return {
          state: 'Contact made', reason: 'The customer has been contacted. No quote is recorded yet.',
          nextStep: 'Start a task if the brief or reply needs checking.', wait: 'team', ownerOnly: false, tone: 'wait', action: 'task'
        };
      case 'brief_sent':
        return {
          state: 'Quote needed', reason: 'The brief is sent and the customer is waiting for the owner’s quote.',
          nextStep: 'The owner records the quote next.', wait: 'owner', ownerOnly: true, tone: 'wait', action: 'none'
        };
      case 'quoted':
        return {
          state: 'Quote sent', reason: 'The quote is with the customer for a decision.',
          nextStep: 'No action needed now. The owner follows up if there is no reply after five days.',
          wait: 'customer', ownerOnly: false, tone: 'wait', action: 'none'
        };
      case 'won':
        return {
          state: 'Won', reason: 'The studio won this work. No project is linked yet.',
          nextStep: 'Start a project from this enquiry.', wait: 'team', ownerOnly: false, tone: 'good', action: 'project'
        };
      case 'lost':
        return {
          state: 'Lost', reason: 'The enquiry was marked lost.',
          nextStep: 'No action needed unless the customer returns.', wait: 'none', ownerOnly: false, tone: 'done', action: 'none'
        };
    }
  }

  switch (status) {
    case 'new':
      return {
        state: 'No reply yet', reason: `No reply has been sent yet.${waitingText(input.receivedAt, input.today)}`,
        nextStep: input.hasEmail
          ? 'Reply to the enquiry, then move the pipeline to Contacted.'
          : 'No email address is on record. Reply by phone or find the address first.',
        wait: 'owner', ownerOnly: true, tone: 'now', action: 'pipeline'
      };
    case 'contacted':
      return {
        state: 'Reply sent', reason: 'The customer has been contacted. No quote is recorded yet.',
        nextStep: 'Send the brief, then move the pipeline to Brief sent.',
        wait: 'owner', ownerOnly: true, tone: 'now', action: 'pipeline'
      };
    case 'brief_sent':
      return {
        state: 'Quote needed', reason: 'The brief is sent and the customer is waiting for a quote.',
        nextStep: 'Record the quote amount and date.', wait: 'owner', ownerOnly: true, tone: 'now', action: 'quote'
      };
    case 'quoted': {
      if (input.quotePence === null || input.quotePence === undefined) {
        return {
          state: 'Quote amount missing', reason: 'The pipeline says Quoted, but no quote amount is recorded.',
          nextStep: 'Record the quote amount and date.', wait: 'owner', ownerOnly: true, tone: 'now', action: 'quote'
        };
      }
      const amount = formatPounds(input.quotePence);
      const sent = dateLabel(input.quoteSentOn);
      if (input.documentsKnown === false) {
        return {
          state: 'Quote recorded',
          reason: `A quote of ${amount} is recorded${sent ? `, sent ${sent}` : ''}. The proposal PDF state could not be loaded.`,
          nextStep: 'Refresh the page to check the proposal.', wait: 'none', ownerOnly: true, tone: 'wait', action: 'none'
        };
      }
      const latest = newestQuoteDocument(input.documents ?? []);
      if (!latest) {
        return {
          state: 'Proposal PDF not made',
          reason: `A quote of ${amount} is recorded${sent ? `, sent ${sent}` : ''}. The proposal PDF has not been made.`,
          nextStep: input.outbound
            ? 'Create the proposal PDF, then preview the exact email before sending.'
            : 'Create the proposal PDF and send it from the studio mailbox. Email sending is not configured.',
          wait: 'owner', ownerOnly: true, tone: 'now', action: 'proposal'
        };
      }
      if (latest.status === 'draft') {
        return {
          state: 'Proposal ready to send',
          reason: `Proposal version ${latest.version} was made for ${formatPounds(latest.total_pence)}. ${input.outbound
            ? 'It waits for your approval before it can be queued.' : 'Email sending is not configured, so it cannot be queued from here.'}`,
          nextStep: input.outbound ? 'Preview the exact email and queue the proposal.' : 'Download the PDF and send it from the studio mailbox.',
          wait: input.outbound ? 'owner' : 'none', ownerOnly: true, tone: input.outbound ? 'now' : 'wait',
          action: input.outbound ? 'send' : 'none'
        };
      }
      if (latest.status === 'queued') {
        return {
          state: 'Proposal queued', reason: `Proposal version ${latest.version} is queued and waits for the email worker.`,
          nextStep: 'No action needed unless the send needs attention.', wait: 'worker', ownerOnly: true, tone: 'wait', action: 'none'
        };
      }
      if (latest.status === 'attention') {
        return {
          state: 'Proposal send needs attention',
          reason: latest.failure_reason?.trim() || `Proposal version ${latest.version} could not be sent.`,
          nextStep: 'Check the reason and retry the send.', wait: 'owner', ownerOnly: true, tone: 'now', action: 'retry'
        };
      }
      const docSent = dateLabel(latest.sent_on);
      return {
        state: 'Quote awaiting reply', reason: `Proposal version ${latest.version} was sent${docSent ? ` on ${docSent}` : ''}. The customer is deciding.`,
        nextStep: 'Follow up if there is no reply after five days.', wait: 'customer', ownerOnly: true, tone: 'wait', action: 'followups'
      };
    }
    case 'won':
      return {
        state: 'Won', reason: 'The studio won this work. No project is linked yet.',
        nextStep: 'Create the project from this enquiry.', wait: 'owner', ownerOnly: false, tone: 'good', action: 'project'
      };
    case 'lost':
      return {
        state: 'Lost', reason: 'The enquiry was marked lost.',
        nextStep: 'Record the lesson in Growth so the studio learns from it.', wait: 'owner', ownerOnly: true, tone: 'done', action: 'growth'
      };
  }
}

export interface EnquiryFlag {
  key: string;
  label: string;
  ownerOnly: boolean;
  tone: 'now' | 'wait' | 'good' | 'warn';
}

export interface EnquiryFlagsInput {
  status?: EnquiryStatus | null;
  pipelineKnown: boolean;
  owner: boolean;
  outbound: boolean;
  documents?: QuoteDocumentRecord[];
  documentsKnown?: boolean;
  quotePence?: number | null;
  project?: EnquiryProjectLink | null;
  lead?: EnquiryLeadLink | null;
  skipped?: boolean;
  taskCount?: number;
  countsKnown?: boolean;
  hasEmail: boolean;
}

/** Small labels for what is missing or attached to an enquiry. */
export function enquiryFlags(input: EnquiryFlagsInput): EnquiryFlag[] {
  const flags: EnquiryFlag[] = [];
  const status = input.status ?? 'new';
  const open = input.pipelineKnown && status !== 'won' && status !== 'lost';
  if (input.pipelineKnown) {
    if (input.project) flags.push({ key: 'project', label: 'Project linked', ownerOnly: false, tone: 'good' });
    if (input.countsKnown !== false && (input.taskCount ?? 0) > 0) {
      const count = input.taskCount ?? 0;
      flags.push({ key: 'tasks', label: `${count} ${count === 1 ? 'task' : 'tasks'} linked`, ownerOnly: false, tone: 'good' });
    }
  }
  if (!input.hasEmail) flags.push({ key: 'no-email', label: 'No email on record', ownerOnly: false, tone: 'warn' });
  if (open && !input.outbound) flags.push({ key: 'email-off', label: 'Email not configured', ownerOnly: false, tone: 'warn' });

  if (input.pipelineKnown && input.owner) {
    if (input.skipped) {
      flags.push({ key: 'skipped', label: 'Not a lead', ownerOnly: true, tone: 'wait' });
    } else if (input.lead) {
      flags.push({
        key: 'lead', label: `Lead · ${enquiryLeadStages[input.lead.stage] ?? input.lead.stage}`,
        ownerOnly: true, tone: 'good'
      });
    }
    if (input.quotePence !== null && input.quotePence !== undefined) {
      flags.push({ key: 'quote', label: `${formatPounds(input.quotePence)} quote`, ownerOnly: true, tone: 'wait' });
    }
    const latest = newestQuoteDocument(input.documents ?? []);
    if (status === 'quoted' && input.quotePence !== null && input.quotePence !== undefined && input.documentsKnown !== false) {
      if (!latest) flags.push({ key: 'pdf-missing', label: 'Proposal PDF not made', ownerOnly: true, tone: 'now' });
      else if (latest.status === 'draft') flags.push({ key: 'pdf-draft', label: `Proposal v${latest.version} ready to send`, ownerOnly: true, tone: 'now' });
      else if (latest.status === 'queued') flags.push({ key: 'pdf-queued', label: `Proposal v${latest.version} queued`, ownerOnly: true, tone: 'wait' });
      else if (latest.status === 'attention') flags.push({ key: 'pdf-attention', label: `Proposal v${latest.version} needs attention`, ownerOnly: true, tone: 'warn' });
      else flags.push({ key: 'pdf-sent', label: `Proposal v${latest.version} sent`, ownerOnly: true, tone: 'good' });
    }
  }
  return flags;
}

export const visibleEnquiryFlags = (flags: EnquiryFlag[], owner: boolean) =>
  flags.filter((flag) => owner || !flag.ownerOnly);

export interface ProjectReferenceRow {
  id: string;
  title: string;
  status?: string | null;
  source_ref?: string | null;
  source_enquiry_id?: string | null;
}

/**
 * Link enquiries to their projects. A project created before the enquiry id
 * was stored still links when its source_ref is the enquiry reference.
 */
export function linkEnquiryProjects(
  enquiries: { id: string; reference?: string | null }[],
  projects: ProjectReferenceRow[]
): Record<string, EnquiryProjectLink> {
  const linked: Record<string, EnquiryProjectLink> = {};
  for (const enquiry of enquiries) {
    const byId = projects.find((project) => project.source_enquiry_id === enquiry.id);
    const reference = enquiry.reference?.trim();
    const byReference = !byId && reference
      ? projects.find((project) => !project.source_enquiry_id && project.source_ref?.trim() === reference)
      : undefined;
    const match = byId ?? byReference;
    if (match) linked[enquiry.id] = { id: match.id, title: match.title, status: match.status ?? null };
  }
  return linked;
}
