import { isUuid } from './client-portal.ts';

export const clientProjectIndex = '/client/projects';
export const clientViewerEnabled = (value = process.env.STUDIO_CLIENT_VIEWER_ENABLED) => value === 'true';
export const clientViewerOtpEnabled = (value = process.env.STUDIO_CLIENT_VIEWER_OTP_ENABLED) => value === 'true';

export const stableClientPath = (id: string) => isUuid(id) ? `${clientProjectIndex}/${id}` : clientProjectIndex;

export function safeClientPath(input: unknown) {
  if (typeof input !== 'string') return clientProjectIndex;
  const key = input.slice(clientProjectIndex.length + 1);
  return input === `${clientProjectIndex}/${key}` && isUuid(key) ? input : clientProjectIndex;
}

export function confirmedMilestoneLabel(certainty: 'confirmed' | 'estimated') {
  return certainty === 'confirmed' ? 'Confirmed' : 'Estimated';
}

export const clientActor = (actor: 'studio' | 'client' | 'none') =>
  actor === 'client' ? 'Your action' : actor === 'studio' ? 'Studio action' : 'For information';

export type ClientAccountAdmin = {
  createUser(attributes: { email: string; email_confirm: boolean }):
    Promise<{ error: { code?: string; message?: string } | null }>;
};

// Pre-provision a named client's verified login. No email is sent. An existing
// account is left for studio_client_viewer_grant to validate.
export async function ensureClientAccount(admin: ClientAccountAdmin, email: string): Promise<'created' | 'exists' | 'failed'> {
  const { error } = await admin.createUser({ email, email_confirm: true });
  if (!error) return 'created';
  return error.code === 'email_exists' || error.code === 'user_already_exists' ||
    /already (?:been )?registered|already exists/i.test(error.message ?? '') ? 'exists' : 'failed';
}

export interface ClientMilestone {
  id: string;
  title: string;
  start_on: string;
  end_on: string | null;
  certainty: 'estimated' | 'confirmed';
  owner_side: 'studio' | 'client' | 'none';
  client_note: string;
}

export interface ClientWorkflowStage {
  key: string;
  title: string;
  summary: string;
  status: 'pending' | 'active' | 'complete';
  sequence: number;
}

export interface ClientWorkflowTrack {
  template_key: string;
  label: string;
  kind: 'primary' | 'addon';
  status: 'active' | 'complete';
  stages: ClientWorkflowStage[];
  current_stage: {
    key: string;
    title: string;
    summary: string;
    sequence: number;
    status: 'pending' | 'active' | 'complete';
    remaining: string[];
    next_stage: { title: string; summary: string } | null;
  } | null;
}

export interface ClientWorkflow {
  primary: ClientWorkflowTrack | null;
  addon: ClientWorkflowTrack | null;
}

export interface ClientSite {
  floor_area_sqm: number | null;
  special_considerations: string[];
  planning_status: string;
  building_regs_status: string;
}

export interface ClientView {
  project_id: string;
  title: string;
  summary: string;
  next_step: string;
  next_actor: 'studio' | 'client' | 'none';
  milestones: ClientMilestone[];
  brief_summary?: string | null;
  workflow?: ClientWorkflow | null;
  site?: ClientSite | null;
}

export interface ClientContractFee {
  group_key: string;
  label: string;
  amount_pence: number;
  due_days: number;
}

export interface ClientContractRevision {
  id: string;
  version: number;
  title: string;
  body: string;
  status: 'draft' | 'agreed';
  fee_schedule: ClientContractFee[];
  scope_rooms: string[];
  scope_deliverables: string[];
  scope_exclusions: string[];
  revision_allowance: number;
  created_at: string;
}

export interface ClientContractBundle {
  latest_version: number;
  revisions: ClientContractRevision[];
}

export interface ClientPaymentRequest {
  id: string;
  request_text: string;
  reason: string;
  amount_pence: number | null;
  status: string;
  created_at: string;
}

export interface ClientOutOfScopeContract {
  id: string;
  contract_title: string;
  contract_body: string;
  covers: string[];
  exclusions: string[];
  fee_pence: number | null;
  invoice_reference: string | null;
  invoice_due_on: string | null;
  approved_at: string | null;
}

export interface ClientInvoice {
  invoice_id: string;
  reference: string | null;
  issued_on: string;
  due_on: string | null;
  total_pence: number;
  settled_pence: number;
  outstanding_pence: number;
  status: string;
}
