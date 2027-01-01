/**
 * Pure status, guidance and overview rules for the Integrations page.
 * No environment reads, no secrets: callers pass booleans and labels only.
 */

export type PurposeGroup = 'data' | 'email' | 'calendar' | 'agents' | 'automation' | 'developers' | 'records';

export const purposeGroups: ReadonlyArray<{ id: PurposeGroup; label: string; summary: string }> = [
  { id: 'data', label: 'Studio data', summary: 'Where studio records live and how the Desk signs people in.' },
  { id: 'email', label: 'Email', summary: 'Approved sending, incoming mail, mailboxes and owner notices.' },
  { id: 'calendar', label: 'Calendar', summary: 'The shared studio calendar for dates and booking availability.' },
  { id: 'agents', label: 'Agents', summary: 'The AI provider, shared memory and this month’s model use.' },
  { id: 'automation', label: 'Automation', summary: 'The scheduled worker, push delivery and sync health.' },
  { id: 'developers', label: 'Developer tools', summary: 'Signed webhooks and scoped API tokens for other tools.' },
  { id: 'records', label: 'Records', summary: 'Exports, recent email delivery, suppressions and task history.' }
];

export type CardStatus = 'connected' | 'needs-owner' | 'waiting-deploy' | 'off' | 'unavailable';

export const cardStatusLabels: Record<CardStatus, string> = {
  connected: 'Connected',
  'needs-owner': 'Setup required',
  'waiting-deploy': 'Waiting for deploy',
  off: 'Off',
  unavailable: 'Unavailable'
};

export const cardStatusTone: Record<CardStatus, string> = {
  connected: 'done',
  'needs-owner': 'attention',
  'waiting-deploy': 'attention',
  off: 'queued',
  unavailable: 'failed'
};

export interface IntegrationLink {
  label: string;
  href: string;
}

export interface IntegrationCardDefinition {
  id: string;
  group: PurposeGroup;
  label: string;
  /** One plain sentence: what this connection does. */
  purpose: string;
  /** Environment setting keys that make it work. Names only, never values. */
  keys: readonly string[];
  /** Names to show when setup is missing. Defaults to keys. */
  missing?: readonly string[];
  /** Migration to name when the feature reports unavailable. */
  migration?: string;
  /** Where this state has its effect elsewhere in the Desk. */
  links?: readonly IntegrationLink[];
  /** Rendered by its own component, not by the generic card grid. */
  custom?: boolean;
  /** Extra words shown once connected. */
  connectedNext?: string;
  /** Override the next step per status. */
  next?: Partial<Record<CardStatus, string>>;
}

