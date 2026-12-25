export type View = 'today' | 'work' | 'projects' | 'clients' | 'money' | 'studio' | 'brief' | 'approvals';
export type NeedKind = 'work' | 'question' | 'followup' | 'approval' | 'idea';
export type NeedOutcome = 'approved' | 'changes';

export interface Resolution {
  outcome: NeedOutcome;
  note?: string;
}

export interface Point {
  label: string;
  value: string;
}

export interface Evidence {
  brief: string;
  checks: string[];
  received: string;
}

export interface Need {
  id: string;
  kind: NeedKind;
  kindLabel: string;
  lane: string;
  owner: string;
  ownerRole: string;
  title: string;
  context: string;
  meta: string;
  due: string;
  reason: string;
  detail: string;
  points: Point[];
  evidence: Evidence;
  draftLabel: string;
  draft: string;
  subject?: string;
  recipient?: string;
  draftHint?: string;
  approveLabel: string;
  approveTitle?: string;
  approveDone: string;
  nextApproved: string;
  changesLabel: string;
  changesTitle?: string;
  changesDone: string;
  nextChanges: string;
  changesPrompt: string;
  changesSubmitLabel?: string;
}

export interface ExtraWork {
  id: string;
  kindLabel: string;
  lane: string;
  owner: string;
  ownerRole: string;
  title: string;
  context: string;
  status: 'progress' | 'queued' | 'done';
  statusLabel: string;
  due: string;
  meta: string;
  reason: string;
  detail: string;
  points: Point[];
  steps: { label: string; state: 'done' | 'current' | 'todo' }[];
  note: string;
  linkLabel?: string;
  link?: { view: View; tab?: string; item?: string };
}

export interface NeedLink {
  label: string;
  view: View;
  tab?: string;
  item?: string;
}

export interface UpcomingItem {
  day: string;
  date: string;
  title: string;
  meta: string;
}

export interface ProjectEntry {
  id: string;
  title: string;
  clientId: string;
  clientName: string;
  type: string;
  location: string;
  budget: string;
  start: string;
  stageIndex: number;
  stageLabel: string;
  progress: number;
  image: string;
  imageAlt: string;
  description: string;
  rooms: string[];
  team: { name: string; role: string }[];
  activity: { when: string; text: string }[];
  nextStep: string;
  facts: Point[];
}

export interface TimelineEntry {
  date: string;
  tag: string;
  title: string;
  body: string;
  link?: NeedLink;
}

export interface ClientEntry {
  id: string;
  name: string;
  type: string;
  location: string;
  status: string;
  lastTouch: string;
  email: string;
  phone: string;
  projectId?: string;
  timeline: TimelineEntry[];
}

export interface EnquiryEntry {
  id: string;
  name: string;
  type: string;
  received: string;
  summary: string;
  status: string;
  clientId?: string;
  questionId?: string;
}

export interface CustomerQuestion {
  id: string;
  needId?: string;
  question: string;
  name: string;
  category: string;
  asked: string;
  context: string;
  draft: string;
}

export interface FollowUpEntry {
  id: string;
  name: string;
  project: string;
  due: string;
  note: string;
  needId?: string;
}

export interface BookingEntry {
  id: string;
  day: string;
  date: string;
  time: string;
  name: string;
  type: string;
  location: string;
  clientId?: string;
}

