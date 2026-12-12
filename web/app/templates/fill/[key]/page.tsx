import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { notFound } from 'next/navigation';
import catalogue from '../../../../brand/emails/catalogue.json';
import layouts from '../../../../brand/documents/Desk/catalogue.json';
import { requireMember } from '../../../../lib/access';
import { editableCopy } from '../../../../lib/template-fields';
import { emailDate } from '../../../../lib/email-template';
import { Shell } from '../../../shell';
import { Composer } from '../composer';

export default async function FillTemplate({ params }: { params: Promise<{ key: string }> }) {
  const { owner, db } = await requireMember();
  const { key } = await params;
  const entry = Object.values(catalogue).find((item) => item.key === key);
  if (!owner || !entry) notFound();
  const security = Number(entry.id) >= 28 && Number(entry.id) <= 40;
  const source = await readFile(join(process.cwd(), 'brand/emails/templates', entry.key + '.txt'), 'utf8');
  const projects = security ? null : await db.from('studio_projects')
    .select('id,title,client_name,location').order('updated_at', { ascending: false }).limit(100);
  return <Shell active="templates" owner>
    <Composer templateKey={key} title={entry.title} subject={entry.subject} body={editableCopy(source)}
      today={emailDate(new Date().toISOString())} security={security}
      projects={projects?.data ?? []} layout={Object.hasOwn(layouts, key) ? layouts[key as keyof typeof layouts] : null} />
  </Shell>;
}
