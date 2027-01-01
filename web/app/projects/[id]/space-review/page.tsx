import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { spaceReviewView, type SpaceReviewInput, type SpaceReviewRoom } from '../../../../lib/space-review-view';
import type { SpaceReading } from '../../../../lib/space-vision';
import { isEnquiryId } from '../../../../lib/studio';
import { Shell } from '../../../shell';
import { deleteSpaceInputAction, runSpaceInputAction, uploadSpaceInputAction } from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  uploaded: { text: 'File uploaded. Run the reading to see what the model can observe.' },
  read: { text: 'Reading complete. Check the observation and the unclear items before using it.' },
  deleted: { text: 'File removed.' },
  invalid: { text: 'Check the file type, room and kind. Use a JPEG, PNG or WebP image up to 12 MB.', error: true },
  denied: { text: 'Only the studio owner can upload, read or delete space files.', error: true },
  failed: { text: 'The action did not complete. Nothing was sent to the client. Try again.', error: true }
};

export default async function ProjectSpaceReview({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { db, owner } = await requireMember();
  const [{ id }, { notice }] = await Promise.all([params, searchParams]);
  if (!isEnquiryId(id)) notFound();
  const [project, rooms, inputs] = await Promise.all([
    db.from('studio_projects').select('id,title').eq('id', id).maybeSingle(),
    db.from('studio_project_rooms').select('id,name,active').eq('project_id', id).eq('active', true).order('name').limit(100),
    db.from('studio_space_inputs')
      .select('id,project_id,room_id,kind,name,media_type,bytes,status,reading,reading_error,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100)
  ]);
  if (project.error || rooms.error || inputs.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">Space review records could not be loaded. Apply the space vision migration and refresh.</p></Shell>;
  }
  if (!project.data) notFound();
  const roomRows = (rooms.data ?? []) as SpaceReviewRoom[];
  const view = spaceReviewView((inputs.data ?? []) as SpaceReviewInput[], roomRows);
  const message = notice ? notices[notice] : undefined;
  return <Shell active="projects" owner={owner}>
    <header className="page-heading">
      <div><p className="eyebrow">{project.data.title}</p><h1>Photos, plans and space review<span className="period" aria-hidden="true" /></h1>
        <p>Upload client room photos and floor plans. A reading records what is visible and what is unclear. It never creates measured dimensions or approvals.</p>
      </div>
      <Link className="button secondary" href={`/projects/${id}`}>Back to project</Link>
    </header>
    {message && <p className="notice" role={message.error ? 'alert' : 'status'}>{message.text}</p>}

    <section className="panel integration" aria-labelledby="space-upload-title">
      <h2 id="space-upload-title">Add a photo or plan</h2>
      {owner ? <form action={uploadSpaceInputAction} className="stack">
        <input type="hidden" name="project" value={id} />
        <div className="form-grid">
          <label>File kind<select name="kind" defaultValue="room-photo" required>
            <option value="room-photo">Room photo</option>
            <option value="plan">Floor plan</option>
          </select></label>
          <label>Room<select name="room" defaultValue="">
            <option value="">General project</option>
            {roomRows.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
          </select></label>
        </div>
        <label>Photo or plan image<input type="file" name="file" accept="image/jpeg,image/png,image/webp" required /></label>
        <p className="muted">JPEG, PNG or WebP up to 12 MB. Plans without measurements stay unmeasured. Images cannot prove a compliance result.</p>
        <button className="button">Upload for reading</button>
      </form> : <p className="muted">Only the studio owner can add or read files. Staff can view the saved readings.</p>}
    </section>

    {view.hasFailed && <p className="notice" role="alert">One or more readings failed. Check the error on each file and run the reading again.</p>}
    {view.empty
      ? <section className="panel"><p className="empty">No client photos or floor plans are saved for this project yet.</p></section>
      : <div className="stack">{view.inputs.map((row) => {
        const original = (inputs.data ?? []).find((item) => item.id === row.id) as SpaceReviewInput | undefined;
        const reading = original?.status === 'ready' && original.reading && typeof original.reading === 'object'
          && !Array.isArray(original.reading) ? original.reading as SpaceReading : null;
        return <article key={row.id} id={`space-input-${row.id}`} className="panel integration stack">
          <div className="panel-heading">
            <div><p className="eyebrow">{row.kindLabel} · {row.roomName}</p><h2>{row.name}</h2></div>
            <span className="status">{row.statusLabel}</span>
          </div>
          <p className="muted">{row.previewHref ? <a className="text-link" href={row.previewHref} target="_blank" rel="noreferrer">Open private file</a> : null}
            {' '}· {Math.ceil((original?.bytes ?? 0) / 1024)} KB</p>
          {original && <a href={row.previewHref} target="_blank" rel="noreferrer" aria-label={`Open ${row.name}`}>
            <img src={row.previewHref} alt={`${row.kindLabel}: ${row.name}`} style={{ maxWidth: '100%', height: 'auto', borderRadius: 8 }} />
          </a>}
          {row.planMeasuredLabel && <p><strong>{row.planMeasuredLabel}</strong></p>}
          {row.error && <p className="notice" role="alert">{row.error}</p>}
          {reading && <>
            {row.summary && <p>{row.summary}</p>}
            <dl className="proposal-list">
              {row.roomType && <div><dt>Room type</dt><dd>{row.roomType}</dd></div>}
              {row.probableUse && <div><dt>Probable use</dt><dd>{row.probableUse}</dd></div>}
            </dl>
            <div className="form-grid">
              <div><h3>Observed</h3>{row.observed.length > 0
                ? <ul>{row.observed.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>
                : <p className="muted">No clear observation was recorded.</p>}</div>
              <div><h3>Unclear</h3>{row.unclear.length > 0
                ? <ul>{row.unclear.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>
                : <p className="muted">No unclear items were recorded.</p>}</div>
            </div>
          </>}
          {owner && <div className="review-actions">
            <form action={runSpaceInputAction}>
              <input type="hidden" name="project" value={id} />
              <input type="hidden" name="input" value={row.id} />
              <button className="button secondary">{row.status === 'failed' ? 'Retry reading' : row.status === 'ready' ? 'Read again' : 'Run reading'}</button>
            </form>
            <details>
              <summary>Delete file</summary>
              <form action={deleteSpaceInputAction} className="stack">
                <input type="hidden" name="project" value={id} />
                <input type="hidden" name="input" value={row.id} />
                <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I understand this removes the file and its reading from this project.</label>
                <button className="button secondary">Delete file</button>
              </form>
            </details>
          </div>}
        </article>;
      })}</div>}
  </Shell>;
}
