import Link from 'next/link';
import {
  ArrowRight, CalendarClock, CalendarDays, Check, CircleAlert, Megaphone, Plus, Sparkles,
  Target, TrendingUp, Trophy
} from 'lucide-react';
import {
  campaignStatuses, campaignsEndingSoon, campaignResults, channelSummary, daysSince, formatPounds,
  growthChannels, growthDate, growthFigures, keepInTouch, lostReview, nextOpportunities,
  openOpportunityList, opportunityStages, opportunityTotal, socialPlan, socialPostStatuses,
  type Campaign, type CampaignResult, type GrowthReviewRecord, type Opportunity, type SocialPost
} from '../../lib/growth';
import type { EnquirySummary } from '../../lib/studio';
import { customerHref } from '../../lib/customer';
import {
  createCampaign, createOpportunity, createSocialPost, queueAngela, saveGrowthReview,
  updateCampaign, updateOpportunity, updateSocialPost
} from './actions';
import { skipEnquiryLead } from '../enquiries/actions';

const notices: Record<string, string> = {
  'lead-added': 'Lead added. Set the next step and date so it comes back to you.',
  'lead-updated': 'Lead updated. The channel summary and follow-up list now include the change.',
  'lead-skipped': 'Marked as not a lead. Future syncs will not create a lead for that enquiry.',
  'campaign-added': 'Campaign added. Set it live when the work starts.',
  'campaign-updated': 'Campaign updated.',
  'campaign-failed': 'The lead was saved, but the campaign link could not be saved. Open the lead and try again.',
  angela: 'Thai Poe has the marketing job. Her plan will appear in Today for review.',
  'post-added': 'Post added to the social plan. Mark it posted when it goes out.',
  'post-updated': 'Social post updated.',
  'review-saved': 'The focus for this month is saved.',
  'review-invalid': 'Write one change to try, then save it.',
  'social-invalid': 'Check the post idea, channel and date.',
  invalid: 'Check the fields, dates and amounts.',
  failed: 'The change could not be saved. Refresh and try again.'
};

const valueText = (pence: number | null) => pence === null ? '' : (pence / 100).toFixed(pence % 100 ? 2 : 0);
const monthLabel = (month: string) => new Intl.DateTimeFormat('en-GB', {
  month: 'long', year: 'numeric', timeZone: 'Europe/London'
}).format(new Date(`${month}-01T12:00:00Z`));

function Notice({ notice }: { notice?: string }) {
  if (!notice || !Object.hasOwn(notices, notice)) return null;
  return <p role="status" className="notice">{notices[notice]}</p>;
}

function Figures({ opportunities, campaigns, today }: {
  opportunities: Opportunity[]; campaigns: Campaign[]; today: string;
}) {
  const figures = growthFigures(opportunities, campaigns, today);
  return <dl className="growth-figures">
    <div className="growth-figure">
      <dt>Possible work</dt><dd>{formatPounds(figures.openPence)}</dd>
      <small>{figures.openCount} open {figures.openCount === 1 ? 'lead' : 'leads'}</small>
    </div>
    <div className="growth-figure" data-tone="won">
      <dt>Won this month</dt><dd>{formatPounds(figures.wonMonthPence)}</dd>
      <small>{figures.wonMonthCount} {figures.wonMonthCount === 1 ? 'job' : 'jobs'} recorded</small>
    </div>
    <div className="growth-figure">
      <dt>Live campaigns</dt><dd>{figures.liveCampaigns}</dd>
      <small>{campaignsEndingSoon(campaigns, today).length} ending in the next two weeks</small>
    </div>
    <div className="growth-figure" data-tone="lost">
      <dt>Lost this month</dt><dd>{figures.lostMonthCount}</dd>
      <small>{figures.lostMonthCount ? 'Read the lesson below' : 'Nothing marked lost'}</small>
    </div>
  </dl>;
}

function LeadForm({ preview, campaigns }: { preview?: boolean; campaigns: Campaign[] }) {
  if (preview) return null;
  return <details className="growth-add" id="add-lead">
    <summary><Plus size={16} aria-hidden /> Add a lead</summary>
    <p className="growth-add-note">Add a name when someone shows interest. The channel tells you where the work comes from. A campaign link shows which marketing brought it in.</p>
    <form className="stack" action={createOpportunity}>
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
      <button className="button">Add lead</button>
    </form>
  </details>;
}

