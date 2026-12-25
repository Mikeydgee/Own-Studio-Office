import Link from 'next/link';
import { ArrowRight, BriefcaseBusiness, ListTodo, ReceiptText, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import type { WaitingCounts } from '../lib/waiting';
import { describeDeskNeeds, type DeskWorkChecks } from '../lib/robin-desk-needs';
import { ResumeWorkspace } from './workspace-return';
import './robin-home.css';

export function RobinHome({ waiting, conversation, viewer, workChecks, sample = false }: {
  waiting: WaitingCounts | null; conversation: ReactNode; viewer?: string; workChecks?: DeskWorkChecks; sample?: boolean;
}) {
  const queue = sample ? '/preview?filter=all#work-queue' : '/?filter=all#work-queue';
  const shortcuts = [
    { icon: ListTodo, label: 'Work queue', href: queue },
    { icon: BriefcaseBusiness, label: 'Projects', href: sample ? '/preview?view=projects' : '/projects' },
    { icon: Users, label: 'Clients', href: sample ? '/preview?view=customer' : '/customers' },
    ...(!sample ? [{ icon: ReceiptText, label: 'Finance', href: '/finance' }] : [])
  ];
  const needs = describeDeskNeeds(waiting, workChecks, sample);
  const groups = [
    { label: 'Decisions and approvals', items: needs.decisions, clear: 'Nothing awaiting review or approval.' },
    { label: 'Work and delivery', items: needs.work, clear: 'No issues found in these checks.' },
  ];

  return <div className="robin-desk">
    <header className="robin-desk-heading">
      <h1>Desk<span className="period" aria-hidden="true" /></h1>
      <nav aria-label="Studio records" className="robin-desk-shortcuts">
        {shortcuts.map(({ icon: Icon, label, href }) => <Link key={href} href={href}><Icon aria-hidden size={16} />{label}</Link>)}
        {viewer && <ResumeWorkspace viewer={viewer} owner />}
      </nav>
    </header>
    <div className="robin-desk-layout">
      <details className="robin-desk-waiting">
        <summary>
          Needs you
          <span className="robin-desk-count">{needs.summary}</span>
        </summary>
        <div className="robin-desk-waiting-content">
          {needs.incomplete && <p>Some checks could not be completed. Refresh to try again.</p>}
          {groups.map(({ label, items, clear }) => {
            const visible = items.filter(({ count }) => count !== 0);
            return <section key={label} className="robin-desk-check-group" aria-label={label}>
              <h2>{label}</h2>
              {visible.length ? <ul>{visible.map(({ label, href, count }) => <li key={label}>
                <Link href={href}><span>{label}</span><span className="robin-desk-count">{count ?? 'Unavailable'}</span>
                  <ArrowRight aria-hidden size={14} /></Link>
              </li>)}</ul> : <p>{clear}</p>}
            </section>;
          })}
          <Link className="robin-desk-queue" href={queue}>See all work <ArrowRight aria-hidden size={14} /></Link>
        </div>
      </details>
      {conversation}
    </div>
  </div>;
}
