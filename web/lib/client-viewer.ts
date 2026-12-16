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

export interface ClientMilestone {
  id: string;
  title: string;
  start_on: string;
  end_on: string | null;
  certainty: 'estimated' | 'confirmed';
  owner_side: 'studio' | 'client' | 'none';
  client_note: string;
}

export interface ClientView {
  project_id: string;
  title: string;
  summary: string;
  next_step: string;
  next_actor: 'studio' | 'client' | 'none';
  milestones: ClientMilestone[];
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
