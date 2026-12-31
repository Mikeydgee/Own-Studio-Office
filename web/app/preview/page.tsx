import { notFound } from 'next/navigation';
import type { ComponentProps } from 'react';
import { Dashboard, type DashboardParams } from '../dashboard';
import { Integrations } from '../integrations/view';
import { Enquiries } from '../enquiries/view';
import { GrowthView } from '../growth/view';
import { QuestionsView } from '../questions/view';
import { FollowupsView } from '../follow-ups/view';
import { OfficeView } from '../office/view';
import { BriefView } from '../brief/view';
import { CustomerLookup, CustomerView } from '../customers/view';
import { SearchView } from '../search/view';
import { ProjectIndex, ProjectOverview } from '../projects/views';
import type { Project } from '../../lib/project';
import { Shell } from '../shell';
import { RobinHome } from '../robin-home';
import { MichaelChat } from '../michael-chat/chat';
import { sampleChatFollowUps } from '../../lib/chat-followups';
import type { ChatMessage } from '../../lib/chat';
import { showWorkQueue } from '../../lib/robin-home';
import { sampleEnabled } from '../../lib/web-security';
import { studioAuthConfigured } from '../../lib/config';
import type { Enquiry, Task } from '../../lib/studio';
import type { Handoff, HandoffMapTasks } from '../../lib/handoffs';
import type { TaskQuestion } from '../../lib/task-questions';
import type { OfficeWork } from '../../lib/office';
import type { Campaign, GrowthReviewRecord, Opportunity, SocialPost } from '../../lib/growth';
import type { WeeklyBrief } from '../../lib/brief';
import { demoCustomer } from '../../lib/customer';
import { demoSearch } from '../../lib/search';
import { searchScope } from '../../lib/search-target';
import type { EnquiryWatch } from '../growth/view';
import { demoWaitingCount, loadDemoQuestions, loadDraftKnowledge } from '../../lib/question-data';
import { demoDueFollowupCount, getFollowupRepository, loadDemoFollowups } from '../../lib/followup-data';
import { syncFollowups } from '../../lib/followup-sync';
import { suggestAnswer, type AnswerDraft } from '../../lib/questions';

export const dynamic = 'force-dynamic';

const fixture = { created_at: '2026-12-08T09:00:00Z', due_at: null, result: null, source_ref: null, source_email: null };
const tasks: Task[] = [
  { ...fixture, id: 'sample-brief', lane: 'eDesign', status: 'review', agent: 'pam',
    title: 'Review the bedroom brief', detail: 'The sample brief and photographs are in. The measured plan shows the wall lengths and window positions. Ceiling height is missing.',
    due_at: '2026-12-09T12:00:00Z', source_ref: 'ED-024',
    result: 'Request the ceiling height before booking the consultation.\n\nThanks for sending the photos and plan. Could you confirm the ceiling height so we can check the layout before your consultation?' },
  { ...fixture, id: 'sample-sourcing', lane: 'Home', agent: 'meredith', status: 'running',
    title: 'Compare lighting and joinery samples', detail: 'Compare the shortlisted supplier options for lead time, finish and price.', due_at: '2026-12-11T12:00:00Z' },
  { ...fixture, id: 'sample-finance', lane: 'Studio', agent: 'oscar', status: 'queued',
    title: 'Prepare the weekly money review', detail: 'Summarise cash position and flag supplier bills that need attention.' },
  { ...fixture, id: 'sample-site', lane: 'Commercial', agent: 'nick', status: 'review',
    title: 'Review the portal release notes', detail: 'Confirm that the sample project flows and notification templates have been checked.',
    result: 'The preview is ready for John to review. Confirm the intended release window and rollback plan.' },
  { ...fixture, id: 'sample-handoff-michael', lane: 'Home', agent: 'michael', status: 'done',
    title: 'Ceiling height needed for the bedroom',
    detail: 'The ceiling height is confirmed. The sample brief is ready for the detail check.',
    created_at: '2026-12-09T10:30:00Z' },
  { ...fixture, id: 'sample-handoff-return', lane: 'Home', agent: 'michael', status: 'review',
    title: 'Lighting check ready for review',
    detail: 'Holly Daze checked the window and lighting plan. John must review the result before the brief is closed.',
    created_at: '2026-12-10T11:30:00Z' },
  { ...fixture, id: 'sample-handoff-nick', lane: 'Commercial', agent: 'nick', status: 'done',
    title: 'Check the portal release date',
    detail: 'Kent C Strait checked the portal release date. The request is complete on the digital desk.',
    created_at: '2026-12-09T12:00:00Z' }
];

