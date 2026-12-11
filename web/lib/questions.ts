import { londonToday } from './growth.ts';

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
  title: string;
  body: string;
}

export interface PastAnswer {
  question: string;
  answer: string;
}

export interface AnswerDraft {
  text: string;
  sources: string[];
  matched: boolean;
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
    return { title: note.title, parts: ranked, score: ranked.reduce((sum, part) => sum + part.score, 0) };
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
  if (past) {
    parts.push(past.answer.trim());
    sources.push('a past answer');
  }
  for (const doc of docs.slice(0, 1)) {
    parts.push(doc.parts.map((part) => part.text).join(' '));
    sources.push(doc.title);
  }

  if (!parts.length) {
    return {
      text: 'Thank you for your question. I want to give you an accurate answer, so I will check the details and come back to you.\n\nJohn',
      sources: [], matched: false
    };
  }

  return {
    text: `Thank you for your question.\n\n${parts.join('\n\n')}\n\nIf you would like more detail, just reply and we will help.\n\nJohn`.slice(0, 4000),
    sources, matched: true
  };
}

export function publicQuestionText(question: string) {
  return question.replaceAll(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi, '[email removed]').trim().slice(0, 1000);
}

export function containsEmail(text: string) {
  return /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i.test(text);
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

export function answeredThisMonth(questions: StudioQuestion[], today = londonToday()) {
  return questions.filter((question) => question.status === 'answered'
    && question.answered_at?.slice(0, 7) === today.slice(0, 7)).length;
}

export function emailedThisMonth(questions: StudioQuestion[], today = londonToday()) {
  return questions.filter((question) => question.reply_status === 'sent'
    && question.reply_sent_at?.slice(0, 7) === today.slice(0, 7)).length;
}

export function groupAnswers(answers: PublicAnswer[]) {
  return (Object.keys(questionCategories) as QuestionCategory[])
    .map((category) => ({ category, label: questionCategories[category], items: answers.filter((answer) => answer.category === category) }))
    .filter((group) => group.items.length > 0);
}
