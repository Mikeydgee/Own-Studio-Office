export const siteOrigin = 'https://www.own-id.co.uk';

export const siteChecks = {
  security_nosniff: {
    category: 'Security',
    title: 'Set the content type protection header',
    action: 'Set X-Content-Type-Options to nosniff on website responses.',
    why: 'Stops browsers from guessing that a file is a different, executable type than the server declares. It is one response header and does not change how the website looks.',
    verify: 'Open the live homepage, check the response headers include X-Content-Type-Options: nosniff, and run the site check again.'
  },
  security_referrer: {
    category: 'Security',
    title: 'Set an explicit referrer policy',
    action: 'Set Referrer-Policy to strict-origin-when-cross-origin to limit what external sites receive.',
    why: 'Limits the page addresses and details sent to other websites when someone follows a link. It is one response header and does not change the page content.',
    verify: 'Open the live homepage, check the response headers include Referrer-Policy: strict-origin-when-cross-origin, and run the site check again.'
  },
  security_hsts: {
    category: 'Security',
    title: 'Review HTTPS enforcement',
    action: 'Check the HTTPS configuration and confirm the intended Strict-Transport-Security policy for the domain.',
    why: 'Tells browsers to stay on HTTPS for this domain. The right value depends on the hosting setup, so the change is prepared and reviewed by hand.',
    verify: 'Open the live homepage over HTTPS, check the Strict-Transport-Security response header, and run the site check again.'
  },
  seo_title: {
    category: 'SEO',
    title: 'Give the homepage a search title',
    action: 'Add a concise title that describes Own. and its interior design services.',
    why: 'Search engines and browser tabs show the page title. A clear title helps the right clients recognise and choose the studio.',
    verify: 'Open the homepage, check the browser tab title, and run the site check again.'
  },
  seo_description: {
    category: 'SEO',
    title: 'Add a homepage search description',
    action: 'Write a short description that tells prospective clients what Own. offers and where it works.',
    why: 'Search engines can show the description under the page title. It sets expectations before someone opens the site.',
    verify: 'View the page source, check the meta description, and run the site check again.'
  },
  seo_canonical: {
    category: 'SEO',
    title: 'Check the homepage canonical URL',
    action: 'Set the canonical homepage URL to the intended public website address.',
    why: 'Tells search engines which address is the main homepage so duplicate addresses do not split its standing.',
    verify: 'View the page source, check the canonical link points to the homepage, and run the site check again.'
  },
  seo_robots: {
    category: 'SEO',
    title: 'Review the robots file',
    action: 'Check that robots.txt publishes crawl instructions for the public marketing site.',
    why: 'Search engines read robots.txt before crawling. A missing or unreadable file can delay or confuse indexing.',
    verify: 'Open /robots.txt on the live site, confirm the User-agent rule, and run the site check again.'
  },
  seo_sitemap: {
    category: 'SEO',
    title: 'Publish a readable public sitemap',
    action: 'List the intended public marketing pages in a valid sitemap and reference it from robots.txt.',
    why: 'A sitemap points search engines to the public pages that should appear in search results.',
    verify: 'Open /sitemap.xml on the live site, confirm it lists public pages, and run the site check again.'
  },
  customer_viewport: {
    category: 'Customer experience',
    title: 'Check the homepage on phones',
    action: 'Set a responsive viewport and test enquiry and navigation controls on a narrow screen.',
    why: 'Most visitors arrive on a phone. Without a viewport setting the page opens zoomed out and the enquiry controls are hard to use.',
    verify: 'Open the homepage on a phone or narrow browser window and check text, images and enquiry controls.'
  },
  customer_alt: {
    category: 'Customer experience',
    title: 'Review images missing alt attributes',
    action: 'Describe images that carry information. Mark decorative images with empty alt attributes.',
    why: 'Alt text lets screen readers describe images and shows when an image fails to load.',
    verify: 'Check the named images have useful alt text or an empty alt, then run the site check again.'
  },
  customer_language: {
    category: 'Customer experience',
    title: 'Set the homepage language',
    action: 'Set the page language so assistive technology can read the homepage correctly.',
    why: 'Screen readers use the page language to pronounce words correctly and choose the right voice.',
    verify: 'View the page source, check the html element has a lang attribute, and run the site check again.'
  },
  seo_noindex: {
    category: 'SEO',
    title: 'Allow search engines to index the homepage',
    action: 'Remove the noindex robots meta tag or X-Robots-Tag header from the public homepage.',
    why: 'A noindex tag tells search engines to leave the homepage out of search results, so clients cannot find the studio through search.',
    verify: 'Open the live homepage, view the page source for a noindex robots meta tag, check the response headers for X-Robots-Tag, and run the site check again.'
  },
  seo_robots_blocked: {
    category: 'SEO',
    title: 'Stop blocking the whole site in robots.txt',
    action: 'Remove the Disallow: / rule so search engines can crawl the public pages.',
    why: 'A Disallow: / rule in robots.txt stops search engines from crawling every public page, so the site cannot appear in search results.',
    verify: 'Open /robots.txt on the live site, confirm there is no Disallow: / rule, and run the site check again.'
  },
  seo_robots_sitemap: {
    category: 'SEO',
    title: 'Reference the sitemap in robots.txt',
    action: 'Add an absolute Sitemap: line to robots.txt that points at the public sitemap.',
    why: 'The Sitemap line tells search engines where to find the full list of public pages, so new pages are discovered sooner.',
    verify: 'Open /robots.txt on the live site, check for a Sitemap: line with the full sitemap address, and run the site check again.'
  },
  seo_sitemap_urls: {
    category: 'SEO',
    title: 'Use valid public URLs in the sitemap',
    action: 'List absolute https URLs on the Own. website in the sitemap, with no query strings.',
    why: 'Search engines need full public addresses for the pages worth indexing. Relative addresses or tracking parameters can be skipped or split.',
    verify: 'Open /sitemap.xml on the live site, confirm it lists absolute https Own. addresses with no query strings, and run the site check again.'
  },
  seo_service_crawl: {
    category: 'SEO',
    title: 'Make a service page easy to crawl',
    action: 'Link a public service page from the homepage and make sure it loads without a noindex tag.',
    why: 'Service pages answer what the studio does and where. Search engines reach them by following links from the homepage.',
    verify: 'Open the homepage, follow a link to a public service page, confirm it loads and has no noindex tag, and run the site check again.'
  },
  seo_local_business: {
    category: 'SEO',
    title: 'Add LocalBusiness structured data',
    action: 'Add valid JSON-LD with LocalBusiness or ProfessionalService details for the studio.',
    why: 'Structured data tells search engines the studio name, services, area and contact details in a format they can show in search results.',
    verify: 'View the homepage source for a valid LocalBusiness or ProfessionalService JSON-LD block, then run the site check again.'
  }
} as const;

