import Link from 'next/link';
import { SectionTabs } from '../daybook/SectionTabs';
import {
  ArrowRight, ArrowUpRight, CalendarDays, Check, CircleAlert, Globe2, Inbox,
  Mail, MessageCircleQuestion, Send, Sparkles, Target, TrendingUp, Trophy
} from 'lucide-react';
import { formatPounds, growthChannels, growthDate } from '../../lib/growth';
import type { WeeklyBrief } from '../../lib/brief';
import { emailBrief } from './actions';

const notices: Record<string, { text: string; alert?: boolean }> = {
  'email-queued': {
    text: 'The brief is queued. It will go with the next owner email from the scheduled worker.'
  },
  'email-off': {
    text: 'Owner email is not connected. Add the owner address and a verified sender in Integrations, then try again.',
    alert: true
  },
  'email-failed': {
    text: 'The brief could not be queued. Refresh the page and try again.',
    alert: true
  }
};

function Notice({ notice }: { notice?: string }) {
  if (!notice || !Object.hasOwn(notices, notice)) return null;
  const item = notices[notice];
  return <p className="notice brief-notice" role={item.alert ? 'alert' : 'status'}>{item.text}</p>;
}

function Figure({ label, value, detail, tone, icon }: {
  label: string; value: string; detail: string; tone?: 'won' | 'lost'; icon: React.ReactNode;
}) {
  return <div className="growth-figure brief-figure" data-tone={tone}>
    <dt>{icon}{label}</dt>
    <dd>{value}</dd>
    <small>{detail}</small>
  </div>;
}

function WatchItem({ children, href, action }: {
  children: React.ReactNode; href: string; action: string;
}) {
  return <li className="brief-watch-item">
    <span className="brief-watch-mark" aria-hidden><CircleAlert size={16} /></span>
    <div className="brief-watch-copy">{children}</div>
    <Link className="text-link brief-watch-link" href={href}>{action} <ArrowRight size={13} aria-hidden /></Link>
  </li>;
}

