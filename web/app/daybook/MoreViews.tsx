'use client';

import { useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Check } from 'lucide-react';
import {
  DAYBOOK_FINANCE, DAYBOOK_NEEDS, DAYBOOK_STUDIO, DAYBOOK_STUDIO_TABS, DAYBOOK_WEEK,
  type Resolution, type StudioRow
} from './data';
import { normalizeRoute, type DaybookRoute } from './routes';
import { PageHead, SectionTabs } from './ui';

function moneyTone(status: string) {
  if (status === 'Paid' || status === 'Delivered') return 'done';
  if (status === 'Sent' || status === 'Ordered' || status === 'Scheduled') return 'progress';
  return 'quiet';
}

function StudioStatus({ row }: { row: StudioRow }) {
  if (!row.status) return null;
  const tone = row.tone === 'done' ? 'done' : row.tone === 'attention' ? 'attention' : row.tone === 'active' ? 'progress' : 'quiet';
  return <span className="db-pill" data-tone={tone}>{row.status}</span>;
}

export function MoneyView({ tab, onTab, onNavigate }: {
  tab: string;
  onTab: (tab: string) => void;
  onNavigate: (patch: Partial<DaybookRoute>) => void;
}) {
  const [delivered, setDelivered] = useState<Record<string, boolean>>({});

  return <div className="db-money">
    <PageHead eyebrow="Studio money" title="Money" lede="What is coming in, going out and moving forward." />
    <SectionTabs view="money" active={tab} onChange={onTab} />

    {tab === 'finance' && <>
      <dl className="db-stat-strip">
        {DAYBOOK_FINANCE.stats.map((stat) => <div key={stat.label}>
          <dt>{stat.label}</dt>
          <dd>{stat.value}</dd>
          <small>{stat.note}</small>
        </div>)}
      </dl>
      <div className="db-money-grid">
        <section aria-labelledby="money-in-title">
          <div className="db-section-head">
            <h2 id="money-in-title">Money in<span className="db-period" aria-hidden="true" /></h2>
            <span className="db-section-aside">Invoices</span>
          </div>
          <ul className="db-money-list">
            {DAYBOOK_FINANCE.moneyIn.map((row) => <li key={row.title}>
              <span className="db-money-main">
                <strong>{row.title}</strong>
                <small>{row.who} · {row.due}</small>
              </span>
              <span className="db-money-amount">{row.amount}</span>
              <span className="db-pill" data-tone={moneyTone(row.status)}>{row.status}</span>
            </li>)}
          </ul>
        </section>
        <section aria-labelledby="money-out-title">
          <div className="db-section-head">
            <h2 id="money-out-title">Money out<span className="db-period" aria-hidden="true" /></h2>
            <span className="db-section-aside">Bills and orders</span>
          </div>
          <ul className="db-money-list">
            {DAYBOOK_FINANCE.moneyOut.map((row) => <li key={row.title}>
              <span className="db-money-main">
                <strong>{row.title}</strong>
                <small>{row.who} · {row.due}</small>
              </span>
              <span className="db-money-amount">{row.amount}</span>
              <span className="db-pill" data-tone={moneyTone(row.status)}>{row.status}</span>
            </li>)}
          </ul>
        </section>
      </div>
      <p className="db-list-foot">The weekly money review will be ready on Friday morning. <button type="button" className="db-link" onClick={() => onNavigate({ view: 'brief', tab: '', item: null })}>Open the weekly brief <ArrowRight size={14} aria-hidden="true" /></button></p>
    </>}

    {tab === 'procurement' && <section className="db-list-section" aria-labelledby="procurement-title">
      <div className="db-section-head">
        <h2 id="procurement-title">Procurement<span className="db-period" aria-hidden="true" /></h2>
        <span className="db-section-aside">Orders and quotes</span>
      </div>
      <p className="db-section-lede">Everything ordered for a project, with the next delivery date in view.</p>
      <ul className="db-order-list">
        {DAYBOOK_FINANCE.procurement.map((order) => {
          const isDelivered = Boolean(delivered[order.id]);
          const status = isDelivered ? 'Delivered' : order.status;
          const canMark = order.status === 'Ordered' || isDelivered;
          return <li key={order.id} className="db-order-row" data-done={isDelivered || undefined}>
            <span className="db-order-main">
              <span className="db-need-kind">{order.project}</span>
              <strong>{order.title}</strong>
              <small>{order.supplier} · {isDelivered ? 'Received' : order.due}</small>
            </span>
            <span className="db-money-amount">{order.amount}</span>
            <span className="db-pill" data-tone={isDelivered ? 'done' : order.status === 'Ordered' ? 'progress' : 'quiet'}>{status}</span>
            {canMark
              ? <button
                type="button"
                className={isDelivered ? 'db-link' : 'db-btn db-btn--ghost'}
                onClick={() => setDelivered((current) => ({ ...current, [order.id]: !current[order.id] }))}
              >{isDelivered ? 'Undo' : 'Mark delivered'}</button>
              : <span className="db-order-none">{status === 'Quote' ? 'Waiting on supplier' : 'Not ready to order'}</span>}
          </li>;
        })}
      </ul>
    </section>}

    {tab === 'growth' && <div className="db-growth-grid">
      <section className="db-growth-col" aria-labelledby="growth-title">
        <div className="db-section-head">
          <h2 id="growth-title">Growth<span className="db-period" aria-hidden="true" /></h2>
          <span className="db-section-aside">Possible work</span>
        </div>
        <p className="db-section-lede">Enquiries and proposals that could become projects.</p>
        <ul className="db-opportunity-list">
          {DAYBOOK_FINANCE.opportunities.map((lead) => <li key={lead.id} className="db-opportunity-row">
            <div className="db-opportunity-top">
              <strong>{lead.name}</strong>
              <span className="db-money-amount">{lead.value}</span>
            </div>
            <p>{lead.next}</p>
            <div className="db-opportunity-foot">
              <span className="db-pill" data-tone={lead.stage === 'New enquiry' ? 'attention' : 'progress'}>{lead.stage}</span>
              {lead.clientId && <button type="button" className="db-link" onClick={() => onNavigate({ view: 'clients', tab: 'clients', item: lead.clientId })}>Open client <ArrowRight size={14} aria-hidden="true" /></button>}
            </div>
          </li>)}
        </ul>
      </section>
      <section className="db-growth-col" aria-labelledby="campaigns-title">
        <div className="db-section-head">
          <h2 id="campaigns-title">Campaigns<span className="db-period" aria-hidden="true" /></h2>
          <span className="db-section-aside">Marketing</span>
        </div>
        <p className="db-section-lede">Simple campaigns with one goal and one clear measure.</p>
        <ul className="db-campaign-list">
          {DAYBOOK_FINANCE.campaigns.map((campaign) => <li key={campaign.name}>
            <div className="db-opportunity-top">
              <strong>{campaign.name}</strong>
              <span className="db-pill" data-tone={campaign.status === 'Live' ? 'done' : 'quiet'}>{campaign.status}</span>
            </div>
            <p className="db-campaign-goal">{campaign.goal}</p>
            <small>{campaign.channel} · {campaign.note}</small>
          </li>)}
        </ul>
      </section>
    </div>}
  </div>;
}

