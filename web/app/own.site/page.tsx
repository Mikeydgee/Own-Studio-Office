import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowUpRight, Globe } from 'lucide-react';
import { SectionTabs } from '../daybook/SectionTabs';
import { RefreshWorkspace } from '../refresh-workspace';
import { requireMember } from '../../lib/access';
import { vercelProductionOrigin } from '../../lib/config';
import { integrationSettings } from '../../lib/integration-settings';
import { readSettingsStatus, type FieldStatus, type SettingsStatus } from '../../lib/vercel-integration-settings';
import { canPrepareSitePatch, sitePatchPreviewText, type SitePatchPreview } from '../../lib/site-patch';
import { previewSitePatch, sitePreviewMatches, siteReleaseConfig } from '../../lib/site-release';
import {
  connectionFieldLabels, filterSuggestions, formatSiteTime, parseSiteFilter, parseSitePanel, parseSuggestionCode,
  releaseSteps, safePreviewUrl, safePullUrl, scanHealth, shortSha, siteChecks, siteConnectionState, siteFilterLabels,
  siteFilterOrder, siteOrigin, sitePageHref, sitePullRules, siteSummary, sortSuggestions, suggestionGroup,
  suggestionNextStep, suggestionStatusLabel, suggestionSupport, suggestionTone,
  type SiteCheck, type SiteConnectionState, type SiteFilter, type SitePanel, type SiteScanRow, type SiteSuggestion
} from '../../lib/site-suggestions';
import { Shell } from '../shell';
import { SettingsFields } from '../integrations/settings-fields';
import { approveSitePreview, checkSiteGitHub, checkSitePreview, connectSiteGitHub, linkSitePull, openApprovedSitePull, prepareSitePreview, scanSite, triageSiteSuggestion } from './actions';
import { SiteDialog, SubmitButton } from './site-dialogs';
import styles from './own-site.module.css';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type NoticeKey =
  | 'scanned' | 'recent' | 'scan-unavailable' | 'held' | 'restored' | 'dismissed' | 'requested' | 'linked'
  | 'checked' | 'approved' | 'github-returned' | 'connected' | 'connection' | 'setup' | 'pull' | 'review' | 'unavailable';

const notices: Record<NoticeKey, { text: string; error?: boolean }> = {
  scanned: { text: 'Website checks completed. The suggestions below are up to date.' },
  recent: { text: 'A check ran in the last 15 minutes. Try again shortly.' },
  'scan-unavailable': { text: 'The website checks could not complete. The previous results are still shown.', error: true },
  held: { text: 'Suggestion held for later. It stays in the queue and out of Needs work.' },
  restored: { text: 'Suggestion moved back to Needs work.' },
  dismissed: { text: 'Suggestion hidden. Future scans keep it hidden while the same check fails.' },
  requested: { text: 'Work item created for Nick. It is on Today. Prepare the change and link its pull request when ready.' },
  linked: { text: 'Pull request linked. The Desk will look for its Vercel preview when you check preview status.' },
  checked: { text: 'Preview status checked. The displayed commit and preview are up to date.' },
  approved: { text: 'The displayed commit is approved. Open its pull request on GitHub when you are ready to review and merge.' },
  'github-returned': { text: 'GitHub sign-in returned to the Desk. Open Connection settings and select Check connections to verify access.' },
  connected: { text: 'GitHub access and the website’s Vercel release branch were verified.' },
  connection: { text: 'The website connection could not be verified. Check the GitHub sign-in and the matching Vercel project, domain and Production branch.', error: true },
  setup: { text: 'Configure the website GitHub and Vercel connections first.', error: true },
  pull: { text: 'Enter an open pull request number from the verified website repository. Its branch must start with own-site/ and target the verified release branch.', error: true },
  review: { text: 'The saved preview could not be approved or opened. Check the preview status again and review the current commit.', error: true },
  unavailable: { text: 'The suggestion could not be updated or is no longer in that state. Refresh and try again.', error: true }
};

const groups: { key: Exclude<SiteFilter, 'all'>; label: string }[] = [
  { key: 'needs-work', label: 'Needs work' },
  { key: 'in-progress', label: 'In progress' },
  { key: 'held', label: 'Held for later' },
  { key: 'passed', label: 'Passed since last check' }
];

function Notice({ notice }: { notice?: NoticeKey }) {
  const message = notice ? notices[notice] : undefined;
  if (!message) return null;
  return <p role={message.error ? 'alert' : 'status'} className="notice">{message.text}</p>;
}

function ReleasePath({ item, context }: { item: SiteSuggestion; context: { connection: Pick<SiteConnectionState, 'ready' | 'github'>; previewMatches: boolean; selfImplement: boolean } }) {
  const steps = releaseSteps(item, context);
  return <ol className={styles.releaseList} aria-label="Release path">
    {steps.map((step, index) => <li className={styles.releaseStep} key={step.key} data-state={step.state}>
      <span className={styles.stepNumber} aria-hidden="true">{step.state === 'done' ? '✓' : index + 1}</span>
      <div>
        <strong>{step.title}<span className={styles.srOnly}>: {step.state === 'done' ? 'done' : step.state === 'current' ? 'current step' : 'not started'}</span></strong>
        <small>{step.detail}</small>
      </div>
    </li>)}
  </ol>;
}

function CheckPreviewForm({ code, returnHref, label = 'Check preview status', className = 'button secondary' }: { code: SiteCheck; returnHref: string; label?: string; className?: string }) {
  return <form action={checkSitePreview} className={styles.inlineForm}>
    <input type="hidden" name="code" value={code} />
    <input type="hidden" name="return" value={returnHref} />
    <SubmitButton className={className} pendingLabel="Checking…">{label}</SubmitButton>
  </form>;
}

