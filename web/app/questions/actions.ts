'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import {
  addDemoQuestion, answerDemoQuestion, demoQuestionsEnabled, skipDemoQuestion
} from '../../lib/question-data';
import {
  categoriseQuestion, containsEmail, isQuestionCategory, isQuestionSource, type QuestionSource
} from '../../lib/questions';

type Origin = 'questions' | 'preview';

function originOf(form: FormData): Origin {
  return form.get('origin') === 'preview' ? 'preview' : 'questions';
}

function back(origin: Origin, notice: string) {
  return origin === 'preview'
    ? `/preview?view=questions&notice=${notice}#waiting`
    : `/questions?notice=${notice}#waiting`;
}

async function context(form: FormData) {
  const origin = originOf(form);
  if (origin === 'preview') {
    if (!demoQuestionsEnabled()) redirect('/');
    return { origin, demo: true, db: null };
  }
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  return { origin, demo: false, db };
}

const questionId = (value: FormDataEntryValue | null) =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null;

export async function answerQuestion(form: FormData) {
  const { origin, demo, db } = await context(form);
  const id = questionId(form.get('question'));
  const answer = String(form.get('answer') ?? '').trim();
  const publicQuestion = String(form.get('public_question') ?? '').trim();
  const send = form.get('send') === 'yes';
  const subject = String(form.get('subject') ?? '').trim();
  if (!id || !answer || answer.length > 4000 || !publicQuestion || publicQuestion.length > 1000
    || containsEmail(publicQuestion)
    || (send && (!subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject)))) {
    redirect(back(origin, 'invalid'));
  }

  if (demo) {
    const result = await answerDemoQuestion(id, answer, publicQuestion, { send, subject });
    redirect(back(origin, result === 'queued' ? 'emailed' : result === 'no_email' ? 'no-email'
      : result === 'published' ? 'published' : 'failed'));
  }
  if (!db) redirect(back(origin, 'failed'));
  const { data, error } = await db.rpc('studio_answer_question_reply', {
    q: id, q_answer: answer, q_public_question: publicQuestion,
    q_subject: send ? subject : '', q_send: send
  });
  const result = typeof data === 'string' ? data : null;
  redirect(back(origin, !error && result === 'queued' ? 'emailed' : !error && result === 'no_email' ? 'no-email'
    : !error && result === 'published' ? 'published' : 'failed'));
}

export async function skipQuestion(form: FormData) {
  const { origin, demo, db } = await context(form);
  const id = questionId(form.get('question'));
  if (!id) redirect(back(origin, 'invalid'));

  if (demo) redirect(back(origin, await skipDemoQuestion(id) ? 'skipped' : 'failed'));
  if (!db) redirect(back(origin, 'failed'));
  const { data, error } = await db.rpc('studio_skip_question', { q: id });
  redirect(back(origin, !error && data ? 'skipped' : 'failed'));
}

export async function addQuestion(form: FormData) {
  const { origin, demo, db } = await context(form);
  const question = String(form.get('question') ?? '').trim();
  const askerName = String(form.get('asker_name') ?? '').trim();
  const askerEmail = String(form.get('asker_email') ?? '').trim();
  const source = String(form.get('source') ?? 'other');
  if (!question || question.length > 1000 || askerName.length > 120 || askerEmail.length > 254
    || (askerEmail && containsEmail(askerEmail) === false)
    || !isQuestionSource(source)) redirect(back(origin, 'invalid'));
  const category = categoriseQuestion(question);

  if (demo) {
    const ok = await addDemoQuestion({
      question, asker_name: askerName || null, asker_email: askerEmail || null,
      source: source as QuestionSource, category
    });
    redirect(back(origin, ok ? 'added' : 'failed'));
  }
  if (!db) redirect(back(origin, 'failed'));
  const { data, error } = await db.rpc('studio_create_question', {
    q_text: question, q_name: askerName || null, q_email: askerEmail || null,
    q_source: source, q_category: isQuestionCategory(category) ? category : 'general'
  });
  redirect(back(origin, !error && data ? 'added' : 'failed'));
}
