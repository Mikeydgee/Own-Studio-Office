import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { briefingLine, ownerBriefing, type BriefingCounts } from '../lib/briefing';
import { formatPounds } from '../lib/growth';

const day = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London'
});
const hour = new Intl.DateTimeFormat('en-GB', {
  hour: 'numeric', hour12: false, timeZone: 'Europe/London'
});

export function OwnerBriefing({ counts }: { counts: BriefingCounts }) {
  const items = ownerBriefing(counts);
  const now = new Date();
  const time = Number(hour.format(now));
  const greeting = time < 12 ? 'Good morning' : time < 18 ? 'Good afternoon' : 'Good evening';
  return <section className="briefing" aria-labelledby="briefing-title">
    <div className="briefing-intro">
      <p className="eyebrow">Owner briefing · {day.format(now)}</p>
      <h2 id="briefing-title">{greeting}, John.</h2>
      <p className="briefing-line">{briefingLine(counts)}</p>
      <dl className="briefing-week">
        <div><dt>Finished this week</dt><dd>{counts.completedThisWeek}</dd></div>
        <div><dt>Emails sent</dt><dd>{counts.sentThisWeek}</dd></div>
        <div><dt>Possible work</dt><dd>{formatPounds(counts.openPipelinePence)}</dd></div>
      </dl>
    </div>
    <ol className="briefing-actions">
      {items.map((item) => <li key={item.key}>
        <Link className="briefing-action" href={item.href} data-tone={item.tone}>
          <span className="briefing-count" aria-hidden>{item.key === 'clear' ? <Check size={17} /> : item.count}</span>
          <span className="briefing-copy"><strong>{item.label}</strong><span>{item.detail}</span></span>
          <span className="briefing-go">{item.action}<ArrowRight size={14} aria-hidden /></span>
        </Link>
      </li>)}
    </ol>
  </section>;
}
