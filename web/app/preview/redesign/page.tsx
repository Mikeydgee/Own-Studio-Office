import { ArrowRight, Check } from 'lucide-react';
import { notFound } from 'next/navigation';
import { studioAuthConfigured } from '../../../lib/config';
import { sampleEnabled } from '../../../lib/web-security';
import { APPROACHES, type ApproachSchema } from './briefs';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Studio Desk — four redesign previews',
  description: 'Four mockup approaches for the Own. Studio Desk, with the brief for each.'
};

const SHARED = [
  'The Own. wordmark and calm, plain English voice.',
  'Paper, ink and clay; Cormorant Garamond display with Space Grotesk UI; the clay full stop.',
  'The same sample day: five decisions for John, three live projects, the week ahead and four things next.',
  'Working approve, change-request and undo loops in every preview; sample data only.'
];

const RULES = [
  '44px touch targets', '4.5:1 text contrast', 'Visible focus rings', 'Reduced motion respected',
  'Words + colour for every status', 'Lucide SVG icons, no emoji', '8px spacing scale', '16px minimum body text', 'Keyboard path on every decision'
];

function Schematic({ kind }: { kind: ApproachSchema }) {
  if (kind === 'ledger') return <div className="ov-art ov-art--ledger" aria-hidden="true">
    <span className="oa-bar" />
    <span className="oa-mast"><i /><i /></span>
    <span className="oa-cols">
      <span className="oa-list"><i /><i /><i /><i /><i /></span>
      <span className="oa-reader"><i /><i /><i /><i /><b /></span>
    </span>
    <span className="oa-strip"><i /><i /><i /></span>
  </div>;
  if (kind === 'board') return <div className="ov-art ov-art--board" aria-hidden="true">
    <span className="oa-pill" />
    <span className="oa-tiles">
      <i className="t-hero" /><i className="t-a" /><i className="t-b" /><i className="t-q" />
      <i className="t-p1" /><i className="t-p2" /><i className="t-p3" />
    </span>
  </div>;
  if (kind === 'quiet') return <div className="ov-art ov-art--quiet" aria-hidden="true">
    <span className="oa-quiet-rail"><i /><i /><i /><i /><i /></span>
    <span className="oa-quiet-sheet"><i className="q-dots" /><i className="q-title" /><i className="q-line" /><i className="q-block" /><b className="q-btn" /></span>
  </div>;
  return <div className="ov-art ov-art--drafting" aria-hidden="true">
    <span className="oa-dr-side"><i /><i /><i /><i /></span>
    <span className="oa-dr-main">
      <i className="d-title" />
      <span className="d-cols">
        <span className="d-spec"><i /><i /><i /></span>
        <span className="d-paper"><i /><i /></span>
      </span>
      <b className="d-btn" />
    </span>
  </div>;
}

export default function RedesignIndexPage() {
  if (!sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, studioAuthConfigured())) notFound();

  return <div className="ov">
    <header className="ov-rail">
      <span className="ov-rail-brand">
        <span className="ov-word">own<span>.</span></span>
        <span className="ov-rail-sub">Studio Desk redesigns</span>
      </span>
      <a className="ov-rail-start" href="/preview/redesign/editorial-ledger">Open preview 01 <ArrowRight size={15} aria-hidden="true" /></a>
    </header>

    <main className="ov-main">
      <section className="ov-hero" aria-labelledby="ov-title">
        <p className="ov-eyebrow">Studio Desk · Design previews · 11 December 2026</p>
        <h1 id="ov-title">Four ways to set the <em>Studio Desk</em> table<span className="ov-dot" aria-hidden="true">.</span></h1>
        <p className="ov-lede">Studio Desk is the private working desk of Own. Interior Design. Its first job is to answer three questions fast: <strong>What needs me now? What is moving? What comes next?</strong> These four mockups answer that in different ways, using the ui-ux-pro-max rules and the Own. brand.</p>
      </section>

      <section className="ov-shared" aria-label="What every preview keeps">
        <h2 className="ov-sec-title">What stays the same<span className="ov-dot" aria-hidden="true">.</span></h2>
        <ul className="ov-checks">
          {SHARED.map((item) => <li key={item}><Check size={15} strokeWidth={2.2} aria-hidden="true" /><span>{item}</span></li>)}
        </ul>
      </section>

      <section className="ov-list" aria-label="The four approaches">
        {APPROACHES.map((approach) => <article key={approach.slug} className="ov-card">
          <a className="ov-card-link" href={`/preview/redesign/${approach.slug}`}>
            <div className="ov-card-art" data-kind={approach.schema}>
              <Schematic kind={approach.schema} />
              <div className="ov-swatches" aria-hidden="true">
                {approach.swatches.map((color) => <i key={color} style={{ background: color }} />)}
              </div>
            </div>
            <div className="ov-card-body">
              <p className="ov-kicker">{approach.kicker}</p>
              <h2>{approach.name}<span className="ov-dot" aria-hidden="true">.</span></h2>
              <p className="ov-tagline">{approach.tagline}</p>
              <p className="ov-why"><span>Why it fits</span>{approach.why[0]}</p>
              <p className="ov-more">Open live preview <ArrowRight size={16} aria-hidden="true" /></p>
            </div>
          </a>
        </article>)}
      </section>

      <section className="ov-rules" aria-label="Rules and inspection notes">
        <div>
          <h2 className="ov-sec-title">Rules used in every preview<span className="ov-dot" aria-hidden="true">.</span></h2>
          <ul className="ov-chips">{RULES.map((rule) => <li key={rule}>{rule}</li>)}</ul>
        </div>
        <div>
          <h2 className="ov-sec-title">How to inspect<span className="ov-dot" aria-hidden="true">.</span></h2>
          <ol className="ov-steps">
            <li><strong>Open a preview.</strong> Use the top rail to move between the four.</li>
            <li><strong>Press Brief.</strong> It gives the approach, the reasons and the rules for that preview.</li>
            <li><strong>Try the desk.</strong> Pick another decision, edit a reply, approve it, ask for changes, then undo. Keys: ↑ ↓, A, C.</li>
            <li><strong>Resize the window.</strong> Each preview has its own tablet and phone layout.</li>
          </ol>
        </div>
      </section>

      <footer className="ov-foot">
        <p>Preview branch · Sample data only · Not connected to live records</p>
        <p>own. Studio Desk · 2026</p>
      </footer>
    </main>
  </div>;
}
