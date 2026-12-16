import { formatPounds } from './growth.ts';

export interface BriefingCounts {
  unavailable?: boolean;
  reviewTasks: number;
  reviewTitle: string | null;
  pendingDocuments: number;
  pendingTemplates: number;
  waitingQuestions: number;
  dueFollowups: number;
  openOpportunities: number;
  openPipelinePence: number;
  dueOpportunities: number;
  liveCampaigns: number;
  siteIdeas: number;
  sentThisWeek: number;
  completedThisWeek: number;
}

export interface BriefingItem {
  key: 'review' | 'approvals' | 'questions' | 'followups' | 'growth' | 'website' | 'clear';
  count: number;
  label: string;
  detail: string;
  action: string;
  href: string;
  tone: 'now' | 'grow' | 'web' | 'clear';
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

// A missing exact count is not the same as a successful count of zero.
export function briefingReadsFailed(
  waiting: { error: boolean },
  leads: { error: unknown; data: unknown },
  ...totals: { error: unknown; count: number | null }[]
) {
  return waiting.error || Boolean(leads.error) || !Array.isArray(leads.data)
    || totals.some(({ error, count }) => Boolean(error) || count === null);
}

export function ownerBriefing(counts: BriefingCounts, taskQuestions = 0): BriefingItem[] {
  if (counts.unavailable) return [];
  const items: BriefingItem[] = [];
  const approvals = counts.pendingDocuments + counts.pendingTemplates;

  if (counts.reviewTasks > 0) {
    items.push({
      key: 'review', count: counts.reviewTasks, label: 'Work decisions',
      detail: counts.reviewTitle
        ? `${plural(counts.reviewTasks, 'piece of work is', 'pieces of work are')} ready. Start with “${counts.reviewTitle}”.`
        : `${plural(counts.reviewTasks, 'piece of work is', 'pieces of work are')} ready for your review.`,
      action: 'Open the queue', href: '/?filter=review#work-queue', tone: 'now'
    });
  }

  if (approvals > 0) {
    const parts = [
      counts.pendingDocuments ? plural(counts.pendingDocuments, 'document', 'documents') : '',
      counts.pendingTemplates ? plural(counts.pendingTemplates, 'email template', 'email templates') : ''
    ].filter(Boolean);
    items.push({
      key: 'approvals', count: approvals, label: 'Words to approve',
      detail: `${parts.join(' and ')} ${approvals === 1 ? 'needs' : 'need'} your sign-off before the team can use ${approvals === 1 ? 'it' : 'them'}.`,
      action: counts.pendingDocuments ? 'Review documents' : 'Review templates',
      href: counts.pendingDocuments ? '/knowledge' : '/templates', tone: 'now'
    });
  }

  if (counts.waitingQuestions > 0) {
    items.push({
      key: 'questions', count: counts.waitingQuestions, label: 'Customer questions',
      detail: `${plural(counts.waitingQuestions, 'customer question is', 'customer questions are')} waiting. A suggested reply is ready to check.`,
      action: 'Open Questions', href: '/questions', tone: 'now'
    });
  }

  if (counts.dueFollowups > 0) {
    items.push({
      key: 'followups', count: counts.dueFollowups, label: 'Customers to follow up',
      detail: `${plural(counts.dueFollowups, 'customer is', 'customers are')} waiting on a word from you today. A short message keeps them close.`,
      action: 'Open Follow-ups', href: '/follow-ups', tone: 'now'
    });
  }

  if (counts.dueOpportunities > 0 || counts.liveCampaigns > 0) {
    const value = counts.openPipelinePence > 0 ? ` Possible work is worth ${formatPounds(counts.openPipelinePence)}.` : '';
    items.push({
      key: 'growth', count: counts.dueOpportunities || counts.liveCampaigns,
      label: counts.dueOpportunities > 0 ? 'Leads to follow up' : 'Campaigns running',
      detail: counts.dueOpportunities > 0
        ? `${plural(counts.dueOpportunities, 'lead needs', 'leads need')} a next step this week.${value}`
        : `${plural(counts.liveCampaigns, 'campaign is', 'campaigns are')} live. Check the plan and next post.`,
      action: 'Open Growth', href: '/growth', tone: 'grow'
    });
  }

  if (counts.siteIdeas > 0) {
    items.push({
      key: 'website', count: counts.siteIdeas, label: 'Website ideas',
      detail: `${plural(counts.siteIdeas, 'improvement is', 'improvements are')} waiting for your call. Each one says what to change and why.`,
      action: 'Open own.site', href: '/own.site', tone: 'web'
    });
  }

  if (!items.length && !taskQuestions) {
    items.push({
      key: 'clear', count: 0, label: 'All clear',
      detail: 'No decisions, approvals or follow-ups are waiting. Check the queue for new work.',
      action: 'See the queue', href: '/?filter=queue#work-queue', tone: 'clear'
    });
  }

  return items;
}

export function briefingLine(counts: BriefingCounts, taskQuestions = 0) {
  if (counts.unavailable) return 'The briefing totals are unavailable. Refresh to try again.';
  const approvals = counts.pendingDocuments + counts.pendingTemplates;
  const parts: string[] = [];
  if (counts.reviewTasks) parts.push(plural(counts.reviewTasks, 'work decision', 'work decisions'));
  if (approvals) parts.push(plural(approvals, 'approval', 'approvals'));
  if (counts.waitingQuestions) parts.push(plural(counts.waitingQuestions, 'customer question to answer', 'customer questions to answer'));
  if (counts.dueFollowups) parts.push(plural(counts.dueFollowups, 'customer to follow up', 'customers to follow up'));
  if (counts.dueOpportunities) parts.push(plural(counts.dueOpportunities, 'lead to follow up', 'leads to follow up'));
  else if (counts.liveCampaigns) parts.push(plural(counts.liveCampaigns, 'live campaign', 'live campaigns'));
  if (counts.siteIdeas) parts.push(plural(counts.siteIdeas, 'website idea to review', 'website ideas to review'));
  if (taskQuestions) parts.push(plural(taskQuestions, 'task question to answer', 'task questions to answer'));
  if (!parts.length) return 'The studio is up to date. Nothing needs your decision today.';
  return `You have ${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`;
}
