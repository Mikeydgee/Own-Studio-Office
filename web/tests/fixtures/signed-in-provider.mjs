// Deliberately miniature Auth/PostgREST contract; never imported by the app.
// Browser tests check rendered behaviour; the PGLite suites check actual policies.
import { generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto';
import { createServer } from 'node:http';
import data from './signed-in-data.json' with { type: 'json' };
import navigation from './signed-in-navigation-data.json' with { type: 'json' };

import chatFiles from './signed-in-chat-file-data.json' with { type: 'json' };
import change from './signed-in-robin-email-data.json' with { type: 'json' };

const { providerOrigin, ownerEmail, staffEmail, clientEmail, emailCode, mfaCode, projectId,
  documentId, questionId, draftTaskId, mailTaskId, staleTaskId, archivedPhrase, question } = data;
const time = '2028-01-16T09:30:00Z';
const taskTitles = new Map([
  [draftTaskId, 'Review the Foundry sample email'], [mailTaskId, 'Check the Foundry status email'],
  [staleTaskId, 'Recheck the Foundry schedule email']
]);
const factor = '50000000-0000-4000-8000-000000000001';
const intake = {
  replyId: '90000000-0000-4000-8000-000000000001',
  clientId: '90000000-0000-4000-8000-000000000002',
  projectId: '90000000-0000-4000-8000-000000000003',
  draft: { clientName: 'Morgan Fixture', clientEmail: 'morgan@example.test', clientCompany: 'Fixture Workshop',
    projectTitle: 'Fixture reception', projectType: 'Commercial',
    brief: 'Review the reception lighting and finishes. Keep existing joinery and check the measurements before ordering.' }
};

const action = {
  taskId: '93000000-0000-4000-8000-000000000001',
  docId: '93000000-0000-4000-8000-000000000002',
  replies: {
    draft: '94000000-0000-4000-8000-000000000001',
    document: '94000000-0000-4000-8000-000000000002',
    choices: '94000000-0000-4000-8000-000000000003'
  },
  draftText: 'Hi Sam,\n\nThank you for sending the room sizes. The oak sample is ready for Friday.',
  documentText: 'Refunds are paid to the original card within 10 working days of approval.',
  editedTaskText: 'Hi Sam,\n\nThank you for the room sizes. The oak sample is ready for Friday at 10am.',
  editedDocText: 'Refunds are paid to the original card within 5 working days of approval.'
};

const directoryEntries = [
  { project_id: projectId, client_name: 'Jordan Sample', client_company: 'Airlark', project_title: 'Blue room' },
  { project_id: data.otherProjectId, client_name: 'Jordan Sample', client_company: 'Bramble Atelier', project_title: 'Red room' },
  { project_id: '20000000-0000-4000-8000-000000000003', client_name: null, client_company: 'Alderworks', project_title: 'Green room' },
  ...Array.from({ length: 24 }, (_, n) => ({
    project_id: `20000000-0000-4000-8000-${String(n + 4).padStart(12, '0')}`,
    client_name: `Tail fixture ${n + 1}`, client_company: null, project_title: `Fixture room ${n + 1}`
  }))
];
const navigationTask = {
  id: navigation.taskId, title: navigation.taskTitle, lane: 'Projects', agent: 'pam', status: 'review',
  due_at: null, created_at: '2028-01-02T10:00:00Z', approval_revision: 2, context_criteria_needs_redraft: false
};
const fixtureQueue = [
  ...Array.from({ length: 50 }, (_, n) => ({
    id: `91100000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`,
    title: `Newer fixture task ${n + 1}`, lane: 'Projects', agent: 'pam', status: 'review', due_at: null,
    created_at: new Date(Date.parse(time) - n * 60_000).toISOString()
  })),
  { ...navigationTask, id: navigation.otherTaskId, title: 'Different handoff task', agent: 'meredith', created_at: time },
  navigationTask
];
const reviewBrief = {
  taskId: '92000000-0000-4000-8000-000000000001',
  projectId: '92000000-0000-4000-8000-000000000002',
  clientId: '92000000-0000-4000-8000-000000000003',
  revision: '92000000-0000-4000-8000-000000000010',
  projectTitle: '30 Clumber court, the park estate',
  clientName: 'Jordan Sample',
  clientEmail: 'jordan@example.test',
  brief: 'Hi John, we live at 30 Clumber Court, The Park Estate and would like to rework the kitchen and snug. We have set a budget of £45,000 and hope to start as soon as possible.',
  proposal: {
    location: { value: '30 Clumber Court, The Park Estate', evidence: 'we live at 30 Clumber Court, The Park Estate' },
    rooms: { value: ['Kitchen', 'Snug'], evidence: 'we would like to rework the kitchen and snug' },
    budget: { value: '£45,000', evidence: 'We have set a budget of £45,000' }
  }
};
const reviewReply = {
  detail: 'Hi John, the budget is £35,000 and the budget covers everything, from planning to furnishing. The project start date is 01/01/27 and the target completion date is 07/01/27. The studio team should comprise John, project supervisor.',
  proposal: {
    budget: { value: '£35,000', evidence: 'the budget is £35,000' },
    budget_label: { value: 'Everything from planning to furnishing', evidence: 'covers everything, from planning to furnishing' },
    start_date: { value: '2027-01-01', evidence: 'The project start date is 01/01/27' },
    target_date: { value: '2027-01-07', evidence: 'the target completion date is 07/01/27' },
    team: { value: ['John'], evidence: 'The studio team should comprise John' }
  }
};
const reviewBriefTaskRow = (done, reply = false) => reply ? {
  id: reviewBrief.taskId, title: `Review reply: ${reviewBrief.projectTitle}`, lane: 'Home', agent: 'meredith',
  status: done ? 'done' : 'review', due_at: null, created_at: time, approval_revision: reviewBrief.revision,
  context_criteria_needs_redraft: false, source_email: reviewBrief.clientEmail, source_ref: 'Client reply',
  project_id: reviewBrief.projectId, inbound_message_id: '<reply-fixture@example.test>', mailbox_id: 'team',
  project_proposal: reviewReply.proposal, project_version: 1, draft_sections: null,
  detail: reviewReply.detail,
  result: 'Holly Daze updated the review from the reply. Open the project to review the details.'
} : {
  id: reviewBrief.taskId, title: `Review brief: ${reviewBrief.projectTitle}`, lane: 'Home', agent: 'meredith',
  status: done ? 'done' : 'review', due_at: null, created_at: time, approval_revision: reviewBrief.revision,
  context_criteria_needs_redraft: false, source_email: null, project_id: reviewBrief.projectId,
  project_proposal: reviewBrief.proposal, project_version: 1, draft_sections: null,
  detail: 'Review the supplied project brief and propose evidence-backed facts.',
  result: 'Holly Daze found details in the brief. Open the project to review them.'
};
const reviewBriefProjectRow = () => ({
  id: reviewBrief.projectId, title: reviewBrief.projectTitle, project_type: 'Residential',
  location: null, budget: null, budget_label: null, start_date: null, target_date: null, description: null,
  rooms: [], team: [], client_name: reviewBrief.clientName, client_company: 'Fixture Workshop',
  status: 'active', current_stage: 1, progress: 20, version: 1, signoff_status: null,
  source_brief: reviewBrief.brief, source_ref: null, source_enquiry_id: null,
  intake_client_id: reviewBrief.clientId, renders_url: null, cover_image_path: null,
  updated_at: time, created_at: time
});
const decisionMetadata = {
  kind: 'design', detail: 'Existing design change fixture.', needed_by: null, blocks_work: false,
  cost_impact_pence: null, programme_days: null, version: 2, drawing: null,
  resolved_by: '10000000-0000-4000-8000-000000000001',
  client_visible: false, resolved_at: null, outcome_evidence: null, outcome_on: null
};
const fixtureDecisions = [
  { ...decisionMetadata, id: navigation.openDecisionId, title: navigation.openTitle, status: 'open',
    project_id: projectId, project: { title: 'Blue room' }, blocks_work: true, needed_by: '2027-02-15', created_at: time },
  { ...decisionMetadata, id: navigation.historyDecisionId, title: navigation.historyTitle, status: 'approved',
    project_id: projectId, project: { title: 'Blue room' }, outcome_evidence: navigation.historyEvidence,
    outcome_on: '2027-01-12', resolved_at: '2027-01-12T10:30:00Z', created_at: '2027-01-10T09:00:00Z' },
  { ...decisionMetadata, id: navigation.otherDecisionId, title: navigation.otherHistoryTitle, status: 'declined',
    project_id: data.otherProjectId, project: { title: 'Red room' }, outcome_evidence: 'Unrelated fixture sample.',
    outcome_on: '2027-01-14', resolved_at: '2027-01-14T14:30:00Z', created_at: '2027-01-10T09:01:00Z' },
  ...Array.from({ length: 15 }, (_, n) => ({
    ...decisionMetadata, id: `91200000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`,
    title: `Earlier fixture decision ${n + 1}`, status: 'withdrawn', project_id: projectId, project: { title: 'Blue room' },
    outcome_evidence: 'Older archived fixture sample.', outcome_on: '2026-12-10',
    resolved_at: new Date(Date.parse('2026-12-10T12:00:00Z') - n * 60_000).toISOString(),
    created_at: '2026-12-01T09:00:00Z'
  }))
];
const fixtureHandoff = {
  id: '91000000-0000-4000-8000-000000000009', chain_id: '91000000-0000-4000-8000-000000000009',
  parent_id: null, source_task_id: navigation.otherTaskId, task_id: navigation.taskId, hop: 1, from_agent: 'meredith',
  to_agent: 'pam', subject: navigation.handoffSubject, message: 'Recorded internal sample handoff.', payload: {},
  exception_reason: null, sensitive: false, status: 'completed', created_by: '10000000-0000-4000-8000-000000000001',
  created_at: '2028-01-07T10:00:00Z', accepted_at: '2028-01-07T11:00:00Z', completed_at: '2028-01-07T12:00:00Z'
};
const emailProjects = [
  { project_id: change.projectId, title: change.projectTitle, published: true, expires_at: '2028-02-10T12:00:00Z' },
  { project_id: change.secondProjectId, title: change.secondProjectTitle, published: true, expires_at: '2028-03-15T12:00:00Z' }
];
const unrelatedEmailProject = { project_id: change.otherProjectId, title: change.otherProjectTitle };
const isRotationEmail = (address) => address === change.oldEmail || address === change.newEmail;
const emails = [ownerEmail, staffEmail, clientEmail, change.oldEmail, change.newEmail];
const actors = emails.map((email, index) => ({
  email, id: `10000000-0000-4000-8000-00000000000${index + 1}`,
  studioRole: ['owner', 'staff', null, null, null][index],
  tourSeen: true
}));
const publishableKey = 'synthetic-loopback-publishable-key';
const secretKey = 'synthetic-loopback-service-key';
const env = {
  STUDIO_SUPABASE_URL: providerOrigin,
  STUDIO_SUPABASE_PUBLISHABLE_KEY: publishableKey,
  STUDIO_SUPABASE_SECRET_KEY: secretKey
};
export { env as providerEnvironment };

export async function startProvider() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), use: 'sig', kid: randomUUID(), alg: 'RS256' };
  const pendingEmail = new Set();
  const challenges = new Map();
  const activeSessions = new Map();
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  let chatFileMode = 'active';
  const chatFileCounters = () => ({ listCalls: 0, signedCalls: 0, expiresIn: [] });
  let chatFileCounts = chatFileCounters();
  let shared = true;
  let pendingBooking;
  let intakeMode = 'off';
  let navigationActive = false;
  let reviewBriefActive = false;
  let reviewBriefReply = false;
  let reviewBriefDone = false;
  let reviewBriefSends = 0;
  const projectPhotos = new Map();
  const storageFiles = new Map();
  const newIntakeCounts = () => ({ clientAttempts: 0, projectAttempts: 0, clientsCreated: 0, projectsCreated: 0,
    outboxWrites: 0, inviteAttempts: 0, publishAttempts: 0 });
  let intakeCounts = newIntakeCounts();
  let emailMode = 'off';
  const newEmailCounts = () => ({ stageAttempts: 0, profileWrites: 0, applyAttempts: 0, commits: 0, outboxWrites: 0, accountWrites: 0,
    invitationAttempts: 0, otpRequests: 0, projectPublicationAttempts: 0 });
  let emailCounts = newEmailCounts();
  const initialContact = () => ({ id: change.clientId, display_name: change.clientName, company: null,
    phone: null, contact_preference: null, private_notes: null, contact_version: 1, created_at: time });
  const contactFields = input => ({ display_name: input.p_display_name, company: input.p_company,
    phone: input.p_phone, contact_preference: input.p_contact_preference, private_notes: input.p_private_notes });
  let contact = initialContact();
  let added = null;
  let composed = [];
  let stagedReply = null;
  let actionMode = 'off';
  const newActionCounts = () => ({ stateWrites: 0, taskEdits: 0, docEdits: 0, closes: 0, docApprovals: 0, ownerMessages: 0, memoryWrites: 0 });
  let actionCounts = newActionCounts();
  const initialActionStates = () => ({
    [action.replies.draft]: { reply_id: action.replies.draft, task_id: action.taskId, document_id: null, choices: [], state: 'open', resolution: null },
    [action.replies.document]: { reply_id: action.replies.document, task_id: null, document_id: action.docId, choices: [], state: 'open', resolution: null },
    [action.replies.choices]: { reply_id: action.replies.choices, task_id: null, document_id: null, choices: ['Yes', 'No'], state: 'open', resolution: null }
  });
  let actionStates = initialActionStates();
  let actionMessages = [];
  let taskDraftBody = action.draftText;
  let docBody = action.documentText;
  let taskClosed = false;
  let docApproved = false;
  const inIds = (value) => value?.startsWith('in.(')
    ? value.slice(4, -1).split(',').map(id => id.replace(/^"|"$/g, '')) : [];
  const actionSeed = (mode) => {
    const seed = mode === 'draft'
      ? { id: action.replies.draft, body: 'I wrote the reply to Sam. Check the draft and tell me if it is ready.' }
      : mode === 'document'
        ? { id: action.replies.document, body: 'The updated refund policy is waiting for your review.' }
        : { id: action.replies.choices, body: 'Should I send the oak sample email to Sam today?' };
    return [{ ...seed, author: 'michael', state: 'sent', attachments: [], created_at: time, needs_input: false,
      owner_user_id: actors[0].id, task_id: null, studio_project_id: null, context_room_id: null }];
  };
  // Request card mode: one routed task with two missing fields and one
  // waiting task question. The chat page and server actions run for real.
  const request = {
    taskReplyId: '94000000-0000-4000-8000-000000000004',
    questionReplyId: '94000000-0000-4000-8000-000000000005',
    existingTaskId: '93000000-0000-4000-8000-000000000003',
    questionId: '95000000-0000-4000-8000-000000000001',
    createdTaskId: '93000000-0000-4000-8000-000000000004',
    taskTitle: 'Plan March social posts',
    questionTitle: 'Reply to Sam',
    questionText: 'What colour is the oak sample?'
  };
  let requestMode = 'off';
  const newRequestCounts = () => ({ stateWrites: 0, tasksCreated: 0, continues: 0, answers: 0, laterWrites: 0 });
  let requestCounts = newRequestCounts();
  const initialRequestStates = () => ({
    [request.taskReplyId]: {
      reply_id: request.taskReplyId, owner_id: actors[0].id, kind: 'task', agent: 'angela',
      title: request.taskTitle, detail: 'Plan social posts for March for the studio.', lane: 'Studio',
      fields: [
        { key: 'goal', label: 'Campaign goal', required: true, multiline: true, placeholder: 'For example, book three consultations' },
        { key: 'start', label: 'Start date', required: false, multiline: false, placeholder: 'For example, 2 March' }
      ],
      state: 'open', resolution: null, task_id: null, question_id: null, client_id: null, project_id: null, updated_at: time
    },
    [request.questionReplyId]: {
      reply_id: request.questionReplyId, owner_id: actors[0].id, kind: 'question', agent: 'pam',
      title: request.questionTitle, detail: null, lane: null,
      fields: [{ key: 'answer', label: 'Your answer', required: true, multiline: true, placeholder: null }],
      state: 'open', resolution: null, task_id: request.existingTaskId, question_id: request.questionId,
      client_id: null, project_id: null, updated_at: time
    }
  });
  let requestStates = initialRequestStates();
  let requestMessages = [];
  const requestSeed = () => [
    { id: request.taskReplyId, author: 'michael', body: 'Tell me what the March social posts should do.', state: 'sent',
      attachments: [], created_at: time, needs_input: false, owner_user_id: actors[0].id, task_id: null,
      studio_project_id: null, context_room_id: null },
    { id: request.questionReplyId, author: 'michael', body: 'I need one more detail before I send the reply to Sam.', state: 'sent',
      attachments: [], created_at: time, needs_input: false, owner_user_id: actors[0].id, task_id: null,
      studio_project_id: null, context_room_id: null }
  ];
  let holdPreview = false;
  const isComposing = () => emailMode === 'compose' || emailMode === 'blank';
  const initialEmail = () => emailMode === 'blank' ? null : change.oldEmail;
  const currentEmail = () => emailCounts.commits ? change.newEmail : initialEmail();
  const emailRow = () => ({ reply_id: stagedReply, client_id: change.clientId, client_name: contact.display_name,
    old_email: initialEmail(), new_email: change.newEmail, projects: initialEmail() ? emailProjects : [],
    applied_at: emailCounts.commits ? time : null, legacy_project_links: initialEmail() ? 1 : 0, legacy_sourcing_links: 0 });
  function rotateViewerRows(address) {
    if (emailMode === 'off' || !initialEmail() || !isRotationEmail(address)) return [];
    return [...(address === currentEmail() ? emailProjects : []),
      ...(address === change.oldEmail ? [unrelatedEmailProject] : [])];
  }
  function user(actor) {
    return { id: actor.id, email: actor.email, email_confirmed_at: time, aud: 'authenticated',
      role: 'authenticated', app_metadata: { provider: 'email' }, user_metadata: {}, created_at: time,
      factors: actor.studioRole ? [{ id: factor, factor_type: 'totp', status: 'verified', created_at: time, updated_at: time }] : [] };
  }
  function session(actor, aal, sessionId = randomUUID()) {
    activeSessions.set(sessionId, actor.id);
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: `${providerOrigin}/auth/v1`, sub: actor.id, email: actor.email, role: 'authenticated',
      aud: 'authenticated', aal, session_id: sessionId, iat: now, exp: now + 3600 };
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT', kid: jwk.kid })}.${encode(claims)}`;
    return { access_token: `${unsigned}.${sign('sha256', Buffer.from(unsigned), privateKey).toString('base64url')}`,
      expires_in: 3600, expires_at: claims.exp, refresh_token: randomUUID(), token_type: 'bearer', user: user(actor) };
  }
  function claims(req) {
    const [head, body, signature] = (req.headers.authorization ?? '').replace(/^Bearer /, '').split('.');
    if (!signature || !verify('sha256', Buffer.from(`${head}.${body}`), publicKey, Buffer.from(signature, 'base64url'))) return null;
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString());
    return decoded.exp > Date.now() / 1000 ? decoded : null;
  }
  const makeReview = () => ({ id: 'r1', revision: 2, title: 'Drawing choice', scope: 'Limestone finish',
    drawing_ref: 'DETAIL-02', schedule_effect: 'No date change', amount_pence: null, vat_basis: null,
    response_by: null, outcome: 'accepted' });
  function openReviewWindows() {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London',
      year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return [
      { ...makeReview(), id: 'r2', revision: 3, title: 'Expired joinery quote', response_by: '2000-01-01', outcome: null },
      { ...makeReview(), id: 'r3', revision: 4, title: 'Finishes decision due today', response_by: `${year}-${month}-${day}`, outcome: null },
      { ...makeReview(), id: 'r4', revision: 5, title: 'Layout decision without deadline', outcome: null }
    ];
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', providerOrigin);
    const path = url.pathname;
    const put = (json, status = 200, range = '*/0') => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-range': range });
      res.end(req.method === 'HEAD' ? '' : JSON.stringify(json));
    };
    const fail = (status, message) => put({ message }, status);
    try {
      if (path === '/__fixture/ready' && req.method === 'GET') return put({ ready: true });
      if (path === '/__fixture/chat-file' && ['GET', 'POST'].includes(req.method)) {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        if (req.method === 'POST') {
          const mode = url.searchParams.get('state');
          if (!['active', 'unavailable', 'unproven', 'disabled', 'ended'].includes(mode)) return fail(400, 'Unknown fixture state');
          chatFileMode = mode;
          chatFileCounts = chatFileCounters();
          if (mode === 'ended') {
            const owner = actors.find(person => person.email === ownerEmail);
            for (const [sessionId, uid] of activeSessions) if (uid === owner.id) activeSessions.delete(sessionId);
          }
        }
        return put(chatFileCounts);
      }
      if (path === '/__fixture/client-access' && req.method === 'POST') {
        // Used by the test runner only, bound to loopback, exercising re-read with the same browser session.
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        const state = url.searchParams.get('state');
        if (state === 'ended') {
          const clientId = actors.find((actor) => actor.email === clientEmail).id;
          for (const [sid, uid] of activeSessions) if (uid === clientId) activeSessions.delete(sid);
        } else if (state === 'active' || state === 'revoked') shared = state === 'active';
        else return fail(400,'Unknown fixture state');
        return put({ shared });
      }
      if (path === '/__fixture/robin-intake' && ['GET', 'POST'].includes(req.method)) {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        if (req.method === 'POST') {
          const mode = url.searchParams.get('state');
          if (!['active', 'retry', 'off', 'prose', 'client-only'].includes(mode)) return fail(400, 'Unknown intake fixture state');
          intakeMode = mode;
          intakeCounts = newIntakeCounts();
        }
        return put(intakeCounts);
      }
      if (path === '/__fixture/robin-action' && ['GET', 'POST'].includes(req.method)) {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        if (req.method === 'POST') {
          const next = url.searchParams.get('state');
          if (!['draft', 'document', 'choices', 'off'].includes(next)) return fail(400, 'Unknown action fixture state');
          actionMode = next;
          actionCounts = newActionCounts();
          actionStates = initialActionStates();
          actionMessages = next === 'off' ? [] : actionSeed(next);
          taskDraftBody = action.draftText;
          docBody = action.documentText;
          taskClosed = false;
          docApproved = false;
        }
        return put(actionCounts);
      }
      if (path === '/__fixture/robin-request' && ['GET', 'POST'].includes(req.method)) {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        if (req.method === 'POST') {
          const next = url.searchParams.get('state');
          if (!['active', 'off'].includes(next)) return fail(400, 'Unknown request fixture state');
          requestMode = next;
          requestCounts = newRequestCounts();
          requestStates = initialRequestStates();
          requestMessages = next === 'off' ? [] : requestSeed();
        }
        return put(requestCounts);
      }
      if (path === '/__fixture/navigation' && req.method === 'POST') {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        const state = url.searchParams.get('state');
        if (!['active', 'off'].includes(state)) return fail(400, 'Unknown navigation fixture state');
        navigationActive = state === 'active';
        return put({ active: navigationActive });
      }
      if (path === '/__fixture/review-brief' && ['GET', 'POST'].includes(req.method)) {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        if (req.method === 'POST') {
          const state = url.searchParams.get('state');
          if (!['on', 'reply', 'off'].includes(state)) return fail(400, 'Unknown review brief fixture state');
          reviewBriefActive = state !== 'off';
          reviewBriefReply = state === 'reply';
          reviewBriefDone = false;
          reviewBriefSends = 0;
        }
        return put({ active: reviewBriefActive, done: reviewBriefDone, sends: reviewBriefSends, reply: reviewBriefReply });
      }
      if (path === '/__fixture/project-photo' && ['GET', 'POST'].includes(req.method)) {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        if (req.method === 'POST') {
          if (url.searchParams.get('state') !== 'clear') return fail(400, 'Unknown project photo fixture state');
          projectPhotos.clear();
          storageFiles.clear();
        }
        return put({ photos: Object.fromEntries(projectPhotos) });
      }
      if (path === '/__fixture/tour' && ['GET', 'POST'].includes(req.method)) {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        if (req.method === 'POST') {
          const state = url.searchParams.get('state');
          if (!['pending', 'seen'].includes(state)) return fail(400, 'Unknown tour fixture state');
          for (const person of actors) person.tourSeen = state === 'seen';
        }
        return put({ pending: actors.filter((person) => person.studioRole && !person.tourSeen).map((person) => person.email) });
      }
      if (path === '/__fixture/robin-email-change' && ['GET', 'POST'].includes(req.method)) {
        if (req.headers['x-fixture-key'] !== publishableKey) return fail(403, 'Fixture control not authorised');
        if (req.method === 'POST') {
          const next = url.searchParams.get('state');
          if (next === 'release-preview' && holdPreview) {
            holdPreview = false;
            return put({ released: true });
          }
          if (!['active', 'retry', 'off', 'compose', 'blank'].includes(next)) return fail(400, 'Unknown email fixture state');
          emailMode = next;
          emailCounts = newEmailCounts();
          contact = initialContact();
          added = null;
          composed = [];
          holdPreview = next === 'blank';
          stagedReply = ['active', 'retry'].includes(next) ? change.replyId : null;
          for (const [sid, uid] of activeSessions) {
            if (actors.some(person => person.id === uid && isRotationEmail(person.email))) activeSessions.delete(sid);
          }
          for (const address of [change.oldEmail, change.newEmail]) pendingEmail.delete(address);
        }
        return put({ ...emailCounts, address: currentEmail(), viewerAddress: initialEmail() ? currentEmail() : null });
      }
      if (![publishableKey, secretKey].includes(req.headers.apikey)) return fail(401, 'Not a fixture API key');
      if (path === '/auth/v1/.well-known/jwks.json') return put({ keys: [jwk] });
      const claim = claims(req);
      const actor = actors.find((person) => person.id === claim?.sub);
      const active = Boolean(actor && activeSessions.get(claim.session_id) === actor.id);
      const studio = active && actor?.studioRole && claim.aal === 'aal2';
      const client = active && actor?.email === clientEmail && shared;
      const rotatedViews = active ? rotateViewerRows(actor.email) : [];
      const storageObjectPrefix = '/storage/v1/object/studio-files/';
      if (req.headers.apikey === secretKey && path === '/storage/v1/object/studio-files' && req.method === 'DELETE') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const { prefixes = [] } = raw ? JSON.parse(raw) : {};
        for (const prefix of prefixes) storageFiles.delete(prefix);
        return put(prefixes.map((prefix) => ({ name: prefix })));
      }
      if (req.headers.apikey === secretKey && path.startsWith(storageObjectPrefix) && req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const filePath = path.slice(storageObjectPrefix.length);
        storageFiles.set(filePath, {
          bytes: Buffer.concat(chunks), type: String(req.headers['content-type'] ?? 'application/octet-stream')
        });
        return put({ Key: 'studio-files/' + filePath, Id: randomUUID() }, 200);
      }
      if (req.headers.apikey === secretKey && path.startsWith(storageObjectPrefix) && req.method === 'GET') {
        const stored = storageFiles.get(path.slice(storageObjectPrefix.length));
        if (!stored) return fail(404, 'Fixture file not found');
        res.writeHead(200, { 'content-type': stored.type, 'content-length': String(stored.bytes.length), 'cache-control': 'no-store' });
        return res.end(stored.bytes);
      }
      let input = {};
      if (req.method === 'POST' || req.method === 'PATCH') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        input = raw ? JSON.parse(raw) : {};
      }
      if (intakeMode !== 'off' && !['GET', 'HEAD'].includes(req.method)) {
        if (path === '/rest/v1/studio_outbox') {
          intakeCounts.outboxWrites++;
          return fail(400, 'Intake must not write outgoing mail');
        }
        if (/^\/auth\/v1\/(?:invite|admin\/users)$/.test(path)) {
          intakeCounts.inviteAttempts++;
          return fail(400, 'Intake must not invite a client');
        }
        if (/^\/rest\/v1\/rpc\/studio_client_viewer_(?:publish|grant)$/.test(path)) {
          intakeCounts.publishAttempts++;
          return fail(400, 'Intake must not publish or grant client access');
        }
      }
      if (emailMode !== 'off' && !['GET', 'HEAD'].includes(req.method)) {
        if (path === '/rest/v1/studio_outbox') {
          emailCounts.outboxWrites++;
          return fail(400, 'An email change must not write outgoing mail');
        }
        if (path === '/auth/v1/invite') {
          emailCounts.invitationAttempts++;
          return fail(400, 'An email change must not invite an account');
        }
        if (path.startsWith('/auth/v1/admin/') || path === '/auth/v1/signup' ||
            (req.method !== 'POST' && path === '/auth/v1/user')) {
          emailCounts.accountWrites++;
          return fail(400, 'The confirmation must not edit Auth users');
        }
        if (/^\/rest\/v1\/rpc\/studio_client_viewer_(?:publish|grant)$/.test(path)) {
          emailCounts.projectPublicationAttempts++;
          return fail(400, 'An email change must not use a separate publish or grant');
        }
      }
      if (path === '/auth/v1/otp' && req.method === 'POST') {
        if (emailMode !== 'off' && isRotationEmail(input.email)) emailCounts.otpRequests++;
        if (emails.includes(input.email) && input.create_user === false &&
            (!isRotationEmail(input.email) || rotateViewerRows(input.email).length)) pendingEmail.add(input.email);
        return put({});
      }
      if (path === '/auth/v1/verify' && req.method === 'POST') {
        const verified = actors.find((person) => person.email === input.email);
        if (!verified || input.token !== emailCode || input.type !== 'email' || !pendingEmail.delete(input.email))
          return fail(400, 'Fixture email code not recognised');
        return put(session(verified, 'aal1'));
      }
      if (path === '/auth/v1/user') return active ? put(user(actor)) : fail(401, 'No fixture session');
      if (path === `/auth/v1/factors/${factor}/challenge` && active && actor?.studioRole && claim.aal === 'aal1') {
        const id = randomUUID();
        challenges.set(id, claim.session_id);
        return put({ id, expires_at: Math.floor(Date.now() / 1000) + 60, type: 'totp' });
      }
      if (path === `/auth/v1/factors/${factor}/verify` && active && actor?.studioRole && claim.aal === 'aal1') {
        if (input.code !== mfaCode || challenges.get(input.challenge_id) !== claim.session_id) return fail(400, 'Fixture MFA code not recognised');
        challenges.delete(input.challenge_id);
        return put(session(actor, 'aal2', claim.session_id));
      }
      if (path === '/auth/v1/logout') { if (active) activeSessions.delete(claim.session_id); return put({}); }
      if (path === '/storage/v1/object/list/studio-files' && req.method === 'POST' && req.headers.apikey === secretKey) {
        chatFileCounts.listCalls++;
        return put(Object.values(chatFiles).filter(file => file.path === input.prefix + '/' + input.search)
          .map(file => ({ name: input.search, metadata: { mimetype: file.type } })));
      }
      const signPrefix = '/storage/v1/object/sign/studio-files/';
      if (path.startsWith(signPrefix) && req.method === 'POST' && req.headers.apikey === secretKey) {
        chatFileCounts.signedCalls++;
        chatFileCounts.expiresIn.push(input.expiresIn);
        const file = Object.values(chatFiles).find(file => file.path === path.slice(signPrefix.length));
        return file ? put({ signedURL: '/object/sign/studio-files/' + file.path + '?token=fixture' }) : fail(404, 'Fixture file not found');
      }
      if (path.startsWith('/rest/v1/rpc/')) {
        switch (path.split('/').at(-1)) {
          case 'studio_member_mark_tour_seen': {
            if (!studio || !actor?.studioRole) return fail(403, 'Member fixture access only');
            actor.tourSeen = true;
            return put(null);
          }
          case 'studio_owner_saved_clients': {
            if (!studio || actor.studioRole !== 'owner') return fail(403, 'Owner fixture access only');
            if (!isComposing() || input.p_after) return put([]);
            const term = input.p_term.trim().toLowerCase();
            const records = [added, { ...contact, email: currentEmail() }].filter(Boolean);
            return put(records.filter(row => row.display_name.toLowerCase().includes(term)
              || row.company?.toLowerCase().includes(term) || row.email === term)
              .map(({ id, display_name, company }) => ({ id, display_name, company })));
          }
          case 'studio_create_client_contact': {
            if (!isComposing() || !studio || actor.studioRole !== 'owner' || !input.p_request
              || Object.keys(input).length !== 7 || added) return fail(409, 'One new owner contact expected');
            added = { ...initialContact(), ...contactFields(input), id: input.p_request, email: input.p_email };
            emailCounts.profileWrites++;
            const result = { status: 'created', client_id: added.id };
            return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? result : [result]);
          }
          case 'studio_update_client_contact': {
            if (!isComposing() || !studio || actor.studioRole !== 'owner' || input.p_client !== change.clientId
              || input.p_expected_version !== contact.contact_version || Object.keys(input).length !== 7)
              return fail(409, 'Exact owner contact version required');
            contact = { ...contact, ...contactFields(input), contact_version: contact.contact_version + 1 };
            emailCounts.profileWrites++;
            const result = { status: 'updated', contact_version: contact.contact_version };
            return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? result : [result]);
          }
          case 'studio_stage_robin_client_email_change': {
            emailCounts.stageAttempts++;
            const reply = composed.find(row => row.id === input.p_reply && row.author === 'michael' && row.state === 'thinking');
            const ownerMessage = composed.find(row => row.id === reply?.reply_to_owner_id && row.author === 'owner');
            const exactName = input.p_client_name === contact.display_name && input.p_client === null && input.p_old_email === null;
            const exactLink = input.p_client === contact.id && input.p_client_name === null && input.p_old_email === (currentEmail() ?? '[none]');
            if (!isComposing() || req.headers.apikey !== secretKey || !reply || !ownerMessage || reply.studio_project_id
              || ownerMessage.studio_project_id || reply.context_room_id || ownerMessage.context_room_id
              || !(exactName || exactLink) || input.p_new_email !== change.newEmail || stagedReply)
              return fail(409, 'Expected one exact unscoped request');
            stagedReply = reply.id;
            const result = { ...emailRow(), status: 'ready', applied: false };
            return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? result : [result]);
          }
          case 'studio_auth_throttle_take': return put(true);
          case 'studio_auth_session_active':
            if (actor?.email === ownerEmail && chatFileMode === 'unavailable') return fail(503, 'Synthetic session lookup outage');
            if (actor?.email === ownerEmail && chatFileMode === 'unproven') return put(null);
            return put(active);
          case 'studio_auth_session_touch': return put(null);
          case 'studio_nav_counts': return put(studio && actor.studioRole === 'owner' ? { questions: 1, today: 14, handoffs: 12 } : {});
          case 'studio_waiting_counts': return put(studio ? {
            review_tasks: fixtureQueue.filter(row => row.status === 'review' || row.status === 'failed').length,
            documents: 2, templates: 1, questions: 1, followups: 2
          } : null);
          case 'studio_task_handoffs': return put(studio && navigationActive && input.target === navigation.taskId
            ? [fixtureHandoff] : []);
          case 'studio_robin_save_task_draft': {
            if (!studio || actor.studioRole !== 'owner' || actionMode !== 'draft' || input.p_reply !== action.replies.draft
              || taskClosed || actionStates[input.p_reply]?.state === 'approved' || actionStates[input.p_reply]?.state === 'done'
              || !input.p_body) return fail(403, 'Owner fixture access only');
            actionCounts.taskEdits++;
            taskDraftBody = input.p_body;
            return put(true);
          }
          case 'studio_robin_save_document_draft': {
            if (!studio || actor.studioRole !== 'owner' || actionMode !== 'document' || input.p_reply !== action.replies.document
              || docApproved || actionStates[input.p_reply]?.state === 'approved' || actionStates[input.p_reply]?.state === 'done'
              || !input.p_body) return fail(403, 'Owner fixture access only');
            actionCounts.docEdits++;
            docBody = input.p_body;
            return put(true);
          }
          case 'studio_apply_project_review': {
            if (!studio || actor.studioRole !== 'owner' || !reviewBriefActive || input.review !== reviewBrief.taskId
              || reviewBriefDone) return fail(403, 'Owner fixture access only');
            reviewBriefDone = true;
            return put(true);
          }
          case 'studio_approve_review_email': {
            if (!studio || actor.studioRole !== 'owner' || !reviewBriefActive || input.target !== reviewBrief.taskId
              || input.revision !== reviewBrief.revision || input.recipient !== reviewBrief.clientEmail
              || !String(input.subject ?? '').trim() || !String(input.body ?? '').includes('Hi Jordan,'))
              return fail(403, 'Owner fixture access only');
            reviewBriefSends++;
            return put('queued');
          }
          case 'studio_review_task': {
            if (reviewBriefActive && input.task === reviewBrief.taskId) {
              if (!studio || actor.studioRole !== 'owner' || input.transition !== 'close' || reviewBriefDone)
                return fail(403, 'Owner fixture access only');
              reviewBriefDone = true;
              return put(true);
            }
            if (actionMode === 'off') return fail(404, 'RPC not in fixture');
            if (!studio || actor.studioRole !== 'owner' || actionMode !== 'draft' || input.task !== action.taskId
              || input.transition !== 'close' || taskClosed) return fail(403, 'Owner fixture access only');
            actionCounts.closes++;
            taskClosed = true;
            return put(true);
          }
          case 'studio_review_document': {
            if (actionMode === 'off') return fail(404, 'RPC not in fixture');
            if (!studio || actor.studioRole !== 'owner' || actionMode !== 'document' || input.doc !== action.docId
              || input.decision !== 'approve' || input.rev !== 1 || docApproved) return fail(403, 'Owner fixture access only');
            actionCounts.docApprovals++;
            docApproved = true;
            return put(true);
          }
          case 'studio_answer_and_continue_task': {
            if (requestMode === 'off') return fail(404, 'RPC not in fixture');
            if (!studio || actor.studioRole !== 'owner' || input.task !== request.existingTaskId
              || input.question !== request.questionId || typeof input.answer !== 'string' || !input.answer.trim())
              return fail(403, 'Owner fixture access only');
            requestCounts.continues++;
            return put(true);
          }
          case 'studio_answer_task_question': {
            if (requestMode === 'off') return fail(404, 'RPC not in fixture');
            if (!studio || actor.studioRole !== 'owner' || input.question !== request.questionId
              || typeof input.answer !== 'string' || !input.answer.trim()) return fail(403, 'Owner fixture access only');
            requestCounts.answers++;
            return put(true);
          }
          case 'studio_apply_robin_client_email_change': {
            if (!studio || actor.studioRole !== 'owner' || emailMode === 'off'
              || Object.keys(input).length !== 1 || !stagedReply || input.p_reply !== stagedReply)
              return fail(403, 'Exact owner email confirmation required');
            emailCounts.applyAttempts++;
            if (emailMode === 'retry' && emailCounts.applyAttempts === 1)
              return fail(409, 'The reviewed email change can no longer be applied.');
            // Named project access changes, not the ability to use this same
            // Auth session for an unrelated project.
            if (!emailCounts.commits) emailCounts.commits = 1;
            const result = { ...emailRow(), status: 'applied', applied: true };
            return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? result : [result]);
          }
          case 'studio_apply_robin_intake': {
            if (!studio || actor.studioRole !== 'owner' || input.p_reply !== intake.replyId
              || !['active', 'retry', 'client-only'].includes(intakeMode)) return fail(403, 'Owner fixture access only');
            if (input.p_action === 'client') {
              intakeCounts.clientAttempts++;
              if (intakeMode === 'retry' && intakeCounts.clientAttempts === 1)
                return fail(409, 'The fixture could not save the client. Try again.');
              intakeCounts.clientsCreated = 1;
            } else if (input.p_action === 'project') {
              intakeCounts.projectAttempts++;
              if (!intakeCounts.clientsCreated || intakeMode === 'client-only') return fail(409, 'Project is not ready');
              intakeCounts.projectsCreated = 1;
            } else return fail(400, 'Unknown fixture action');
            const saved = { client_id: intake.clientId, project_id: intakeCounts.projectsCreated ? intake.projectId : null };
            return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? saved : [saved]);
          }
          case 'studio_owner_client_directory': {
            if (!studio || actor.studioRole !== 'owner') return fail(403, 'Owner fixture access only');
            const term = (input.p_term ?? '').toLowerCase();
            if (term === 'unavailable fixture') return fail(503, 'Simulated directory outage');
            const byLabel = (row) => row.client_name ?? row.client_company;
            const rows = directoryEntries.filter(row =>
              row.client_name?.toLowerCase().includes(term) || row.client_company?.toLowerCase().includes(term));
            if (input.p_order === 'az') rows.sort((a,b) => byLabel(a).localeCompare(byLabel(b)));
            const first = input.p_after ? rows.findIndex(row => row.project_id === input.p_after) + 1 : 0;
            return put(rows.slice(first, first + 26));
          }
          case 'studio_client_access_request_allowed': return put(req.headers.apikey === secretKey &&
            ((input.p_email === clientEmail && shared) || rotateViewerRows(input.p_email).length > 0));
          case 'studio_client_viewer_list': return put(client ? [{ project_id: projectId, title: 'Foundry flat' }] : rotatedViews);
          case 'studio_client_viewer': {
            const rotated = rotatedViews.find(row => row.project_id === input.p_project);
            if (rotated) return put({ project_id: rotated.project_id, title: rotated.title,
              summary: 'Only named project members can open this fixture.', next_step: '', next_actor: 'none', milestones: [] });
            return put(client && input.p_project === projectId ? {
            project_id: projectId, title: 'Foundry flat', summary: 'Shared design summary.', next_step: 'Choose a sample.',
            next_actor: 'client', milestones: [
              { id: 'confirmed', title: 'Site survey', start_on: '2028-01-15', end_on: null, certainty: 'confirmed',
                owner_side: 'studio', client_note: 'Survey date agreed.' },
              { id: 'estimated', title: 'Concept drawings', start_on: '2028-01-23', end_on: '2028-01-25', certainty: 'estimated',
                owner_side: 'studio', client_note: 'Timing may change.' }
            ]
          } : null);
          }
          case 'studio_client_invoice_summary': return put(client && input.p_project === projectId ? [{
            invoice_id: 'invoice', reference: 'TEST-001', issued_on: '2028-01-02', due_on: '2028-02-01',
            total_pence: 120000, settled_pence: 80000, outstanding_pence: 40000, status: 'part_paid'
          }] : []);
          case 'studio_client_review_bundle': return put(client && input.p_project === projectId && input.p_owner === false ? {
            reviews: [makeReview(), ...openReviewWindows()], variations: [], receipts: [{ ...makeReview(), client_name: 'Example client', responded_at: time }]
          } : null);
          case 'studio_client_handover_bundle': return put(client && input.p_project === projectId && input.p_owner === false ? {
            snags: [], aftercare: [], handover: { revision: 2, issued_at: time, final_schedule: 'Drawing DETAIL-02',
              care: 'Clean only with a dry cloth.', guarantees: 'Contact the studio for support.',
              snag_snapshot: [], can_accept: false, signed_at: time, completed_on: '2028-01-16', client_name: 'Example client' }
          } : null);
          default: return fail(404, 'RPC not in fixture');
        }
      }
      // Public booking is a service-side write. Return the actual requested
      // slot so a second page read can verify the pending hold remains.
      if (req.headers.apikey === secretKey && path === '/rest/v1/studio_bookings') {
        if (req.method === 'POST') {
          if (pendingBooking && input.starts_at === pendingBooking.starts_at) return put({ code: '23505' }, 409);
          pendingBooking = { ...input, id: '20000000-0000-4000-8000-000000000099', status: 'pending' };
          return put(pendingBooking, 201);
        }
        if (req.method === 'PATCH') return put(null);
        if (req.method === 'GET') {
          const exactStart = url.searchParams.get('starts_at');
          const rows = pendingBooking && (!exactStart?.startsWith('eq.') || exactStart === `eq.${pendingBooking.starts_at}`)
            ? [pendingBooking] : [];
          return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? (rows[0] ?? null) : rows);
        }
      }
      if (req.headers.apikey === secretKey && path === '/rest/v1/studio_tasks' && req.method === 'POST'
        && input.source_event === `booking:${pendingBooking?.id}`) return put({ id: '20000000-0000-4000-8000-000000000098' }, 201);
      // Compose mode starts with no chat or preview. Exercise the real send
      // action, background reply and polling instead of seeding an answer.
      if (isComposing() && path === '/rest/v1/studio_chat_messages') {
        const service = req.headers.apikey === secretKey;
        if (service && req.method === 'POST' && input.owner_user_id === actors[0].id) {
          const row = { ...input, id: randomUUID(), created_at: new Date().toISOString(), needs_input: false };
          composed.unshift(row);
          return put(row, 201);
        }
        const matches = composed.filter(row => [...url.searchParams].every(([key, value]) =>
          value.startsWith('eq.') ? row[key] === value.slice(3) : value !== 'is.null' || row[key] == null));
        if (service && req.method === 'PATCH' && matches.length === 1) {
          Object.assign(matches[0], input);
          return put(null);
        }
        if (req.method === 'GET' && (service || (studio && actor.studioRole === 'owner'))) {
          // Hold the first-email card until the test sees its pinned thinking bubble.
          const selected = matches.slice(0, Number(url.searchParams.get('limit') ?? matches.length))
            .map(row => holdPreview && !service && row.id === stagedReply ? { ...row, state: 'thinking', body: '' } : row);
          return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? (selected[0] ?? null) : selected);
        }
        return fail(403, 'Unexpected synthetic chat request');
      }
      // Request card mode: two seeded replies, their stored cards and the
      // waiting task question. The browser actions run for real.
      if (requestMode !== 'off' && path === '/rest/v1/studio_robin_chat_requests') {
        if (req.method === 'PATCH' && req.headers.apikey === secretKey) {
          const reply = url.searchParams.get('reply_id')?.replace(/^eq\./, '');
          const row = requestStates[reply];
          if (!row) return fail(404, 'Fixture request not found');
          if (typeof input.state === 'string') {
            if (input.state === 'later' || input.state === 'open') requestCounts.laterWrites++;
            row.state = input.state;
          }
          if (typeof input.resolution === 'string') row.resolution = input.resolution;
          if (typeof input.task_id === 'string') row.task_id = input.task_id;
          row.updated_at = new Date().toISOString();
          requestCounts.stateWrites++;
          return put(null);
        }
        if (req.method === 'GET' && studio && actor.studioRole === 'owner') {
          const filter = url.searchParams.get('reply_id') ?? '';
          const ids = filter.startsWith('eq.') ? [filter.slice(3)]
            : filter.startsWith('in.(') ? filter.slice(4, -1).split(',').map(value => value.replace(/^"|"$/g, '')) : [];
          const rows = Object.values(requestStates)
            .filter(row => ids.includes(row.reply_id)
              && (!url.searchParams.get('owner_id') || url.searchParams.get('owner_id') === `eq.${row.owner_id}`))
            .map(({ owner_id, ...row }) => row);
          return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? (rows[0] ?? null) : rows);
        }
        return fail(403, 'Unexpected synthetic request card call');
      }
      if (requestMode !== 'off' && path === '/rest/v1/studio_task_questions' && req.method === 'GET'
        && studio && actor.studioRole === 'owner') {
        return put([{ id: request.questionId, question: request.questionText,
          status: requestCounts.continues || requestCounts.answers ? 'answered' : 'waiting' }]);
      }
      if (requestMode !== 'off' && path === '/rest/v1/studio_tasks' && req.method === 'POST') {
        if (!studio || actor.studioRole !== 'owner') return fail(403, 'Owner fixture access only');
        if (typeof input.source_ref !== 'string' || !input.source_ref.startsWith('chat:')) return fail(400, 'Chat source required');
        requestCounts.tasksCreated++;
        return put({ id: request.createdTaskId, status: 'queued', due_at: null, created_at: time, project_id: null, ...input }, 201);
      }
      if (requestMode !== 'off' && path === '/rest/v1/studio_chat_messages') {
        if (req.method === 'GET' && studio && actor.studioRole === 'owner') {
          return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? (requestMessages[0] ?? null) : requestMessages);
        }
        return fail(403, 'Unexpected synthetic chat request');
      }
      // Decision card mode: one seeded Robin reply, its stored card and the
      // matching draft or document. The browser actions run for real.
      if (actionMode !== 'off' && path === '/rest/v1/studio_robin_chat_actions') {
        if (req.method === 'PATCH' && req.headers.apikey === secretKey) {
          const reply = url.searchParams.get('reply_id')?.replace(/^eq\./, '');
          const row = actionStates[reply];
          if (!row) return fail(404, 'Fixture action not found');
          if (typeof input.state === 'string') row.state = input.state;
          if (typeof input.resolution === 'string') row.resolution = input.resolution;
          actionCounts.stateWrites++;
          return put(null);
        }
        if (req.method === 'GET' && studio && actor.studioRole === 'owner') {
          const filter = url.searchParams.get('reply_id') ?? '';
          const ids = filter.startsWith('eq.') ? [filter.slice(3)]
            : filter.startsWith('in.(') ? filter.slice(4, -1).split(',').map(value => value.replace(/^"|"$/g, '')) : [];
          const rows = Object.values(actionStates).filter(row => ids.includes(row.reply_id))
            .map(({ reply_id, task_id, document_id, choices, state, resolution }) => ({ reply_id, task_id, document_id, choices, state, resolution }));
          return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? (rows[0] ?? null) : rows);
        }
        return fail(403, 'Unexpected synthetic action request');
      }
      if (actionMode !== 'off' && path === '/rest/v1/studio_agent_memory' && req.method === 'POST'
        && req.headers.apikey === secretKey) {
        actionCounts.memoryWrites++;
        return put(null, 201);
      }
      if (actionMode !== 'off' && path === '/rest/v1/studio_chat_messages') {
        const service = req.headers.apikey === secretKey;
        if (service && req.method === 'POST') {
          const row = { ...input, id: randomUUID(), created_at: new Date().toISOString(), needs_input: false };
          actionMessages.unshift(row);
          if (input.author === 'owner') actionCounts.ownerMessages++;
          return put(row, 201);
        }
        const matches = actionMessages.filter(row => [...url.searchParams].every(([key, value]) =>
          value.startsWith('eq.') ? row[key] === value.slice(3) : value !== 'is.null' || row[key] == null));
        if (service && req.method === 'PATCH' && matches.length >= 1) {
          for (const row of matches) Object.assign(row, input);
          return put(null);
        }
        if (req.method === 'GET' && (service || (studio && actor.studioRole === 'owner'))) {
          return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? (matches[0] ?? null) : matches);
        }
        return fail(403, 'Unexpected synthetic chat request');
      }
      if (path === '/rest/v1/studio_projects' && req.method === 'PATCH' && studio) {
        const idFilter = url.searchParams.get('id');
        const target = idFilter?.startsWith('eq.') ? idFilter.slice(3) : null;
        if (!target || !directoryEntries.some(row => row.project_id === target)) return fail(404, 'Fixture project not found');
        if (Object.hasOwn(input, 'cover_image_path')) {
          if (input.cover_image_path) projectPhotos.set(target, input.cover_image_path);
          else projectPhotos.delete(target);
        }
        const row = { id: target };
        return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? row : [row]);
      }
      if (!path.startsWith('/rest/v1/') || !['GET', 'HEAD'].includes(req.method)) return fail(404, 'Endpoint not in fixture');
      const filters = url.searchParams;
      const table = path.split('/').at(-1);
      let rows = [];
      let range;
      const pageRows = (items) => {
        const offset = Number(filters.get('offset') ?? 0);
        const limit = Number(filters.get('limit') ?? items.length);
        const shown = items.slice(offset, offset + limit);
        range = shown.length ? `${offset}-${offset + shown.length - 1}/${items.length}` : `*/${items.length}`;
        return shown;
      };
      if (table === 'studio_members' && actor?.studioRole && filters.get('user_id') === `eq.${actor.id}`
        && filters.get('enabled') === 'eq.true' && !(actor.email === ownerEmail && chatFileMode === 'disabled'))
        rows = [{ role: actor.studioRole, tour_seen_at: actor.tourSeen ? time : null }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_chat_messages' && intakeMode !== 'off'
        && (!filters.get('id') || filters.get('id') === `eq.${intake.replyId}`) && !filters.has('task_id')) rows = [{
        id: intake.replyId, author: 'michael', body: intakeMode === 'prose'
          ? 'Create client and project for Morgan Fixture now.' : 'I have the client and project details ready to check.',
        state: 'sent', attachments: [], created_at: time, needs_input: false, owner_user_id: actor.id
      }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_chat_messages' && ['active', 'retry'].includes(emailMode)
        && (!filters.get('id') || filters.get('id') === `eq.${change.replyId}`) && !filters.has('task_id')) rows = [{
        id: change.replyId, author: 'michael', body: 'I prepared the exact client email change for you to review.',
        state: 'sent', attachments: [], created_at: time, needs_input: false, owner_user_id: actor.id
      }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_robin_client_email_changes' && stagedReply
        && filters.get('reply_id')?.includes(stagedReply)) rows = [emailRow()];
      if (studio && actor.studioRole === 'owner' && table === 'studio_robin_intake_drafts'
        && ['active', 'retry', 'client-only'].includes(intakeMode) && filters.get('reply_id')?.includes(intake.replyId)) rows = [{
        reply_id: intake.replyId,
        payload: intakeMode === 'client-only' ? { ...intake.draft, projectTitle: null, projectType: null, brief: null } : intake.draft,
        client_id: intakeCounts.clientsCreated ? intake.clientId : null,
        project_id: intakeCounts.projectsCreated ? intake.projectId : null
      }];
      const matches = (word) => filters.get('or')?.toLowerCase().includes(word.toLowerCase());
      const taskId = filters.get('id')?.slice(3);
      const mailTask = filters.get('task_id') === `eq.${mailTaskId}` || filters.get('task_id') === `eq.${staleTaskId}`;
      if (studio && table === 'studio_tasks' && taskTitles.has(taskId)) rows = [{
        id: taskId, title: taskTitles.get(taskId), detail: 'Review the fixture project note.',
        lane: 'Projects', agent: 'pam', status: 'review', due_at: null, created_at: time,
        source_email: 'client@example.test', project_id: null, approval_revision: 2,
        context_criteria_needs_redraft: taskId === staleTaskId,
        draft_sections: { draft: 'Please check the samples before Friday.', summary: 'Foundry samples.',
          nextAction: 'Confirm the exact wording.', missing: [] }
      }];
      if (studio && navigationActive && table === 'studio_tasks' && filters.get('id') === `eq.${navigation.taskId}`) rows = [{
        ...navigationTask, detail: 'Check the existing oak finish against its signed fixture sample.',
        source_email: null, project_id: projectId, reopen_reason: 'Review again after fixture sample renewed',
        draft_sections: { draft: '', summary: 'Fixture oak finish review.', nextAction: 'Check the sample card.', missing: [] }
      }];
      if (studio && reviewBriefActive && table === 'studio_tasks' && filters.get('id') === `eq.${reviewBrief.taskId}`) {
        rows = [reviewBriefTaskRow(reviewBriefDone, reviewBriefReply)];
      }
      if (studio && navigationActive && table === 'studio_tasks' && !rows.length && filters.get('id')?.startsWith('eq.')) {
        const queued = fixtureQueue.find(row => row.id === filters.get('id').slice(3));
        if (queued) rows = [{ ...queued, detail: 'Fixture queue task for Daybook checks.', source_email: 'client@example.test',
          project_id: null, approval_revision: 1, context_criteria_needs_redraft: false, draft_sections: null }];
      }
      if (studio && navigationActive && table === 'studio_tasks' && filters.get('id')?.startsWith('in.')) {
        const ids = new Set(filters.get('id').slice(4, -1).split(','));
        rows = fixtureQueue.filter(row => ids.has(row.id));
      }
      if (studio && (navigationActive || reviewBriefActive) && table === 'studio_tasks'
        && !filters.has('id') && !filters.has('project_id')
        && (filters.get('select') === 'id,title,lane,agent,status,due_at' || filters.get('select') === 'id')) {
        const taskPool = [
          ...(navigationActive ? fixtureQueue : []),
          ...(reviewBriefActive ? [reviewBriefTaskRow(reviewBriefDone, reviewBriefReply)] : [])
        ];
        rows = pageRows(taskPool.filter(row => {
          const status = filters.get('status');
          const agent = filters.get('agent');
          const due = filters.get('due_at');
          return (!agent || agent === `eq.${row.agent}`) && (!status || status === `eq.${row.status}`
            || (status.startsWith('neq.') && status !== `neq.${row.status}`)
            || (status.startsWith('in.') && status.slice(4, -1).split(',').includes(row.status)))
            && (due !== 'not.is.null' || row.due_at !== null);
        }).sort((a,b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)));
      }
      if (studio && navigationActive && table === 'studio_events') {
        const task = filters.get('task_id');
        if (task === `eq.${navigation.taskId}`) rows = [{
          id: '91000000-0000-4000-8000-000000000007', task_id: navigation.taskId,
          actor: actors[0].id, action: navigation.taskOutcome, at: '2028-01-08T14:30:00Z', detail: 'pam'
        }];
        if (task === `eq.${navigation.otherTaskId}`) rows = [{
          id: '91000000-0000-4000-8000-000000000008', task_id: navigation.otherTaskId,
          actor: actors[0].id, action: navigation.otherTaskOutcome, at: '2028-01-08T14:31:00Z', detail: 'Unrelated task'
        }];
      }
      if (studio && table === 'studio_events' && mailTask) rows = [{
        id: 'fixture-mail-event', task_id: filters.get('task_id').slice(3), actor: null,
        action: 'Email needs attention', at: time, detail: 'owner-only mail id'
      }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_outbox' && mailTask) rows = [{
        id: '70000000-0000-4000-8000-000000000001', task_id: filters.get('task_id').slice(3),
        recipient: 'client@example.test', subject: 'Private sending record', body: 'Exact previously approved email.',
        status: 'attention', failure_reason: 'Check the fixture delivery status.'
      }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_email_templates' && filters.get('status') === 'eq.approved') rows = [{
        id: '80000000-0000-4000-8000-000000000001', name: 'Client update template', use_case: 'general', version: 1,
        studio_email_template_revisions: [{ revision: 1, subject: 'Update', body: 'A fixture template.', status: 'approved' }]
      }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_clients' && intakeMode !== 'off'
        && intakeCounts.clientsCreated && filters.get('id') === `eq.${intake.clientId}`) rows = [{
        id: intake.clientId, display_name: intake.draft.clientName, email: intake.draft.clientEmail,
        company: intake.draft.clientCompany, created_at: time
      }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_clients' && emailMode !== 'off'
        && filters.get('id') === `eq.${change.clientId}`) rows = [{ ...contact, email: currentEmail() }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_clients' && added
        && filters.get('id') === `eq.${added.id}`) rows = [added];
      if (studio && actor.studioRole === 'owner' && table === 'studio_clients' && reviewBriefActive
        && filters.get('id') === `eq.${reviewBrief.clientId}`) rows = [{
        id: reviewBrief.clientId, display_name: reviewBrief.clientName, email: reviewBrief.clientEmail,
        company: 'Fixture Workshop', created_at: time
      }];
      if (studio && table === 'studio_projects') {
        const select = filters.get('select') ?? '';
        const entry = directoryEntries.find(row => filters.get('id') === `eq.${row.project_id}`);
        if (reviewBriefActive && filters.get('id') === `eq.${reviewBrief.projectId}`) rows = [reviewBriefProjectRow()];
        if (reviewBriefActive && !filters.has('id') && select.includes('renders_url') && select.includes('cover_image_path'))
          rows = [reviewBriefProjectRow()];
        if (navigationActive && select.startsWith('id,title,project_type,workflow_key,location,current_stage,status')
          && !select.includes('progress') && !filters.has('id')) rows = directoryEntries.slice(0,2).map(({project_id, project_title}) => ({
          id: project_id, title: project_title, project_type: 'Residential', location: 'Fixture address area',
          current_stage: 1, status: 'active'
        }));
        if (navigationActive && select.includes('renders_url') && select.includes('cover_image_path') && !filters.has('id'))
          rows = directoryEntries.slice(0,3).map(({ project_id, project_title, client_name }, index) => ({
          id: project_id, title: project_title, client_name, project_type: index === 2 ? 'Commercial' : 'Residential',
          location: 'Nottingham', current_stage: [3, 1, 5][index], progress: [52, 24, 78][index], status: 'active',
          renders_url: null, cover_image_path: projectPhotos.get(project_id) ?? null, updated_at: time
        }));
        if (entry) rows = [{ id: entry.project_id, title: entry.project_title, client_name: entry.client_name,
          client_company: entry.client_company, project_type: 'Residential', status: 'active', current_stage: 0,
          rooms: [], team: [], progress: 0, version: 1, updated_at: time, created_at: time,
          renders_url: null, cover_image_path: projectPhotos.get(entry.project_id) ?? null, signoff_status: null }];
        if (actor.studioRole === 'owner' && intakeMode !== 'off' && intakeCounts.projectsCreated
          && (filters.get('id') === `eq.${intake.projectId}` || filters.get('intake_client_id') === `eq.${intake.clientId}`)) rows = [{
          id: intake.projectId, title: intake.draft.projectTitle, project_type: intake.draft.projectType,
          intake_client_id: intake.clientId, source_brief: intake.draft.brief, client_name: intake.draft.clientName,
          client_company: intake.draft.clientCompany, status: 'active', current_stage: 0, rooms: [], team: [],
          progress: 0, version: 1, updated_at: time, created_at: time
        }];
      }
      if (studio && navigationActive && table === 'studio_handoffs') rows = [fixtureHandoff];
      if (studio && navigationActive && table === 'studio_project_decisions') {
        const forProject = filters.get('project_id');
        const status = filters.get('status');
        const exact = filters.get('id');
        const result = fixtureDecisions.filter(row =>
          (!forProject || forProject === `eq.${row.project_id}`) && (!exact || exact === `eq.${row.id}`)
          && (!status || status === `eq.${row.status}` || (status.startsWith('neq.') && status !== `neq.${row.status}`)
            || (status.startsWith('in.') && status.slice(4, -1).split(',').includes(row.status))));
        rows = pageRows(result);
      }
      if (((studio && actor.studioRole === 'owner') || req.headers.apikey === secretKey)
          && table === 'studio_projects' && emailMode !== 'off') {
        const emailRecords = emailProjects.filter(row => filters.get('id') === `eq.${row.project_id}`
          || (isComposing() && filters.get('select') === 'id,title' && !filters.has('id'))
          || filters.get('intake_client_id') === `eq.${change.clientId}`);
        if (emailRecords.length) rows = emailRecords.map(row => ({ id: row.project_id, title: row.title,
          project_type: 'Residential', intake_client_id: change.clientId, client_name: change.clientName,
          status: 'active', current_stage: 0, rooms: [], team: [], progress: 0, version: 1, updated_at: time, created_at: time }));
      }
      if (studio && table === 'studio_documents' && filters.get('id') === `eq.${documentId}`)
        rows = [{ id: documentId, title: 'Foundry materials specification', version: 2 }];
      if (studio && table === 'studio_document_revisions') {
        if (filters.get('document_id') === `eq.${documentId}` && /^eq\.[12]$/.test(filters.get('revision') ?? '')) {
          rows = [{ revision: Number(filters.get('revision').slice(3)), status: 'approved', submitted_at: time,
            body: filters.get('revision') === 'eq.1' ? `${archivedPhrase}. Original specification.` : 'Current replacement specification.' }];
        } else if (matches(archivedPhrase)) {
          rows = [{ document_id: documentId, revision: 1, change_note: 'Material tested for bench', status: 'approved',
            submitted_at: time, studio_documents: { title: 'Foundry materials specification' } }];
        }
      }
      if (studio && actionMode !== 'off' && table === 'studio_tasks'
        && (filters.get('id') === `eq.${action.taskId}` || inIds(filters.get('id')).includes(action.taskId))) rows = [{
        id: action.taskId, title: 'Reply to Sam', detail: 'Fixture draft task.', lane: 'Studio', agent: 'pam',
        status: taskClosed ? 'done' : 'review', due_at: null, created_at: time, source_email: null, project_id: null,
        approval_revision: 2, context_criteria_needs_redraft: false,
        draft_sections: { draft: taskDraftBody, summary: 'Reply to Sam.', nextAction: 'Check the wording.', missing: [] }
      }];
      if (studio && actionMode !== 'off' && table === 'studio_documents'
        && (filters.get('id') === `eq.${action.docId}` || inIds(filters.get('id')).includes(action.docId))) rows = [{
        id: action.docId, title: 'Refund policy', kind: 'policy', status: docApproved ? 'approved' : 'needs_review',
        version: 0, learning_project_id: null
      }];
      if (studio && actionMode !== 'off' && table === 'studio_document_revisions'
        && (filters.get('document_id') === `eq.${action.docId}` || inIds(filters.get('document_id')).includes(action.docId))
        && filters.get('status') === 'eq.needs_review' && !docApproved) rows = [{
        document_id: action.docId, revision: 1, change_note: 'Clearer steps', body: docBody, status: 'needs_review', submitted_at: time
      }];
      if (studio && actor.studioRole === 'owner' && table === 'studio_questions' &&
        (matches('limestone') || filters.get('id') === `eq.${questionId}`)) rows = [
        { id: questionId, question, category: 'timing', status: 'waiting', created_at: time, answer: 'Internal owner note' }
      ];
      // Count-only queries (select id, count exact, head true) rely on the total
      // in content-range. Report the matched rows when nothing was paged.
      return put((req.headers.accept ?? '').includes('vnd.pgrst.object') ? (rows[0] ?? null) : rows, 200, range ?? `*/${rows.length}`);
    } catch {
      return fail(500, 'Fixture received an unexpected request');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(new URL(providerOrigin).port), '127.0.0.1', resolve);
  });
  return server;
}
