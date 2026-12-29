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
import { sampleEnabled } from '../../lib/web-security';
import { studioAuthConfigured } from '../../lib/config';
import type { Enquiry, Task } from '../../lib/studio';
import type { OfficeWork } from '../../lib/office';
import type { Campaign, GrowthReviewRecord, Opportunity, SocialPost } from '../../lib/growth';
import { briefFocusStep, type WeeklyBrief } from '../../lib/brief';
import type { Followup } from '../../lib/followups';
import { briefEmailPreview } from '../brief/email-preview';
import { demoCustomer } from '../../lib/customer';
import { demoSearch } from '../../lib/search';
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
    result: 'The preview is ready for John to review. Confirm the intended release window and rollback plan.' }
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

const sampleFollowup = (
  id: string, customer_name: string, customer_email: string | null, reason: Followup['reason'],
  detail: string, due_on: string, extra: Partial<Followup> = {}
): Followup => ({
  id, customer_name, customer_email, reason, detail, due_on, status: 'open', source: 'manual', source_id: null,
  last_contact_on: null, snoozed_until: null, closed_on: null, message_status: 'none', message_sent_at: null,
  created_at: `${due_on}T09:00:00Z`, updated_at: `${due_on}T09:00:00Z`, ...extra
});

const sampleQuestions = [
  { id: '70000000-0000-4000-8000-000000000001', question: 'Do you charge for the first consultation?',
    public_question: null, asker_name: 'Alex Sample', asker_email: 'alex@example.com', source: 'website' as const,
    category: 'pricing' as const, status: 'waiting' as const, answer: null,
    created_at: '2026-12-09T10:00:00Z', answered_at: null, reply_status: 'not_sent' as const, reply_sent_at: null,
    updated_at: '2026-12-09T10:00:00Z' },
  { id: '70000000-0000-4000-8000-000000000002', question: 'How long does a kitchen redesign usually take?',
    public_question: null, asker_name: 'Sam Sample', asker_email: null, source: 'email' as const,
    category: 'timing' as const, status: 'waiting' as const, answer: null,
    created_at: '2026-12-10T11:30:00Z', answered_at: null, reply_status: 'not_sent' as const, reply_sent_at: null,
    updated_at: '2026-12-10T11:30:00Z' }
];
const sampleAnswered = [
  { id: '70000000-0000-4000-8000-000000000003', question: 'Do you work outside Nottingham? We are in Derby.',
    public_question: 'Do you work outside Nottingham?', asker_name: 'Chris Sample', asker_email: 'chris@example.com',
    source: 'website' as const, category: 'services' as const, status: 'answered' as const,
    answer: 'Yes. We work across the East Midlands, including Derby.', updated_at: '2026-12-08T15:05:00Z',
    created_at: '2026-12-01T10:00:00Z', answered_at: '2026-12-08T15:00:00Z',
    reply_status: 'sent' as const, reply_sent_at: '2026-12-08T15:05:00Z' },
  { id: '70000000-0000-4000-8000-000000000004', question: 'Can I keep my existing sofa in the new layout?',
    public_question: 'Can I keep my existing sofa in the new layout?', asker_name: 'Mia Sample', asker_email: 'mia@example.com',
    source: 'email' as const, category: 'process' as const, status: 'answered' as const,
    answer: 'Yes. We design around the pieces you want to keep.', updated_at: '2026-12-09T09:00:00Z',
    created_at: '2026-12-02T10:00:00Z', answered_at: '2026-12-09T09:00:00Z',
    reply_status: 'queued' as const, reply_sent_at: null },
  { id: '70000000-0000-4000-8000-000000000005', question: 'What happens after handover?',
    public_question: 'What happens after handover?', asker_name: 'Priya Sample', asker_email: null,
    source: 'phone' as const, category: 'aftercare' as const, status: 'answered' as const,
    answer: 'We check in after handover and stay available for questions.', updated_at: '2026-12-10T12:00:00Z',
    created_at: '2026-12-03T10:00:00Z', answered_at: '2026-12-10T12:00:00Z',
    reply_status: 'no_email' as const, reply_sent_at: null }
];
const sampleDueFollowups = [
  sampleFollowup('60000000-0000-4000-8000-000000000001', 'Alex Sample', 'alex@example.com', 'reply',
    'Asked whether the first consultation is charged, and what the fee includes.', '2026-12-09'),
  sampleFollowup('60000000-0000-4000-8000-000000000002', 'Sam Sample', 'sam@example.com', 'check_in',
    'The kitchen and snug were finished in October. A short check-in keeps the relationship warm.', '2026-12-11')
];
const sampleContactedFollowups = [
  sampleFollowup('60000000-0000-4000-8000-000000000003', 'Tom Sample', 'tom@example.com', 'check_in',
    'Bathroom refresh finished in September. A thank-you note and check-in were sent.', '2026-12-04', {
      status: 'contacted', last_contact_on: '2026-12-08', message_status: 'sent',
      message_sent_at: '2026-12-08T11:00:00Z', updated_at: '2026-12-08T11:00:00Z'
    })
];
const sampleFollowupsAhead = [
  sampleFollowup('60000000-0000-4000-8000-000000000006', 'Jordan Sample', 'jordan@example.com', 'check_in',
    'The hallway refresh finished last month. A friendly check-in is due next week.', '2026-12-16', {
      created_at: '2026-12-08T09:00:00Z', updated_at: '2026-12-08T09:00:00Z'
    })
];

