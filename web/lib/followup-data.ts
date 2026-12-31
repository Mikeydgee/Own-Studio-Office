import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { requireMember } from './access';
import { studioAuthConfigured } from './config';
import { demoFollowupSources } from './demo-followup-sources';
import { getEnquiryFollowupSources } from './enquiries';
import type { CompletedProject, EnquiryStatusRow, FollowupSources } from './followup-plan';
import { dueFollowups, followupColumns, heldClientMail } from './promise-inbox.ts';
import { latestQuoteDocuments } from './quote-document';
import { londonToday } from './growth';
import { systemClient } from './supabase';
import { sampleEnabled } from './web-security';
import type { AutomaticFollowup, Followup, FollowupReason } from './followups';

export function demoFollowupsEnabled() {
  return sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, studioAuthConfigured());
}

const demoStorePath = () => process.env.STUDIO_DEMO_FOLLOWUPS_FILE || '/tmp/studio-demo-followups.json';

const seedRow = (
  id: string, customer_name: string, customer_email: string | null, reason: FollowupReason,
  detail: string, due_on: string, extra: Partial<Followup> = {}
): Followup => ({
  id, customer_name, customer_email, reason, detail, due_on,
  status: 'open', source: 'manual', source_id: null,
  last_contact_on: null, snoozed_until: null, closed_on: null,
  created_at: `${due_on}T09:00:00Z`, updated_at: `${due_on}T09:00:00Z`, ...extra
});

const demoSeed = (): Followup[] => [
  seedRow('60000000-0000-4000-8000-000000000001', 'Alex Sample', 'alex@example.com', 'reply',
    'Asked whether the first consultation is charged, and what the fee includes.', '2026-12-09'),
  seedRow('60000000-0000-4000-8000-000000000002', 'Sam Sample', 'sam@example.com', 'check_in',
    'The kitchen and snug were finished in October. A short check-in keeps the relationship warm.', '2026-12-10'),
  seedRow('60000000-0000-4000-8000-000000000003', 'Mia Sample', null, 'quiet',
    'Asked about styling a holiday let, then stopped replying after the first message.', '2026-12-08'),
  seedRow('60000000-0000-4000-8000-000000000004', 'Chris Sample', 'chris@example.com', 'reply',
    'Sent revised drawings for the office refresh and is waiting for your comments.', '2026-12-11'),
  seedRow('60000000-0000-4000-8000-000000000005', 'Priya Sample', 'priya@example.com', 'check_in',
    'The garden room handover was six weeks ago. Ask how the room is settling in.', '2026-12-05'),
  seedRow('60000000-0000-4000-8000-000000000006', 'Jordan Sample', 'jordan@example.com', 'check_in',
    'The hallway refresh finished last month. A friendly check-in is due next week.', '2026-12-18', {
      created_at: '2026-12-08T09:00:00Z', updated_at: '2026-12-08T09:00:00Z'
    }),
  seedRow('60000000-0000-4000-8000-000000000007', 'Ruth Sample', null, 'reply',
    'Left a voicemail about a dining room. Follow up if there is no reply.', '2026-12-15', {
      created_at: '2026-12-09T09:00:00Z', updated_at: '2026-12-09T09:00:00Z'
    }),
  seedRow('60000000-0000-4000-8000-000000000008', 'Nadia Sample', 'nadia@example.com', 'reply',
    'Asked about lead times for made-to-measure curtains.', '2026-12-09', {
      status: 'contacted', last_contact_on: '2026-12-10', updated_at: '2026-12-10T15:20:00Z'
    }),
  seedRow('60000000-0000-4000-8000-000000000009', 'Tom Sample', 'tom@example.com', 'check_in',
    'Bathroom refresh finished in September. A thank-you note and check-in were sent.', '2026-12-04', {
      status: 'contacted', last_contact_on: '2026-12-08', updated_at: '2026-12-08T11:00:00Z'
    }),
  seedRow('60000000-0000-4000-8000-000000000010', 'Erin Sample', 'erin@example.com', 'quiet',
    'Asked about a rental styling quote, then went quiet. Try again after the holidays.', '2026-12-06', {
      status: 'snoozed', snoozed_until: '2026-12-20', updated_at: '2026-12-09T10:00:00Z'
    }),
  seedRow('60000000-0000-4000-8000-000000000011', 'Owen Sample', null, 'reply',
    'Asked about availability in January. He booked another studio, so the thread is closed.', '2026-12-01', {
      status: 'closed', closed_on: '2026-12-02', updated_at: '2026-12-02T16:00:00Z'
    })
];