export const DAYBOOK_NEEDS: Need[] = [
  {
    id: 'need-brief',
    kind: 'work',
    kindLabel: 'Work decision',
    lane: 'eDesign',
    owner: 'Ella Vator',
    ownerRole: 'Client & Briefs',
    title: 'Review the bedroom brief',
    context: 'Bedroom brief · ED-024',
    meta: 'Consultation waiting · Due today',
    due: 'Due today',
    reason: 'The consultation cannot be booked until one measurement is confirmed.',
    detail: 'The brief and photos are in. The measured plan shows wall lengths and window positions, but the ceiling height is missing. The curtain heading also changes the fabric quantity.',
    points: [
      { label: 'Client', value: 'Alex Sample' },
      { label: 'Reference', value: 'ED-024' },
      { label: 'Due', value: 'Today, 4pm' }
    ],
    evidence: {
      brief: 'We would like the bedroom to feel calmer. The bed stays on the left wall and we need room for a reading chair by the window.',
      checks: [
        'Measured plan checked. Wall lengths and window positions are clear.',
        'Ceiling height is missing. The layout check cannot start without it.',
        'Curtain heading is not chosen yet. It changes the fabric quantity.'
      ],
      received: 'Measured plan (PDF) · 4 photos · Client note'
    },
    draftLabel: 'Suggested reply to Alex',
    recipient: 'alex@example.com',
    subject: 'Bedroom layout — one quick measurement',
    draft: 'Hi Alex,\n\nThank you for sending the photos and the measured plan. Before we book your consultation, could you confirm the ceiling height in the bedroom? It helps us check the window and lighting layout properly.\n\nIt would also help to know whether you prefer a pencil pleat or wave curtain heading. Once we have both, we will send the consultation times.\n\nWarm regards,\nJohn',
    draftHint: 'This reply is prepared by Ella. Edit any words before you approve it.',
    approveLabel: 'Approve and send',
    approveDone: 'Your reply is approved and queued for Alex Sample.',
    nextApproved: 'Alex will get the reply in the next few minutes. We will remind you if there is no answer by tomorrow.',
    changesLabel: 'Ask for changes',
    changesDone: 'The draft is back with Ella and your note is attached.',
    nextChanges: 'Ella will bring a new draft back to Needs you when it is ready.',
    changesPrompt: 'Tell Ella what to change.'
  },
  {
    id: 'need-question',
    kind: 'question',
    kindLabel: 'Customer question',
    lane: 'Studio',
    owner: 'Robin Banks',
    ownerRole: 'Studio Coordinator',
    title: 'Can you quote for the garden room too?',
    context: 'Priya Shah · Customer question',
    meta: 'Waiting 6 hours · Website question',
    due: 'Waiting 6 hours',
    reason: 'A customer is waiting for a clear answer before she books a visit.',
    detail: 'Priya asks whether the garden room can be added to the living room quote, and whether that changes the site visit.',
    points: [
      { label: 'Asked by', value: 'Priya Shah' },
      { label: 'Channel', value: 'own-id.co.uk' },
      { label: 'Waiting', value: '6 hours' }
    ],
    evidence: {
      brief: 'We are renovating the living room and would love to add the garden room later. Can both be quoted together?',
      checks: [
        'The garden room can sit in the same fee proposal as the living room.',
        'One site visit can cover both rooms.',
        'A reply today keeps the booking on track for next week.'
      ],
      received: 'Website question · 11 December, 8:42am'
    },
    draftLabel: 'Answer for the website',
    draft: 'Yes — we can include the garden room in the same quote. Send us a photo of the space and we will confirm the fee and visit time within one working day.',
    draftHint: 'This answer will appear on the public questions page and go to Priya by email.',
    approveLabel: 'Approve answer',
    approveTitle: 'Answer approved',
    approveDone: 'Your answer is approved and queued for Priya Shah.',
    nextApproved: 'Priya will get the answer by email and see it on the public questions page.',
    changesLabel: 'Ask for changes',
    changesDone: 'The answer is back with Robin and your note is attached.',
    nextChanges: 'Robin will bring a new answer back to Needs you when it is ready.',
    changesPrompt: 'Tell Robin what to change.'
  },
  {
    id: 'need-followup',
    kind: 'followup',
    kindLabel: 'Follow-up',
    lane: 'Commercial',
    owner: 'Robin Banks',
    ownerRole: 'Studio Coordinator',
    title: 'Follow up with Sam Sample',
    context: 'Shop refit, Derby · Proposal sent',
    meta: '7 days since the proposal · Due today',
    due: 'Due today',
    reason: 'The proposal has been open for a week with no reply.',
    detail: 'Sam asked for a few days to review the shop refit proposal. A short call will keep the decision moving.',
    points: [
      { label: 'Client', value: 'Sam Sample' },
      { label: 'Project', value: 'Shop refit, Derby' },
      { label: 'Sent', value: '4 December' }
    ],
    evidence: {
      brief: 'We are aiming to open the shop before Easter. The layout feels right; I just need to check the numbers with my partner.',
      checks: [
        'Proposal sent 7 days ago. No reply yet.',
        'Thursday afternoon is free for a call.',
        'A short, friendly nudge is better than a longer email.'
      ],
      received: '2 December · Referral from Alex Sample'
    },
    draftLabel: 'Follow-up email to Sam',
    recipient: 'sam@example.com',
    subject: 'Your shop refit proposal',
    draft: 'Hi Sam,\n\nI hope the shop refit proposal has had a chance to land. I have kept Thursday afternoon free if you would like a short call to talk through the layout or the budget.\n\nWould 3pm on Thursday suit?\n\nWarm regards,\nJohn',
    draftHint: 'This email is prepared by Robin. Edit any words before you approve it.',
    approveLabel: 'Approve and send',
    approveDone: 'Your follow-up is approved and queued for Sam Sample.',
    nextApproved: 'Sam will get the email in the next few minutes. The proposal stays open on his timeline.',
    changesLabel: 'Snooze to Monday',
    changesTitle: 'Snoozed until Monday',
    changesDone: 'This follow-up will come back to Needs you on Monday 14 December.',
    nextChanges: 'You can bring it back sooner from the shop refit timeline.',
    changesPrompt: 'Add a note for Monday (optional).',
    changesSubmitLabel: 'Snooze'
  },
  {
    id: 'need-template',
    kind: 'approval',
    kindLabel: 'Approval',
    lane: 'Studio',
    owner: 'Robin Banks',
    ownerRole: 'Studio Coordinator',
    title: 'Approve the handover email',
    context: 'Email templates · Handover v3',
    meta: 'Template v3 · Waiting for sign-off',
    due: 'Draft ready',
    reason: 'This template cannot be used for clients until you approve it.',
    detail: 'The handover note now explains what happens after the final styling day and lists the care guide.',
    points: [
      { label: 'Template', value: 'Client handover' },
      { label: 'Version', value: '3' },
      { label: 'Used for', value: 'All projects' }
    ],
    evidence: {
      brief: 'Previous handover emails were warm, but clients still asked what happens next.',
      checks: [
        'Adds a clear “what happens next” section.',
        'Lists care notes and supplier contacts.',
        'Includes a two-week check-in promise.'
      ],
      received: 'Updated by Robin Banks · 10 December'
    },
    draftLabel: 'Template preview',
    subject: 'Your handover pack',
    draft: 'Hello,\n\nIt has been a pleasure bringing your space together. Your handover pack brings all the details into one place: care notes, supplier contacts and our aftercare promise.\n\nWe will send a short check-in in two weeks to see how everything is settling in.\n\nWarm regards,\nThe Own. team',
    draftHint: 'Approving this template lets the team use it in future client emails.',
    approveLabel: 'Approve template',
    approveTitle: 'Template approved',
    approveDone: 'The handover template is approved and ready for the team.',
    nextApproved: 'The team can use this template in client emails from now on.',
    changesLabel: 'Ask for changes',
    changesDone: 'The template is back with Robin and your note is attached.',
    nextChanges: 'Robin will bring a new version back to Needs you when it is ready.',
    changesPrompt: 'Tell Robin what to change.'
  },
  {
    id: 'need-idea',
    kind: 'idea',
    kindLabel: 'Website idea',
    lane: 'Studio',
    owner: 'Kent C Strait',
    ownerRole: 'Digital & IT',
    title: 'Add a commercial spaces page to own.site',
    context: 'own.site · Website idea',
    meta: 'Suggested by Kent C Strait · 10 December',
    due: 'Waiting for review',
    reason: 'Commercial enquiries are rising, but the site has no clear page for them.',
    detail: 'Kent suggests one page with two case studies, a clear process and a link to request a consultation.',
    points: [
      { label: 'Site', value: 'own-id.co.uk' },
      { label: 'Suggested', value: '10 December' },
      { label: 'Effort', value: 'Small' }
    ],
    evidence: {
      brief: 'Commercial enquiries come in by word of mouth, but there is nowhere to send them.',
      checks: [
        'Two commercial stories are ready to publish.',
        'Services and fees can be explained on one page.',
        'Kent needs sign-off before building the preview.'
      ],
      received: 'Website review · 10 December'
    },
    draftLabel: 'Suggested page outline',
    draft: 'Commercial spaces\n\n- Two project stories: shop refit and studio office\n- How we work: listen, measure, design, deliver\n- Fees from £950 for an initial consultation\n- Enquire with your floor area and target opening date',
    draftHint: 'Kent will use this outline to build a preview. Nothing goes live without your review.',
    approveLabel: 'Approve for build',
    approveTitle: 'Approved for build',
    approveDone: 'Approved. Kent will prepare the page preview.',
    nextApproved: 'A preview will come back to Needs you before anything is published.',
    changesLabel: 'Hold for now',
    changesTitle: 'Held for later',
    changesDone: 'The idea is held for later. Nothing is published.',
    nextChanges: 'You can pick this up again from your website ideas.',
    changesPrompt: 'Add a note for Kent (optional).',
    changesSubmitLabel: 'Hold idea'
  }
];