function LeadCard({ lead, today, preview, campaigns }: {
  lead: Opportunity; today: string; preview?: boolean; campaigns: Campaign[];
}) {
  const late = lead.next_on ? lead.next_on < today : false;
  const linkedCampaign = campaigns.find((campaign) => campaign.id === lead.campaign_id);
  return <article className="growth-card">
    <div className="growth-card-top">
      <span className="growth-channel">{growthChannels[lead.channel]}</span>
      <span className="growth-value">{formatPounds(lead.value_pence)}</span>
    </div>
    <h4>{lead.name}</h4>
    {lead.contact_name && <p><Link className="customer-link" href={customerHref(lead.contact_name, null, preview)}>{lead.contact_name}</Link></p>}
    {lead.next_step && <p className="growth-next">{lead.next_step}</p>}
    <p>{lead.next_on ? `${late ? 'Overdue' : 'Next'} · ${growthDate(lead.next_on)}` : 'No next date yet'}
      {lead.last_contact_on ? ` · last contact ${growthDate(lead.last_contact_on)}` : ''}</p>
    {lead.source_note && <p>{lead.source_note}</p>}
    {linkedCampaign && <p className="growth-meta"><Megaphone size={12} aria-hidden /> {linkedCampaign.name}</p>}
    {!preview && <details className="growth-edit">
      <summary>Update this lead</summary>
      <form className="stack" action={updateOpportunity}>
        <input type="hidden" name="lead" value={lead.id} />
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
        <button className="button secondary">Save update</button>
      </form>
    </details>}
    {!preview && lead.source_enquiry_id && lead.stage === 'new' && !lead.value_pence && <details className="growth-edit">
      <summary>Not a lead</summary>
      <p className="growth-note">Use this for spam or a supplier. It removes this new lead and stops it coming back.</p>
      <form action={skipEnquiryLead}>
        <input type="hidden" name="enquiry" value={lead.source_enquiry_id} />
        <input type="hidden" name="from" value="growth" />
        <button className="quiet">Mark as not a lead</button>
      </form>
    </details>}
  </article>;
}

function Pipeline({ opportunities, campaigns, today, preview }: {
  opportunities: Opportunity[]; campaigns: Campaign[]; today: string; preview?: boolean;
}) {
  const open = openOpportunityList(opportunities);
  return <section className="panel growth-panel" aria-labelledby="pipeline-title" id="pipeline">
    <div className="panel-heading"><div><p className="eyebrow">Pipeline</p><h2 id="pipeline-title">Leads in play</h2></div>
      <TrendingUp size={19} aria-hidden /></div>
    <div className="growth-board">
      {(['new', 'scoping', 'proposal'] as const).map((stage) => {
        const items = open.filter((lead) => lead.stage === stage);
        return <section className="growth-column" key={stage} aria-label={opportunityStages[stage]}>
          <header><h3>{opportunityStages[stage]}</h3><small>{formatPounds(opportunityTotal(items))}</small></header>
          {items.length ? items.map((lead) => <LeadCard key={lead.id} lead={lead} today={today} preview={preview} campaigns={campaigns} />)
            : <p className="growth-empty">No leads here. Add one above, or move a lead into this stage.</p>}
        </section>;
      })}
    </div>
  </section>;
}

