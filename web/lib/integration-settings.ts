import { createECDH, X509Certificate } from 'node:crypto';
import { aiBaseUrl, aiProviders, isAiProvider } from './ai-providers.ts';
import { parseMailboxConfig } from './mailboxes.ts';

type Validator = (value: string) => string | null;
type SettingType = 'plain' | 'sensitive';

export interface SettingField {
  key: string;
  label: string;
  type: SettingType;
  parse: Validator;
  override?: string;
  multiline?: boolean;
  choices?: { value: string; label: string }[];
  maxLength: number;
}

function pattern(expression: RegExp): Validator {
  return (value) => expression.test(value) ? value : null;
}

function httpsUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url : null;
  } catch {
    return null;
  }
}

export function supabaseOrigin(value: string): string | null {
  const url = httpsUrl(value);
  return url && url.pathname === '/' && !url.port && /^[a-z0-9]{20}\.supabase\.co$/.test(url.hostname) ? url.origin : null;
}

function enquiryConnection(value: string) {
  try {
    const url = new URL(value);
    const direct = /^db\.[a-z0-9]{20}\.supabase\.co$/.test(url.hostname);
    const pooler = /^(?:aws-\d+-)?[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname);
    const role = decodeURIComponent(url.username);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.password || url.hash || url.pathname !== '/postgres') return null;
    if ([...url.searchParams.keys()].some((name) => name !== 'sslmode' && name !== 'pgbouncer')) return null;
    url.search = '';
    if (direct && role === 'own_studio_enquiry_reader' && (!url.port || url.port === '5432')) return url.href;
    if (pooler && /^own_studio_enquiry_reader\.[a-z0-9]{20}$/.test(role) && ['5432', '6543'].includes(url.port)) return url.href;
  } catch {
    return null;
  }
  return null;
}

function certificate(value: string) {
  const blocks = value.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  if (!blocks || value.replaceAll(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g, '').trim()) return null;
  try {
    for (const block of blocks) new X509Certificate(block);
    return blocks.join('\n');
  } catch {
    return null;
  }
}

const email = pattern(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/);
function sender(value: string) {
  if (/[\r\n\x00-\x1f\x7f]/.test(value)) return null;
  const address = value.match(/^[^<>]+<([^<>]+)>$/)?.[1] ?? value;
  return email(address) ? value : null;
}

function field(key: string, label: string, parse: Validator, options: Partial<Pick<SettingField, 'type' | 'maxLength' | 'override' | 'multiline' | 'choices'>> = {}): SettingField {
  return { key, label, parse, type: 'plain', maxLength: 300, ...options };
}

