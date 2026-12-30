import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { isUuid } from '../../../../lib/client-portal';
import { londonToday } from '../../../../lib/growth';
import { formatIncomePounds } from '../../../../lib/income';
import {
  assessClientTaskScope, billingGroupsFor, billingState, completionIsAutomatic, completionLabels, plainBriefDraft,
  projectCheckSuggestions, workflowProgress, workflowTemplate, type CompletionCode, type WorkflowKey,
  type WorkflowTrackView
} from '../../../../lib/project-workflow';
import {
  effectiveWorkflowKey, ensureProjectWorkflow, loadProjectScope, syncProjectWorkflow
} from '../../../../lib/project-workflow-server';
import { Shell } from '../../../shell';
import {
  addProjectManagement, approveOutOfScope, billClientVariation, checkClientTask, draftOutOfScopeFromClientRequest,
  draftOutOfScopeManual, saveBriefSummary, saveContract, saveOutOfScope, saveSiteProfile, syncWorkflow, toggleStageItem
} from './actions';

export const dynamic = 'force-dynamic';

interface ProjectRow {
  id: string; title: string; client_name: string | null; project_type: string; workflow_key: string | null;
  current_stage: number; brief_summary: string | null; description: string | null; source_brief: string | null;
  rooms: string[]; budget: string | null; budget_label: string | null; target_date: string | null; location: string | null;
}
interface TrackRow { id: string; template_key: string; label: string; kind: 'primary' | 'addon'; status: 'active' | 'complete'; position: number }
interface StageRow { id: string; track_id: string; sequence: number; stage_key: string; title: string; summary: string; status: 'pending' | 'active' | 'complete'; billing_group: string | null }
interface ItemRow { id: string; stage_id: string; sequence: number; item_key: string; title: string; client_label: string; completion: string; done: boolean }
interface ContractRow {
  id: string; version: number; title: string; body: string; client_email: string | null; status: 'draft' | 'agreed';
  scope_rooms: string[]; scope_deliverables: string[]; scope_exclusions: string[]; revision_allowance: number;
  fee_schedule: { group_key: string; label: string; amount_pence: number; due_days: number }[]; created_at: string;
}
interface RunRow { id: string; group_key: string; label: string; amount_pence: number; due_on: string | null; invoice_id: string | null; email_status: string; created_at: string }
interface InvoiceRow { invoice_id: string; reference: string | null; status: string; amount_pence: number; paid_pence: number; due_on: string | null; voided_at: string | null }
interface ClientRequestRow { request_id: string; request_text: string; status: string; requested_at: string }
interface ScopeRow {
  id: string; request_text: string; disposition: 'in_scope' | 'out_of_scope' | 'unclear'; reason: string;
  further_payment_pence: number | null; invoice_id: string | null; email_status: string; status: string; created_at: string;
}
interface SiteRow { floor_area_sqm: number | null; special_considerations: string[] | null; planning_status: string; building_regs_status: string }
interface ProposalRow {
  id: string; source: 'email' | 'client' | 'manual'; sender_email: string | null; source_ref: string | null;
  request_text: string; reason: string; covers: string[]; exclusions: string[];
  contract_title: string; contract_body: string; bill_lines: { description: string; amount_pence: number }[];
  suggested_fee_pence: number | null; fee_pence: number | null; fee_basis: string | null;
  status: 'draft' | 'approved' | 'discarded'; invoice_id: string | null; email_status: string;
  approved_at: string | null; created_at: string;
}
const sourceLabels: Record<string, string> = {
  email: 'Client email', client: 'Client change request', manual: 'Entered by the studio'
};
const proposalEmailLabels: Record<string, string> = {
  not_sent: 'Not sent yet', queued: 'Agreement email queued', missing_email: 'No client email on file', no_owner: 'No studio owner'
};

const notices: Record<string, string> = {
  synced: 'Workflow checked and synced against the project record.',
  'milestone-saved': 'Stage milestone updated. Any ready stage advanced and any completed billing group was billed.',
  'pm-added': 'Project management add-on stages added.',
  'contract-saved': 'New contract revision saved. Both the desk and the client can see every revision, with the latest first.',
  'contract-invalid': 'The contract was not saved. Check the title, body, email, scope, revision allowance and fee amounts.',
  'contract-owner': 'Only a studio owner can mark a contract revision as agreed.',
  'brief-saved': 'Plain-English brief summary saved.',
  'site-saved': 'Area data, special considerations and application statuses saved.',
  'site-invalid': 'Site details were not saved. Check the area, list items and application statuses.',
  'scope-billed': 'The request is outside the agreed scope. A further-payment invoice and client email were queued automatically.',
  'scope-in': 'The request is inside the agreed scope. No further payment was requested.',
  'scope-review': 'There is no agreed scope to compare with yet. Record the scope in an agreed contract first.',
  'scope-fee-required': 'This request is outside the agreed scope. Enter the additional fee and submit it again to raise the payment request.',
  'scope-invalid': 'The scope check could not be saved. Check the request text and fee.',
  'out-of-scope-drafted': 'A separate additional-works agreement and bill were drafted with a suggested fee. Edit anything, preview the bill inline, then approve and send in one click.',
  'out-of-scope-saved': 'Draft changes saved. The inline bill preview shows the updated fee and wording.',
  'out-of-scope-approved': 'Approved. The invoice was raised and the agreement email was queued to the client.',
  'out-of-scope-no-email': 'Approved and the invoice was raised, but no client email could be queued because the client has no email address on file. Send it from Finance or add a client email to the contract.',
  'out-of-scope-no-owner': 'Approved and the invoice was raised, but no enabled studio owner was found to approve the queued email.',
  'out-of-scope-not-out': 'No draft was made because this request is inside the agreed scope or there is no agreed scope to compare with.',
  'out-of-scope-owner': 'Only a studio owner can approve and send a separate agreement.',
  'out-of-scope-invalid': 'The out-of-scope draft was not saved. Check the request, reason, contract text, bill wording and fee.',
  invalid: 'That change could not be saved. Check the details and try again.'
};

