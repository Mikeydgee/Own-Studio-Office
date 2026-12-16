import { createHash } from 'node:crypto';

type IntakeSource = {
  id: string;
  reference: string;
  enquiry_type: string | null;
  contact_name: string | null;
  company: string | null;
  brief: string | null;
};

export function enquiryIntakeFingerprint(source: IntakeSource): string {
  return createHash('sha256').update(JSON.stringify([
    source.id, source.reference, source.enquiry_type, source.contact_name, source.company, source.brief
  ])).digest('hex');
}

export function measurementMillimetres(input: string): number | null {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(input)) return null;
  const mm = Number(input);
  return mm > 0 && mm <= 10_000_000 ? mm : null;
}

export type MeasurementCheck = {
  room: string;
  label: string;
  required_for_release: boolean;
  verified_at: string | null;
};

export type AssumptionCheck = { blocks_release: boolean; resolved_at: string | null };

/** Expects measurement revisions oldest first. The database is authoritative. */
export function measurementReady(ordered: MeasurementCheck[], assumptions: AssumptionCheck[]) {
  const latest = new Map<string, MeasurementCheck>();
  for (const row of ordered) latest.set(JSON.stringify([row.room.trim().toLowerCase(), row.label.trim().toLowerCase()]), row);
  const required = [...latest.values()].filter((row) => row.required_for_release);
  return required.length > 0 && required.every((row) => row.verified_at !== null) &&
    assumptions.every((row) => !row.blocks_release || row.resolved_at !== null);
}