export function BriefView({ brief, notice, emailReady }: {
  brief: WeeklyBrief; notice?: string; emailReady: boolean;
}) {
  const customersWaiting = brief.questionsWaiting + brief.followupsDue;
  const hasWatchItems = brief.questionsWaiting > 0 || brief.followupsDue > 0
    || brief.waitingEnquiries.length > 0 || brief.lost.length > 0 || brief.siteIdeas > 0;

  return <>
    <header className="page-heading brief-heading">
      <div>
        <p className="eyebrow">Owner brief · {brief.window.label}</p>
        <h1>Your studio,<br />this week<span className="period" aria-hidden="true" /></h1>
        <p>The last seven days, the week ahead, and the one thing to do next.</p>
      </div>
      <div className="brief-actions">
        {emailReady
          ? <form action={emailBrief}>
            <button className="button"><Mail size={16} aria-hidden /> Email me this brief</button>
          </form>
          : <p className="brief-email-note">
            <Mail size={15} aria-hidden />
            <span>To get this brief by email, <Link className="text-link" href="/integrations">connect owner email</Link>.</span>
          </p>}
      </div>
    </header>
    <SectionTabs section="today" active="brief" owner />

    <Notice notice={notice} />
    {brief.unavailable && <p className="notice" role="alert">
      Some records could not be loaded. The numbers below may be incomplete. Refresh to try again.
    </p>}

    <section className="panel brief-hero" aria-labelledby="brief-focus-title">
      <div className="brief-hero-copy">
        <p className="eyebrow"><Sparkles size={13} aria-hidden /> This week’s focus</p>
        <h2 id="brief-focus-title">{brief.focus}</h2>
        <p>
          {customersWaiting > 0
            ? `${brief.questionsWaiting} customer ${brief.questionsWaiting === 1 ? 'question' : 'questions'} and ${brief.followupsDue} ${brief.followupsDue === 1 ? 'follow-up' : 'follow-ups'} are waiting today.`
            : 'Nobody is waiting on a reply today. Use the calm to move the studio forward.'}
        </p>
        <div className="brief-hero-actions">
          <Link className="button secondary" href="/?filter=review#work-queue">Open today’s work</Link>
          <Link className="text-link" href="/follow-ups">See follow-ups <ArrowRight size={14} aria-hidden /></Link>
        </div>
      </div>
      <div className="brief-range" aria-label="Brief dates">
        <CalendarDays size={22} aria-hidden />
        <strong>{brief.window.label}</strong>
        <span>Last seven days</span>
        <small>Week ahead to {growthDate(brief.window.aheadTo)}</small>
      </div>
    </section>

    <dl className="growth-figures brief-figures">
      <Figure label="New enquiries" value={String(brief.enquiries)}
        detail={brief.enquiriesWaiting > 0
          ? `${brief.enquiriesWaiting} ${brief.enquiriesWaiting === 1 ? 'is' : 'are'} still waiting for a first reply`
          : 'Every new enquiry has a first reply'}
        icon={<Inbox size={13} aria-hidden />} />
      <Figure label="Customers waiting" value={String(customersWaiting)}
        detail={`${brief.questionsWaiting} ${brief.questionsWaiting === 1 ? 'question' : 'questions'} · ${brief.followupsDue} ${brief.followupsDue === 1 ? 'follow-up' : 'follow-ups'}`}
        tone={customersWaiting > 0 ? 'lost' : undefined}
        icon={<MessageCircleQuestion size={13} aria-hidden />} />
      <Figure label="Work won" value={formatPounds(brief.wonPence)}
        detail={brief.won.length > 0
          ? `${brief.won.length} ${brief.won.length === 1 ? 'job' : 'jobs'} recorded in the last seven days`
          : 'No work marked won this week'}
        tone={brief.won.length > 0 ? 'won' : undefined}
        icon={<Trophy size={13} aria-hidden />} />
      <Figure label="Possible work" value={formatPounds(brief.openPence)}
        detail={`${brief.openLeads} open ${brief.openLeads === 1 ? 'lead' : 'leads'} in the studio`}
        icon={<TrendingUp size={13} aria-hidden />} />
    </dl>

    <div className="brief-split">
      <section className="panel brief-panel" aria-labelledby="brief-wins-title">
        <div className="panel-heading">
          <div><p className="eyebrow">What went well</p><h2 id="brief-wins-title">Wins and finished work</h2></div>
          <Trophy size={19} aria-hidden />
        </div>
        <div className="brief-panel-body">
          {brief.won.length > 0
            ? <ul className="brief-list">{brief.won.map((win) => <li className="brief-list-item" key={win.id}>
              <div className="brief-list-main"><strong>{win.name}</strong>
                <small>{growthChannels[win.channel]}{win.lesson ? ` · ${win.lesson}` : ''}</small></div>
              <span className="brief-value">{formatPounds(win.valuePence)}</span>
            </li>)}</ul>
            : <p className="brief-quiet">No work was marked won in the last seven days. The pipeline still has {brief.openLeads} open {brief.openLeads === 1 ? 'lead' : 'leads'}.</p>}
          <div className="brief-mini-row">
            <span className="brief-mini"><Check size={14} aria-hidden /><strong>{brief.completed}</strong> pieces of work finished</span>
            <span className="brief-mini"><Send size={14} aria-hidden /><strong>{brief.emailsSent}</strong> emails sent</span>
            <span className="brief-mini"><MessageCircleQuestion size={14} aria-hidden /><strong>{brief.questionsAnswered}</strong> questions answered{brief.questionsEmailed > 0 ? ` · ${brief.questionsEmailed} emailed` : ''}</span>
          </div>
        </div>
      </section>

      <section className="panel brief-panel" aria-labelledby="brief-watch-title">
        <div className="panel-heading">
          <div><p className="eyebrow">What to watch</p><h2 id="brief-watch-title">Where to step in</h2></div>
          <CircleAlert size={19} aria-hidden />
        </div>
        <div className="brief-panel-body">
          {hasWatchItems ? <ul className="brief-watch-list">
            {brief.questionsWaiting > 0 && <WatchItem href="/questions" action="Open Questions">
              <strong>{brief.questionsWaiting} customer {brief.questionsWaiting === 1 ? 'question is' : 'questions are'} waiting.</strong>
              <span>A suggested reply is ready. Check it, then send and publish.</span>
            </WatchItem>}
            {brief.followupsDue > 0 && <WatchItem href="/follow-ups" action="Open Follow-ups">
              <strong>{brief.followupsDue} {brief.followupsDue === 1 ? 'customer needs' : 'customers need'} a word today.</strong>
              <span>Write the message in the Desk and keep the thread warm.</span>
            </WatchItem>}
            {brief.waitingEnquiries.map((enquiry) => <WatchItem key={enquiry.id}
              href={`/enquiries?enquiry=${encodeURIComponent(enquiry.id)}#enquiry-detail`} action="Open enquiry">
              <strong>{enquiry.name} has no reply yet.</strong>
              <span>New {enquiry.reference ? `${enquiry.reference} · ` : ''}{enquiry.received_at ? growthDate(enquiry.received_at.slice(0, 10)) : 'this week'}. A fast reply wins work.</span>
            </WatchItem>)}
            {brief.lost.map((lead) => <WatchItem key={lead.id} href="/growth#missed-title" action="Read the lesson">
              <strong>{lead.name} was lost.</strong>
              <span>{lead.lesson || 'No reason recorded. Add one so the studio can learn.'}</span>
            </WatchItem>)}
            {brief.siteIdeas > 0 && <WatchItem href="/own.site" action="Open own.site">
              <strong>{brief.siteIdeas} website {brief.siteIdeas === 1 ? 'idea is' : 'ideas are'} waiting.</strong>
              <span>Each one says what to change and why.</span>
            </WatchItem>}
          </ul> : <div className="brief-clear">
            <span className="brief-clear-mark"><Check size={18} aria-hidden /></span>
            <div><strong>Nothing is slipping.</strong><p>No customer is waiting and no lost work needs a lesson. Keep the week calm.</p></div>
          </div>}
        </div>
      </section>
    </div>

    <section className="panel brief-week" aria-labelledby="brief-week-title">
      <div className="panel-heading">
        <div><p className="eyebrow">The week ahead</p><h2 id="brief-week-title">Keep these moving</h2></div>
        <CalendarDays size={19} aria-hidden />
      </div>
      <div className="brief-panel-body">
        <div className="brief-week-grid">
          <div className="brief-week-card">
            <span className="brief-week-icon"><Send size={16} aria-hidden /></span>
            <strong>{brief.followupsAhead}</strong>
            <span>follow-ups due in the next seven days</span>
          </div>
          <div className="brief-week-card">
            <span className="brief-week-icon"><Target size={16} aria-hidden /></span>
            <strong>{brief.leadsAhead.length}</strong>
            <span>leads with a next step</span>
          </div>
          <div className="brief-week-card">
            <span className="brief-week-icon"><Globe2 size={16} aria-hidden /></span>
            <strong>{brief.liveCampaigns}</strong>
            <span>live {brief.liveCampaigns === 1 ? 'campaign' : 'campaigns'}</span>
          </div>
        </div>
        {brief.leadsAhead.length > 0
          ? <ul className="brief-lead-list">{brief.leadsAhead.map((lead) => <li key={lead.id}>
            <div><strong>{lead.name}</strong><small>{lead.next_step || 'Choose the next step.'}</small></div>
            <div className="brief-lead-date"><span>{growthDate(lead.next_on)}</span>
              <small>{formatPounds(lead.value_pence)}</small></div>
            <Link className="text-link" href="/growth#pipeline" aria-label={`Open ${lead.name} in Growth`}>
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          </li>)}</ul>
          : <p className="brief-quiet">No lead has a next date in the week ahead. Open Growth to set one.</p>}
      </div>
    </section>

    <p className="brief-footnote">
      {brief.feedConfigured
        ? brief.feedAvailable
          ? 'The brief reads Studio Desk records and the website enquiry feed. It does not invent results.'
          : 'The website enquiry feed is unavailable. The other numbers still stand.'
        : <>The brief reads Studio Desk records. <Link className="text-link" href="/integrations">Connect the enquiry feed</Link> to include website enquiries.</>}
    </p>
  </>;
}
