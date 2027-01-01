import type { Metadata } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { AuthFrame } from '../auth-frame';
import { DESK_THEME_COOKIE, resolveDeskTheme } from '../daybook/desk-theme';
import { publicPageMetadata } from '../../lib/public-metadata';
import { WebMeasure } from '../web-measure';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = publicPageMetadata('privacy');

const sections: Array<[string, string[]]> = [
  ['What we collect', [
    'When you request a visit we collect your name, email address, phone number if you give one, the visit type, the time you choose and anything you write in the notes box.',
    'We also record which channel or campaign brought you to the booking page (for example a search engine or a campaign label). This is a short label, never your name, email or phone number.'
  ]],
  ['How we use it', [
    'We use these details only to arrange, confirm, move or cancel your appointment and to answer your questions about the visit. The studio does not sell your details or add you to marketing lists.',
    'If you ask us to, or if your visit becomes a project, we keep the details needed for that project and any legal or insurance records.'
  ]],
  ['Who can see it', [
    'Only the Own. Interior Design team can see your booking record. Public measurement on this site counts page views, booking requests and page-speed buckets in aggregate. It does not use cookies, does not store your IP address, and does not record the page address, query string or anything you type.'
  ]],
  ['How long we keep it', [
    'We keep booking records while your appointment is being arranged and for up to 2 years afterwards so we can answer follow-up questions. Aggregate web measurement is kept for 180 days. You can ask us to delete your booking details sooner.'
  ]],
  ['Your choices', [
    'You can ask to see, correct or delete the details we hold about your booking, or ask how they are used, by emailing desk@ownsupport.co.uk. We reply within 2 working days.',
    'Our booking pages respect the Do Not Track and Global Privacy Control browser signals: when either is on, no measurement is sent.'
  ]]
];

export default async function PrivacyNotice() {
  const theme = resolveDeskTheme((await cookies()).get(DESK_THEME_COOKIE)?.value);
  return <>
    <AuthFrame theme={theme} layout="page">
      <p className="eyebrow">Own. Interior Design</p>
      <h1>Privacy notice<span className="period" aria-hidden="true" /></h1>
      <p className="prose">How we look after the details you share when you request a visit. Last updated 30 December 2026.</p>
      {sections.map(([heading, paragraphs]) => <section className="panel" key={heading} aria-labelledby={`privacy-${heading.replace(/[^a-z]+/gi, '-').toLowerCase()}`}>
        <div className="panel-heading"><div><h2 id={`privacy-${heading.replace(/[^a-z]+/gi, '-').toLowerCase()}`}>{heading}</h2></div></div>
        <div className="project-card-body">
          {paragraphs.map((paragraph) => <p className="prose" key={paragraph}>{paragraph}</p>)}
        </div>
      </section>)}
      <p className="prose">Ready to ask for a time? <Link className="text-link" href="/book">Book a visit</Link> · <Link className="text-link" href="/answers">Read common questions</Link></p>
    </AuthFrame>
    <WebMeasure routeClass="privacy" />
  </>;
}