const sampleHandoffs: Handoff[] = [
  {
    id: 'sample-hop-pam', chain_id: 'sample-chain-a', parent_id: null,
    source_task_id: 'sample-brief', task_id: 'sample-handoff-michael', hop: 1,
    from_agent: 'pam', to_agent: 'michael', subject: 'Ceiling height needed for the bedroom',
    message: 'The measured plan has the wall lengths and window positions, but the ceiling height is missing. Please ask John to confirm it before the layout check.',
    payload: { task_id: 'sample-brief', reference: 'ED-024', summary: 'Ceiling height is the only missing measurement.' },
    exception_reason: null, sensitive: false, status: 'completed', created_by: null,
    created_at: '2026-12-09T09:30:00Z', accepted_at: '2026-12-09T09:35:00Z', completed_at: '2026-12-09T10:30:00Z'
  },
  {
    id: 'sample-hop-meredith', chain_id: 'sample-chain-a', parent_id: 'sample-hop-pam',
    source_task_id: 'sample-handoff-michael', task_id: 'sample-sourcing', hop: 2,
    from_agent: 'michael', to_agent: 'meredith', subject: 'Check the window and lighting plan',
    message: 'Use the confirmed ceiling height. Check the window position and the lighting plan, then return the result to Robin Banks.',
    payload: { task_id: 'sample-handoff-michael', reference: 'ED-024', summary: 'Check the window position and lighting plan against the new height.' },
    exception_reason: null, sensitive: false, status: 'accepted', created_by: null,
    created_at: '2026-12-09T10:40:00Z', accepted_at: '2026-12-09T10:45:00Z', completed_at: null
  },
  {
    id: 'sample-hop-return', chain_id: 'sample-chain-a', parent_id: 'sample-hop-meredith',
    source_task_id: 'sample-sourcing', task_id: 'sample-handoff-return', hop: 3,
    from_agent: 'meredith', to_agent: 'michael', subject: 'Lighting check ready for review',
    message: 'The window and lighting check is complete. The sample brief is ready for John to review.',
    payload: { task_id: 'sample-sourcing', summary: 'The window and lighting check is ready for John to review.' },
    exception_reason: null, sensitive: false, status: 'queued', created_by: null,
    created_at: '2026-12-10T11:30:00Z', accepted_at: null, completed_at: null
  },
  {
    id: 'sample-hop-nick', chain_id: 'sample-chain-b', parent_id: null,
    source_task_id: 'sample-brief', task_id: 'sample-handoff-nick', hop: 1,
    from_agent: 'pam', to_agent: 'nick', subject: 'Check the portal release date',
    message: 'Confirm the portal release date before the sample brief is closed.',
    payload: { task_id: 'sample-brief', reference: 'ED-024', summary: 'Confirm the portal release date.' },
    exception_reason: 'Kent C Strait owns the portal release check and the date is needed for the sample brief.',
    sensitive: false, status: 'completed', created_by: null,
    created_at: '2026-12-09T11:00:00Z', accepted_at: '2026-12-09T11:05:00Z', completed_at: '2026-12-09T12:00:00Z'
  }
];

const sampleTaskQuestion: TaskQuestion = {
  id: 'sample-task-question', task_id: 'sample-brief', asked_by: 'pam',
  question: 'Which curtain heading did the client choose: pencil pleat or wave? The window plan is ready, but the heading changes the fabric quantity.',
  status: 'waiting', answer: null,
  asked_at: '2026-12-10T12:00:00Z', answered_at: null
};

const sampleAnsweredQuestion: TaskQuestion = {
  id: 'sample-answered-question', task_id: 'sample-site', asked_by: 'nick',
  question: 'Which portal release window should the client see: 17 or 18 December?',
  status: 'answered', answer: 'Use the 18 December window. The client confirmed it in the release note.',
  asked_at: '2026-12-10T09:00:00Z', answered_at: '2026-12-10T10:00:00Z'
};