export const DAYBOOK_EXTRA_WORK: ExtraWork[] = [
  {
    id: 'work-sourcing',
    kindLabel: 'Project task',
    lane: 'Home',
    owner: 'Holly Daze',
    ownerRole: 'Project Supervisor',
    title: 'Compare lighting and joinery samples',
    context: 'Garden Room Residence · Detailed design',
    status: 'progress',
    statusLabel: 'In progress',
    due: 'Review tomorrow',
    meta: '3 suppliers compared',
    reason: 'Holly is comparing lead time, finish and price before she recommends a joinery finish.',
    detail: 'The shortlist covers three oak finishes, two pendant options and the window-seat fabric. A recommendation will be ready for your review tomorrow.',
    points: [
      { label: 'Project', value: 'Garden Room Residence' },
      { label: 'Stage', value: 'Detailed design' },
      { label: 'Ready', value: 'Tomorrow, 10am' }
    ],
    steps: [
      { label: 'Request samples from three suppliers', state: 'done' },
      { label: 'Compare lead time, finish and price', state: 'current' },
      { label: 'Send a recommendation for review', state: 'todo' }
    ],
    note: 'Holly is working on this. No decision is needed yet.',
    linkLabel: 'Open project',
    link: { view: 'projects', tab: 'all', item: 'project-garden' }
  },
  {
    id: 'work-finance',
    kindLabel: 'Studio task',
    lane: 'Studio',
    owner: 'Justin Thyme',
    ownerRole: 'Finance & Bookkeeping',
    title: 'Prepare the weekly money review',
    context: 'Weekly money review · Friday',
    status: 'queued',
    statusLabel: 'In queue',
    due: 'Due Friday',
    meta: 'Cash position and supplier bills',
    reason: 'Justin is bringing the week’s cash position and supplier bills into one summary.',
    detail: 'The review will show money received, bills due and any supplier payments that need your attention before the weekend.',
    points: [
      { label: 'Runs', value: 'Friday morning' },
      { label: 'Covers', value: 'Cash, bills, invoices' },
      { label: 'Owner', value: 'Justin Thyme' }
    ],
    steps: [
      { label: 'Collect bank and invoice figures', state: 'todo' },
      { label: 'Flag bills due in the next 14 days', state: 'todo' },
      { label: 'Share the review on Today', state: 'todo' }
    ],
    note: 'In the queue. Justin will pick this up next.',
    linkLabel: 'Open Money',
    link: { view: 'money', tab: 'finance' }
  },
  {
    id: 'work-open-house',
    kindLabel: 'Project task',
    lane: 'Growth',
    owner: 'Thai Poe',
    ownerRole: 'Marketing & Social',
    title: 'Plan the Christmas open house',
    context: 'Christmas open house · Saturday',
    status: 'progress',
    statusLabel: 'In progress',
    due: 'Saturday',
    meta: 'Invites sent to 40 past clients',
    reason: 'Thai is checking final numbers, signage and the welcome note for Saturday’s open house.',
    detail: 'Six replies have come in so far. Two past clients said they will come, and the welcome note is ready to print.',
    points: [
      { label: 'Date', value: 'Saturday, 12 December' },
      { label: 'Guests', value: '6 replies so far' },
      { label: 'Owner', value: 'Thai Poe' }
    ],
    steps: [
      { label: 'Send invitations to past clients', state: 'done' },
      { label: 'Confirm signs and welcome note', state: 'current' },
      { label: 'Share a short recap on Monday', state: 'todo' }
    ],
    note: 'Thai is working on this. No decision is needed yet.',
    linkLabel: 'Open Growth',
    link: { view: 'money', tab: 'growth' }
  },
  {
    id: 'work-return',
    kindLabel: 'Completed task',
    lane: 'Home',
    owner: 'Holly Daze',
    ownerRole: 'Project Supervisor',
    title: 'Order the window-seat fabric',
    context: 'Garden Room Residence · Procurement',
    status: 'done',
    statusLabel: 'Done',
    due: 'Completed yesterday',
    meta: 'Delivery expected 19 December',
    reason: 'The linen fabric is ordered and the supplier has confirmed the lead time.',
    detail: 'Two metres of oatmeal linen were ordered for the window seat. Delivery is expected on 19 December.',
    points: [],
    steps: [],
    note: 'Finished yesterday by Holly Daze.',
    linkLabel: 'Open project',
    link: { view: 'projects', tab: 'all', item: 'project-garden' }
  },
  {
    id: 'work-bedroom',
    kindLabel: 'Completed task',
    lane: 'eDesign',
    owner: 'Ella Vator',
    ownerRole: 'Client & Briefs',
    title: 'Send the bedroom welcome pack',
    context: 'Bedroom brief · ED-024',
    status: 'done',
    statusLabel: 'Done',
    due: 'Completed Monday',
    meta: 'Photos arrived the same day',
    reason: 'The client has the welcome pack and the photo checklist.',
    detail: 'Ella sent the welcome pack and the measuring guide. The client replied with photos the same day.',
    points: [],
    steps: [],
    note: 'Finished Monday by Ella Vator.',
    linkLabel: 'Open client',
    link: { view: 'clients', tab: 'clients', item: 'client-alex' }
  }
];

