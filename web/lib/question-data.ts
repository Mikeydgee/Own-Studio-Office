import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { studioAuthConfigured, workerConfigured } from './config';
import { sampleEnabled } from './web-security';
import { systemClient } from './supabase';
import { londonToday } from './growth';
import {
  publicQuestionText, type KnowledgeNote, type PublicAnswer, type QuestionSource, type StudioQuestion
} from './questions';

export function demoQuestionsEnabled() {
  return sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, studioAuthConfigured());
}

const demoStorePath = () => process.env.STUDIO_DEMO_QUESTIONS_FILE || '/tmp/studio-demo-questions.json';

const demoFacts: KnowledgeNote[] = [
  { id: 'demo-knowledge-services', kind: 'guide', revision: 1, title: 'Services and scope', body: 'Own. Interior Design is a studio in Nottingham. We design homes, retail spaces and hospitality interiors. Services include full interior design, eDesign, styling, furniture sourcing and project supervision.\n\nWe start with the pieces you want to keep. The design can mix existing furniture with new pieces. If a piece does not suit the room, we will say so clearly.' },
  { id: 'demo-knowledge-fees', kind: 'terms', revision: 1, title: 'Fees and payment', body: 'The first consultation is paid. We confirm the fee in writing before the meeting. A design fee covers the concept, drawings and specifications.\n\nFurniture, joinery and building work are separate. The design fee is paid in stages.' },
  { id: 'demo-knowledge-timing', kind: 'process', revision: 1, title: 'Response times and timings', body: 'We reply to new enquiries within two working days. An eDesign room takes two to three weeks after the brief and payment are complete.\n\nFull projects run for several months, depending on the scope and suppliers.' },
  { id: 'demo-knowledge-booking', kind: 'policy', revision: 1, title: 'Booking and changes', body: 'Consultation fees are non-refundable. We can pause a project by agreement. Any change to the agreed scope is priced before work continues.' },
  { id: 'demo-knowledge-aftercare', kind: 'process', revision: 1, title: 'After handover', body: 'At handover we give you a care note for finishes and materials. We review snags before final sign-off. We can help with later additions.' },
  { id: 'demo-knowledge-studio', kind: 'guide', revision: 1, title: 'About the studio', body: 'Own. Interior Design is led by John Neal and works across Nottingham and the East Midlands. We travel for the right project.' }
];

const answered = (id: string, question: string, category: StudioQuestion['category'], answer: string, date: string): StudioQuestion => ({
  id, question, public_question: question, asker_name: null, asker_email: null, source: 'website',
  category, status: 'answered', answer, answered_at: date, created_at: date, updated_at: date
});

const demoSeed = (): StudioQuestion[] => [
  {
    id: '50000000-0000-4000-8000-000000000001', question: 'Do you charge for the first consultation?',
    public_question: null, asker_name: 'Alex Sample', asker_email: 'alex@example.com', source: 'email',
    category: 'pricing', status: 'waiting', answer: null, answered_at: null,
    created_at: '2026-12-09T09:20:00Z', updated_at: '2026-12-09T09:20:00Z'
  },
  {
    id: '50000000-0000-4000-8000-000000000002', question: 'How long does an eDesign room take?',
    public_question: null, asker_name: 'Sam Sample', asker_email: 'sam@example.com', source: 'website',
    category: 'timing', status: 'waiting', answer: null, answered_at: null,
    created_at: '2026-12-10T14:05:00Z', updated_at: '2026-12-10T14:05:00Z'
  },
  {
    id: '50000000-0000-4000-8000-000000000003', question: 'Can you work with furniture we already own?',
    public_question: null, asker_name: 'Mia Sample', asker_email: null, source: 'phone',
    category: 'services', status: 'waiting', answer: null, answered_at: null,
    created_at: '2026-12-11T08:40:00Z', updated_at: '2026-12-11T08:40:00Z'
  },
  answered('50000000-0000-4000-8000-000000000004', 'Do you work outside Nottingham?', 'services',
    'Yes. The studio works across Nottingham and the East Midlands, and we travel for the right project. Travel is agreed before work starts.',
    '2026-12-06T11:00:00Z'),
  answered('50000000-0000-4000-8000-000000000005', 'What happens after the design is finished?', 'aftercare',
    'At handover we provide a care note for finishes and materials. We review snags before final sign-off and can help with later additions.',
    '2026-12-04T16:30:00Z'),
  answered('50000000-0000-4000-8000-000000000006', 'Can I pay in stages?', 'pricing',
    'Yes. The design fee is paid in stages. Furniture, joinery and building work are separate and are confirmed in writing before you commit.',
    '2026-12-02T10:15:00Z'),
  answered('50000000-0000-4000-8000-000000000007', 'How do I prepare for the first visit?', 'process',
    'Send photos, a floor plan if you have one, and a short note about how you want to use the room. Think about what you want to keep.',
    '2026-11-28T09:00:00Z'),
  answered('50000000-0000-4000-8000-000000000008', 'Do you take on small projects?', 'services',
    'Yes. A single room or a focused refresh is welcome. The same process applies, scaled to the work.',
    '2026-11-24T13:45:00Z'),
  {
    id: '50000000-0000-4000-8000-000000000009', question: 'Can you recommend a builder?',
    public_question: null, asker_name: 'Chris Sample', asker_email: null, source: 'in_person',
    category: 'general', status: 'skipped', answer: null, answered_at: null,
    created_at: '2026-11-20T10:00:00Z', updated_at: '2026-11-20T10:00:00Z'
  }
];

interface DemoStore { questions: StudioQuestion[] }

let queue: Promise<unknown> = Promise.resolve();

