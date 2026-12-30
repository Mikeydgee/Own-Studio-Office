// Researched project workflow templates, stage prerequisites, billing groups,
// plain-English brief summaries, site checks and scope detection.
// Pure module: no database or server imports, so it runs in tests and in the app.

export const workflowKeys = ['interior_design', 'architecture', 'edesign', 'project_management'] as const;
export type WorkflowKey = typeof workflowKeys[number];

export const workflowLabels: Record<WorkflowKey, string> = {
  interior_design: 'Interior design',
  architecture: 'Architectural design (RIBA stages)',
  edesign: 'E-design only',
  project_management: 'Project management add-on'
};

export const completionCodes = [
  'manual',
  'brief_ready',
  'scope_defined',
  'contract_agreed',
  'concept_issued',
  'construction_issued',
  'no_blocking_decisions',
  'procurement_ordered',
  'snags_clear',
  'handover_recorded'
] as const;
export type CompletionCode = typeof completionCodes[number];
export type FactCode = Exclude<CompletionCode, 'manual'>;

export interface WorkflowFacts {
  brief_ready: boolean;
  scope_defined: boolean;
  contract_agreed: boolean;
  concept_issued: boolean;
  construction_issued: boolean;
  no_blocking_decisions: boolean;
  procurement_ordered: boolean;
  snags_clear: boolean;
  handover_recorded: boolean;
}

export const completionLabels: Record<CompletionCode, string> = {
  manual: 'Studio confirms',
  brief_ready: 'Brief and project details recorded',
  scope_defined: 'Rooms and scope recorded',
  contract_agreed: 'Contract and fee agreed',
  concept_issued: 'Concept design or drawings issued',
  construction_issued: 'Technical drawings or specifications issued',
  no_blocking_decisions: 'No open decisions block work',
  procurement_ordered: 'Project items ordered',
  snags_clear: 'No open snags',
  handover_recorded: 'Handover or final sign-off recorded'
};

export interface StageItemTemplate {
  key: string;
  title: string;
  clientLabel: string;
  completion: CompletionCode;
}

export interface StageTemplate {
  key: string;
  title: string;
  summary: string;
  items: StageItemTemplate[];
}

export interface BillingGroupTemplate {
  key: string;
  label: string;
  stages: string[];
}

export interface WorkflowTemplate {
  key: WorkflowKey;
  label: string;
  shortLabel: string;
  description: string;
  stages: StageTemplate[];
  billingGroups: BillingGroupTemplate[];
}

const item = (key: string, title: string, completion: CompletionCode, clientLabel = title): StageItemTemplate =>
  ({ key, title, clientLabel, completion });

// ----------------------------- templates ---------------------------------

