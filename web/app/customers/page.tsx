import Link from 'next/link';
import { redirect } from 'next/navigation';
import { SectionTabs } from '../daybook/SectionTabs';
import { requireMember } from '../../lib/access';
import { outboundConfigured, outboundProblem } from '../../lib/config';
import {
  buildCustomerProfile, customerCandidates, customerIsAmbiguous, customerLookupFilters, customerSeedEmail,
  searchCustomers,
  type CustomerEmail, type CustomerNote, type CustomerProject, type CustomerSourceInput
} from '../../lib/customer';
import { getEnquiries } from '../../lib/enquiries';
import type { Followup } from '../../lib/followups';
import { londonToday, type Opportunity } from '../../lib/growth';
import type { StudioQuestion } from '../../lib/questions';
import { featureVisible } from '../../lib/rollout/flags';
import {
  askStudio, buildTimeline, scopeKey, type StudioScope, type TimelineEvent
} from '../../lib/rollout/f08-client-timeline';
import { Shell } from '../shell';
import { CustomerDirectory } from './directory';
import { SavedClients } from './saved-clients';
import { readSavedClients } from './saved-client-data';
import { readClientDirectory } from './directory-data';
import {
  CustomerChooser, CustomerSearchForm, CustomerSearchResults, CustomerView, LookupForm,
  type CustomerSourceErrors
} from './view';

export const dynamic = 'force-dynamic';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const timelineKinds = new Set<TimelineEvent['kind']>([
  'enquiry', 'meeting', 'approval', 'document', 'promise', 'message', 'payment',
  'handover', 'task', 'note', 'decision', 'variation', 'other'
]);

interface TimelineRow {
  id: string; project_id: string | null; client_id: string | null; enquiry_id: string | null;
  kind: string; source_ref: string; source_id: string; occurred_at: string; title: string;
  summary: string | null; evidence: unknown; visibility: string; revision: number;
}

interface TimelinePanelData {
  enabled: boolean;
  projects: Array<{ id: string; title: string }>;
  timeline: ReturnType<typeof buildTimeline> | null;
  answer: ReturnType<typeof askStudio> | null;
  question: string;
  selectedProjectId: string | null;
  error: boolean;
}

function SafeLink({ href, children }: { href: string; children: React.ReactNode }) {
  return href.startsWith('/') ? <Link href={href}>{children}</Link> : <span>{children}</span>;
}