const sampleChatMessages: ChatMessage[] = [
  {
    id: 'sample-chat-owner', author: 'owner', state: 'sent', attachments: [],
    body: 'What is next for the bedroom brief?', created_at: '2026-12-10T09:10:00Z'
  },
  {
    id: 'sample-chat-robin', author: 'michael', state: 'sent', attachments: [],
    body: 'The bedroom brief still needs the ceiling height before the layout check. The curtain heading also needs a choice.',
    created_at: '2026-12-10T09:10:30Z', followUpKind: 'blocker',
    suggestions: [
      { label: 'Ask Pam for the brief', prompt: 'Show me what the bedroom brief still needs before the layout check, and who is waiting on it.' },
      { label: 'Chase the ceiling height', prompt: 'Draft a short message to the client to ask for the bedroom ceiling height so the layout check can start.' },
      { label: 'Compare curtain headings', prompt: 'Compare pencil pleat and wave curtain headings for the bedroom and tell me what each means for the fabric quantity.' }
    ]
  }
];

const officeSampleTime = new Date('2026-12-10T10:00:00Z');
const officeWork: OfficeWork[] = tasks.flatMap(({ id, title, lane, agent, status, due_at }) => {
  if (status === 'done') return [];
  return [{ agent, open_tasks: 1, task: { id, title, lane, status, due_at,
    claimed_at: status === 'running' ? '2026-12-10T09:59:48Z' : null }, typical_draft_seconds: status === 'running' ? 26 : null }];
});

const enquiries: Enquiry[] = [
  { id: 'sample-enquiry-home', reference: 'ENQ-024', contact_name: 'Alex Sample',
    email: 'alex@example.com', phone: '01632 960123', enquiry_type: 'Residential',
    brief: 'We are looking to refresh a south-facing living room and would like advice on layout, colour and lighting.',
    status: 'New', received_at: '2026-12-08T10:00:00Z', company: null, account_status: null, account_match: 'unmatched' },
  { id: 'sample-enquiry-retail', reference: 'ENQ-025', contact_name: 'Sam Sample',
    email: 'sam@example.com', phone: '01632 960124', enquiry_type: 'Commercial',
    brief: 'We would like to discuss a new shop fit-out and an initial consultation on the proposed layout.',
    status: 'New', received_at: '2026-12-07T10:00:00Z', company: 'Sample Shop', account_status: 'active', account_match: 'matched' }
];

