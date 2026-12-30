'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight, CalendarClock, CalendarDays, Check, CircleAlert, Megaphone, Plus, RefreshCw,
  Sparkles, Target, TrendingUp, Trophy
} from 'lucide-react';
import type { ReactNode } from 'react';
import {
  campaignFlags, campaignNextStep, campaignResults, campaignStatuses,
  channelSummary, daysSince, filterOpenOpportunities, formatPounds, growthAttention, growthChannels,
  growthDate, growthDueLabel, growthFigures, growthHref, growthLeadFilters, growthLeadFlags,
  growthLeadNextStep, growthStageMoves, keepInTouch, lostReview, nextOpportunities, opportunityStages,
  opportunityTotal, socialPlan, socialPostNextStep, socialPostStatuses,
  type Campaign, type CampaignResult, type EnquiryWatch, type GrowthChannel, type GrowthFlag, type GrowthHrefState,
  type GrowthLeadFilter, type GrowthPanel, type GrowthReviewRecord, type Opportunity, type SocialPost
} from '../../lib/growth';
import { customerHref } from '../../lib/customer';
import { SectionTabs } from '../daybook/SectionTabs';
import { RefreshWorkspace } from '../refresh-workspace';
import {
  createCampaign, createOpportunity, createSocialPost, markLeadContacted, markLeadLost,
  moveLeadStage, queueAngela, saveGrowthReview, saveLeadLesson, setCampaignStatus,
  updateCampaign, updateOpportunity, updateSocialPost
} from './actions';
import { skipEnquiryLead } from '../enquiries/actions';
import { GrowthDialog } from './dialog-shell';
import styles from './growth.module.css';

const notices: Record<string, string> = {
  'lead-added': 'Lead added. Set the next step and date so it comes back to you.',
  'lead-updated': 'Lead updated. The figures, pipeline, channels and Owner briefing now include the change.',
  'lead-moved': 'Lead moved. The pipeline and figures now show the new stage.',
  'lead-contacted': 'Last contact set to today. Keep in touch and stale-contact counts are updated.',
  'lead-skipped': 'Marked as not a lead. Future syncs will not create a lead for that enquiry.',
  'campaign-added': 'Campaign added. Set it live when the work starts.',
  'campaign-updated': 'Campaign updated. The results and campaign cards now include the change.',
  'campaign-failed': 'The lead was saved, but the campaign link could not be saved. Open the lead and try again.',
  angela: 'Thai Poe has the marketing job. Her plan will appear in Today for review.',
  'post-added': 'Post added to the social plan. Open it when it goes out.',
  'post-updated': 'Social post updated.',
  'review-saved': 'The focus for this month is saved.',
  'review-invalid': 'Write one change to try, then save it.',
  'social-invalid': 'Check the post idea, channel and date.',
  invalid: 'Check the fields, dates and amounts. Nothing was saved.',
  failed: 'The change could not be saved. Refresh and try again.'
};
const errorNotices = new Set(['review-invalid', 'social-invalid', 'invalid', 'failed']);

const valueText = (pence: number | null) => pence === null ? '' : (pence / 100).toFixed(pence % 100 ? 2 : 0);
const monthLabel = (month: string) => new Intl.DateTimeFormat('en-GB', {
  month: 'long', year: 'numeric', timeZone: 'Europe/London'
}).format(new Date(`${month}-01T12:00:00Z`));

function todayTaskHref(name: string, enquiryId?: string | null) {
  const params = new URLSearchParams({ new: '1', reference: name.slice(0, 200), lane: 'Studio' });
  if (enquiryId) params.set('enquiry', enquiryId);
  return `/?${params.toString()}#new-task`;
}

function stateHref(filter: GrowthLeadFilter, channel: GrowthChannel | '', state: GrowthHrefState = {}) {
  return growthHref({ leads: filter, channel: channel || undefined, ...state });
}

type DialogHref = (state: GrowthHrefState, anchor?: string) => string;

function Notice({ notice }: { notice?: string }) {
  if (!notice || !Object.hasOwn(notices, notice)) return null;
  const error = errorNotices.has(notice);
  return <p role={error ? 'alert' : 'status'} className="notice">{notices[notice]}</p>;
}

function DialogLink({ href, className, children, label }: {
  href: string; className?: string; children: ReactNode; label?: string;
}) {
  return <Link className={className} href={href} scroll={false} prefetch={false}
    aria-haspopup="dialog" aria-label={label}>{children}</Link>;
}

function Flags({ flags }: { flags: GrowthFlag[] }) {
  if (flags.length === 0) return null;
  return <ul className={styles.flags}>{flags.map((flag) =>
    <li key={flag.code} data-tone={flag.tone}>{flag.label}</li>)}</ul>;
}

function LoadError({ what }: { what: string }) {
  const router = useRouter();
  return <div className={styles.alertRow} role="alert">
    <p className="notice">{what} could not be loaded. The Desk will not show an empty list as if nothing is there.</p>
    <button type="button" className="button secondary" onClick={() => router.refresh()}>
      <RefreshCw size={14} aria-hidden /> Try again
    </button>
  </div>;
}

function Figures({ opportunities, campaigns, today, filter, channel, errors }: {
  opportunities: Opportunity[]; campaigns: Campaign[]; today: string;
  filter: GrowthLeadFilter; channel: GrowthChannel | ''; errors: GrowthErrors;
}) {
  const figures = growthFigures(opportunities, campaigns, today);
  const attention = growthAttention(opportunities, campaigns, today);
  const leadsTone = errors.opportunities ? 'unavailable' : undefined;
  const campaignTone = errors.campaigns ? 'unavailable' : undefined;
  const attentionReady = !errors.opportunities && !errors.campaigns;
  const anyAttention = attention.overdue + attention.noNextStep + attention.staleContacts
    + attention.missingLessons + attention.leadlessLive > 0;
  return <>
    <div className={styles.figures}>
      <Link className={styles.figure} href={`${stateHref('all', channel)}#pipeline`}>
        <span>Possible work</span>
        <strong>{errors.opportunities ? 'Unavailable' : formatPounds(figures.openPence)}</strong>
        <small>{errors.opportunities ? 'Leads could not be loaded' : `${figures.openCount} open ${figures.openCount === 1 ? 'lead' : 'leads'} · open stage only`}</small>
      </Link>
      <Link className={styles.figure} data-tone={leadsTone ? undefined : 'won'} data-unavailable={leadsTone}
        href={`${stateHref(filter, channel)}#won`}>
        <span>Won this month</span>
        <strong>{errors.opportunities ? 'Unavailable' : formatPounds(figures.wonMonthPence)}</strong>
        <small>{errors.opportunities ? 'Leads could not be loaded' : `${figures.wonMonthCount} ${figures.wonMonthCount === 1 ? 'job' : 'jobs'} recorded in ${monthLabel(today.slice(0, 7))}`}</small>
      </Link>
      <Link className={styles.figure} data-unavailable={campaignTone} href={`${stateHref(filter, channel)}#campaigns`}>
        <span>Live campaigns</span>
        <strong>{errors.campaigns ? 'Unavailable' : figures.liveCampaigns}</strong>
        <small>{errors.campaigns ? 'Campaigns could not be loaded' : `${attention.endingSoon} ending in the next two weeks`}</small>
      </Link>
      <Link className={styles.figure} data-tone={leadsTone ? undefined : 'lost'} data-unavailable={leadsTone}
        href={`${stateHref(filter, channel)}#missed`}>
        <span>Lost this month</span>
        <strong>{errors.opportunities ? 'Unavailable' : figures.lostMonthCount}</strong>
        <small>{errors.opportunities ? 'Leads could not be loaded' : figures.lostMonthCount ? 'Read the lesson below' : 'Nothing marked lost this month'}</small>
      </Link>
    </div>
    {attentionReady && <div className={styles.attention} aria-label="Needs attention">
      {attention.overdue > 0 && <Link href={`${stateHref('overdue', channel)}#pipeline`} data-tone="urgent">
        <CircleAlert size={13} aria-hidden /> {attention.overdue} overdue {attention.overdue === 1 ? 'lead' : 'leads'}
      </Link>}
      {attention.dueToday > 0 && <Link href={`${stateHref('due', channel)}#pipeline`}>
        <CalendarClock size={13} aria-hidden /> {attention.dueToday} due today
      </Link>}
      {attention.noNextStep > 0 && <Link href={`${stateHref('no-next-step', channel)}#pipeline`}>
        {attention.noNextStep} with no next step
      </Link>}
      {attention.staleContacts > 0 && <Link href={`${stateHref('stale', channel)}#pipeline`}>
        {attention.staleContacts} with no contact for 14+ days
      </Link>}
      {attention.leadlessLive > 0 && <Link href={`${stateHref(filter, channel)}#campaigns`}>
        <Megaphone size={13} aria-hidden /> {attention.leadlessLive} live {attention.leadlessLive === 1 ? 'campaign has' : 'campaigns have'} no linked leads
      </Link>}
      {attention.missingLessonsWon > 0 && <Link href={`${stateHref(filter, channel)}#won`}>
        {attention.missingLessonsWon} won {attention.missingLessonsWon === 1 ? 'lead needs' : 'leads need'} a lesson
      </Link>}
      {attention.missingLessonsLost > 0 && <Link href={`${stateHref(filter, channel)}#missed`}>
        {attention.missingLessonsLost} lost {attention.missingLessonsLost === 1 ? 'lead needs' : 'leads need'} a lesson
      </Link>}
      {!anyAttention && <p className={styles.calm}>Leads are up to date: no overdue follow-ups, no missing next steps and every live campaign has a linked lead.</p>}
    </div>}
  </>;
}