export function StudioView({ tab, onTab, onNavigate }: {
  tab: string;
  onTab: (tab: string) => void;
  onNavigate: (patch: Partial<DaybookRoute>) => void;
}) {
  const [offAgents, setOffAgents] = useState<Record<string, boolean>>({});
  const panel = DAYBOOK_STUDIO[tab] ?? DAYBOOK_STUDIO['own-site'];
  const isAi = tab === 'ai-controls';

  return <div className="db-studio">
    <PageHead
      eyebrow="Studio systems"
      title="Studio"
      lede="The systems behind the studio, in one quiet place."
      aside={<a className="db-external-link" href="https://www.own-id.co.uk/" target="_blank" rel="noreferrer">Open own-id.co.uk <ArrowUpRight size={14} aria-hidden="true" /></a>}
    />
    <SectionTabs view="studio" active={tab} onChange={onTab} />
    <section className="db-list-section" aria-labelledby="studio-panel-title">
      <div className="db-section-head">
        <h2 id="studio-panel-title">{DAYBOOK_STUDIO_TABS.find((entry) => entry.id === tab)?.label ?? 'own.site'}<span className="db-period" aria-hidden="true" /></h2>
      </div>
      <p className="db-section-lede">{panel.intro}</p>
      <ul className="db-studio-list">
        {panel.rows.map((row) => {
          const on = !offAgents[row.title];
          return <li key={row.title} className="db-studio-row">
            <span className="db-studio-main">
              <strong>{row.title}</strong>
              <p>{row.detail}</p>
              {row.meta && <small>{row.meta}</small>}
            </span>
            <span className="db-studio-side">
              {isAi
                ? <button
                  type="button"
                  className="db-switch"
                  role="switch"
                  aria-checked={on}
                  aria-label={`${row.title} can work on its own`}
                  data-on={on || undefined}
                  onClick={() => setOffAgents((current) => ({ ...current, [row.title]: on }))}
                >
                  <span className="db-switch-track" aria-hidden="true"><span /></span>
                  <span>{on ? 'On' : 'Off'}</span>
                </button>
                : <StudioStatus row={row} />}
              {row.action && <button type="button" className="db-btn db-btn--ghost" onClick={() => { if (row.action) onNavigate(normalizeRoute(row.action)); }}>
                {row.action.label} <ArrowRight size={15} aria-hidden="true" />
              </button>}
              {row.href && <a className="db-btn db-btn--ghost" href={row.href} target="_blank" rel="noreferrer">{row.action?.label ?? 'Open'} <ArrowUpRight size={15} aria-hidden="true" /></a>}
            </span>
          </li>;
        })}
      </ul>
    </section>
  </div>;
}