const interiorDesign: WorkflowTemplate = {
  key: 'interior_design',
  label: 'Interior design',
  shortLabel: 'Interior design',
  description: 'A full interior design service, from brief and survey to installation, handover and aftercare.',
  stages: [
    { key: 'brief', title: 'Brief and appointment', summary: 'We record your brief, the rooms in scope and the appointment.', items: [
      item('brief_recorded', 'Brief and project details recorded', 'brief_ready', 'Brief and project details recorded'),
      item('contract_agreed', 'Contract and fee agreed', 'contract_agreed', 'Contract and fee agreed'),
      item('appointment_confirmed', 'Appointment and start date confirmed', 'manual')
    ] },
    { key: 'survey', title: 'Survey and scope', summary: 'We check the site and confirm the scope of rooms and work.', items: [
      item('scope_defined', 'Rooms and scope recorded', 'scope_defined', 'Rooms and included work recorded'),
      item('survey_complete', 'Survey and site checks complete', 'manual')
    ] },
    { key: 'concept', title: 'Concept design', summary: 'We present the design direction, layouts and materials for your approval.', items: [
      item('concept_issued', 'Concept design or drawings issued', 'concept_issued', 'Concept design or drawings shared'),
      item('concept_approved', 'Concept direction approved by the client', 'manual', 'Concept direction approved by you')
    ] },
    { key: 'developed', title: 'Developed design', summary: 'We develop the approved concept into a coordinated design and cost check.', items: [
      item('decisions_clear', 'No open decisions block the design', 'no_blocking_decisions', 'No open questions block the design'),
      item('design_coordinated', 'Layouts, finishes and costs coordinated', 'manual')
    ] },
    { key: 'technical', title: 'Technical design and tender', summary: 'We prepare the drawings and specifications needed for pricing and delivery.', items: [
      item('technical_issued', 'Technical drawings or specifications issued', 'construction_issued', 'Technical drawings or specifications issued'),
      item('tender_checked', 'Tender or supplier quotes checked', 'manual')
    ] },
    { key: 'procurement', title: 'Procurement and delivery', summary: 'We place orders and track deliveries against the schedule.', items: [
      item('orders_placed', 'Orders placed for project items', 'procurement_ordered', 'Orders placed for project items'),
      item('delivery_checked', 'Deliveries checked against the schedule', 'manual')
    ] },
    { key: 'handover', title: 'Installation and handover', summary: 'We complete installation, close snags and hand over the finished project.', items: [
      item('snags_clear', 'No open snags', 'snags_clear', 'No open snags'),
      item('handover_complete', 'Handover or final sign-off recorded', 'handover_recorded', 'Handover or final sign-off recorded')
    ] },
    { key: 'aftercare', title: 'Aftercare', summary: 'We check in after handover and close any remaining items.', items: [
      item('aftercare_checkin', 'Aftercare check-in completed', 'manual')
    ] }
  ],
  billingGroups: [
    { key: 'interior_brief', label: 'Brief, survey and appointment', stages: ['brief', 'survey'] },
    { key: 'interior_concept', label: 'Concept and developed design', stages: ['concept', 'developed'] },
    { key: 'interior_technical', label: 'Technical design and tender', stages: ['technical'] },
    { key: 'interior_delivery', label: 'Procurement, installation and handover', stages: ['procurement', 'handover'] },
    { key: 'interior_aftercare', label: 'Aftercare', stages: ['aftercare'] }
  ]
};

const architecture: WorkflowTemplate = {
  key: 'architecture',
  label: 'Architectural design (RIBA stages)',
  shortLabel: 'Architectural design',
  description: 'RIBA Plan of Work 2020 stages 0 to 7 for architectural projects.',
  stages: [
    { key: 'strategic_definition', title: '0 · Strategic definition', summary: 'We confirm your requirements, budget and the best route for the project.', items: [
      item('brief_recorded', 'Project brief and client details recorded', 'brief_ready', 'Project brief and client details recorded'),
      item('contract_agreed', 'Appointment and fee agreed', 'contract_agreed', 'Appointment and fee agreed'),
      item('go_ahead', 'Client confirms the project should proceed', 'manual')
    ] },
    { key: 'preparation_brief', title: '1 · Preparation and briefing', summary: 'We agree the brief, site information, budget and programme.', items: [
      item('scope_defined', 'Site, rooms and scope recorded', 'scope_defined', 'Site, rooms and scope recorded'),
      item('brief_approved', 'Brief, budget and programme approved', 'manual')
    ] },
    { key: 'concept_design', title: '2 · Concept design', summary: 'We develop the concept design from the approved brief.', items: [
      item('concept_issued', 'Concept design issued', 'concept_issued', 'Concept design shared'),
      item('concept_approved', 'Client approves the concept design', 'manual')
    ] },
    { key: 'spatial_coordination', title: '3 · Spatial coordination', summary: 'We coordinate the design and prepare the planning route.', items: [
      item('decisions_clear', 'No open decisions block the design', 'no_blocking_decisions', 'No open questions block the design'),
      item('planning_checked', 'Planning route and applications checked', 'manual')
    ] },
    { key: 'technical_design', title: '4 · Technical design', summary: 'We prepare the technical information needed to price and build the work.', items: [
      item('technical_issued', 'Technical information or tender pack issued', 'construction_issued', 'Technical information or tender pack issued'),
      item('technical_approved', 'Technical design and cost plan accepted', 'manual')
    ] },
    { key: 'construction', title: '5 · Manufacturing and construction', summary: 'The work is manufactured and built, with site queries managed as scoped.', items: [
      item('decisions_clear', 'No open decisions block construction', 'no_blocking_decisions', 'No open questions block construction'),
      item('construction_started', 'Construction or manufacturing started', 'manual'),
      item('practical_completion', 'Practical completion reached', 'manual')
    ] },
    { key: 'handover', title: '6 · Handover', summary: 'We hand over the completed building and close out the records.', items: [
      item('snags_clear', 'No open snags', 'snags_clear', 'No open snags'),
      item('handover_complete', 'Handover or final sign-off recorded', 'handover_recorded', 'Handover or final sign-off recorded')
    ] },
    { key: 'use', title: '7 · Use and aftercare', summary: 'The project is in use; aftercare and post-occupancy review are completed as agreed.', items: [
      item('post_occupancy', 'Post-occupancy review or aftercare complete', 'manual')
    ] }
  ],
  billingGroups: [
    { key: 'architecture_brief', label: 'Stages 0–1 · Strategic definition, preparation and brief', stages: ['strategic_definition', 'preparation_brief'] },
    { key: 'architecture_concept', label: 'Stages 2–3 · Concept design and spatial coordination', stages: ['concept_design', 'spatial_coordination'] },
    { key: 'architecture_technical', label: 'Stage 4 · Technical design', stages: ['technical_design'] },
    { key: 'architecture_delivery', label: 'Stages 5–6 · Construction and handover', stages: ['construction', 'handover'] },
    { key: 'architecture_aftercare', label: 'Stage 7 · Use and aftercare', stages: ['use'] }
  ]
};

