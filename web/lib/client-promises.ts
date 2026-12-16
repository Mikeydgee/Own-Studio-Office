import type { Agent } from './studio.ts';

export const promiseLabels = {
  open: 'Open', blocked: 'Blocked', unknown: 'Outcome unknown', delivered: 'Delivered'
} as const;

export type PromiseState = keyof typeof promiseLabels;

export const clientPromiseLabels: Record<PromiseState, string> = {
  open: 'Planned', blocked: 'Waiting for the studio', unknown: 'Awaiting confirmation', delivered: 'Delivered'
};

export type PromiseEvidence = {
  kind: 'provider_delivery' | 'named_handover';
  id: string; actor: string; actor_label?: string; occurred_at: string;
  subject?: string; provider_ref?: string; revision?: number; recipient?: string;
};

export type ProjectPromise = {
  id: string; project_id: string; title: string; next_step: string; due_on: string; revision: number;
  state: PromiseState; state_note: string | null; assignee_agent: Agent | null; assignee_person: string | null;
  email_task_id: string | null; expected_recipient: string | null; handover_revision: number | null;
  client_title: string | null; client_next_step: string | null; evidence: PromiseEvidence | null;
  updated_at: string; updated_by: string | null;
};

export type PromiseChoices = {
  people: { id: string; label: string }[];
  tasks: { id: string; title: string }[];
  handover: number[];
  mail: (PromiseEvidence & { promise: string })[];
};

export type SharedPromise = {
  title: string; next_step: string; due_on: string; state: PromiseState;
};

export function promiseNumber(value: string): number | null {
  if (!/^(0|[1-9]\d{0,9})$/.test(value)) return null;
  const number = Number(value);
  return number <= 2_147_483_647 ? number : null;
}