function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.then(() => undefined, () => undefined);
  return next;
}

async function readStore(): Promise<DemoStore> {
  try {
    const parsed = JSON.parse(await readFile(/* turbopackIgnore: true */ demoStorePath(), 'utf8')) as DemoStore;
    if (Array.isArray(parsed.questions)) return parsed;
  } catch {
    // Seed a fresh demo store on first use.
  }
  const seeded: DemoStore = { questions: demoSeed() };
  await writeStore(seeded);
  return seeded;
}

async function writeStore(store: DemoStore) {
  await mkdir(dirname(demoStorePath()), { recursive: true });
  await writeFile(/* turbopackIgnore: true */ demoStorePath(), JSON.stringify(store, null, 2));
}

export function loadDemoQuestions() {
  return serial(async () => (await readStore()).questions);
}

export function demoWaitingCount() {
  return serial(async () => (await readStore()).questions.filter((question) => question.status === 'waiting').length);
}

const mutateDemo = (change: (questions: StudioQuestion[]) => boolean) => serial(async () => {
  const store = await readStore();
  const changed = change(store.questions);
  if (changed) await writeStore(store);
  return changed;
});

export function addDemoQuestion(input: {
  question: string; asker_name: string | null; asker_email: string | null;
  source: QuestionSource; category: StudioQuestion['category'];
}) {
  return mutateDemo((questions) => {
    const now = new Date().toISOString();
    questions.unshift({
      id: randomUUID(), question: input.question, public_question: null,
      asker_name: input.asker_name, asker_email: input.asker_email, source: input.source,
      category: input.category, status: 'waiting', answer: null, answered_at: null,
      created_at: now, updated_at: now
    });
    return true;
  });
}

export function answerDemoQuestion(
  id: string, answer: string, publicQuestion: string,
  reply: { send: boolean; subject: string } = { send: false, subject: '' }
): Promise<'queued' | 'no_email' | 'published' | null> {
  let result: 'queued' | 'no_email' | 'published' | null = null;
  return mutateDemo((questions) => {
    const question = questions.find((row) => row.id === id && row.status === 'waiting');
    if (!question) return false;
    const now = new Date().toISOString();
    const send = reply.send && Boolean(question.asker_email);
    result = send ? 'queued' : reply.send ? 'no_email' : 'published';
    Object.assign(question, {
      status: 'answered', answer, public_question: publicQuestion, answered_at: now, updated_at: now,
      reply_status: result, reply_sent_at: null
    });
    return true;
  }).then((changed) => changed ? result : null);
}

export function skipDemoQuestion(id: string) {
  return mutateDemo((questions) => {
    const question = questions.find((row) => row.id === id && row.status === 'waiting');
    if (!question) return false;
    question.status = 'skipped';
    question.updated_at = new Date().toISOString();
    return true;
  });
}

export interface QuestionBoard {
  questions: StudioQuestion[];
  unavailable: boolean;
}

export async function loadQuestionBoard(db: SupabaseClient | null): Promise<QuestionBoard> {
  if (demoQuestionsEnabled()) return { questions: await loadDemoQuestions(), unavailable: false };
  if (!db) return { questions: [], unavailable: false };
  const { data, error } = await db.from('studio_questions')
    .select('id,question,public_question,asker_name,asker_email,source,category,status,answer,answered_at,reply_status,reply_sent_at,created_at,updated_at')
    .order('created_at', { ascending: false }).limit(200);
  return { questions: (data ?? []) as StudioQuestion[], unavailable: Boolean(error) };
}

export interface DraftKnowledge {
  notes: KnowledgeNote[];
  unavailable: boolean;
}

/** Approved Knowledge with its document id, kind and version for provenance. */
export async function loadDraftKnowledgeState(db: SupabaseClient | null): Promise<DraftKnowledge> {
  if (demoQuestionsEnabled()) return { notes: demoFacts, unavailable: false };
  if (!db) return { notes: [], unavailable: false };
  const { data, error } = await db.rpc('studio_search_documents', { term: '' });
  const notes = ((data ?? []) as {
    id?: string | null; title: string; kind?: string | null; revision?: number | null; body: string;
  }[]).map((row) => ({
    id: row.id ?? null, title: row.title, kind: row.kind ?? null, revision: row.revision ?? null, body: row.body
  }));
  return { notes, unavailable: Boolean(error) };
}

export async function loadDraftKnowledge(db: SupabaseClient | null) {
  return (await loadDraftKnowledgeState(db)).notes;
}

function toPublic(row: StudioQuestion): PublicAnswer {
  const answeredOn = row.answered_at
    ? londonToday(new Date(row.answered_at))
    : londonToday();
  return {
    id: row.id,
    question: row.public_question || publicQuestionText(row.question),
    answer: row.answer ?? '',
    category: row.category,
    answered_on: answeredOn
  };
}

export interface PublicAnswerResult {
  answers: PublicAnswer[];
  unavailable: boolean;
}

export async function loadPublicAnswers(term: string, category: string): Promise<PublicAnswerResult> {
  if (demoQuestionsEnabled()) {
    const rows = await loadDemoQuestions();
    const search = term.trim().toLowerCase();
    const answers = rows.filter((row) => row.status === 'answered' && row.answer)
      .map(toPublic)
      .filter((row) => (!category || row.category === category)
        && (!search || `${row.question} ${row.answer}`.toLowerCase().includes(search)));
    return { answers, unavailable: false };
  }
  if (!workerConfigured()) return { answers: [], unavailable: false };
  const { data, error } = await systemClient().rpc('studio_public_questions', {
    term, category_filter: category
  });
  return { answers: (data ?? []) as PublicAnswer[], unavailable: Boolean(error) };
}