const edesign: WorkflowTemplate = {
  key: 'edesign',
  label: 'E-design only',
  shortLabel: 'E-design only',
  description: 'A remote design package with client-supplied measurements and clear design approvals.',
  stages: [
    { key: 'remote_brief', title: 'Remote brief and booking', summary: 'We agree the rooms, package and fee after a remote walkthrough.', items: [
      item('brief_recorded', 'Project brief and details recorded', 'brief_ready', 'Brief and room details recorded'),
      item('package_confirmed', 'Package, rooms and fee confirmed', 'manual')
    ] },
    { key: 'client_information', title: 'Client information', summary: 'You send measurements and photos so the design fits your rooms.', items: [
      item('scope_defined', 'Rooms and scope recorded', 'scope_defined', 'Rooms and included work recorded'),
      item('measurements_received', 'Client measurements and photos received and checked', 'manual')
    ] },
    { key: 'initial_concept', title: 'Initial concept', summary: 'We share the first layout and moodboard for your review.', items: [
      item('concept_issued', 'Initial plan and moodboard issued', 'concept_issued', 'Initial plan and moodboard shared'),
      item('concept_shared', 'Initial concept shared with the client', 'manual')
    ] },
    { key: 'layout_approval', title: 'Layout approval', summary: 'We refine the plan until you approve the layout.', items: [
      item('decisions_clear', 'No open questions block the layout', 'no_blocking_decisions', 'No open questions block the layout'),
      item('layout_approved', 'Client approves the layout', 'manual')
    ] },
    { key: 'design_approval', title: 'Design approval', summary: 'We finalise finishes, fabrics and views for your approval.', items: [
      item('decisions_clear', 'No open questions block the design', 'no_blocking_decisions', 'No open questions block the design'),
      item('design_approved', 'Client approves finishes, fabrics and final views', 'manual')
    ] },
    { key: 'shopping_list', title: 'Shopping list and handoff', summary: 'We issue the shopping list and hand over the design for you to install.', items: [
      item('shopping_list_issued', 'Shopping list issued', 'manual'),
      item('handoff_complete', 'Implementation handoff complete', 'manual')
    ] }
  ],
  billingGroups: [
    { key: 'edesign_booking', label: 'Booking and remote brief', stages: ['remote_brief'] },
    { key: 'edesign_design', label: 'Client information through design approval', stages: ['client_information', 'initial_concept', 'layout_approval', 'design_approval'] },
    { key: 'edesign_handoff', label: 'Shopping list and handoff', stages: ['shopping_list'] }
  ]
};