export type SiteCheck = keyof typeof siteChecks;
export type SiteState = 'new' | 'held' | 'dismissed' | 'requested' | 'previewing' | 'ready' | 'approved';

export type SiteSuggestion = {
  code: SiteCheck;
  evidence: string;
  present: boolean;
  state: SiteState;
  requested_by: string | null;
  work_id: string | null;
  task_id: string | null;
  pull_number: number | null;
  preview_repo: string | null;
  preview_base: string | null;
  preview_project: string | null;
  preview_branch: string | null;
  preview_sha: string | null;
  preview_url: string | null;
  first_seen_at?: string;
  last_seen_at?: string;
  approved_at?: string | null;
  approved_by?: string | null;
};

export type SiteScanRow = {
  last_attempt_at: string | null;
  last_success_at: string | null;
  outcome: string | null;
  connection_checked_at?: string | null;
  connection_ok?: boolean | null;
  connection_note?: string | null;
};

export function safePreviewUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const host = value.replace(/^https:\/\//, '');
  return /^[a-z0-9-]+\.vercel\.app$/.test(host) ? `https://${host}` : null;
}

export function safePullUrl(repo: string | null | undefined, number: number | null | undefined): string | null {
  if (typeof repo !== 'string' || !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return null;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return null;
  return `https://github.com/${repo}/pull/${number}`;
}

export function shortSha(value: string | null | undefined) {
  return typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) ? value.slice(0, 7) : '';
}

