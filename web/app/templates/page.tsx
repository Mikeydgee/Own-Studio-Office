import { requireMember } from '../../lib/access';
import type { EmailTemplateRecord, EmailTemplateRevision } from '../../lib/email-template';
import { Shell } from '../shell';
import { TemplatesView } from './view';

export const dynamic = 'force-dynamic';

export default async function Templates({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { db, owner, uid } = await requireMember();
  const { notice } = await searchParams;
  const [templates, revisions] = await Promise.all([
    db.from('studio_email_templates')
      .select('id,name,use_case,status,version,review_note,created_by,created_at,updated_at')
      .order('updated_at', { ascending: false }).limit(100),
    db.from('studio_email_template_revisions')
      .select('id,template_id,revision,subject,body,change_note,status,submitted_by,submitted_at,approved_by,approved_at,review_note')
      .order('submitted_at', { ascending: false }).limit(400)
  ]);

  return <Shell active="templates" owner={owner}>
    <TemplatesView
      owner={owner}
      viewer={uid}
      notice={notice}
      templates={(templates.data ?? []) as EmailTemplateRecord[]}
      revisions={(revisions.data ?? []) as EmailTemplateRevision[]}
      unavailable={Boolean(templates.error || revisions.error)}
    />
  </Shell>;
}