function TimelinePanel({ data, name, email }: {
  data: TimelinePanelData; name?: string; email?: string;
}) {
  if (!data.enabled) {
    return <section className="panel" aria-labelledby="rollout-timeline-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Client timeline</p><h2 id="rollout-timeline-title">Ask Robin</h2></div>
      </div>
      <div className="project-card-body">
        <p>F08 client timeline and Ask Robin is not enabled for this workspace.</p>
      </div>
    </section>;
  }

  const events = data.timeline?.events ?? [];
  const answer = data.answer;
  return <section className="panel" aria-labelledby="rollout-timeline-title">
    <div className="panel-heading">
      <div><p className="eyebrow">Client timeline · F08</p><h2 id="rollout-timeline-title">Ask Robin</h2></div>
      {!data.error && <span className="status">{events.length} {events.length === 1 ? 'event' : 'events'}</span>}
    </div>
    <div className="project-card-body">
      {data.error && <p className="notice" role="alert">Timeline records could not be loaded. Refresh to try again.</p>}
      {data.projects.length === 0
        ? (data.error ? null : <p className="customer-hint">No projects are available for a scoped timeline yet.</p>)
        : <form action="/customers" method="get" className="stack">
          {name && <input type="hidden" name="name" value={name} />}
          {email && <input type="hidden" name="email" value={email} />}
          <label>Project
            <select name="project" defaultValue={data.selectedProjectId ?? ''}>
              <option value="">All projects in scope</option>
              {data.projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
          </label>
          <label>Ask about this client or project
            <input name="ask" defaultValue={data.question} maxLength={500} placeholder="What did we promise, approve or decide?" />
          </label>
          <button className="button secondary" type="submit">Ask Robin</button>
          <p className="customer-hint">Answers use only dated records in the selected scope. A proposed action is a preview and is never created automatically.</p>
        </form>}

      {answer && <div className="panel" aria-label="Ask Robin answer">
        <div className="project-card-body">
          <h3>Answer</h3>
          <p>{answer.answer}</p>
          {answer.status !== 'answered' && <p className="muted">Status: {answer.status}{answer.reason ? ` (${answer.reason})` : ''}</p>}
          {answer.needsSelection && answer.needsSelection.length > 0 && <ul>
            {answer.needsSelection.map((project) => <li key={project.id}>{project.title}</li>)}
          </ul>}
          {answer.citations.length > 0 && <>
            <h4>Dated citations</h4>
            <ul>{answer.citations.map((citation) => <li key={citation.eventId}>
              <time dateTime={citation.occurredAt}>{citation.date}</time>{' '}
              <SafeLink href={citation.href}>{citation.title}</SafeLink>
              <p>{citation.excerpt}</p>
            </li>)}</ul>
          </>}
          {answer.contradictions.length > 0 && <>
            <h4>Contradictions to check</h4>
            <ul>{answer.contradictions.map((item) => <li key={item.claimKey}>
              {item.claimKey}: {item.values.join(' / ')} (sources {item.sources.join(', ')})
            </li>)}</ul>
          </>}
          {answer.proposedAction && <p><strong>Proposed action (preview only, not created):</strong> {answer.proposedAction.title}</p>}
          {answer.requestInformation && <p>{answer.requestInformation.label}</p>}
        </div>
      </div>}

      <h3>Timeline</h3>
      {data.timeline && !data.timeline.ok && <p className="customer-hint">Timeline unavailable: {data.timeline.reason ?? 'scope denied'}.</p>}
      {events.length > 0
        ? <ol className="customer-timeline">{events.map((event) => <li className="customer-item" key={event.id}>
          <div className="customer-item-body">
            <div className="customer-item-top">
              <span className="customer-kind">{event.kind}</span>
              <time dateTime={event.occurredAt}>{event.occurredAt.slice(0, 10)}</time>
            </div>
            <SafeLink href={event.href ?? '#'}>{event.title}</SafeLink>
            {event.summary && <p>{event.summary}</p>}
          </div>
        </li>)}</ol>
        : <p className="customer-hint">{data.error ? 'Timeline events could not be loaded. Refresh to try again.' : 'No timeline events in this scope yet.'}</p>}
      {data.timeline?.nextCursor && <p className="customer-hint">More records are available. Choose a project to narrow the timeline.</p>}
      {data.timeline?.ambiguousIdentities && data.timeline.ambiguousIdentities.length > 0 && <p className="customer-hint">
        Same-name clients are kept separate by project ID.
      </p>}
    </div>
  </section>;
}

export default async function CustomerPage({ searchParams }: {
  searchParams: Promise<{
    name?: string; email?: string; notice?: string; project?: string; ask?: string;
    q?: string; panel?: string; message?: string; action?: string; task?: string;
  }>;
}) {
  const { db, owner, uid, aal } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const params = await searchParams;
  const name = String(params.name ?? '').trim().slice(0, 120);
  const email = String(params.email ?? '').trim().toLowerCase().slice(0, 254);
  const query = String(params.q ?? '').trim().slice(0, 254);
  const replyTaskId = typeof params.task === 'string' && uuidPattern.test(params.task) ? params.task : undefined;
  const today = londonToday();
  const actor = { uid, role: owner ? 'owner' as const : 'staff' as const, owner, enabled: true, aal };
  const f08 = featureVisible('F08', actor, process.env);
  const projectParam = typeof params.project === 'string' && uuidPattern.test(params.project) ? params.project : null;
  const askQuestion = typeof params.ask === 'string' ? params.ask.trim().slice(0, 500) : '';

  const readTimelineRows = async (projectIds: string[]): Promise<{ rows: TimelineRow[]; error: boolean }> => {
    if (!f08 || projectIds.length === 0) return { rows: [], error: false };
    const result = await db.from('studio_timeline_event')
      .select('id,project_id,client_id,enquiry_id,kind,source_ref,source_id,occurred_at,title,summary,evidence,visibility,revision')
      .in('project_id', projectIds)
      .order('occurred_at', { ascending: false }).order('id', { ascending: false }).limit(500);
    return result.error ? { rows: [], error: true } : { rows: (result.data ?? []) as TimelineRow[], error: false };
  };
  const loadTimeline = (
    projects: Array<{ id: string; title: string }>, rows: TimelineRow[], error: boolean
  ): TimelinePanelData => {
    if (!f08) {
      return { enabled: false, projects: [], timeline: null, answer: null, question: askQuestion, selectedProjectId: null, error: false };
    }
    const projectIds = [...new Set(projects.map((project) => project.id).filter(Boolean))];
    const events: TimelineEvent[] = rows.flatMap((row) => {
      if (!row.project_id || !projectIds.includes(row.project_id)) return [];
      const evidence = row.evidence && typeof row.evidence === 'object' && !Array.isArray(row.evidence)
        ? row.evidence as Record<string, unknown> : {};
      const visibility = row.visibility === 'client' || row.visibility === 'staff' || row.visibility === 'owner'
        ? row.visibility : 'staff';
      const href = typeof evidence.href === 'string' && evidence.href.startsWith('/')
        ? evidence.href
        : `/records/${encodeURIComponent(row.source_ref)}/${encodeURIComponent(row.source_id)}`;
      return [{
        id: row.id,
        projectId: row.project_id,
        clientId: row.client_id,
        enquiryId: row.enquiry_id,
        kind: timelineKinds.has(row.kind as TimelineEvent['kind']) ? row.kind as TimelineEvent['kind'] : 'other',
        occurredAt: row.occurred_at,
        title: row.title,
        summary: row.summary,
        sourceRef: row.source_ref,
        sourceId: row.source_id,
        href,
        visibility,
        ownerOnly: visibility === 'owner',
        data: evidence
      }];
    });
    const scope: StudioScope = {
      projectIds,
      viewer: {
        uid, role: owner ? 'owner' : 'staff', enabled: true, aal,
        canViewFinance: owner, canViewTeamNotes: owner
      },
      scopeVersion: '1'
    };
    const selectedProjectId = projectParam && projectIds.includes(projectParam) ? projectParam : null;
    const timeline = buildTimeline(events, scope, { projectId: selectedProjectId ?? undefined, limit: 30 });
    const answer = askQuestion
      ? askStudio(scope, askQuestion, scopeKey(scope), {
        events, now: new Date().toISOString(), selectedProjectId,
        availableProjects: projects, requiresSelection: false
      })
      : null;
    return { enabled: true, projects, timeline, answer, question: askQuestion, selectedProjectId, error };
  };

  if (!name && !email) {
    let directory: Awaited<ReturnType<typeof readClientDirectory>>;
    let savedClients: Awaited<ReturnType<typeof readSavedClients>>;
    let timelineData: TimelinePanelData;
    let searchResults: ReturnType<typeof searchCustomers> = [];
    let anyError = false;
    let failedSources: string[] = [];

    if (!query) {
      // PERF-06: the directory view does not read every customer table.
      const timelineProjectsPromise = f08
        ? db.from('studio_projects').select('id,title').order('updated_at', { ascending: false }).limit(200)
        : Promise.resolve({ data: [] as Array<{ id: string; title: string }>, error: null });
      const [directoryRows, savedRows, timelineProjectsResult] = await Promise.all([
        readClientDirectory(db),
        readSavedClients(db),
        timelineProjectsPromise
      ]);
      directory = directoryRows;
      savedClients = savedRows;
      const timelineProjects = (timelineProjectsResult?.data ?? []) as Array<{ id: string; title: string }>;
      const timelineRead = await readTimelineRows(timelineProjects.map((project) => project.id));
      timelineData = loadTimeline(timelineProjects, timelineRead.rows, timelineRead.error);
    } else {
      // Search reads every source once and keeps each failure separate, so an
      // empty list is never shown as a clear all-clear when a read failed.
      const [projects, questions, followups, leads, enquiriesResult, outbox, inbound, notes, directoryRows, savedRows] = await Promise.all([
        db.from('studio_projects')
          .select('id,title,project_type,workflow_key,client_name,status,current_stage,completed_on,updated_at')
          .order('updated_at', { ascending: false }).limit(200),
        db.from('studio_questions')
          .select('id,question,public_question,asker_name,asker_email,source,category,status,answer,answered_at,reply_status,reply_sent_at,created_at,updated_at')
          .order('created_at', { ascending: false }).limit(200),
        db.from('studio_followups')
          .select('id,customer_name,customer_email,reason,detail,due_on,status,source,source_id,last_contact_on,snoozed_until,closed_on,message_status,message_sent_at,created_at,updated_at')
          .order('due_on', { ascending: false }).limit(200),
        db.from('studio_opportunities')
          .select('id,name,channel,stage,value_pence,contact_name,source_note,next_step,next_on,last_contact_on,lesson,outcome_on,campaign_id,source_enquiry_id,created_at,updated_at')
          .order('updated_at', { ascending: false }).limit(200),
        getEnquiries()
          .then((rows) => ({ rows, error: false }))
          .catch(() => ({ rows: [] as Awaited<ReturnType<typeof getEnquiries>>, error: true })),
        db.from('studio_outbox')
          .select('id,recipient,subject,body,status,failure_reason,delivery_status,approved_at,task_id')
          .order('approved_at', { ascending: false }).limit(200),
        db.from('studio_tasks')
          .select('id,title,detail,status,source_email,inbound_message_id,inbound_references,created_at,source_event')
          .like('source_event', 'resend:%').not('source_email', 'is', null)
          .order('created_at', { ascending: false }).limit(200),
        db.from('studio_notes')
          .select('id,body,customer_name,customer_email,project_id,created_at')
          .order('created_at', { ascending: false }).limit(200),
        readClientDirectory(db),
        readSavedClients(db)
      ]);
      directory = directoryRows;
      savedClients = savedRows;
      const enquiryRows = enquiriesResult.rows;
      const projectRows = (projects.data ?? []) as CustomerProject[];
      const questionRows = (questions.data ?? []) as StudioQuestion[];
      const followupRows = (followups.data ?? []) as Followup[];
      const leadRows = (leads.data ?? []) as Opportunity[];
      const sourceErrors: CustomerSourceErrors = {
        enquiries: enquiriesResult.error,
        projects: Boolean(projects.error),
        questions: Boolean(questions.error),
        followups: Boolean(followups.error),
        leads: Boolean(leads.error),
        emails: Boolean(outbox.error || inbound.error),
        notes: Boolean(notes.error)
      };
      anyError = Object.values(sourceErrors).some(Boolean);
      const sourceInput: CustomerSourceInput = {
        enquiries: enquiryRows, projects: projectRows, questions: questionRows, followups: followupRows, leads: leadRows
      };
      searchResults = searchCustomers(sourceInput, query);
      failedSources = Object.entries(sourceErrors).filter(([, failed]) => failed).map(([key]) => key)
        .map((key) => key === 'followups' ? 'follow-ups' : key);
      const timelineProjects = projectRows.map((project) => ({ id: project.id, title: project.title }));
      const timelineRead = await readTimelineRows([
        ...new Set(timelineProjects.map((project) => project.id).filter(Boolean))
      ]);
      timelineData = loadTimeline(timelineProjects, timelineRead.rows, timelineRead.error);
    }

    return <Shell active="customers" owner>
      <header className="page-heading customer-head">
        <div><p className="eyebrow">Studio records</p><h1>Clients<span className="period" aria-hidden="true" /></h1>
          <p>Find a customer by name or email, manage saved contacts, or browse project clients. Search and the opened record stay in the URL.</p>
        </div>
        <Link href="/customers/client/new" className="button">Add client</Link>
      </header>
      <SectionTabs section="clients" active="clients" owner />
      <section className="panel customer-lookup" id="find-customer" aria-labelledby="find-customer-title">
        <div className="panel-heading">
          <div><p className="eyebrow">Find a customer</p><h2 id="find-customer-title">Who do you want to work on?</h2></div>
        </div>
        <div className="project-card-body">
          <CustomerSearchForm query={query} />
          <p className="customer-hint">Search a name or email across enquiries, projects, questions, follow-ups and leads. If several people match, choose the right email. Exact lookup stays available below.</p>
          <details>
            <summary>Exact name or email lookup</summary>
            <p className="customer-hint">Use this to find contact history, including contacts without a project.</p>
            <LookupForm />
          </details>
        </div>
      </section>
      {query && <CustomerSearchResults query={query} candidates={searchResults} failed={anyError} failedSources={failedSources} />}
      <SavedClients initial={savedClients} />
      <CustomerDirectory initial={directory} />
      <TimelinePanel data={timelineData} />
    </Shell>;
  }

  // PERF-06: filter each table by the customer in SQL, keep the columns small,
  // and cap the rows. Only the matched email thread includes message bodies.
  const lookup = customerLookupFilters({ name, email });
  const projectSelect = 'id,title,project_type,workflow_key,client_name,status,current_stage,completed_on,updated_at';
  const questionSelect = 'id,question,public_question,asker_name,asker_email,source,category,status,answer,answered_at,reply_status,reply_sent_at,created_at,updated_at';
  const followupSelect = 'id,customer_name,customer_email,reason,detail,due_on,status,source,source_id,last_contact_on,snoozed_until,closed_on,message_status,message_sent_at,created_at,updated_at';
  const leadSelect = 'id,name,channel,stage,value_pence,contact_name,source_note,next_step,next_on,last_contact_on,lesson,outcome_on,campaign_id,source_enquiry_id,created_at,updated_at';
  let projectsQuery = db.from('studio_projects').select(projectSelect)
    .order('updated_at', { ascending: false });
  if (lookup.name) projectsQuery = projectsQuery.ilike('client_name', lookup.name).limit(50);
  else projectsQuery = projectsQuery.limit(200);
  let questionsQuery = db.from('studio_questions').select(questionSelect)
    .order('created_at', { ascending: false });
  if (lookup.email && lookup.name) {
    questionsQuery = questionsQuery.or(`asker_email.ilike.${lookup.email},and(asker_email.is.null,asker_name.ilike.${lookup.name})`).limit(100);
  } else if (lookup.email) questionsQuery = questionsQuery.ilike('asker_email', lookup.email).limit(100);
  else if (lookup.name) questionsQuery = questionsQuery.ilike('asker_name', lookup.name).limit(100);
  else questionsQuery = questionsQuery.limit(200);
  let followupsQuery = db.from('studio_followups').select(followupSelect)
    .order('due_on', { ascending: false });
  if (lookup.email && lookup.name) {
    followupsQuery = followupsQuery.or(`customer_email.ilike.${lookup.email},and(customer_email.is.null,customer_name.ilike.${lookup.name})`).limit(100);
  } else if (lookup.email) followupsQuery = followupsQuery.ilike('customer_email', lookup.email).limit(100);
  else if (lookup.name) followupsQuery = followupsQuery.ilike('customer_name', lookup.name).limit(100);
  else followupsQuery = followupsQuery.limit(200);
  let leadsQuery = db.from('studio_opportunities').select(leadSelect)
    .order('updated_at', { ascending: false });
  if (lookup.name) {
    leadsQuery = leadsQuery.or(`name.ilike.${lookup.name},contact_name.ilike.${lookup.name}`).limit(100);
  } else leadsQuery = leadsQuery.limit(200);
  let outboxQuery = db.from('studio_outbox')
    .select('id,recipient,subject,status,failure_reason,delivery_status,approved_at,task_id')
    .order('approved_at', { ascending: false });
  if (lookup.email) outboxQuery = outboxQuery.ilike('recipient', lookup.email).limit(100);
  else outboxQuery = outboxQuery.limit(200);
  let inboundQuery = db.from('studio_tasks')
    .select('id,title,status,source_email,inbound_message_id,inbound_references,created_at,source_event')
    .like('source_event', 'resend:%').not('source_email', 'is', null)
    .order('created_at', { ascending: false });
  if (lookup.email) inboundQuery = inboundQuery.ilike('source_email', lookup.email).limit(100);
  else inboundQuery = inboundQuery.limit(200);
  let notesQuery = db.from('studio_notes')
    .select('id,body,customer_name,customer_email,project_id,created_at')
    .order('created_at', { ascending: false });
  if (lookup.email && lookup.name) {
    notesQuery = notesQuery.or(`customer_email.ilike.${lookup.email},and(customer_email.is.null,customer_name.ilike.${lookup.name})`).limit(100);
  } else if (lookup.email) notesQuery = notesQuery.ilike('customer_email', lookup.email).limit(100);
  else if (lookup.name) notesQuery = notesQuery.ilike('customer_name', lookup.name).limit(100);
  else notesQuery = notesQuery.limit(200);
  const [projects, questions, followups, leads, feed, outbox, inbound, notes] = await Promise.all([
    projectsQuery,
    questionsQuery,
    followupsQuery,
    leadsQuery,
    getEnquiries().then((rows) => ({ rows, ok: true })).catch(() => ({ rows: [] as Awaited<ReturnType<typeof getEnquiries>>, ok: false })),
    outboxQuery,
    inboundQuery,
    notesQuery
  ]);

  // PERF-06: read message bodies only for the thread that belongs to this
  // customer, not for every candidate row.
  const threadEmail = customerSeedEmail({
    name, email, enquiries: feed.rows,
    questions: (questions.data ?? []) as { asker_name?: string | null; asker_email?: string | null }[],
    followups: (followups.data ?? []) as { customer_name?: string | null; customer_email?: string | null }[]
  });
  const cleanEmail = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();
  const outboxRows = ((outbox.data ?? []) as {
    id: string; recipient: string; subject: string; status: string;
    failure_reason: string | null; delivery_status: string | null; approved_at: string; task_id: string | null;
  }[]).filter((row) => Boolean(threadEmail) && cleanEmail(row.recipient) === threadEmail).slice(0, 100);
  const inboundRows = ((inbound.data ?? []) as {
    id: string; title: string; status: string; source_email: string;
    inbound_message_id: string | null; inbound_references: string | null; created_at: string;
  }[]).filter((row) => Boolean(threadEmail) && cleanEmail(row.source_email) === threadEmail).slice(0, 100);
  const outboxIds = outboxRows.map((row) => row.id);
  const inboundIds = inboundRows.map((row) => row.id);
  const [outboxBodies, inboundBodies] = await Promise.all([
    outboxIds.length
      ? db.from('studio_outbox').select('id,body').in('id', outboxIds).limit(outboxIds.length)
      : Promise.resolve({ data: [] as { id: string; body: string }[], error: null }),
    inboundIds.length
      ? db.from('studio_tasks').select('id,detail').in('id', inboundIds).limit(inboundIds.length)
      : Promise.resolve({ data: [] as { id: string; detail: string }[], error: null })
  ]);
  const outboxBody = new Map(((outboxBodies.data ?? []) as { id: string; body: string }[]).map((row) => [row.id, row.body]));
  const inboundBody = new Map(((inboundBodies.data ?? []) as { id: string; detail: string }[]).map((row) => [row.id, row.detail]));

  const emails: CustomerEmail[] = [
    ...outboxRows.map((row) => ({
      id: row.id, direction: 'out' as const, email: row.recipient, subject: row.subject,
      body: outboxBody.get(row.id) ?? '', at: row.approved_at, status: row.status, failure_reason: row.failure_reason,
      delivery_status: row.delivery_status, task_id: row.task_id
    })),
    ...inboundRows.map((row) => ({
      id: row.id, direction: 'in' as const, email: row.source_email, subject: row.title,
      body: inboundBody.get(row.id) ?? '', at: row.created_at, status: row.status, task_id: row.id,
      message_id: row.inbound_message_id, references: row.inbound_references
    }))
  ];

  const enquiryRows = feed.rows;
  const projectRows = (projects.data ?? []) as CustomerProject[];
  const questionRows = (questions.data ?? []) as StudioQuestion[];
  const followupRows = (followups.data ?? []) as Followup[];
  const leadRows = (leads.data ?? []) as Opportunity[];
  const sourceErrors: CustomerSourceErrors = {
    enquiries: !feed.ok,
    projects: Boolean(projects.error),
    questions: Boolean(questions.error),
    followups: Boolean(followups.error),
    leads: Boolean(leads.error),
    emails: Boolean(outbox.error || inbound.error || outboxBodies.error || inboundBodies.error),
    notes: Boolean(notes.error)
  };
  const anyError = Object.values(sourceErrors).some(Boolean);
  const sourceInput: CustomerSourceInput = {
    enquiries: enquiryRows, projects: projectRows, questions: questionRows, followups: followupRows, leads: leadRows
  };

  const candidates = customerCandidates(sourceInput, name, email);
  if (customerIsAmbiguous(candidates, email)) {
    return <Shell active="customers" owner>
      <CustomerChooser name={name || candidates[0]?.name || 'Customer'} candidates={candidates} tabs />
    </Shell>;
  }

  const profile = buildCustomerProfile({
    name,
    email,
    enquiries: enquiryRows,
    projects: projectRows,
    questions: questionRows,
    followups: followupRows,
    leads: leadRows,
    emails,
    notes: (notes.data ?? []) as CustomerNote[]
  }, today);
  const profileTimelineProjects = profile.projects.map((project) => ({ id: project.id, title: project.title }));
  const profileTimelineRead = await readTimelineRows([
    ...new Set(profileTimelineProjects.map((project) => project.id).filter(Boolean))
  ]);
  const timelineData = loadTimeline(profileTimelineProjects, profileTimelineRead.rows, profileTimelineRead.error);
  const emailReady = outboundConfigured();
  const emailIssue = emailReady ? null : outboundProblem();

  return <Shell active="customers" owner>
    <CustomerView profile={profile} today={today} unavailable={anyError} emailNotice={params.notice}
      sourceErrors={sourceErrors} replyTaskId={replyTaskId} emailReady={emailReady} emailIssue={emailIssue} tabs />
    <TimelinePanel data={timelineData} name={profile.name} email={profile.email ?? undefined} />
  </Shell>;
}