function OpenPullForm({ item, code, className = 'button' }: { item: SiteSuggestion; code: SiteCheck; className?: string }) {
  if (!item.preview_sha) return null;
  return <form action={openApprovedSitePull} className={styles.inlineForm}>
    <input type="hidden" name="code" value={code} />
    <input type="hidden" name="sha" value={item.preview_sha} />
    <SubmitButton className={className} pendingLabel="Opening GitHub…">Review and merge on GitHub <ArrowUpRight size={14} aria-hidden /></SubmitButton>
  </form>;
}

function SuggestionCard({ item, filter, connection, previewMatches }: {
  item: SiteSuggestion; filter: SiteFilter; connection: Pick<SiteConnectionState, 'ready' | 'github'>; previewMatches: boolean;
}) {
  const check = siteChecks[item.code];
  const tone = suggestionTone(item);
  const selfImplement = canPrepareSitePatch(item.code);
  const next = suggestionNextStep(item, { connection, previewMatches, selfImplement });
  const href = (panel: SitePanel) => sitePageHref({ filter, suggestion: item.code, panel });
  const detailsHref = href('details');
  const returnHref = sitePageHref({ filter, suggestion: item.code, panel: 'details' });
  const preview = previewMatches ? safePreviewUrl(item.preview_url) : null;
  const pull = safePullUrl(item.preview_repo, item.pull_number);
  const detailsLink = <Link className="text-link" href={detailsHref} data-site-trigger={item.code} aria-haspopup="dialog">Details</Link>;

  return <article className={styles.card} data-tone={tone} data-held={tone === 'held' ? 'true' : undefined}>
    <div className={styles.cardHead}>
      <span className={styles.category}>{check.category}</span>
      <span className={styles.chip} data-tone={tone}>{suggestionStatusLabel(item)}</span>
    </div>
    <h3>{check.title}</h3>
    {item.present
      ? <p className={styles.evidence}><strong>What we found:</strong> {item.evidence}</p>
      : <p className={styles.evidence}>The latest check passed.{item.state !== 'new' && item.state !== 'held' ? ' The earlier request is kept for its history.' : ''}</p>}
    <p className={styles.why}><strong>Why it matters:</strong> {check.why}</p>
    {tone !== 'passed' && <p className={styles.nextLine}><strong>Next step:</strong> {next.detail}</p>}
    {tone !== 'passed' && next.blocker && <p className={styles.blocker}>{next.blocker}</p>}
    <p className={styles.support}>{suggestionSupport(selfImplement)}</p>
    <div className={styles.cardActions}>
      {(tone === 'needs-work' || tone === 'held') && <>
        {tone === 'held' && <Link className="button" href={href('restore')} aria-haspopup="dialog">Move back to needs work</Link>}
        <Link className={tone === 'needs-work' ? 'button' : 'button secondary'} href={href('implement')} aria-haspopup="dialog">Implement now</Link>
        {tone === 'needs-work' && <Link className="button secondary" href={href('hold')} aria-haspopup="dialog">Hold for later</Link>}
        <Link className="button secondary" href={href('dismiss')} aria-haspopup="dialog">Don’t show again</Link>
      </>}
      {tone === 'progress' && item.state === 'requested' && (selfImplement && connection.ready && connection.github === 'verified'
        ? <>
          <Link className="button" href={href('prepare')} aria-haspopup="dialog">Prepare draft preview</Link>
          <Link className="button secondary" href={href('link-pull')} aria-haspopup="dialog">Link a pull request</Link>
        </>
        : <Link className="button" href={href('link-pull')} aria-haspopup="dialog">Link pull request</Link>)}
      {tone === 'progress' && item.state === 'previewing' && <>
        {item.pull_number && previewMatches && <CheckPreviewForm code={item.code} returnHref={returnHref} label="Check preview status" className="button" />}
        {pull && previewMatches && <a className="button secondary" href={pull} target="_blank" rel="noreferrer">Open pull request <ArrowUpRight size={14} aria-hidden /></a>}
        {!(item.pull_number && previewMatches) && <Link className="button" href={href('link-pull')} aria-haspopup="dialog">Link pull request</Link>}
      </>}
      {tone === 'ready' && <>
        {preview && <a className="button secondary" href={preview} target="_blank" rel="noreferrer">Open preview <ArrowUpRight size={14} aria-hidden /></a>}
        {previewMatches && preview && item.preview_sha
          ? <Link className="button" href={href('approve')} aria-haspopup="dialog">Approve preview</Link>
          : <Link className="button" href={href('preview')} aria-haspopup="dialog">Review preview status</Link>}
        {item.pull_number && previewMatches && <CheckPreviewForm code={item.code} returnHref={returnHref} />}
      </>}
      {tone === 'approved' && <>
        {previewMatches && item.preview_sha
          ? <OpenPullForm item={item} code={item.code} />
          : <Link className="button" href={href('preview')} aria-haspopup="dialog">Review saved approval</Link>}
        {pull && previewMatches && <a className="button secondary" href={pull} target="_blank" rel="noreferrer">Open pull request <ArrowUpRight size={14} aria-hidden /></a>}
      </>}
      {detailsLink}
      {item.task_id && tone !== 'passed' && <Link className="text-link" href={`/?task=${item.task_id}#review`}>Open work item on Today</Link>}
    </div>
  </article>;
}

