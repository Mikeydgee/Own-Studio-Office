import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { requireMember } from '../../lib/access';
import { modelConfigured, outboundConfigured } from '../../lib/config';
import { openPipelineStages, pipelineLimit, weekWindowIso } from '../../lib/brief';
import { formatPounds, isOpenStage, type OpportunityStage } from '../../lib/growth';
import { taskStatusLabel, team, ukDate, type Task } from '../../lib/studio';
import { readWaitingCounts } from '../../lib/waiting';
import { readBookingDiary } from '../../lib/booking-diary';
import { BOOKING_KINDS, isBookingKind } from '../../lib/booking';
import { systemClient } from '../../lib/supabase';
import { readLatestTaskQuestions, type TaskQuestion } from '../../lib/task-questions';
import { stages } from '../../lib/project';
import { projectImageSrc } from '../../lib/project-image';
import { isUuid } from '../../lib/rollout/shared';
import { TaskReview } from '../task-review';
import { RefreshWorkspace } from '../refresh-workspace';
import { loadTaskReviewData, TASK_FULL_SELECT, type TaskReviewData } from '../work/review-data';

type Query = Record<string, string | string[] | undefined>;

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

function clockGreeting(now: Date) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/London' }).format(now));
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Today: what needs you, in the studio, next and this week, from live studio
 * records. The first waiting work decision opens in the review panel beside
 * the list; picking another swaps the panel without leaving the page.
 */