export const PROJECT_STAGES = ['Enquiry', 'Concept', 'Design', 'Detail', 'Procurement', 'Install', 'Handover'];

export const DAYBOOK_PROJECTS: ProjectEntry[] = [
  {
    id: 'project-garden',
    title: 'Garden Room Residence',
    clientId: 'client-alex',
    clientName: 'Alex Sample',
    type: 'Residential',
    location: 'West Bridgford, Nottingham',
    budget: '£74,000',
    start: '6 October 2026',
    stageIndex: 3,
    stageLabel: 'Detailed design',
    progress: 58,
    image: '/daybook/garden-room.jpg',
    imageAlt: 'Warm living room with full-height windows and pale sofas at the Garden Room Residence',
    description: 'A considered refresh of a family home, opening up the ground floor and bringing warmth and texture into the rooms used most often.',
    rooms: ['Kitchen', 'Living room', 'Garden room', 'Bedroom'],
    team: [
      { name: 'John Neal', role: 'Design Director' },
      { name: 'Holly Daze', role: 'Project Supervisor' },
      { name: 'Ella Vator', role: 'Client & Briefs' }
    ],
    activity: [
      { when: 'Today', text: 'Bedroom brief is waiting for the ceiling height and curtain heading.' },
      { when: 'Yesterday', text: 'Holly ordered the oatmeal linen for the window seat.' },
      { when: '8 December', text: 'Design stage marked as complete. Detailed design started.' }
    ],
    nextStep: 'Confirm the bedroom measurements, then review the lighting and joinery samples.',
    facts: [
      { label: 'Client', value: 'Alex Sample' },
      { label: 'Budget', value: '£74,000' },
      { label: 'Started', value: '6 October 2026' },
      { label: 'Open snags', value: '1' }
    ]
  },
  {
    id: 'project-shop',
    title: 'Shop Refit, Derby',
    clientId: 'client-sam',
    clientName: 'Sam Sample',
    type: 'Commercial',
    location: 'Derby',
    budget: '£42,000',
    start: '2 December 2026',
    stageIndex: 1,
    stageLabel: 'Concept design',
    progress: 34,
    image: '/daybook/shop-refit.jpg',
    imageAlt: 'Independent shop interior with shelves, hanging rails and display tables',
    description: 'A new home for a small independent shop: a clearer shop front, two fitting rooms and a flexible retail floor for events.',
    rooms: ['Shop front', 'Retail floor', 'Two fitting rooms'],
    team: [
      { name: 'John Neal', role: 'Design Director' },
      { name: 'Ella Vator', role: 'Client & Briefs' },
      { name: 'Kent C Strait', role: 'Digital & IT' }
    ],
    activity: [
      { when: 'Today', text: 'Follow-up email is drafted. The proposal has been open for seven days.' },
      { when: '9 December', text: 'Concept layout shared with Sam.' },
      { when: '7 December', text: 'Site visit completed. Measurements and photos saved.' }
    ],
    nextStep: 'Check the fee proposal and book a short call for Thursday afternoon.',
    facts: [
      { label: 'Client', value: 'Sam Sample' },
      { label: 'Budget', value: '£42,000' },
      { label: 'Started', value: '2 December 2026' },
      { label: 'Target', value: 'Open before Easter' }
    ]
  },
  {
    id: 'project-kitchen',
    title: 'Kitchen & Snug',
    clientId: 'client-alex',
    clientName: 'Alex Sample',
    type: 'Residential',
    location: 'West Bridgford, Nottingham',
    budget: '£24,000',
    start: '20 November 2026',
    stageIndex: 4,
    stageLabel: 'Procurement',
    progress: 76,
    image: '/daybook/kitchen-snug.jpg',
    imageAlt: 'Bright kitchen with stone worktop, open shelves and terracotta cookware',
    description: 'A warmer kitchen with a small snug for everyday family life. The joinery is agreed and supplier orders are going out.',
    rooms: ['Kitchen', 'Snug'],
    team: [
      { name: 'John Neal', role: 'Design Director' },
      { name: 'Holly Daze', role: 'Project Supervisor' }
    ],
    activity: [
      { when: '9 December', text: 'Pendant lights ordered. Delivery expected 18 December.' },
      { when: '4 December', text: 'Joinery drawings approved by the client.' },
      { when: '28 November', text: 'Design stage marked as complete.' }
    ],
    nextStep: 'Confirm the snug bench upholstery and check the tap delivery date.',
    facts: [
      { label: 'Client', value: 'Alex Sample' },
      { label: 'Budget', value: '£24,000' },
      { label: 'Started', value: '20 November 2026' },
      { label: 'Orders', value: '2 of 4 placed' }
    ]
  }
];