function ConnectionChecklist({ connection }: { connection: SiteConnectionState }) {
  const githubState = connection.github === 'verified' ? 'ready' : connection.github === 'failed' ? 'missing' : 'managed-elsewhere';
  const githubLabel = connection.github === 'verified'
    ? connection.lastCheck?.at ? `Verified ${formatSiteTime(connection.lastCheck.at)}` : 'Verified'
    : connection.github === 'failed' ? 'Could not be verified' : 'Not verified yet';
  return <ul className={styles.checkList}>
    <li className={styles.checkRow} data-state={connection.deskOrigin ? 'ready' : 'missing'}>
      <strong>Desk public address</strong>
      <span>{connection.deskOrigin ? 'Configured' : 'Not configured'}</span>
    </li>
    {connection.fields.map((field) => <li className={styles.checkRow} key={field.key} data-state={field.state}>
      <strong>{field.label}</strong>
      <span>{connectionFieldLabels[field.state]}</span>
    </li>)}
    <li className={styles.checkRow} data-state={githubState}>
      <strong>GitHub sign-in</strong>
      <span>{githubLabel}</span>
    </li>
  </ul>;
}

function settingsHelp(settings: SettingsStatus) {
  if (settings.state === 'ready') return 'Enter the values to save to Vercel. Blank fields keep their saved value. Secrets are write-only and never shown. Saving writes to the Desk project’s Production environment; deploying the saved settings is a separate step.';
  if (settings.state === 'needs-connection') return 'Saving from the Desk is not available yet. Connect Vercel first in Integrations. You can still add these values directly in the Desk project’s Vercel settings.';
  if (settings.state === 'unavailable') return 'Vercel settings could not be read. Check the Vercel management token and its team permissions in Integrations.';
  return 'Open the current Desk production domain to manage settings.';
}

