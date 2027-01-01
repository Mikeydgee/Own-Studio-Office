import { londonToday } from './growth.ts';
import { documentKinds, isDocumentKind } from './knowledge.ts';

export const questionCategories = {
  services: 'Services and scope',
  pricing: 'Pricing and payment',
  process: 'Process and visits',
  timing: 'Timing and response',
  policies: 'Booking and policies',
  aftercare: 'Aftercare and handover',
  general: 'Other questions'
} as const;

export type QuestionCategory = keyof typeof questionCategories;
export const isQuestionCategory = (value: string): value is QuestionCategory => Object.hasOwn(questionCategories, value);

export const questionSources = {
  email: 'Email',
  website: 'Website',
  phone: 'Phone',
  in_person: 'In person',
  other: 'Other'
} as const;

export type QuestionSource = keyof typeof questionSources;
export const isQuestionSource = (value: string): value is QuestionSource => Object.hasOwn(questionSources, value);

export const questionStatuses = {
  waiting: 'Waiting on you',
  answered: 'Answered',
  skipped: 'No answer needed'
} as const;

export const questionReplyStatuses = {
  not_sent: 'Not emailed',
  queued: 'Email queued',
  sent: 'Email sent',
  attention: 'Email needs attention',
  no_email: 'No email address'
} as const;

export type QuestionReplyStatus = keyof typeof questionReplyStatuses;

export interface StudioQuestion {
  id: string;
  question: string;
  public_question: string | null;
  asker_name: string | null;
  asker_email: string | null;
  source: QuestionSource;
  category: QuestionCategory;
  status: keyof typeof questionStatuses;
  answer: string | null;
  answered_at: string | null;
  reply_status?: QuestionReplyStatus;
  reply_sent_at?: string | null;
  created_at: string;
  updated_at: string;
}

export function questionReplySubject(question: StudioQuestion) {
  const text = (question.public_question || question.question).replaceAll(/\s+/g, ' ').trim();
  return `Re: ${text}`.slice(0, 160);
}

export function questionReplyText(question: StudioQuestion) {
  if (!question.asker_email) return 'No email address was given. The answer can still be published.';
  switch (question.reply_status ?? 'not_sent') {
    case 'queued': return 'The reply is in the approved email queue.';
    case 'sent': return 'The reply was emailed to the customer.';
    case 'attention': return 'The reply needs attention. Check the email queue before trying again.';
    case 'no_email': return 'No email address was given. The answer can still be published.';
    default: return 'The answer is public. The customer has not been emailed yet.';
  }
}

export interface PublicAnswer {
  id: string;
  question: string;
  answer: string;
  category: QuestionCategory;
  answered_on: string;
}

export interface KnowledgeNote {
  id?: string | null;
  title: string;
  kind?: string | null;
  revision?: number | null;
  body: string;
}

export interface PastAnswer {
  question: string;
  answer: string;
}

export interface AnswerSource {
  kind: 'knowledge' | 'past_answer';
  label: string;
  detail: string;
  documentId?: string | null;
  question?: string;
  meta?: string | null;
}

export interface AnswerDraft {
  text: string;
  sources: string[];
  matched: boolean;
  evidence: AnswerSource[];
  knowledgeCovered: boolean;
  knowledgeSources: string[];
  pastSource: string | null;
}

export interface QuestionActionState {
  error?: string;
  field?: 'public_question' | 'answer' | 'subject' | 'question' | 'asker_name' | 'asker_email' | 'source' | 'knowledge';
}

const stopWords = new Set([
  'a', 'about', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'by', 'can', 'could', 'did', 'do', 'does',
  'for', 'from', 'had', 'has', 'have', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'me', 'my',
  'of', 'on', 'or', 'our', 'please', 'should', 'so', 'that', 'the', 'their', 'them', 'there', 'they',
  'this', 'to', 'us', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will',
  'with', 'would', 'you', 'your'
]);

const categoryTerms: Record<QuestionCategory, string[]> = {
  services: ['service', 'design', 'room', 'home', 'commercial', 'styling', 'furniture', 'e-design', 'edesign', 'work', 'own'],
  pricing: ['price', 'pricing', 'fee', 'cost', 'charge', 'budget', 'quote', 'payment', 'pay', 'consultation', 'stage'],
  process: ['process', 'consultation', 'visit', 'brief', 'meeting', 'plan', 'work', 'start', 'prepare'],
  timing: ['time', 'timing', 'long', 'week', 'month', 'day', 'hour', 'open', 'reply', 'lead', 'deadline', 'take'],
  policies: ['policy', 'booking', 'cancel', 'refund', 'deposit', 'terms', 'change', 'pause', 'scope'],
  aftercare: ['after', 'handover', 'care', 'maintenance', 'snag', 'guarantee', 'finished', 'later'],
  general: ['studio', 'nottingham', 'john', 'own']
};

