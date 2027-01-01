'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import {
  addDemoQuestion, answerDemoQuestion, demoQuestionsEnabled, loadQuestionBoard, skipDemoQuestion
} from '../../lib/question-data';
import {
  categoriseQuestion, containsEmail, isQuestionCategory, isQuestionSource, questionCategories, questionSources,
  type QuestionActionState, type QuestionSource
} from '../../lib/questions';

type Origin = 'questions' | 'preview';

function questionsUrl(origin: Origin, params: { notice?: string; question?: string }, anchor: string) {
  const query = new URLSearchParams();
  if (origin === 'preview') query.set('view', 'questions');
  if (params.question) query.set('question', params.question);
  if (params.notice) query.set('notice', params.notice);
  return `${origin === 'preview' ? '/preview' : '/questions'}?${query.toString()}#${anchor}`;
}

function originOf(form: FormData): Origin {
  return form.get('origin') === 'preview' ? 'preview' : 'questions';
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

/** Refresh every page that reads question counts or the public answers. */
function revalidateQuestions() {
  for (const path of ['/questions', '/answers', '/preview', '/brief', '/']) revalidatePath(path);
}

export async function answerQuestion(
  _previous: QuestionActionState | undefined, form: FormData
): Promise<QuestionActionState> {
  const { origin, demo, db } = await context(form);
  const id = questionId(form.get('question'));
  if (!id) redirect(questionsUrl(origin, { notice: 'failed' }, 'waiting'));
  const answer = String(form.get('answer') ?? '').trim();
  const publicQuestion = String(form.get('public_question') ?? '').trim();
  const send = form.get('send') === 'yes';
  const subject = String(form.get('subject') ?? '').trim();

  if (!publicQuestion || publicQuestion.length > 1000) {
    return { error: 'Add the public question. Keep it under 1,000 characters.', field: 'public_question' };
  }
  if (containsEmail(publicQuestion)) {
    return { error: 'The public question contains an email address. Remove it before publishing.', field: 'public_question' };
  }
  if (!answer || answer.length > 4000) {
    return { error: 'Add the answer. Keep it under 4,000 characters.', field: 'answer' };
  }
  if (send && (!subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject))) {
    return { error: 'Add an email subject of 160 characters or fewer, without control characters.', field: 'subject' };
  }

  const destination = (notice: string) => questionsUrl(origin, { question: id, notice }, 'answered');

  if (demo) {
    const result = await answerDemoQuestion(id, answer, publicQuestion, { send, subject });
    if (!result) {
      return { error: 'That answer could not be saved. The question may already have been answered. Refresh and try again.' };
    }
    revalidateQuestions();
    redirect(destination(result === 'queued' ? 'emailed' : result === 'no_email' ? 'no-email' : 'published'));
  }
  if (!db) redirect(questionsUrl(origin, { notice: 'failed' }, 'waiting'));
  const { data, error } = await db.rpc('studio_answer_question_reply', {
    q: id, q_answer: answer, q_public_question: publicQuestion,
    q_subject: send ? subject : '', q_send: send
  });
  const result = typeof data === 'string' ? data : null;
  if (error || !result) {
    return { error: 'That answer could not be saved. The question may already have been answered. Refresh and try again.' };
  }
  revalidateQuestions();
  redirect(destination(result === 'queued' ? 'emailed' : result === 'no_email' ? 'no-email'
    : result === 'published' ? 'published' : 'failed'));
}

export async function skipQuestion(form: FormData) {
  const { origin, demo, db } = await context(form);
  const id = questionId(form.get('question'));
  if (!id) redirect(questionsUrl(origin, { notice: 'invalid' }, 'waiting'));

  if (demo) {
    if (!await skipDemoQuestion(id)) redirect(questionsUrl(origin, { notice: 'failed' }, 'waiting'));
  } else {
    if (!db) redirect(questionsUrl(origin, { notice: 'failed' }, 'waiting'));
    const { data, error } = await db.rpc('studio_skip_question', { q: id });
    if (error || !data) redirect(questionsUrl(origin, { notice: 'failed' }, 'waiting'));
  }
  revalidateQuestions();
  redirect(questionsUrl(origin, { notice: 'skipped' }, 'waiting'));
}