const planningLabels: Record<string, string> = {
  not_assessed: 'Not assessed', not_required: 'Not required', required: 'Required', submitted: 'Submitted', approved: 'Approved'
};
const emailLabels: Record<string, string> = {
  queued: 'Email queued', missing_email: 'No client email', no_owner: 'No studio owner', not_queued: 'Not queued', not_needed: 'Not needed'
};
const statusLabels: Record<string, string> = {
  complete: 'Complete', active: 'In progress', pending: 'Not started'
};

function trackView(track: TrackRow, stages: StageRow[], items: ItemRow[]): WorkflowTrackView {
  return {
    id: track.id, template_key: track.template_key as WorkflowKey, label: track.label, kind: track.kind, status: track.status,
    stages: stages.filter((stage) => stage.track_id === track.id).sort((a, b) => a.sequence - b.sequence).map((stage) => ({
      id: stage.id, key: stage.stage_key, title: stage.title, summary: stage.summary, sequence: stage.sequence,
      status: stage.status, billing_group: stage.billing_group,
      items: items.filter((entry) => entry.stage_id === stage.id).sort((a, b) => a.sequence - b.sequence).map((entry) => ({
        id: entry.id, key: entry.item_key, title: entry.title, client_label: entry.client_label,
        completion: entry.completion as CompletionCode, done: entry.done
      }))
    }))
  };
}

function StageItemRow({ project, stageStatus, item }: {
  project: string; stageStatus: string; item: WorkflowTrackView['stages'][number]['items'][number];
}) {
  return <li>
    <div className="enquiry-row">
      <div><strong>{item.title}</strong><br /><small>{item.client_label !== item.title ? `Client sees: ${item.client_label}` : completionLabels[item.completion]}</small></div>
      <div>
        <span className="status" data-status={item.done ? 'done' : item.completion === 'manual' ? 'review' : undefined}>
          {item.done ? 'Done' : completionIsAutomatic(item.completion) ? 'Waiting for record' : 'To confirm'}
        </span>
        {item.completion === 'manual' && stageStatus !== 'complete' && <form action={toggleStageItem}>
          <input type="hidden" name="project" value={project} />
          <input type="hidden" name="item" value={item.id ?? ''} />
          <input type="hidden" name="done" value={item.done ? 'no' : 'yes'} />
          <button className="button secondary">{item.done ? 'Mark not done' : 'Mark done'}</button>
        </form>}
      </div>
    </div>
  </li>;
}

