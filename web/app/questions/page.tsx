import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { londonToday } from '../../lib/growth';
import { loadDraftKnowledgeState, loadQuestionBoard } from '../../lib/question-data';
import { suggestAnswer, type AnswerDraft } from '../../lib/questions';
import { Shell } from '../shell';
import { QuestionsView } from './view';

export const dynamic = 'force-dynamic';

const uuid = (value: string | undefined) =>
  typeof value === 'string' && /^[\da-f-]{36}$/i.test(value) ? value : null;

export default async function Questions({ searchParams }: {
  searchParams: Promise<{ notice?: string; question?: string; add?: string }>;
}) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice, question, add } = await searchParams;
  const [board, knowledge] = await Promise.all([loadQuestionBoard(db), loadDraftKnowledgeState(db)]);
  const answered = board.questions.filter((row) => row.status === 'answered');
  const waiting = board.questions.filter((row) => row.status === 'waiting');
  const past = answered.flatMap((row) => row.answer
    ? [{ question: row.question, answer: row.answer }] : []);
  const drafts = Object.fromEntries(waiting.map((row) =>
    [row.id, suggestAnswer(row.question, row.category, knowledge.notes, past)] as [string, AnswerDraft]));

  return <Shell active="questions" owner>
    <QuestionsView questions={board.questions} drafts={drafts} today={londonToday()} notice={notice}
      unavailable={board.unavailable} origin="questions" owner={owner} knowledgeUnavailable={knowledge.unavailable}
      openQuestion={uuid(question) ?? undefined} addOpen={add === '1'} />
  </Shell>;
}