interface DemoStore { followups: Followup[] }

let queue: Promise<unknown> = Promise.resolve();

function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.then(() => undefined, () => undefined);
  return next;
}

function normalizeFollowup(row: Partial<Followup>): Followup {
  const source = row.source === 'project' || row.source === 'enquiry' ? row.source : 'manual';
  const messageStatus = row.message_status === 'queued' || row.message_status === 'sent'
    || row.message_status === 'attention' ? row.message_status : 'none';
  return {
    ...(row as Followup), source, source_id: source === 'manual' ? null : row.source_id ?? null,
    message_status: messageStatus, message_sent_at: row.message_sent_at ?? null
  };
}

async function readStore(): Promise<DemoStore> {
  try {
    const parsed = JSON.parse(await readFile(/* turbopackIgnore: true */ demoStorePath(), 'utf8')) as { followups?: Partial<Followup>[] };
    if (Array.isArray(parsed.followups)) {
      return { followups: parsed.followups.map(normalizeFollowup) };
    }
  } catch {
    // Seed a fresh demo store on first use.
  }
  const seeded: DemoStore = { followups: demoSeed() };
  await writeStore(seeded);
  return seeded;
}

async function writeStore(store: DemoStore) {
  await mkdir(dirname(demoStorePath()), { recursive: true });
  await writeFile(/* turbopackIgnore: true */ demoStorePath(), JSON.stringify(store, null, 2));
}

export function loadDemoFollowups() {
  return serial(async () => (await readStore()).followups);
}

export function demoDueFollowupCount(today = londonToday()) {
  return serial(async () => (await readStore()).followups
    .filter((row) => row.status === 'open' && row.due_on <= today).length);
}

const mutateDemo = (change: (rows: Followup[]) => boolean) => serial(async () => {
  const store = await readStore();
  const changed = change(store.followups);
  if (changed) await writeStore(store);
  return changed;
});

export function contactDemoFollowup(id: string) {
  return mutateDemo((rows) => {
    const row = rows.find((item) => item.id === id && (item.status === 'open' || item.status === 'snoozed'));
    if (!row) return false;
    const now = new Date().toISOString();
    Object.assign(row, {
      status: 'contacted', last_contact_on: londonToday(), snoozed_until: null, closed_on: null, updated_at: now
    });
    return true;
  });
}

export function snoozeDemoFollowup(id: string, days: number) {
  return mutateDemo((rows) => {
    const row = rows.find((item) => item.id === id && (item.status === 'open' || item.status === 'snoozed'));
    if (!row) return false;
    const until = new Date(`${londonToday()}T12:00:00Z`);
    until.setUTCDate(until.getUTCDate() + days);
    Object.assign(row, {
      status: 'snoozed', snoozed_until: until.toISOString().slice(0, 10), closed_on: null,
      updated_at: new Date().toISOString()
    });
    return true;
  });
}

export function closeDemoFollowup(id: string) {
  return mutateDemo((rows) => {
    const row = rows.find((item) => item.id === id
      && (item.status === 'open' || item.status === 'snoozed' || item.status === 'contacted'));
    if (!row) return false;
    Object.assign(row, {
      status: 'closed', closed_on: londonToday(), snoozed_until: null, updated_at: new Date().toISOString()
    });
    return true;
  });
}

export function queueDemoFollowupMessage(id: string, recipient: string, subject: string, body: string) {
  return mutateDemo((rows) => {
    const row = rows.find((item) => item.id === id
      && (item.status === 'open' || item.status === 'snoozed' || item.status === 'contacted'));
    if (!row || !recipient.trim() || !subject.trim() || !body.trim()) return false;
    Object.assign(row, {
      status: 'contacted', last_contact_on: londonToday(), snoozed_until: null, closed_on: null,
      customer_email: row.customer_email ?? recipient.trim().toLowerCase(),
      message_status: 'queued', updated_at: new Date().toISOString()
    });
    return true;
  });
}