export const integrationCatalog: readonly IntegrationCardDefinition[] = [
  {
    id: 'vercel', group: 'data', label: 'Vercel settings', custom: true,
    purpose: 'Saves the Desk’s settings and secrets in Vercel and deploys them.',
    keys: ['STUDIO_VERCEL_TOKEN', 'STUDIO_VERCEL_TEAM_ID'],
    missing: ['STUDIO_VERCEL_TOKEN', 'STUDIO_VERCEL_TEAM_ID'],
    next: {
      connected: 'Vercel is connected. Open a card, save a change, then deploy saved settings.',
      'needs-owner': 'Connect Vercel with a team-scoped access token, then deploy once.',
      unavailable: 'Check that STUDIO_VERCEL_TOKEN and STUDIO_VERCEL_TEAM_ID can read this project, then refresh.',
      'waiting-deploy': 'Deploy from source once to activate the Vercel connection.'
    }
  },
  {
    id: 'supabase', group: 'data', label: 'Desk database and sign-in',
    purpose: 'Stores studio records and signs in staff and owners.',
    keys: ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY'],
    links: [{ label: 'Account security', href: '/security' }, { label: 'Access review', href: '/integrations/access' }],
    migration: undefined
  },
  {
    id: 'enquiries', group: 'data', label: 'Own. enquiry feed',
    purpose: 'Reads website enquiries through a read-only view.',
    keys: ['OWN_SOURCE_DATABASE_URL'],
    links: [{ label: 'Open Enquiries', href: '/enquiries' }]
  },
  {
    id: 'outbound', group: 'email', label: 'Approved email',
    purpose: 'Sends owner-approved messages from the verified studio sender.',
    keys: ['RESEND_SEND_API_KEY'],
    missing: ['RESEND_SEND_API_KEY (or STUDIO_RESEND_CONNECTOR for OAuth)'],
    links: [
      { label: 'Recent email delivery', href: '/integrations#email-delivery' },
      { label: 'Review queue on Today', href: '/?filter=review#work-queue' }
    ],
    connectedNext: 'Approved email is ready. Send a test from its card after a sender change.'
  },
  {
    id: 'mailboxes', group: 'email', label: 'Mailboxes', custom: true,
    purpose: 'Routes enquiry and team mail to the right agent.',
    keys: ['STUDIO_MAILBOX_CONFIG'],
    links: [{ label: 'Recent email delivery', href: '/integrations#email-delivery' }],
    connectedNext: 'Mail routes are saved. Send a test from the Mailboxes card to check delivery.'
  },
  {
    id: 'inbound', group: 'email', label: 'Email intake',
    purpose: 'Turns received mail and attachments into review tasks.',
    keys: ['RESEND_RECEIVE_API_KEY', 'RESEND_WEBHOOK_SECRET'],
    links: [{ label: 'Mailboxes', href: '/integrations#mailboxes' }]
  },
  {
    id: 'notices', group: 'email', label: 'Owner notifications',
    purpose: 'Emails review decisions, alerts and the daily 8 am summary.',
    keys: ['STUDIO_OWNER_NOTIFICATION_EMAIL'],
    missing: ['STUDIO_OWNER_NOTIFICATION_EMAIL', 'STUDIO_DESK_URL (for links)'],
    links: [{ label: 'Emails that need retry', href: '/integrations#email-delivery' }]
  },
  {
    id: 'calendar', group: 'calendar', label: 'Google Calendar', custom: true,
    purpose: 'Shares studio dates and checks booking availability.',
    keys: ['STUDIO_GOOGLE_CALENDAR_CONNECTOR', 'STUDIO_GOOGLE_CALENDAR_OWNER', 'STUDIO_GOOGLE_CALENDAR_ID'],
    links: [{ label: 'Bookings', href: '/bookings' }, { label: 'Projects', href: '/projects' }],
    connectedNext: 'Calendar access is set. Use Check calendar access after a scope change.'
  },
  {
    id: 'model', group: 'agents', label: 'Agent drafts',
    purpose: 'Drafts work for review with the chosen AI provider.',
    keys: ['STUDIO_AI_API_KEY'],
    missing: ['STUDIO_AI_API_KEY (or DEEPSEEK_API_KEY)'],
    links: [{ label: 'Draft work on Today', href: '/?filter=review#work-queue' }]
  },
  {
    id: 'mem0', group: 'agents', label: 'Mem0 credentials',
    purpose: 'Stores shared facts agents can remember between tasks.',
    keys: ['OWN_DESK_AGENT_STORE_MEM0_API_KEY'],
    links: [{ label: 'Studio memory', href: '/knowledge' }]
  },
  {
    id: 'usage', group: 'agents', label: 'Model usage', custom: true,
    purpose: 'Shows this month’s token use against the monthly budget.',
    keys: [],
    links: [{ label: 'Draft work on Today', href: '/?filter=review#work-queue' }],
    next: { connected: 'Nothing to do unless use is near the monthly budget.' }
  },
  {
    id: 'scheduler', group: 'automation', label: 'Scheduled queue', custom: true,
    purpose: 'Runs drafts, approved email, retries, reminders and webhooks on a timer.',
    keys: ['CRON_SECRET'],
    links: [{ label: 'Work queue on Today', href: '/?filter=review#work-queue' }, { label: 'Bookings', href: '/bookings' }],
    connectedNext: 'The scheduler secret is saved. Check worker health below after the next run.'
  },
  {
    id: 'push', group: 'automation', label: 'Web push delivery', custom: true,
    purpose: 'Sends owner alerts to opted-in devices.',
    keys: ['STUDIO_VAPID_PUBLIC_KEY', 'STUDIO_VAPID_PRIVATE_KEY', 'STUDIO_VAPID_SUBJECT'],
    missing: ['STUDIO_VAPID_PUBLIC_KEY', 'STUDIO_VAPID_PRIVATE_KEY', 'STUDIO_VAPID_SUBJECT']
  },
  {
    id: 'sync', group: 'automation', label: 'Sync health and replay', custom: true,
    purpose: 'Keeps the enquiry, reminder and project sync checkpoints honest.',
    keys: ['STUDIO_F04_MODE'],
    links: [{ label: 'Enquiries', href: '/enquiries' }],
    connectedNext: 'Sync checkpoints are healthy. Replay a bounded page only when a source needs recovery.',
    next: { off: 'Turn on F04 synchronisation in Vercel (STUDIO_F04_MODE) when the studio is ready.' }
  },
  {
    id: 'webhooks', group: 'developers', label: 'Outbound webhooks', custom: true,
    purpose: 'Sends signed booking and integration events to another tool.',
    keys: [],
    migration: '20261212390000_webhook_retry.sql',
    links: [{ label: 'Bookings', href: '/bookings' }],
    next: { connected: 'Add an endpoint and send a test, or retry a failed delivery below.' }
  },
  {
    id: 'api', group: 'developers', label: 'Booking API', custom: true,
    purpose: 'Lets another tool read and change bookings with scoped tokens.',
    keys: [],
    migration: '20261212600000_delivery_redeliver.sql',
    links: [{ label: 'Bookings', href: '/bookings' }],
    next: { connected: 'Create a token with only the scopes the other tool needs, or check recent API activity.' }
  },
  {
    id: 'delivery', group: 'records', label: 'Recent email delivery', custom: true,
    purpose: 'Shows what Resend reported for recent approved emails.',
    keys: [],
    migration: '20261212210000_mail_delivery.sql',
    links: [{ label: 'Suppressed addresses', href: '/integrations#suppressions' }],
    next: { connected: 'Nothing to do unless a status shows Needs attention.' }
  },
  {
    id: 'suppressions', group: 'records', label: 'Suppressed addresses', custom: true,
    purpose: 'Holds bounced or complained addresses before the next send.',
    keys: [],
    migration: '20261212210000_mail_delivery.sql',
    links: [{ label: 'Recent email delivery', href: '/integrations#email-delivery' }],
    next: { connected: 'Remove a suppression only after the address is fixed.' }
  },
  {
    id: 'exports', group: 'records', label: 'Export records', custom: true,
    purpose: 'Downloads tasks, approvals and history as JSON or CSV.',
    keys: [],
    links: [
      { label: 'Full export (JSON)', href: '/api/export' },
      { label: 'Tasks (CSV)', href: '/api/export?format=csv&section=tasks' },
      { label: 'Approvals (CSV)', href: '/api/export?format=csv&section=approvals' },
      { label: 'History (CSV)', href: '/api/export?format=csv&section=history' }
    ],
    next: { connected: 'Choose the export you need.' }
  },
  {
    id: 'history', group: 'records', label: 'Recent task history', custom: true,
    purpose: 'Shows recent work changes and who made them.',
    keys: [],
    links: [{ label: 'Work queue on Today', href: '/?filter=review#work-queue' }],
    next: { connected: 'Review who changed a task, or open the task on Today.' }
  }
];

