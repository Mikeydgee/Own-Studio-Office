import { requireMember } from '../../lib/access';
import { customerHref } from '../../lib/customer';
import { searchEnquiries } from '../../lib/enquiries';
import { followupReasons } from '../../lib/followups';
import { formatPounds, growthChannels } from '../../lib/growth';
import { documentKinds } from '../../lib/knowledge';
import { stages } from '../../lib/project';
import { questionCategories, questionStatuses } from '../../lib/questions';
import { buildSearchGroups, type SearchResult } from '../../lib/search';
import { team, type EnquirySummary } from '../../lib/studio';
import { scopeAllows, searchScope, searchRecordTarget, textSearchFilters } from '../../lib/search-target';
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
  id: string; title: string; kind: keyof typeof documentKinds; status: string; updated_at: string; version: number;
  studio_document_revisions?: { revision: number }[];
}
interface TemplateRow {
  id: string; name: string; use_case: string; status: string; updated_at: string; version: number;
  studio_email_template_revisions?: { revision: number }[];
}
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

const empty = <T,>() => Promise.resolve({ data: [] as T[], error: null });

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string; kind?: string }> }) {
  const { db, owner, uid } = await requireMember();
  const params = await searchParams;
  const query = String(params.q ?? '').trim().slice(0, 80);
  const preview = false;
  const scope = searchScope(params.kind, owner);
  const wants = (kind: SearchResult['kind']) => scopeAllows(scope, kind);
  const text = (...fields: string[]) => textSearchFilters(query, fields);
  const revQuery = /^\s*(?:revision|version)\s+([1-9]\d{0,8})\s*$/i.exec(query)?.[1];

  if (!query) {
    return <Shell active="search" owner={owner}>
      <SearchView groups={[]} query="" owner={owner} scope={scope} viewer={uid} />
    </Shell>;
  }

  const enquirySearch = (wants('enquiry') || (owner && (wants('customer') || wants('quote'))))
    ? searchEnquiries(query).then(data => ({ data, error: false })).catch(() => ({ data: [] as EnquirySummary[], error: true }))
    : Promise.resolve({ data: [] as EnquirySummary[], error: false });
  const documentsHistory = db.from('studio_document_revisions')
    .select('document_id,revision,change_note,submitted_at,status, studio_documents(title)');
  const templateHistory = db.from('studio_email_template_revisions')
    .select('template_id,revision,subject,change_note,submitted_at,status, studio_email_templates(name)');
  let noteQuery = db.from('studio_notes').select('id,body,project_id,customer_name,customer_email,created_at');
  if (!owner) noteQuery = noteQuery.not('project_id', 'is', null);
  const [tasks, projects, enquiries, questions, followups, leads, documents, templates, files, notes, olderDocuments, olderTemplates] = await Promise.all([
    wants('task') ? db.from('studio_tasks').select('id,title,detail,lane,agent,status,created_at')
      .or(text('title','detail','lane','status')).order('created_at', { ascending: false }).limit(50) : empty<TaskRow>(),
    wants('project') ? db.from('studio_projects').select('id,title,project_type,location,current_stage,updated_at')
      .or(text('title','project_type','location')).order('updated_at', { ascending: false }).limit(50) : empty<ProjectRow>(),
    enquirySearch,
    owner && wants('question') ? db.from('studio_questions').select('id,question,category,status,created_at,answer')
      .or(text('question','category','status','answer')).order('created_at', { ascending: false }).limit(50) : empty<QuestionRow>(),
    owner && wants('followup') ? db.from('studio_followups').select('id,customer_name,reason,detail,status,due_on,updated_at')
      .or(text('customer_name','detail','reason','status')).order('due_on', { ascending: false }).limit(50) : empty<FollowupRow>(),
    owner && wants('lead') ? db.from('studio_opportunities').select('id,name,channel,stage,value_pence,next_step,updated_at')
      .or(text('name','next_step','stage')).order('updated_at', { ascending: false }).limit(50) : empty<LeadRow>(),
    wants('document') ? db.from('studio_documents').select('id,title,kind,status,updated_at,version,studio_document_revisions(revision)')
      .order('revision', { referencedTable: 'studio_document_revisions', ascending: false })
      .limit(1, { referencedTable: 'studio_document_revisions' })
      .or(text('title','kind','status')).order('updated_at', { ascending: false }).limit(50) : empty<DocumentRow>(),
    wants('template') ? db.from('studio_email_templates').select('id,name,use_case,status,updated_at,version,studio_email_template_revisions(revision)')
      .order('revision', { referencedTable: 'studio_email_template_revisions', ascending: false })
      .limit(1, { referencedTable: 'studio_email_template_revisions' })
      .or(text('name','use_case','status')).order('updated_at', { ascending: false }).limit(50) : empty<TemplateRow>(),
    wants('file') ? db.from('studio_files').select('id,name,media_type,bytes')
      .or(text('name','media_type')).gt('expires_at', new Date().toISOString())
      .order('expires_at', { ascending: false }).limit(50) : empty<FileRow>(),
    wants('note') ? noteQuery.or(text('body','customer_name','customer_email'))
      .order('created_at', { ascending: false }).limit(50) : empty<NoteRow>(),
    wants('document') ? (revQuery ? documentsHistory.eq('revision', Number(revQuery)) : documentsHistory.or(text('change_note','body')))
      .order('submitted_at', { ascending: false }).limit(50) : empty<never>(),
    wants('template') ? (revQuery ? templateHistory.eq('revision', Number(revQuery)) : templateHistory.or(text('subject','change_note','body')))
      .order('submitted_at', { ascending: false }).limit(50) : empty<never>()
  ]);
  const enquiryRows = enquiries.data;
  const quoteQuery = db.from('studio_quote_documents')
    .select('id,enquiry_id,version,total_pence,sent_on,status');
  const quoteRevision = /^\s*(?:quote\s+)?version\s+([1-9]\d{0,8})\s*$/i.exec(query)?.[1];
  const quotes = owner && wants('quote') && (enquiryRows.length || quoteRevision || /^quotes?$/i.test(query))
    ? await (quoteRevision ? quoteQuery.eq('version', Number(quoteRevision))
      : enquiryRows.length ? quoteQuery.in('enquiry_id', enquiryRows.map((row) => row.id)) : quoteQuery)
      .order('created_at', { ascending: false }).limit(50) : await empty<QuoteRow>();

  const enquiryName = new Map(enquiryRows.map((row) => [row.id, row.contact_name || 'Website enquiry']));
  const seenCustomers = new Set<string>();
  const customers = (owner ? enquiryRows : []).filter((row) => {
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
      searchable: row.detail, at: row.created_at, href: `/?task=${row.id}#review`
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
      searchable: row.email ?? undefined, at: row.received_at, href: `/enquiries?enquiry=${encodeURIComponent(row.id)}#enquiry-detail`
    })),
    ...customers.map((row) => ({
      id: `customer-${row.id}`, kind: 'customer' as const, title: row.contact_name || 'Website customer',
      detail: [row.email, row.reference, row.enquiry_type].filter(Boolean).join(' · '),
      at: row.received_at, href: customerHref(row.contact_name ?? '', row.email ?? null, preview)
    })),
    ...((questions.data ?? []) as (QuestionRow & { answer?: string })[]).map((row) => ({
      id: `question-${row.id}`, kind: 'question' as const, title: row.question,
      detail: `${questionStatuses[row.status]} · ${questionCategories[row.category]}`,
      searchable: row.answer, at: row.created_at, href: searchRecordTarget('question', row.id)
    })),
    ...((followups.data ?? []) as FollowupRow[]).map((row) => ({
      id: `followup-${row.id}`, kind: 'followup' as const,
      title: `${row.customer_name} · ${followupReasons[row.reason]}`,
      detail: row.detail, at: row.updated_at, href: searchRecordTarget('followup', row.id)
    })),
    ...((quotes.data ?? []) as QuoteRow[]).map((row) => ({
      id: `quote-${row.id}`, kind: 'quote' as const,
      title: `${enquiryName.get(row.enquiry_id) ?? 'Quote'} · version ${row.version}`,
      detail: [formatPounds(row.total_pence), `sent ${row.sent_on}`, quoteStatuses[row.status]]
        .filter(Boolean).join(' · '),
      at: row.sent_on, href: searchRecordTarget('quote', row.id)
    })),
    ...((notes.data ?? []) as NoteRow[]).map((row) => ({
      id: `note-${row.id}`, kind: 'note' as const, title: row.customer_name || 'Studio note',
      detail: row.body.slice(0, 140), at: row.created_at,
      searchable: [row.body, row.customer_email].filter(Boolean).join(' · '),
      href: searchRecordTarget('note', row.id)
    })),
    ...((documents.data ?? []) as DocumentRow[]).flatMap((row) => {
      const version = row.version || row.studio_document_revisions?.[0]?.revision;
      return version ? [{
        id: `document-${row.id}-${version}`, kind: 'document' as const, title: row.title,
        detail: `${documentKinds[row.kind] ?? row.kind} · revision ${version} · ${row.status.replaceAll('_', ' ')}`,
        at: row.updated_at, href: searchRecordTarget('document', row.id, version)
      }] : [];
    }),
    ...((templates.data ?? []) as TemplateRow[]).flatMap((row) => {
      const version = row.version || row.studio_email_template_revisions?.[0]?.revision;
      return version ? [{
        id: `template-${row.id}-${version}`, kind: 'template' as const, title: row.name,
        detail: [row.use_case, `version ${version}`, row.status.replaceAll('_', ' ')].filter(Boolean).join(' · '),
        at: row.updated_at, href: searchRecordTarget('template', row.id, version)
      }] : [];
    }),
    ...((olderDocuments.data ?? []) as unknown as { document_id: string; revision: number; change_note: string; submitted_at: string;
      status: string; studio_documents: { title: string } | null }[]).flatMap((row) => row.studio_documents ? [{
        id: `document-${row.document_id}-${row.revision}`, kind: 'document' as const, title: row.studio_documents.title,
        detail: `Revision ${row.revision} · ${row.status.replaceAll('_', ' ')} · ${row.change_note}`, searchable: query,
        at: row.submitted_at, href: searchRecordTarget('document', row.document_id, row.revision)
      }] : []),
    ...((olderTemplates.data ?? []) as unknown as { template_id: string; revision: number; subject: string; change_note: string;
      submitted_at: string; status: string; studio_email_templates: { name: string } | null }[]).flatMap((row) => row.studio_email_templates ? [{
        id: `template-${row.template_id}-${row.revision}`, kind: 'template' as const, title: row.studio_email_templates.name,
        detail: `Revision ${row.revision} · ${row.status.replaceAll('_', ' ')} · ${row.subject} · ${row.change_note}`, searchable: query,
        at: row.submitted_at, href: searchRecordTarget('template', row.template_id, row.revision)
      }] : []),
    ...((files.data ?? []) as FileRow[]).map((row) => ({
      id: `file-${row.id}`, kind: 'file' as const, title: row.name,
      detail: [row.media_type, `${Math.max(1, Math.ceil(row.bytes / 1024))} KB`].join(' · '),
      at: null, href: `/api/files/${row.id}`
    })),
    ...((leads.data ?? []) as LeadRow[]).map((row) => ({
      id: `lead-${row.id}`, kind: 'lead' as const, title: row.name,
      detail: [leadStages[row.stage], formatPounds(row.value_pence), growthChannels[row.channel], row.next_step]
        .filter(Boolean).join(' · '),
      at: row.updated_at, href: searchRecordTarget('lead', row.id)
    }))
  ];

  const groups = buildSearchGroups([...new Map(results.map((record) => [record.id, record])).values()], query, owner, scope);

  return <Shell active="search" owner={owner}>
    <SearchView groups={groups} query={query} owner={owner} scope={scope} viewer={uid}
      unavailable={Boolean(tasks.error || projects.error || questions.error || followups.error || leads.error
        || documents.error || templates.error || files.error || notes.error || quotes.error || enquiries.error
        || olderDocuments.error || olderTemplates.error)} />
  </Shell>;
}