export default async function ProjectWorkflowPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string }>;
}) {
  const [{ id }, { notice }] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const { db, owner } = await requireMember();
  const today = londonToday();
  const projectResult = await db.from('studio_projects')
    .select('id,title,client_name,project_type,workflow_key,current_stage,brief_summary,description,source_brief,rooms,budget,budget_label,target_date,location')
    .eq('id', id).maybeSingle();
  if (projectResult.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">The workflow database update has not been applied to this project yet. Apply migration 20261229090000_project_workflow_billing.sql.</p></Shell>;
  }
  if (!projectResult.data) notFound();
  const project = projectResult.data as ProjectRow;
  const workflowKey = effectiveWorkflowKey(project);
  await ensureProjectWorkflow(db, project);
  await syncProjectWorkflow(db, project.id);

  const [tracksResult, stagesResult, itemsResult, contractsResult, runsResult, scopeResult, siteResult, designResult, clientRequestsResult, proposalsResult] = await Promise.all([
    db.from('studio_project_tracks').select('id,template_key,label,kind,status,position').eq('project_id', id),
    db.from('studio_project_stages').select('id,track_id,sequence,stage_key,title,summary,status,billing_group').eq('project_id', id).order('sequence'),
    db.from('studio_project_stage_items').select('id,stage_id,sequence,item_key,title,client_label,completion,done').eq('project_id', id).order('sequence'),
    db.from('studio_contract_revisions')
      .select('id,version,title,body,client_email,status,scope_rooms,scope_deliverables,scope_exclusions,revision_allowance,fee_schedule,created_at')
      .eq('project_id', id).order('version', { ascending: false }),
    db.from('studio_stage_billing_runs')
      .select('id,group_key,label,amount_pence,due_on,invoice_id,email_status,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }),
    db.from('studio_scope_requests')
      .select('id,request_text,disposition,reason,further_payment_pence,invoice_id,email_status,status,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).limit(20),
    db.from('studio_project_site_profile').select('floor_area_sqm,special_considerations,planning_status,building_regs_status').eq('project_id', id).maybeSingle(),
    db.from('studio_project_design_inputs').select('jurisdiction,building_type').eq('project_id', id).maybeSingle(),
    db.rpc('studio_project_client_requests', { p_project: id }),
    db.from('studio_out_of_scope_proposals')
      .select('id,source,sender_email,source_ref,request_text,reason,covers,exclusions,contract_title,contract_body,bill_lines,suggested_fee_pence,fee_pence,fee_basis,status,invoice_id,email_status,approved_at,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).limit(20)
  ]);
  if (tracksResult.error || stagesResult.error || itemsResult.error || contractsResult.error || runsResult.error
    || scopeResult.error || siteResult.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">The workflow records could not be loaded. Apply the latest database migration and refresh.</p></Shell>;
  }

  const tracks = ((tracksResult.data ?? []) as TrackRow[])
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'primary' ? -1 : 1));
  const stages = (stagesResult.data ?? []) as StageRow[];
  const items = (itemsResult.data ?? []) as ItemRow[];
  const trackViews = tracks.map((track) => trackView(track, stages, items));
  const primary = trackViews.find((track) => track.kind === 'primary') ?? null;
  const addon = trackViews.find((track) => track.kind === 'addon') ?? null;
  const primaryProgress = workflowProgress(primary);
  const addonProgress = workflowProgress(addon);
  const contracts = (contractsResult.data ?? []) as ContractRow[];
  const latestContract = contracts[0] ?? null;
  const runs = (runsResult.data ?? []) as RunRow[];
  const scopeRequests = (scopeResult.data ?? []) as ScopeRow[];
  const site = (siteResult.data as SiteRow | null) ?? null;
  const design = (designResult.data ?? null) as { jurisdiction: string; building_type: 'new-home' | 'existing' | 'commercial' } | null;
  const clientRequests = clientRequestsResult.error ? [] : ((clientRequestsResult.data ?? []) as ClientRequestRow[]);
  const proposalsUnavailable = Boolean(proposalsResult.error);
  const proposals = proposalsUnavailable ? [] : ((proposalsResult.data ?? []) as ProposalRow[]);
  const draftProposals = proposals.filter((proposal) => proposal.status === 'draft');
  const approvedProposals = proposals.filter((proposal) => proposal.status === 'approved');
  const agreedScope = await loadProjectScope(db, id);

  const invoiceIds = [...new Set([...runs, ...scopeRequests, ...proposals].map((row) => row.invoice_id).filter((value): value is string => Boolean(value)))];
  const invoiceResult = invoiceIds.length
    ? await db.rpc('studio_project_billing_status', { p_project: id })
    : { data: [], error: null };
  const invoices = new Map(((invoiceResult.data ?? []) as InvoiceRow[]).map((invoice) => [invoice.invoice_id, invoice]));

  const workflowKeysInUse = [...new Set(trackViews.map((track) => track.template_key))] as WorkflowKey[];
  const groups = billingGroupsFor(workflowKeysInUse.length ? workflowKeysInUse : [workflowKey]);
  const template = workflowTemplate(workflowKey);
  const latestAgreed = contracts.find((contract) => contract.status === 'agreed') ?? null;
  const feeByGroup = new Map((latestContract?.fee_schedule ?? []).map((fee) => [fee.group_key, fee]));
  const draft = plainBriefDraft({
    title: project.title, workflow: workflowKey, clientName: project.client_name, location: project.location,
    rooms: project.rooms ?? [], floorAreaSqm: site?.floor_area_sqm ? Number(site.floor_area_sqm) : null,
    budget: project.budget, budgetLabel: project.budget_label, targetDate: project.target_date,
    sourceBrief: project.source_brief, description: project.description,
    specialConsiderations: site?.special_considerations ?? []
  });
  const checks = projectCheckSuggestions({
    workflow: workflowKey, buildingType: design?.building_type ?? null, jurisdiction: design?.jurisdiction ?? null,
    floorAreaSqm: site?.floor_area_sqm ? Number(site.floor_area_sqm) : null,
    specialConsiderations: site?.special_considerations ?? []
  });
  const canAddPm = workflowKey !== 'project_management' && !addon;

  return <Shell active="projects" owner={owner}>
    <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
    <header className="page-heading">
      <div><p className="eyebrow">Project workflow and billing</p><h1>{project.title}<span className="period" aria-hidden="true" /></h1>
        <p>Research-based stages, automatic progress, contract revisions, plain-English brief and scope checks.</p></div>
      <div className="project-buttons">
        <Link className="button secondary" href={`/projects/${id}`}>Project overview</Link>
        <Link className="button secondary" href={`/projects/${id}/client-viewer`}>Client viewer</Link>
        <Link className="button secondary" href={`/finance?project=${id}`}>Finance for this project</Link>
        <Link className="button secondary" href={`/sourcing?project=${id}`}>Procurement and orders</Link>
        <Link className="button secondary" href={`/projects/${id}/design-context`}>Design data and area</Link>
        <Link className="button secondary" href={`/projects/${id}#documents`}>Documents</Link>
      </div>
    </header>
    {notice && notices[notice] && <p className="notice" role={notice.endsWith('invalid') || notice === 'scope-fee-required' || notice === 'contract-owner' ? 'alert' : 'status'}>{notices[notice]}</p>}

    <section className="panel" aria-labelledby="workflow-stages">
      <div className="panel-heading">
        <div><p className="eyebrow">{primary?.label ?? template.shortLabel}</p><h2 id="workflow-stages">Stages and milestones</h2></div>
        <form action={syncWorkflow}><input type="hidden" name="project" value={id} /><button className="button secondary">Check progress now</button></form>
      </div>
      <p>Stages move on automatically when every milestone in the current stage is done. Milestones marked with a record update from drawings, decisions, orders, snags or sign-off. Manual milestones need a studio confirmation.</p>
      {primary && <p><strong>Current stage:</strong> {primaryProgress.stage?.title ?? 'Not started'}
        {primaryProgress.total > 0 ? ` (stage ${primaryProgress.position} of ${primaryProgress.total})` : ''}.
        {primaryProgress.nextStage ? ` Next: ${primaryProgress.nextStage.title}.` : primaryProgress.allComplete ? ' All primary stages are complete.' : ''}</p>}
      <ol className="enquiry-list">
        {primary?.stages.map((stage) => <li key={stage.id}>
          <details open={stage.status === 'active'}>
            <summary><strong>{stage.title}</strong> · <span className="status" data-status={stage.status === 'complete' ? 'done' : stage.status === 'active' ? 'review' : undefined}>{statusLabels[stage.status]}</span></summary>
            <p>{stage.summary}</p>
            <ul>{stage.items.map((entry) => <StageItemRow key={entry.id} project={id} stageStatus={stage.status} item={entry} />)}</ul>
          </details>
        </li>)}
      </ol>
      {addon && <>
        <h3>{addon.label}</h3>
        <p><strong>Current add-on stage:</strong> {addonProgress.stage?.title ?? 'Not started'}
          {addonProgress.total ? ` (stage ${addonProgress.position} of ${addonProgress.total})` : ''}.
          {addonProgress.nextStage ? ` Next: ${addonProgress.nextStage.title}.` : addonProgress.allComplete ? ' All add-on stages are complete.' : ''}</p>
        <ol className="enquiry-list">
          {addon.stages.map((stage) => <li key={stage.id}>
            <details open={stage.status === 'active'}>
              <summary><strong>{stage.title}</strong> · <span className="status" data-status={stage.status === 'complete' ? 'done' : stage.status === 'active' ? 'review' : undefined}>{statusLabels[stage.status]}</span></summary>
              <p>{stage.summary}</p>
              <ul>{stage.items.map((entry) => <StageItemRow key={entry.id} project={id} stageStatus={stage.status} item={entry} />)}</ul>
            </details>
          </li>)}
        </ol>
      </>}
      {canAddPm && <form action={addProjectManagement}>
        <input type="hidden" name="project" value={id} />
        <button className="button secondary">Add project management add-on stages</button>
      </form>}
    </section>

    <section className="panel" aria-labelledby="stage-billing">
      <div className="panel-heading"><div><p className="eyebrow">Automatic billing</p><h2 id="stage-billing">Stage bills and payment tracking</h2></div>
        <span className="status">{runs.length} {runs.length === 1 ? 'bill' : 'bills'}</span></div>
      <p>Each billing group in the latest agreed contract issues one invoice when all its stages are complete. One email is queued to the client. Record payment in Finance to update the paid state.</p>
      {runs.length ? <ul className="enquiry-list">{runs.map((run) => {
        const invoice = run.invoice_id ? invoices.get(run.invoice_id) : undefined;
        const state = billingState(invoice, today);
        return <li key={run.id} className="enquiry-row">
          <div><strong>{run.label}</strong><small>{formatIncomePounds(run.amount_pence)} · due {run.due_on ?? 'on issue'}{invoice?.reference ? ` · ${invoice.reference}` : ''}</small></div>
          <div><small>Payment</small><strong><span className="status" data-status={state.tone}>{state.label}</span></strong></div>
          <div><small>Client email</small><strong>{emailLabels[run.email_status] ?? run.email_status}</strong></div>
          {invoice && <div><Link className="text-link" href={`/finance?project=${id}#income-${invoice.invoice_id}`}>Open in Finance</Link></div>}
        </li>;
      })}</ul> : <p className="empty">No stage bills yet. Complete an agreed billing group to issue the first bill.</p>}
      {!latestAgreed && <p className="project-warning">No contract revision is marked agreed, so stage billing is waiting. Save an agreed contract revision with a fee schedule below.</p>}
    </section>

    <section className="panel" aria-labelledby="contract-drafts">
      <div className="panel-heading"><div><p className="eyebrow">Contract</p><h2 id="contract-drafts">Contract drafts and revisions</h2></div>
        <span className="status">{latestContract ? `Latest v${latestContract.version} · ${latestContract.status}` : 'No contract yet'}</span></div>
      <p>Every revision is available to the desk and to the client on their project page. The latest revision shows first. Marking an agreed revision needs a studio owner.</p>
      {latestContract && <article>
        <h3>v{latestContract.version} · {latestContract.title}</h3>
        <p className="muted">{latestContract.status === 'agreed' ? 'Agreed' : 'Draft'} · saved {latestContract.created_at.slice(0, 10)}
          {latestContract.client_email ? ` · client email ${latestContract.client_email}` : ' · no client email on this revision'}</p>
        <p className="prose" style={{ whiteSpace: 'pre-wrap' }}>{latestContract.body}</p>
        <p><strong>Scope:</strong> rooms: {latestContract.scope_rooms.join(', ') || 'none'} · deliverables: {latestContract.scope_deliverables.join(', ') || 'none'} · exclusions: {latestContract.scope_exclusions.join(', ') || 'none'} · revision rounds: {latestContract.revision_allowance}</p>
        {latestContract.fee_schedule.length > 0 && <ul>{latestContract.fee_schedule.map((fee) => <li key={fee.group_key}>{fee.label}: {formatIncomePounds(fee.amount_pence)} · payment due {fee.due_days} days after issue</li>)}</ul>}
      </article>}
      {contracts.length > 1 && <details>
        <summary>Earlier revisions ({contracts.length - 1})</summary>
        <ul className="enquiry-list">{contracts.slice(1).map((contract) => <li key={contract.id}>
          <strong>v{contract.version} · {contract.title}</strong> · {contract.status} · {contract.created_at.slice(0, 10)}
          <details><summary>Read v{contract.version}</summary><p className="prose" style={{ whiteSpace: 'pre-wrap' }}>{contract.body}</p></details>
        </li>)}</ul>
      </details>}

      <details className="project-source" open={!latestContract}>
        <summary>Save a new contract revision</summary>
        <form action={saveContract} className="stack">
          <input type="hidden" name="project" value={id} />
          <div className="form-grid">
            <label>Title<input name="title" required maxLength={160} defaultValue={latestContract ? `${latestContract.title}` : `${project.title} design contract`} /></label>
            <label>Status<select name="status" defaultValue="draft">
              <option value="draft">Draft</option>
              <option value="agreed" disabled={!owner}>Agreed (studio owner only)</option>
            </select></label>
            <label>Client email for bills<input name="client_email" type="email" maxLength={254} defaultValue={latestContract?.client_email ?? ''} placeholder="client@example.com" /></label>
            <label>Included revision rounds<input name="revision_allowance" type="number" min={0} max={100} defaultValue={latestContract?.revision_allowance ?? 2} /></label>
          </div>
          <label>Contract text<textarea name="body" required rows={8} maxLength={20000} defaultValue={latestContract?.body ?? ''}
            placeholder="Parties, services, deliverables, exclusions, approvals, fees, payment terms and revision limits." /></label>
          <p className="muted">Use plain English. Include who approves each stage, what is excluded, the fee for each billing group, and the payment terms.</p>
          <div className="form-grid">
            <label>Rooms in scope (comma separated)<input name="scope_rooms" maxLength={3000} defaultValue={latestContract?.scope_rooms.join(', ') ?? ''} placeholder="Kitchen, Utility" /></label>
            <label>Deliverables in scope (comma separated)<input name="scope_deliverables" maxLength={3000} defaultValue={latestContract?.scope_deliverables.join(', ') ?? ''} placeholder="Layout drawings, Lighting plan" /></label>
            <label>Exclusions (comma separated)<input name="scope_exclusions" maxLength={3000} defaultValue={latestContract?.scope_exclusions.join(', ') ?? ''} placeholder="Structural work, Planning application" /></label>
          </div>
          <fieldset>
            <legend>Billing groups and fees</legend>
            <p className="muted">Enter the agreed fee for each group of stages. Leave a group empty if it is not billed. A bill is issued when every stage in that group is complete.</p>
            {groups.map((group) => {
              const fee = feeByGroup.get(group.key);
              return <div key={group.key} className="form-grid">
                <div><strong>{group.label}</strong><br /><small>{group.workflowLabel} · stages: {group.stages.join(', ')}</small></div>
                <label>Fee (£)<input name={`amount-${group.key}`} inputMode="decimal" maxLength={20} defaultValue={fee ? (fee.amount_pence / 100).toFixed(2) : ''} placeholder="Leave empty if not billed" /></label>
                <label>Due after issue (days)<input name={`due-${group.key}`} type="number" min={0} max={365} defaultValue={fee?.due_days ?? 14} /></label>
              </div>;
            })}
          </fieldset>
          <button className="button">Save new contract revision</button>
        </form>
      </details>
    </section>

    <section className="panel" aria-labelledby="scope-check">
      <div className="panel-heading"><div><p className="eyebrow">Scope control</p><h2 id="scope-check">New client request and scope check</h2></div></div>
      <p>Describe a new client task. The system compares it with the agreed contract scope. If it is outside scope, it raises a further-payment invoice and queues a client email with the reason.</p>
      {clientRequests.length > 0 && <>
        <h3>Client change requests</h3>
        <p className="muted">Open requests sent from the client project page are checked against the agreed scope automatically. Enter a fee and request further payment in one step.</p>
        <ul className="enquiry-list">{clientRequests.map((request) => {
          const check = assessClientTaskScope({ requestText: request.request_text }, agreedScope);
          return <li key={request.request_id}>
            <div className="enquiry-row">
              <div><strong>{request.request_text}</strong><small>Client request · {request.status} · {request.requested_at.slice(0, 10)}</small></div>
              <div><small>Scope check</small><strong><span className="status" data-status={check.disposition === 'in_scope' ? 'done' : check.disposition === 'out_of_scope' ? 'review' : undefined}>
                {check.disposition === 'out_of_scope' ? 'Outside agreed scope' : check.disposition === 'in_scope' ? 'Inside agreed scope' : 'Needs review'}
              </span></strong></div>
            </div>
            <small>{check.reason}</small>
            {check.disposition === 'out_of_scope' && <>
              <form action={billClientVariation} className="form-grid">
                <input type="hidden" name="project" value={id} />
                <input type="hidden" name="variation" value={request.request_id} />
                <label>Additional fee (£)<input name="fee" inputMode="decimal" required maxLength={20} placeholder="450.00" /></label>
                <button className="button secondary">Request further payment</button>
              </form>
              {draftProposals.some((proposal) => proposal.source === 'client' && proposal.source_ref === request.request_id)
                ? <small><a className="text-link" href="#out-of-scope">Draft agreement and bill ready below</a></small>
                : <form action={draftOutOfScopeFromClientRequest}>
                  <input type="hidden" name="project" value={id} />
                  <input type="hidden" name="variation" value={request.request_id} />
                  <button className="button secondary">Draft agreement and bill with suggested fee</button>
                </form>}
            </>}
          </li>;
        })}</ul>
      </>}
      <details className="project-source" open={!scopeRequests.length && !clientRequests.length}>
        <summary>Check a new client request</summary>
        <form action={checkClientTask} className="stack">
          <input type="hidden" name="project" value={id} />
          <label>Client request<textarea name="request_text" required rows={3} maxLength={1200} placeholder="For example: also redesign the dining room and add a new kitchen extension." /></label>
          <div className="form-grid">
            <label>Rooms requested (optional, comma separated)<input name="rooms" maxLength={400} /></label>
            <label>Deliverables requested (optional, comma separated)<input name="deliverables" maxLength={400} /></label>
            <label>Additional fee if out of scope (£)<input name="fee" inputMode="decimal" maxLength={20} placeholder="450.00" /></label>
            <label>Revision rounds already used<input name="revisions_used" type="number" min={0} max={100} defaultValue={0} /></label>
          </div>
          <button className="button secondary">Check request</button>
        </form>
      </details>
      {scopeRequests.length > 0 && <ul className="enquiry-list">{scopeRequests.map((request) => {
        const invoice = request.invoice_id ? invoices.get(request.invoice_id) : undefined;
        const state = billingState(invoice, today);
        return <li key={request.id}>
          <div className="enquiry-row">
            <div><strong>{request.disposition === 'out_of_scope' ? 'Out of scope' : request.disposition === 'in_scope' ? 'In scope' : 'Needs review'}</strong><small>{request.request_text}</small></div>
            <div><small>Reason</small><span>{request.reason}</span></div>
            <div><small>Extra fee</small><strong>{request.further_payment_pence ? formatIncomePounds(request.further_payment_pence) : '—'}</strong></div>
            <div><small>Payment</small><strong><span className="status" data-status={state.tone}>{invoice ? `${state.label}${invoice.reference ? ` · ${invoice.reference}` : ''}` : request.status === 'amount_required' ? 'Fee needed' : '—'}</span></strong></div>
          </div>
          {request.disposition === 'out_of_scope' && <small>Email: {emailLabels[request.email_status] ?? request.email_status}{invoice && <> · <Link className="text-link" href={`/finance?project=${id}#income-${invoice.invoice_id}`}>Open in Finance</Link></>}</small>}
        </li>;
      })}</ul>}
    </section>

    <section className="panel" id="out-of-scope" aria-labelledby="out-of-scope-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">Out-of-scope requests</p><h2 id="out-of-scope-heading">Separate agreements, bills and inline preview</h2></div>
        <span className="status">{draftProposals.length} {draftProposals.length === 1 ? 'draft' : 'drafts'} · {approvedProposals.length} approved</span>
      </div>
      <p>When a client emails a request outside the agreed scope, Desk drafts a separate additional-works agreement, suggests the fee and prepares the bill. Edit the agreement, fee or bill wording, preview the bill inline, then approve and send in one click. The agreement and invoice then appear on the client&apos;s project page.</p>
      {proposalsUnavailable
        ? <p role="alert" className="notice">Out-of-scope drafts are unavailable. Apply migration 20261230180000_out_of_scope_proposals.sql and refresh.</p>
        : <>
          {draftProposals.length === 0 && approvedProposals.length === 0 && <p className="empty">No out-of-scope drafts yet. A client email or client change request outside the agreed scope drafts one automatically, or use the form below.</p>}
          {draftProposals.map((proposal) => {
            const billDescription = proposal.bill_lines?.[0]?.description ?? `Additional fee - ${proposal.contract_title}`;
            return <article key={proposal.id} className="panel" aria-labelledby={`proposal-${proposal.id}`}>
              <div className="enquiry-row">
                <div>
                  <p className="eyebrow">{sourceLabels[proposal.source] ?? proposal.source}{proposal.sender_email ? ` · ${proposal.sender_email}` : ''} · received {proposal.created_at.slice(0, 10)}</p>
                  <h3 id={`proposal-${proposal.id}`}>{proposal.contract_title}</h3>
                  <small>Client request: {proposal.request_text}</small>
                </div>
                <span className="status" data-status="review">Draft · not sent</span>
              </div>
              <p><strong>Why it is out of scope:</strong> {proposal.reason}</p>
              {proposal.suggested_fee_pence != null && <p className="muted">Suggested fee {formatIncomePounds(proposal.suggested_fee_pence)}. {proposal.fee_basis}</p>}
              <div className="form-grid">
                <details open>
                  <summary>Edit the agreement, fee and bill wording</summary>
                  <form action={saveOutOfScope} className="stack">
                    <input type="hidden" name="project" value={id} />
                    <input type="hidden" name="proposal" value={proposal.id} />
                    <input type="hidden" name="request_text" value={proposal.request_text} />
                    <label>Why it is out of scope<textarea name="reason" required rows={2} maxLength={1000} defaultValue={proposal.reason} /></label>
                    <label>Agreement title<input name="contract_title" required maxLength={160} defaultValue={proposal.contract_title} /></label>
                    <label>What the agreement covers (one per line)<textarea name="covers" rows={3} maxLength={3000} defaultValue={proposal.covers.join('\n')} /></label>
                    <label>Exclusions (one per line)<textarea name="exclusions" rows={2} maxLength={3000} defaultValue={proposal.exclusions.join('\n')} /></label>
                    <label>Agreement text<textarea name="contract_body" required rows={12} maxLength={6000} defaultValue={proposal.contract_body} /></label>
                    <div className="form-grid">
                      <label>Additional fee (£)<input name="fee" inputMode="decimal" required maxLength={20} defaultValue={proposal.fee_pence != null ? (proposal.fee_pence / 100).toFixed(2) : ''} /></label>
                      <label>Bill line description<input name="bill_description" required maxLength={200} defaultValue={billDescription} /></label>
                    </div>
                    <p className="muted">The bill line amount always matches the additional fee. Saving refreshes the inline preview.</p>
                    <button className="button secondary">Save draft changes</button>
                  </form>
                </details>
                <div>
                  <h4>Inline bill preview</h4>
                  <iframe title={`Draft bill preview for ${proposal.contract_title}`} src={`/projects/${id}/out-of-scope/${proposal.id}/preview`}
                    style={{ width: '100%', height: 540, border: '1px solid #d8d3ca', borderRadius: 6, background: '#fff' }} />
                  <p className="muted">Shown inline on this page. Save changes to refresh the preview. Nothing is sent until you approve.</p>
                </div>
              </div>
              {owner
                ? <form action={approveOutOfScope}>
                  <input type="hidden" name="project" value={id} />
                  <input type="hidden" name="proposal" value={proposal.id} />
                  <button className="button">Approve and send in one click</button>
                </form>
                : <p className="muted">Only a studio owner can approve and send this agreement.</p>}
            </article>;
          })}
          {approvedProposals.length > 0 && <>
            <h3>Approved agreements and invoices</h3>
            <ul className="enquiry-list">{approvedProposals.map((proposal) => {
              const invoice = proposal.invoice_id ? invoices.get(proposal.invoice_id) : undefined;
              return <li key={proposal.id}>
                <div className="enquiry-row">
                  <div><strong>{proposal.contract_title}</strong><small>{sourceLabels[proposal.source] ?? proposal.source} · approved {proposal.approved_at ? proposal.approved_at.slice(0, 10) : ''}</small></div>
                  <div><small>Additional fee</small><strong>{proposal.fee_pence != null ? formatIncomePounds(proposal.fee_pence) : '—'}</strong></div>
                  <div><small>Invoice</small><strong>{invoice ? `${invoice.reference ?? 'Invoice'} · ${billingState(invoice, today).label}` : '—'}</strong></div>
                  <div><small>Client email</small><strong>{proposalEmailLabels[proposal.email_status] ?? proposal.email_status}</strong></div>
                </div>
                <small>{proposal.reason}</small>
                <details>
                  <summary>Read the agreement and preview the invoice</summary>
                  <p className="prose" style={{ whiteSpace: 'pre-wrap' }}>{proposal.contract_body}</p>
                  <iframe title={`Invoice preview for ${proposal.contract_title}`} src={`/projects/${id}/out-of-scope/${proposal.id}/preview`}
                    style={{ width: '100%', height: 540, border: '1px solid #d8d3ca', borderRadius: 6, background: '#fff' }} />
                </details>
                <p className="ix-links">
                  {invoice && <Link className="text-link" href={`/finance?project=${id}#income-${invoice.invoice_id}`}>Open {invoice.reference ?? 'invoice'} in Finance</Link>}
                  <Link className="text-link" href={`/projects/${id}/client-viewer`}>Open in Client Viewer</Link>
                  <a className="text-link" href="#out-of-scope">Back to drafts</a>
                </p>
              </li>;
            })}</ul>
          </>}
        </>}
      <details className="project-source" open={!draftProposals.length && !approvedProposals.length && !proposalsUnavailable}>
        <summary>Start a draft from a new client request</summary>
        <form action={draftOutOfScopeManual} className="stack">
          <input type="hidden" name="project" value={id} />
          <label>Client request<textarea name="request_text" required rows={3} maxLength={1200} placeholder="For example: also redesign the dining room and add a new kitchen extension." /></label>
          <div className="form-grid">
            <label>Rooms requested (optional, comma separated)<input name="rooms" maxLength={400} /></label>
            <label>Deliverables requested (optional, comma separated)<input name="deliverables" maxLength={400} /></label>
            <label>Revision rounds already used<input name="revisions_used" type="number" min={0} max={100} defaultValue={0} /></label>
          </div>
          <button className="button secondary">Draft agreement and bill with suggested fee</button>
        </form>
        <p className="muted">If the request is inside the agreed scope, no draft is made. If it is outside, Desk writes the agreement and bill using the agreed fee schedule or studio rates.</p>
      </details>
    </section>

    <section className="panel" aria-labelledby="plain-brief">
      <div className="panel-heading"><div><p className="eyebrow">Brief</p><h2 id="plain-brief">Brief in plain English</h2></div>
        <span className="status">{project.brief_summary ? 'Saved summary' : 'Suggested draft'}</span></div>
      <p>{project.brief_summary ? 'This summary is shown to the client on their project page.' : 'No summary is saved yet. This draft uses the current project details. Edit it and save to share it with the client.'}</p>
      <form action={saveBriefSummary} className="stack">
        <input type="hidden" name="project" value={id} />
        <label>Client-facing brief summary<textarea name="summary" rows={6} maxLength={2000} defaultValue={project.brief_summary ?? draft} /></label>
        <button className="button">Save brief summary</button>
      </form>
    </section>

    <section className="panel" aria-labelledby="site-checks">
      <div className="panel-heading"><div><p className="eyebrow">Area, considerations and documents</p><h2 id="site-checks">Site data and likely approvals</h2></div></div>
      <form action={saveSiteProfile} className="stack">
        <input type="hidden" name="project" value={id} />
        <div className="form-grid">
          <label>Floor area (m²)<input name="floor_area" type="number" min={1} step="0.1" defaultValue={site?.floor_area_sqm ?? ''} /></label>
          <label>Planning status<select name="planning" defaultValue={site?.planning_status ?? 'not_assessed'}>
            {Object.entries(planningLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Building regulations status<select name="building_regs" defaultValue={site?.building_regs_status ?? 'not_assessed'}>
            {Object.entries(planningLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
        </div>
        <label>Special considerations (one per line or comma separated)<textarea name="considerations" rows={3} maxLength={3000}
          defaultValue={(site?.special_considerations ?? []).join('\n')} placeholder="Listed building, conservation area, party wall, asbestos, structural work, access limits" /></label>
        <button className="button secondary">Save site data</button>
      </form>
      <p><Link className="text-link" href={`/projects/${id}/design-context`}>Area data, measurements and design evidence</Link> · <Link className="text-link" href={`/projects/${id}#documents`}>Issued documents register</Link> · <Link className="text-link" href={`/sourcing?project=${id}`}>Procurement and orders</Link></p>
      <h3>Document and approval prompts</h3>
      <p className="muted">These prompts follow the project type, legal area and recorded considerations. They help the studio check what may be needed. They are not legal or planning advice.</p>
      <ul className="enquiry-list">{checks.map((check) => <li key={check.key}>
        <strong>{check.title}</strong><br /><small>{check.detail}</small>
      </li>)}</ul>
      {design && <p className="muted">Recorded building type: {design.building_type}. Legal area: {design.jurisdiction}.</p>}
    </section>
  </Shell>;
}
