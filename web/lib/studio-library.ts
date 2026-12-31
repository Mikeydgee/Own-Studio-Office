import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { emailUseCases, type EmailUseCase } from './email-template.ts';
import { editableCopy } from './template-fields.ts';

interface CatalogueEntry {
  key: string;
  id: string;
  title: string;
  group: string;
  area: string;
  subject: string;
  pdf?: string;
}

// Account, security and Desk notices are written by the system at the moment
// they are sent. They are not studio correspondence, so they stay reference
// only and never enter the approved send library.
const systemGroups = ['Account access', 'Security', 'Desk notifications'];

export function isSystemEmail(entry: { group: string }) {
  return systemGroups.includes(entry.group);
}

export function studioUseCase(entry: { title: string; area: string }): EmailUseCase {
  const text = `${entry.title} ${entry.area}`.toLowerCase();
  if (/invoice|payment|receipt|credit note|statement|deposit|balance/.test(text)) return 'payment';
  if (/quotation|quote|estimate|fee proposal/.test(text)) return 'quote';
  if (/handover|aftercare|snag/.test(text)) return 'handover';
  if (/appointment|consultation|visit|meeting/.test(text)) return 'consultation';
  if (/welcome|enquiry|brief/.test(text)) return 'enquiry_reply';
  if (entry.area === 'Project delivery' || entry.area === 'Design studio' || entry.area === 'Procurement') return 'project_update';
  return 'general';
}

export interface StudioLibraryEmail {
  key: string;
  name: string;
  useCase: EmailUseCase;
  subject: string;
  body: string;
}

/** The 27 client-facing masters, ready to store as approved templates. */
export async function studioLibraryEmails(): Promise<StudioLibraryEmail[]> {
  const catalogue = JSON.parse(await readFile(join(process.cwd(), 'brand/emails/catalogue.json'), 'utf8')) as Record<string, CatalogueEntry>;
  const entries = Object.values(catalogue)
    .filter((entry) => !isSystemEmail(entry) && Boolean(entry.pdf))
    .sort((a, b) => a.id.localeCompare(b.id));
  const emails: StudioLibraryEmail[] = [];
  for (const entry of entries) {
    const source = await readFile(join(process.cwd(), 'brand/emails/templates', `${entry.key}.txt`), 'utf8');
    const body = editableCopy(source);
    if (!entry.subject || /\{\{subject\}\}/.test(entry.subject) || body.length < 20 || body.length > 10000) {
      throw new Error(`Studio library entry ${entry.key} is not ready to import`);
    }
    if (!Object.hasOwn(emailUseCases, studioUseCase(entry))) {
      throw new Error(`Studio library entry ${entry.key} has no use case`);
    }
    emails.push({ key: entry.key, name: entry.title, useCase: studioUseCase(entry), subject: entry.subject, body });
  }
  return emails;
}
