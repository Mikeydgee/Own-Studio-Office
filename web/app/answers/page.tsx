import type { Metadata } from 'next';
import { isQuestionCategory } from '../../lib/questions';
import { loadPublicAnswers } from '../../lib/question-data';
import { PublicAnalytics } from '../public-analytics';
import { publicSiteOrigin } from '../public-origin';
import { PublicAnswers } from './view';

export const dynamic = 'force-dynamic';

// GR-01: /answers is one of the two crawlable public pages.
export function generateMetadata(): Metadata {
  const origin = publicSiteOrigin();
  const title = 'Your questions, answered — Own. Interior Design';
  const description = 'Straight answers about working with Own. Interior Design: services, fees, timing, visits and aftercare.';
  return {
    title,
    description,
    robots: { index: true, follow: true },
    alternates: { canonical: `${origin}/answers` },
    openGraph: {
      title, description, url: `${origin}/answers`,
      siteName: 'Own. Interior Design', locale: 'en_GB', type: 'website'
    }
  };
}

export default async function Answers({ searchParams }: {
  searchParams: Promise<{ q?: string; category?: string }>;
}) {
  const params = await searchParams;
  const term = typeof params.q === 'string' ? params.q.trim().slice(0, 80) : '';
  const category = typeof params.category === 'string' && isQuestionCategory(params.category) ? params.category : '';
  const filtered = await loadPublicAnswers(term, category);
  const all = term || category ? await loadPublicAnswers('', '') : filtered;

  return <>
    <PublicAnalytics />
    <PublicAnswers answers={filtered.answers} all={all.answers} term={term} category={category}
      unavailable={filtered.unavailable || all.unavailable} />
  </>;
}