export const DAYBOOK_CLIENTS: ClientEntry[] = [
  {
    id: 'client-alex',
    name: 'Alex Sample',
    type: 'Residential',
    location: 'West Bridgford, Nottingham',
    status: 'Active client',
    lastTouch: 'Today',
    email: 'alex@example.com',
    phone: '01632 960123',
    projectId: 'project-garden',
    timeline: [
      {
        date: '11 Dec',
        tag: 'Decision',
        title: 'Bedroom brief needs one measurement',
        body: 'Ella checked the plan and photos. The ceiling height is missing, so the consultation cannot be booked yet.',
        link: { label: 'Open in Work', view: 'work', tab: 'queue', item: 'need-brief' }
      },
      {
        date: '11 Dec',
        tag: 'Project',
        title: 'Garden Room Residence · detailed design',
        body: 'The project is at 58%. Holly ordered the window-seat linen yesterday and is comparing lighting and joinery samples.',
        link: { label: 'Open project', view: 'projects', tab: 'all', item: 'project-garden' }
      },
      {
        date: '10 Dec',
        tag: 'Email',
        title: 'Welcome pack and measuring guide sent',
        body: 'Alex replied with photos the same afternoon. The measured plan followed the next morning.',
        link: { label: 'Open in Work', view: 'work', tab: 'progress', item: 'work-bedroom' }
      },
      {
        date: '8 Dec',
        tag: 'Enquiry',
        title: 'Asked for help with the living room and garden room',
        body: 'Website enquiry for a south-facing living room, with the garden room to follow.'
      }
    ]
  },
  {
    id: 'client-sam',
    name: 'Sam Sample',
    type: 'Commercial',
    location: 'Derby',
    status: 'Proposal out',
    lastTouch: 'Today',
    email: 'sam@example.com',
    phone: '01632 960124',
    projectId: 'project-shop',
    timeline: [
      {
        date: '11 Dec',
        tag: 'Follow-up',
        title: 'Follow-up due today',
        body: 'The shop refit proposal has been open for seven days. A short email is ready to check and send.',
        link: { label: 'Open in Work', view: 'work', tab: 'queue', item: 'need-followup' }
      },
      {
        date: '9 Dec',
        tag: 'Proposal',
        title: 'Shop refit fee proposal sent',
        body: 'Concept design, joinery drawings and site visits for the shop front, retail floor and two fitting rooms.'
      },
      {
        date: '7 Dec',
        tag: 'Visit',
        title: 'Site visit at the shop',
        body: 'Measured the shop front and main floor. Sam asked for a flexible layout for small evening events.',
        link: { label: 'Open project', view: 'projects', tab: 'all', item: 'project-shop' }
      },
      {
        date: '2 Dec',
        tag: 'Enquiry',
        title: 'Referred by Alex Sample',
        body: 'Sam called about a shop refit and an initial consultation on the proposed layout.'
      }
    ]
  },
  {
    id: 'client-priya',
    name: 'Priya Shah',
    type: 'Residential',
    location: 'Wollaton, Nottingham',
    status: 'New enquiry',
    lastTouch: 'Today',
    email: 'priya@example.com',
    phone: '01632 960125',
    timeline: [
      {
        date: '11 Dec',
        tag: 'Question',
        title: 'Asked if the garden room can be quoted with the living room',
        body: 'Sent through the website at 8:42am. A drafted answer is waiting for approval.',
        link: { label: 'Open in Work', view: 'work', tab: 'queue', item: 'need-question' }
      },
      {
        date: '11 Dec',
        tag: 'Enquiry',
        title: 'Website enquiry for a living room refresh',
        body: 'Looking for advice on layout, colour and lighting, with the garden room as a later phase.'
      }
    ]
  }
];

export const DAYBOOK_ENQUIRIES: EnquiryEntry[] = [
  {
    id: 'enq-priya',
    name: 'Priya Shah',
    type: 'Residential',
    received: '11 Dec, 8:42am',
    summary: 'Living room refresh with the garden room as a later phase. Asked whether both can be quoted together.',
    status: 'Question waiting',
    clientId: 'client-priya'
  },
  {
    id: 'enq-sam',
    name: 'Sam Sample',
    type: 'Commercial',
    received: '2 Dec, 11:15am',
    summary: 'Shop refit and an initial consultation on the proposed layout.',
    status: 'Proposal out',
    clientId: 'client-sam'
  },
  {
    id: 'enq-alex',
    name: 'Alex Sample',
    type: 'Residential',
    received: '8 Dec, 9:05am',
    summary: 'South-facing living room, layout, colour and lighting, with the garden room to follow.',
    status: 'Project active',
    clientId: 'client-alex'
  },
  {
    id: 'enq-mark',
    name: 'Mark Evans',
    type: 'Residential',
    received: '10 Dec, 4:20pm',
    summary: 'Asking whether the studio works outside Nottingham for a barn conversion near Newark.',
    status: 'New',
    questionId: 'question-area'
  }
];

export const DAYBOOK_QUESTIONS: CustomerQuestion[] = [
  {
    id: 'question-garden',
    needId: 'need-question',
    question: 'Can you quote for the garden room too?',
    name: 'Priya Shah',
    category: 'Fees & scope',
    asked: 'Today, 8:42am',
    context: 'Living room refresh · Website question',
    draft: 'Yes — we can include the garden room in the same quote. Send us a photo of the space and we will confirm the fee and visit time within one working day.'
  },
  {
    id: 'question-area',
    question: 'Do you work outside Nottingham?',
    name: 'Mark Evans',
    category: 'Working area',
    asked: 'Yesterday, 4:20pm',
    context: 'Barn conversion near Newark · Website question',
    draft: 'Yes. We work across the East Midlands and take on a small number of projects further afield. Share a little about the barn and we will let you know how we could help.'
  },
  {
    id: 'question-timing',
    question: 'How long does a full room refresh take?',
    name: 'Sophie Bell',
    category: 'Process',
    asked: '9 December',
    context: 'Dining room · Website question',
    draft: 'Most full room refreshes take eight to twelve weeks from the first visit to the final styling day. Joinery and bespoke furniture can add a few weeks, and we will give you a clear plan after the consultation.'
  }
];

