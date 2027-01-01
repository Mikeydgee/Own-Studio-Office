import Link from 'next/link';
import { requireMember } from '../lib/access';
import { getEnquiries } from '../lib/enquiries';
import { projectBriefEmail, projectBriefReview, type ProjectBriefState } from '../lib/project-brief-review';
import { clientReplyRef } from '../lib/brief-reply';
import type { Mailbox } from '../lib/mailboxes';
import type { Mail, Task } from '../lib/studio';
import { reviewProjectDraft } from './projects/actions';
import { approveEmail } from './studio-actions';

export interface ProjectBriefData extends ProjectBriefState {
  projectId: string;
  clientEmail: string | null;
  email: { subject: string; body: string } | null;
}

const text = (value: unknown) => typeof value === 'string' ? value : null;
const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

async function readClientEmail(
  db: Awaited<ReturnType<typeof requireMember>>['db'],
  row: Record<string, unknown>
): Promise<string | null> {
  try {
    const clientId = text(row.intake_client_id);
    if (clientId) {
      const { data } = await db.from('studio_clients').select('email').eq('id', clientId).maybeSingle();
      const email = text((data as { email?: unknown } | null)?.email)?.trim();
      if (email) return email;
    }
    const enquiryId = text(row.source_enquiry_id);
    const reference = text(row.source_ref);
    if (enquiryId || reference) {
      const rows = await getEnquiries().catch(() => []);
      const match = rows.find((item) => (enquiryId && item.id === enquiryId) || (reference && item.reference === reference));
      const email = match?.email?.trim();
      if (email) return email;
    }
  } catch { /* Leave the address blank so John can type it. */ }
  return null;
}

/** Load the project behind a brief review task, with the details it found and still needs. */
export async function loadProjectBriefReview(task: Task, owner: boolean, activeMail = false): Promise<ProjectBriefData | null> {
  if (!task.project_id || task.draft_sections) return null;
  const { db } = await requireMember();
  const { data, error } = await db.from('studio_projects')
    .select('id,title,source_brief,source_ref,source_enquiry_id,intake_client_id,version,signoff_status,description,rooms,location,budget,budget_label,start_date,target_date,client_name,client_company,team')
    .eq('id', task.project_id).maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const project = {
    title: text(row.title) ?? '',
    version: typeof row.version === 'number' ? row.version : null,
    signoff_status: text(row.signoff_status),
    client_name: text(row.client_name),
    source_brief: text(row.source_brief),
    description: text(row.description),
    rooms: list(row.rooms),
    location: text(row.location),
    budget: text(row.budget),
    budget_label: text(row.budget_label),
    start_date: text(row.start_date),
    target_date: text(row.target_date),
    client_company: text(row.client_company),
    team: list(row.team)
  };
  const replyText = task.source_ref === clientReplyRef ? task.detail.trim() || null : null;
  const state = projectBriefReview(project, task.project_proposal, task.project_version ?? null, activeMail, replyText);
  const email = projectBriefEmail(project, state.missing, state.replyText ? 'reply' : 'brief');
  const clientEmail = owner ? await readClientEmail(db, row) : null;
  return { ...state, projectId: task.project_id, clientEmail, email };
}

/** What the brief review needs from John, stated once and in plain words. */
export function ProjectBriefNeeds({ brief }: { brief: ProjectBriefData }) {
  const showFacts = !brief.stale && !brief.signed;
  return <section className="review-message project-brief" aria-labelledby="brief-review-heading">
    <p className="eyebrow">What is needed</p>
    <h3 id="brief-review-heading">{brief.heading}</h3>
    {brief.lead && <p className="muted">{brief.lead}</p>}
    {showFacts && brief.found.length > 0 && <dl className="brief-facts">
      {brief.found.map((fact) => <div key={fact.field}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
    </dl>}
    {showFacts && brief.missing.length > 0 && <p className="brief-missing">
      <span>{brief.found.length > 0 ? 'Still missing' : 'Missing'}</span>
      {brief.missing.map((item) => item.label).join(' · ')}
    </p>}
  </section>;
}

/** The ways John can remedy a brief review: apply, open the project, or ask the client. */
export function ProjectBriefRemedies({ task, brief, owner, outbound, mailboxes, mail }: {
  task: Task; brief: ProjectBriefData; owner: boolean; outbound: boolean; mailboxes: Mailbox[]; mail?: Mail;
}) {
  const projectHref = `/projects/${brief.projectId}#supervisor`;
  const applyLabel = `Apply ${brief.found.length} ${brief.found.length === 1 ? 'detail' : 'details'}`;
  const client = brief.clientName?.split(/\s+/)[0] || 'the client';
  const canEmail = owner && outbound && !mail && brief.canEmail && Boolean(brief.email);
  const sendMailboxes = mailboxes.filter((mailbox) => mailbox.enabled && mailbox.send_agents.includes(task.agent));
  const defaultMailbox = sendMailboxes.find((mailbox) => mailbox.id === task.mailbox_id)?.id ?? '';
  return <>
    <div className="brief-remedies">
      {brief.canApply && <form action={reviewProjectDraft}>
        <input type="hidden" name="project" value={brief.projectId} />
        <input type="hidden" name="review" value={task.id} />
        <button className="button" name="decision" value="apply">{applyLabel}</button>
      </form>}
      <Link className={brief.canApply ? 'button secondary' : 'button'} href={projectHref}>Open project review</Link>
      {brief.canDismiss && <form action={reviewProjectDraft}>
        <input type="hidden" name="project" value={brief.projectId} />
        <input type="hidden" name="review" value={task.id} />
        <button className="button secondary" name="decision" value="dismiss">Close draft</button>
      </form>}
    </div>
    {canEmail && brief.email && <details className="mail brief-email" id="prepare-email">
      <summary>Email {client} for the missing details</summary>
      <form action={approveEmail} className="stack">
        <input type="hidden" name="task" value={task.id} />
        <input type="hidden" name="revision" value={task.approval_revision ?? ''} />
        <label>To<input name="recipient" type="email" required maxLength={254} defaultValue={brief.clientEmail ?? ''} placeholder="Client email address" /></label>
        <label>Subject<input name="subject" required maxLength={160} defaultValue={brief.email.subject} /></label>
        {sendMailboxes.length > 0 && <label>Send from<select name="mailbox" defaultValue={defaultMailbox}>
          {!task.mailbox_id && <option value="">Studio Desk default</option>}
          {sendMailboxes.map((mailbox) => <option key={mailbox.id} value={mailbox.id}>{mailbox.label} · {mailbox.address}</option>)}
        </select></label>}
        <label>Message<textarea name="body" required maxLength={10000} rows={9} defaultValue={brief.email.body} /></label>
        <label className="checkbox"><input name="confirmed" type="checkbox" value="yes" required /> I approve this exact message and recipient.</label>
        <button className="button">Approve and queue send</button>
      </form>
    </details>}
    {brief.replyText && <details className="mail brief-reply">
      <summary>Read the client’s reply</summary>
      <p className="prose">{brief.replyText}</p>
    </details>}
    {brief.sourceBrief && <details className="mail brief-source">
      <summary>Read the original brief</summary>
      <p className="prose">{brief.sourceBrief}</p>
    </details>}
  </>;
}
