import catalogue from '../../brand/emails/catalogue.json';
import { requireMember } from '../../lib/access';
import { outboundConfigured } from '../../lib/config';
import {
  emailDate, parseTemplatePanel, parseTemplateQuery, parseTemplateRevision, parseTemplateUseCase, templateBodyIds,
  type BrandLibraryEntry, type EmailTemplateRecord, type EmailTemplateRevision, type TemplateSendRow
} from '../../lib/email-template';
import { isEnquiryId } from '../../lib/studio';
import { Shell } from '../shell';
import { TemplatesView } from './view';

export const dynamic = 'force-dynamic';

const brandEntries: BrandLibraryEntry[] = Object.values(catalogue).map((entry) => ({
  key: entry.key, id: entry.id, title: entry.title, group: entry.group, area: entry.area,
  pdf: 'pdf' in entry && typeof entry.pdf === 'string' ? entry.pdf : null
}));

export default async function Templates({ searchParams }: {
  searchParams: Promise<{
    notice?: string; imported?: string; failed?: string; use_case?: string; q?: string;
    panel?: string; template?: string; revision?: string; group?: string; library_q?: string;
  }>;
}) {
  const { db, owner, uid } = await requireMember();
  const params = await searchParams;
  // PERF-06: read revision metadata first, then subject and body only for the
  // revisions this page shows (approved copy, waiting revisions, newest draft).
  const [templates, revisionMeta, outbox, memberRoles] = await Promise.all([
    db.from('studio_email_templates')
      .select('id,name,use_case,status,version,review_note,created_by,created_at,updated_at')
      .order('updated_at', { ascending: false }).limit(100),
    db.from('studio_email_template_revisions')
      .select('id,template_id,revision,change_note,status,submitted_by,submitted_at,approved_by,approved_at,review_note')
      .order('submitted_at', { ascending: false }).limit(400),
    owner
      ? db.from('studio_outbox')
        .select('id,template_id,template_version,recipient,subject,status,delivery_status,sent_at,approved_at,failure_reason')
        .not('template_id', 'is', null).order('approved_at', { ascending: false }).limit(60)
      : Promise.resolve(null),
    owner ? db.rpc('studio_owner_member_list') : Promise.resolve(null)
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

  const roles: Record<string, string> = {};
  const roleRows = Array.isArray(memberRoles?.data) ? memberRoles.data as { user_id?: unknown; role?: unknown }[] : [];
  for (const row of roleRows) {
    if (typeof row.user_id === 'string' && typeof row.role === 'string') roles[row.user_id] = row.role;
  }
  const imported = Number.parseInt(params.imported ?? '', 10);
  const failed = Number.parseInt(params.failed ?? '', 10);

  return <Shell active="templates" owner={owner}>
    <TemplatesView
      owner={owner}
      viewer={uid}
      notice={params.notice}
      imported={Number.isFinite(imported) && imported >= 0 ? imported : null}
      failed={Number.isFinite(failed) && failed >= 0 ? failed : null}
      templates={templateRows}
      revisions={revisions}
      roles={roles}
      rolesUnavailable={Boolean(memberRoles?.error)}
      outbox={(outbox?.data ?? []) as TemplateSendRow[]}
      outboxUnavailable={Boolean(outbox?.error)}
      outbound={outboundConfigured()}
      errors={{
        templates: Boolean(templates.error),
        revisions: Boolean(revisionMeta.error || bodies.error)
      }}
      brand={brandEntries}
      useCase={parseTemplateUseCase(params.use_case)}
      query={parseTemplateQuery(params.q)}
      panel={parseTemplatePanel(params.panel)}
      openTemplateId={isEnquiryId(params.template) ? params.template : null}
      openRevision={parseTemplateRevision(params.revision)}
      libraryGroup={parseTemplateQuery(params.group) || null}
      libraryQuery={parseTemplateQuery(params.library_q)}
      today={emailDate(new Date().toISOString())}
    />
  </Shell>;
}
