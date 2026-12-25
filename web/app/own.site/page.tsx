import Link from 'next/link';
import { redirect } from 'next/navigation';
import { SectionTabs } from '../daybook/SectionTabs';
import { ArrowUpRight, Globe } from 'lucide-react';
import { requireMember } from '../../lib/access';
import { sitePreviewMatches, siteReleaseConfig } from '../../lib/site-release';
import { canPrepareSitePatch } from '../../lib/site-patch';
import { safePreviewUrl, siteChecks, siteOrigin, type SiteSuggestion } from '../../lib/site-suggestions';
import { readSettingsStatus } from '../../lib/vercel-integration-settings';
import { Shell } from '../shell';
import { SettingsFields } from '../integrations/settings-fields';
import { approveSitePreview, checkSiteGitHub, checkSitePreview, connectSiteGitHub, linkSitePull, openApprovedSitePull, prepareSitePreview, scanSite, triageSiteSuggestion } from './actions';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const notices = {
  scanned: 'Website checks completed.',
  recent: 'A check ran recently. Try again in 15 minutes.',
  'scan-unavailable': 'The website checks could not complete. The previous results are still available.',
  held: 'Suggestion held for later.',
  dismissed: 'Suggestion hidden from future scans.',
  requested: 'Implementation requested. Kent C Strait’s work item is ready. Attach the website pull request once the change is prepared.',
  linked: 'Pull request linked. The Desk will check Vercel for its preview.',
  checked: 'Preview status checked.',
  approved: 'This commit’s preview has been approved. Open its pull request in GitHub when you’re ready to release.',
  'github-returned': 'Check the connection to confirm access to the website repository and Vercel project.',
  connected: 'GitHub access and the website’s Vercel release branch were verified.',
  connection: 'The website connection could not be verified. Check GitHub App access and the matching Vercel project and Production branch.',
  setup: 'Configure the website GitHub and Vercel connections first.',
  pull: 'Enter an open pull request number from the verified website repo. Its branch must start with own-site/ and target the verified release branch.',
  review: 'Review the current Vercel preview before approving. The pull request may have changed.',
  unavailable: 'The suggestion could not be updated. Refresh the page and try again.'
};

const statuses = { new: 'New suggestion', held: 'Held for later', dismissed: 'Hidden', requested: 'In preparation', previewing: 'Waiting for preview', ready: 'Preview ready', approved: 'Approved for release' };
const timestamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });

