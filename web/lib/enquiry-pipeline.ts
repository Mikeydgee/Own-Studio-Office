export const enquiryStatuses = {
  new: 'New', contacted: 'Contacted', brief_sent: 'Brief sent', quoted: 'Quoted', won: 'Won', lost: 'Lost'
};

export interface EnquiryProgress {
  enquiry_id: string;
  status: keyof typeof enquiryStatuses;
  owner_note: string;
  quote_pence?: number | null;
  quote_sent_on?: string | null;
}
