export type ClientVatBasis = 'included' | 'excluded' | 'not_applicable';
export interface ClientReviewItem {
  id: string;
  variation_id: string | null;
  revision: number;
  title: string;
  scope: string;
  drawing_ref: string;
  schedule_effect: string;
  amount_pence: number | null;
  vat_basis: ClientVatBasis | null;
  response_by: string | null;
  outcome: 'accepted' | 'declined' | null;
}

export interface ClientReviewReceipt extends Omit<ClientReviewItem, 'variation_id' | 'outcome'> {
  client_name: string;
  responded_at: string;
  outcome: 'accepted' | 'declined';
}

export interface ClientVariation {
  id: string;
  note: string;
  status: 'requested' | 'quoted' | 'accepted' | 'declined' | 'committed';
  estimate_pence: number | null;
  source_review_id: string;
  source_revision: number;
}

export interface ClientReviewBundle {
  reviews: ClientReviewItem[];
  receipts: ClientReviewReceipt[];
  variations: ClientVariation[];
}

export const clientReviewPrice = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
export const quoteVat = { included: 'VAT included', excluded: 'VAT excluded', not_applicable: 'VAT not applicable' };
export const changeStatus = {
  requested: 'Requested', quoted: 'Firm quote ready', accepted: 'Firm quote accepted',
  declined: 'Firm quote declined', committed: 'Studio confirmed work can proceed'
};

export interface ClientCommercialQuote {
  variation_id: string;
  quote_id: string;
  accepted_revision: number;
  quote_version: number;
  total_pence: number;
  sent_on: string;
  linked: boolean;
  invoice_count: number;
}