function Suggestion({ item, previewMatches, canConnect }: { item: SiteSuggestion; previewMatches: boolean; canConnect: boolean }) {
  const check = siteChecks[item.code];
  const triage = item.state === 'new' || item.state === 'held';
  const preview = previewMatches ? safePreviewUrl(item.preview_url) : null;
  const code = <input type="hidden" name="code" value={item.code} />;
  return <article className="panel integration site-suggestion" data-held={item.state === 'held'}>
    <div className="integration-head"><span>{check.category}</span><span className="status" data-status={item.state === 'ready' || item.state === 'approved' ? 'done' : undefined}>{statuses[item.state]}</span></div>
    <h2>{check.title}</h2>
    <p>{item.evidence}</p><p>{check.action}</p>
    {!item.present && <p>The latest scan cleared this check.</p>}
    {triage ? <form action={triageSiteSuggestion} className="project-buttons project-action">
      {code}
      {item.present && <button className="button" name="decision" value="implement">Implement now</button>}
      <button className="button secondary" name="decision" value="hold" disabled={item.state === 'held'}>Hold for later</button>
      <button className="button secondary" name="decision" value="dismiss">Don’t show again</button>
    </form> : <>
      <div className="project-buttons project-action">
        {item.task_id && <Link className="text-link" href={`/?task=${item.task_id}#review`}>Kent C Strait’s work item</Link>}
        {canConnect && item.state === 'requested' && canPrepareSitePatch(item.code) && <form action={prepareSitePreview}>
          {code}<button className="button secondary">Prepare draft preview</button>
        </form>}
        {preview && <a className="button secondary" href={preview} target="_blank" rel="noreferrer">Open mock preview <ArrowUpRight size={14} aria-hidden /></a>}
        {previewMatches && item.pull_number && <form action={checkSitePreview}>{code}<button className="button secondary">Check preview status</button></form>}
      </div>
      {item.state === 'ready' && preview && <form action={approveSitePreview} className="stack project-action">
        {code}<input type="hidden" name="sha" value={item.preview_sha ?? ''} />
        <label className="checkbox"><input name="tested" value="yes" type="checkbox" required /> I viewed and tested preview commit {item.preview_sha?.slice(0, 7)}.</label>
        <button className="button">Approve for release</button>
      </form>}
      {item.state === 'approved' && preview && item.pull_number && <form className="stack project-action" action={openApprovedSitePull}>
        {code}<input type="hidden" name="sha" value={item.preview_sha ?? ''} />
        <p>Approved commit <code>{item.preview_sha?.slice(0, 7)}</code></p>
        <button className="button">Review and merge on GitHub <ArrowUpRight size={14} aria-hidden /></button>
      </form>}
      {canConnect && item.state !== 'approved' && <details className="integration-settings">
        <summary>{item.pull_number ? 'Change linked pull request' : 'Link a website pull request'}</summary>
        <form action={linkSitePull} className="stack project-action">
          {code}<label>Pull request number<input name="pull_number" type="number" min="1" max="999999999" required /></label>
          <button className="button secondary">Link pull request</button>
        </form>
      </details>}
    </>}
  </article>;
}

export default async function OwnSite({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice } = await searchParams;
  const config = siteReleaseConfig();
  const [scan, suggestions, settings] = await Promise.all([
    db.from('studio_site_scan').select('last_success_at,outcome').eq('id', true).maybeSingle(),
    db.from('studio_site_suggestions').select('*').neq('state', 'dismissed').order('last_seen_at', { ascending: false }).overrideTypes<SiteSuggestion[], { merge: false }>(),
    readSettingsStatus()
  ]);
  const rows = (suggestions.data ?? []).filter((item) => Object.hasOwn(siteChecks, item.code) && (item.present || item.state !== 'new'));
  return <Shell active="own-site" owner>
    <header className="page-heading"><div>
      <h1>own.site<span className="period" aria-hidden="true" /></h1>
      <p>Website checks and improvements for <a className="text-link" href={siteOrigin}>own-id.co.uk</a>.</p>
    </div><form action={scanSite}><button className="button">Run site checks</button></form></header>
    <SectionTabs section="studio" active="own-site" owner />
    {notice && Object.hasOwn(notices, notice) && <p className="notice" role="status">{notices[notice as keyof typeof notices]}</p>}
    <section className="panel integration integration-connection" aria-label="Website connection">
      <div className="integration-head"><Globe aria-hidden size={21} />
        <span className="muted">{scan.data?.last_success_at ? `Last checked ${timestamp.format(new Date(scan.data.last_success_at))}` : 'Awaiting first completed scan'}</span>
      </div>
      {scan.data?.outcome === 'unavailable' && <p>The latest scan could not complete.</p>}
      <p>Review suggestions, test a Vercel preview and release approved changes through GitHub.</p>
      {config && <div className="project-buttons project-action">
        <form action={connectSiteGitHub}><button className="button secondary">Sign in with GitHub</button></form>
        <form action={checkSiteGitHub}><button className="button secondary">Check connections</button></form>
      </div>}
      <SettingsFields group="ownSite" settings={settings} title="Configure website connections" />
    </section>
    <div className="site-suggestions">
      {rows.map((item) => <Suggestion key={item.code} item={item} previewMatches={Boolean(config && sitePreviewMatches(config, item))} canConnect={Boolean(config)} />)}
      {!rows.length && <p className="muted">{suggestions.error ? 'Suggestions are unavailable.' : 'There are no active suggestions.'}</p>}
    </div>
  </Shell>;
}
