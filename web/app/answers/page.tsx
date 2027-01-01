import type { Metadata } from 'next';
import { isQuestionCategory } from '../../lib/questions';
import { loadPublicAnswers } from '../../lib/question-data';
import { publicPageMetadata } from '../../lib/public-metadata';
import { PublicAnalytics } from '../public-analytics';
import { PublicAnswers } from './view';
import { WebMeasure } from '../web-measure';

export const dynamic = 'force-dynamic';

const answersMetadata = publicPageMetadata('answers');

// GR-01: /answers is one of the crawlable public pages.
export const metadata: Metadata = {
  ...answersMetadata,
  robots: { index: true, follow: true },
  openGraph: { ...answersMetadata.openGraph }
};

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
    <WebMeasure routeClass="answers" />
  </>;
}