export interface CardStatusInput {
  configured?: Partial<Record<string, boolean>>;
  /** Settings that are saved in Vercel but not active in this deployment. */
  waitingDeploy?: Partial<Record<string, boolean>>;
  /** Features that are deliberately switched off, not missing a setting. */
  off?: Partial<Record<string, boolean>>;
  unavailable?: Partial<Record<string, boolean>>;
  /** Optional extra detail for one card, such as the chosen model name. */
  detail?: Partial<Record<string, string>>;
}

export interface IntegrationCard extends IntegrationCardDefinition {
  configured: boolean;
  missingKeys: readonly string[];
  status: CardStatus;
  statusLabel: string;
  tone: string;
  nextStep: string;
  links: readonly IntegrationLink[];
  detail: string;
}

export function nextStepFor(definition: IntegrationCardDefinition, status: CardStatus): string {
  const override = definition.next?.[status];
  if (override) return override;
  const missing = definition.missing ?? definition.keys;
  if (status === 'unavailable') {
    return definition.migration
      ? `Apply migration ${definition.migration} and refresh.`
      : 'This could not be read. Refresh and try again.';
  }
  if (status === 'connected') return definition.connectedNext ?? 'Working. Nothing to do now.';
  if (status === 'waiting-deploy') return 'Deploy saved settings to activate it, then run the check.';
  if (status === 'needs-owner') {
    return missing.length
      ? `Set ${missing.join(', ')} in Vercel, then deploy and run the check.`
      : 'Connect this service in Vercel, then deploy and run the check.';
  }
  return 'Turn this on when the studio needs it.';
}