/* ---------------------------------------------------------------- Filters */

export type SiteFilter = 'all' | 'needs-work' | 'in-progress' | 'held' | 'passed';
export const siteFilterOrder: SiteFilter[] = ['all', 'needs-work', 'in-progress', 'held', 'passed'];
export const siteFilterLabels: Record<SiteFilter, string> = {
  all: 'All checks',
  'needs-work': 'Needs work',
  'in-progress': 'In progress',
  held: 'Held',
  passed: 'Passed'
};

export function parseSiteFilter(value: unknown): SiteFilter {
  return typeof value === 'string' && (siteFilterOrder as string[]).includes(value) ? value as SiteFilter : 'all';
}

export type SitePanel = 'details' | 'implement' | 'prepare' | 'preview' | 'approve' | 'link-pull' | 'hold' | 'restore' | 'dismiss' | 'connections';
export const sitePanelOrder: SitePanel[] = ['details', 'implement', 'prepare', 'preview', 'approve', 'link-pull', 'hold', 'restore', 'dismiss', 'connections'];

export function parseSitePanel(value: unknown): SitePanel | null {
  return typeof value === 'string' && (sitePanelOrder as string[]).includes(value) ? value as SitePanel : null;
}

const codePattern = /^[a-z][a-z0-9_]{0,63}$/;

export function parseSuggestionCode(value: unknown): SiteCheck | null {
  return typeof value === 'string' && codePattern.test(value) && Object.hasOwn(siteChecks, value) ? value as SiteCheck : null;
}

export function sitePageHref(input: { filter?: SiteFilter | null; suggestion?: SiteCheck | string | null; panel?: SitePanel | string | null; notice?: string | null }) {
  const query = new URLSearchParams();
  const filter = parseSiteFilter(input.filter ?? undefined);
  if (filter !== 'all') query.set('filter', filter);
  const suggestion = parseSuggestionCode(input.suggestion);
  const panel = parseSitePanel(input.panel);
  if (suggestion) query.set('suggestion', suggestion);
  if (suggestion && panel && panel !== 'details') query.set('panel', panel);
  if (panel === 'connections' && !suggestion) query.set('panel', 'connections');
  if (typeof input.notice === 'string' && /^[a-z0-9-]{1,40}$/.test(input.notice)) query.set('notice', input.notice);
  const text = query.toString();
  return text ? `/own.site?${text}` : '/own.site';
}

/** Accept only same-page own.site links sent back by a form. Blocks open redirects. */
export function siteReturnHref(value: unknown, notice: string) {
  if (typeof value !== 'string' || value.length > 300) return sitePageHref({ notice });
  try {
    const url = new URL(value, 'https://desk.invalid');
    if (url.origin !== 'https://desk.invalid' || url.pathname !== '/own.site') return sitePageHref({ notice });
    return sitePageHref({
      filter: parseSiteFilter(url.searchParams.get('filter') ?? undefined),
      suggestion: url.searchParams.get('suggestion'),
      panel: url.searchParams.get('panel'),
      notice
    });
  } catch {
    return sitePageHref({ notice });
  }
}

/* --------------------------------------------------------------- Statuses */

export type SiteTone = 'needs-work' | 'held' | 'progress' | 'ready' | 'approved' | 'passed';
export type SiteGroup = Exclude<SiteFilter, 'all'>;