export const DAYBOOK_FOLLOWUPS: FollowUpEntry[] = [
  {
    id: 'follow-sam',
    name: 'Sam Sample',
    project: 'Shop refit, Derby',
    due: 'Today',
    note: 'Proposal sent 4 December. Offer a call on Thursday afternoon.',
    needId: 'need-followup'
  },
  {
    id: 'follow-alex',
    name: 'Alex Sample',
    project: 'Kitchen & Snug',
    due: 'Mon 14 Dec',
    note: 'Check the snug bench upholstery and confirm the tap delivery date.'
  },
  {
    id: 'follow-priya',
    name: 'Priya Shah',
    project: 'Living room refresh',
    due: 'Tue 15 Dec',
    note: 'If there is no reply to the answer, offer two consultation times.'
  },
  {
    id: 'follow-sophie',
    name: 'Sophie Bell',
    project: 'Dining room enquiry',
    due: 'Wed 16 Dec',
    note: 'Share the process guide and ask for a photo of the dining room.'
  }
];

export const DAYBOOK_BOOKINGS: BookingEntry[] = [
  {
    id: 'booking-garden',
    day: 'Mon',
    date: '14 Dec',
    time: '10:00',
    name: 'Alex Sample',
    type: 'Garden room consultation',
    location: 'On site · West Bridgford',
    clientId: 'client-alex'
  },
  {
    id: 'booking-shop',
    day: 'Tue',
    date: '15 Dec',
    time: '14:00',
    name: 'Sam Sample',
    type: 'Proposal call',
    location: 'Video call',
    clientId: 'client-sam'
  },
  {
    id: 'booking-priya',
    day: 'Wed',
    date: '16 Dec',
    time: '11:30',
    name: 'Priya Shah',
    type: 'First consultation',
    location: 'Studio · Nottingham',
    clientId: 'client-priya'
  },
  {
    id: 'booking-mark',
    day: 'Thu',
    date: '17 Dec',
    time: '09:30',
    name: 'Mark Evans',
    type: 'Barn conversion call',
    location: 'Video call'
  }
];

export const DAYBOOK_UPCOMING: UpcomingItem[] = [
  { day: 'Mon', date: '14 Dec', title: 'Garden room consultation', meta: 'Alex Sample · 10:00, on site' },
  { day: 'Tue', date: '15 Dec', title: 'Shop refit proposal call', meta: 'Sam Sample · 14:00, video call' },
  { day: 'Wed', date: '16 Dec', title: 'Lighting and joinery samples due', meta: 'Holly Daze · review in the morning' },
  { day: 'Thu', date: '17 Dec', title: 'First consultation with Priya Shah', meta: 'Priya Shah · 11:30, studio' }
];

export const DAYBOOK_WEEK = {
  label: '5 – 11 December 2026',
  stats: [
    { label: 'Jobs finished', value: '5' },
    { label: 'Emails sent', value: '7' },
    { label: 'Possible work', value: '£68,500' }
  ],
  moved: [
    { title: 'Kitchen & Snug moved into procurement', detail: 'Joinery drawings approved and two supplier orders placed.' },
    { title: 'Shop refit fee proposal sent', detail: 'Sam has the proposal and a call is planned for Thursday.' },
    { title: 'Garden Room Residence reached detailed design', detail: 'The design stage closed on 8 December at 58% complete.' }
  ],
  focus: 'Reply to every new enquiry within one working day.'
};

export interface OfficeRow {
  name: string;
  role: string;
  focus: string;
  status: string;
  tone: 'done' | 'active' | 'quiet';
}

export const DAYBOOK_OFFICE: OfficeRow[] = [
  { name: 'Ella Vator', role: 'Client & Briefs', focus: 'Waiting for the bedroom measurement and curtain heading', status: 'Needs one reply', tone: 'active' },
  { name: 'Holly Daze', role: 'Project Supervisor', focus: 'Comparing lighting and joinery samples', status: 'Working', tone: 'active' },
  { name: 'Justin Thyme', role: 'Finance & Bookkeeping', focus: 'Weekly money review, queued for Friday morning', status: 'In queue', tone: 'quiet' },
  { name: 'Thai Poe', role: 'Marketing & Social', focus: 'Final signs and welcome note for the open house', status: 'Working', tone: 'active' },
  { name: 'Kent C Strait', role: 'Digital & IT', focus: 'Waiting for sign-off on the commercial spaces page', status: 'Waiting', tone: 'quiet' },
  { name: 'Robin Banks', role: 'Studio Coordinator', focus: 'Keeping decisions, drafts and follow-ups in order', status: 'Active', tone: 'done' }
];

export const DAYBOOK_HANDOFFS = [
  { id: 'handoff-1', from: 'Ella Vator', to: 'Robin Banks', title: 'Ceiling height needed for the bedroom', detail: 'The measured plan is clear, but the ceiling height is missing. The layout check cannot start.', status: 'done', label: 'Done', when: '9 Dec' },
  { id: 'handoff-2', from: 'Robin Banks', to: 'Holly Daze', title: 'Check the window and lighting plan', detail: 'Use the confirmed ceiling height. Check the window position and lighting plan before the brief closes.', status: 'active', label: 'In progress', when: 'Today' },
  { id: 'handoff-3', from: 'Holly Daze', to: 'Robin Banks', title: 'Lighting check ready for review', detail: 'The window and lighting check is complete. The brief is ready for John to review.', status: 'queued', label: 'Waiting', when: 'Tomorrow' }
];

