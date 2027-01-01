import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { specificationView, type MaterialView, type PackView } from '../../../../lib/specification-view';
import { isEnquiryId } from '../../../../lib/studio';
import { Shell } from '../../../shell';
import {
  approveSpecPackAction, archiveSpecPackAction, deleteMaterialAction, generateSpecPackAction,
  saveMaterialAction, updateSpecSectionAction
} from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  generated: { text: 'Specification draft generated. Check every section, source and to-confirm item before approval.' },
  'section-saved': { text: 'Specification section saved.' },
  approved: { text: 'Specification pack approved. Earlier approved packs for this project are now archived.' },
  archived: { text: 'Specification pack archived. It is kept as a read-only record.' },
  'material-saved': { text: 'Material record saved.' },
  'material-deleted': { text: 'Material record deleted.' },
  'approval-blocked': { text: 'Approval blocked. The draft needs at least one approved material, the project source, and every unresolved item labelled to confirm.', error: true },
  invalid: { text: 'Check the project, pack, section, material fields, rating sources and confirmation before trying again.', error: true },
  denied: { text: 'Only the studio owner can generate, edit, approve, archive or change materials.', error: true },
  failed: { text: 'The specification action did not complete. Nothing was sent to the client. Try again.', error: true }
};

const approvalOptions: { value: string; label: string }[] = [
  { value: 'pending', label: 'Pending approval' },
  { value: 'approved', label: 'Approved - may enter a specification pack' },
  { value: 'archived', label: 'Archived' }
];

function when(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London'
  }).format(date);
}

