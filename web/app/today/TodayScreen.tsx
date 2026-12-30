import Link from 'next/link';
import { Suspense } from 'react';
import { ArrowRight, ArrowUpRight, Check } from 'lucide-react';
import { requireMember } from '../../lib/access';
import { modelConfigured, outboundConfigured } from '../../lib/config';
import { openPipelineStages, pipelineLimit, weekWindowIso } from '../../lib/brief';
import { formatPounds, isOpenStage, type OpportunityStage } from '../../lib/growth';
import { taskStatusLabel, team, ukDate, type Task } from '../../lib/studio';
import { readWaitingCounts } from '../../lib/waiting';
import { readBookingDiary } from '../../lib/booking-diary';
import { BOOKING_KINDS, isBookingKind } from '../../lib/booking';
import { systemClient } from '../../lib/supabase';
import { readLatestTaskQuestions } from '../../lib/task-questions';
import { stages } from '../../lib/project';
import { projectImageSrc } from '../../lib/project-image';
import { TaskReview } from '../task-review';
import { RefreshWorkspace } from '../refresh-workspace';
import { loadTaskReviewData, TASK_FULL_SELECT } from '../work/review-data';
import { DeskLanding, type DeskItem, type DeskLane, type DeskTheme } from './DeskLanding';

type Query = Record<string, string | string[] | undefined>;
type DeskLaneId = 'all' | 'work' | 'questions' | 'followups' | 'approvals';

const DESK_LANES: { id: DeskLaneId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'work', label: 'Work' },
  { id: 'questions', label: 'Questions' },
  { id: 'followups', label: 'Follow-ups' },
  { id: 'approvals', label: 'Approvals' }
];

/** How the four waiting queues read on the Quiet Desk. */
const QUEUE_VIEW: Record<string, { key: string; lane: DeskLaneId; kind: string; kindLabel: string; openLabel: string }> = {
  '/questions': { key: 'questions', lane: 'questions', kind: 'question', kindLabel: 'Customer questions', openLabel: 'Open customer questions' },
  '/follow-ups': { key: 'followups', lane: 'followups', kind: 'followup', kindLabel: 'Follow-ups', openLabel: 'Open follow-ups' },
  '/templates': { key: 'templates', lane: 'approvals', kind: 'approval', kindLabel: 'Templates', openLabel: 'Open templates' },
  '/knowledge': { key: 'documents', lane: 'approvals', kind: 'approval', kindLabel: 'Documents', openLabel: 'Open documents' }
};

const pad2 = (value: number) => String(value).padStart(2, '0');

function deskHref({ item, lane }: { item?: string | null; lane?: DeskLaneId }) {
  const search = new URLSearchParams();
  if (item) search.set('item', item);
  if (lane && lane !== 'all') search.set('lane', lane);
  const query = search.toString();
  return `/${query ? `?${query}` : ''}#today-sheet`;
}

interface TodayProject {
  id: string;
  title: string;
  project_type: string | null;
  location: string | null;
  current_stage: number | null;
  progress: number | null;
  client_name: string | null;
  status: string | null;
  renders_url: string | null;
  cover_image_path: string | null;
}

interface NextItem {
  key: string;
  day: string;
  date: string;
  title: string;
  meta: string;
  href: string;
  at: number;
}

const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'Europe/London' });
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/London' });

type MemberDb = Awaited<ReturnType<typeof requireMember>>['db'];

function SheetLoading({ index, total }: { index: number; total: number }) {
  return <article className="dsk-sheet" id="today-sheet" tabIndex={-1} aria-label="Selected decision" aria-busy="true">
    <dl className="dsk-titleblock">
      <div><dt>Kind</dt><dd>Work decision</dd></div>
      <div><dt>Sheet</dt><dd>{pad2(index + 1)} / {pad2(total)}</dd></div>
    </dl>
    <div className="dsk-queue-sheet">
      <p className="dsk-kicker">Loading decision…</p>
      <p className="dsk-detail">Reading the task and its context.</p>
    </div>
  </article>;
}