export const DAYBOOK_CAPACITY = [
  { name: 'Ella Vator', role: 'Client & Briefs', thisWeek: 82, nextWeek: 64, note: 'Light next week' },
  { name: 'Holly Daze', role: 'Project Supervisor', thisWeek: 94, nextWeek: 88, note: 'Nearly full' },
  { name: 'Justin Thyme', role: 'Finance & Bookkeeping', thisWeek: 48, nextWeek: 52, note: 'Balanced' },
  { name: 'Thai Poe', role: 'Marketing & Social', thisWeek: 76, nextWeek: 42, note: 'Open next week' },
  { name: 'Kent C Strait', role: 'Digital & IT', thisWeek: 58, nextWeek: 70, note: 'Balanced' }
];

export const DAYBOOK_FINANCE = {
  stats: [
    { label: 'Money in the bank', value: '£48,200', note: 'Updated this morning' },
    { label: 'Awaiting payment', value: '£12,400', note: 'Two client invoices' },
    { label: 'Bills due', value: '£3,860', note: 'Next 14 days' }
  ],
  moneyIn: [
    { title: 'Kitchen & Snug · second payment', who: 'Alex Sample', amount: '£12,000', due: 'Due 18 Dec', status: 'Sent' },
    { title: 'Garden Room Residence · design fee', who: 'Alex Sample', amount: '£14,800', due: 'Paid 28 Nov', status: 'Paid' },
    { title: 'Shop refit · concept design', who: 'Sam Sample', amount: '£8,400', due: 'On proposal', status: 'Draft' }
  ],
  moneyOut: [
    { title: 'Oak joinery deposit', who: 'Bramley Joinery', amount: '£2,450', due: 'Due 16 Dec', status: 'Due' },
    { title: 'Linen window-seat fabric', who: 'Nettle & Loom', amount: '£680', due: 'Due 19 Dec', status: 'Scheduled' },
    { title: 'Studio rent', who: 'Lace Market Studios', amount: '£1,250', due: 'Paid 1 Dec', status: 'Paid' }
  ],
  procurement: [
    { id: 'po-1', title: 'Window-seat linen upholstery', supplier: 'Nettle & Loom', project: 'Garden Room Residence', amount: '£680', due: '19 Dec', status: 'Ordered' },
    { id: 'po-2', title: 'Pendant lights · pair', supplier: 'Marrow Lighting', project: 'Kitchen & Snug', amount: '£540', due: '18 Dec', status: 'Ordered' },
    { id: 'po-3', title: 'Snug bench upholstery', supplier: 'Nettle & Loom', project: 'Kitchen & Snug', amount: '£420', due: 'Quote due', status: 'Quote' },
    { id: 'po-4', title: 'Shop front signage', supplier: 'Derby Sign Co.', project: 'Shop Refit, Derby', amount: '£1,150', due: 'Not ordered', status: 'Not ordered' }
  ],
  opportunities: [
    { id: 'opp-garden', name: 'Garden room, West Bridgford', value: '£18,500', stage: 'Proposal out', next: 'Follow up after the consultation on Monday', clientId: 'client-alex' },
    { id: 'opp-shop', name: 'Shop refit, Derby', value: '£42,000', stage: 'Proposal out', next: 'Call on Thursday afternoon', clientId: 'client-sam' },
    { id: 'opp-let', name: 'Holiday let styling', value: '£8,000', stage: 'New enquiry', next: 'Ask for photos and dates', clientId: 'client-priya' }
  ],
  campaigns: [
    { name: 'Winter room refresh', channel: 'Instagram', goal: 'Book three January consultations', status: 'Live', note: 'Three posts and one reel. The Friday post worked best.' },
    { name: 'Christmas open house', channel: 'Event', goal: 'Meet past clients and neighbours', status: 'Live', note: 'Invites sent to 40 past clients. Six replies so far.' },
    { name: 'New build outreach', channel: 'LinkedIn', goal: 'Meet two local developers', status: 'Planned', note: 'Starts 5 January.' }
  ]
};

export const DAYBOOK_STUDIO_TABS = [
  { id: 'own-site', label: 'own.site' },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'templates', label: 'Templates' },
  { id: 'team', label: 'Team' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'ai-controls', label: 'AI controls' },
  { id: 'services', label: 'Services & pricing' },
  { id: 'security', label: 'Security' }
] as const;

export interface StudioRow {
  title: string;
  detail: string;
  meta?: string;
  status?: string;
  tone?: 'done' | 'active' | 'quiet' | 'attention';
  action?: { label: string; view: View; tab?: string; item?: string };
  href?: string;
}