const secret = { type: 'sensitive' } as const;
const secretText = pattern(/^[!-~]{32,512}$/);
const resendKey = pattern(/^re_[A-Za-z0-9_-]{12,}$/);
const slackBotToken = pattern(/^xoxb-[A-Za-z0-9-]{10,250}$/);
const slackSigningSecret = pattern(/^[a-f0-9]{32,128}$/i);
const slackMemberId = pattern(/^[UW][A-Z0-9]{6,20}$/);
const identifier = pattern(/^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$/);
const ownerId = pattern(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
export const studioCalendarId = pattern(/^[a-z0-9._-]{1,180}@group\.calendar\.google\.com$/i);
export const googleConnectorUid = pattern(/^google\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);

export const integrationSettings = {
  supabase: [
    field('SUPABASE_URL', 'Supabase project URL', supabaseOrigin, { override: 'STUDIO_SUPABASE_URL' }),
    field('SUPABASE_PUBLISHABLE_KEY', 'Publishable key', pattern(/^sb_publishable_[A-Za-z0-9_-]{12,}$/), { ...secret, override: 'STUDIO_SUPABASE_PUBLISHABLE_KEY' }),
    field('SUPABASE_SECRET_KEY', 'Server secret key', pattern(/^sb_secret_[A-Za-z0-9_-]{12,}$/), { ...secret, override: 'STUDIO_SUPABASE_SECRET_KEY' })
  ],
  supabaseOAuth: [
    field('STUDIO_SUPABASE_OAUTH_CLIENT_ID', 'Supabase OAuth client ID', pattern(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i)),
    field('STUDIO_SUPABASE_OAUTH_CLIENT_SECRET', 'Supabase OAuth client secret', secretText, { ...secret, maxLength: 512 })
  ],
  enquiries: [
    field('OWN_SOURCE_DATABASE_URL', 'Read-only Postgres connection URL', enquiryConnection, { ...secret, maxLength: 2048 }),
    field('OWN_SOURCE_CA_CERT', 'Database CA certificate (PEM)', certificate, { ...secret, multiline: true, maxLength: 16384 })
  ],
  model: [
    field('STUDIO_AI_PROVIDER', 'AI provider', (value) => isAiProvider(value) ? value : null, {
      choices: Object.entries(aiProviders).map(([value, preset]) => ({ value, label: preset.label }))
    }),
    field('STUDIO_AI_API_KEY', 'Provider API key', pattern(/^[!-~]{4,512}$/), { ...secret, maxLength: 512 }),
    field('STUDIO_AI_MODEL', 'Model ID', pattern(/^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,127}$/)),
    field('STUDIO_AI_BASE_URL', 'API base URL (custom endpoints only)', aiBaseUrl, { maxLength: 2048 }),
    field('STUDIO_MONTHLY_TOKEN_CAP', 'Monthly token budget', (value) => /^\d{1,9}$/.test(value) && Number(value) >= 1 && Number(value) <= 100_000_000 ? String(Number(value)) : null)
  ],
  brief: [field('STUDIO_BRIEF_WEBHOOK_SECRET', 'Shared signing secret', secretText, { ...secret, maxLength: 512 })],
  inbound: [
    field('RESEND_RECEIVE_API_KEY', 'Resend receiving key', resendKey, secret),
    field('RESEND_WEBHOOK_SECRET', 'Resend webhook signing secret', pattern(/^whsec_[A-Za-z0-9+/=_-]{12,}$/), secret),
    field('STUDIO_INBOUND_ADDRESS', 'Legacy receiving address (optional)', email, { maxLength: 254 })
  ],
  mailboxes: [
    field('STUDIO_MAILBOX_CONFIG', 'Mailbox routing', (value) => parseMailboxConfig(value) ? value : null,
      { multiline: true, maxLength: 8000 })
  ],
  outbound: [
    field('RESEND_SEND_API_KEY', 'Resend sending key', resendKey, secret),
    field('STUDIO_FROM_ADDRESS', 'Verified sender address', sender)
  ],
  resendOAuth: [
    field('STUDIO_RESEND_CONNECTOR', 'Resend connector UID', pattern(/^oauth\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/)),
    field('STUDIO_RESEND_CONNECT_OWNER', 'Desk owner user ID', ownerId)
  ],
  googleCalendar: [
    field('STUDIO_GOOGLE_CALENDAR_CONNECTOR', 'Google connector UID', googleConnectorUid),
    field('STUDIO_GOOGLE_CALENDAR_OWNER', 'Desk owner user ID', ownerId),
    field('STUDIO_GOOGLE_CALENDAR_ID', 'Shared studio calendar ID', studioCalendarId)
  ],
  ownSite: [
    field('STUDIO_SITE_REPO', 'Website GitHub repository (owner/name)', pattern(/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/)),
    field('STUDIO_SITE_BRANCH', 'Website Vercel Production branch', pattern(/^[A-Za-z0-9][A-Za-z0-9_./-]{0,119}$/)),
    field('STUDIO_SITE_GITHUB_CONNECTOR', 'GitHub App OAuth connector UID', pattern(/^oauth\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)),
    field('STUDIO_SITE_VERCEL_PROJECT', 'Website Vercel project ID', pattern(/^prj_[A-Za-z0-9]+$/)),
    field('STUDIO_SITE_VERCEL_TEAM', 'Website Vercel team ID', pattern(/^team_[A-Za-z0-9]+$/)),
    field('STUDIO_SITE_VERCEL_TOKEN', 'Website deployment status token', secretText, { ...secret, maxLength: 512 })
  ],
  notices: [
    field('STUDIO_OWNER_NOTIFICATION_EMAIL', 'Owner’s notification email', email, { maxLength: 254 }),
    field('STUDIO_DESK_URL', 'Studio Desk link', (value) => httpsUrl(value)?.href ?? null, { maxLength: 2048 })
  ],
  slack: [
    field('STUDIO_SLACK_BOT_TOKEN', 'Slack bot token for the Desk bot', slackBotToken, { ...secret, maxLength: 260 }),
    field('STUDIO_SLACK_SIGNING_SECRET', 'Slack signing secret', slackSigningSecret, { ...secret, maxLength: 128 }),
    field('STUDIO_SLACK_OWNER_SLACK_ID', 'John’s Slack member ID (optional; names his posts and gates Oscar’s channel)', slackMemberId, { maxLength: 20 }),
    field('STUDIO_SLACK_BOT_TOKEN_MICHAEL', 'Michael bot token (optional)', slackBotToken, { ...secret, maxLength: 260 }),
    field('STUDIO_SLACK_BOT_TOKEN_PAM', 'Pam bot token (optional)', slackBotToken, { ...secret, maxLength: 260 }),
    field('STUDIO_SLACK_BOT_TOKEN_MEREDITH', 'Meredith bot token (optional)', slackBotToken, { ...secret, maxLength: 260 }),
    field('STUDIO_SLACK_BOT_TOKEN_OSCAR', 'Oscar bot token (optional)', slackBotToken, { ...secret, maxLength: 260 }),
    field('STUDIO_SLACK_BOT_TOKEN_NICK', 'Nick bot token (optional)', slackBotToken, { ...secret, maxLength: 260 }),
    field('STUDIO_SLACK_BOT_TOKEN_IRIS', 'Iris bot token (optional)', slackBotToken, { ...secret, maxLength: 260 }),
    field('STUDIO_SLACK_BOT_TOKEN_ANGELA', 'Angela bot token (optional)', slackBotToken, { ...secret, maxLength: 260 })
  ],
  scheduler: [field('CRON_SECRET', 'Cron bearer secret', secretText, { ...secret, maxLength: 512 })],
  push: [
    field('STUDIO_VAPID_PUBLIC_KEY', 'VAPID public key', pattern(/^[A-Za-z0-9_-]{87}$/)),
    field('STUDIO_VAPID_PRIVATE_KEY', 'VAPID private key', pattern(/^[A-Za-z0-9_-]{43}$/), secret),
    field('STUDIO_VAPID_SUBJECT', 'VAPID contact (mailto: address)', (value) => value.startsWith('mailto:') && email(value.slice(7)) ? value : null)
  ],
  mem0: [
    field('OWN_DESK_AGENT_STORE_MEM0_API_KEY', 'Mem0 API key', pattern(/^[A-Za-z0-9_.-]{16,}$/), secret),
    field('OWN_DESK_AGENT_STORE_MEM0_ORG_ID', 'Mem0 organisation ID', identifier, secret),
    field('OWN_DESK_AGENT_STORE_MEM0_PROJECT_ID', 'Mem0 project ID', identifier, secret),
    field('OWN_DESK_AGENT_STORE_MEM0_BASE_URL', 'Mem0 API base URL', (value) => {
      const url = httpsUrl(value);
      return url && url.hostname === 'api.mem0.ai' && !url.port && /^\/(?:v[0-9]+\/?)?$/.test(url.pathname) ? url.href : null;
    }, secret)
  ]
} satisfies Record<string, SettingField[]>;

