import { mergeFields, normaliseMergeTokens, renderEmail } from './email-template.ts';

export interface DocumentField {
  id: string;
  label: string;
  box: number[];
  size: number;
  right: boolean;
}

export interface DocumentLayout {
  fields: Record<string, DocumentField>;
  image?: number[];
  file: string;
}

export interface ProjectContext {
  id: string;
  title: string;
  client_name: string | null;
  location: string | null;
}

export function projectValues(project?: ProjectContext) {
  const client = project?.client_name ?? '';
  return {
    client_name: client, name: client.trim().split(/\s+/)[0],
    location: project?.location ?? '', project: project?.title ?? ''
  };
}

export function editableCopy(source: string) {
  return source.split('\n\ninfo@own-id.co.uk')[0].trim()
    .replace('Hi {{name}},', '{{greeting}} {{name}},')
    .replace('Warm wishes,', '{{sign_off}},')
    .replace('own. Studio Desk', '{{signature}}')
    .replace(/Attachment · [^\n]+\n\n/, '')
    .replaceAll('{{meeting_time}}', '{{date}} at {{time}}')
    .replaceAll('{{meeting_place}}', '{{location}}');
}

export const protectedField = /(^|_)(password|passcode|otp|one_time_code|verification_code|reset_token|access_token|secret|two_factor_code)($|_)/;

export function fillCopy(source: string, values: Record<string, string>) {
  return renderEmail(normaliseMergeTokens(source), values);
}

export function missingFields(texts: string[], values: Record<string, string>) {
  return mergeFields(...texts).filter((key) => !Object.hasOwn(values, key) || !values[key].trim());
}

// Use the same context in both outputs until a region is explicitly overridden.
export function sharedRegion(id: string, tokens: string[]) {
  if (id === 'project' || tokens.includes(id)) return id;
  const aliases: Record<string, string> = {
    to: 'client_name', customer_and_address: 'client_name', received_from: 'client_name',
    issued: 'today', issue_date: 'today', date: 'today', total_gbp: 'amount',
    quotation_no: 'reference', invoice_no: 'reference', credit_note_no: 'reference',
    receipt_no: 'reference', payment_due: 'due_date'
  };
  const key = aliases[id];
  if (key === 'today' || key === 'client_name') return key;
  return tokens.includes(key) ? key : null;
}