function CampaignCard({ campaign, result, preview }: {
  campaign: Campaign; result?: CampaignResult; preview?: boolean;
}) {
  const dates = [campaign.starts_on ? growthDate(campaign.starts_on) : null,
    campaign.ends_on ? growthDate(campaign.ends_on) : null].filter(Boolean).join(' – ');
  return <article className="growth-campaign">
    <div className="growth-card-top">
      <span className="growth-channel">{growthChannels[campaign.channel]}</span>
      <span className="status" data-status={campaign.status === 'live' ? 'done' : campaign.status === 'paused' ? 'failed' : undefined}>
        {campaignStatuses[campaign.status]}
      </span>
    </div>
    <h3>{campaign.name}</h3>
    <p>{campaign.goal}</p>
    <p className="growth-meta">
      {dates && <span><CalendarClock size={12} aria-hidden /> {dates}</span>}
      {campaign.budget_pence !== null && <span><Target size={12} aria-hidden /> {formatPounds(campaign.budget_pence)} budget</span>}
    </p>
    {result && <p className="growth-result-line">
      {result.leads
        ? `${result.leads} linked ${result.leads === 1 ? 'lead' : 'leads'} · ${formatPounds(result.wonPence)} won`
        : 'No leads linked yet'}
    </p>}
    {campaign.notes && <p className="growth-meta">{campaign.notes}</p>}
    {!preview && <details className="growth-edit">
      <summary>Update campaign</summary>
      <form className="stack" action={updateCampaign}>
        <input type="hidden" name="campaign" value={campaign.id} />
        <label>Status<select name="status" defaultValue={campaign.status}>
          {Object.entries(campaignStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>What happened<textarea name="notes" rows={3} maxLength={800} defaultValue={campaign.notes ?? ''}
          placeholder="Two enquiries so far. The Friday post worked best." /></label>
        <button className="button secondary">Save campaign</button>
      </form>
    </details>}
  </article>;
}

function Campaigns({ campaigns, opportunities, preview }: {
  campaigns: Campaign[]; opportunities: Opportunity[]; preview?: boolean;
}) {
  const results = campaignResults(opportunities, campaigns);
  const byCampaign = new Map(results.map((result) => [result.campaign.id, result]));
  return <section className="panel growth-panel" aria-labelledby="campaigns-title" id="campaigns">
    <div className="panel-heading"><div><p className="eyebrow">Marketing</p><h2 id="campaigns-title">Campaigns</h2></div>
      <Megaphone size={19} aria-hidden /></div>
    <div className="growth-panel-body">
      {preview ? null : <details className="growth-add">
        <summary><Plus size={16} aria-hidden /> Add a campaign</summary>
        <form className="stack" action={createCampaign}>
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
          <button className="button">Add campaign</button>
        </form>
      </details>}
      {campaigns.length ? <div className="growth-campaigns">{campaigns.map((campaign) =>
        <CampaignCard key={campaign.id} campaign={campaign} result={byCampaign.get(campaign.id)} preview={preview} />)}</div>
        : <p className="growth-empty-state">No campaigns yet. Add one to plan the audience, channel and budget in one place.</p>}
      {!preview && <details className="growth-add">
        <summary><Sparkles size={16} aria-hidden /> Ask Thai Poe for a campaign plan</summary>
        <p className="growth-add-note">Thai Poe is the marketing agent. She writes a short plan for your review. She does not post or spend.</p>
        <form className="stack" action={queueAngela}>
          <label>Campaign<select name="campaign" defaultValue="">
            <option value="">A new campaign</option>
            {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
          </select></label>
          <label>What should she focus on?<textarea name="focus" rows={3} maxLength={500}
            placeholder="Three Instagram ideas for the finished garden room. Keep the budget under £300." /></label>
          <button className="button secondary">Send to Thai Poe</button>
        </form>
      </details>}
    </div>
  </section>;
}

function CampaignResults({ opportunities, campaigns }: {
  opportunities: Opportunity[]; campaigns: Campaign[];
}) {
  if (!campaigns.length) return null;
  const results = campaignResults(opportunities, campaigns);
  return <section className="panel" aria-labelledby="campaign-results-title" id="campaign-results">
    <div className="panel-heading"><div><p className="eyebrow">Marketing results</p><h2 id="campaign-results-title">What each campaign brought in</h2></div>
      <Target size={19} aria-hidden /></div>
    <div className="project-card-body">
      <table className="growth-table campaign-result">
        <thead><tr><th>Campaign</th><th>Leads</th><th>Possible</th><th>Won</th><th>Cost for each lead</th><th>Win rate</th></tr></thead>
        <tbody>{results.map((result) => {
          const closed = result.won + result.lost;
          const winRate = closed ? Math.round((result.won / closed) * 100) : null;
          return <tr key={result.campaign.id}>
            <td>{result.campaign.name}</td>
            <td>{result.leads}</td>
            <td>{formatPounds(result.openPence)}</td>
            <td>{formatPounds(result.wonPence)}</td>
            <td>{result.costPerLeadPence === null ? '—' : formatPounds(result.costPerLeadPence)}</td>
            <td>{winRate === null ? '—' : `${winRate}%`}</td>
          </tr>;
        })}</tbody>
      </table>
      <p className="growth-note">Link a lead to a campaign when you add or update it. The table uses recorded leads and won work only. It does not count reach or impressions.</p>
    </div>
  </section>;
}

function SocialPostCard({ post, campaigns, today, preview }: {
  post: SocialPost; campaigns: Campaign[]; today: string; preview?: boolean;
}) {
  const campaign = campaigns.find((item) => item.id === post.campaign_id);
  const late = post.planned_on < today;
  return <article className="growth-card social-post">
    <div className="growth-card-top">
      <span className="growth-channel">{growthChannels[post.channel]}</span>
      <span className="status" data-status={post.status === 'posted' ? 'done' : post.status === 'skipped' ? 'failed' : undefined}>
        {socialPostStatuses[post.status]}
      </span>
    </div>
    <h4>{post.idea}</h4>
    <p className="growth-meta">
      <span><CalendarDays size={12} aria-hidden /> {late && (post.status === 'idea' || post.status === 'planned') ? 'Was due' : 'Planned'} {growthDate(post.planned_on)}</span>
      {campaign && <span><Megaphone size={12} aria-hidden /> {campaign.name}</span>}
    </p>
    {post.result_note && <p className="growth-lesson">{post.result_note}</p>}
    {!preview && <details className="growth-edit">
      <summary>Update this post</summary>
      <form className="stack" action={updateSocialPost}>
        <input type="hidden" name="post" value={post.id} />
        <label>Status<select name="status" defaultValue={post.status}>
          {Object.entries(socialPostStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>What happened<textarea name="result" rows={2} maxLength={500} defaultValue={post.result_note ?? ''}
          placeholder="Three enquiries came from the Friday post." /></label>
        <button className="button secondary">Save post</button>
      </form>
    </details>}
  </article>;
}

function SocialPlan({ posts, campaigns, today, preview }: {
  posts: SocialPost[]; campaigns: Campaign[]; today: string; preview?: boolean;
}) {
  const plan = socialPlan(posts, today);
  const skipped = posts.filter((post) => post.status === 'skipped')
    .sort((a, b) => b.planned_on.localeCompare(a.planned_on));
  return <section className="panel growth-panel social-plan" id="social-plan" aria-labelledby="social-plan-title">
    <div className="panel-heading"><div><p className="eyebrow">Social</p><h2 id="social-plan-title">Social plan</h2></div>
      <CalendarDays size={19} aria-hidden /></div>
    <div className="growth-panel-body">
      <p className="growth-note">Plan the next post and record what happened. The Desk never posts for you and never invents reach.</p>
      {!preview && <details className="growth-add">
        <summary><Plus size={16} aria-hidden /> Add a post</summary>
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
          <button className="button">Add to the plan</button>
        </form>
      </details>}
      {plan.due.length
        ? <div className="growth-campaigns social-week">{plan.due.map((post) =>
          <SocialPostCard key={post.id} post={post} campaigns={campaigns} today={today} preview={preview} />)}</div>
        : <p className="growth-empty-state">Nothing is planned for the next seven days. Add one small post.</p>}
      {plan.later.length > 0 && <details className="social-later">
        <summary>Later · {plan.later.length}</summary>
        <div className="growth-campaigns">{plan.later.map((post) =>
          <SocialPostCard key={post.id} post={post} campaigns={campaigns} today={today} preview={preview} />)}</div>
      </details>}
      {plan.posted.length > 0 && <details className="social-later">
        <summary>Posted · {plan.posted.length}</summary>
        <div className="growth-campaigns">{plan.posted.map((post) =>
          <SocialPostCard key={post.id} post={post} campaigns={campaigns} today={today} preview={preview} />)}</div>
      </details>}
      {skipped.length > 0 && <details className="social-later">
        <summary>Skipped · {skipped.length}</summary>
        <div className="growth-campaigns">{skipped.map((post) =>
          <SocialPostCard key={post.id} post={post} campaigns={campaigns} today={today} preview={preview} />)}</div>
      </details>}
    </div>
  </section>;
}

function Channels({ opportunities }: { opportunities: Opportunity[] }) {
  const rows = channelSummary(opportunities);
  const best = rows.find((row) => row.wonPence > 0);
  return <section className="panel" aria-labelledby="channels-title">
    <div className="panel-heading"><div><p className="eyebrow">Where work comes from</p><h2 id="channels-title">Channels</h2></div>
      <Trophy size={19} aria-hidden /></div>
    <div className="project-card-body">
      {rows.length ? <>
        <table className="growth-table">
          <thead><tr><th>Channel</th><th>Leads</th><th>Possible</th><th>Won</th><th>Win rate</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.channel}>
            <td>{row.label}</td>
            <td>{row.leads}</td>
            <td>{formatPounds(row.openPence)}</td>
            <td>{formatPounds(row.wonPence)}</td>
            <td><span className="win-rate" title={row.winRate === null ? 'No won or lost work yet' : undefined}>
              <progress max={100} value={row.winRate ?? 0} aria-label={`${row.label} win rate`} />
              {row.winRate === null ? '—' : `${row.winRate}%`}</span></td>
          </tr>)}</tbody>
        </table>
        <p className="growth-note">{best
          ? `Most won work came from ${best.label.toLowerCase()}. Keep using it, and watch the channels with leads but no wins.`
          : 'Keep recording the channel. When work is won or lost, this table shows which channels pay.'}</p>
      </> : <p className="growth-empty-state">Add a lead with its channel. This table then shows where the work comes from.</p>}
    </div>
  </section>;
}

function KeepInTouch({ opportunities, today }: { opportunities: Opportunity[]; today: string }) {
  const rows = keepInTouch(opportunities, today);
  return <section className="panel" aria-labelledby="contact-title">
    <div className="panel-heading"><div><p className="eyebrow">Retention</p><h2 id="contact-title">Keep in touch</h2></div>
      <CalendarClock size={19} aria-hidden /></div>
    <div className="project-card-body">
      {rows.length ? <>
        <ul className="growth-list">{rows.slice(0, 6).map((lead) => <li key={lead.id}>
          <strong>{lead.name}</strong>
          <span>{lead.next_step || 'Choose the next step.'}</span>
          <small>{lead.last_contact_on ? `Last contact ${daysSince(lead.last_contact_on, today)} days ago` : 'No contact date recorded'}</small>
        </li>)}</ul>
        <p className="growth-note">Open leads with no contact for 14 days appear here. A short note keeps the studio in mind. <Link className="text-link" href="/templates">Use a template</Link></p>
      </> : <p className="growth-empty-state">Every open lead has had contact in the last 14 days. Good work.</p>}
    </div>
  </section>;
}

function WonRecently({ opportunities }: { opportunities: Opportunity[] }) {
  const won = opportunities.filter((lead) => lead.stage === 'won')
    .sort((a, b) => (b.outcome_on ?? '').localeCompare(a.outcome_on ?? '')).slice(0, 5);
  return <section className="panel" aria-labelledby="won-title">
    <div className="panel-heading"><div><p className="eyebrow">Results</p><h2 id="won-title">Won recently</h2></div>
      <Check size={19} aria-hidden /></div>
    <div className="project-card-body">
      {won.length ? <ul className="growth-list">{won.map((lead) => <li key={lead.id}>
        <strong>{lead.name}</strong>
        <span>{formatPounds(lead.value_pence)} · {growthChannels[lead.channel]}</span>
        <small>{lead.outcome_on ? `Won ${growthDate(lead.outcome_on)}` : 'Won'}{lead.lesson ? ` · ${lead.lesson}` : ''}</small>
      </li>)}</ul> : <p className="growth-empty-state">No wins recorded yet. Move a lead to Won when the work is agreed.</p>}
    </div>
  </section>;
}

function LostReviewPanel({ opportunities, today, focus, preview }: {
  opportunities: Opportunity[]; today: string; focus?: GrowthReviewRecord | null; preview?: boolean;
}) {
  const month = today.slice(0, 7);
  const review = lostReview(opportunities, month);
  return <section className="panel lost-review" id="missed" aria-labelledby="missed-title">
    <div className="panel-heading"><div><p className="eyebrow">Learning · {monthLabel(month)}</p><h2 id="missed-title">What we missed</h2></div>
      <CircleAlert size={19} aria-hidden /></div>
    <div className="project-card-body">
      {focus && <p className="growth-lesson"><strong>This month’s focus:</strong> {focus.focus}</p>}
      <p className="muted">{review.count
        ? `${review.count} lost ${review.count === 1 ? 'lead' : 'leads'} · ${formatPounds(review.pence)} of possible work.`
        : 'No lost work is recorded this month. When a lead says no, record the reason so the studio can learn.'}</p>
      {review.themes.length > 0 && <ul className="growth-list lost-review-list">{review.themes.map((theme) => <li key={theme.theme}>
        <strong>{theme.label}</strong>
        <span>{theme.count} {theme.count === 1 ? 'lead' : 'leads'} · {formatPounds(theme.pence)}</span>
        {theme.lessons.map((lesson, index) => <small key={index}>“{lesson}”</small>)}
      </li>)}</ul>}
      {!preview && <form className="stack lost-review-form" action={saveGrowthReview}>
        <input type="hidden" name="month" value={`${month}-01`} />
        <label>One change to try this month<textarea name="focus" required maxLength={500} rows={3}
          defaultValue={focus?.focus ?? ''}
          placeholder="Reply to every new enquiry within one working day." /></label>
        <button className="button secondary">{focus ? 'Update the focus' : 'Save the focus'}</button>
      </form>}
      <p className="growth-note">The themes come from the lesson on each lost lead. Keep the lesson short and honest.</p>
    </div>
  </section>;
}

function WatchPanel({ watch, preview, feedAvailable = true }: { watch: EnquiryWatch[]; preview?: boolean; feedAvailable?: boolean }) {
  return <section className="panel" id="watch" aria-labelledby="watch-title">
    <div className="panel-heading"><div><p className="eyebrow">Slipping through</p><h2 id="watch-title">Enquiries to rescue</h2></div>
      <CircleAlert size={19} aria-hidden /></div>
    <div className="project-card-body">
      {!feedAvailable ? <p className="growth-empty-state">The enquiry feed is not connected. Connect it in Integrations to see new enquiries here.</p>
        : watch.length ? <ul className="growth-list">{watch.map((row) => <li key={row.id}>
        <strong>{row.name}</strong>
        <span>{row.reason === 'quote'
          ? `Quote sent ${row.days} days ago`
          : `No reply after ${row.days} days`}</span>
        <small>{row.reference}{row.quotePence != null ? ` · ${formatPounds(row.quotePence)}` : ''}</small>
        {!preview && <Link className="text-link" href={`/enquiries?enquiry=${row.id}#enquiry-detail`}>
          Open the enquiry <ArrowRight size={13} aria-hidden />
        </Link>}
      </li>)}</ul> : <p className="growth-empty-state">No enquiry has slipped this week.</p>}
      <p className="growth-note">A new enquiry should get a reply within two days. A quote needs a nudge after seven days.</p>
    </div>
  </section>;
}

export interface EnquiryWatch {
  id: string;
  name: string;
  reference: string;
  reason: 'reply' | 'quote';
  days: number;
  quotePence: number | null;
}

export interface PipelineWatchRow {
  enquiry_id: string;
  status: string;
  status_changed_at: string;
  quote_pence: number | null;
  quote_sent_on: string | null;
}

const londonDate = (value: string) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
};

/** New enquiries with no reply, and quotes with no answer, in plain days. */
export function enquiryWatch(enquiries: EnquirySummary[], pipeline: PipelineWatchRow[], today: string): EnquiryWatch[] {
  const byId = new Map(pipeline.map((row) => [row.enquiry_id, row]));
  const rows: EnquiryWatch[] = [];
  for (const enquiry of enquiries) {
    const status = byId.get(enquiry.id);
    if (status && (status.status === 'won' || status.status === 'lost')) continue;
    const name = enquiry.contact_name?.trim() || 'Website enquiry';
    const reference = enquiry.reference?.trim() || 'Website enquiry';
    if (status?.status === 'quoted') {
      const quotedOn = status.quote_sent_on ?? londonDate(status.status_changed_at);
      if (!quotedOn) continue;
      const days = daysSince(quotedOn, today);
      if (days >= 7) rows.push({ id: enquiry.id, name, reference, reason: 'quote', days, quotePence: status.quote_pence });
      continue;
    }
    if (!status || status.status === 'new') {
      const receivedOn = enquiry.received_at?.slice(0, 10);
      if (!receivedOn) continue;
      const days = daysSince(receivedOn, today);
      if (days >= 2) rows.push({ id: enquiry.id, name, reference, reason: 'reply', days, quotePence: null });
    }
  }
  return rows.sort((a, b) => b.days - a.days);
}

export function GrowthView({ opportunities, campaigns, socialPosts = [], reviewFocus = null, watch = [], feedAvailable = true, notice, today, preview, unavailable }: {
  opportunities: Opportunity[]; campaigns: Campaign[]; socialPosts?: SocialPost[];
  reviewFocus?: GrowthReviewRecord | null; watch?: EnquiryWatch[]; feedAvailable?: boolean;
  notice?: string; today: string; preview?: boolean; unavailable?: boolean;
}) {
  const due = nextOpportunities(opportunities, today);
  return <>
    <header className="page-heading">
      <div><p className="eyebrow">Owner view</p><h1>Growth<span className="period">.</span></h1>
        <p>Leads, campaigns and what the studio has learned. Add a lead when someone shows interest, then record what happened.</p></div>
      {!preview && <div className="project-buttons">
        <Link className="button secondary" href="/growth?view=content">Marketing content (F27)</Link>
        <Link className="button secondary" href="/growth?view=results">Attribution results (F28)</Link>
        <Link className="button secondary" href="/growth/social">Social studio</Link>
        <a className="button secondary" href="#social-plan">Social plan</a>
        <a className="button" href="#add-lead"><Plus size={16} aria-hidden /> Add a lead</a>
      </div>}
    </header>
    <Notice notice={notice} />
    {unavailable && <p role="alert" className="notice">Growth records could not be loaded. Refresh to try again.</p>}
    {!unavailable && <>
    <Figures opportunities={opportunities} campaigns={campaigns} today={today} />
    {due.length > 0 && <section className="panel growth-panel" aria-labelledby="due-title">
      <div className="panel-heading"><div><p className="eyebrow">This week</p><h2 id="due-title">Follow up next</h2></div>
        <ArrowRight size={19} aria-hidden /></div>
      <div className="project-card-body"><ul className="growth-list">{due.map((lead) => <li key={lead.id}>
        <strong>{lead.name}</strong><span>{lead.next_step || 'Decide the next step.'}</span>
        <small>{lead.next_on && lead.next_on < today ? 'Overdue · ' : ''}{growthDate(lead.next_on)} · {formatPounds(lead.value_pence)}</small>
      </li>)}</ul></div>
    </section>}
    <LeadForm preview={preview} campaigns={campaigns} />
    <Pipeline opportunities={opportunities} campaigns={campaigns} today={today} preview={preview} />
    <Campaigns campaigns={campaigns} opportunities={opportunities} preview={preview} />
    <CampaignResults opportunities={opportunities} campaigns={campaigns} />
    <SocialPlan posts={socialPosts} campaigns={campaigns} today={today} preview={preview} />
    <div className="growth-split">
      <Channels opportunities={opportunities} />
      <KeepInTouch opportunities={opportunities} today={today} />
    </div>
    <WonRecently opportunities={opportunities} />
    <div className="growth-split">
      <LostReviewPanel opportunities={opportunities} today={today} focus={reviewFocus} preview={preview} />
      <WatchPanel watch={watch} preview={preview} feedAvailable={feedAvailable} />
    </div>
    </>}
  </>;
}