function FollowUpNext({ due, today, hrefFor, readOnly }: {
  due: Opportunity[]; today: string; hrefFor: DialogHref; readOnly: boolean;
}) {
  return <section className="panel" id="due" aria-labelledby="due-title">
    <div className="panel-heading"><div><p className="eyebrow">This week</p><h2 id="due-title">Follow up next</h2></div>
      <ArrowRight size={19} aria-hidden /></div>
    <div className={styles.panelBody}>
      <ul className={styles.list}>{due.map((lead) => {
      const next = growthLeadNextStep(lead, today);
      const overdue = Boolean(lead.next_on && lead.next_on < today);
      return <li key={lead.id}>
        {readOnly
          ? <strong>{lead.name}</strong>
          : <DialogLink className="text-link" href={hrefFor({ lead: lead.id, panel: 'lead' }, `lead-${lead.id}`)}>
            <strong>{lead.name}</strong>
          </DialogLink>}
        <p>{lead.next_step || 'Decide the next step.'}</p>
        <small><span className={overdue ? styles.nextUrgent : undefined}>{growthDueLabel(lead.next_on, today)}</span>
          {' · '}{formatPounds(lead.value_pence)} · {next.text}</small>
      </li>;
    })}</ul>
    </div>
  </section>;
}

function LeadCard({ lead, today, preview, campaigns, filter, channel, hrefFor, readOnly }: {
  lead: Opportunity; today: string; preview?: boolean; campaigns: Campaign[];
  filter: GrowthLeadFilter; channel: GrowthChannel | ''; hrefFor: DialogHref; readOnly: boolean;
}) {
  const flags = growthLeadFlags(lead, today, campaigns);
  const next = growthLeadNextStep(lead, today);
  const overdue = flags.some((flag) => flag.code === 'overdue');
  const moves = growthStageMoves(lead);
  const linkedCampaign = campaigns.find((campaign) => campaign.id === lead.campaign_id);
  return <article className={styles.leadCard} id={`lead-${lead.id}`} data-overdue={overdue ? true : undefined}>
    <div className={styles.cardTop}>
      <span className={styles.channelTag}>{growthChannels[lead.channel]}</span>
      <span className={styles.value}>{formatPounds(lead.value_pence)}</span>
    </div>
    <h4>{lead.name}</h4>
    {lead.contact_name && <p className={styles.contact}>
      <Link className="text-link" href={customerHref(lead.contact_name, null, preview)}>{lead.contact_name}</Link>
    </p>}
    <p className={`${styles.nextStep} ${next.tone === 'urgent' ? styles.nextUrgent : ''}`}>{next.text}</p>
    <p className={styles.metaLine}>
      <span>{growthDueLabel(lead.next_on, today)}</span>
      {lead.last_contact_on && <span>Last contact {growthDate(lead.last_contact_on)}</span>}
      <span>{opportunityStages[lead.stage]}</span>
    </p>
    {lead.next_step && <p className={styles.metaLine}><span>{lead.next_step}</span></p>}
    {lead.source_note && <p className={styles.sourceNote}>{lead.source_note}</p>}
    <Flags flags={flags} />
    {(lead.source_enquiry_id || linkedCampaign) && <div className={styles.cardLinks}>
      {lead.source_enquiry_id && <Link className="text-link" href={`/enquiries?enquiry=${lead.source_enquiry_id}#enquiry-detail`}>
        Source enquiry
      </Link>}
      {linkedCampaign && <DialogLink className="text-link" href={hrefFor({ campaign: linkedCampaign.id, panel: 'campaign' }, `campaign-${linkedCampaign.id}`)}>
        {linkedCampaign.name}
      </DialogLink>}
    </div>}
    {!readOnly && <div className={styles.cardActions}>
      <DialogLink className="button secondary" href={hrefFor({ lead: lead.id, panel: 'lead' }, `lead-${lead.id}`)}>
        Open lead <ArrowRight size={13} aria-hidden />
      </DialogLink>
      {moves[0] && <form action={moveLeadStage}>
        <input type="hidden" name="lead" value={lead.id} />
        <input type="hidden" name="stage" value={moves[0].stage} />
        <input type="hidden" name="leads" value={filter} />
        <button className="button">{moves[0].label}</button>
      </form>}
    </div>}
  </article>;
}

function Pipeline({ opportunities, campaigns, today, preview, filter, channel, hrefFor, readOnly, errors }: {
  opportunities: Opportunity[]; campaigns: Campaign[]; today: string; preview?: boolean;
  filter: GrowthLeadFilter; channel: GrowthChannel | ''; hrefFor: DialogHref; readOnly: boolean; errors: GrowthErrors;
}) {
  const filtered = errors.opportunities ? [] : filterOpenOpportunities(opportunities, filter, today, channel);
  const counts = Object.fromEntries((Object.keys(growthLeadFilters) as GrowthLeadFilter[])
    .map((key) => [key, errors.opportunities ? null : filterOpenOpportunities(opportunities, key, today, channel).length])) as
    Record<GrowthLeadFilter, number | null>;
  return <section className="panel" aria-labelledby="pipeline-title" id="pipeline">
    <div className="panel-heading">
      <div><p className="eyebrow">Pipeline</p><h2 id="pipeline-title">Leads in play</h2></div>
      <TrendingUp size={19} aria-hidden />
    </div>
    <div className={styles.panelBody}>
      <div className={styles.channelBar}>
        <nav className={styles.filterTabs} aria-label="Filter open leads">
          {(Object.keys(growthLeadFilters) as GrowthLeadFilter[]).map((key) =>
            <Link key={key} className={styles.filterTab} data-active={filter === key ? 'true' : undefined}
              aria-current={filter === key ? 'page' : undefined}
              href={`${stateHref(key, channel)}#pipeline`} scroll={false}>
              {growthLeadFilters[key]} {counts[key] !== null && <span>{counts[key]}</span>}
            </Link>)}
        </nav>
        {channel && <p className="muted">Channel: <strong>{growthChannels[channel]}</strong>{' · '}
          <Link className="text-link" href={`${stateHref(filter, '')}#pipeline`} scroll={false}>Show all channels</Link>
        </p>}
      </div>
      {errors.opportunities
        ? <LoadError what="Lead records" />
        : <>
          {filtered.length === 0 && <p className={styles.calmNote}>
            {filter === 'all' && !channel
              ? 'No open leads yet. Add a lead to start the pipeline.'
              : `No open leads match “${growthLeadFilters[filter]}”${channel ? ` for ${growthChannels[channel]}` : ''}.`}{' '}
            {(filter !== 'all' || channel) && <Link className="text-link" href={`${stateHref('all', '')}#pipeline`} scroll={false}>Clear filters</Link>}
          </p>}
          <div className={styles.board}>
            {(['new', 'scoping', 'proposal'] as const).map((stage) => {
              const items = filtered.filter((lead) => lead.stage === stage);
              return <section className={styles.column} key={stage} aria-label={opportunityStages[stage]}>
                <header><h3>{opportunityStages[stage]}</h3><small>{formatPounds(opportunityTotal(items))}</small></header>
                {items.length
                  ? items.map((lead) => <LeadCard key={lead.id} lead={lead} today={today} preview={preview}
                    campaigns={campaigns} filter={filter} channel={channel} hrefFor={hrefFor} readOnly={readOnly} />)
                  : <p className={styles.emptyBox}>{filter === 'all' && !channel
                    ? 'No leads here. Add one above, or move a lead into this stage.'
                    : 'No leads match this view.'}</p>}
              </section>;
            })}
          </div>
        </>}
    </div>
  </section>;
}

function CampaignCard({ campaign, result, today, hrefFor, readOnly }: {
  campaign: Campaign; result?: CampaignResult; today: string;
  hrefFor: DialogHref; readOnly: boolean;
}) {
  const flags = campaignFlags(campaign, result, today);
  const next = campaignNextStep(campaign, result, today);
  const quick = campaign.status === 'planned' ? { status: 'live' as const, label: 'Set live' }
    : campaign.status === 'paused' ? { status: 'live' as const, label: 'Resume' }
      : campaign.status === 'live' && campaign.ends_on && campaign.ends_on < today ? { status: 'done' as const, label: 'Mark done' }
        : null;
  const dates = [campaign.starts_on ? growthDate(campaign.starts_on) : null,
    campaign.ends_on ? growthDate(campaign.ends_on) : null].filter(Boolean).join(' – ');
  return <article className={styles.campaignCard} id={`campaign-${campaign.id}`}>
    <div className={styles.cardTop}>
      <span className={styles.channelTag}>{growthChannels[campaign.channel]}</span>
      <span className="status" data-status={campaign.status === 'live' ? 'done' : campaign.status === 'paused' ? 'failed' : undefined}>
        {campaignStatuses[campaign.status]}
      </span>
    </div>
    <h3>{campaign.name}</h3>
    <p>{campaign.goal}</p>
    <p className={styles.metaLine}>
      {dates && <span><CalendarClock size={12} aria-hidden /> {dates}</span>}
      {campaign.budget_pence !== null && <span><Target size={12} aria-hidden /> {formatPounds(campaign.budget_pence)} budget</span>}
    </p>
    <p className={`${styles.nextStep} ${next.tone === 'warn' ? styles.nextUrgent : ''}`}>{next.text}</p>
    <Flags flags={flags} />
    <p className={styles.campaignResultLine}>
      {result && result.leads > 0
        ? `${result.leads} linked ${result.leads === 1 ? 'lead' : 'leads'} · ${formatPounds(result.wonPence)} won`
        : 'No leads linked yet'}
    </p>
    {campaign.notes && <p className={styles.sourceNote}>{campaign.notes}</p>}
    {!readOnly && <div className={styles.cardActions}>
      <DialogLink className="button secondary" href={hrefFor({ campaign: campaign.id, panel: 'campaign' }, `campaign-${campaign.id}`)}>
        Open campaign <ArrowRight size={13} aria-hidden />
      </DialogLink>
      {quick && <form action={setCampaignStatus}>
        <input type="hidden" name="campaign" value={campaign.id} />
        <input type="hidden" name="status" value={quick.status} />
        <button className="button">{quick.label}</button>
      </form>}
    </div>}
  </article>;
}