export interface FollowupBoard {
  rows: Followup[];
  unavailable: boolean;
  dueTotal?: number | null;
  heldMail?: number | null;
}

export interface FollowupRepository {
  path: string;
  load(duePage?: number): Promise<FollowupBoard>;
  loadSources(): Promise<FollowupSources>;
  addAutomatic(rows: AutomaticFollowup[]): Promise<number>;
  updateAutomatic(id: string, fields: { detail: string; due_on: string }): Promise<boolean>;
  contact(id: string): Promise<boolean>;
  snooze(id: string, days: number): Promise<boolean>;
  close(id: string): Promise<boolean>;
  queueMessage(id: string, recipient: string, subject: string, body: string): Promise<boolean>;
}

function demoRepository(): FollowupRepository {
  return {
    path: '/preview?view=follow-ups',
    async load() {
      const rows = await loadDemoFollowups();
      const sources = demoFollowupSources(londonToday());
      const emails = new Map(sources.enquiries.flatMap((row) => row.email ? [[row.id, row.email] as const] : []));
      return {
        rows: rows.map((row) => row.source === 'enquiry' && !row.customer_email && row.source_id
          ? { ...row, customer_email: emails.get(row.source_id) ?? null } : row),
        unavailable: false
      };
    },
    async loadSources() {
      return demoFollowupSources(londonToday());
    },
    async addAutomatic(rows) {
      let added = 0;
      await mutateDemo((existing) => {
        const now = new Date().toISOString();
        for (const row of rows) {
          if (existing.some((item) => item.source === row.source
            && item.source_id === row.source_id && item.reason === row.reason)) continue;
          existing.push({
            ...row, id: randomUUID(), status: 'open',
            last_contact_on: null, snoozed_until: null, closed_on: null,
            created_at: now, updated_at: now
          });
          added += 1;
        }
        return added > 0;
      });
      return added;
    },
    async updateAutomatic(id, fields) {
      let changed = false;
      await mutateDemo((rows) => {
        const row = rows.find((item) => item.id === id && item.status === 'open' && item.source !== 'manual');
        if (!row) return false;
        Object.assign(row, { detail: fields.detail, due_on: fields.due_on, updated_at: new Date().toISOString() });
        changed = true;
        return true;
      });
      return changed;
    },
    contact: contactDemoFollowup,
    snooze: snoozeDemoFollowup,
    close: closeDemoFollowup,
    queueMessage: queueDemoFollowupMessage
  };
}