const sampleBrief: WeeklyBrief = {
  window: { from: '2026-12-05', to: '2026-12-11', weekStart: '2026-12-07', aheadTo: '2026-12-17', label: '5 – 11 December 2026' },
  enquiries: 2, enquiriesWaiting: 1,
  newEnquiries: [
    { id: 'sample-enquiry-retail', name: 'Sam Sample', reference: 'ENQ-025', received_at: '2026-12-10T10:00:00Z',
      waiting: false, pipeline_status: 'Contacted' },
    { id: 'sample-enquiry-home', name: 'Alex Sample', reference: 'ENQ-024', received_at: '2026-12-08T10:00:00Z',
      waiting: true, pipeline_status: null }
  ],
  waitingEnquiries: [
    { id: 'sample-enquiry-home', name: 'Alex Sample', reference: 'ENQ-024', received_at: '2026-12-08T10:00:00Z',
      waiting: true, pipeline_status: null }
  ],
  questionsWaiting: sampleQuestions.length, questionsAnswered: sampleAnswered.length,
  questionsEmailed: sampleAnswered.filter((question) => question.reply_status === 'sent').length,
  waitingQuestions: sampleQuestions, answeredQuestions: sampleAnswered,
  emailedQuestions: sampleAnswered.filter((question) => question.reply_status === 'sent'),
  followupsDue: sampleDueFollowups.length, followupsContacted: sampleContactedFollowups.length,
  followupsAhead: sampleFollowupsAhead.length,
  dueFollowups: sampleDueFollowups, contactedFollowups: sampleContactedFollowups, followupsAheadList: sampleFollowupsAhead,
  won: [{ id: 'sample-lead-kitchen', name: 'Kitchen and snug', valuePence: 2_400_000,
    channel: 'repeat_client', lesson: 'A short check-in call opened the next room.' }],
  wonPence: 2_400_000,
  lost: [{ id: 'sample-lead-office', name: 'Office refresh, Nottingham', valuePence: 1_500_000,
    channel: 'google', lesson: 'Our quote arrived late. They chose a local firm.' }],
  lostPence: 1_500_000, openPence: 6_850_000, openLeads: 3,
  openLeadsList: [
    { id: 'sample-lead-retail', name: 'Shop refit, Derby', stage: 'proposal', channel: 'referral',
      valuePence: 4_200_000, next_on: '2026-12-10', next_step: 'Call after the proposal', lesson: null },
    { id: 'sample-lead-garden', name: 'Garden room, West Bridgford', stage: 'scoping', channel: 'website',
      valuePence: 1_850_000, next_on: '2026-12-12', next_step: 'Send the fee proposal', lesson: null },
    { id: 'sample-lead-let', name: 'Holiday let styling', stage: 'new', channel: 'instagram',
      valuePence: 800_000, next_on: '2026-12-20', next_step: 'Ask for photos and dates', lesson: null }
  ],
  completed: 2,
  completedTasks: [
    { id: '80000000-0000-4000-8000-000000000001', title: 'Review the bedroom brief', agent: 'pam',
      agent_name: 'Pam', lane: 'eDesign', closed_at: '2026-12-10T12:00:00Z' },
    { id: '80000000-0000-4000-8000-000000000002', title: 'Compare lighting and joinery samples', agent: 'meredith',
      agent_name: 'Meredith', lane: 'Home', closed_at: '2026-12-09T16:00:00Z' }
  ],
  emailsSent: 2,
  sentEmails: [
    { id: '90000000-0000-4000-8000-000000000001', recipient: 'alex@example.com',
      subject: 'Re: Do you work outside Nottingham?', sent_at: '2026-12-08T15:05:00Z',
      task_id: null, question_id: '70000000-0000-4000-8000-000000000003', followup_id: null, quote_document_id: null },
    { id: '90000000-0000-4000-8000-000000000002', recipient: 'tom@example.com',
      subject: 'A quick hello from Own.', sent_at: '2026-12-08T11:00:00Z',
      task_id: null, question_id: null, followup_id: '60000000-0000-4000-8000-000000000003', quote_document_id: null }
  ],
  liveCampaigns: 2,
  liveCampaignsList: [
    { id: 'sample-campaign-winter', name: 'Winter room refresh', goal: 'Book three January consultations',
      channel: 'instagram', starts_on: '2026-12-01', ends_on: '2026-12-20' },
    { id: 'sample-campaign-open', name: 'Christmas open house', goal: 'Meet past clients and neighbours',
      channel: 'event', starts_on: '2026-12-12', ends_on: '2026-12-18' }
  ],
  siteIdeas: 2,
  siteIdeasList: [
    { code: 'seo_description', title: 'Add a homepage search description', category: 'SEO',
      action: 'Write a short description that tells prospective clients what Own. offers and where it works.',
      evidence: 'The homepage HTML has no populated meta description.', state: 'new', last_seen_at: '2026-12-10T08:00:00Z' },
    { code: 'security_nosniff', title: 'Set the content type protection header', category: 'Security',
      action: 'Set X-Content-Type-Options to nosniff on website responses.',
      evidence: 'The public homepage response does not set X-Content-Type-Options to nosniff.',
      state: 'held', last_seen_at: '2026-12-09T08:00:00Z' }
  ],
  leadsAhead: [
    { id: 'sample-lead-retail', name: 'Shop refit, Derby', next_on: '2026-12-10',
      next_step: 'Call after the proposal', value_pence: 4_200_000 },
    { id: 'sample-lead-garden', name: 'Garden room, West Bridgford', next_on: '2026-12-12',
      next_step: 'Send the fee proposal', value_pence: 1_850_000 }
  ],
  focus: 'Answer 2 customer questions first. They are waiting on you.',
  feedConfigured: true, feedAvailable: true, unavailable: false, unavailableKeys: []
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
  client_name: 'Alex Sample', client_company: null, team: ['John Neal — Design Director', 'Meredith — Project Supervisor'],
  current_stage: 3, progress: 58, status: 'active', open_snags: 1, renders_url: null, signoff_status: null,
  signoff_note: null, source_ref: 'ENQ-024', source_brief: 'Refresh the kitchen, living room and garden room. Allow £74,000 for interiors and joinery.',
  version: 1
};