function Campaigns({ campaigns, opportunities, today, filter, channel, hrefFor, readOnly, errors }: {
  campaigns: Campaign[]; opportunities: Opportunity[]; today: string;
  filter: GrowthLeadFilter; channel: GrowthChannel | ''; hrefFor: DialogHref; readOnly: boolean; errors: GrowthErrors;
}) {
  const results = campaignResults(opportunities, campaigns);
  const byCampaign = new Map(results.map((result) => [result.campaign.id, result]));
  const resultsReady = !errors.campaigns && !errors.opportunities;
  return <section className="panel" aria-labelledby="campaigns-title" id="campaigns">
    <div className="panel-heading">
      <div><p className="eyebrow">Marketing</p><h2 id="campaigns-title">Campaigns</h2></div>
      {!readOnly && <div className={styles.sectionHeadActions}>
        <DialogLink className="button" href={hrefFor({ panel: 'add-campaign' })}>
          <Plus size={15} aria-hidden /> Add campaign
        </DialogLink>
      </div>}
    </div>
    <div className={styles.panelBody}>
      {errors.campaigns
        ? <LoadError what="Campaign records" />
        : campaigns.length
          ? <div className={styles.campaignGrid}>{campaigns.map((campaign) =>
            <CampaignCard key={campaign.id} campaign={campaign} result={byCampaign.get(campaign.id)}
              today={today} hrefFor={hrefFor} readOnly={readOnly} />)}</div>
          : <p className={styles.emptyBox}>No campaigns yet. Add one to plan the audience, channel and budget in one place.</p>}
      {errors.campaigns && !readOnly && <p className={styles.note}>Add a campaign is unavailable until campaigns load again.</p>}
      {!errors.opportunities && !errors.campaigns && opportunities.length === 0 && campaigns.length > 0 &&
        <p className={styles.note}>No leads are recorded yet. Link a lead to a campaign to see its results. {
          readOnly ? null : <DialogLink className="text-link" href={hrefFor({ panel: 'add-lead' })}>Add a lead</DialogLink>
        }</p>}
      {resultsReady && <p className={styles.note}>Results count only leads linked to a campaign, using recorded values and won work. The Desk never invents reach, spend or impressions.</p>}
    </div>
  </section>;
}