const projectManagement: WorkflowTemplate = {
  key: 'project_management',
  label: 'Project management add-on',
  shortLabel: 'Project management',
  description: 'A separate project management service for programme, procurement, site reviews, change control and close-out.',
  stages: [
    { key: 'mobilisation', title: 'Mobilisation and programme', summary: 'We agree the programme, roles, reporting and authority.', items: [
      item('brief_recorded', 'Project brief and details recorded', 'brief_ready', 'Project brief and details recorded'),
      item('contract_agreed', 'Appointment and fee agreed', 'contract_agreed', 'Appointment and fee agreed'),
      item('programme_agreed', 'Programme, roles and reporting agreed', 'manual')
    ] },
    { key: 'coordination', title: 'Consultant and contractor coordination', summary: 'We coordinate the design team, contractors and decisions.', items: [
      item('decisions_clear', 'No open decisions block work', 'no_blocking_decisions', 'No open questions block work'),
      item('team_coordinated', 'Design team and contractors coordinated', 'manual')
    ] },
    { key: 'tender_procurement', title: 'Tender and procurement management', summary: 'We manage tenders, quotes and supplier appointments.', items: [
      item('orders_placed', 'Orders or contractor appointments placed', 'procurement_ordered', 'Orders or contractor appointments placed'),
      item('tender_managed', 'Tenders or supplier quotes reviewed', 'manual')
    ] },
    { key: 'site_delivery', title: 'Site delivery and reviews', summary: 'We track progress, site reviews and actions on site.', items: [
      item('decisions_clear', 'No open decisions block the site', 'no_blocking_decisions', 'No open questions block the site'),
      item('site_reviews_done', 'Site reviews and progress reports complete', 'manual')
    ] },
    { key: 'change_control', title: 'Change and cost control', summary: 'We keep the change log and cost report under control.', items: [
      item('decisions_clear', 'No open decisions block work', 'no_blocking_decisions', 'No open questions block work'),
      item('changes_closed', 'Change log and cost report up to date', 'manual')
    ] },
    { key: 'handover', title: 'Handover and close-out', summary: 'We close snags, complete handover and finish the project records.', items: [
      item('snags_clear', 'No open snags', 'snags_clear', 'No open snags'),
      item('handover_complete', 'Handover or final sign-off recorded', 'handover_recorded', 'Handover or final sign-off recorded')
    ] }
  ],
  billingGroups: [
    { key: 'pm_mobilisation', label: 'Mobilisation and programme', stages: ['mobilisation'] },
    { key: 'pm_delivery', label: 'Coordination, tender, site and change control', stages: ['coordination', 'tender_procurement', 'site_delivery', 'change_control'] },
    { key: 'pm_closeout', label: 'Handover and close-out', stages: ['handover'] }
  ]
};

export const workflowTemplates: Record<WorkflowKey, WorkflowTemplate> = {
  interior_design: interiorDesign,
  architecture,
  edesign,
  project_management: projectManagement
};

export function isWorkflowKey(value: unknown): value is WorkflowKey {
  return typeof value === 'string' && (workflowKeys as readonly string[]).includes(value);
}

export function workflowTemplate(key: unknown): WorkflowTemplate {
  return workflowTemplates[isWorkflowKey(key) ? key : 'interior_design'];
}

export function workflowForProjectType(projectType: string | null | undefined, requested?: string | null): WorkflowKey {
  if (isWorkflowKey(requested)) return requested;
  return projectType === 'eDesign' ? 'edesign' : 'interior_design';
}

export function stageTitle(key: unknown, index: number): string {
  const template = workflowTemplate(key);
  return template.stages[Math.min(Math.max(index, 0), template.stages.length - 1)]?.title ?? 'In progress';
}

export function billingGroupsFor(workflows: WorkflowKey[]): (BillingGroupTemplate & { workflow: WorkflowKey; workflowLabel: string })[] {
  const seen = new Set<string>();
  const groups: (BillingGroupTemplate & { workflow: WorkflowKey; workflowLabel: string })[] = [];
  for (const key of workflows) {
    const template = workflowTemplates[key];
    for (const group of template.billingGroups) {
      if (seen.has(group.key)) continue;
      seen.add(group.key);
      groups.push({ ...group, workflow: key, workflowLabel: template.shortLabel });
    }
  }
  return groups;
}

// ------------------------- workflow display types -------------------------

export interface WorkflowItemView {
  id?: string;
  key: string;
  title: string;
  client_label: string;
  completion: CompletionCode;
  done: boolean;
}

export interface WorkflowStageView {
  id?: string;
  key: string;
  title: string;
  summary: string;
  sequence: number;
  status: 'pending' | 'active' | 'complete';
  billing_group: string | null;
  items: WorkflowItemView[];
}

