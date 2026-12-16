import Link from 'next/link';
import { ArrowRight, BriefcaseBusiness, ListTodo, ReceiptText, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { waitingTotal, type WaitingCounts } from '../lib/waiting';
import { ResumeWorkspace } from './workspace-return';
import './robin-home.css';

export function RobinHome({ waiting, conversation, viewer, deliveryExceptions, sample = false }: {
  waiting: WaitingCounts | null; conversation: ReactNode; viewer?: string; deliveryExceptions?: number | null; sample?: boolean;
}) {
  const queue = sample ? '/preview?filter=all#work-queue' : '/?filter=all#work-queue';
  const shortcuts = [
    { icon: ListTodo, label: 'Work queue', href: queue },
    { icon: BriefcaseBusiness, label: 'Projects', href: sample ? '/preview?view=projects' : '/projects' },
    { icon: Users, label: 'Clients', href: sample ? '/preview?view=customer' : '/customers' },
    ...(!sample ? [{ icon: ReceiptText, label: 'Finance', href: '/finance' }] : [])
  ];
  const records = waiting && [
    { label: 'Work to review', count: waiting.reviewTasks, href: sample ? '/preview?filter=review#work-queue' : '/?filter=review#work-queue' },
    ...(!sample ? [
      { label: 'Documents to approve', count: waiting.documents, href: '/knowledge' },
      { label: 'Templates to approve', count: waiting.templates, href: '/templates' }
    ] : []),
    { label: 'Customer questions', count: waiting.questions, href: sample ? '/preview?view=questions' : '/questions' },
    { label: 'Follow-ups due', count: waiting.followups, href: sample ? '/preview?view=follow-ups' : '/follow-ups' }
  ].filter((item) => item.count > 0);
  const total = waiting ? waitingTotal(waiting) : null;

  return <div className="robin-desk">
    <header className="robin-desk-heading">
      <h1>Desk<span className="period">.</span></h1>
      <nav aria-label="Studio records" className="robin-desk-shortcuts">
        {shortcuts.map(({ icon: Icon, label, href }) => <Link key={href} href={href}><Icon aria-hidden size={16} />{label}</Link>)}
        {viewer && <ResumeWorkspace viewer={viewer} owner />}
      </nav>
    </header>
    <div className="robin-desk-layout">
      <details className="robin-desk-waiting">
        <summary>
          Needs you
          <span className="robin-desk-count">{total === null ? 'Unavailable' : total === 0 ? 'Clear' : `${total} open`}</span>
        </summary>
        <div className="robin-desk-waiting-content">
          {!records ? <p>Open items could not be checked. Open the work queue or reload to try again.</p>
            : records.length ? <ul>{records.map(({ label, href, count }) => <li key={href}>
                <Link href={href}><span>{label}</span><span className="robin-desk-count">{count}</span><ArrowRight aria-hidden size={14} /></Link>
              </li>)}</ul>
            : <p>Nothing needs a decision right now.</p>}
          {deliveryExceptions !== undefined && <Link className="robin-desk-queue" href="/follow-ups#exceptions">
            Delivery checks <span className="robin-desk-count">{deliveryExceptions ?? 'Unavailable'}</span>
          </Link>}
          <Link className="robin-desk-queue" href={queue}>See all work <ArrowRight aria-hidden size={14} /></Link>
        </div>
      </details>
      {conversation}
    </div>
  </div>;
}