function keywords(text: string) {
  return [...new Set(text.toLowerCase().replaceAll(/[^a-z0-9£\s]/g, ' ').split(/\s+/)
    .filter((word) => word.length > 3 && !stopWords.has(word)))];
}

function score(text: string, keys: string[]) {
  const lower = text.toLowerCase();
  return keys.reduce((total, key) => total + (lower.includes(key) ? 1 : 0), 0);
}

function paragraphs(body: string) {
  return body.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
}

export function categoriseQuestion(question: string): QuestionCategory {
  const rules: [QuestionCategory, RegExp][] = [
    ['pricing', /\b(price|pricing|cost|charge|fee|budget|quote|payment|pay|instal?ment|deposit)\b/i],
    ['timing', /\b(how long|how soon|when|timeline|timescale|turnaround|lead time|duration|weeks?|months?|days?|hours?|open)\b/i],
    ['policies', /\b(policy|policies|cancel|cancellation|refund|terms|conditions|contract|insurance|guarantee)\b/i],
    ['aftercare', /\b(aftercare|after|handover|maintenance|care|snag|snagging|repair)\b/i],
    ['services', /\b(service|services|offer|design|room|home|house|commercial|styling|furniture|e-?design|project|work with)\b/i],
    ['process', /\b(process|next step|consultation|visit|meeting|brief|prepare|start|begin)\b/i]
  ];
  for (const [category, pattern] of rules) if (pattern.test(question)) return category;
  return 'general';
}