export interface WorkflowTrackView {
  id?: string;
  template_key: WorkflowKey;
  label: string;
  kind: 'primary' | 'addon';
  status: 'active' | 'complete';
  stages: WorkflowStageView[];
}

export interface WorkflowProgress {
  stage: WorkflowStageView | null;
  nextStage: WorkflowStageView | null;
  remaining: WorkflowItemView[];
  allComplete: boolean;
  position: number;
  total: number;
}

export function workflowProgress(track: WorkflowTrackView | null | undefined): WorkflowProgress {
  if (!track || !track.stages.length) {
    return { stage: null, nextStage: null, remaining: [], allComplete: false, position: 0, total: 0 };
  }
  const stages = [...track.stages].sort((a, b) => a.sequence - b.sequence);
  const active = stages.find((stage) => stage.status === 'active');
  const lastComplete = [...stages].reverse().find((stage) => stage.status === 'complete');
  const stage = active ?? lastComplete ?? stages[0];
  const allComplete = track.status === 'complete' || stages.every((entry) => entry.status === 'complete');
  const activeIndex = stages.findIndex((entry) => entry.key === stage.key);
  const nextStage = allComplete ? null : stages[activeIndex + 1] ?? null;
  const remaining = allComplete ? [] : stage.items.filter((entry) => !entry.done);
  return { stage, nextStage, remaining, allComplete, position: activeIndex + 1, total: stages.length };
}

export function workflowFacts(input: Partial<WorkflowFacts> = {}): WorkflowFacts {
  return {
    brief_ready: false, scope_defined: false, contract_agreed: false, concept_issued: false,
    construction_issued: false, no_blocking_decisions: false, procurement_ordered: false,
    snags_clear: false, handover_recorded: false, ...input
  };
}

/** Local preview of the same rule the database uses for automatic stage progress. */
export function isItemComplete(completion: CompletionCode, facts: WorkflowFacts): boolean {
  return completion === 'manual' ? false : facts[completion] === true;
}

export function nextStagePreview(template: WorkflowTemplate, currentSequence: number) {
  return template.stages[currentSequence + 1] ?? null;
}

// --------------------------- plain-English brief ---------------------------

export interface BriefSummaryInput {
  title: string;
  workflow: WorkflowKey;
  clientName?: string | null;
  location?: string | null;
  rooms?: string[];
  floorAreaSqm?: number | null;
  budget?: string | null;
  budgetLabel?: string | null;
  targetDate?: string | null;
  sourceBrief?: string | null;
  description?: string | null;
  specialConsiderations?: string[];
}

const cleanText = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

function plainBriefText(value: string | null | undefined, maxChars = 420): string {
  if (!value) return '';
  const text = cleanText(value);
  if (!text) return '';
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  let result = '';
  for (const sentence of sentences.slice(0, 4)) {
    const next = result ? `${result} ${sentence}` : sentence;
    if (next.length > maxChars) break;
    result = next;
  }
  if (!result) result = text.slice(0, maxChars - 1).trimEnd();
  if (result.length >= maxChars) result = `${result.slice(0, maxChars - 1).trimEnd()}…`;
  if (!/[.!?…]$/.test(result)) result += '.';
  return result;
}