export function suggestionTone(item: Pick<SiteSuggestion, 'present' | 'state'>): SiteTone {
  if (!item.present) return 'passed';
  switch (item.state) {
    case 'held': return 'held';
    case 'requested':
    case 'previewing': return 'progress';
    case 'ready': return 'ready';
    case 'approved': return 'approved';
    case 'dismissed': return 'passed';
    default: return 'needs-work';
  }
}

export function suggestionStatusLabel(item: Pick<SiteSuggestion, 'present' | 'state'>) {
  if (!item.present) return item.state === 'held' ? 'Passed · was held' : 'Passed since last check';
  switch (item.state) {
    case 'held': return 'Held for later';
    case 'requested': return 'In preparation';
    case 'previewing': return 'Waiting for preview';
    case 'ready': return 'Preview ready to test';
    case 'approved': return 'Approved for release';
    case 'dismissed': return 'Hidden';
    default: return 'Needs work';
  }
}

export function suggestionGroup(item: Pick<SiteSuggestion, 'present' | 'state'>): SiteGroup {
  const tone = suggestionTone(item);
  if (tone === 'passed') return 'passed';
  if (tone === 'held') return 'held';
  if (tone === 'needs-work') return 'needs-work';
  return 'in-progress';
}

export function filterSuggestions<T extends Pick<SiteSuggestion, 'present' | 'state'>>(rows: T[], filter: SiteFilter): T[] {
  return filter === 'all' ? rows : rows.filter((row) => suggestionGroup(row) === filter);
}

const categoryOrder = ['Security', 'SEO', 'Customer experience'];

export function sortSuggestions<T extends Pick<SiteSuggestion, 'present' | 'state' | 'code'>>(rows: T[]): T[] {
  const rank: Record<SiteGroup, number> = { 'needs-work': 0, 'in-progress': 1, held: 2, passed: 3 };
  return [...rows].sort((first, second) => {
    const group = rank[suggestionGroup(first)] - rank[suggestionGroup(second)];
    if (group !== 0) return group;
    const category = categoryOrder.indexOf(siteChecks[first.code].category) - categoryOrder.indexOf(siteChecks[second.code].category);
    if (category !== 0) return category;
    return siteChecks[first.code].title.localeCompare(siteChecks[second.code].title);
  });
}

export function siteSummary(rows: Pick<SiteSuggestion, 'present' | 'state'>[]) {
  const counts: Record<SiteGroup, number> = { 'needs-work': 0, 'in-progress': 0, held: 0, passed: 0 };
  for (const row of rows) counts[suggestionGroup(row)] += 1;
  return {
    needsWork: counts['needs-work'],
    inProgress: counts['in-progress'],
    held: counts.held,
    passed: counts.passed,
    total: rows.length
  };
}

/* ------------------------------------------------------------ Connections */

export interface SiteConnectionField {
  key: string;
  label: string;
  configured: boolean;
  saved: boolean;
  blocked?: boolean;
  override?: boolean;
}

export type ConnectionFieldState = 'ready' | 'waiting-for-deploy' | 'managed-elsewhere' | 'missing';

export function connectionFieldState(field: SiteConnectionField): ConnectionFieldState {
  if (field.configured) return 'ready';
  if (field.blocked && !field.saved) return 'managed-elsewhere';
  if (field.saved) return 'waiting-for-deploy';
  return 'missing';
}

export const connectionFieldLabels: Record<ConnectionFieldState, string> = {
  ready: 'Configured',
  'waiting-for-deploy': 'Saved in Vercel · deploy the Desk to use it',
  'managed-elsewhere': 'Managed outside the Desk',
  missing: 'Not configured'
};

export interface SiteConnectionLastCheck {
  ok: boolean | null;
  at: string | null;
  note?: string | null;
}