export async function TodayScreen({ params }: { params: Query }) {
  const { db, owner, uid } = await requireMember();
  const get = (key: string) => (typeof params[key] === 'string' ? params[key] as string : undefined);
  const itemParam = get('item');
  const selectedParam = itemParam && isUuid(itemParam) ? itemParam : null;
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
  const extraQueues = owner && counts ? [
    { label: 'Customer questions', count: counts.questions, href: '/questions', hint: 'Questions from clients waiting for an answer' },
    { label: 'Follow-ups due', count: counts.followups, href: '/follow-ups', hint: 'Gentle nudges for open conversations' },
    { label: 'Templates to approve', count: counts.templates, href: '/templates', hint: 'Client email templates waiting for sign-off' },
    { label: 'Documents to review', count: counts.documents, href: '/knowledge', hint: 'Policies and guides waiting for a review' }
  ].filter((queue) => queue.count > 0) : [];
  const needsCount = needs.length + extraQueues.reduce((sum, queue) => sum + queue.count, 0);
  const needsShown = needs.slice(0, 8);

  const selectedId = selectedParam && needs.some((task) => task.id === selectedParam) ? selectedParam : needs[0]?.id ?? null;
  let selectedTask: Task | null = null;
  let reviewData: TaskReviewData | null = null;
  let taskQuestion: TaskQuestion | undefined;
  if (selectedId) {
    const { data } = await db.from('studio_tasks').select(TASK_FULL_SELECT).eq('id', selectedId).maybeSingle();
    selectedTask = (data ?? null) as Task | null;
    if (selectedTask) {
      const [bundle, questions] = await Promise.all([
        loadTaskReviewData(db, selectedTask, owner, {}),
        readLatestTaskQuestions(db, [selectedTask.id])
      ]);
      reviewData = bundle;
      taskQuestion = questions.questions[selectedTask.id];
    }
  }

  const projects = (projectsResult.data ?? []) as TodayProject[];
  const featured = projects[0] ?? null;
  const featureImage = featured ? projectImageSrc(featured) : null;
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

  const unavailable = Boolean(openTasksResult.error || projectsResult.error || reviewData?.unavailable);
  const dateLine = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' }).format(now);
  const greeting = clockGreeting(now);
  const heading = owner ? `${greeting}, John` : greeting;

  return <div className="db-today">
    <RefreshWorkspace />
    <header className="db-today-head">
      <div>
        <p className="db-eyebrow">{dateLine} <span aria-hidden="true">·</span> Nottingham</p>
        <h1>{heading}<span className="db-period" aria-hidden="true" /></h1>
        <p className="db-lede">A clear view of what needs you, what is moving, and what comes next.</p>
      </div>
      <nav className="db-head-links" aria-label="Today pages">
        {owner
          ? <>
            <Link href="/brief">Weekly brief</Link>
            <Link href="/approvals">Approvals</Link>
          </>
          : <>
            <Link href="/work">Work queue</Link>
            <Link href="/bookings">Bookings</Link>
          </>}
      </nav>
    </header>

    {unavailable && <p role="alert" className="db-notice db-notice--alert">Some studio records could not be loaded. Refresh to try again.</p>}

    <section className="db-needs" aria-labelledby="needs-title">
      <div className="db-needs-head">
        <div className="db-needs-title">
          <h2 id="needs-title">Needs you</h2>
          <span className="db-count" aria-label={`${needsCount} waiting`}>{needsCount}</span>
        </div>
        <p className="db-needs-hint">In the order they matter.</p>
      </div>

      <div className="db-needs-grid">
        <div className="db-needs-list">
          {needsShown.map((task, index) => {
            const selected = task.id === selectedId;
            return <Link
              key={task.id}
              href={`/?item=${task.id}#today-review`}
              className="db-need-row"
              data-selected={selected ? 'true' : undefined}
              aria-current={selected ? 'true' : undefined}
              prefetch={false}
            >
              <span className="db-rank" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <span className="db-need-body">
                <span className="db-need-kind">Work decision <span aria-hidden="true">·</span> {task.lane} <span aria-hidden="true">·</span> {team[task.agent].name}</span>
                <span className="db-need-title">{task.title}</span>
                <span className="db-need-meta">
                  {taskStatusLabel[task.status]}{task.due_at ? ` · Review by ${ukDate.format(new Date(task.due_at))}` : ''}
                </span>
              </span>
              <span className="db-need-arrow" aria-hidden="true"><ArrowRight size={16} /></span>
            </Link>;
          })}

          {needs.length > needsShown.length && <Link className="db-need-row db-need-row--queue db-needs-more" href="/work?filter=review">
            <span className="db-need-body">
              <span className="db-need-title">View all {needs.length} work decisions</span>
              <span className="db-need-meta">Open the full queue in Work to filter, assign or search it.</span>
            </span>
            <span className="db-need-arrow" aria-hidden="true"><ArrowUpRight size={16} /></span>
          </Link>}

          {needs.length === 0 && <div className="db-needs-empty">
            <p className="db-needs-empty-title">You are clear for now.</p>
            <p>No work decisions are waiting. New work appears here when Robin finishes a draft or a task fails.</p>
            <Link href="/work">See what is moving <ArrowRight size={14} aria-hidden="true" /></Link>
          </div>}

          {extraQueues.length > 0 && <>
            <p className="db-needs-divider">Also waiting on you</p>
            <ul className="db-extra-queue">
              {extraQueues.map((queue) => <li key={queue.href}>
                <Link className="db-need-row db-need-row--queue" href={queue.href}>
                  <span className="db-need-body">
                    <span className="db-need-title">{queue.label}</span>
                    <span className="db-need-meta">{queue.hint}</span>
                  </span>
                  <span className="db-rank" aria-label={`${queue.count} waiting`}>{queue.count}</span>
                  <span className="db-need-arrow" aria-hidden="true"><ArrowUpRight size={16} /></span>
                </Link>
              </li>)}
            </ul>
          </>}
        </div>

        <aside className="db-today-review" id="today-review" aria-label="Selected need">
          {selectedTask && reviewData
            ? <TaskReview
              task={selectedTask} mail={reviewData.mail} model={modelConfigured()} outbound={owner && outboundConfigured()}
              owner={owner} history={reviewData.history} viewer={uid} files={reviewData.files} templates={reviewData.templates}
              handoffs={reviewData.handoffs} handoffTasks={reviewData.handoffTasks} mailboxes={reviewData.mailboxes}
              taskQuestion={taskQuestion} chatMessageId={reviewData.chatMessageId} audit={reviewData.audit}
              taskHref={`/work?task=${selectedTask.id}#review`}
            />
            : <div className="db-panel db-work-placeholder" id="review">
              <p className="db-eyebrow">Review</p>
              <h2>{selectedId ? 'Task unavailable' : 'Nothing to review'}</h2>
              <p>{selectedId
                ? 'This task could not be loaded into the review panel. Refresh to try again.'
                : 'When work needs a decision, its full review opens here: the draft, the evidence, and the buttons to approve or ask for changes.'}</p>
            </div>}
        </aside>
      </div>
    </section>

    <section className="db-studio-strip" aria-labelledby="in-studio-title">
      {featured
        ? <figure className="db-feature" data-plate={featureImage ? undefined : 'true'}>
          {featureImage
            ? <img src={featureImage} alt="" loading="lazy" />
            : <span className="db-feature-plate" aria-hidden="true">{(featured.title || 'Studio').slice(0, 1).toUpperCase()}</span>}
          <figcaption>
            <p className="db-eyebrow">In the studio <span aria-hidden="true">·</span> {featured.location || 'Nottingham'}</p>
            <h3><Link href={`/projects/${featured.id}`}>{featured.title}</Link></h3>
            <p>{stageFor(featured)} · {progressFor(featured)}% complete{featured.client_name ? ` · ${featured.client_name}` : ''}</p>
          </figcaption>
        </figure>
        : <div className="db-feature db-feature--empty"><p>No projects yet. New projects will appear here with their stage and progress.</p></div>}
      <div className="db-studio-copy">
        <div className="db-section-head">
          <h2 id="in-studio-title">In the studio<span className="db-period" aria-hidden="true" /></h2>
          <Link href="/projects">All projects <ArrowRight size={14} aria-hidden="true" /></Link>
        </div>
        <p className="db-section-lede">
          {projects.length
            ? `${projects.length} ${projects.length === 1 ? 'project is' : 'projects are'} in view. Here is where each one stands.`
            : 'Project photos, stages and progress appear here as soon as a project is added.'}
        </p>
        {projects.length > 0 && <ul className="db-project-rows">
          {projects.map((project) => {
            const progress = progressFor(project);
            return <li key={project.id}>
              <Link className="db-project-row" href={`/projects/${project.id}`}>
                <span className="db-project-row-copy">
                  <strong>{project.title}</strong>
                  <small>{[project.client_name || project.project_type, stageFor(project)].filter(Boolean).join(' · ')}</small>
                </span>
                <span className="db-project-row-bar">
                  <span className="db-bar" data-tone={project.id === featured?.id ? 'clay' : 'ink'} role="img" aria-label={`${progress}% complete`}>
                    <span style={{ width: `${progress}%` }} />
                  </span>
                  <small>{progress}%</small>
                </span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </li>;
          })}
        </ul>}
      </div>
    </section>

    <section className="db-quiet-grid" aria-label="Looking ahead">
      <div className="db-quiet-col">
        <div className="db-section-head">
          <h2>Next<span className="db-period" aria-hidden="true" /></h2>
          <span className="db-section-aside">After today</span>
        </div>
        {upcoming.length > 0
          ? <ul className="db-next-list">
            {upcoming.map((item) => <li key={item.key}>
              <span className="db-next-date"><strong>{item.day}</strong><span>{item.date}</span></span>
              <span className="db-next-copy"><strong><Link href={item.href}>{item.title}</Link></strong><small>{item.meta}</small></span>
            </li>)}
          </ul>
          : <div className="db-empty db-empty--quiet">
            <p>Nothing booked or due in the next seven days.</p>
            <p><Link className="db-link" href="/bookings">Bookings</Link>{owner && <> <span aria-hidden="true">·</span> <Link className="db-link" href="/follow-ups">Follow-ups</Link></>}</p>
          </div>}
      </div>
      <div className="db-quiet-col">
        <div className="db-section-head">
          <h2>This week<span className="db-period" aria-hidden="true" /></h2>
          {owner
            ? <Link href="/brief">Weekly brief <ArrowRight size={14} aria-hidden="true" /></Link>
            : <span className="db-section-aside">{week.label}</span>}
        </div>
        <dl className="db-week-stats">
          {stats.map((stat) => <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>{stat.value}</dd>
          </div>)}
        </dl>
        <ul className="db-week-notes">
          {moved.map((item) => <li key={item.title}>
            <strong>{item.title}</strong>
            <p>Completed {ukDate.format(new Date(item.closed_at))}</p>
          </li>)}
          {moved.length === 0 && <li>
            <span className="db-label">This week</span>
            <p>No tasks have closed yet this week. Finished work will be listed here.</p>
          </li>}
        </ul>
        <p className="db-week-foot">
          {owner
            ? <Link href="/approvals">Open approvals <ArrowRight size={14} aria-hidden="true" /></Link>
            : <Link href="/work?filter=done">See completed work <ArrowRight size={14} aria-hidden="true" /></Link>}
        </p>
      </div>
    </section>
  </div>;
}