export function BriefView({ resolved, onNavigate }: {
  resolved: Record<string, Resolution>;
  onNavigate: (patch: Partial<DaybookRoute>) => void;
}) {
  const openNeeds = DAYBOOK_NEEDS.filter((need) => !resolved[need.id]);
  return <div className="db-brief">
    <button type="button" className="db-back-link" onClick={() => onNavigate({ view: 'today', tab: '', item: 'need-brief' })}>
      <ArrowLeft size={15} aria-hidden="true" /> Back to Today
    </button>
    <PageHead eyebrow={`Weekly brief · ${DAYBOOK_WEEK.label}`} title="The week in view" lede="What moved, what needs you, and the one thing to focus on next." />
    <dl className="db-stat-strip">
      {DAYBOOK_WEEK.stats.map((stat) => <div key={stat.label}>
        <dt>{stat.label}</dt>
        <dd>{stat.value}</dd>
        <small>{DAYBOOK_WEEK.label}</small>
      </div>)}
    </dl>

    <div className="db-brief-grid">
      <section className="db-brief-moved" aria-labelledby="moved-title">
        <div className="db-section-head">
          <h2 id="moved-title">What moved<span className="db-period" aria-hidden="true" /></h2>
        </div>
        <ol className="db-moved-list">
          {DAYBOOK_WEEK.moved.map((item, index) => <li key={item.title}>
            <span className="db-rank" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
            <span>
              <strong>{item.title}</strong>
              <p>{item.detail}</p>
            </span>
          </li>)}
        </ol>
      </section>
      <aside className="db-focus-card" aria-labelledby="focus-title">
        <p className="db-eyebrow">Focus next week</p>
        <h2 id="focus-title">“{DAYBOOK_WEEK.focus}”</h2>
        <p>One clear habit for the week ahead. The weekly brief will show how it went.</p>
        <dl className="db-focus-facts">
          <div><dt>Quietest day</dt><dd>Wednesday</dd></div>
          <div><dt>Live campaigns</dt><dd>Two</dd></div>
          <div><dt>Open proposals</dt><dd>£60,500</dd></div>
        </dl>
      </aside>
    </div>

    <section className="db-brief-needs" aria-labelledby="brief-needs-title">
      <div className="db-section-head">
        <h2 id="brief-needs-title">Still waiting on you<span className="db-period" aria-hidden="true" /></h2>
        <button type="button" className="db-link" onClick={() => onNavigate({ view: 'work', tab: 'queue', item: openNeeds[0]?.id ?? 'need-brief' })}>Open Work <ArrowRight size={14} aria-hidden="true" /></button>
      </div>
      {openNeeds.length === 0
        ? <p className="db-empty">You are clear. Every decision for this week is handled.</p>
        : <ul className="db-brief-need-list">
          {openNeeds.map((need) => <li key={need.id}>
            <button type="button" className="db-brief-need" onClick={() => onNavigate({ view: 'work', tab: 'queue', item: need.id })}>
              <span className="db-need-kind">{need.kindLabel}<span aria-hidden="true"> · </span>{need.context}</span>
              <strong>{need.title}</strong>
              <small>{need.owner} · {need.due}</small>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </li>)}
        </ul>}
    </section>
  </div>;
}