export interface SiteConnectionState {
  ready: boolean;
  missing: string[];
  waiting: string[];
  fields: (SiteConnectionField & { state: ConnectionFieldState })[];
  deskOrigin: boolean;
  github: 'verified' | 'failed' | 'unverified';
  lastCheck: SiteConnectionLastCheck | null;
  headline: string;
  detail: string;
}

export function siteConnectionState(input: {
  deskOrigin: boolean;
  fields: SiteConnectionField[];
  lastCheck?: SiteConnectionLastCheck | null;
}): SiteConnectionState {
  const fields = input.fields.map((field) => ({ ...field, state: connectionFieldState(field) }));
  const missing = fields.filter((field) => field.state === 'missing').map((field) => field.label);
  const waiting = fields.filter((field) => field.state === 'waiting-for-deploy').map((field) => field.label);
  const blocked = fields.filter((field) => field.state === 'managed-elsewhere').map((field) => field.label);
  const pending = missing.length + waiting.length + blocked.length;
  const lastCheck = input.lastCheck ?? null;
  const github: SiteConnectionState['github'] = lastCheck?.ok === true ? 'verified' : lastCheck?.ok === false ? 'failed' : 'unverified';
  const ready = input.deskOrigin && pending === 0;
  let headline: string;
  let detail: string;
  if (!input.deskOrigin) {
    headline = 'The Desk public address is needed first';
    detail = 'Set STUDIO_DESK_URL or open the verified Desk domain so the GitHub sign-in can return to own.site.';
  } else if (pending > 0) {
    headline = `${pending} connection ${pending === 1 ? 'setting needs' : 'settings need'} attention`;
    detail = [
      missing.length ? `Missing: ${missing.join(', ')}.` : '',
      waiting.length ? `Saved in Vercel but not live yet: ${waiting.join(', ')}. Deploy the Desk, then check again.` : '',
      blocked.length ? `Managed outside the Desk and not active here: ${blocked.join(', ')}. Check its value in Vercel.` : ''
    ].filter(Boolean).join(' ');
  } else if (github === 'verified') {
    headline = 'Website connection verified';
    detail = lastCheck?.at ? `GitHub access and the matching Vercel project were verified on ${formatSiteTime(lastCheck.at)}.` : 'GitHub access and the matching Vercel project are verified.';
  } else if (github === 'failed') {
    headline = 'Website connection could not be verified';
    detail = lastCheck?.note?.trim() || 'Check that the GitHub App is installed on the website repository and that the Vercel token can read the project, domain and deployments.';
  } else {
    headline = 'Settings are saved · confirm the GitHub sign-in';
    detail = 'Select Check connections to verify GitHub access to the repository, the matching Vercel project and the www.own-id.co.uk domain.';
  }
  return { ready, missing, waiting, fields, deskOrigin: input.deskOrigin, github, lastCheck, headline, detail };
}

/* -------------------------------------------------------------- Scan health */

export type ScanTone = 'ok' | 'stale' | 'failed' | 'running' | 'never' | 'unavailable';

export interface SiteScanHealth {
  tone: ScanTone;
  label: string;
  detail: string;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
}

export const SITE_SCAN_STALE_HOURS = 36;

export function formatSiteTime(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' }).format(date);
}

