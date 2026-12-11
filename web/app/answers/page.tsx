import type { Metadata } from 'next';
import { isQuestionCategory } from '../../lib/questions';
import { loadPublicAnswers } from '../../lib/question-data';
import { PublicAnswers } from './view';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your questions, answered — Own. Interior Design',
  description: 'Straight answers about working with Own. Interior Design: services, fees, timing, visits and aftercare.'
};

export default async function Answers({ searchParams }: {
  searchParams: Promise<{ q?: string; category?: string }>;
}) {
  const params = await searchParams;
  const term = typeof params.q === 'string' ? params.q.trim().slice(0, 80) : '';
  const category = typeof params.category === 'string' && isQuestionCategory(params.category) ? params.category : '';
  const filtered = await loadPublicAnswers(term, category);
  const all = term || category ? await loadPublicAnswers('', '') : filtered;

  return <PublicAnswers answers={filtered.answers} all={all.answers} term={term} category={category}
    unavailable={filtered.unavailable || all.unavailable} />;
}