function CampaignResults({ opportunities, campaigns, today, hrefFor, readOnly }: {
  opportunities: Opportunity[]; campaigns: Campaign[]; today: string; hrefFor: DialogHref; readOnly: boolean;
}) {
  if (!campaigns.length) return null;
  const results = campaignResults(opportunities, campaigns);
  return <section className="panel" aria-labelledby="campaign-results-title" id="campaign-results">
    <div className="panel-heading">
      <div><p className="eyebrow">Marketing results</p><h2 id="campaign-results-title">What each campaign brought in</h2></div>
      <Target size={19} aria-hidden />
    </div>
    <div className={styles.panelBody}>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead><tr><th>Campaign</th><th>Leads</th><th>Possible</th><th>Won</th><th>Cost for each lead</th><th>Win rate</th></tr></thead>
          <tbody>{results.map((result) => {
            const closed = result.won + result.lost;
            const winRate = closed ? Math.round((result.won / closed) * 100) : null;
            const flags = campaignFlags(result.campaign, result, today);
            return <tr key={result.campaign.id} id={`result-${result.campaign.id}`}>
              <td>
                {readOnly
                  ? <strong>{result.campaign.name}</strong>
                  : <DialogLink className={styles.channelLink} href={hrefFor({ campaign: result.campaign.id, panel: 'campaign' }, `campaign-${result.campaign.id}`)}>
                    {result.campaign.name}
                  </DialogLink>}
                {flags.some((flag) => flag.code === 'leadless') && <div className={styles.metaLine}><span>No leads linked yet</span></div>}
              </td>
              <td>{result.leads}</td>
              <td>{formatPounds(result.openPence)}</td>
              <td>{formatPounds(result.wonPence)}</td>
              <td>{result.costPerLeadPence === null ? '—' : formatPounds(result.costPerLeadPence)}</td>
              <td>{winRate === null ? '—' : `${winRate}%`}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className={styles.note}>Leads are counted by their campaign link. Won work uses the Won stage and its recorded value. Cost for each lead is the campaign budget divided by linked leads. Win rate is won divided by won plus lost.</p>
    </div>
  </section>;
}

function PostCard({ post, campaigns, today, hrefFor, readOnly }: {
  post: SocialPost; campaigns: Campaign[]; today: string; hrefFor: DialogHref; readOnly: boolean;
}) {
  const campaign = campaigns.find((item) => item.id === post.campaign_id);
  const next = socialPostNextStep(post, today);
  return <article className={styles.postCard} id={`post-${post.id}`}>
    <div className={styles.cardTop}>
      <span className={styles.channelTag}>{growthChannels[post.channel]}</span>
      <span className="status" data-status={post.status === 'posted' ? 'done' : post.status === 'skipped' ? 'failed' : undefined}>
        {socialPostStatuses[post.status]}
      </span>
    </div>
    <h4>{post.idea}</h4>
    <p className={styles.metaLine}>
      <span><CalendarDays size={12} aria-hidden /> {growthDate(post.planned_on)}</span>
      {campaign && <span><Megaphone size={12} aria-hidden /> {campaign.name}</span>}
    </p>
    <p className={`${styles.nextStep} ${next.tone === 'warn' ? styles.nextUrgent : ''}`}>{next.text}</p>
    {post.result_note && <p className={styles.sourceNote}>{post.result_note}</p>}
    {!readOnly && <div className={styles.cardActions}>
      <DialogLink className="button secondary" href={hrefFor({ post: post.id, panel: 'post' }, `post-${post.id}`)}>
        Open post <ArrowRight size={13} aria-hidden />
      </DialogLink>
    </div>}
  </article>;
}

function SocialPlan({ posts, campaigns, today, hrefFor, readOnly, errors }: {
  posts: SocialPost[]; campaigns: Campaign[]; today: string; hrefFor: DialogHref; readOnly: boolean; errors: GrowthErrors;
}) {
  const plan = socialPlan(posts, today);
  const skipped = posts.filter((post) => post.status === 'skipped')
    .sort((a, b) => b.planned_on.localeCompare(a.planned_on));
  const card = (post: SocialPost) => <PostCard key={post.id} post={post} campaigns={campaigns}
    today={today} hrefFor={hrefFor} readOnly={readOnly} />;
  return <section className="panel" id="social-plan" aria-labelledby="social-plan-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Social</p><h2 id="social-plan-title">Social plan</h2></div>
      {!readOnly && !errors.social && <div className={styles.sectionHeadActions}>
        <DialogLink className="button secondary" href={hrefFor({ panel: 'add-post' })}>
          <Plus size={15} aria-hidden /> Add post
        </DialogLink>
      </div>}
    </div>
    <div className={styles.panelBody}>
      <p className={styles.note} style={{ marginTop: 0 }}>Plan the next post and record what happened. The Desk never posts for you and never invents reach.</p>
      {errors.social
        ? <LoadError what="Social posts" />
        : <>
          {plan.due.length
            ? <div className={styles.campaignGrid}>{plan.due.map(card)}</div>
            : <p className={styles.emptyBox}>Nothing is planned for the next seven days. Add one small post.</p>}
          {plan.later.length > 0 && <details className={styles.planGroup}>
            <summary>Later · {plan.later.length}</summary>
            <div className={styles.campaignGrid}>{plan.later.map(card)}</div>
          </details>}
          {plan.posted.length > 0 && <details className={styles.planGroup}>
            <summary>Posted · {plan.posted.length}</summary>
            <div className={styles.campaignGrid}>{plan.posted.map(card)}</div>
          </details>}
          {skipped.length > 0 && <details className={styles.planGroup}>
            <summary>Skipped · {skipped.length}</summary>
            <div className={styles.campaignGrid}>{skipped.map(card)}</div>
          </details>}
        </>}
    </div>
  </section>;
}

function Channels({ opportunities, filter, channel, errors }: {
  opportunities: Opportunity[]; filter: GrowthLeadFilter; channel: GrowthChannel | ''; errors: GrowthErrors;
}) {
  const rows = channelSummary(opportunities);
  const best = rows.find((row) => row.wonPence > 0);
  return <section className="panel" aria-labelledby="channels-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Where work comes from</p><h2 id="channels-title">Channels</h2></div>
      <Trophy size={19} aria-hidden />
    </div>
    <div className={styles.panelBody}>
      {errors.opportunities
        ? <LoadError what="Channel records" />
        : rows.length
          ? <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th>Channel</th><th>Leads</th><th>Possible</th><th>Won</th><th>Win rate</th></tr></thead>
                <tbody>{rows.map((row) => <tr key={row.channel}>
                  <td>
                    <Link className={styles.channelLink} href={`${stateHref('all', row.channel)}#pipeline`} scroll={false}
                      aria-label={`Show ${row.label} leads in the pipeline`} aria-current={channel === row.channel ? 'true' : undefined}>
                      {row.label}{channel === row.channel ? ' ·' : ''}
                    </Link>
                  </td>
                  <td>{row.leads}</td>
                  <td>{formatPounds(row.openPence)}</td>
                  <td>{formatPounds(row.wonPence)}</td>
                  <td><span className={styles.winRate} title={row.winRate === null ? 'No won or lost work yet' : undefined}>
                    <progress max={100} value={row.winRate ?? 0} aria-label={`${row.label} win rate`} />
                    {row.winRate === null ? '—' : `${row.winRate}%`}</span></td>
                </tr>)}</tbody>
              </table>
            </div>
            <p className={styles.note}>{best
              ? `Most won work came from ${best.label.toLowerCase()}. Keep using it, and watch the channels with leads but no wins.`
              : 'Keep recording the channel. When work is won or lost, this table shows which channels pay.'}{' '}
              Click a channel to filter the pipeline.</p>
          </>
          : <p className={styles.emptyBox}>Add a lead with its channel. This table then shows where the work comes from.</p>}
      {!errors.opportunities && channel && <p className={styles.note}>
        Showing leads from {growthChannels[channel]}. <Link className="text-link" href={`${stateHref(filter, '')}#pipeline`} scroll={false}>Show all channels</Link>
      </p>}
    </div>
  </section>;
}

function KeepInTouch({ opportunities, today, hrefFor, readOnly, errors }: {
  opportunities: Opportunity[]; today: string; hrefFor: DialogHref; readOnly: boolean; errors: GrowthErrors;
}) {
  const rows = keepInTouch(opportunities, today);
  return <section className="panel" aria-labelledby="contact-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Retention</p><h2 id="contact-title">Keep in touch</h2></div>
      <CalendarClock size={19} aria-hidden />
    </div>
    <div className={styles.panelBody}>
      {errors.opportunities
        ? <LoadError what="Lead records" />
        : rows.length
          ? <>
            <ul className={styles.list}>{rows.slice(0, 6).map((lead) => <li key={lead.id}>
              {readOnly
                ? <strong>{lead.name}</strong>
                : <DialogLink className="text-link" href={hrefFor({ lead: lead.id, panel: 'lead' }, `lead-${lead.id}`)}>
                  <strong>{lead.name}</strong>
                </DialogLink>}
              <span>{lead.next_step || 'Choose the next step.'}</span>
              <small>{lead.last_contact_on
                ? `Last contact ${daysSince(lead.last_contact_on, today)} days ago`
                : 'No contact date recorded'} · {growthDate(lead.next_on)}</small>
            </li>)}</ul>
            <p className={styles.note}>Open leads with no contact for 14 days appear here. A short note keeps the studio in mind.{' '}
              <Link className="text-link" href="/templates">Use a template</Link>{' · '}
              <Link className="text-link" href="/follow-ups#due">Open Follow-ups</Link>
            </p>
          </>
          : <p className={styles.emptyBox}>Every open lead has had contact in the last 14 days.</p>}
    </div>
  </section>;
}

function WonRecently({ opportunities, today, hrefFor, readOnly, errors }: {
  opportunities: Opportunity[]; today: string; hrefFor: DialogHref; readOnly: boolean; errors: GrowthErrors;
}) {
  const won = opportunities.filter((lead) => lead.stage === 'won')
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? '')).slice(0, 5);
  return <section className="panel" aria-labelledby="won-title" id="won">
    <div className="panel-heading">
      <div><p className="eyebrow">Results</p><h2 id="won-title">Won recently</h2></div>
      <Check size={19} aria-hidden />
    </div>
    <div className={styles.panelBody}>
      {errors.opportunities
        ? <LoadError what="Won leads" />
        : won.length
          ? <ul className={styles.list}>{won.map((lead) => <li key={lead.id} id={`lead-${lead.id}`}>
            {readOnly
              ? <strong>{lead.name}</strong>
              : <DialogLink className="text-link" href={hrefFor({ lead: lead.id, panel: 'lead' }, `lead-${lead.id}`)}>
                <strong>{lead.name}</strong>
              </DialogLink>}
            <span>{formatPounds(lead.value_pence)} · {growthChannels[lead.channel]}</span>
            <small>{lead.outcome_on ? `Won ${growthDate(lead.outcome_on)}` : 'Won'}{lead.lesson ? ` · ${lead.lesson}` : ''}</small>
            {!lead.lesson?.trim() && <div className={styles.listActions}>
              <span className={styles.nextUrgent}>Lesson missing.</span>
              {!readOnly && <DialogLink className="text-link" href={hrefFor({ lead: lead.id, panel: 'lesson' }, `lead-${lead.id}`)}>
                Record lesson
              </DialogLink>}
            </div>}
          </li>)}</ul>
          : <p className={styles.emptyBox}>No wins recorded yet. Move a lead to Won when the work is agreed.</p>}
    </div>
  </section>;
}

function LostReviewPanel({ opportunities, today, focus, preview, hrefFor, readOnly, errors }: {
  opportunities: Opportunity[]; today: string; focus?: GrowthReviewRecord | null;
  preview?: boolean; hrefFor: DialogHref; readOnly: boolean; errors: GrowthErrors;
}) {
  const month = today.slice(0, 7);
  const review = errors.opportunities ? null : lostReview(opportunities, month);
  const missingLesson = errors.opportunities ? [] : opportunities
    .filter((lead) => lead.stage === 'lost' && !lead.lesson?.trim())
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? ''));
  return <section className="panel lost-review" id="missed" aria-labelledby="missed-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Learning · {monthLabel(month)}</p><h2 id="missed-title">What we missed</h2></div>
      <CircleAlert size={19} aria-hidden />
    </div>
    <div className={styles.panelBody}>
      {errors.review && <p role="alert" className="notice">The saved focus for this month could not be loaded.</p>}
      {!errors.review && focus && <p className={styles.focusBox}><strong>This month’s focus:</strong> {focus.focus}</p>}
      {!errors.review && !focus && !preview && <p className={styles.note} style={{ marginTop: 0 }}>No focus is saved for this month yet.</p>}
      {errors.opportunities
        ? <LoadError what="Lost leads" />
        : <>
          <p className="muted">{review!.count
            ? `${review!.count} lost ${review!.count === 1 ? 'lead' : 'leads'} · ${formatPounds(review!.pence)} of possible work.`
            : 'No lost work is recorded this month. When a lead says no, record the reason so the studio can learn.'}</p>
          {review!.themes.length > 0 && <ul className={`${styles.list} lost-review-list`}>{review!.themes.map((theme) =>
            <li key={theme.theme}>
              <strong>{theme.label}</strong>
              <span>{theme.count} {theme.count === 1 ? 'lead' : 'leads'} · {formatPounds(theme.pence)}</span>
              {theme.lessons.map((lesson, index) => <small key={index}>“{lesson}”</small>)}
            </li>)}</ul>}
          {missingLesson.length > 0 && <>
            <h3 style={{ fontSize: '1rem', margin: '14px 0 4px' }}>Lost leads with no lesson</h3>
            <ul className={styles.list}>{missingLesson.map((lead) => <li key={lead.id} id={`lead-${lead.id}`}>
              <strong>{lead.name}</strong>
              <small>{lead.outcome_on ? `Lost ${growthDate(lead.outcome_on)}` : 'Lost'} · {formatPounds(lead.value_pence)}</small>
              {!readOnly && <div className={styles.listActions}>
                <DialogLink className="text-link" href={hrefFor({ lead: lead.id, panel: 'lesson' }, `lead-${lead.id}`)}>Record lesson</DialogLink>
              </div>}
            </li>)}</ul>
          </>}
          {!readOnly && !preview && <div className={styles.cardActions}>
            <DialogLink className="button secondary" href={hrefFor({ panel: 'review' }, 'missed')}>
              {focus ? 'Update the focus' : 'Save the focus'}
            </DialogLink>
            <Link className="text-link" href={`${stateHref('overdue', '')}#pipeline`} scroll={false}>Review overdue leads</Link>
          </div>}
          <p className={styles.note}>The themes come from the lesson on each lost lead. Keep the lesson short and honest.</p>
        </>}
    </div>
  </section>;
}