export function ApprovalsView({ resolved, onNavigate }: {
  resolved: Record<string, Resolution>;
  onNavigate: (patch: Partial<DaybookRoute>) => void;
}) {
  const openNeeds = DAYBOOK_NEEDS.filter((need) => !resolved[need.id]);
  const handledNeeds = DAYBOOK_NEEDS.filter((need) => Boolean(resolved[need.id]));
  return <div className="db-approvals">
    <button type="button" className="db-back-link" onClick={() => onNavigate({ view: 'today', tab: '', item: openNeeds[0]?.id ?? 'need-brief' })}>
      <ArrowLeft size={15} aria-hidden="true" /> Back to Today
    </button>
    <PageHead eyebrow="Today · Approvals" title="Approvals" lede="Templates, documents and messages that need your sign-off." />
    <section className="db-list-section" aria-labelledby="approvals-title">
      <div className="db-section-head">
        <h2 id="approvals-title">Waiting for sign-off<span className="db-period" aria-hidden="true" /></h2>
      </div>
      {openNeeds.length === 0
        ? <p className="db-empty">Nothing is waiting for sign-off. You are clear.</p>
        : <ul className="db-brief-need-list">
          {openNeeds.map((need) => <li key={need.id}>
            <button type="button" className="db-brief-need" onClick={() => onNavigate({ view: 'work', tab: 'queue', item: need.id })}>
              <span className="db-need-kind">{need.kindLabel}<span aria-hidden="true"> · </span>{need.context}</span>
              <strong>{need.title}</strong>
              <small>{need.owner} · {need.due}</small>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </li>)}
        </ul>}
    </section>
    {handledNeeds.length > 0 && <section className="db-list-section" aria-labelledby="approvals-handled-title">
      <div className="db-section-head">
        <h2 id="approvals-handled-title">Handled today<span className="db-period" aria-hidden="true" /></h2>
      </div>
      <ul className="db-handled-list">
        {handledNeeds.map((need) => {
          const resolution = resolved[need.id];
          const approved = resolution.outcome === 'approved';
          return <li key={need.id}>
            <span className="db-handled-mark" aria-hidden="true"><Check size={15} strokeWidth={2} /></span>
            <span>
              <strong>{need.title}</strong>
              <small>{approved ? (need.approveTitle ?? 'Approved and queued') : (need.changesTitle ?? 'Changes requested')}</small>
            </span>
            <button type="button" className="db-link" onClick={() => onNavigate({ view: 'work', tab: 'queue', item: need.id })}>Open in Work <ArrowRight size={14} aria-hidden="true" /></button>
          </li>;
        })}
      </ul>
    </section>}
  </div>;
}
