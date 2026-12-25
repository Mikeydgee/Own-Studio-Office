import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { londonToday } from '../../lib/growth';
import { loadDraftKnowledge, loadQuestionBoard } from '../../lib/question-data';
import { suggestAnswer, type AnswerDraft } from '../../lib/questions';
import { Shell } from '../shell';
import { QuestionsView } from './view';

export const dynamic = 'force-dynamic';

export default async function Questions({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const { notice } = await searchParams;
  const [board, knowledge] = await Promise.all([loadQuestionBoard(db), loadDraftKnowledge(db)]);
  const answered = board.questions.filter((question) => question.status === 'answered');
  const waiting = board.questions.filter((question) => question.status === 'waiting');
  const past = answered.flatMap((question) => question.answer
    ? [{ question: question.question, answer: question.answer }] : []);
  const drafts = Object.fromEntries(waiting.map((question) =>
    [question.id, suggestAnswer(question.question, question.category, knowledge, past)] as [string, AnswerDraft]));

  return <Shell active="questions" owner>
    <QuestionsView questions={board.questions} drafts={drafts} today={londonToday()} notice={notice}
      unavailable={board.unavailable} origin="questions" owner={owner} />
  </Shell>;
}