function WatchPanel({ watch, preview, feedConfigured, errors, hrefFor, readOnly }: {
  watch: EnquiryWatch[]; preview?: boolean; feedConfigured: boolean; errors: GrowthErrors;
  hrefFor: DialogHref; readOnly: boolean;
}) {
  const unavailable = errors.feed || errors.pipeline;
  return <section className="panel" id="watch" aria-labelledby="watch-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Slipping through</p><h2 id="watch-title">Enquiries to rescue</h2></div>
      <CircleAlert size={19} aria-hidden />
    </div>
    <div className={styles.panelBody}>
      {!feedConfigured
        ? <p className={styles.emptyBox}>The enquiry feed is not connected. Connect it in Integrations to see new enquiries here.</p>
        : unavailable
          ? <LoadError what="Enquiry records" />
          : watch.length
            ? <ul className={styles.list}>{watch.map((row) => <li key={row.id}>
              <strong>{row.name}</strong>
              <span>{row.reason === 'quote'
                ? `Quote sent ${row.days} days ago`
                : `No reply after ${row.days} days`}</span>
              <small>{row.reference}{row.quotePence != null ? ` · ${formatPounds(row.quotePence)}` : ''}</small>
              <div className={styles.listActions}>
                {!preview && !readOnly && <DialogLink className="button secondary"
                  href={hrefFor({ panel: 'rescue', enquiry: row.id })} label={`Rescue enquiry from ${row.name}`}>
                  Rescue enquiry
                </DialogLink>}
                {!preview && <Link className="text-link" href={`/enquiries?enquiry=${row.id}#enquiry-detail`}>
                  Open the enquiry <ArrowRight size={13} aria-hidden />
                </Link>}
              </div>
            </li>)}</ul>
            : <p className={styles.emptyBox}>No enquiry has slipped this week.</p>}
      <p className={styles.note}>A new enquiry should get a reply within two days. A quote needs a nudge after seven days.</p>
    </div>
  </section>;
}

/* ------------------------------- Dialogs -------------------------------- */

