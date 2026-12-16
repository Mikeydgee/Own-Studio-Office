export type ClientEstimateReason = 'verified_basis' | 'need_policy' | 'policy_expired' | 'need_inputs'
  | 'need_private_basis' | 'policy_changed' | 'design_changed' | 'inputs_changed' | 'inputs_expired' | 'manual_review';

export interface ClientEstimateRange {
  variation_id: string;
  state: 'ready' | 'pending';
  reason: ClientEstimateReason;
  low_pence: number | null;
  high_pence: number | null;
  currency: 'GBP';
  vat_treatment: 'included' | 'not_applicable' | null;
  checked_on: string | null;
  valid_until: string | null;
}

export interface ClientEstimateAdmin {
  policy: { version: number; effective_on: string; valid_until: string; vat_treatment: 'included' | 'not_applicable' } | null;
  items: { id: string; title: string; revision: number; quantity: number }[];
  ranges: ClientEstimateRange[];
}

export const estimatePrompt: Record<ClientEstimateReason,string> = {
  verified_basis: 'A verified basis is on file.',
  need_policy: 'The studio still needs to confirm the pricing and VAT basis.',
  policy_expired: 'The studio needs to renew the pricing and VAT basis.',
  need_inputs: 'The studio needs to verify the item, quantity and current price.',
  need_private_basis: 'The studio needs to recheck which price applies to this item.',
  policy_changed: 'The studio is checking this request against its current pricing and VAT basis.',
  design_changed: 'The original design revision has changed. Ask the studio to check the request against the current revision.',
  inputs_changed: 'The item or quantity has changed. The studio needs to recheck current details and price.',
  inputs_expired: 'The studio needs a current price for this item.',
  manual_review: 'The studio needs to price this change separately.'
};

export function toBasisPoints(value: string) {
  const text = value.trim();
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction=''] = text.split('.');
  return Number(whole)*100 + Number(fraction.padEnd(2,'0'));
}