export const DAYBOOK_STUDIO: Record<string, { intro: string; rows: StudioRow[] }> = {
  'own-site': {
    intro: 'Ideas and updates for own-id.co.uk. The site is the public face of the studio, so changes wait for your review.',
    rows: [
      { title: 'Add a commercial spaces page', detail: 'One page with two case studies, a clear process and a consultation link.', meta: 'Suggested by Kent C Strait · 10 December', status: 'Waiting for review', tone: 'attention', action: { label: 'Review idea', view: 'work', tab: 'queue', item: 'need-idea' } },
      { title: 'Garden Room Residence case study', detail: 'Photos and project notes are ready. Publish after the final styling day.', meta: 'Draft · 8 December', status: 'Draft', tone: 'quiet' },
      { title: 'Studio journal', detail: 'Three short notes about materials, makers and the rooms behind them.', meta: 'Last updated 21 November', status: 'Live', tone: 'done' }
    ]
  },
  knowledge: {
    intro: 'The studio’s own guide to how we work, what we charge and how we look after clients.',
    rows: [
      { title: 'Client welcome guide', detail: 'What happens after an enquiry, from the first call to the final styling day.', meta: 'Updated 4 December · 8 pages', status: 'Current', tone: 'done' },
      { title: 'Fees and scope', detail: 'How consultations, full room refreshes and commercial projects are priced.', meta: 'Updated 28 November · 5 pages', status: 'Current', tone: 'done' },
      { title: 'Supplier list', detail: 'Joinery, lighting, fabric and upholstery suppliers used on recent projects.', meta: 'Updated 19 November · 12 suppliers', status: 'Current', tone: 'done' }
    ]
  },
  templates: {
    intro: 'Email templates the team can use. A template must be approved before it is used with a client.',
    rows: [
      { title: 'Client handover', detail: 'The handover note, care guide and two-week check-in promise.', meta: 'Version 3 · Updated yesterday', status: 'Waiting for approval', tone: 'attention', action: { label: 'Review template', view: 'work', tab: 'queue', item: 'need-template' } },
      { title: 'Enquiry reply', detail: 'A warm first reply with a link to the consultation request form.', meta: 'Version 4 · Approved 2 December', status: 'Approved', tone: 'done' },
      { title: 'Proposal follow-up', detail: 'A short nudge to send when a proposal has been open for a week.', meta: 'Version 2 · Approved 14 November', status: 'Approved', tone: 'done' }
    ]
  },
  team: {
    intro: 'The people and helpers who keep the studio moving. Each one has a clear lane.',
    rows: [
      { title: 'Ella Vator', detail: 'Client & Briefs. Checks briefs, plans and photos before a consultation is booked.', meta: '2 decisions waiting today', status: 'Active', tone: 'active' },
      { title: 'Holly Daze', detail: 'Project Supervisor. Tracks design milestones, supplier quotes and handover decisions.', meta: 'Comparing samples today', status: 'Active', tone: 'active' },
      { title: 'Justin Thyme', detail: 'Finance & Bookkeeping. Keeps the cash position, invoices and bills in order.', meta: 'Weekly review on Friday', status: 'Active', tone: 'active' },
      { title: 'Thai Poe', detail: 'Marketing & Social. Plans campaigns and keeps the studio’s story moving.', meta: 'Open house this Saturday', status: 'Active', tone: 'active' },
      { title: 'Kent C Strait', detail: 'Digital & IT. Looks after own.site and the Studio Desk.', meta: 'Suggested a new commercial page', status: 'Active', tone: 'active' },
      { title: 'Robin Banks', detail: 'Studio Coordinator. Summarises priorities and brings decisions to John.', meta: 'Working across the studio', status: 'Active', tone: 'active' }
    ]
  },
  integrations: {
    intro: 'The services connected to the Studio Desk. Connected tools share only what the studio needs.',
    rows: [
      { title: 'Gmail', detail: 'Sends approved replies and receives client email at desk@ownsupport.co.uk.', meta: 'Last message sent today at 9:18am', status: 'Connected', tone: 'done' },
      { title: 'Google Calendar', detail: 'Two-way sync for consultations, site visits and proposal calls.', meta: 'Last synced 8 minutes ago', status: 'Connected', tone: 'done' },
      { title: 'Stripe', detail: 'Creates payment links for consultation fees and project deposits.', meta: 'Waiting for a new access key', status: 'Needs attention', tone: 'attention' },
      { title: 'Supabase', detail: 'Stores projects, work items, clients and email history.', meta: 'Healthy', status: 'Connected', tone: 'done' }
    ]
  },
  'ai-controls': {
    intro: 'Choose which helpers can work on their own. Any helper that is turned off can still be asked for a draft.',
    rows: [
      { title: 'Ella Vator', detail: 'Client & Briefs', meta: 'Reads briefs, plans and photos', status: 'On', tone: 'done' },
      { title: 'Holly Daze', detail: 'Project Supervisor', meta: 'Tracks milestones and samples', status: 'On', tone: 'done' },
      { title: 'Justin Thyme', detail: 'Finance & Bookkeeping', meta: 'Prepares the weekly money review', status: 'On', tone: 'done' },
      { title: 'Thai Poe', detail: 'Marketing & Social', meta: 'Plans campaigns and posts', status: 'On', tone: 'done' },
      { title: 'Kent C Strait', detail: 'Digital & IT', meta: 'Suggests website and portal changes', status: 'On', tone: 'done' },
      { title: 'Robin Banks', detail: 'Studio Coordinator', meta: 'Coordinates handoffs and drafts', status: 'On', tone: 'done' }
    ]
  },
  services: {
    intro: 'How the studio describes its services and starting fees. These appear in proposals and on the website.',
    rows: [
      { title: 'First consultation', detail: 'A 90-minute conversation at the studio or on site, with a short written summary.', meta: 'From £250 · Deducted from a full project', status: 'Current', tone: 'done' },
      { title: 'eDesign room refresh', detail: 'A complete design for one room, with a layout, finishes and a shopping list.', meta: 'From £650 per room', status: 'Current', tone: 'done' },
      { title: 'Full room refresh', detail: 'Design, joinery drawings, procurement and styling for one or more rooms.', meta: 'From £2,400 · Typical project £12,000–£75,000', status: 'Current', tone: 'done' },
      { title: 'Commercial spaces', detail: 'Shop, hospitality and small workplace projects, from concept to opening day.', meta: 'From £950 for an initial consultation', status: 'Current', tone: 'done' }
    ]
  },
  security: {
    intro: 'How the studio signs in and who can open client records. Owner access is required for money and approvals.',
    rows: [
      { title: 'Passkeys', detail: 'A passkey is set up for John’s laptop and phone.', meta: 'Last used today at 8:04am', status: 'On', tone: 'done' },
      { title: 'Two-step verification', detail: 'An extra code is required when signing in on a new device.', meta: 'Required for owner accounts', status: 'On', tone: 'done' },
      { title: 'Active sessions', detail: 'This device and the studio iPad.', meta: '2 sessions · Last active today', status: 'Managed', tone: 'quiet' },
      { title: 'Client portal links', detail: 'Private links expire after 30 days and can be replaced at any time.', meta: 'Default expiry: 30 days', status: 'On', tone: 'done' }
    ]
  }
};