function AddLeadDialog({ campaigns, filter, onClose }: { campaigns: Campaign[]; filter: GrowthLeadFilter; onClose: () => void }) {
  return <GrowthDialog id="growth-add-lead-dialog" titleId="growth-add-lead-title" eyebrow="Pipeline" title="Add a lead" onClose={onClose} wide>
    <p className={styles.ownerNote}>Add a name when someone shows interest. The channel tells you where the work comes from. A campaign link shows which marketing brought it in.</p>
    <form className="stack" action={createOpportunity}>
      <input type="hidden" name="leads" value={filter} />
      <div className="form-grid">
        <label>Name or project<input name="name" required maxLength={120} placeholder="Garden room, West Bridgford" /></label>
        <label>Contact<input name="contact_name" maxLength={120} placeholder="Alex Sample" /></label>
        <label>Channel<select name="channel" defaultValue="website">
          {Object.entries(growthChannels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Stage<select name="stage" defaultValue="new">
          {Object.entries(opportunityStages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Possible value (£)<input name="value" inputMode="decimal" placeholder="18500" /></label>
        <label>Next date<input name="next_on" type="date" /></label>
        <label>Campaign<select name="campaign" defaultValue="">
          <option value="">No campaign</option>
          {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
        </select></label>
      </div>
      <label>Next step<input name="next_step" maxLength={300} placeholder="Send the fee proposal" /></label>
      <label>Where it came from<input name="source_note" maxLength={200} placeholder="Instagram message, 10 December" /></label>
      <div className={styles.dialogActions}>
        <button className="button">Add lead</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </GrowthDialog>;
}

function LeadDialog({ lead, campaigns, panel, today, preview, filter, channel, hrefFor, readOnly, campaignsUnavailable, onClose }: {
  lead: Opportunity; campaigns: Campaign[]; panel: 'lead' | 'edit-lead' | 'lesson' | 'lost' | 'not-lead';
  today: string; preview?: boolean; filter: GrowthLeadFilter; channel: GrowthChannel | ''; hrefFor: DialogHref;
  readOnly: boolean; campaignsUnavailable: boolean; onClose: () => void;
}) {
  const flags = growthLeadFlags(lead, today, campaignsUnavailable ? [] : campaigns);
  const next = growthLeadNextStep(lead, today);
  const moves = growthStageMoves(lead);
  const linkedCampaign = campaigns.find((campaign) => campaign.id === lead.campaign_id);
  const openStage = lead.stage === 'new' || lead.stage === 'scoping' || lead.stage === 'proposal';
  const closed = lead.stage === 'won' || lead.stage === 'lost';
  const detailsHref = `${hrefFor({ lead: lead.id, panel: 'lead' }, `lead-${lead.id}`)}`;
  const headings: Record<string, { eyebrow: string; title: string }> = {
    lead: { eyebrow: 'Lead', title: lead.name },
    'edit-lead': { eyebrow: 'Edit lead', title: lead.name },
    lesson: { eyebrow: closed ? 'Lesson' : 'Mark lost', title: lead.name },
    lost: { eyebrow: 'Mark lost', title: lead.name },
    'not-lead': { eyebrow: 'Not a lead', title: lead.name }
  };
  const heading = headings[panel];
  return <GrowthDialog id={`growth-lead-dialog-${lead.id}`} titleId="growth-lead-dialog-title"
    eyebrow={heading.eyebrow} title={heading.title} onClose={onClose} wide={panel === 'lead' || panel === 'edit-lead'}
    meta={<><span>{growthChannels[lead.channel]}</span><span>{formatPounds(lead.value_pence)}</span><span>{opportunityStages[lead.stage]}</span></>}>
    {panel === 'lead' && <>
      <div className={styles.nextBox} data-tone={next.tone}>
        <div><p className={styles.nextLabel}>Next step</p><p>{next.text}</p></div>
        {!readOnly && openStage && <form action={markLeadContacted}>
          <input type="hidden" name="lead" value={lead.id} />
          <input type="hidden" name="leads" value={filter} />
          <button className="button secondary">Mark contacted today</button>
        </form>}
      </div>
      <Flags flags={flags} />
      <dl className={styles.detailGrid}>
        <div><dt>Value</dt><dd>{formatPounds(lead.value_pence)}</dd></div>
        <div><dt>Channel</dt><dd>{growthChannels[lead.channel]}</dd></div>
        <div><dt>Stage</dt><dd>{opportunityStages[lead.stage]}</dd></div>
        <div><dt>Next date</dt><dd>{growthDueLabel(lead.next_on, today)}{lead.next_on ? ` · ${growthDate(lead.next_on)}` : ''}</dd></div>
        <div><dt>Next step</dt><dd>{lead.next_step || 'No next step yet'}</dd></div>
        <div><dt>Last contact</dt><dd>{lead.last_contact_on ? growthDate(lead.last_contact_on) : 'No contact date'}</dd></div>
        {lead.contact_name && <div><dt>Contact</dt><dd>
          <Link className="text-link" href={customerHref(lead.contact_name, null, preview)}>{lead.contact_name}</Link>
        </dd></div>}
        {lead.source_note && <div><dt>Where it came from</dt><dd>{lead.source_note}</dd></div>}
        {lead.outcome_on && <div><dt>Outcome recorded</dt><dd>{growthDate(lead.outcome_on)}</dd></div>}
        {lead.lesson && <div><dt>Lesson</dt><dd>{lead.lesson}</dd></div>}
        {linkedCampaign && <div><dt>Campaign</dt><dd>{linkedCampaign.name}</dd></div>}
        {lead.source_enquiry_id && <div><dt>Source</dt><dd><Link className="text-link" href={`/enquiries?enquiry=${lead.source_enquiry_id}#enquiry-detail`}>
          Open the source enquiry
        </Link></dd></div>}
      </dl>
      <div className={styles.linkRow}>
        {lead.contact_name && <Link className="text-link" href={customerHref(lead.contact_name, null, preview)}>Customer record</Link>}
        {lead.source_enquiry_id && <Link className="text-link" href={`/enquiries?enquiry=${lead.source_enquiry_id}#enquiry-detail`}>Source enquiry</Link>}
        {linkedCampaign && <DialogLink className="text-link" href={hrefFor({ campaign: linkedCampaign.id, panel: 'campaign' }, `campaign-${linkedCampaign.id}`)}>
          Open campaign
        </DialogLink>}
        <Link className="text-link" href="/follow-ups#due">Follow-ups</Link>
        <Link className="text-link" href={todayTaskHref(lead.name, lead.source_enquiry_id)}>Create a task in Today</Link>
      </div>
      {!readOnly && <div className={styles.ownerBox}>
        <h3>Move this lead</h3>
        <div className={styles.quickRow}>
          {moves.map((move) => <form key={move.stage} action={moveLeadStage}>
            <input type="hidden" name="lead" value={lead.id} />
            <input type="hidden" name="stage" value={move.stage} />
            <input type="hidden" name="leads" value={filter} />
            <button className={move.stage === 'won' ? 'button' : 'button secondary'}>{move.label}</button>
          </form>)}
          {openStage && <DialogLink className="button secondary" href={hrefFor({ lead: lead.id, panel: 'lost' }, `lead-${lead.id}`)}>
            Mark lost…
          </DialogLink>}
          {closed && <DialogLink className="button secondary" href={hrefFor({ lead: lead.id, panel: 'lesson' }, `lead-${lead.id}`)}>
            {lead.lesson ? 'Edit lesson' : 'Record lesson'}
          </DialogLink>}
          <DialogLink className="button secondary" href={hrefFor({ lead: lead.id, panel: 'edit-lead' }, `lead-${lead.id}`)}>
            Edit details
          </DialogLink>
        </div>
        {lead.source_enquiry_id && lead.stage === 'new' && !lead.value_pence &&
          <DialogLink className="text-link" href={hrefFor({ lead: lead.id, panel: 'not-lead' }, `lead-${lead.id}`)}>
            This is not a lead
          </DialogLink>}
      </div>}
      <div className={styles.dialogActions}>
        <button type="button" className="button secondary" onClick={onClose}>Close</button>
      </div>
    </>}

    {panel === 'edit-lead' && <>
      {readOnly
        ? <p className={styles.ownerNote}>Only the studio owner can change leads.</p>
        : <form className="stack" action={updateOpportunity}>
          <input type="hidden" name="lead" value={lead.id} />
          <input type="hidden" name="leads" value={filter} />
          <div className="form-grid">
            <label>Stage<select name="stage" defaultValue={lead.stage}>
              {Object.entries(opportunityStages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <label>Possible value (£)<input name="value" inputMode="decimal" defaultValue={valueText(lead.value_pence)} /></label>
            <label>Next date<input name="next_on" type="date" defaultValue={lead.next_on ?? ''} /></label>
            <label>Last contact<input name="last_contact_on" type="date" defaultValue={lead.last_contact_on ?? ''} /></label>
            <label>Campaign<select name="campaign" defaultValue={lead.campaign_id ?? ''}>
              <option value="">No campaign</option>
              {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
            </select></label>
          </div>
          <label>Next step<input name="next_step" maxLength={300} defaultValue={lead.next_step ?? ''} /></label>
          <label>What we learned, or why it was lost<textarea name="lesson" rows={3} maxLength={800} defaultValue={lead.lesson ?? ''}
            placeholder="They chose another studio because our quote arrived late." /></label>
          <div className={styles.formActions}>
            <button className="button">Save update</button>
            <DialogLink className="button secondary" href={detailsHref}>Back to lead details</DialogLink>
            <button type="button" className="button secondary" onClick={onClose}>Close</button>
          </div>
        </form>}
    </>}

    {panel === 'lesson' && <>
      {readOnly
        ? <p className={styles.ownerNote}>Only the studio owner can change leads.</p>
        : <form className="stack" action={saveLeadLesson}>
          <input type="hidden" name="lead" value={lead.id} />
          <input type="hidden" name="leads" value={filter} />
          <p className={styles.ownerNote}>{lead.stage === 'lost'
            ? 'Write why the lead was lost. The reason feeds the monthly What we missed review.'
            : 'Write what you learned. The lesson feeds the monthly What we missed review and the next quote.'}</p>
          <label>What did we learn?<textarea name="lesson" required maxLength={800} rows={4}
            defaultValue={lead.lesson ?? ''} placeholder="They chose another studio because our quote arrived late." autoFocus /></label>
          <div className={styles.formActions}>
            <button className="button">Save lesson</button>
            <DialogLink className="button secondary" href={detailsHref}>Back to lead details</DialogLink>
            <button type="button" className="button secondary" onClick={onClose}>Close</button>
          </div>
        </form>}
    </>}

    {panel === 'lost' && <>
      {readOnly
        ? <p className={styles.ownerNote}>Only the studio owner can mark a lead lost.</p>
        : openStage
          ? <form className="stack" action={markLeadLost}>
            <input type="hidden" name="lead" value={lead.id} />
            <input type="hidden" name="leads" value={filter} />
            <p className={styles.ownerNote}>Mark “{lead.name}” as lost and write why. The reason feeds the monthly What we missed review.</p>
            <label>Why was this lead lost?<textarea name="lesson" required maxLength={800} rows={4}
              placeholder="Our quote arrived late. They chose a local firm." autoFocus /></label>
            <div className={styles.formActions}>
              <button className="button">Mark lost and save lesson</button>
              <DialogLink className="button secondary" href={detailsHref}>Back to lead details</DialogLink>
              <button type="button" className="button secondary" onClick={onClose}>Close</button>
            </div>
          </form>
          : <p className={styles.ownerNote}>This lead is already {lead.stage === 'won' ? 'won' : 'lost'}. Use Edit lesson from the lead details.</p>}
    </>}

    {panel === 'not-lead' && <>
      {readOnly || !lead.source_enquiry_id
        ? <p className={styles.ownerNote}>Only the studio owner can mark an enquiry as not a lead.</p>
        : <>
          <p className={styles.ownerNote}>Use this for spam or a supplier. It removes this new lead and stops the enquiry coming back on future syncs.</p>
          <form action={skipEnquiryLead}>
            <input type="hidden" name="enquiry" value={lead.source_enquiry_id} />
            <input type="hidden" name="from" value="growth" />
            <div className={styles.formActions}>
              <button className="quiet">Mark as not a lead</button>
              <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
            </div>
          </form>
        </>}
    </>}
  </GrowthDialog>;
}

function CampaignDialog({ campaign, result, linkedLeads, panel, today, filter, channel, hrefFor, readOnly, onClose }: {
  campaign: Campaign; result?: CampaignResult; linkedLeads: Opportunity[];
  panel: 'campaign' | 'edit-campaign'; today: string; filter: GrowthLeadFilter; channel: GrowthChannel | '';
  hrefFor: DialogHref; readOnly: boolean; onClose: () => void;
}) {
  const flags = campaignFlags(campaign, result, today);
  const next = campaignNextStep(campaign, result, today);
  const detailsHref = hrefFor({ campaign: campaign.id, panel: 'campaign' }, `campaign-${campaign.id}`);
  const dates = [campaign.starts_on ? growthDate(campaign.starts_on) : null,
    campaign.ends_on ? growthDate(campaign.ends_on) : null].filter(Boolean).join(' – ') || 'No dates set';
  const statusActions = campaign.status === 'planned'
    ? [{ status: 'live' as const, label: 'Set live' }]
    : campaign.status === 'live'
      ? [{ status: 'paused' as const, label: 'Pause' }, { status: 'done' as const, label: 'Mark done' }]
      : campaign.status === 'paused'
        ? [{ status: 'live' as const, label: 'Resume' }, { status: 'done' as const, label: 'Mark done' }]
        : [{ status: 'planned' as const, label: 'Reopen as planned' }];
  return <GrowthDialog id={`growth-campaign-dialog-${campaign.id}`} titleId="growth-campaign-dialog-title"
    eyebrow={panel === 'edit-campaign' ? 'Edit campaign' : 'Campaign'}
    title={campaign.name} onClose={onClose} wide={panel === 'campaign'}
    meta={<><span>{growthChannels[campaign.channel]}</span><span>{campaignStatuses[campaign.status]}</span>
      {campaign.budget_pence !== null && <span>{formatPounds(campaign.budget_pence)} budget</span>}</>}>
    {panel === 'campaign' && <>
      <div className={styles.nextBox} data-tone={next.tone}>
        <div><p className={styles.nextLabel}>Next step</p><p>{next.text}</p></div>
      </div>
      <Flags flags={flags} />
      <dl className={styles.detailGrid}>
        <div><dt>Goal</dt><dd>{campaign.goal}</dd></div>
        <div><dt>Dates</dt><dd>{dates}</dd></div>
        <div><dt>Status</dt><dd>{campaignStatuses[campaign.status]}</dd></div>
        <div><dt>Budget</dt><dd>{campaign.budget_pence === null ? 'No budget set' : formatPounds(campaign.budget_pence)}</dd></div>
        <div><dt>Leads linked</dt><dd>{result?.leads ?? linkedLeads.length}</dd></div>
        <div><dt>Won</dt><dd>{result ? `${formatPounds(result.wonPence)} · ${result.won} won, ${result.lost} lost` : 'No results yet'}</dd></div>
        {campaign.notes && <div><dt>What happened</dt><dd>{campaign.notes}</dd></div>}
      </dl>
      <div>
        <h3 style={{ fontSize: '1rem', margin: '0 0 4px' }}>Linked leads</h3>
        {linkedLeads.length === 0
          ? <p className={styles.ownerNote}>No lead is linked to this campaign yet. Open a lead and choose this campaign, or add a new lead and link it.</p>
          : <ul className={styles.list}>{linkedLeads.map((lead) => <li key={lead.id}>
            {readOnly
              ? <strong>{lead.name}</strong>
              : <DialogLink className="text-link" href={hrefFor({ lead: lead.id, panel: 'lead' }, `lead-${lead.id}`)}>
                <strong>{lead.name}</strong>
              </DialogLink>}
            <small>{opportunityStages[lead.stage]} · {formatPounds(lead.value_pence)} · {growthChannels[lead.channel]}</small>
          </li>)}</ul>}
      </div>
      {!readOnly && <div className={styles.ownerBox}>
        <h3>Update this campaign</h3>
        <div className={styles.quickRow}>
          {statusActions.map((action) => <form key={action.status} action={setCampaignStatus}>
            <input type="hidden" name="campaign" value={campaign.id} />
            <input type="hidden" name="status" value={action.status} />
            <button className={action.status === 'live' ? 'button' : 'button secondary'}>{action.label}</button>
          </form>)}
          <DialogLink className="button secondary" href={hrefFor({ campaign: campaign.id, panel: 'edit-campaign' }, `campaign-${campaign.id}`)}>
            Edit status and notes
          </DialogLink>
          <DialogLink className="button secondary" href={hrefFor({ panel: 'ask', campaign: campaign.id }, `campaign-${campaign.id}`)}>
            <Sparkles size={14} aria-hidden /> Ask Thai Poe for a plan
          </DialogLink>
        </div>
      </div>}
      <div className={styles.dialogActions}>
        <button type="button" className="button secondary" onClick={onClose}>Close</button>
      </div>
    </>}
    {panel === 'edit-campaign' && <>
      {readOnly
        ? <p className={styles.ownerNote}>Only the studio owner can change campaigns.</p>
        : <form className="stack" action={updateCampaign}>
          <input type="hidden" name="campaign" value={campaign.id} />
          <label>Status<select name="status" defaultValue={campaign.status}>
            {Object.entries(campaignStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label>What happened<textarea name="notes" rows={3} maxLength={800} defaultValue={campaign.notes ?? ''}
            placeholder="Two enquiries so far. The Friday post worked best." autoFocus /></label>
          <div className={styles.formActions}>
            <button className="button">Save campaign</button>
            <DialogLink className="button secondary" href={detailsHref}>Back to campaign details</DialogLink>
            <button type="button" className="button secondary" onClick={onClose}>Close</button>
          </div>
        </form>}
    </>}
  </GrowthDialog>;
}

function PostDialog({ post, campaigns, today, hrefFor, readOnly, onClose }: {
  post: SocialPost; campaigns: Campaign[]; today: string; hrefFor: DialogHref; readOnly: boolean; onClose: () => void;
}) {
  const next = socialPostNextStep(post, today);
  const campaign = campaigns.find((item) => item.id === post.campaign_id);
  return <GrowthDialog id={`growth-post-dialog-${post.id}`} titleId="growth-post-dialog-title"
    eyebrow="Social post" title={post.idea} onClose={onClose} wide
    meta={<><span>{growthChannels[post.channel]}</span><span>{socialPostStatuses[post.status]}</span>
      <span>{growthDate(post.planned_on)}</span></>}>
    <div className={styles.nextBox} data-tone={next.tone}>
      <div><p className={styles.nextLabel}>Next step</p><p>{next.text}</p></div>
    </div>
    <dl className={styles.detailGrid}>
      <div><dt>Channel</dt><dd>{growthChannels[post.channel]}</dd></div>
      <div><dt>Planned date</dt><dd>{growthDate(post.planned_on)}</dd></div>
      <div><dt>Status</dt><dd>{socialPostStatuses[post.status]}</dd></div>
      <div><dt>Campaign</dt><dd>{campaign
        ? <DialogLink className="text-link" href={hrefFor({ campaign: campaign.id, panel: 'campaign' }, `campaign-${campaign.id}`)}>{campaign.name}</DialogLink>
        : 'No campaign'}</dd></div>
      {post.result_note && <div><dt>What happened</dt><dd>{post.result_note}</dd></div>}
    </dl>
    {!readOnly && <>
      {post.status !== 'posted' && <div className={styles.quickRow}>
        <form action={updateSocialPost}>
          <input type="hidden" name="post" value={post.id} />
          <input type="hidden" name="status" value="posted" />
          <input type="hidden" name="result" value={post.result_note ?? ''} />
          <button className="button">Mark posted</button>
        </form>
        {post.status !== 'skipped' && <form action={updateSocialPost}>
          <input type="hidden" name="post" value={post.id} />
          <input type="hidden" name="status" value="skipped" />
          <input type="hidden" name="result" value={post.result_note ?? ''} />
          <button className="button secondary">Mark skipped</button>
        </form>}
      </div>}
      <form className="stack" action={updateSocialPost}>
        <input type="hidden" name="post" value={post.id} />
        <label>Status<select name="status" defaultValue={post.status}>
          {Object.entries(socialPostStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>What happened<textarea name="result" rows={2} maxLength={500} defaultValue={post.result_note ?? ''}
          placeholder="Three enquiries came from the Friday post." /></label>
        <div className={styles.formActions}>
          <button className="button secondary">Save post</button>
          <button type="button" className="button secondary" onClick={onClose}>Close</button>
        </div>
      </form>
    </>}
  </GrowthDialog>;
}

function AddCampaignDialog({ filter, onClose }: { filter: GrowthLeadFilter; onClose: () => void }) {
  return <GrowthDialog id="growth-add-campaign-dialog" titleId="growth-add-campaign-title" eyebrow="Marketing" title="Add a campaign" onClose={onClose} wide>
    <form className="stack" action={createCampaign}>
      <input type="hidden" name="leads" value={filter} />
      <div className="form-grid">
        <label>Name<input name="name" required maxLength={120} placeholder="Winter room refresh" /></label>
        <label>Channel<select name="channel" defaultValue="instagram">
          {Object.entries(growthChannels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Status<select name="status" defaultValue="planned">
          {Object.entries(campaignStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Budget (£)<input name="budget" inputMode="decimal" placeholder="600" /></label>
        <label>Starts<input name="starts_on" type="date" /></label>
        <label>Ends<input name="ends_on" type="date" /></label>
      </div>
      <label>Goal<input name="goal" required maxLength={500} placeholder="Book three January consultations" /></label>
      <label>Notes<textarea name="notes" rows={3} maxLength={800} /></label>
      <div className={styles.dialogActions}>
        <button className="button">Add campaign</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </GrowthDialog>;
}

function AddPostDialog({ campaigns, today, onClose }: { campaigns: Campaign[]; today: string; onClose: () => void }) {
  return <GrowthDialog id="growth-add-post-dialog" titleId="growth-add-post-title" eyebrow="Social" title="Add a post" onClose={onClose} wide>
    <form className="stack" action={createSocialPost}>
      <div className="form-grid">
        <label>Channel<select name="channel" defaultValue="instagram">
          {Object.entries(growthChannels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Date<input name="planned_on" type="date" required defaultValue={today} /></label>
        <label>Campaign<select name="campaign" defaultValue="">
          <option value="">No campaign</option>
          {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
        </select></label>
      </div>
      <label>Idea<textarea name="idea" required maxLength={500} rows={2}
        placeholder="Show the finished garden room, then ask what room is next." /></label>
      <div className={styles.dialogActions}>
        <button className="button">Add to the plan</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </GrowthDialog>;
}

function AskDialog({ campaigns, campaignId, onClose }: { campaigns: Campaign[]; campaignId?: string; onClose: () => void }) {
  const chosen = campaigns.find((campaign) => campaign.id === campaignId);
  return <GrowthDialog id="growth-ask-dialog" titleId="growth-ask-title" eyebrow="Thai Poe · Marketing & Social"
    title={chosen ? `Plan for ${chosen.name}` : 'Ask Thai Poe for a campaign plan'} onClose={onClose} wide>
    <p className={styles.ownerNote}>Thai Poe is the marketing agent. She writes a short plan for your review. She does not post or spend.</p>
    <form className="stack" action={queueAngela}>
      <label>Campaign<select name="campaign" defaultValue={campaignId ?? ''}>
        <option value="">A new campaign</option>
        {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
      </select></label>
      <label>What should she focus on?<textarea name="focus" rows={3} maxLength={500} autoFocus
        placeholder="Three Instagram ideas for the finished garden room. Keep the budget under £300." /></label>
      <div className={styles.dialogActions}>
        <button className="button">Send to Thai Poe</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </GrowthDialog>;
}

function ReviewDialog({ focus, today, onClose }: { focus?: GrowthReviewRecord | null; today: string; onClose: () => void }) {
  const month = today.slice(0, 7);
  return <GrowthDialog id="growth-review-dialog" titleId="growth-review-title" eyebrow={`Learning · ${monthLabel(month)}`}
    title="What we missed" onClose={onClose}>
    <form className="stack" action={saveGrowthReview}>
      <input type="hidden" name="month" value={`${month}-01`} />
      <label>One change to try this month<textarea name="focus" required maxLength={500} rows={3}
        defaultValue={focus?.focus ?? ''} placeholder="Reply to every new enquiry within one working day." autoFocus /></label>
      <p className={styles.ownerNote}>This focus appears in the monthly What we missed review and the Owner briefing.</p>
      <div className={styles.dialogActions}>
        <button className="button">{focus ? 'Update the focus' : 'Save the focus'}</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </form>
  </GrowthDialog>;
}

function RescueDialog({ row, onClose }: { row: EnquiryWatch; onClose: () => void }) {
  return <GrowthDialog id="growth-rescue-dialog" titleId="growth-rescue-title" eyebrow="Slipping through"
    title={row.name} onClose={onClose}
    meta={<><span>{row.reference}</span><span>{row.reason === 'quote' ? `Quote sent ${row.days} days ago` : `No reply after ${row.days} days`}</span>
      {row.quotePence != null && <span>{formatPounds(row.quotePence)}</span>}</>}>
    <p className={styles.ownerNote}>Rescue this enquiry by replying in Enquiries, turning it into a task in Today, or marking it as not a lead. Nothing is sent from here.</p>
    <div className={styles.quickRow}>
      <Link className="button" href={`/enquiries?enquiry=${row.id}#enquiry-detail`}>
        Open the enquiry <ArrowRight size={13} aria-hidden />
      </Link>
      <Link className="button secondary" href={todayTaskHref(row.reference, row.id)}>
        Create a task in Today
      </Link>
      <Link className="button secondary" href="/follow-ups#due">Open Follow-ups</Link>
    </div>
    <form action={skipEnquiryLead}>
      <input type="hidden" name="enquiry" value={row.id} />
      <input type="hidden" name="from" value="growth" />
      <div className={styles.ownerBox}>
        <h3>Not a lead?</h3>
        <p className={styles.ownerNote}>Use this for spam or a supplier. It removes the new lead and stops future syncs creating it again.</p>
        <div className={styles.formActions}>
          <button className="quiet">Mark as not a lead</button>
          <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </form>
  </GrowthDialog>;
}

function MissingDialog({ title, message, onClose }: { title: string; message: string; onClose: () => void }) {
  return <GrowthDialog id="growth-missing-dialog" titleId="growth-missing-title" eyebrow="Growth" title={title} onClose={onClose}>
    <p className={styles.ownerNote}>{message}</p>
    <div className={styles.dialogActions}>
      <button type="button" className="button secondary" onClick={onClose}>Close</button>
    </div>
  </GrowthDialog>;
}

export interface GrowthErrors {
  opportunities?: boolean;
  campaigns?: boolean;
  social?: boolean;
  review?: boolean;
  pipeline?: boolean;
  feed?: boolean;
}

export interface GrowthOpenState {
  leadId?: string;
  campaignId?: string;
  postId?: string;
  enquiryId?: string;
  panel?: GrowthPanel | null;
}

const leadDialogPanels = new Set<GrowthPanel>(['lead', 'edit-lead', 'lesson', 'lost', 'not-lead']);
const campaignDialogPanels = new Set<GrowthPanel>(['campaign', 'edit-campaign']);

export function GrowthView({
  opportunities, campaigns, socialPosts = [], reviewFocus = null, watch = [],
  feedConfigured = true, notice, today, preview, owner = true, errors = {}, filter = 'all', channel = '', open = {},
  contentVisible = false, resultsVisible = false
}: {
  opportunities: Opportunity[]; campaigns: Campaign[]; socialPosts?: SocialPost[]; owner?: boolean;
  reviewFocus?: GrowthReviewRecord | null; watch?: EnquiryWatch[]; feedConfigured?: boolean;
  notice?: string; today: string; preview?: boolean; errors?: GrowthErrors;
  filter?: GrowthLeadFilter; channel?: GrowthChannel | ''; open?: GrowthOpenState;
  contentVisible?: boolean; resultsVisible?: boolean;
}) {
  const router = useRouter();
  const readOnly = Boolean(preview) || !owner;
  const panel = open.panel ?? null;
  const due = errors.opportunities ? [] : nextOpportunities(opportunities, today).slice(0, 6);
  const hrefFor: DialogHref = (state, anchor) => {
    const href = stateHref(filter, channel, state);
    return anchor ? `${href}#${anchor}` : href;
  };
  const close = () => router.push(stateHref(filter, channel), { scroll: false });
  const closeTo = (anchor?: string) => {
    const href = stateHref(filter, channel);
    router.push(anchor ? `${href}#${anchor}` : href, { scroll: false });
  };

  const lead = open.leadId ? opportunities.find((row) => row.id === open.leadId) : undefined;
  const campaign = open.campaignId ? campaigns.find((row) => row.id === open.campaignId) : undefined;
  const post = open.postId ? socialPosts.find((row) => row.id === open.postId) : undefined;
  const watchRow = open.enquiryId ? watch.find((row) => row.id === open.enquiryId) : undefined;
  const campaignResult = campaign ? campaignResults(opportunities, campaigns).find((row) => row.campaign.id === campaign.id) : undefined;
  const linkedLeads = campaign ? opportunities.filter((row) => row.campaign_id === campaign.id) : [];

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Owner view</p>
        <h1>Growth<span className="period" aria-hidden="true" /></h1>
        <p>Leads, campaigns and what the studio has learned. Add a lead when someone shows interest, then record what happened.</p>
      </div>
      {!readOnly && <div className={styles.pageActions}>
        {contentVisible && <Link className="button secondary" href="/growth?view=content">Marketing content</Link>}
        {resultsVisible && <Link className="button secondary" href="/growth?view=results">Attribution results</Link>}
        <Link className="button secondary" href="/growth/social">Social studio</Link>
        <DialogLink className="button secondary" href={hrefFor({ panel: 'ask' })}>
          <Sparkles size={15} aria-hidden /> Ask Thai Poe
        </DialogLink>
        <DialogLink className="button secondary" href={hrefFor({ panel: 'add-campaign' })}>
          <Megaphone size={15} aria-hidden /> Add campaign
        </DialogLink>
        <span id="add-lead">
          <DialogLink className="button" href={hrefFor({ panel: 'add-lead' })}>
            <Plus size={16} aria-hidden /> Add a lead
          </DialogLink>
        </span>
      </div>}
    </header>
    {!preview && <SectionTabs section="money" active="growth" owner={owner} />}
    {!readOnly && <RefreshWorkspace />}
    <Notice notice={notice} />
    {errors.opportunities && <LoadError what="Growth records" />}
    <Figures opportunities={opportunities} campaigns={campaigns} today={today} filter={filter} channel={channel} errors={errors} />

    {due.length > 0 && <FollowUpNext due={due} today={today} hrefFor={hrefFor} readOnly={readOnly} />}

    <Pipeline opportunities={opportunities} campaigns={campaigns} today={today} preview={preview}
      filter={filter} channel={channel} hrefFor={hrefFor} readOnly={readOnly} errors={errors} />

    <Campaigns campaigns={campaigns} opportunities={opportunities} today={today} filter={filter}
      channel={channel} hrefFor={hrefFor} readOnly={readOnly} errors={errors} />

    {!errors.campaigns && !errors.opportunities && campaigns.length > 0 &&
      <CampaignResults opportunities={opportunities} campaigns={campaigns} today={today} hrefFor={hrefFor} readOnly={readOnly} />}

    <SocialPlan posts={socialPosts} campaigns={campaigns} today={today} hrefFor={hrefFor}
      readOnly={readOnly} errors={errors} />

    <div className={styles.split}>
      <Channels opportunities={opportunities} filter={filter} channel={channel} errors={errors} />
      <KeepInTouch opportunities={opportunities} today={today} hrefFor={hrefFor} readOnly={readOnly} errors={errors} />
    </div>

    <WonRecently opportunities={opportunities} today={today} hrefFor={hrefFor} readOnly={readOnly} errors={errors} />

    <div className={styles.split}>
      <LostReviewPanel opportunities={opportunities} today={today} focus={reviewFocus} preview={preview}
        hrefFor={hrefFor} readOnly={readOnly} errors={errors} />
      <WatchPanel watch={watch} preview={preview} feedConfigured={feedConfigured} errors={errors}
        hrefFor={hrefFor} readOnly={readOnly} />
    </div>

    {panel === 'add-lead' && (readOnly
      ? <MissingDialog title="Add a lead" message="Only the studio owner can add leads." onClose={close} />
      : <AddLeadDialog campaigns={campaigns} filter={filter} onClose={close} />)}

    {panel === 'add-campaign' && (readOnly
      ? <MissingDialog title="Add a campaign" message="Only the studio owner can add campaigns." onClose={close} />
      : <AddCampaignDialog filter={filter} onClose={close} />)}

    {panel === 'add-post' && (readOnly
      ? <MissingDialog title="Add a post" message="Only the studio owner can change the social plan." onClose={close} />
      : <AddPostDialog campaigns={campaigns} today={today} onClose={close} />)}

    {panel === 'ask' && (readOnly
      ? <MissingDialog title="Ask Thai Poe" message="Only the studio owner can ask for a campaign plan." onClose={close} />
      : <AskDialog campaigns={campaigns} campaignId={open.campaignId} onClose={close} />)}

    {panel === 'review' && (readOnly
      ? <MissingDialog title="What we missed" message="Only the studio owner can save the monthly focus." onClose={close} />
      : <ReviewDialog focus={reviewFocus} today={today} onClose={close} />)}

    {panel === 'rescue' && (readOnly
      ? <MissingDialog title="Rescue enquiry" message="Only the studio owner can rescue a watched enquiry." onClose={close} />
      : watchRow
        ? <RescueDialog row={watchRow} onClose={close} />
        : <MissingDialog title="Enquiry not found" message="This enquiry is no longer in the watch list. It may already have been answered, quoted or closed. Close this dialog to see the current list." onClose={close} />)}

    {panel && leadDialogPanels.has(panel) && (lead
      ? <LeadDialog lead={lead} campaigns={campaigns} panel={panel as 'lead' | 'edit-lead' | 'lesson' | 'lost' | 'not-lead'}
        today={today} preview={preview} filter={filter} channel={channel} hrefFor={hrefFor}
        readOnly={readOnly} campaignsUnavailable={Boolean(errors.campaigns)} onClose={() => closeTo(`lead-${lead.id}`)} />
      : <MissingDialog title="Lead not found" message="This lead could not be found. It may have been removed or the list could not be loaded. Close this dialog to see the current records." onClose={close} />)}

    {panel && campaignDialogPanels.has(panel) && (campaign
      ? <CampaignDialog campaign={campaign} result={campaignResult} linkedLeads={linkedLeads}
        panel={panel as 'campaign' | 'edit-campaign'} today={today} filter={filter} channel={channel}
        hrefFor={hrefFor} readOnly={readOnly} onClose={() => closeTo(`campaign-${campaign.id}`)} />
      : <MissingDialog title="Campaign not found" message="This campaign could not be found. Close this dialog to see the current campaigns." onClose={close} />)}

    {panel === 'post' && (post
      ? <PostDialog post={post} campaigns={campaigns} today={today} hrefFor={hrefFor}
        readOnly={readOnly} onClose={() => closeTo(`post-${post.id}`)} />
      : <MissingDialog title="Post not found" message="This social post could not be found. Close this dialog to see the current plan." onClose={close} />)}
  </>;
}