function shortDate(value: string | null | undefined): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** Build a concise, professional summary in regular English. Staff can edit it. */
export function plainBriefDraft(input: BriefSummaryInput): string {
  const template = workflowTemplate(input.workflow);
  const kind = template.key === 'edesign' ? 'E-design' : template.key === 'architecture' ? 'architectural design'
    : template.key === 'project_management' ? 'project management' : 'interior design';
  const article = /^[aeiou]/i.test(template.key === 'edesign' ? 'E' : kind) ? 'an' : 'a';
  const title = cleanText(input.title || 'This project');
  const client = cleanText(input.clientName ?? '');
  const location = cleanText(input.location ?? '');
  const rooms = (input.rooms ?? []).map(cleanText).filter(Boolean);
  const considerations = (input.specialConsiderations ?? []).map(cleanText).filter(Boolean);
  const parts: string[] = [];

  parts.push(`${title} is ${article} ${kind} project${client ? ` for ${client}` : ''}${location ? ` in ${location}` : ''}.`);
  const area = typeof input.floorAreaSqm === 'number' && Number.isFinite(input.floorAreaSqm) && input.floorAreaSqm > 0
    ? ` of about ${input.floorAreaSqm.toLocaleString('en-GB', { maximumFractionDigits: 1 })} m²` : '';
  parts.push(rooms.length
    ? `The work covers ${rooms.join(', ')}${area}.`
    : 'The rooms and areas in scope are still to be confirmed.');
  const briefText = plainBriefText(input.sourceBrief || input.description);
  parts.push(briefText ? `The brief asks for: ${briefText}` : 'The written brief is still to be added.');
  if (input.budget) {
    const label = cleanText(input.budgetLabel ?? '');
    parts.push(`The budget is ${cleanText(input.budget)}${label ? ` (${label})` : ''}.`);
  }
  const target = shortDate(input.targetDate);
  if (target) parts.push(`The target completion date is ${target}.`);
  if (considerations.length) parts.push(`Key considerations include: ${considerations.join('; ')}.`);
  const first = template.stages[0]?.title ?? '';
  const last = template.stages[template.stages.length - 1]?.title ?? '';
  parts.push(`The work follows the ${template.shortLabel} stages, from ${first} to ${last}.`);

  let summary = parts.join(' ');
  if (summary.length > 2000) summary = `${summary.slice(0, 1999).trimEnd()}…`;
  return summary;
}

// ----------------------- checks and documentation ------------------------

export interface ProjectCheckInput {
  workflow: WorkflowKey;
  buildingType?: 'new-home' | 'existing' | 'commercial' | null;
  jurisdiction?: string | null;
  floorAreaSqm?: number | null;
  specialConsiderations?: string[];
}

export interface ProjectCheckSuggestion {
  key: string;
  title: string;
  detail: string;
}

/** Suggest area data, special considerations and documents to check for the brief. */
export function projectCheckSuggestions(input: ProjectCheckInput): ProjectCheckSuggestion[] {
  const text = (input.specialConsiderations ?? []).join(' ').toLowerCase();
  const has = (pattern: RegExp) => pattern.test(text);
  const architecture = input.workflow === 'architecture';
  const pm = input.workflow === 'project_management';
  const edesign = input.workflow === 'edesign';
  const build = architecture || pm;
  const commercial = input.buildingType === 'commercial';
  const suggestions: ProjectCheckSuggestion[] = [];
  const add = (key: string, title: string, detail: string) => {
    if (!suggestions.some((entry) => entry.key === key)) suggestions.push({ key, title, detail });
  };

  add('area_schedule', 'Area schedule and measurements',
    'Record the floor area, room measurements and photos before fixed layouts or orders.');
  if (edesign) add('client_measurements', 'Client measurement check',
    'Ask the client to confirm all room dimensions and check critical sizes before manufacture or purchase.');
  if (build || has(/extension|loft|dormer|new build|exterior|roof|basement|conservation|listed/)) {
    add('planning', 'Planning permission check',
      'Check whether the work needs planning permission or listed building consent before the design is fixed.');
  }
  if (has(/listed|conservation area|grade i|grade ii/)) {
    add('listeding', 'Listed building or conservation advice',
      'Check listed building consent and conservation area rules before changing the building.');
  }
  if (build || has(/structural|load-bearing|beam|wall removal|steel|extension|loft|electrical|plumbing|heating|thermal|window|damp/)) {
    add('building_regs', 'Building regulations check',
      'Check which building regulations apply and who will submit the building control application.');
  }
  if (has(/party wall|shared wall|terrace|semi-detached|flat|neighbour/)) {
    add('party_wall', 'Party wall check',
      'Check whether the Party Wall etc. Act 1996 applies and serve notices before work starts.');
  }
  if (has(/asbestos/) || (commercial && build)) {
    add('asbestos', 'Asbestos check',
      'Check for asbestos before work starts. A refurbishment and demolition survey may be needed.');
  }
  if (has(/structural|load-bearing|beam|wall removal|steel|loft|extension/)) {
    add('structural_engineer', 'Structural engineer input',
      'Confirm if a structural engineer is needed for load-bearing or structural changes.');
  }
  if (commercial) {
    add('fire_access', 'Fire safety and access review',
      'Check fire safety, means of escape and access requirements for commercial premises.');
  }
  add('document_register', 'Document register',
    'Keep the latest contract, drawings, approvals and application references in one project record.');
  return suggestions;
}