const rawOpportunities: Opportunity[] = [
  { id: 'sample-lead-garden', name: 'Garden room, West Bridgford', channel: 'website', stage: 'scoping',
    value_pence: 1_850_000, contact_name: 'Alex Sample', source_note: 'Website enquiry, 8 December',
    next_step: 'Send the fee proposal', next_on: '2026-12-12', last_contact_on: '2026-12-08',
    lesson: null, outcome_on: null, created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-10T10:00:00Z' },
  { id: 'sample-lead-retail', name: 'Shop refit, Derby', channel: 'referral', stage: 'proposal',
    value_pence: 4_200_000, contact_name: 'Sam Sample', source_note: 'Referred by Alex',
    next_step: 'Call after the proposal', next_on: '2026-12-10', last_contact_on: '2026-12-09',
    lesson: null, outcome_on: null, created_at: '2026-12-02T10:00:00Z', updated_at: '2026-12-09T10:00:00Z' },
  { id: 'sample-lead-let', name: 'Holiday let styling', channel: 'instagram', stage: 'new',
    value_pence: 800_000, contact_name: 'Mia Sample', source_note: 'Instagram message, 10 December',
    next_step: 'Ask for photos and dates', next_on: '2026-12-15', last_contact_on: null,
    lesson: null, outcome_on: null, created_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z' },
  { id: 'sample-lead-kitchen', name: 'Kitchen and snug', channel: 'repeat_client', stage: 'won',
    value_pence: 2_400_000, contact_name: 'Alex Sample', source_note: 'Previous client, 2024',
    next_step: null, next_on: null, last_contact_on: '2026-12-04',
    lesson: 'A short check-in call opened the next room.', outcome_on: '2026-12-04',
    created_at: '2026-11-20T10:00:00Z', updated_at: '2026-12-04T10:00:00Z' },
  { id: 'sample-lead-office', name: 'Office refresh, Nottingham', channel: 'google', stage: 'lost',
    value_pence: 1_500_000, contact_name: 'Chris Sample', source_note: 'Google search',
    next_step: null, next_on: null, last_contact_on: '2026-11-18',
    lesson: 'Our quote arrived late. They chose a local firm.', outcome_on: '2026-12-09',
    created_at: '2026-11-10T10:00:00Z', updated_at: '2026-12-09T10:00:00Z' }
];

const opportunities: Opportunity[] = rawOpportunities.map((lead) => ({
  ...lead,
  campaign_id: lead.id === 'sample-lead-garden' || lead.id === 'sample-lead-let' ? 'sample-campaign-winter'
    : lead.id === 'sample-lead-retail' || lead.id === 'sample-lead-kitchen' ? 'sample-campaign-open' : null,
  source_enquiry_id: lead.id === 'sample-lead-garden' ? 'sample-enquiry-home' : null
}));

const campaigns: Campaign[] = [
  { id: 'sample-campaign-winter', name: 'Winter room refresh', goal: 'Book three January consultations',
    channel: 'instagram', status: 'live', starts_on: '2026-12-01', ends_on: '2026-12-20',
    budget_pence: 60_000, notes: 'Three posts and one reel. The Friday post worked best.',
    created_at: '2026-11-25T10:00:00Z', updated_at: '2026-12-09T10:00:00Z' },
  { id: 'sample-campaign-open', name: 'Christmas open house', goal: 'Meet past clients and neighbours',
    channel: 'event', status: 'live', starts_on: '2026-12-12', ends_on: '2026-12-18',
    budget_pence: 45_000, notes: 'Invites sent to the last 40 clients.',
    created_at: '2026-11-28T10:00:00Z', updated_at: '2026-12-08T10:00:00Z' },
  { id: 'sample-campaign-build', name: 'New build outreach', goal: 'Meet two local developers',
    channel: 'linkedin', status: 'planned', starts_on: '2027-01-05', ends_on: null,
    budget_pence: 30_000, notes: null,
    created_at: '2026-12-06T10:00:00Z', updated_at: '2026-12-06T10:00:00Z' }
];

const socialPosts: SocialPost[] = [
  { id: 'sample-social-garden', channel: 'instagram',
    idea: 'Show the finished garden room and the window seat. Ask what room is next.',
    planned_on: '2026-12-12', status: 'planned', campaign_id: 'sample-campaign-winter', result_note: null,
    created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:00:00Z' },
  { id: 'sample-social-reel', channel: 'instagram',
    idea: 'A 20-second reel: before, in progress, after. Keep the sound low.',
    planned_on: '2026-12-16', status: 'idea', campaign_id: 'sample-campaign-winter', result_note: null,
    created_at: '2026-12-09T10:00:00Z', updated_at: '2026-12-09T10:00:00Z' },
  { id: 'sample-social-open', channel: 'event',
    idea: 'Post the open house invitation and ask past clients to bring a neighbour.',
    planned_on: '2026-12-10', status: 'posted', campaign_id: 'sample-campaign-open',
    result_note: 'Six replies. Two said they will come.',
    created_at: '2026-12-05T10:00:00Z', updated_at: '2026-12-10T10:00:00Z' }
];

const reviewFocus: GrowthReviewRecord = {
  month: '2026-12-01', focus: 'Reply to every new enquiry within one working day.',
  updated_at: '2026-12-10T10:00:00Z'
};

const watch: EnquiryWatch[] = [
  { id: 'sample-enquiry-home', name: 'Alex Sample', reference: 'ENQ-024', reason: 'reply', days: 3, quotePence: null },
  { id: 'sample-enquiry-retail', name: 'Sam Sample', reference: 'ENQ-025', reason: 'quote', days: 7, quotePence: 4_200_000 }
];

const sampleBrief: WeeklyBrief = {
  window: { from: '2026-12-05', to: '2026-12-11', weekStart: '2026-12-07', aheadTo: '2026-12-18', label: '5 – 11 December 2026' },
  enquiries: 3, enquiriesWaiting: 1,
  waitingEnquiries: [{ id: 'sample-enquiry-home', name: 'Alex Sample', reference: 'ENQ-024', received_at: '2026-12-08T10:00:00Z' }],
  questionsWaiting: 3, questionsAnswered: 4, questionsEmailed: 2,
  followupsDue: 9, followupsContacted: 3, followupsAhead: 2,
  won: [{ id: 'sample-lead-kitchen', name: 'Kitchen and snug', valuePence: 2_400_000,
    channel: 'repeat_client', lesson: 'A short check-in call opened the next room.' }],
  wonPence: 2_400_000,
  lost: [{ id: 'sample-lead-office', name: 'Office refresh, Nottingham', valuePence: 1_500_000,
    channel: 'google', lesson: 'Our quote arrived late. They chose a local firm.' }],
  lostPence: 1_500_000, openPence: 6_850_000, openLeads: 3,
  completed: 5, emailsSent: 7, liveCampaigns: 2, siteIdeas: 3,
  leadsAhead: [
    { id: 'sample-lead-garden', name: 'Garden room, West Bridgford', next_on: '2026-12-12',
      next_step: 'Send the fee proposal', value_pence: 1_850_000 },
    { id: 'sample-lead-retail', name: 'Shop refit, Derby', next_on: '2026-12-10',
      next_step: 'Call after the proposal', value_pence: 4_200_000 }
  ],
  focus: 'Answer 3 customer questions first. They are waiting on you.',
  feedConfigured: true, feedAvailable: true, unavailable: false
};

const sampleProgress = {
  'sample-enquiry-home': { enquiry_id: 'sample-enquiry-home', status: 'quoted' as const,
    owner_note: 'Sent the fee proposal after the site visit.', quote_pence: 2_400_000, quote_sent_on: '2026-12-05' }
};

const sampleProject: Project = {
  id: 'sample-residential', title: 'Garden Room Residence', project_type: 'Residential',
  description: 'A considered refresh of a family home, opening up the ground floor and bringing warmth and texture into the rooms used most often.',
  rooms: ['Kitchen', 'Living room', 'Garden room'], location: 'West Bridgford, Nottingham',
  budget: '£74,000', budget_label: 'Interiors and joinery', start_date: '2026-10-06', target_date: null,
  client_name: 'Alex Sample', client_company: null, team: ['John Neal — Design Director', 'Holly Daze — Project Supervisor'],
  current_stage: 3, progress: 58, status: 'active', open_snags: 1, renders_url: null, signoff_status: null,
  signoff_note: null, source_ref: 'ENQ-024', source_brief: 'Refresh the kitchen, living room and garden room. Allow £74,000 for interiors and joinery.',
  version: 1
};

export default async function Preview({ searchParams }: {
  searchParams: Promise<DashboardParams & { project?: string; q?: string; kind?: string; name?: string; email?: string }>;
}) {
  if (!sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, studioAuthConfigured())) notFound();
  await syncFollowups(await getFollowupRepository());
  const params = await searchParams;
  if (params.view === 'desk') return <Shell active="today" owner preview inlineChat>
    <RobinHome sample waiting={{ reviewTasks: 2, documents: 0, templates: 0, questions: 1, followups: 1 }}
      conversation={<MichaelChat initial={sampleChatMessages} presentation="inline" sample draftScope="sample"
        initialFollowUps={sampleChatFollowUps} />} />
  </Shell>;
  const chainIds = new Set(sampleHandoffs
    .filter((row) => row.source_task_id === params.task || row.task_id === params.task)
    .map((row) => row.chain_id));
  const selectedHandoffs = params.task ? sampleHandoffs.filter((row) => chainIds.has(row.chain_id)) : [];
  const sampleHandoffTasks: HandoffMapTasks = Object.fromEntries(
    tasks.map(({ id, title, status, agent }) => [id, { id, title, status, agent }])
  );
  const view = params.view ?? '';
  const active = ['integrations', 'office', 'enquiries', 'questions', 'follow-ups', 'projects',
    'growth', 'brief', 'search', 'customer'].includes(view) ? view : 'today';
  const focusedQueue = active === 'today' && showWorkQueue(true, 'true', params);
  const shellActive = (active === 'customer' ? 'customers' : active) as ComponentProps<typeof Shell>['active'];
  const demoBoard = active === 'questions' ? await loadDemoQuestions() : null;
  const demoKnowledge = active === 'questions' ? await loadDraftKnowledge(null) : [];
  const demoFollowups = active === 'follow-ups' ? await loadDemoFollowups() : [];
  const waitingQuestions = active === 'today' && !focusedQueue ? await demoWaitingCount() : 0;
  const dueFollowups = active === 'today' && !focusedQueue ? await demoDueFollowupCount('2026-12-11') : 0;
  const pastAnswers = (demoBoard ?? []).flatMap((question) => question.status === 'answered' && question.answer
    ? [{ question: question.question, answer: question.answer }] : []);
  const drafts: Record<string, AnswerDraft> = Object.fromEntries((demoBoard ?? [])
    .filter((question) => question.status === 'waiting')
    .map((question): [string, AnswerDraft] =>
      [question.id, suggestAnswer(question.question, question.category, demoKnowledge, pastAnswers)]));
  return <Shell active={shellActive} owner preview>
    {active === 'brief' ? <BriefView brief={sampleBrief} notice={params.notice} emailReady={false} />
      : active === 'search' ? <SearchView groups={demoSearch(params.q ?? '', searchScope(params.kind, true))} query={params.q ?? ''} scope={searchScope(params.kind, true)} owner action="/preview?view=search" />
      : active === 'customer' ? (params.name || params.email
        ? <CustomerView profile={demoCustomer(params.name ?? 'Alex Sample')} today="2026-12-11"
          searchPath="/preview?view=search" lookupPath="/preview?view=customer" />
        : <CustomerLookup action="/preview?view=customer" />)
      : active === 'enquiries' ? <Enquiries rows={enquiries} configured preview owner requested={Boolean(params.enquiry)}
        progress={sampleProgress} today="2026-12-11"
        selected={enquiries.find((enquiry) => enquiry.id === params.enquiry)} /> : active === 'projects' ? params.project === sampleProject.id
      ? <ProjectOverview project={sampleProject} activity={[
        { id: 2, actor: 'Studio owner', text: 'Updated the design stage or progress.', created_at: '2026-12-08T10:00:00Z' },
        { id: 1, actor: 'Studio team', text: 'Created the project.', created_at: '2026-12-07T15:00:00Z' }
      ]} review={null} owner model={false} preview /> : <ProjectIndex rows={[sampleProject]} preview />
      : active === 'integrations' ? <Integrations preview />
      : active === 'questions' && demoBoard ? <QuestionsView questions={demoBoard} drafts={drafts} today="2026-12-11" origin="preview" />
      : active === 'follow-ups' ? <FollowupsView rows={demoFollowups} today="2026-12-11" notice={params.notice} sample />
      : active === 'growth' ? <GrowthView opportunities={opportunities} campaigns={campaigns} socialPosts={socialPosts}
        reviewFocus={reviewFocus} watch={watch} feedAvailable today="2026-12-11" preview />
      : active === 'office' ? <OfficeView work={officeWork} owner now={officeSampleTime} preview />
      : <Dashboard tasks={tasks} complete={tasks.filter((task) => task.status === 'done')} focusedQueue={focusedQueue}
        queuePage={typeof params.page === 'string' && /^\d{1,5}$/.test(params.page) ? Math.max(1, Number(params.page)) : 1} mail={[]} params={params} owner model={false} outbound={false} preview
        handoffs={selectedHandoffs} handoffTasks={sampleHandoffTasks}
        taskQuestions={{ 'sample-brief': sampleTaskQuestion, 'sample-site': sampleAnsweredQuestion }}
        waitingTaskQuestions={[{ ...sampleTaskQuestion, task_title: 'Review the bedroom brief', task_agent: 'pam', task_status: 'review' }]}
        briefing={{ reviewTasks: 2, reviewTitle: 'Review the bedroom brief', pendingDocuments: 1,
          pendingTemplates: 1, waitingQuestions, dueFollowups, openOpportunities: 3, openPipelinePence: 6_850_000,
          dueOpportunities: 2, liveCampaigns: 2, siteIdeas: 3, sentThisWeek: 7, completedThisWeek: 5 }} />}
  </Shell>;
}