export async function addQuestion(
  _previous: QuestionActionState | undefined, form: FormData
): Promise<QuestionActionState> {
  const { origin, demo, db } = await context(form);
  const question = String(form.get('question') ?? '').trim();
  const askerName = String(form.get('asker_name') ?? '').trim();
  const askerEmail = String(form.get('asker_email') ?? '').trim().toLowerCase();
  const source = String(form.get('source') ?? 'other');

  if (!question || question.length > 1000) {
    return { error: 'Add the question. Keep it under 1,000 characters.', field: 'question' };
  }
  if (askerName.length > 120) {
    return { error: 'Keep the name under 120 characters.', field: 'asker_name' };
  }
  if (askerEmail && (askerEmail.length > 254 || !containsEmail(askerEmail))) {
    return { error: 'Enter a valid email address, or leave it blank.', field: 'asker_email' };
  }
  if (!isQuestionSource(source)) {
    return { error: 'Choose where the question came from.', field: 'source' };
  }
  const category = categoriseQuestion(question);

  if (demo) {
    const ok = await addDemoQuestion({
      question, asker_name: askerName || null, asker_email: askerEmail || null,
      source: source as QuestionSource, category
    });
    if (!ok) return { error: 'The question could not be added. Try again.' };
    revalidateQuestions();
    redirect(questionsUrl(origin, { notice: 'added' }, 'waiting'));
  }
  if (!db) redirect(questionsUrl(origin, { notice: 'failed' }, 'waiting'));
  const { data, error } = await db.rpc('studio_create_question', {
    q_text: question, q_name: askerName || null, q_email: askerEmail || null,
    q_source: source, q_category: isQuestionCategory(category) ? category : 'general'
  });
  if (error || !data) return { error: 'The question could not be added. Refresh and try again.' };
  revalidateQuestions();
  redirect(questionsUrl(origin, { notice: 'added' }, 'waiting'));
}

/**
 * Ask Iris to draft a Knowledge document when approved Knowledge does not
 * cover a waiting question. Owner-only. Mirrors the Knowledge page writer
 * request, keeps customer details out of the task and returns to the question.
 */
export async function requestKnowledgeDocument(
  _previous: QuestionActionState | undefined, form: FormData
): Promise<QuestionActionState> {
  const { origin, demo, db } = await context(form);
  const id = questionId(form.get('question'));
  if (!id) return { error: 'The question could not be found. Refresh and try again.', field: 'knowledge' };
  if (demo || !db) {
    return { error: 'Asking Iris is turned off in the sample workspace. Open the live Desk to send this request.', field: 'knowledge' };
  }
  const board = await loadQuestionBoard(db);
  const question = board.questions.find((row) => row.id === id);
  if (!question) {
    return { error: 'The question could not be found. Refresh and try again.', field: 'knowledge' };
  }
  const title = `Knowledge gap: ${question.question.replaceAll(/\s+/g, ' ').trim()}`.slice(0, 160);
  const detail = [
    'A customer asked this question and no approved Knowledge document covers it.',
    '',
    `Question: ${question.question}`,
    `Topic: ${questionCategories[question.category]}`,
    `Source: ${questionSources[question.source]}`,
    '',
    'Please draft a Knowledge document that answers it. The customer name and email address are deliberately left out of this request.'
  ].join('\n').slice(0, 8000);
  const { error } = await db.from('studio_tasks').insert({
    title, detail, lane: 'Studio', agent: 'iris', source_ref: 'knowledge'
  });
  if (error) {
    return { error: 'The request could not be sent to Iris. Refresh and try again.', field: 'knowledge' };
  }
  revalidatePath('/knowledge');
  redirect(questionsUrl(origin, { question: id, notice: 'writer-queued' }, 'waiting'));
}