// --------------------------- scope detection ------------------------------

export interface ContractScopeInput {
  rooms: string[];
  deliverables: string[];
  exclusions: string[];
  revisionAllowance: number;
}

export interface ClientTaskScopeResult {
  disposition: 'in_scope' | 'out_of_scope' | 'unclear';
  reason: string;
  extraRooms: string[];
  extraDeliverables: string[];
}

export interface ClientTaskInput {
  requestText: string;
  rooms?: string[];
  deliverables?: string[];
  revisionsUsed?: number;
}

const norm = (value: string) => value.toLowerCase().normalize('NFKC').replace(/[^a-z0-9\s/&-]+/g, ' ').replace(/\s+/g, ' ').trim();

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ROOM_WORDS = [
  'master bedroom', 'main bedroom', 'living room', 'sitting room', 'dining room', 'utility room', 'guest room',
  'home office', 'shower room', 'boot room', 'kids room', 'child bedroom', 'entrance hall', 'open plan living',
  'kitchen', 'lounge', 'dining', 'bedroom', 'bathroom', 'ensuite', 'cloakroom', 'hallway', 'landing', 'study',
  'office', 'nursery', 'playroom', 'conservatory', 'utility', 'laundry', 'garage', 'basement', 'loft', 'attic',
  'garden', 'exterior', 'facade', 'roof'
];

const EXTRA_SERVICE_PATTERNS: [RegExp, string][] = [
  [/\b(extension|loft conversion|dormer|basement conversion|new build)\b/i, 'building work such as an extension or conversion'],
  [/\b(structural|load-bearing|wall removal|steel beam)\b/i, 'structural work'],
  [/\b(planning application|planning permission|building regulations|building control)\b/i, 'planning or building regulations work'],
  [/\b(electrical|rewire|plumbing|heating|new boiler|underfloor heating)\b/i, 'electrical or plumbing work'],
  [/\b(landscaping|garden design|driveway|patio)\b/i, 'landscaping or external works'],
  [/\b(project management|site supervision|site visits|contract administration)\b/i, 'project management or site services']
];

const REVISION_PATTERN = /\b(revision|revisions|another option|alternative (?:layout|design|option)|redo|redesign|start again|new direction|more options)\b/i;

function withinScope(value: string, allowed: string[]): boolean {
  const target = norm(value);
  if (!target) return true;
  return allowed.some((entry) => {
    const known = norm(entry);
    return known === target || known.includes(target) || target.includes(known);
  });
}

