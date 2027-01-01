import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import {
  spaceReviewDirectionsView, type BriefReviewPointView, type BriefReviewRecord, type BriefReviewView
} from '../../../../lib/space-review-directions-view';
import { spaceReviewView, type SpaceReviewInput, type SpaceReviewRoom } from '../../../../lib/space-review-view';
import type { SpaceReading } from '../../../../lib/space-vision';
import { isEnquiryId } from '../../../../lib/studio';
import { Shell } from '../../../shell';
import {
  buildSpaceReviewAction, confirmSpaceReviewAction, deleteSpaceInputAction, discardSpaceReviewAction,
  runSpaceInputAction, uploadSpaceInputAction
} from './actions';

export const dynamic = 'force-dynamic';

const notices: Record<string, { text: string; error?: boolean }> = {
  uploaded: { text: 'File uploaded. Run the reading to see what the model can observe.' },
  read: { text: 'Reading complete. Check the observation and the unclear items before using it.' },
  deleted: { text: 'File removed.' },
  built: { text: 'Brief directions saved as a draft. Check the labels and sources, then confirm the one you want to use.' },
  confirmed: { text: 'Brief directions confirmed. Earlier confirmed directions for the same scope are now superseded.' },
  discarded: { text: 'Draft brief directions discarded. The confirmed review is unchanged.' },
  'no-reading': { text: 'Add and read at least one photo or plan before building directions.', error: true },
  invalid: { text: 'Check the file type, room, kind, review and confirmation before trying again.', error: true },
  denied: { text: 'Only the studio owner can upload, read, delete, build, confirm or discard space records.', error: true },
  failed: { text: 'The action did not complete. Nothing was sent to the client. Try again.', error: true }
};

function when(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London'
  }).format(date);
}

function PointList({ points }: { points: BriefReviewPointView[] }) {
  if (points.length === 0) return <p className="muted">None recorded.</p>;
  return <ul>{points.map((point, index) => <li key={`${point.text}-${index}`}>
    {point.text} <span className="status">{point.label}</span> <span className="muted">Source: {point.source}</span>
  </li>)}</ul>;
}

function ReviewDetails({ review }: { review: BriefReviewView }) {
  return <>
    <p className="muted">{review.roomName} · Built {when(review.createdAt)}{review.sourceCount > 0
      ? ` · ${review.sourceCount} source ${review.sourceCount === 1 ? 'file' : 'files'}` : ''}</p>
    {review.status === 'confirmed' && <p><strong>{review.confirmedLabel}</strong>{review.confirmedAt ? ` · ${when(review.confirmedAt)}` : ''}</p>}
    <p>{review.evidenceSummary}</p>
    <div className="form-grid">
      <div><h3>Constraints</h3><PointList points={review.constraints} /></div>
      <div><h3>Opportunities</h3><PointList points={review.opportunities} /></div>
    </div>
    {review.missingInformation.length > 0 && <div>
      <h3>Still to confirm</h3>
      <ul>{review.missingInformation.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>
    </div>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12 }}>
      {review.directions.map((direction) => <article key={direction.name} className="panel integration stack">
        <h3>{direction.name}</h3>
        <p><strong>Brief reading</strong></p>
        <p>{direction.briefReading.text} <span className="status">{direction.briefReading.label}</span>
          <span className="muted"> · Source: {direction.briefReading.source}</span></p>
        <div><p><strong>Layout moves</strong></p><PointList points={direction.layoutMoves} /></div>
        <div><p><strong>Trade-offs</strong></p><PointList points={direction.tradeOffs} /></div>
        <div><p><strong>Questions for the client</strong></p>{direction.questions.length > 0
          ? <ul>{direction.questions.map((question, index) => <li key={`${question}-${index}`}>{question}</li>)}</ul>
          : <p className="muted">No questions recorded.</p>}</div>
      </article>)}
    </div>
  </>;
}