export default async function Preview({ searchParams }: {
  searchParams: Promise<DashboardParams & { project?: string; q?: string; name?: string; email?: string; open?: string; question?: string; add?: string }>;
}) {
  if (!sampleEnabled(process.env.NODE_ENV, process.env.STUDIO_DEMO_ENABLED, studioAuthConfigured())) notFound();
  await syncFollowups(await getFollowupRepository());
  const params = await searchParams;
  const view = params.view ?? '';
  const active = ['integrations', 'office', 'enquiries', 'questions', 'follow-ups', 'projects',
    'growth', 'brief', 'search', 'customer'].includes(view) ? view : 'today';
  const shellActive = (active === 'customer' ? 'customers' : active) as ComponentProps<typeof Shell>['active'];
  const demoBoard = active === 'questions' ? await loadDemoQuestions() : null;
  const demoKnowledge = active === 'questions' ? await loadDraftKnowledge(null) : [];
  const demoFollowups = active === 'follow-ups' ? await loadDemoFollowups() : [];
  const waitingQuestions = active === 'today' ? await demoWaitingCount() : 0;
  const dueFollowups = active === 'today' ? await demoDueFollowupCount('2026-12-11') : 0;
  const pastAnswers = (demoBoard ?? []).flatMap((question) => question.status === 'answered' && question.answer
    ? [{ question: question.question, answer: question.answer }] : []);
  const drafts: Record<string, AnswerDraft> = Object.fromEntries((demoBoard ?? [])
    .filter((question) => question.status === 'waiting')
    .map((question): [string, AnswerDraft] =>
      [question.id, suggestAnswer(question.question, question.category, demoKnowledge, pastAnswers)]));
  return <Shell active={shellActive} owner preview>
    {active === 'brief' ? <BriefView brief={sampleBrief} focusStep={briefFocusStep(sampleBrief)} notice={params.notice} emailReady={false}
      emailPreview={briefEmailPreview(sampleBrief, {})} openItem={typeof params.open === 'string' ? params.open : undefined} preview />
      : active === 'search' ? <SearchView groups={demoSearch(params.q ?? '')} query={params.q ?? ''} owner action="/preview?view=search" />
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
      : active === 'questions' && demoBoard ? <QuestionsView questions={demoBoard} drafts={drafts} today="2026-12-11" origin="preview"
        notice={params.notice} knowledgeUnavailable={false}
        openQuestion={typeof params.question === 'string' && /^[\da-f-]{36}$/i.test(params.question) ? params.question : undefined}
        addOpen={params.add === '1'} />
      : active === 'follow-ups' ? <FollowupsView rows={demoFollowups} today="2026-12-11" notice={params.notice} sample />
      : active === 'growth' ? <GrowthView opportunities={opportunities} campaigns={campaigns} socialPosts={socialPosts}
        reviewFocus={reviewFocus} watch={watch} feedAvailable today="2026-12-11" preview />
      : active === 'office' ? <OfficeView work={officeWork} owner now={officeSampleTime} preview />
      : <Dashboard tasks={tasks} mail={[]} params={params} owner model={false} outbound={false} preview handoffs={[]}
        briefing={{ reviewTasks: 2, reviewTitle: 'Review the bedroom brief', pendingDocuments: 1,
          pendingTemplates: 1, waitingQuestions, dueFollowups, openOpportunities: 3, openPipelinePence: 6_850_000,
          dueOpportunities: 2, liveCampaigns: 2, siteIdeas: 3, sentThisWeek: 7, completedThisWeek: 5 }} />}
  </Shell>;
}
