import type { ClientMilestone } from './client-viewer.ts';

export interface ClientSnag {
  id: string;
  area: string;
  description: string;
  next_owner: ClientMilestone['owner_side'];
  due_on: string | null;
  closed: boolean;
  closure: string | null;
}

export interface ClientHandover {
  revision: number;
  issued_at: string;
  final_schedule: string;
  care: string;
  guarantees: string;
  snag_snapshot: { area: string; description: string; closure: string | null; closed_at: string | null }[];
  can_accept: boolean;
  signed_at: string | null;
  completed_on: string | null;
  client_name: string | null;
}

export interface ClientHandoverBundle {
  snags: ClientSnag[];
  handover: ClientHandover | null;
  aftercare: {
    purpose: 'check_in' | 'review_request';
    due_on: string;
    contact_available: boolean;
    hold_for_snag: boolean;
    hold_for_feedback: boolean;
  }[];
}