export default async function OwnSite({ searchParams }: { searchParams: Promise<{ notice?: string; filter?: string; suggestion?: string; panel?: string }> }) {
  const { db, owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const params = await searchParams;
  const filter = parseSiteFilter(params.filter);
  const notice = typeof params.notice === 'string' && Object.hasOwn(notices, params.notice) ? params.notice as NoticeKey : undefined;
  const config = siteReleaseConfig();

  const [scanResult, suggestionsResult, settings] = await Promise.all([
    db.from('studio_site_scan')
      .select('last_attempt_at,last_success_at,outcome,connection_checked_at,connection_ok,connection_note')
      .eq('id', true).maybeSingle<SiteScanRow>(),
    db.from('studio_site_suggestions').select('*').neq('state', 'dismissed')
      .order('last_seen_at', { ascending: false }).overrideTypes<SiteSuggestion[], { merge: false }>(),
    readSettingsStatus()
  ]);

  let scanRow = scanResult.error ? null : scanResult.data;
  let connectionColumnsMissing = false;
  if (scanResult.error) {
    // A missing connection-status migration must not hide suggestions or scan results.
    const fallback = await db.from('studio_site_scan').select('last_attempt_at,last_success_at,outcome')
      .eq('id', true).maybeSingle<SiteScanRow>();
    if (!fallback.error && fallback.data) {
      scanRow = fallback.data;
      connectionColumnsMissing = true;
    }
  }
  const health = scanHealth(scanRow);
  const rows = (suggestionsResult.data ?? []).filter((item) => Object.hasOwn(siteChecks, item.code));
  const fieldStatus: Record<string, FieldStatus> = settings.state === 'ready' ? settings.fields : {};
  const connection = siteConnectionState({
    deskOrigin: Boolean(vercelProductionOrigin()),
    fields: integrationSettings.ownSite.map((field) => ({
      key: field.key,
      label: field.label,
      configured: Boolean(field.parse(process.env[field.key] ?? '')),
      saved: Boolean(fieldStatus[field.key]?.saved),
      blocked: Boolean(fieldStatus[field.key]?.blocked),
      override: Boolean(fieldStatus[field.key]?.override)
    })),
    lastCheck: scanRow ? { ok: scanRow.connection_ok ?? null, at: scanRow.connection_checked_at ?? null, note: scanRow.connection_note ?? null } : null
  });

  const codeParam = parseSuggestionCode(params.suggestion);
  const selected = codeParam ? rows.find((item) => item.code === codeParam) ?? null : null;
  const panelParam = parseSitePanel(params.panel);
  const connectionsOpen = panelParam === 'connections';
  const suggestionPanel: SitePanel | null = selected ? (panelParam && panelParam !== 'connections' ? panelParam : 'details') : null;
  const dialogOpen = connectionsOpen || Boolean(selected && suggestionPanel);
  const listHref = sitePageHref({ filter });
  const summary = siteSummary(rows);
  const sorted = sortSuggestions(rows);
  const filtered = filterSuggestions(sorted, filter);

  let patchPreview: SitePatchPreview | null = null;
  if (selected && (suggestionPanel === 'implement' || suggestionPanel === 'prepare') && canPrepareSitePatch(selected.code) && config) {
    patchPreview = await previewSitePatch(config, uid, selected.code).catch(() => ({
      ok: false as const,
      reason: 'The current website configuration could not be read from GitHub. Confirm the connection, or prepare the header change by hand.'
    }));
  }

  const statusWord = connection.ready && connection.github === 'verified' ? 'Verified' : connection.ready ? 'Not verified' : 'Needs setup';

  return <Shell active="own-site" owner>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Website improvement queue</p>
        <h1>own.site<span className="period" aria-hidden="true" /></h1>
        <p>Public checks on <a className="text-link" href={siteOrigin}>own-id.co.uk</a> and the reviewed path from a finding to a tested website change.</p>
      </div>
      <form action={scanSite}>
        <input type="hidden" name="return" value={listHref} />
        <SubmitButton pendingLabel="Checking…" className="button">{health.tone === 'running' ? 'Check running…' : 'Run site checks'}</SubmitButton>
      </form>
    </header>
    <SectionTabs section="studio" active="own-site" owner />
    {!dialogOpen && <Notice notice={notice} />}
    {connectionColumnsMissing && <p className={styles.callout} data-tone="warn" role="alert">Connection check history is unavailable until migration <code>20261230140000_site_connection_status.sql</code> is applied. Suggestions and scan results still work.</p>}
    {!dialogOpen && <RefreshWorkspace interval={60_000} />}
    {codeParam && !selected && <p className={styles.callout} data-tone="warn" role="status">That suggestion is no longer in the queue. <Link className="text-link" href={listHref}>Show the current suggestions</Link>.</p>}

    <div className={styles.page}>
      <section className={styles.scanBar} data-tone={health.tone} aria-labelledby="scan-status-title">
        <div className={styles.scanMain}>
          <p className="eyebrow">Website checks</p>
          <h2 id="scan-status-title">{health.tone === 'ok' ? <><Globe size={18} aria-hidden /> {health.label}</> : health.label}</h2>
          <p>{health.detail}</p>
          <div className={styles.scanMeta}>
            <span>Last successful check: {health.lastSuccessAt ? formatSiteTime(health.lastSuccessAt) : 'None yet'}</span>
            <span>Last attempt: {health.lastAttemptAt ? formatSiteTime(health.lastAttemptAt) : 'None yet'} · Scheduled daily at 08:00 UTC when the scheduler is configured</span>
          </div>
        </div>
        <div className={styles.scanActions}>
          <Link className="button secondary" href={sitePageHref({ filter, panel: 'connections' })} aria-haspopup="dialog">Connection settings</Link>
        </div>
      </section>

      <section className={styles.scanBar} data-tone={connection.ready && connection.github === 'verified' ? 'ok' : 'failed'} aria-labelledby="connection-summary-title">
        <div className={styles.scanMain}>
          <p className="eyebrow">Website connection</p>
          <h2 id="connection-summary-title">{connection.headline}</h2>
          <p>{connection.detail}</p>
        </div>
        <div className={styles.scanActions}>
          <span className={styles.chip} data-tone={connection.ready && connection.github === 'verified' ? 'passed' : 'needs-work'}>{statusWord}</span>
          <Link className="button secondary" href={sitePageHref({ filter, panel: 'connections' })} aria-haspopup="dialog">Review connections</Link>
        </div>
      </section>

      {suggestionsResult.error
        ? <p className={styles.callout} data-tone="warn" role="alert">Suggestions are unavailable. The website check results could not be read. Try again shortly or run the site checks again.</p>
        : <>
          <div className={styles.stats} aria-label="Suggestion summary">
            <Link className={styles.stat} href={sitePageHref({ filter: 'needs-work' })} aria-current={filter === 'needs-work' ? 'true' : undefined}>
              <strong>{summary.needsWork}</strong><span>Needs work</span>
            </Link>
            <Link className={styles.stat} href={sitePageHref({ filter: 'in-progress' })} aria-current={filter === 'in-progress' ? 'true' : undefined}>
              <strong>{summary.inProgress}</strong><span>In progress</span>
            </Link>
            <Link className={styles.stat} href={sitePageHref({ filter: 'held' })} aria-current={filter === 'held' ? 'true' : undefined}>
              <strong>{summary.held}</strong><span>Held for later</span>
            </Link>
            <Link className={styles.stat} href={sitePageHref({ filter: 'passed' })} aria-current={filter === 'passed' ? 'true' : undefined}>
              <strong>{summary.passed}</strong><span>Passed since last check</span>
            </Link>
          </div>

          <nav className={styles.filters} aria-label="Filter suggestions">
            {siteFilterOrder.map((key) => {
              const count = key === 'all' ? rows.length : key === 'needs-work' ? summary.needsWork : key === 'in-progress' ? summary.inProgress : key === 'held' ? summary.held : summary.passed;
              return <Link key={key} className={styles.filterLink} href={sitePageHref({ filter: key })}
                aria-current={filter === key ? 'page' : undefined}>{siteFilterLabels[key]} <span aria-hidden="true">· {count}</span><span className={styles.srOnly}> ({count})</span></Link>;
            })}
          </nav>

          {rows.length === 0
            ? <p className={styles.message}>{health.lastSuccessAt ? 'The latest check found no website issues. New findings appear here after a check runs.' : 'No suggestions have been recorded yet. Run site checks to check the public website responses.'}</p>
            : filtered.length === 0
              ? <p className={styles.message}>No suggestions match “{siteFilterLabels[filter]}”. <Link className="text-link" href={listHref}>Show all checks</Link>.</p>
              : groups.map((group) => {
                const items = filtered.filter((item) => suggestionGroup(item) === group.key);
                if (!items.length) return null;
                return <section className={styles.section} key={group.key} aria-labelledby={`site-group-${group.key}`}>
                  <div className={styles.groupHeading}>
                    <h2 id={`site-group-${group.key}`}>{group.label}</h2>
                    <span>{items.length} {items.length === 1 ? 'suggestion' : 'suggestions'}</span>
                  </div>
                  <div className={styles.grid}>
                    {items.map((item) => <SuggestionCard key={item.code} item={item} filter={filter} connection={connection}
                      previewMatches={Boolean(config && sitePreviewMatches(config, item))} />)}
                  </div>
                </section>;
              })}
        </>}
    </div>

    {connectionsOpen && (() => {
      const returnHref = sitePageHref({ filter, panel: 'connections' });
      return <SiteDialog id="site-connections-dialog" titleId="site-connections-title" eyebrow="own.site" title="Website connections"
        meta="GitHub, Vercel and the Desk settings that let the own.site workflow run." closeHref={listHref} wide>
        <Notice notice={notice} />
        {connectionColumnsMissing && <p className={styles.callout} data-tone="warn" role="alert">Connection check history is unavailable until migration <code>20261230140000_site_connection_status.sql</code> is applied.</p>}
        <p className={styles.callout} data-tone={connection.ready && connection.github === 'verified' ? 'ok' : 'warn'}>{connection.headline}. {connection.detail}</p>
        <ConnectionChecklist connection={connection} />
        <div className={styles.dialogActions}>
          {connection.ready && <>
            <form action={connectSiteGitHub}>
              <input type="hidden" name="return" value={returnHref} />
              <SubmitButton className={connection.github === 'verified' ? 'button secondary' : 'button'} pendingLabel="Opening GitHub…">Sign in with GitHub</SubmitButton>
            </form>
            <form action={checkSiteGitHub}>
              <input type="hidden" name="return" value={returnHref} />
              <SubmitButton className={connection.github === 'verified' ? 'button secondary' : 'button'} pendingLabel="Checking connection…">Check connections</SubmitButton>
            </form>
          </>}
          {!connection.ready && <p className={styles.mutedText}>Save the missing settings first. The connection check needs the repository, branch, connector UID, Vercel project, team and token before it can verify access.</p>}
        </div>
        <dl className={styles.detailList}>
          <dt>What the check verifies</dt>
          <dd>The GitHub account can push to the verified repository, the Vercel project is Git-linked to that repository and Production branch, and the project owns the verified www.own-id.co.uk domain. Tokens and secrets are never shown, logged or stored here.</dd>
        </dl>
        <section className={styles.section} aria-labelledby="site-settings-title">
          <h3 id="site-settings-title">Website connection settings</h3>
          <p className={styles.mutedText}>{settingsHelp(settings)}</p>
          {settings.state !== 'ready' && <p className={styles.mutedText}><Link className="text-link" href="/integrations">Open Integrations</Link></p>}
          <SettingsFields group="ownSite" settings={settings} title="Configure website connections" />
        </section>
        <details className="integration-settings">
          <summary>How the release path works</summary>
          <ol className={styles.prose}>
            <li>Implement: creates Nick’s work item on Today and, for the two supported header edits with a verified connection, a draft <code>own-site/</code> pull request.</li>
            <li>Preview ready: allow Vercel Preview deploys for <code>own-site/</code> branches, then check preview status here.</li>
            <li>Test and approve commit: open the preview, test the change, then approve the exact displayed commit on this page.</li>
            <li>Review and merge on GitHub: open the pull request, review its checks and merge there. The Desk never merges or deploys the live site for you.</li>
          </ol>
        </details>
        <div className={styles.dialogActions}><Link className="button secondary" href={listHref} scroll={false} prefetch={false}>Back to suggestions</Link></div>
      </SiteDialog>;
    })()}

    {selected && suggestionPanel && (() => {
      const check = siteChecks[selected.code];
      const tone = suggestionTone(selected);
      const selfImplement = canPrepareSitePatch(selected.code);
      const previewMatches = Boolean(config && sitePreviewMatches(config, selected));
      const context = { connection, previewMatches, selfImplement };
      const next = suggestionNextStep(selected, context);
      const preview = previewMatches ? safePreviewUrl(selected.preview_url) : null;
      const pull = safePullUrl(selected.preview_repo, selected.pull_number);
      const closeHref = listHref;
      const panelHref = (panel: SitePanel) => sitePageHref({ filter, suggestion: selected.code, panel });
      const returnHref = panelHref(suggestionPanel);
      const detailsHref = panelHref('details');
      const title = suggestionPanel === 'implement' ? `Implement: ${check.title}`
        : suggestionPanel === 'prepare' ? `Prepare draft preview: ${check.title}`
          : suggestionPanel === 'preview' ? `Preview status: ${check.title}`
            : suggestionPanel === 'approve' ? `Approve preview: ${check.title}`
              : suggestionPanel === 'link-pull' ? `Link pull request: ${check.title}`
                : suggestionPanel === 'hold' ? `Hold: ${check.title}`
                  : suggestionPanel === 'restore' ? `Move back: ${check.title}`
                    : suggestionPanel === 'dismiss' ? `Hide suggestion: ${check.title}`
                      : check.title;
      const meta = `${check.category} · ${suggestionStatusLabel(selected)}`;
      const backToDetails = <Link className="button secondary" href={detailsHref} scroll={false} prefetch={false}>Back to suggestion</Link>;

      return <SiteDialog id={`site-dialog-${selected.code}`} titleId={`site-dialog-title-${selected.code}`}
        eyebrow="own.site suggestion" title={title} meta={meta} closeHref={closeHref} triggerKey={selected.code} wide={['details', 'implement', 'prepare', 'preview', 'approve', 'link-pull'].includes(suggestionPanel)}>
        <Notice notice={notice} />

        {suggestionPanel === 'details' && <>
          {tone === 'passed'
            ? <p className={styles.callout} data-tone="ok">The latest check passed, so there is nothing to release for this check. {selected.state !== 'new' && selected.state !== 'held' ? 'The earlier request and its approval stay recorded.' : ''}</p>
            : tone === 'held'
              ? <p className={styles.callout} data-tone="warn">This suggestion is held for later. It stays orange in the queue until you move it back to Needs work, implement it, or hide it.</p>
              : <p className={styles.callout} data-tone={tone === 'needs-work' ? 'warn' : 'info'}><strong>Next step:</strong> {next.detail}</p>}
          {next.blocker && tone !== 'passed' && <p className={styles.callout} data-tone="warn">{next.blocker}</p>}
          <dl className={styles.detailList}>
            <dt>What we found</dt>
            <dd>{selected.present ? selected.evidence : 'The latest public check passed this check.'}</dd>
            <dt>Why it matters</dt>
            <dd>{check.why}</dd>
            <dt>What fixes it</dt>
            <dd>{check.action}</dd>
            <dt>How the Desk can change it</dt>
            <dd>{suggestionSupport(selfImplement)}</dd>
            <dt>Website connection</dt>
            <dd>{connection.headline}. {connection.detail}</dd>
            <dt>How to verify after release</dt>
            <dd>{check.verify}</dd>
          </dl>
          {(selected.task_id || pull || (selected.preview_sha && selected.state !== 'requested')) && <div className={styles.previewBox}>
            {selected.task_id && <p><strong>Work item:</strong> <Link className="text-link" href={`/?task=${selected.task_id}#review`}>Open Nick’s work item on Today</Link></p>}
            {pull && <p><strong>Pull request:</strong> <a className="text-link" href={pull} target="_blank" rel="noreferrer">#{selected.pull_number} on GitHub <ArrowUpRight size={13} aria-hidden /></a></p>}
            {selected.preview_branch && <p><strong>Branch:</strong> <code className={styles.sha}>{selected.preview_branch}</code></p>}
            {selected.preview_sha && <p><strong>Displayed commit:</strong> <code className={styles.sha}>{selected.preview_sha}</code></p>}
            {preview && <p><strong>Preview:</strong> <a className="text-link" href={preview} target="_blank" rel="noreferrer">Open preview <ArrowUpRight size={13} aria-hidden /></a></p>}
          </div>}
          {tone !== 'passed' && <>
            <h3>Release path</h3>
            <ReleasePath item={selected} context={context} />
          </>}
          <div className={styles.dialogActions}>
            {(tone === 'needs-work' || tone === 'held') && <>
              {tone === 'held' && <Link className="button" href={panelHref('restore')} scroll={false} prefetch={false} aria-haspopup="dialog">Move back to needs work</Link>}
              <Link className={tone === 'needs-work' ? 'button' : 'button secondary'} href={panelHref('implement')} scroll={false} prefetch={false} aria-haspopup="dialog">Implement now</Link>
              {tone === 'needs-work' && <Link className="button secondary" href={panelHref('hold')} scroll={false} prefetch={false} aria-haspopup="dialog">Hold for later</Link>}
              <Link className="button secondary" href={panelHref('dismiss')} scroll={false} prefetch={false} aria-haspopup="dialog">Don’t show again</Link>
            </>}
            {tone === 'progress' && selected.state === 'requested' && (selfImplement && connection.ready && connection.github === 'verified'
              ? <>
                <Link className="button" href={panelHref('prepare')} scroll={false} prefetch={false} aria-haspopup="dialog">Prepare draft preview</Link>
                <Link className="button secondary" href={panelHref('link-pull')} scroll={false} prefetch={false} aria-haspopup="dialog">Link a pull request</Link>
              </>
              : <Link className="button" href={panelHref('link-pull')} scroll={false} prefetch={false} aria-haspopup="dialog">Link pull request</Link>)}
            {tone === 'progress' && selected.state === 'previewing' && <>
              {selected.pull_number && previewMatches && <CheckPreviewForm code={selected.code} returnHref={returnHref} label="Check preview status" className="button" />}
              {pull && previewMatches && <a className="button secondary" href={pull} target="_blank" rel="noreferrer">Open pull request <ArrowUpRight size={14} aria-hidden /></a>}
              {!(selected.pull_number && previewMatches) && <Link className="button secondary" href={panelHref('link-pull')} scroll={false} prefetch={false} aria-haspopup="dialog">Link a pull request</Link>}
            </>}
            {tone === 'ready' && <>
              {preview && <a className="button secondary" href={preview} target="_blank" rel="noreferrer">Open preview <ArrowUpRight size={14} aria-hidden /></a>}
              {previewMatches && preview && selected.preview_sha
                ? <Link className="button" href={panelHref('approve')} scroll={false} prefetch={false} aria-haspopup="dialog">Approve preview</Link>
                : <Link className="button" href={panelHref('preview')} scroll={false} prefetch={false} aria-haspopup="dialog">Review preview status</Link>}
              {selected.pull_number && previewMatches && <CheckPreviewForm code={selected.code} returnHref={returnHref} />}
            </>}
            {tone === 'approved' && <>
              {previewMatches && selected.preview_sha
                ? <OpenPullForm item={selected} code={selected.code} />
                : <Link className="button" href={panelHref('preview')} scroll={false} prefetch={false} aria-haspopup="dialog">Review saved approval</Link>}
              {pull && previewMatches && <a className="button secondary" href={pull} target="_blank" rel="noreferrer">Open pull request <ArrowUpRight size={14} aria-hidden /></a>}
            </>}
            <Link className="button secondary" href={closeHref} scroll={false} prefetch={false}>Back to suggestions</Link>
          </div>
        </>}

        {suggestionPanel === 'implement' && (tone !== 'needs-work' && tone !== 'held'
          ? <><p className={styles.callout} data-tone="warn">This suggestion is no longer waiting to be implemented. Its current step is: {next.detail}</p>{backToDetails}</>
          : <>
            <p className={styles.prose}><strong>What happens when you continue</strong></p>
            <ul className={styles.prose}>
              <li>One work item for Nick is created on Today with the check, evidence and fix brief.</li>
              <li>{selfImplement
                ? connection.ready && connection.github === 'verified'
                  ? 'The Desk creates a draft own-site/ pull request that adds only the header shown below.'
                  : 'No pull request is created until the website connection is ready and GitHub is verified. If the connection cannot be verified, the work item is still created and you can link a pull request later.'
                : 'Nothing is changed automatically. Prepare the change in the website repository and link its pull request here.'}</li>
              <li>Nothing is merged or deployed from this step. The live site changes only after you test the preview, approve the exact commit and merge on GitHub.</li>
            </ul>
            {selfImplement ? <section className={styles.section} aria-labelledby="site-change-title">
              <h3 id="site-change-title">Exact change</h3>
              {patchPreview?.ok
                ? <><p className={styles.mutedText}>{patchPreview.summary} Read from the verified branch’s next.config.mjs.</p><pre className={styles.diff} tabIndex={0} aria-label="Exact change to next.config.mjs">{patchPreview.diff}</pre></>
                : patchPreview
                  ? <><p className={styles.callout} data-tone="warn">{patchPreview.reason}</p><pre className={styles.diff} tabIndex={0} aria-label="Planned change to next.config.mjs">{sitePatchPreviewText(selected.code)}</pre></>
                  : <><p className={styles.mutedText}>The Desk reads the current next.config.mjs when the website connection is verified. The supported change it will make is:</p><pre className={styles.diff} tabIndex={0} aria-label="Planned change to next.config.mjs">{sitePatchPreviewText(selected.code)}</pre></>}
            </section> : <p className={styles.callout} data-tone="info">This check is not one of the two header edits the Desk can apply itself. Nick’s work item covers the brief; the change needs a prepared own-site/ pull request linked here by hand.</p>}
            <form action={triageSiteSuggestion} className={styles.dialogActions}>
              <input type="hidden" name="code" value={selected.code} />
              <input type="hidden" name="decision" value="implement" />
              <input type="hidden" name="return" value={detailsHref} />
              <SubmitButton pendingLabel="Creating work item…">{selfImplement && connection.ready && connection.github === 'verified' ? 'Create work item and draft pull request' : 'Create work item for Nick'}</SubmitButton>
              {backToDetails}
            </form>
          </>)}

        {suggestionPanel === 'prepare' && (selected.state !== 'requested' || !selfImplement
          ? <><p className={styles.callout} data-tone="warn">A draft preview can only be prepared for a requested suggestion that the Desk can apply itself.</p>{backToDetails}</>
          : <>
            {patchPreview?.ok
              ? <><p className={styles.callout} data-tone="info">{patchPreview.summary} This creates only a draft pull request on an own-site/ branch. Nothing is merged or deployed.</p><pre className={styles.diff} tabIndex={0} aria-label="Exact change to next.config.mjs">{patchPreview.diff}</pre></>
              : patchPreview
                ? <p className={styles.callout} data-tone="warn">{patchPreview.reason}</p>
                : <p className={styles.callout} data-tone="info">{connection.headline}. {connection.detail}</p>}
            <p className={styles.mutedText}>Planned change:</p>
            <pre className={styles.diff} tabIndex={0} aria-label="Planned change to next.config.mjs">{sitePatchPreviewText(selected.code)}</pre>
            <form action={prepareSitePreview} className={styles.dialogActions}>
              <input type="hidden" name="code" value={selected.code} />
              <input type="hidden" name="return" value={detailsHref} />
              <SubmitButton pendingLabel="Preparing draft…">Prepare draft preview</SubmitButton>
              {backToDetails}
            </form>
          </>)}

        {suggestionPanel === 'preview' && <>
          <dl className={styles.detailList}>
            <dt>Pull request</dt>
            <dd>{pull && selected.pull_number ? <a className="text-link" href={pull} target="_blank" rel="noreferrer">#{selected.pull_number} on GitHub <ArrowUpRight size={13} aria-hidden /></a> : 'No pull request is linked for the current connection.'}</dd>
            <dt>Branch</dt>
            <dd><code className={styles.sha}>{selected.preview_branch ?? 'Not linked yet'}</code></dd>
            <dt>Displayed commit</dt>
            <dd><code className={styles.sha}>{selected.preview_sha ?? 'Not linked yet'}</code></dd>
            <dt>Vercel preview</dt>
            <dd>{preview ? <a className="text-link" href={preview} target="_blank" rel="noreferrer">Open preview <ArrowUpRight size={13} aria-hidden /></a> : previewMatches ? 'No ready preview is recorded for this commit yet. Allow Preview deploys for own-site/ branches, then check again.' : 'The saved preview belongs to a different website connection.'}</dd>
          </dl>
          {!previewMatches && <p className={styles.callout} data-tone="warn">The saved preview details do not match the current website settings. Check preview status or link the correct pull request before approving anything.</p>}
          {selected.state === 'ready' && preview && previewMatches && selected.preview_sha && <p className={styles.callout} data-tone="info">The preview is ready. Open it, test the change, then approve the displayed commit.</p>}
          {selected.state === 'approved' && <p className={styles.callout} data-tone="ok">The displayed commit is approved. Review and merge its pull request on GitHub to release the change.</p>}
          <div className={styles.dialogActions}>
            {selected.pull_number && previewMatches && ['requested', 'previewing', 'ready'].includes(selected.state) && <CheckPreviewForm code={selected.code} returnHref={returnHref} label="Check preview status" className="button" />}
            {preview && <a className="button secondary" href={preview} target="_blank" rel="noreferrer">Open preview <ArrowUpRight size={14} aria-hidden /></a>}
            {selected.state === 'ready' && preview && previewMatches && selected.preview_sha && <Link className="button" href={panelHref('approve')} scroll={false} prefetch={false} aria-haspopup="dialog">Approve preview</Link>}
            {selected.state === 'approved' && previewMatches && selected.preview_sha && <OpenPullForm item={selected} code={selected.code} />}
            {['requested', 'previewing', 'ready'].includes(selected.state) && <Link className="button secondary" href={panelHref('link-pull')} scroll={false} prefetch={false} aria-haspopup="dialog">{selected.pull_number ? 'Link a different pull request' : 'Link pull request'}</Link>}
            {backToDetails}
          </div>
        </>}

        {suggestionPanel === 'approve' && (selected.state !== 'ready' || !previewMatches || !preview || !selected.preview_sha
          ? <><p className={styles.callout} data-tone="warn">This suggestion is not ready to approve for the current connection. Check the preview status and review the displayed commit first.</p>{backToDetails}</>
          : <>
            <p className={styles.callout} data-tone="warn">Approve only after you opened this preview and tested the change. Approval records this exact commit. It does not merge the pull request or change the live site.</p>
            <dl className={styles.detailList}>
              <dt>Displayed commit</dt>
              <dd><code className={styles.sha}>{selected.preview_sha}</code></dd>
              <dt>Branch</dt>
              <dd><code className={styles.sha}>{selected.preview_branch}</code></dd>
              <dt>Pull request</dt>
              <dd>{pull && selected.pull_number ? <a className="text-link" href={pull} target="_blank" rel="noreferrer">#{selected.pull_number} on GitHub <ArrowUpRight size={13} aria-hidden /></a> : '—'}</dd>
              <dt>Preview</dt>
              <dd><a className="text-link" href={preview} target="_blank" rel="noreferrer">Open preview for commit {shortSha(selected.preview_sha)} <ArrowUpRight size={13} aria-hidden /></a></dd>
            </dl>
            <form action={approveSitePreview} className="stack">
              <input type="hidden" name="code" value={selected.code} />
              <input type="hidden" name="sha" value={selected.preview_sha} />
              <input type="hidden" name="return" value={suggestionPanel === 'approve' ? panelHref('details') : returnHref} />
              <label className="checkbox"><input name="tested" value="yes" type="checkbox" required /> I opened the preview and tested commit {shortSha(selected.preview_sha)} ({selected.preview_sha.slice(0, 12)}…).</label>
              <div className={styles.dialogActions}>
                <SubmitButton pendingLabel="Approving…">Approve for release</SubmitButton>
                {backToDetails}
              </div>
            </form>
          </>)}

        {suggestionPanel === 'link-pull' && (['requested', 'previewing', 'ready'].includes(selected.state)
          ? <>
            <p className={styles.callout} data-tone="info">{sitePullRules}</p>
            {selected.pull_number && <p className={styles.mutedText}>Currently linked: pull request #{selected.pull_number}. Linking another replaces it and clears the saved preview approval.</p>}
            <form action={linkSitePull} className="stack">
              <input type="hidden" name="code" value={selected.code} />
              <input type="hidden" name="return" value={detailsHref} />
              <label>Pull request number
                <input name="pull_number" type="number" min="1" max="999999999" required defaultValue={selected.pull_number ?? undefined} inputMode="numeric" />
              </label>
              <div className={styles.dialogActions}>
                <SubmitButton pendingLabel="Linking…">Link pull request</SubmitButton>
                {backToDetails}
              </div>
            </form>
          </>
          : <><p className={styles.callout} data-tone="warn">A pull request is linked after implementation is requested. Implement now first, then link the prepared pull request.</p>{backToDetails}</>)}

        {suggestionPanel === 'hold' && (tone === 'needs-work' || (tone === 'held' && selected.state === 'held')
          ? <>
            <p className={styles.prose}>Hold keeps this suggestion in the queue but moves it out of Needs work. It stays orange and stays visible until you move it back or implement it. Future scans keep updating its evidence.</p>
            <form action={triageSiteSuggestion} className={styles.dialogActions}>
              <input type="hidden" name="code" value={selected.code} />
              <input type="hidden" name="decision" value="hold" />
              <input type="hidden" name="return" value={detailsHref} />
              <SubmitButton pendingLabel="Holding…">Hold for later</SubmitButton>
              {backToDetails}
            </form>
          </>
          : <><p className={styles.callout} data-tone="warn">This suggestion cannot be held in its current state.</p>{backToDetails}</>)}

        {suggestionPanel === 'restore' && tone === 'held' && selected.state === 'held'
          ? <>
            <p className={styles.prose}>Move this held suggestion back to Needs work so it appears with the active items.</p>
            <form action={triageSiteSuggestion} className={styles.dialogActions}>
              <input type="hidden" name="code" value={selected.code} />
              <input type="hidden" name="decision" value="restore" />
              <input type="hidden" name="return" value={detailsHref} />
              <SubmitButton pendingLabel="Moving…">Move back to needs work</SubmitButton>
              {backToDetails}
            </form>
          </>
          : <><p className={styles.callout} data-tone="warn">Only a held suggestion can be moved back to Needs work.</p>{backToDetails}</>}

        {suggestionPanel === 'dismiss' && (tone === 'needs-work' || tone === 'held')
          ? <>
            <p className={styles.prose}>Hide this suggestion. It stays hidden if the same check appears again in future scans. The check still runs in the background. Hiding a check is not a fix.</p>
            <form action={triageSiteSuggestion} className={styles.dialogActions}>
              <input type="hidden" name="code" value={selected.code} />
              <input type="hidden" name="decision" value="dismiss" />
              <input type="hidden" name="return" value={listHref} />
              <SubmitButton pendingLabel="Hiding…">Don’t show again</SubmitButton>
              {backToDetails}
            </form>
          </>
          : <><p className={styles.callout} data-tone="warn">This suggestion is already past the triage step and cannot be hidden.</p>{backToDetails}</>}
      </SiteDialog>;
    })()}
  </Shell>;
}