function MaterialFields({ material, scope }: { material?: MaterialView; scope: string }) {
  return <>
    <input type="hidden" name="material_project" value={scope} />
    {material && <input type="hidden" name="material" value={material.id} />}
    <div className="form-grid">
      <label>Material name<input name="name" maxLength={160} required defaultValue={material?.name ?? ''} /></label>
      <label>Approval state<select name="approval_state" defaultValue={material?.approvalState ?? 'pending'} required>
        {approvalOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select></label>
      <label>Supplier<input name="supplier" maxLength={120} defaultValue={material?.supplier ?? ''} /></label>
      <label>Product code<input name="code" maxLength={120} defaultValue={material?.code ?? ''} /></label>
      <label>Finish<input name="finish" maxLength={160} defaultValue={material?.finish ?? ''} /></label>
      <label>Source link<input name="source_url" type="url" maxLength={2048} placeholder="https://" defaultValue={material?.sourceUrl ?? ''} /></label>
      <label>Fire rating<input name="fire_rating" maxLength={80} defaultValue={material?.fireRating ?? ''} /></label>
      <label>Fire rating source<input name="fire_source" maxLength={300} defaultValue={material?.fireSource ?? ''} /></label>
      <label>Slip rating<input name="slip_rating" maxLength={80} defaultValue={material?.slipRating ?? ''} /></label>
      <label>Slip rating source<input name="slip_source" maxLength={300} defaultValue={material?.slipSource ?? ''} /></label>
    </div>
    <label>Care notes<textarea name="care_notes" rows={2} maxLength={2000} defaultValue={material?.careNotes ?? ''} /></label>
    <label>Installation notes<textarea name="installation_notes" rows={2} maxLength={2000} defaultValue={material?.installationNotes ?? ''} /></label>
    <p className="muted">A fire or slip rating needs its source. Only approved material records enter a specification pack; missing details stay to confirm.</p>
  </>;
}

function PackPanel({ pack, project, owner }: { pack: PackView; project: string; owner: boolean }) {
  const payload = pack.payload;
  const statusClass = pack.status === 'approved' ? 'Approved' : pack.status === 'draft' ? 'Draft' : 'Archived';
  return <article id={`spec-pack-${pack.id}`} className="panel integration stack">
    <div className="panel-heading">
      <div><p className="eyebrow">Specification · Version {pack.version}</p>
        <h3>{pack.statusLabel}</h3></div>
      <span className="status">{statusClass}</span>
    </div>
    <p className="muted">Created {when(pack.createdAt)}{pack.approvedAt ? ` · Approved ${when(pack.approvedAt)}` : ''}</p>
    {!payload && <p className="notice" role="alert">This pack payload is missing or could not be read. It cannot be edited, approved or exported.</p>}
    {payload && <>
      <p className="muted">{payload.projectTitle} · {payload.revisionLabel} · generated {when(payload.generatedAt)}</p>
      <p><a className="text-link" href={pack.pdfHref} target="_blank" rel="noreferrer">Download {pack.status === 'draft' ? 'draft' : 'stamped'} PDF</a></p>
      {pack.approvalProblems.length > 0 && <div className="notice" role="status">
        <strong>Before approval:</strong>
        <ul>{pack.approvalProblems.map((problem, index) => <li key={`${problem}-${index}`}>{problem}</li>)}</ul>
      </div>}
      <div className="stack">{payload.sections.map((section) => <section key={section.key} className="panel integration stack" aria-label={section.title}>
        <h4>{section.title}</h4>
        {owner && pack.editable
          ? <form action={updateSpecSectionAction} className="stack">
            <input type="hidden" name="project" value={project} />
            <input type="hidden" name="pack" value={pack.id} />
            <input type="hidden" name="key" value={section.key} />
            <label>Section text<textarea name="body" rows={6} maxLength={12000} required defaultValue={section.body} /></label>
            <div><button className="button secondary">Save section</button></div>
          </form>
          : <p style={{ whiteSpace: 'pre-wrap' }}>{section.body}</p>}
      </section>)}</div>
      {payload.materials.length > 0 && <section className="stack" aria-label="Specification materials schedule">
        <h4>Materials schedule · {payload.materials.length}</h4>
        <ul>{payload.materials.map((material, index) => <li key={`${material.name}-${index}`}>
          <strong>{material.name}</strong>{material.supplier ? ` · ${material.supplier}` : ' · supplier to confirm'}
          {material.code ? ` · ${material.code}` : ' · product code to confirm'}
          {material.finish ? ` · ${material.finish}` : ' · finish to confirm'}
          {' · '}Fire: {material.fireRating && material.fireSource ? `${material.fireRating} (${material.fireSource})` : 'to confirm'}
          {' · '}Slip: {material.slipRating && material.slipSource ? `${material.slipRating} (${material.slipSource})` : 'to confirm'}
        </li>)}</ul>
      </section>}
      <section className="stack" aria-label="Specification sources">
        <h4>Sources used · {payload.sources.length}</h4>
        {payload.sources.length === 0 ? <p className="muted">No sources recorded.</p>
          : <ul>{payload.sources.map((source, index) => <li key={`${source.kind}-${source.id}-${index}`}><span className="status">{source.kind}</span> {source.label}</li>)}</ul>}
      </section>
      {pack.status === 'draft' && owner && <div className="review-actions">
        <form action={approveSpecPackAction}>
          <input type="hidden" name="project" value={project} />
          <input type="hidden" name="pack" value={pack.id} />
          <button className="button">Approve specification</button>
        </form>
        <details>
          <summary>Archive draft</summary>
          <form action={archiveSpecPackAction} className="stack">
            <input type="hidden" name="project" value={project} />
            <input type="hidden" name="pack" value={pack.id} />
            <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I understand this draft will be kept read-only and cannot be approved afterwards.</label>
            <button className="button secondary">Archive draft</button>
          </form>
        </details>
      </div>}
      {pack.status === 'approved' && owner && <details>
        <summary>Archive approved pack</summary>
        <form action={archiveSpecPackAction} className="stack">
          <input type="hidden" name="project" value={project} />
          <input type="hidden" name="pack" value={pack.id} />
          <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I understand this approved pack will be kept read-only and no pack will be approved for this project until another draft is approved.</label>
          <button className="button secondary">Archive approved pack</button>
        </form>
      </details>}
    </>}
  </article>;
}

export default async function ProjectSpecification({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { db, owner } = await requireMember();
  const [{ id }, { notice }] = await Promise.all([params, searchParams]);
  if (!isEnquiryId(id)) notFound();
  const [project, materials, packs] = await Promise.all([
    db.from('studio_projects').select('id,title').eq('id', id).maybeSingle(),
    db.from('studio_materials').select('*').or(`project_id.eq.${id},project_id.is.null`).order('name').limit(200),
    db.from('studio_spec_packs')
      .select('id,project_id,version,status,payload,sources,created_at,approved_at,updated_at,superseded_at')
      .eq('project_id', id).order('version', { ascending: false }).order('created_at', { ascending: false }).limit(50)
  ]);
  if (project.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">Specification records could not be loaded. Apply the specification migration and refresh.</p></Shell>;
  }
  if (!project.data) notFound();
  const materialsUnavailable = Boolean(materials.error);
  const packsUnavailable = Boolean(packs.error);
  const view = specificationView(packsUnavailable ? [] : packs.data ?? [], materialsUnavailable ? [] : materials.data ?? []);
  const message = notice ? notices[notice] : undefined;
  const ownedMaterials = view.materials.filter((material) => material.projectId === id);
  const sharedMaterials = view.materials.filter((material) => material.projectId === null);

  return <Shell active="projects" owner={owner}>
    <header className="page-heading">
      <div><p className="eyebrow">{project.data.title}</p><h1>Specification pack<span className="period" aria-hidden="true" /></h1>
        <p>Generate, edit and approve a specification from approved project and material data. Unknowns stay to confirm.</p></div>
      <Link className="button secondary" href={`/projects/${id}`}>Back to project</Link>
    </header>
    <p className="notice">Specification packs use approved project and material data. Unknowns stay to confirm. This is not a compliance certificate.</p>
    {message && <p className="notice" role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {(materialsUnavailable || packsUnavailable) && <p className="notice" role="alert">Some specification records could not be loaded. Apply the specification migration or refresh before approving or archiving.</p>}

    <section className="panel integration stack" aria-labelledby="spec-generate-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Drafts and approval</p><h2 id="spec-generate-title">Specification packs</h2></div>
        <span className="status">{view.approved ? `Approved v${view.approved.version}` : view.drafts.length ? 'Draft only' : 'None yet'}</span>
      </div>
      {owner ? <form action={generateSpecPackAction} className="stack">
        <input type="hidden" name="project" value={id} />
        <label className="checkbox"><input type="checkbox" name="useModel" value="yes" /> Use AI drafting for technical and installation text (optional)</label>
        <p className="muted">The deterministic builder always runs. It uses non-voided sourcing items, approved materials, verified measurements and any confirmed space review. A new draft leaves the approved pack in use.</p>
        <div><button className="button">Generate new draft</button></div>
      </form> : <p className="muted">Only the studio owner can generate, edit or approve a specification pack. Staff can read and export saved packs.</p>}
      {packsUnavailable ? <p className="empty">Specification packs are unavailable.</p>
        : view.counts.total === 0 ? <p className="empty">{owner
          ? 'No specification pack has been generated yet. Use Generate new draft when the project sources and materials are ready.'
          : 'The studio owner has not generated a specification pack for this project yet.'}</p>
          : <div className="stack">
            {view.approved && <PackPanel pack={view.approved} project={id} owner={owner} />}
            {view.drafts.map((pack) => <PackPanel key={pack.id} pack={pack} project={id} owner={owner} />)}
            {view.archived.length > 0 && <details>
              <summary>Archived or replaced packs · {view.archived.length}</summary>
              <div className="stack">{view.archived.map((pack) => <PackPanel key={pack.id} pack={pack} project={id} owner={owner} />)}</div>
            </details>}
          </div>}
    </section>

    <section className="panel integration stack" aria-labelledby="material-library-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Material library</p><h2 id="material-library-title">Approved materials</h2></div>
        <span className="status">{view.counts.materialsApproved} approved · {view.counts.materialsPending} pending</span>
      </div>
      <p>Only approved material records enter a pack. Fire and slip ratings need their source. Missing codes, finishes and ratings stay to confirm.</p>
      {materialsUnavailable && <p className="notice" role="alert">Material records could not be loaded.</p>}
      {!materialsUnavailable && view.materials.length === 0 && <p className="empty">No material records are saved for this project or the studio library yet.</p>}
      {ownedMaterials.length > 0 && <h3>Project materials</h3>}
      <div className="stack">{ownedMaterials.map((material) => <article key={material.id} className="panel integration stack">
        <div className="panel-heading">
          <div><p className="eyebrow">{material.supplier || 'Supplier to confirm'} · {material.code || 'Code to confirm'}</p><h3>{material.name}</h3></div>
          <span className="status">{material.statusLabel}</span>
        </div>
        <dl className="proposal-list">
          <div><dt>Finish</dt><dd>{material.finish || 'to confirm'}</dd></div>
          <div><dt>Fire rating</dt><dd>{material.fireRating ? `${material.fireRating}${material.fireSource ? ` (${material.fireSource})` : ' - source to confirm'}` : 'to confirm'}</dd></div>
          <div><dt>Slip rating</dt><dd>{material.slipRating ? `${material.slipRating}${material.slipSource ? ` (${material.slipSource})` : ' - source to confirm'}` : 'to confirm'}</dd></div>
          <div><dt>Care notes</dt><dd>{material.careNotes || 'to confirm'}</dd></div>
          <div><dt>Installation notes</dt><dd>{material.installationNotes || 'to confirm'}</dd></div>
          <div><dt>Source</dt><dd>{material.sourceUrl ? <a className="text-link" href={material.sourceUrl} target="_blank" rel="noreferrer">Open material source</a> : 'to confirm'}</dd></div>
        </dl>
        {owner && <div className="review-actions">
          {material.approvalState !== 'approved' && <form action={saveMaterialAction}>
            <input type="hidden" name="project" value={id} />
            <input type="hidden" name="material" value={material.id} />
            <input type="hidden" name="intent" value="status" />
            <input type="hidden" name="approval_state" value="approved" />
            <button className="button secondary">Approve material</button>
          </form>}
          {material.approvalState !== 'archived' && <form action={saveMaterialAction}>
            <input type="hidden" name="project" value={id} />
            <input type="hidden" name="material" value={material.id} />
            <input type="hidden" name="intent" value="status" />
            <input type="hidden" name="approval_state" value="archived" />
            <button className="button secondary">Archive material</button>
          </form>}
          <details><summary>Edit material</summary>
            <form action={saveMaterialAction} className="stack">
              <input type="hidden" name="project" value={id} />
              <MaterialFields material={material} scope={material.projectId ?? ''} />
              <div><button className="button secondary">Save material</button></div>
            </form>
          </details>
          <details><summary>Delete material</summary>
            <form action={deleteMaterialAction} className="stack">
              <input type="hidden" name="project" value={id} />
              <input type="hidden" name="material" value={material.id} />
              <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I understand this removes the material record from the library.</label>
              <button className="button secondary">Delete material</button>
            </form>
          </details>
        </div>}
      </article>)}</div>
      {sharedMaterials.length > 0 && <><h3>Studio-wide materials</h3>
        <div className="stack">{sharedMaterials.map((material) => <article key={material.id} className="panel integration stack">
          <div className="panel-heading">
            <div><p className="eyebrow">{material.supplier || 'Supplier to confirm'} · {material.code || 'Code to confirm'}</p><h3>{material.name}</h3></div>
            <span className="status">{material.statusLabel}</span>
          </div>
          <dl className="proposal-list">
            <div><dt>Finish</dt><dd>{material.finish || 'to confirm'}</dd></div>
            <div><dt>Fire rating</dt><dd>{material.fireRating ? `${material.fireRating}${material.fireSource ? ` (${material.fireSource})` : ' - source to confirm'}` : 'to confirm'}</dd></div>
            <div><dt>Slip rating</dt><dd>{material.slipRating ? `${material.slipRating}${material.slipSource ? ` (${material.slipSource})` : ' - source to confirm'}` : 'to confirm'}</dd></div>
            <div><dt>Care notes</dt><dd>{material.careNotes || 'to confirm'}</dd></div>
            <div><dt>Installation notes</dt><dd>{material.installationNotes || 'to confirm'}</dd></div>
            <div><dt>Source</dt><dd>{material.sourceUrl ? <a className="text-link" href={material.sourceUrl} target="_blank" rel="noreferrer">Open material source</a> : 'to confirm'}</dd></div>
          </dl>
          {owner && <div className="review-actions">
            {material.approvalState !== 'approved' && <form action={saveMaterialAction}>
              <input type="hidden" name="project" value={id} />
              <input type="hidden" name="material" value={material.id} />
              <input type="hidden" name="intent" value="status" />
              <input type="hidden" name="approval_state" value="approved" />
              <button className="button secondary">Approve material</button>
            </form>}
            {material.approvalState !== 'archived' && <form action={saveMaterialAction}>
              <input type="hidden" name="project" value={id} />
              <input type="hidden" name="material" value={material.id} />
              <input type="hidden" name="intent" value="status" />
              <input type="hidden" name="approval_state" value="archived" />
              <button className="button secondary">Archive material</button>
            </form>}
            <details><summary>Edit material</summary>
              <form action={saveMaterialAction} className="stack">
                <input type="hidden" name="project" value={id} />
                <MaterialFields material={material} scope="" />
                <div><button className="button secondary">Save material</button></div>
              </form>
            </details>
            <details><summary>Delete material</summary>
              <form action={deleteMaterialAction} className="stack">
                <input type="hidden" name="project" value={id} />
                <input type="hidden" name="material" value={material.id} />
                <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I understand this removes the material record from the studio library.</label>
                <button className="button secondary">Delete material</button>
              </form>
            </details>
          </div>}
        </article>)}</div></>}
      {owner && <details>
        <summary>Add a material to this project</summary>
        <form action={saveMaterialAction} className="stack">
          <input type="hidden" name="project" value={id} />
          <MaterialFields scope={id} />
          <div><button className="button secondary">Add material</button></div>
        </form>
      </details>}
    </section>
  </Shell>;
}