export type IntegrationGroup = keyof typeof integrationSettings;
export interface SettingValue { field: SettingField; value: string }
export interface SettingProblem { label: string; message: string }

export function integrationValues(group: IntegrationGroup, form: FormData) {
  const values: SettingValue[] = [];
  const problems: SettingProblem[] = [];
  for (const field of integrationSettings[group]) {
    const entries = form.getAll(field.key);
    const raw = entries[0] ?? '';
    if (typeof raw !== 'string' || entries.length > 1 || raw.length > field.maxLength || raw.includes('\x00')) {
      problems.push({ label: field.label, message: 'Enter a single value in the expected format.' });
      continue;
    }
    if (!raw.trim()) continue;
    const value = field.parse(raw.trim());
    if (value === null) problems.push({ label: field.label, message: 'Check the value’s format.' });
    else values.push({ field, value });
  }
  if (group === 'push') {
    const publicKey = values.find(({ field }) => field.key === 'STUDIO_VAPID_PUBLIC_KEY')?.value;
    const privateKey = values.find(({ field }) => field.key === 'STUDIO_VAPID_PRIVATE_KEY')?.value;
    if (publicKey || privateKey) {
      let pairMatches = false;
      if (publicKey && privateKey) {
        try {
          const key = createECDH('prime256v1');
          key.setPrivateKey(Buffer.from(privateKey, 'base64url'));
          pairMatches = key.getPublicKey().toString('base64url') === publicKey;
        } catch { /* Invalid key material. */ }
      }
      if (!pairMatches) problems.push({ label: 'VAPID keys', message: 'Enter both keys from the same key pair.' });
    }
  }
  return { values, problems };
}

export interface VercelVariable {
  id: string;
  key: string;
  target: string[];
  customEnvironmentIds?: string[];
  gitBranch?: string | null;
  configurationId?: string | null;
  edgeConfigId?: string | null;
  system?: boolean;
  type?: string;
}

/** Environments a Vercel variable applies to, in a stable order. */
export function variableScopes(item: VercelVariable | undefined): string[] {
  if (!item) return [];
  const scopes = [...new Set(item.target)].sort();
  if (item.customEnvironmentIds?.length) scopes.push('custom environments');
  return scopes;
}

export function resolveVariable(variables: VercelVariable[], field: SettingField) {
  const scoped = (key: string) => variables.filter((item) => item.key === key && item.target.includes('production') && !item.gitBranch);
  const canonical = scoped(field.key);
  const managed = (item: VercelVariable) => Boolean(item.configurationId || item.edgeConfigId || item.system || item.type === 'system');
  const useOverride = Boolean(field.override && (scoped(field.override).length || canonical.some(managed)));
  const key = useOverride ? field.override! : field.key;
  const matches = useOverride ? scoped(key) : canonical;
  const current = matches[0];
  const sharedWith = variableScopes(current);
  return {
    key, current, useOverride, sharedWith,
    blocked: matches.length > 1 || Boolean(current && managed(current)),
    shared: Boolean(current && (current.target.some((scope) => scope !== 'production') || current.customEnvironmentIds?.length)),
    saved: Boolean(current || canonical.length)
  };
}