/** Scan state in plain words. A failed read is unavailable, never "awaiting first scan". */
export function scanHealth(row: SiteScanRow | null | undefined, now = new Date()): SiteScanHealth {
  const lastSuccessAt = row?.last_success_at ?? null;
  const lastAttemptAt = row?.last_attempt_at ?? null;
  if (!row) {
    return { tone: 'unavailable', label: 'Scan history unavailable', detail: 'The scan record could not be read. Try again shortly.', lastSuccessAt, lastAttemptAt };
  }
  if (row.outcome === 'running') {
    return { tone: 'running', label: 'Check running', detail: 'A website check is running now. Results appear here when it finishes.', lastSuccessAt, lastAttemptAt };
  }
  if (!lastSuccessAt) {
    if (row.outcome === 'unavailable') {
      return { tone: 'failed', label: 'First check failed', detail: 'The first website check could not complete. The public website did not answer as expected. Try Run site checks again.', lastSuccessAt, lastAttemptAt };
    }
    return { tone: 'never', label: 'No completed check yet', detail: 'Run site checks to read the public website responses.', lastSuccessAt, lastAttemptAt };
  }
  const success = new Date(lastSuccessAt);
  const ageHours = (now.getTime() - success.getTime()) / 3_600_000;
  if (row.outcome === 'unavailable') {
    return {
      tone: 'failed', label: 'Latest check failed',
      detail: `The latest check could not complete. Last successful check ${formatSiteTime(lastSuccessAt)}. The previous results are still shown.`,
      lastSuccessAt, lastAttemptAt
    };
  }
  if (ageHours > SITE_SCAN_STALE_HOURS) {
    const days = Math.floor(ageHours / 24);
    return {
      tone: 'stale', label: 'Results may be stale',
      detail: `Last successful check ${formatSiteTime(lastSuccessAt)} (${days > 0 ? `${days} ${days === 1 ? 'day' : 'days'}` : `${Math.round(ageHours)} hours`} ago). Run site checks to refresh.`,
      lastSuccessAt, lastAttemptAt
    };
  }
  return {
    tone: 'ok', label: 'Results up to date',
    detail: `Last successful check ${formatSiteTime(lastSuccessAt)}.`,
    lastSuccessAt, lastAttemptAt
  };
}

/* ------------------------------------------------------------- Next steps */

export interface SiteActionContext {
  connection: Pick<SiteConnectionState, 'ready' | 'github'>;
  previewMatches: boolean;
  selfImplement: boolean;
}

export type SiteActionKey =
  | 'implement' | 'restore' | 'prepare' | 'link-pull' | 'check-preview' | 'review-preview' | 'approve' | 'open-pull' | 'none';

export interface SiteNextStep {
  key: SiteActionKey;
  label: string;
  detail: string;
  blocker?: string;
  panel?: SitePanel;
}

export function suggestionSupport(selfImplement: boolean) {
  return selfImplement
    ? 'The Desk can make this header edit itself when the website connection is verified and next.config.mjs matches the supported structure.'
    : 'This needs a prepared change in the website repository and an open own-site/ pull request linked here by hand.';
}

