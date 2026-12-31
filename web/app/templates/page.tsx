import { requireMember } from '../../lib/access';
import { templateBodyIds, type EmailTemplateRecord, type EmailTemplateRevision } from '../../lib/email-template';
import { Shell } from '../shell';
import { TemplatesView } from './view';

export const dynamic = 'force-dynamic';

export default async function Templates({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner, uid } = await requireMember();
  const { notice } = await searchParams;
  // PERF-06: read revision metadata first, then subject and body only for the
  // revisions this page shows (approved copy, waiting revisions, newest draft).
  const [templates, revisionMeta] = await Promise.all([
    db.from('studio_email_templates')
      .select('id,name,use_case,status,version,review_note,created_by,created_at,updated_at')
      .order('updated_at', { ascending: false }).limit(100),
    db.from('studio_email_template_revisions')
      .select('id,template_id,revision,change_note,status,submitted_by,submitted_at,approved_by,approved_at,review_note')
      .order('submitted_at', { ascending: false }).limit(400)
  ]);
  const templateRows = (templates.data ?? []) as EmailTemplateRecord[];
  const meta = (revisionMeta.data ?? []) as Omit<EmailTemplateRevision, 'subject' | 'body'>[];
  const bodyIds = templateBodyIds(templateRows, meta);
  const bodies = bodyIds.length
    ? await db.from('studio_email_template_revisions').select('id,subject,body').in('id', bodyIds).limit(bodyIds.length)
    : { data: [] as { id: string; subject: string; body: string }[], error: null };
  const bodyById = new Map(((bodies.data ?? []) as { id: string; subject: string; body: string }[])
    .map((row) => [row.id, row]));
  const revisions: EmailTemplateRevision[] = meta.map((row) => ({
    ...row, subject: bodyById.get(row.id)?.subject ?? '', body: bodyById.get(row.id)?.body ?? ''
  }));

  return <Shell active="templates" owner={owner}>
    <TemplatesView
      owner={owner}
      viewer={uid}
      notice={notice}
      templates={templateRows}
      revisions={revisions}
      unavailable={Boolean(templates.error || revisionMeta.error || bodies.error)}
    />
  </Shell>;
}