export default async function ProjectSpaceReview({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { db, owner } = await requireMember();
  const [{ id }, { notice }] = await Promise.all([params, searchParams]);
  if (!isEnquiryId(id)) notFound();
  const [project, rooms, inputs, reviews] = await Promise.all([
    db.from('studio_projects').select('id,title').eq('id', id).maybeSingle(),
    db.from('studio_project_rooms').select('id,name,active').eq('project_id', id).eq('active', true).order('name').limit(100),
    db.from('studio_space_inputs')
      .select('id,project_id,room_id,kind,name,media_type,bytes,status,reading,reading_error,created_at')
      .eq('project_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100),
    db.from('studio_space_reviews')
      .select('id,project_id,room_id,status,payload,source_input_ids,model,created_at,confirmed_at,confirmed_by')
      .eq('project_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(50)
  ]);
  if (project.error || rooms.error || inputs.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">Space review records could not be loaded. Apply the space vision migration and refresh.</p></Shell>;
  }
  if (!project.data) notFound();
  const reviewsUnavailable = Boolean(reviews.error);
  const roomRows = (rooms.data ?? []) as SpaceReviewRoom[];
  const view = spaceReviewView((inputs.data ?? []) as SpaceReviewInput[], roomRows);
  const directions = spaceReviewDirectionsView(
    reviewsUnavailable ? [] : (reviews.data ?? []) as BriefReviewRecord[], roomRows
  );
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

    <section className="panel integration stack" aria-labelledby="brief-directions-title">
      <div className="panel-heading">
        <div><p className="eyebrow">Space review</p><h2 id="brief-directions-title">Brief directions</h2></div>
        <span className="status">{directions.confirmed ? 'Confirmed' : directions.draft ? 'Draft' : 'Not built'}</span>
      </div>
      <p>Possible readings of the brief from the saved space evidence. Labels stay visible. Imagery is unconfirmed unless a point is explicitly marked measured.</p>
      {reviewsUnavailable && <p className="notice" role="alert">Brief directions could not be loaded. Apply the space review migration and refresh.</p>}
      {!reviewsUnavailable && directions.confirmed && <article className="panel integration stack">
        <div className="panel-heading">
          <div><p className="eyebrow">In use</p><h3>Confirmed brief directions</h3></div>
          <span className="status">Confirmed</span>
        </div>
        <ReviewDetails review={directions.confirmed} />
      </article>}
      {!reviewsUnavailable && directions.draft && <article className="panel integration stack">
        <div className="panel-heading">
          <div><p className="eyebrow">Waiting for sign-off</p><h3>Draft brief directions</h3></div>
          <span className="status">Draft</span>
        </div>
        <ReviewDetails review={directions.draft} />
        {owner && <div className="review-actions">
          <form action={confirmSpaceReviewAction}>
            <input type="hidden" name="project" value={id} />
            <input type="hidden" name="review" value={directions.draft.id} />
            <button className="button">Confirm directions</button>
          </form>
          <details>
            <summary>Discard draft</summary>
            <form action={discardSpaceReviewAction} className="stack">
              <input type="hidden" name="project" value={id} />
              <input type="hidden" name="review" value={directions.draft.id} />
              <label className="checkbox"><input type="checkbox" name="confirm" value="yes" required /> I understand this removes only this draft. Any confirmed review stays in use.</label>
              <button className="button secondary">Discard draft</button>
            </form>
          </details>
        </div>}
      </article>}
      {!reviewsUnavailable && directions.empty && <p className="empty">{owner
        ? 'No brief directions have been built yet.'
        : 'The studio owner has not confirmed brief directions for this project yet.'}</p>}
      {owner && !reviewsUnavailable && (view.counts.ready > 0
        ? <form action={buildSpaceReviewAction} className="stack">
          <input type="hidden" name="project" value={id} />
          <h3>Build brief directions</h3>
          <p className="muted">Uses the ready readings for the chosen scope, the project brief, verified measurements and the current playbook. A new draft leaves any confirmed review in place.</p>
          <label>Scope<select name="room" defaultValue="">
            <option value="">General project</option>
            {roomRows.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
          </select></label>
          <div><button className="button secondary">Build review</button></div>
        </form>
        : <p className="muted">Add and read at least one photo or plan first.</p>)}
    </section>
  </Shell>;
}