export function cardStatusFor(definition: IntegrationCardDefinition, input: CardStatusInput): CardStatus {
  if (input.unavailable?.[definition.id]) return 'unavailable';
  if (input.configured?.[definition.id]) return 'connected';
  if (input.waitingDeploy?.[definition.id]) return 'waiting-deploy';
  if (input.off?.[definition.id]) return 'off';
  if (definition.keys.length === 0) return input.configured?.[definition.id] === false ? 'needs-owner' : 'connected';
  return 'needs-owner';
}

export function buildIntegrationCards(input: CardStatusInput = {}): IntegrationCard[] {
  return integrationCatalog.map((definition) => {
    const status = cardStatusFor(definition, input);
    return {
      ...definition,
      configured: Boolean(input.configured?.[definition.id]),
      missingKeys: definition.missing ?? definition.keys,
      status,
      statusLabel: cardStatusLabels[status],
      tone: cardStatusTone[status],
      nextStep: nextStepFor(definition, status),
      links: definition.links ?? [],
      detail: input.detail?.[definition.id] ?? definition.purpose
    };
  });
}

export function cardsForGroup(cards: readonly IntegrationCard[], group: PurposeGroup): IntegrationCard[] {
  return cards.filter((card) => card.group === group);
}

export interface OverviewCounts {
  total: number;
  connected: number;
  needsOwner: number;
  waitingDeploy: number;
  off: number;
  unavailable: number;
}

export function overviewCounts(cards: readonly IntegrationCard[]): OverviewCounts {
  const counts: OverviewCounts = { total: cards.length, connected: 0, needsOwner: 0, waitingDeploy: 0, off: 0, unavailable: 0 };
  for (const card of cards) {
    if (card.status === 'connected') counts.connected += 1;
    else if (card.status === 'needs-owner') counts.needsOwner += 1;
    else if (card.status === 'waiting-deploy') counts.waitingDeploy += 1;
    else if (card.status === 'unavailable') counts.unavailable += 1;
    else counts.off += 1;
  }
  return counts;
}

export function overviewSentence(counts: OverviewCounts): string {
  if (counts.total === 0) return 'No integrations are listed yet.';
  const parts = [`${counts.connected} of ${counts.total} connected`];
  if (counts.needsOwner) parts.push(`${counts.needsOwner} need the owner`);
  if (counts.waitingDeploy) parts.push(`${counts.waitingDeploy} waiting for deploy`);
  if (counts.unavailable) parts.push(`${counts.unavailable} unavailable`);
  if (counts.off) parts.push(`${counts.off} off`);
  return `${parts.join(' · ')}.`;
}

export type WorkerHealthState = 'never' | 'starting' | 'healthy' | 'failed' | 'stale' | 'unavailable';

export interface WorkerHealthInput {
  scheduled: boolean;
  state: WorkerHealthState | null;
  lastAt?: string;
  lastErrors?: readonly string[];
  sentToday?: number;
}

export interface WorkerHealthCopy {
  label: string;
  tone: string;
  headline: string;
  detail: string;
  sentLine: string;
  errorLine: string;
}

const londonStamp = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London'
});

function londonTime(value: string | undefined) {
  if (!value) return 'time not recorded';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? londonStamp.format(date) : 'time not recorded';
}