export function suggestionNextStep(item: SiteSuggestion, context: SiteActionContext): SiteNextStep {
  const tone = suggestionTone(item);
  if (tone === 'passed') {
    return { key: 'none', label: 'No action needed', detail: 'The latest scan passed this check. Nothing to do unless it appears again.' };
  }
  const autoBlocker = context.selfImplement && context.connection.github !== 'verified'
    ? context.connection.ready
      ? 'Confirm the GitHub connection first so the Desk can open the draft pull request.'
      : 'The website connection is not configured yet, so the Desk cannot open the draft pull request. You can still create the work item and prepare it by hand.'
    : undefined;
  if (item.state === 'held') {
    return { key: 'restore', label: 'Move back to needs work', detail: 'This check is held for later. Move it back when you want to act on it.', panel: 'restore' };
  }
  if (item.state === 'requested') {
    if (context.selfImplement && context.connection.ready && context.connection.github === 'verified') {
      return { key: 'prepare', label: 'Prepare the draft preview', detail: 'Create the own-site/ branch and draft pull request with the exact header change.', panel: 'prepare' };
    }
    return {
      key: 'link-pull', label: 'Link the prepared pull request',
      detail: 'Open an own-site/ pull request that targets the verified website branch, then link its number here.',
      ...(autoBlocker ? { blocker: autoBlocker } : {}), panel: 'link-pull'
    };
  }
  if (item.state === 'previewing') {
    if (item.pull_number && context.previewMatches) {
      return { key: 'check-preview', label: 'Check preview status', detail: 'Ask Vercel whether the preview for the displayed commit is ready.' };
    }
    return { key: 'link-pull', label: 'Link the website pull request', detail: 'Link the open own-site/ pull request so the Desk can find its Vercel preview.', panel: 'link-pull' };
  }
  if (item.state === 'ready') {
    return {
      key: 'review-preview', label: 'Test and approve the displayed commit',
      detail: context.previewMatches
        ? 'Open the preview, test the change, then approve the exact commit shown here.'
        : 'The saved preview belongs to a different website connection. Check the preview status again before approving.',
      ...(context.previewMatches ? {} : { blocker: 'The linked preview does not match the current website settings.' }),
      panel: context.previewMatches ? 'approve' : 'preview'
    };
  }
  if (item.state === 'approved') {
    return {
      key: 'open-pull', label: 'Review and merge on GitHub',
      detail: 'Open the approved pull request, review its checks and merge it. The website deploys from its Production branch.',
      ...(context.previewMatches ? {} : { blocker: 'The saved approval belongs to a different website connection. Check the pull request again.' })
    };
  }
  return {
    key: 'implement', label: 'Review the change and implement',
    detail: context.selfImplement
      ? 'Review the exact header change, then create the work item for Nick and, when connected, a draft own-site/ pull request.'
      : 'Create the work item for Nick on Today. Prepare the change in the website repository, open an own-site/ pull request, then link it here.',
    ...(autoBlocker ? { blocker: autoBlocker } : {}), panel: 'implement'
  };
}

export type ReleaseStepState = 'done' | 'current' | 'todo';

export interface ReleaseStep {
  key: 'implement' | 'preview' | 'approve' | 'merge' | 'live';
  title: string;
  detail: string;
  state: ReleaseStepState;
}

/** The short release path for one suggestion. Nothing here changes the live site directly. */
export function releaseSteps(item: SiteSuggestion, context: SiteActionContext): ReleaseStep[] {
  const tone = suggestionTone(item);
  const started = tone === 'progress' || tone === 'ready' || tone === 'approved';
  const hasPreview = Boolean(item.preview_url) && context.previewMatches && (item.state === 'ready' || item.state === 'approved');
  const approved = item.state === 'approved';
  const live = tone === 'passed';
  const implement: ReleaseStep = {
    key: 'implement',
    title: 'Implement',
    detail: context.selfImplement
      ? 'Creates the work item for Nick and a draft own-site/ pull request with the header change.'
      : 'Creates the work item for Nick. Prepare the change and link an own-site/ pull request.',
    state: started || live ? 'done' : 'current'
  };
  const preview: ReleaseStep = {
    key: 'preview', title: 'Preview ready',
    detail: 'Vercel builds a preview for the displayed commit on the own-site/ branch.',
    state: hasPreview ? 'done' : started && !live ? 'current' : 'todo'
  };
  const approve: ReleaseStep = {
    key: 'approve', title: 'Test and approve commit',
    detail: 'Test the preview, then approve the exact commit shown on this page.',
    state: approved || live ? 'done' : item.state === 'ready' && context.previewMatches ? 'current' : 'todo'
  };
  const merge: ReleaseStep = {
    key: 'merge', title: 'Review and merge on GitHub',
    detail: 'Open the pull request, review the checks and merge it on GitHub. The Desk never merges for you.',
    state: live ? 'done' : approved ? 'current' : 'todo'
  };
  const release: ReleaseStep = {
    key: 'live', title: 'Live site deploys',
    detail: 'The website’s Vercel Git integration deploys the Production branch, then the next check confirms the fix.',
    state: live ? 'done' : 'todo'
  };
  return [implement, preview, approve, merge, release];
}

export const sitePullRules = 'Use an open pull request from the verified website repository. Its branch must start with own-site/ and target the verified website Production branch.';