/** The selected work decision streams in after the rail and studio floor. */
async function SelectedTaskSheet({ db, taskId, owner, uid, index, total }: {
  db: MemberDb; taskId: string; owner: boolean; uid: string; index: number; total: number;
}) {
  const { data } = await db.from('studio_tasks').select(TASK_FULL_SELECT).eq('id', taskId).maybeSingle();
  const task = (data ?? null) as Task | null;
  if (!task) {
    return <article className="dsk-sheet dsk-sheet--clear" id="today-sheet" tabIndex={-1} aria-label="Selected decision">
      <p className="dsk-kicker">Decision unavailable</p>
      <h2>This decision could not be loaded<span className="dsk-dot" aria-hidden="true">.</span></h2>
      <p className="dsk-detail">Refresh the page to try again, or open the work queue to see every decision.</p>
      <div className="dsk-action-row">
        <Link className="dsk-btn dsk-btn--ghost" href="/work">Open the work queue <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
    </article>;
  }
  const [bundle, questions] = await Promise.all([
    loadTaskReviewData(db, task, owner, {}),
    readLatestTaskQuestions(db, [task.id])
  ]);
  return <article className="dsk-sheet" id="today-sheet" tabIndex={-1} aria-label="Selected decision">
    <dl className="dsk-titleblock">
      <div><dt>Kind</dt><dd>Work decision</dd></div>
      <div><dt>Prepared by</dt><dd>{team[task.agent].name}</dd></div>
      <div><dt>Due</dt><dd>{task.due_at ? ukDate.format(new Date(task.due_at)) : 'No date set'}</dd></div>
      <div><dt>Sheet</dt><dd>{pad2(index + 1)} / {pad2(total)}</dd></div>
    </dl>
    {bundle.unavailable && <p role="alert" className="db-notice db-notice--alert">Some details for this decision could not be loaded. Refresh to try again.</p>}
    <TaskReview
      task={task} mail={bundle.mail} model={modelConfigured()} outbound={owner && outboundConfigured()}
      owner={owner} history={bundle.history} viewer={uid} files={bundle.files} templates={bundle.templates}
      handoffs={bundle.handoffs} handoffTasks={bundle.handoffTasks} mailboxes={bundle.mailboxes}
      taskQuestion={questions.questions[task.id]} chatMessageId={bundle.chatMessageId} audit={bundle.audit}
      taskHref={`/work?task=${task.id}#review`}
    />
  </article>;
}

function clockGreeting(now: Date) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/London' }).format(now));
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/**
 * The landing page: the Quiet Desk in the Drafting Room frame. One decision
 * opens at a time beside a quiet, filterable rail. Work decisions keep their
 * full TaskReview and real actions; the other waiting queues open on their own
 * pages. The studio floor sits below, and the theme follows the Day light /
 * Evening switch.
 */