const excerpt = (text: string, max = 240) => {
  const clean = text.replaceAll(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};

/** A plain suggestion built only from approved studio text and past answers. */
export function suggestAnswer(
  question: string, category: QuestionCategory, knowledge: KnowledgeNote[], pastAnswers: PastAnswer[]
): AnswerDraft {
  const keys = [...new Set([...keywords(question), ...categoryTerms[category]])];
  const docs = knowledge.map((note) => {
    const ranked = paragraphs(note.body)
      .map((text) => ({ text, score: score(text, keys) }))
      .filter((part) => part.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
    return {
      id: note.id ?? null, title: note.title, kind: note.kind ?? null, revision: note.revision ?? null,
      parts: ranked, score: ranked.reduce((sum, part) => sum + part.score, 0)
    };
  }).filter((doc) => doc.parts.length > 0).sort((a, b) => b.score - a.score);

  const past = pastAnswers
    .map((answer) => {
      const questionScore = score(answer.question, keys);
      return { ...answer, questionScore, score: questionScore * 3 + score(answer.answer, keys) };
    })
    .filter((answer) => answer.questionScore >= 2 && answer.score >= 3)
    .sort((a, b) => b.score - a.score)[0];

  const sources: string[] = [];
  const parts: string[] = [];
  const evidence: AnswerSource[] = [];
  if (past) {
    parts.push(past.answer.trim());
    sources.push('a past answer');
    evidence.push({
      kind: 'past_answer', label: 'Earlier approved answer',
      detail: excerpt(past.answer), question: past.question, meta: 'Earlier approved answer'
    });
  }
  const usedDocs = docs.slice(0, 1);
  for (const doc of usedDocs) {
    const docText = doc.parts.map((part) => part.text).join(' ');
    parts.push(docText);
    sources.push(doc.title);
    const kindLabel = doc.kind && isDocumentKind(doc.kind) ? documentKinds[doc.kind] : null;
    evidence.push({
      kind: 'knowledge', label: doc.title, detail: excerpt(docText),
      documentId: doc.id ?? null,
      meta: [kindLabel, doc.revision ? `Version ${doc.revision}` : null].filter(Boolean).join(' · ') || 'Approved Knowledge'
    });
  }

  const knowledgeCovered = usedDocs.length > 0;
  if (!parts.length) {
    return {
      text: 'Thank you for your question. I want to give you an accurate answer, so I will check the details and come back to you.\n\nJohn',
      sources: [], matched: false, evidence: [], knowledgeCovered: false, knowledgeSources: [], pastSource: null
    };
  }

  return {
    text: `Thank you for your question.\n\n${parts.join('\n\n')}\n\nIf you would like more detail, just reply and we will help.\n\nJohn`.slice(0, 4000),
    sources, matched: true, evidence, knowledgeCovered,
    knowledgeSources: usedDocs.map((doc) => doc.title), pastSource: past?.question ?? null
  };
}

export function publicQuestionText(question: string) {
  return question.replaceAll(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi, '[email removed]').trim().slice(0, 1000);
}

export function containsEmail(text: string) {
  return /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i.test(text);
}

export interface QuestionNeed {
  key: 'wording' | 'privacy' | 'email' | 'knowledge';
  label: string;
  detail: string;
  tone: 'ok' | 'check' | 'info' | 'warn';
}

export interface QuestionChecklist {
  publicText: string;
  publicSafe: boolean;
  privacyBlocked: boolean;
  emailStripped: boolean;
  knowledgeGap: boolean;
  knowledgeUnavailable: boolean;
  hasEmail: boolean;
  nextStep: string;
  needs: QuestionNeed[];
}

/** What one waiting question needs before it can be published. */
export function questionCheck(
  question: Pick<StudioQuestion, 'question' | 'public_question' | 'asker_email'>,
  draft: Pick<AnswerDraft, 'matched' | 'knowledgeCovered'>,
  options: { publicText?: string; knowledgeUnavailable?: boolean } = {}
): QuestionChecklist {
  const publicText = options.publicText ?? question.public_question ?? publicQuestionText(question.question);
  const knowledgeUnavailable = Boolean(options.knowledgeUnavailable);
  const originalHasEmail = containsEmail(question.question);
  const publicHasEmail = containsEmail(publicText);
  const privacyBlocked = publicHasEmail;
  const emailStripped = originalHasEmail && !publicHasEmail;
  const hasEmail = Boolean(question.asker_email);
  const knowledgeGap = !draft.knowledgeCovered && !knowledgeUnavailable;
  const needs: QuestionNeed[] = [];

  if (draft.matched) {
    needs.push({ key: 'wording', label: 'Wording check', tone: 'check',
      detail: 'Read the suggested draft and change anything that is not right. It is a suggestion and has not been sent.' });
  } else if (knowledgeUnavailable) {
    needs.push({ key: 'wording', label: 'Write the wording', tone: 'warn',
      detail: 'Approved Knowledge could not be loaded, so no match can be confirmed. Write the answer in your own words.' });
  } else {
    needs.push({ key: 'wording', label: 'Write the wording', tone: 'warn',
      detail: 'No approved match yet. Write the answer in your own words before publishing.' });
  }

  if (privacyBlocked) {
    needs.push({ key: 'privacy', label: 'Privacy check failed', tone: 'warn',
      detail: 'The public question contains an email address. Remove it before publishing.' });
  } else if (emailStripped) {
    needs.push({ key: 'privacy', label: 'Privacy check', tone: 'check',
      detail: 'An email address was in the original question and has been removed from the public wording. Check it reads well.' });
  } else {
    needs.push({ key: 'privacy', label: 'Privacy check passed', tone: 'ok',
      detail: 'The public wording has no email address.' });
  }

  needs.push(hasEmail
    ? { key: 'email', label: 'Email reply', tone: 'info',
      detail: 'Optional. The exact answer can be queued to the customer when you approve.' }
    : { key: 'email', label: 'Public answer only', tone: 'info',
      detail: 'No email address is on record, so nothing will be emailed.' });

  if (knowledgeGap) {
    needs.push({ key: 'knowledge', label: 'Approved Knowledge gap', tone: 'warn',
      detail: 'No approved Knowledge document covers this question. Write the wording or ask Iris to draft a document.' });
  }

  let nextStep = hasEmail ? 'Check the draft, then approve to send and publish.' : 'Check the draft, then approve to publish.';
  if (privacyBlocked) nextStep = 'Remove the email address from the public question before publishing.';
  else if (emailStripped) nextStep = 'Check the public wording: an email address was removed from the original question.';
  else if (knowledgeUnavailable && !draft.matched) nextStep = 'Write the wording, or refresh to check approved Knowledge.';
  else if (knowledgeGap && !draft.matched) nextStep = 'Write the wording or ask Iris: approved Knowledge does not cover this yet.';
  else if (knowledgeGap) nextStep = 'Check the draft, then approve. Consider asking Iris to add a Knowledge document.';

  return { publicText, publicSafe: !publicHasEmail, privacyBlocked, emailStripped, knowledgeGap,
    knowledgeUnavailable, hasEmail, nextStep, needs };
}

export interface QuestionReplyView {
  status: QuestionReplyStatus;
  label: string;
  detail: string;
  nextStep: string;
  href: string | null;
}

/** Short reply state for cards and dialogs, with the one next step. */
export function replyStateView(
  question: Pick<StudioQuestion, 'asker_email' | 'reply_status' | 'reply_sent_at'>,
  today = londonToday(), preview = false
): QuestionReplyView {
  const status: QuestionReplyStatus = question.reply_status ?? (question.asker_email ? 'not_sent' : 'no_email');
  if (!question.asker_email || status === 'no_email') {
    return {
      status: 'no_email', label: 'No email address',
      detail: 'The answer is public only. No customer email address is on record.',
      nextStep: 'Share the public answer link if the customer asks.', href: null
    };
  }
  switch (status) {
    case 'queued':
      return {
        status, label: 'Email queued', detail: 'The reply is in the approved email queue, waiting for the worker.',
        nextStep: 'Nothing more to do. The worker will send it.', href: null
      };
    case 'sent':
      return {
        status, label: 'Email sent',
        detail: question.reply_sent_at
          ? `The reply was emailed to the customer (${questionDate(question.reply_sent_at, today)}).`
          : 'The reply was emailed to the customer.',
        nextStep: 'No follow-up is needed for this email.', href: null
      };
    case 'attention':
      return {
        status, label: 'Needs attention', detail: 'The email queue could not send this reply.',
        nextStep: 'Open the email queue on Today to check and retry it.',
        href: preview ? '/preview?filter=review#work-queue' : '/?filter=review#work-queue'
      };
    default:
      return {
        status: 'not_sent', label: 'Not emailed', detail: 'The answer is public. No customer email was queued.',
        nextStep: 'The answer is public only.', href: null
      };
  }
}

export interface QuestionEmailPreview {
  to: string | null;
  subject: string;
  body: string;
  ready: boolean;
  reason: string | null;
}

/** The exact client email the question function queues when the owner approves. */
export function questionEmailPreview(input: {
  question: Pick<StudioQuestion, 'asker_email'>;
  publicQuestion: string;
  answer: string;
  subject: string;
  send: boolean;
}): QuestionEmailPreview {
  const to = input.question.asker_email ? input.question.asker_email.trim().toLowerCase() : null;
  const subject = input.subject.trim();
  const body = input.answer.trim();
  const publicQuestion = input.publicQuestion.trim();
  if (!to) {
    return { to: null, subject, body, ready: false,
      reason: 'No email address is on record. Only the public answer will be published.' };
  }
  if (!input.send) {
    return { to, subject, body, ready: false,
      reason: 'Email is turned off for this answer. Only the public answer will be published.' };
  }
  if (!publicQuestion) {
    return { to, subject, body, ready: false, reason: 'Add the public question before publishing.' };
  }
  if (containsEmail(publicQuestion)) {
    return { to, subject, body, ready: false,
      reason: 'Remove the email address from the public question before publishing.' };
  }
  if (!body) {
    return { to, subject, body, ready: false, reason: 'Write the answer before sending the email.' };
  }
  if (!subject || subject.length > 160 || /[\u0000-\u001f\u007f]/.test(subject)) {
    return { to, subject, body, ready: false, reason: 'Add an email subject before sending the email.' };
  }
  return { to, subject, body, ready: true, reason: null };
}

/** The deep link for one published answer on the public help page. */
export function publicAnswerHref(id: string) {
  return `/answers#answer-${encodeURIComponent(id)}`;
}

export function questionDate(value: string, today = londonToday()) {
  const then = value.slice(0, 10);
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${then}T12:00:00Z`)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' })
    .format(new Date(`${then}T12:00:00Z`));
}

const londonMonth = (value: string | null | undefined) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? londonToday(date).slice(0, 7) : null;
};

export function answeredThisMonth(questions: StudioQuestion[], today = londonToday()) {
  const month = today.slice(0, 7);
  return questions.filter((question) => question.status === 'answered'
    && londonMonth(question.answered_at) === month).length;
}

export function emailedThisMonth(questions: StudioQuestion[], today = londonToday()) {
  const month = today.slice(0, 7);
  return questions.filter((question) => question.reply_status === 'sent'
    && londonMonth(question.reply_sent_at) === month).length;
}

export function groupAnswers(answers: PublicAnswer[]) {
  return (Object.keys(questionCategories) as QuestionCategory[])
    .map((category) => ({ category, label: questionCategories[category], items: answers.filter((answer) => answer.category === category) }))
    .filter((group) => group.items.length > 0);
}
