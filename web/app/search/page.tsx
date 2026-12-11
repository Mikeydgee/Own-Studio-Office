import { requireMember } from '../../lib/access';
import { getEnquiries } from '../../lib/enquiries';
import { followupReasons } from '../../lib/followups';
import { formatPounds, growthChannels } from '../../lib/growth';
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

const taskStatuses: Record<string, string> = {
  queued: 'In queue', running: 'In progress', review: 'Needs review',
  done: 'Complete', failed: 'Check needed'
};

const leadStages: Record<string, string> = {
  new: 'New lead', scoping: 'Scoping', proposal: 'Proposal sent', won: 'Won', lost: 'Lost'
};

const followupAnchor = (status: string) =>
  status === 'contacted' ? '#contacted' : status === 'snoozed' ? '#snoozed'
    : status === 'closed' ? '#closed' : '#due';

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { db, owner } = await requireMember();
  const params = await searchParams;
  const query = String(params.q ?? '').trim().slice(0, 80);

  if (!query) {
    return <Shell active="search" owner={owner}>
      <SearchView groups={[]} query="" owner={owner} />
    </Shell>;
  }

  const [tasks, projects, enquiries, questions, followups, leads] = await Promise.all([
    db.from('studio_tasks').select('id,title,detail,lane,agent,status,created_at')
      .order('created_at', { ascending: false }).limit(200),
    db.from('studio_projects').select('id,title,project_type,location,current_stage,updated_at')
      .order('updated_at', { ascending: false }).limit(200),
    getEnquiries().catch(() => []),
    owner ? db.from('studio_questions').select('id,question,category,status,created_at')
      .order('created_at', { ascending: false }).limit(200) : Promise.resolve({ data: [], error: null }),
    owner ? db.from('studio_followups').select('id,customer_name,reason,detail,status,due_on,updated_at')
      .order('due_on', { ascending: false }).limit(200) : Promise.resolve({ data: [], error: null }),
    owner ? db.from('studio_opportunities').select('id,name,channel,stage,value_pence,next_step,updated_at')
      .order('updated_at', { ascending: false }).limit(200) : Promise.resolve({ data: [], error: null })
  ]);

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
    ...enquiries.map((row) => ({
      id: `enquiry-${row.id}`, kind: 'enquiry' as const,
      title: row.contact_name || 'Website enquiry',
      detail: [row.reference, row.enquiry_type, row.status].filter(Boolean).join(' · '),
      at: row.received_at, href: `/enquiries?enquiry=${encodeURIComponent(row.id)}#enquiry-detail`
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
      unavailable={Boolean(tasks.error || projects.error || questions.error || followups.error || leads.error)} />
  </Shell>;
}