export async function TodayScreen({ params, deskTheme = 'evening' }: { params: Query; deskTheme?: DeskTheme }) {
  const { db, owner, uid } = await requireMember();
  const get = (key: string) => (typeof params[key] === 'string' ? params[key] as string : undefined);
  const now = new Date();
  const { window: week, fromIso } = weekWindowIso();

  const [openTasksResult, waitingResult, projectsResult, movedResult, doneResult, sentResult, leadsResult, followupsResult, diary] = await Promise.all([
    db.from('studio_tasks').select('id,title,lane,agent,status,due_at').neq('status', 'done').order('created_at', { ascending: false }).limit(100),
    readWaitingCounts(db).catch(() => null),
    (async () => {
      const first = await db.from('studio_projects')
        .select('id,title,project_type,location,current_stage,progress,client_name,status,renders_url,cover_image_path')
        .order('updated_at', { ascending: false }).limit(6);
      if (!first.error || first.error.code !== '42703') return first;
      return db.from('studio_projects')
        .select('id,title,project_type,location,current_stage,progress,client_name,status,renders_url')
        .order('updated_at', { ascending: false }).limit(6);
    })(),
    db.from('studio_tasks').select('title,closed_at').eq('status', 'done').gte('closed_at', fromIso).order('closed_at', { ascending: false }).limit(3),
    db.from('studio_tasks').select('id', { count: 'exact', head: true }).eq('status', 'done').gte('closed_at', fromIso),
    db.from('studio_outbox').select('id', { count: 'exact', head: true }).eq('status', 'sent').gte('sent_at', fromIso),
    owner ? db.from('studio_opportunities').select('stage,value_pence,next_on').in('stage', openPipelineStages).order('updated_at', { ascending: false }).limit(pipelineLimit) : Promise.resolve(null),
    owner ? db.from('studio_followups').select('id,customer_name,reason,detail,due_on,status').eq('status', 'open').order('due_on', { ascending: true }).limit(6) : Promise.resolve(null),
    Promise.resolve().then(() => readBookingDiary(systemClient(), { view: 'upcoming', page: '1' }, now)).catch(() => null)
  ]);

  const openTasks = (openTasksResult.data ?? []) as Task[];
  const needs = openTasks.filter((task) => task.status === 'review' || task.status === 'failed');
  const counts = waitingResult && !waitingResult.error ? waitingResult.counts : null;
  const rawQueues = owner && counts ? [
    { label: 'Customer questions', count: counts.questions, href: '/questions', hint: 'Questions from clients waiting for an answer' },
    { label: 'Follow-ups due', count: counts.followups, href: '/follow-ups', hint: 'Gentle nudges for open conversations' },
    { label: 'Templates to approve', count: counts.templates, href: '/templates', hint: 'Client email templates waiting for sign-off' },
    { label: 'Documents to review', count: counts.documents, href: '/knowledge', hint: 'Policies and guides waiting for a review' }
  ].filter((queue) => queue.count > 0) : [];
  const deskQueues = rawQueues.flatMap((queue) => {
    const view = QUEUE_VIEW[queue.href];
    return view ? [{ ...queue, ...view }] : [];
  });
  const needsCount = needs.length + rawQueues.reduce((sum, queue) => sum + queue.count, 0);
  const needsShown = needs.slice(0, 8);
  const deskTotal = needsShown.length + deskQueues.length;

  // The quiet rail: open work decisions first, then each waiting queue.
  const railEntries = [
    ...needsShown.map((task) => ({
      id: task.id,
      kind: 'work',
      lane: 'work' as DeskLaneId,
      kindLabel: 'Work decision',
      title: task.title,
      meta: [task.lane, team[task.agent].name, taskStatusLabel[task.status], task.due_at ? `by ${ukDate.format(new Date(task.due_at))}` : null].filter(Boolean).join(' · '),
      count: undefined as number | undefined
    })),
    ...deskQueues.map((queue) => ({
      id: `queue-${queue.key}`,
      kind: queue.kind,
      lane: queue.lane,
      kindLabel: queue.kindLabel,
      title: queue.label,
      meta: queue.hint,
      count: queue.count as number | undefined
    }))
  ];
  const laneParam = get('lane');
  const lane: DeskLaneId = DESK_LANES.some((entry) => entry.id === laneParam) ? laneParam as DeskLaneId : 'all';
  const laneLabel = DESK_LANES.find((entry) => entry.id === lane)?.label ?? 'All';
  const laneEntries = lane === 'all' ? railEntries : railEntries.filter((entry) => entry.lane === lane);
  const itemParam = get('item');
  const selectedEntry = laneEntries.find((entry) => entry.id === itemParam) ?? laneEntries[0] ?? null;
  const selectedIndex = selectedEntry ? laneEntries.findIndex((entry) => entry.id === selectedEntry.id) : -1;
  const previousEntry = laneEntries.length > 1 && selectedIndex >= 0 ? laneEntries[(selectedIndex - 1 + laneEntries.length) % laneEntries.length] : null;
  const nextEntry = laneEntries.length > 1 && selectedIndex >= 0 ? laneEntries[(selectedIndex + 1) % laneEntries.length] : null;
  const selectedTaskId = selectedEntry?.kind === 'work' ? selectedEntry.id : null;
  const selectedQueueKey = selectedEntry && selectedEntry.kind !== 'work' ? selectedEntry.id.replace(/^queue-/, '') : null;
  const selectedQueue = selectedQueueKey ? deskQueues.find((queue) => queue.key === selectedQueueKey) ?? null : null;

  const projects = (projectsResult.data ?? []) as TodayProject[];
  const floorProjects = projects.slice(0, 3);
  const stageFor = (project: TodayProject) => stages[Math.min(stages.length - 1, Math.max(0, Number(project.current_stage) || 0))]?.[0] ?? 'In progress';
  const progressFor = (project: TodayProject) => typeof project.progress === 'number'
    ? Math.max(0, Math.min(100, project.progress))
    : Math.round(((Number(project.current_stage) || 0) / (stages.length - 1)) * 100);

  // Next: confirmed bookings and open follow-ups inside the next seven days.
  const nextItems: NextItem[] = [];
  for (const row of (diary?.rows ?? []).filter((booking) => booking.status === 'confirmed' && new Date(booking.starts_at).getTime() >= now.getTime()).slice(0, 3)) {
    const at = new Date(row.starts_at);
    nextItems.push({
      key: `booking-${row.id}`,
      day: dayFormat.format(at),
      date: dateFormat.format(at),
      title: `${isBookingKind(row.kind) ? BOOKING_KINDS[row.kind] : 'Visit'} · ${row.name}`,
      meta: `${timeFormat.format(at)} · Confirmed booking`,
      href: '/bookings?view=upcoming#booking-diary',
      at: at.getTime()
    });
  }
  const followups = (followupsResult?.data ?? []) as { id: string; customer_name: string | null; reason: string | null; detail: string | null; due_on: string | null; status: string }[];
  for (const row of followups) {
    if (!row.due_on || row.due_on > week.aheadTo) continue;
    const at = new Date(`${row.due_on}T12:00:00Z`);
    if (!Number.isFinite(at.getTime())) continue;
    nextItems.push({
      key: `followup-${row.id}`,
      day: dayFormat.format(at),
      date: dateFormat.format(at),
      title: `Follow up with ${row.customer_name || 'a client'}`,
      meta: (row.reason || row.detail || 'Open the follow-up to review it').slice(0, 100),
      href: '/follow-ups',
      at: at.getTime()
    });
  }
  const upcoming = nextItems.sort((a, b) => a.at - b.at).slice(0, 4);

  const leads = (leadsResult?.data ?? []) as { stage: OpportunityStage; value_pence: number | null; next_on: string | null }[];
  const openLeads = leads.filter((lead) => isOpenStage(lead.stage));
  const pipelinePence = openLeads.reduce((sum, lead) => sum + (lead.value_pence ?? 0), 0);
  const moved = (movedResult.data ?? []) as { title: string; closed_at: string }[];
  const stats = [
    { label: 'Tasks done', value: doneResult.error ? '—' : String(doneResult.count ?? 0) },
    { label: 'Emails sent', value: sentResult.error ? '—' : String(sentResult.count ?? 0) },
    owner
      ? { label: 'Open pipeline', value: leadsResult?.error ? '—' : formatPounds(pipelinePence) }
      : { label: 'Needs you', value: String(needsCount) }
  ];

  const unavailable = Boolean(openTasksResult.error || projectsResult.error);
  const dateLine = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' }).format(now);
  const greeting = clockGreeting(now);
  const heading = owner ? `${greeting}, John` : greeting;
  const waitingInLane = lane === 'all' ? needsCount : laneEntries.reduce((sum, entry) => sum + (entry.count ?? 1), 0);
  const progressText = selectedEntry
    ? `Decision ${selectedIndex + 1} of ${laneEntries.length} · ${waitingInLane} waiting`
    : lane === 'all' ? 'All clear · 0 waiting' : `${laneLabel} · 0 waiting`;

  const lanes: DeskLane[] = DESK_LANES.map((entry) => ({
    id: entry.id,
    label: entry.label,
    // A lane keeps the open decision when it belongs there, as the sample desk does.
    href: deskHref({
      lane: entry.id,
      item: selectedEntry && (entry.id === 'all' || selectedEntry.lane === entry.id) ? selectedEntry.id : null
    }),
    active: lane === entry.id
  }));
  const deskItems: DeskItem[] = laneEntries.map((entry) => ({
    id: entry.id,
    href: deskHref({ item: entry.id, lane }),
    kind: entry.kind,
    kindLabel: entry.kindLabel,
    title: entry.title,
    meta: entry.meta,
    current: selectedEntry?.id === entry.id,
    count: entry.count
  }));

  const sheet = selectedTaskId
    ? <Suspense fallback={<SheetLoading index={selectedIndex} total={laneEntries.length} />}>
      <SelectedTaskSheet db={db} taskId={selectedTaskId} owner={owner} uid={uid}
        index={selectedIndex} total={laneEntries.length} />
    </Suspense>
    : selectedQueue
      ? <article className="dsk-sheet" id="today-sheet" tabIndex={-1} aria-label="Selected decision">
        <dl className="dsk-titleblock">
          <div><dt>Kind</dt><dd>{selectedQueue.kindLabel}</dd></div>
          <div><dt>Waiting</dt><dd>{selectedQueue.count}</dd></div>
          <div><dt>Sheet</dt><dd>{pad2(selectedIndex + 1)} / {pad2(laneEntries.length)}</dd></div>
        </dl>
        <div className="dsk-queue-sheet">
          <p className="dsk-kicker">{selectedQueue.kindLabel} · In the queue</p>
          <h2>{selectedQueue.label}<span className="dsk-dot" aria-hidden="true">.</span></h2>
          <p className="dsk-why">{selectedQueue.hint}. {selectedQueue.count === 1 ? 'One is waiting for you.' : `${selectedQueue.count} are waiting for you.`}</p>
          <p className="dsk-detail">These decisions have their own page so you can read each one in full and answer it there. Nothing is sent from this desk.</p>
          <div className="dsk-action-row">
            <Link className="dsk-btn dsk-btn--accent" href={selectedQueue.href}>{selectedQueue.openLabel} <ArrowRight size={16} aria-hidden="true" /></Link>
          </div>
        </div>
      </article>
      : <article className="dsk-sheet dsk-sheet--clear" id="today-sheet" tabIndex={-1} aria-label="Selected decision">
        <span className="dsk-clear-mark" aria-hidden="true"><Check size={24} strokeWidth={1.8} /></span>
        <p className="dsk-kicker">{lane === 'all' ? 'All clear' : `${laneLabel} · Nothing waiting`}</p>
        <h2>{lane === 'all'
          ? <>You’re clear<span className="dsk-dot" aria-hidden="true">.</span></>
          : <>Nothing in this lane<span className="dsk-dot" aria-hidden="true">.</span></>}</h2>
        <p className="dsk-detail">{lane === 'all'
          ? owner
            ? 'Nothing is waiting for your decision today. New work appears here when Robin finishes a draft or a task fails.'
            : 'Nothing is waiting for your decision today.'
          : `No ${laneLabel.toLowerCase()} decisions are waiting for you right now.`}</p>
        <div className="dsk-action-row">
          <Link className="dsk-btn dsk-btn--ghost" href="/work">See what is moving <ArrowRight size={16} aria-hidden="true" /></Link>
          {lane !== 'all' && <Link className="dsk-btn dsk-btn--ghost" href={deskHref({})}>Show all decisions</Link>}
        </div>
      </article>;

  const studio = <section className="dsk-floor" aria-labelledby="in-studio-title">
    <div className="dsk-floor-head">
      <div>
        <p className="dsk-eyebrow">In the studio</p>
        <h2 id="in-studio-title">The studio floor<span className="dsk-dot" aria-hidden="true">.</span></h2>
      </div>
      <Link className="dsk-floor-link" href="/projects">All projects <ArrowRight size={14} aria-hidden="true" /></Link>
    </div>
    {floorProjects.length > 0
      ? <div className="dsk-floor-grid">
        {floorProjects.map((project) => {
          const image = projectImageSrc(project);
          const progress = progressFor(project);
          return <article className="dsk-proj" key={project.id}>
            <figure data-plate={image ? undefined : 'true'}>
              {image
                ? <img src={image} alt="" />
                : <span className="dsk-proj-plate" aria-hidden="true">{(project.title || 'Studio').slice(0, 1).toUpperCase()}</span>}
            </figure>
            <div className="dsk-proj-body">
              <p className="dsk-proj-kicker">{project.project_type || 'Project'} · {project.location || 'Nottingham'}</p>
              <h3><Link href={`/projects/${project.id}`}>{project.title}</Link></h3>
              <p className="dsk-proj-meta">{[project.client_name, stageFor(project)].filter(Boolean).join(' · ')}</p>
              <div className="dsk-proj-bar">
                <span className="dsk-dim" role="img" aria-label={`${progress}% complete`}><i style={{ width: `${progress}%` }} /></span>
                <em>{progress}%</em>
              </div>
            </div>
          </article>;
        })}
      </div>
      : <p className="dsk-floor-empty">No projects yet. New projects appear here with their stage and progress.</p>}
    <div className="dsk-floor-cols">
      <div className="dsk-next">
        <h3>Next<span className="dsk-dot" aria-hidden="true">.</span></h3>
        {upcoming.length > 0
          ? <ol>
            {upcoming.map((item) => <li key={item.key}>
              <span className="dsk-next-date"><strong>{item.day}</strong>{item.date}</span>
              <span className="dsk-next-copy"><strong><Link href={item.href}>{item.title}</Link></strong><small>{item.meta}</small></span>
            </li>)}
          </ol>
          : <>
            <p className="dsk-floor-empty">Nothing booked or due in the next seven days.</p>
            <p className="dsk-next-links"><Link href="/bookings">Bookings</Link>{owner && <><span aria-hidden="true">·</span><Link href="/follow-ups">Follow-ups</Link></>}</p>
          </>}
      </div>
      <div className="dsk-week">
        <h3>This week<span className="dsk-dot" aria-hidden="true">.</span></h3>
        <dl className="db-week-stats">
          {stats.map((stat) => <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{stat.value}</dd>
          </div>)}
        </dl>
        <ul className="dsk-moved">
          {moved.map((item) => <li key={item.title}>
            <strong>{item.title}</strong>
            <p>Completed {ukDate.format(new Date(item.closed_at))}</p>
          </li>)}
          {moved.length === 0 && <li>
            <p>No tasks have closed yet this week. Finished work will be listed here.</p>
          </li>}
        </ul>
        <p className="dsk-week-foot">
          {owner
            ? <><Link href="/brief">Weekly brief <ArrowRight size={14} aria-hidden="true" /></Link><Link href="/approvals">Open approvals <ArrowRight size={14} aria-hidden="true" /></Link></>
            : <><span>{week.label}</span><Link href="/work?filter=done">See completed work <ArrowRight size={14} aria-hidden="true" /></Link></>}
        </p>
      </div>
    </div>
  </section>;

  return <>
    <RefreshWorkspace />
    {unavailable && <p role="alert" className="db-notice db-notice--alert">Some studio records could not be loaded. Refresh to try again.</p>}
    <DeskLanding
      theme={deskTheme}
      dateLine={`${dateLine} · Nottingham`}
      greeting={heading}
      lede="One thing at a time. Here is what needs you first."
      headLinks={<nav className="db-head-links" aria-label="Today pages">
        {owner
          ? <><Link href="/brief">Weekly brief</Link><Link href="/approvals">Approvals</Link></>
          : <><Link href="/work">Work queue</Link><Link href="/bookings">Bookings</Link></>}
      </nav>}
      stats={[
        { label: 'Waiting', value: String(needsCount) },
        { label: 'Moving', value: String(projects.length) },
        { label: 'Ahead', value: String(upcoming.length) }
      ]}
      lanes={lanes}
      waiting={needsCount}
      items={deskItems}
      railEmpty={lane === 'all' ? 'Nothing is waiting for you.' : `No ${laneLabel.toLowerCase()} decisions are waiting.`}
      railFoot={deskTotal > 0 && needs.length > needsShown.length
        ? <Link className="dsk-rail-more" href="/work?filter=review">View all {needs.length} work decisions <ArrowUpRight size={14} aria-hidden="true" /></Link>
        : undefined}
      progressText={progressText}
      prevHref={previousEntry ? deskHref({ item: previousEntry.id, lane }) : null}
      nextHref={nextEntry ? deskHref({ item: nextEntry.id, lane }) : null}
      sheet={sheet}
      studioSummary={`${projects.length} ${projects.length === 1 ? 'project' : 'projects'} moving · ${upcoming.length} ${upcoming.length === 1 ? 'thing' : 'things'} ahead · ${needsCount} waiting`}
      studio={studio}
    />
  </>;
}