function supabaseRepository(db: SupabaseClient, strict = false): FollowupRepository {
  return {
    path: '/follow-ups',
    async load(duePage) {
      const today = londonToday();
      const [dueOrActive, upcoming, snoozed, activity, archive, pending, heldMail, enquiries] = await Promise.all([
        duePage ? dueFollowups(db, today, duePage)
          : db.from('studio_followups').select(followupColumns).in('status', ['open', 'snoozed'])
            .order('due_on').order('id').limit(300),
        duePage ? db.from('studio_followups').select(followupColumns)
          .eq('status', 'open').gt('due_on', today).order('due_on').order('id').limit(25) : null,
        duePage ? db.from('studio_followups').select(followupColumns)
          .eq('status', 'snoozed').order('snoozed_until').order('id').limit(25) : null,
        db.from('studio_followups').select(followupColumns)
          .eq('status', 'contacted').order('updated_at', { ascending: false }).order('id').limit(30),
        db.from('studio_followups').select(followupColumns)
          .eq('status', 'closed').order('closed_on', { ascending: false }).order('id').limit(50),
        duePage ? db.from('studio_followups').select(followupColumns)
          .neq('status', 'closed').in('message_status', ['queued', 'attention']).is('message_sent_at', null)
          .order('updated_at', { ascending: false }).order('id').limit(30) : null,
        duePage ? heldClientMail(db) : undefined,
        getEnquiryFollowupSources(strict)
      ]);
      const reads = [dueOrActive, upcoming, snoozed, activity, archive, pending];
      const byId = new Map(reads.flatMap(result => ((result?.data ?? []) as Followup[]).map(row => [row.id, row] as const)));
      const emails = new Map(enquiries.flatMap((row) => row.email ? [[row.id, row.email] as const] : []));
      const rows = [...byId.values()].map((row) =>
        row.source === 'enquiry' && !row.customer_email && row.source_id
          ? { ...row, customer_email: emails.get(row.source_id) ?? null } : row);
      return { rows, unavailable: reads.some(result => Boolean(result?.error)),
        dueTotal: duePage ? dueOrActive.count : undefined, heldMail };
    },
    async loadSources() {
      const [projects, pipeline, documents, enquiries] = await Promise.all([
        db.from('studio_projects').select('id,title,client_name,location,completed_on')
          .eq('status', 'completed').not('completed_on', 'is', null)
          .is('completion_handover_revision', null).limit(200),
        db.from('studio_enquiries').select('enquiry_id,status,status_changed_at,quote_pence,quote_sent_on').limit(1000),
        db.from('studio_quote_documents').select('enquiry_id,version,valid_until,status,total_pence')
          .in('status', ['queued', 'sent'])
          .order('version', { ascending: false }).limit(1000),
        getEnquiryFollowupSources(strict)
      ]);
      if (strict && (projects.error || pipeline.error || documents.error)) throw new Error('Follow-up sources unavailable');
      const latest = latestQuoteDocuments((documents.data ?? []) as {
        enquiry_id: string; version: number; valid_until: string; total_pence: number;
      }[]);
      const rows = ((pipeline.data ?? []) as EnquiryStatusRow[]).map((row) => {
        const document = latest.get(row.enquiry_id);
        return document
          ? {
            ...row, quote_version: document.version, quote_valid_until: document.valid_until,
            quote_total_pence: document.total_pence
          }
          : row;
      });
      return {
        projects: (projects.data ?? []) as CompletedProject[],
        pipeline: rows,
        enquiries
      };
    },
    async addAutomatic(rows) {
      // Automatic entries are generated on the server. The follow-up table only
      // grants select to signed-in staff, so the insert uses the service client.
      const service = systemClient();
      let added = 0;
      for (const row of rows) {
        const { error } = await service.from('studio_followups').insert(row);
        if (!error) added += 1;
        else if (error.code !== '23505') throw new Error('Automatic follow-up could not be saved');
      }
      return added;
    },
    async updateAutomatic(id, fields) {
      // The nudge is automatic, so the update uses the service client. The
      // open/automatic filters make a dismissed entry impossible to reopen.
      const service = systemClient();
      const { data, error } = await service.from('studio_followups')
        .update({ detail: fields.detail, due_on: fields.due_on })
        .eq('id', id).eq('status', 'open').eq('source', 'enquiry').eq('reason', 'quiet')
        .select('id').maybeSingle();
      if (strict && error) throw new Error('Automatic follow-up could not be updated');
      return !error && Boolean(data);
    },
    async contact(id) {
      const { data, error } = await db.rpc('studio_contact_followup', { f: id });
      return !error && data === true;
    },
    async snooze(id, days) {
      const { data, error } = await db.rpc('studio_snooze_followup', { f: id, f_days: days });
      return !error && data === true;
    },
    async close(id) {
      const { data, error } = await db.rpc('studio_close_followup', { f: id });
      return !error && data === true;
    },
    async queueMessage(id, recipient, subject, body) {
      const { data, error } = await db.rpc('studio_queue_followup_message', {
        f: id, f_recipient: recipient, f_subject: subject, f_body: body
      });
      return !error && data === true;
    }
  };
}

export async function getFollowupRepository(): Promise<FollowupRepository> {
  if (demoFollowupsEnabled()) return demoRepository();
  const { db, owner } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  return supabaseRepository(db);
}

/** The scheduled run has no signed-in owner. It uses the service client only. */
export function systemFollowupRepository() {
  return supabaseRepository(systemClient(), true);
}