/** Compare a new client request with the agreed contract scope. Deterministic. */
export function assessClientTaskScope(input: ClientTaskInput, scope: ContractScopeInput | null | undefined): ClientTaskScopeResult {
  const requestText = cleanText(input.requestText ?? '');
  const allowedRooms = (scope?.rooms ?? []).map(norm).filter(Boolean);
  const allowedDeliverables = (scope?.deliverables ?? []).map(norm).filter(Boolean);
  const exclusions = (scope?.exclusions ?? []).map(norm).filter(Boolean);
  if (!scope || (!allowedRooms.length && !allowedDeliverables.length)) {
    return { disposition: 'unclear', extraRooms: [], extraDeliverables: [],
      reason: 'No agreed scope is recorded for this project. Agree the rooms and deliverables in a contract before accepting or charging for new work.' };
  }

  const requestedText = requestText.toLowerCase();
  const explicitRooms = (input.rooms ?? []).map(cleanText).filter(Boolean);
  const matchedRooms: { word: string; start: number; end: number }[] = [];
  for (const word of [...ROOM_WORDS].sort((a, b) => b.length - a.length)) {
    const match = new RegExp(`\\b${escape(word)}\\b`, 'i').exec(requestedText);
    if (!match) continue;
    const start = match.index;
    const end = start + match[0].length;
    if (matchedRooms.some((entry) => start >= entry.start && end <= entry.end)) continue;
    matchedRooms.push({ word, start, end });
  }
  const detectedRooms = matchedRooms
    .map(({ word }) => word.split(' ').map((part) => part[0].toUpperCase() + part.slice(1)).join(' '));
  const requestedRooms = [...new Set([...explicitRooms, ...detectedRooms])];
  const extraRooms = requestedRooms.filter((room) => !withinScope(room, allowedRooms));

  const explicitDeliverables = (input.deliverables ?? []).map(cleanText).filter(Boolean);
  const extraDeliverables: string[] = [];
  const excludedMatched: string[] = [];
  for (const deliverable of explicitDeliverables) {
    if (exclusions.some((entry) => norm(deliverable).includes(entry) || entry.includes(norm(deliverable)))) {
      excludedMatched.push(deliverable);
    } else if (!withinScope(deliverable, allowedDeliverables)) {
      extraDeliverables.push(deliverable);
    }
  }
  for (const exclusion of exclusions) {
    if (exclusion.length >= 3 && new RegExp(`\\b${escape(exclusion)}\\b`, 'i').test(requestedText)) {
      excludedMatched.push((scope?.exclusions ?? []).find((entry) => norm(entry) === exclusion) ?? exclusion);
    }
  }
  for (const [pattern, label] of EXTRA_SERVICE_PATTERNS) {
    const match = requestText.match(pattern);
    if (!match) continue;
    const mentioned = norm(match[0]);
    const covered = allowedDeliverables.some((entry) => entry.includes(mentioned) || mentioned.includes(entry));
    if (!covered) extraDeliverables.push(label);
  }
  const used = Math.max(0, Math.trunc(input.revisionsUsed ?? 0));
  const allowance = Math.max(0, Math.trunc(scope?.revisionAllowance ?? 0));
  const asksForRevision = REVISION_PATTERN.test(requestText);
  const revisionsExhausted = asksForRevision && used >= allowance;

  const uniqueExtras = [...new Set(extraDeliverables)];
  const uniqueExcluded = [...new Set(excludedMatched)];
  if (extraRooms.length || uniqueExcluded.length || uniqueExtras.length || revisionsExhausted) {
    const reasons: string[] = [];
    if (extraRooms.length) {
      reasons.push(`${extraRooms.join(', ')} ${extraRooms.length === 1 ? 'is not' : 'are not'} included in the agreed rooms (${scope.rooms.join(', ') || 'none'}).`);
    }
    if (uniqueExcluded.length) {
      reasons.push(`${uniqueExcluded.join(', ')} ${uniqueExcluded.length === 1 ? 'is' : 'are'} listed as excluded from the agreed scope.`);
    }
    if (uniqueExtras.length) {
      reasons.push(`${uniqueExtras.join(', ')} ${uniqueExtras.length === 1 ? 'is not' : 'are not'} included in the agreed deliverables${scope.deliverables.length ? ` (${scope.deliverables.join(', ')})` : ''}.`);
    }
    if (revisionsExhausted) {
      reasons.push(`The agreed fee includes ${allowance} revision round${allowance === 1 ? '' : 's'}, and ${used} ha${used === 1 ? 's' : 've'} been used.`);
    }
    return { disposition: 'out_of_scope', extraRooms, extraDeliverables: uniqueExtras, reason: reasons.join(' ') };
  }
  return {
    disposition: 'in_scope', extraRooms: [], extraDeliverables: [],
    reason: 'The request matches the agreed rooms, deliverables and revision allowance.'
  };
}

export function completionIsAutomatic(code: CompletionCode): boolean {
  return code !== 'manual';
}

export interface BillingStateInvoice {
  status: string;
  amount_pence: number;
  paid_pence: number;
  due_on?: string | null;
  voided_at?: string | null;
}

export interface BillingState {
  label: 'Paid' | 'Part paid' | 'Unpaid' | 'Overdue' | 'Void' | 'No invoice';
  tone: 'done' | 'review' | 'failed';
}

/** One paid/unpaid projection for desk and client pages. */
export function billingState(invoice: BillingStateInvoice | null | undefined, today: string): BillingState {
  if (!invoice) return { label: 'No invoice', tone: 'review' };
  if (invoice.voided_at || invoice.status === 'void') return { label: 'Void', tone: 'failed' };
  const outstanding = invoice.amount_pence - invoice.paid_pence;
  if (outstanding <= 0) return { label: 'Paid', tone: 'done' };
  if (invoice.status === 'part_paid') return { label: 'Part paid', tone: 'review' };
  if (invoice.due_on && invoice.due_on < today) return { label: 'Overdue', tone: 'review' };
  return { label: 'Unpaid', tone: 'review' };
}
