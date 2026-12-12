import { requireMember } from '../../lib/access';
import { customerHref } from '../../lib/customer';
import { getEnquiries } from '../../lib/enquiries';
import { followupReasons } from '../../lib/followups';
import { formatPounds, growthChannels } from '../../lib/growth';
import { documentKinds } from '../../lib/knowledge';
import { stages } from '../../lib/project';
import { questionCategories, questionStatuses } from '../../lib/questions';
import { buildSearchGroups, type SearchResult } from '../../lib/search';
import { team } from '../../lib/studio';
import { Shell } from '../shell';
import { SearchView } from './view';

export const dynamic = 'force-dynamic';

interface TaskRow {
  id: string; title: string; detail: string; lane: string; agent: string; status: string; created_at: string;
}
interface ProjectRow {
  id: string; title: string; project_type: string; location: string | null;
  current_stage: number; updated_at: string;
}
interface QuestionRow {
  id: string; question: string; category: keyof typeof questionCategories;
  status: keyof typeof questionStatuses; created_at: string;
}
interface FollowupRow {
  id: string; customer_name: string; reason: keyof typeof followupReasons;
  detail: string; status: string; due_on: string; updated_at: string;
}
interface LeadRow {
  id: string; name: string; channel: keyof typeof growthChannels; stage: string;
  value_pence: number | null; next_step: string | null; updated_at: string;
}
interface DocumentRow {
  id: string; title: string; kind: keyof typeof documentKinds; status: string; updated_at: string;
}
interface TemplateRow { id: string; name: string; use_case: string; status: string; updated_at: string }
interface FileRow { id: string; name: string; media_type: string; bytes: number }
interface NoteRow {
  id: string; body: string; project_id: string | null;
  customer_name: string | null; customer_email: string | null; created_at: string;
}
interface QuoteRow {
  id: string; enquiry_id: string; version: number; total_pence: number; sent_on: string; status: string;
}

const taskStatuses: Record<string, string> = {
  queued: 'In queue', running: 'In progress', review: 'Needs review',
  done: 'Complete', failed: 'Check needed'
};

const leadStages: Record<string, string> = {
  new: 'New lead', scoping: 'Scoping', proposal: 'Proposal sent', won: 'Won', lost: 'Lost'
};

const quoteStatuses: Record<string, string> = {
  draft: 'Not sent', queued: 'Queued to send', sent: 'Sent', attention: 'Check the send'
};

const followupAnchor = (status: string) =>
  status === 'contacted' ? '#contacted' : status === 'snoozed' ? '#snoozed'
    : status === 'closed' ? '#closed' : '#due';