export function workerHealthCopy(input: WorkerHealthInput): WorkerHealthCopy {
  const sentLine = input.sentToday === undefined
    ? 'Emails sent today: unavailable.'
    : `${input.sentToday} client ${input.sentToday === 1 ? 'email' : 'emails'} sent today.`;
  const errors = (input.lastErrors ?? []).filter(Boolean);
  const errorLine = errors.length ? `Last error category: ${errors.join(', ')}.` : 'No error category is recorded.';
  if (!input.scheduled) {
    return {
      label: 'Setup required', tone: 'queued',
      headline: 'The scheduler is not set up.',
      detail: 'Set CRON_SECRET and the Supabase server key, then call /api/cron every 12 minutes.',
      sentLine, errorLine
    };
  }
  const when = londonTime(input.lastAt);
  switch (input.state ?? 'unavailable') {
    case 'healthy':
      return { label: 'Healthy', tone: 'done', headline: 'The queue is running normally.', detail: `Last run ${when}.`, sentLine, errorLine };
    case 'starting':
      return { label: 'Running', tone: 'running', headline: 'The worker is running now.', detail: `Started ${when}.`, sentLine, errorLine };
    case 'never':
      return { label: 'Awaiting first run', tone: 'queued', headline: 'The worker has not run yet.', detail: 'Call /api/cron or wait for the 12-minute scheduler.', sentLine, errorLine };
    case 'failed':
      return { label: 'Needs attention', tone: 'failed', headline: 'The last run failed.', detail: `Last run ${when}. ${errorLine}`, sentLine, errorLine };
    case 'stale':
      return { label: 'Overdue', tone: 'attention', headline: 'The worker has not run recently.', detail: `Last run ${when}. Check /api/cron and the scheduler.`, sentLine, errorLine };
    default:
      return { label: 'Unavailable', tone: 'failed', headline: 'Worker health is unavailable.', detail: 'The last run could not be read. Refresh to try again.', sentLine, errorLine };
  }
}

export type SettingsStateName = 'ready' | 'needs-connection' | 'old-deployment' | 'unavailable';

export interface GuideStep { title: string; detail: string; }

export function saveDeployCheckSteps(state: SettingsStateName | undefined, canDeploy = false): { title: string; steps: GuideStep[] } {
  const save: GuideStep = { title: 'Save a change to Vercel', detail: 'Open a card, choose Configure and save the new value.' };
  const deploy: GuideStep = {
    title: 'Deploy saved settings',
    detail: canDeploy ? 'Choose Deploy saved settings, then wait until the new deployment is ready.' : 'Deploy from source in Vercel, then wait until it is ready.'
  };
  const check: GuideStep = { title: 'Run the check', detail: 'Open the card and choose its test or check button. The saved value is active only after deploy.' };
  if (state === 'ready') return { title: 'How to change a setting', steps: [save, deploy, check] };
  if (state === 'old-deployment') {
    return {
      title: 'How to change a setting',
      steps: [{ title: 'Open the current Desk deployment', detail: 'Open the Desk at its current production domain, then refresh this page.' }]
    };
  }
  if (state === 'unavailable') {
    return {
      title: 'Vercel settings are unavailable',
      steps: [{ title: 'Check Vercel management access', detail: 'Confirm STUDIO_VERCEL_TOKEN and STUDIO_VERCEL_TEAM_ID can read this project, then refresh.' }]
    };
  }
  return {
    title: 'How to change a setting',
    steps: [
      { title: 'Connect Vercel', detail: 'Save a team-scoped Vercel access token on this page. The Desk checks it before saving.' },
      save, deploy, check
    ]
  };
}

export type OneTimeSecretKind = 'webhook' | 'token';

export interface OneTimeSecretCopy {
  title: string;
  warning: string;
  copyLabel: string;
  copiedLabel: string;
}

export function oneTimeSecretCopy(kind: OneTimeSecretKind): OneTimeSecretCopy {
  if (kind === 'webhook') {
    return {
      title: 'Signing secret',
      warning: 'Copy this secret now. It is shown once and cannot be shown again. Update the receiver before rotating, because the old secret stops signing new attempts at once.',
      copyLabel: 'Copy signing secret',
      copiedLabel: 'Signing secret copied'
    };
  }
  return {
    title: 'API token',
    warning: 'Copy this token now. The Desk stores only a hash and cannot show it again. Keep it in a password manager, not in code or chat.',
    copyLabel: 'Copy token',
    copiedLabel: 'Token copied'
  };
}

export function suppressionConfirm(address: string, reason: string) {
  const why = reason === 'complained' ? 'a spam complaint' : 'a bounce';
  return {
    title: 'Remove this suppression?',
    body: `${address} was suppressed after ${why}. Removing it lets the next approved email to this address try Resend again.`,
    confirmLabel: 'Remove suppression'
  };
}