const empty = <T,>() => Promise.resolve({ data: [] as T[], error: null });

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { db, owner } = await requireMember();
  const params = await searchParams;
  const query = String(params.q ?? '').trim().slice(0, 80);
  const preview = false;

  if (!query) {
    return <Shell active="search" owner={owner}>
      <SearchView groups={[]} query="" owner={owner} />
    </Shell>;
  }

  const [tasks, projects, enquiries, questions, followups, leads, documents, templates, files, notes, quotes] = await Promise.all([
    db.from('studio_tasks').select('id,title,detail,lane,agent,status,created_at')
      .order('created_at', { ascending: false }).limit(200),
    db.from('studio_projects').select('id,title,project_type,location,current_stage,updated_at')
      .order('updated_at', { ascending: false }).limit(200),
    getEnquiries().catch(() => []),
    owner ? db.from('studio_questions').select('id,question,category,status,created_at')
      .order('created_at', { ascending: false }).limit(200) : empty<QuestionRow>(),
    owner ? db.from('studio_followups').select('id,customer_name,reason,detail,status,due_on,updated_at')
      .order('due_on', { ascending: false }).limit(200) : empty<FollowupRow>(),
    owner ? db.from('studio_opportunities').select('id,name,channel,stage,value_pence,next_step,updated_at')
      .order('updated_at', { ascending: false }).limit(200) : empty<LeadRow>(),
    db.from('studio_documents').select('id,title,kind,status,updated_at')
      .order('updated_at', { ascending: false }).limit(200),
    db.from('studio_email_templates').select('id,name,use_case,status,updated_at')
      .order('updated_at', { ascending: false }).limit(200),
    db.from('studio_files').select('id,name,media_type,bytes')
      .gt('expires_at', new Date().toISOString()).order('expires_at', { ascending: false }).limit(200),
    db.from('studio_notes').select('id,body,project_id,customer_name,customer_email,created_at')
      .order('created_at', { ascending: false }).limit(200),
    owner ? db.from('studio_quote_documents')
      .select('id,enquiry_id,version,total_pence,sent_on,status')
      .order('created_at', { ascending: false }).limit(200) : empty<QuoteRow>()
  ]);

  const enquiryRows = enquiries;
  const enquiryName = new Map(enquiryRows.map((row) => [row.id, row.contact_name || 'Website enquiry']));
  const seenCustomers = new Set<string>();
  const customers = enquiryRows.filter((row) => {
    const key = (row.email ?? '').toLowerCase() || (row.contact_name ?? '').toLowerCase();
    if (!key || seenCustomers.has(key)) return false;
    seenCustomers.add(key);
    return true;
  });

  const results: SearchResult[] = [
    ...((tasks.data ?? []) as TaskRow[]).map((row) => ({
      id: `task-${row.id}`, kind: 'task' as const, title: row.title,
      detail: [row.lane, team[row.agent as keyof typeof team]?.name, taskStatuses[row.status]]
        .filter(Boolean).join(' · ') + ` · ${row.detail.slice(0, 100)}`,
      at: row.created_at, href: `/?task=${row.id}#review`
    })),
    ...((projects.data ?? []) as ProjectRow[]).map((row) => ({
      id: `project-${row.id}`, kind: 'project' as const, title: row.title,
      detail: [row.project_type, row.location || 'Location to confirm', stages[row.current_stage]?.[0]]
        .filter(Boolean).join(' · '),
      at: row.updated_at, href: `/projects/${row.id}`
    })),
    ...enquiryRows.map((row) => ({
      id: `enquiry-${row.id}`, kind: 'enquiry' as const,
      title: row.contact_name || 'Website enquiry',
      detail: [row.reference, row.enquiry_type, row.status].filter(Boolean).join(' · '),
      at: row.received_at, href: `/enquiries?enquiry=${encodeURIComponent(row.id)}#enquiry-detail`
    })),
    ...customers.map((row) => ({
      id: `customer-${row.id}`, kind: 'customer' as const, title: row.contact_name || 'Website customer',
      detail: [row.email, row.reference, row.enquiry_type].filter(Boolean).join(' · '),
      at: row.received_at, href: customerHref(row.contact_name ?? '', row.email ?? null, preview)
    })),
    ...((questions.data ?? []) as QuestionRow[]).map((row) => ({
      id: `question-${row.id}`, kind: 'question' as const, title: row.question,
      detail: `${questionStatuses[row.status]} · ${questionCategories[row.category]}`,
      at: row.created_at, href: row.status === 'waiting' ? '/questions#waiting' : '/questions#answered'
    })),
    ...((followups.data ?? []) as FollowupRow[]).map((row) => ({
      id: `followup-${row.id}`, kind: 'followup' as const,
      title: `${row.customer_name} · ${followupReasons[row.reason]}`,
      detail: row.detail, at: row.updated_at, href: `/follow-ups${followupAnchor(row.status)}`
    })),
    ...((quotes.data ?? []) as QuoteRow[]).map((row) => ({
      id: `quote-${row.id}`, kind: 'quote' as const,
      title: `${enquiryName.get(row.enquiry_id) ?? 'Quote'} · version ${row.version}`,
      detail: [formatPounds(row.total_pence), `sent ${row.sent_on}`, quoteStatuses[row.status]]
        .filter(Boolean).join(' · '),
      at: row.sent_on, href: `/enquiries?enquiry=${encodeURIComponent(row.enquiry_id)}#quote-documents`
    })),
    ...((notes.data ?? []) as NoteRow[]).map((row) => ({
      id: `note-${row.id}`, kind: 'note' as const, title: row.customer_name || 'Studio note',
      detail: row.body.slice(0, 140), at: row.created_at,
      href: row.project_id ? `/projects/${row.project_id}#notes`
        : row.customer_name || row.customer_email
          ? customerHref(row.customer_name ?? '', row.customer_email ?? null, preview)
          : '/customers'
    })),
    ...((documents.data ?? []) as DocumentRow[]).map((row) => ({
      id: `document-${row.id}`, kind: 'document' as const, title: row.title,
      detail: `${documentKinds[row.kind] ?? row.kind} · ${row.status === 'approved' ? 'Approved' : 'Needs review'}`,
      at: row.updated_at, href: '/knowledge'
    })),
    ...((templates.data ?? []) as TemplateRow[]).map((row) => ({
      id: `template-${row.id}`, kind: 'template' as const, title: row.name,
      detail: [row.use_case, row.status === 'approved' ? 'Approved' : 'Needs review'].filter(Boolean).join(' · '),
      at: row.updated_at, href: '/templates'
    })),
    ...((files.data ?? []) as FileRow[]).map((row) => ({
      id: `file-${row.id}`, kind: 'file' as const, title: row.name,
      detail: [row.media_type, `${Math.max(1, Math.ceil(row.bytes / 1024))} KB`].join(' · '),
      at: null, href: `/api/files/${row.id}`
    })),
    ...((leads.data ?? []) as LeadRow[]).map((row) => ({
      id: `lead-${row.id}`, kind: 'lead' as const, title: row.name,
      detail: [leadStages[row.stage], formatPounds(row.value_pence), growthChannels[row.channel], row.next_step]
        .filter(Boolean).join(' · '),
      at: row.updated_at, href: '/growth#pipeline'
    }))
  ];

  const groups = buildSearchGroups(results, query, owner);

  return <Shell active="search" owner={owner}>
    <SearchView groups={groups} query={query} owner={owner}
      unavailable={Boolean(tasks.error || projects.error || questions.error || followups.error || leads.error
        || documents.error || templates.error || files.error || notes.error || quotes.error)} />
  </Shell>;
}
