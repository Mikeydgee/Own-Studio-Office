import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { showProjectDate } from '../../../../lib/project';
import { isEnquiryId, ukDate } from '../../../../lib/studio';
import { londonTime } from '../../../../lib/studio-time';
import { Shell } from '../../../shell';
import {
  captureMeasurement, proposeAssumption, recordClientFeedback, resolveAssumption, submitProjectLearning,
  verifyMeasurement, workClientFeedback
} from './actions';

export const dynamic = 'force-dynamic';

const sources = {
  site_survey: 'Site survey',
  verified_drawing: 'Verified drawing',
  specialist_report: 'Specialist report',
  working_note: 'Working note (not verification evidence)'
};
const messages: Record<string, string> = {
  captured: 'Measurement captured. It is not verified yet.',
  verified: 'The current measurement is verified.',
  assumption: 'Working assumption recorded.',
  resolved: 'Assumption resolved with evidence.',
  learning: 'Lesson proposed for owner review in Knowledge. No studio instructions changed.',
  feedback: 'Feedback saved privately. No reply was sent.',
  'feedback-updated': 'Feedback follow-up updated. No reply was sent.',
  invalid: 'Check the required fields and try again.',
  failed: 'This change could not be saved. Check the latest record and permissions before trying again.'
};

type Survey = {
  ready: boolean;
  measurements: {
    id: string;
    room: string;
    label: string;
    value_mm: number;
    source_type: keyof typeof sources;
    source_ref: string;
    surveyed_on: string;
    required_for_release: boolean;
    verified_at: string | null;
    verification_note: string | null;
  }[];
};
type Assumption = { id: string; title: string; detail: string; blocks_release: boolean; resolved_at: string | null; resolution: string | null };
type Feedback = {
  id: string; body: string; source: 'studio' | 'client_view'; assigned_owner: string | null;
  created_at: string; resolved_at: string | null; resolution: string | null
};
const Hidden = ({ id }: { id: string }) => <input name="project" type="hidden" value={id} />;

export default async function ProjectOperations({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const [{ id }, { notice }, { db, owner, uid }] = await Promise.all([params, searchParams, requireMember()]);
  if (!isEnquiryId(id)) notFound();
  const [project, surveyResult, assumptionResult, intake, feedbackResult] = await Promise.all([
    db.from('studio_projects').select('title,signoff_status').eq('id', id).maybeSingle(),
    db.rpc('studio_project_survey_status', { p_project: id }),
    db.from('studio_survey_assumptions').select('id,title,detail,blocks_release,resolved_at,resolution')
      .eq('project_id', id).order('resolved_at', { ascending: true, nullsFirst: true }).order('proposed_at', { ascending: false })
      .limit(50).overrideTypes<Assumption[], { merge: false }>(),
    db.from('studio_project_intakes').select('source_ref,verified_at,enquiry_id').eq('project_id', id).maybeSingle(),
    owner ? db.from('studio_client_feedback').select('id,body,source,assigned_owner,created_at,resolved_at,resolution')
      .eq('project_id', id).order('resolved_at', { ascending: true, nullsFirst: true }).order('created_at', { ascending: false })
      .limit(50).overrideTypes<Feedback[], { merge: false }>() : null
  ]);
  if (!project.data && !project.error) notFound();
  if (!project.data) return <Shell active="projects" owner={owner}><p role="alert">Project records could not be opened. Try again.</p></Shell>;
  const rawSurvey: unknown = surveyResult.data;
  const survey = rawSurvey && typeof rawSurvey === 'object' && 'ready' in rawSurvey && typeof rawSurvey.ready === 'boolean'
    && 'measurements' in rawSurvey && Array.isArray(rawSurvey.measurements) ? rawSurvey as Survey : null;
  const signed = project.data.signoff_status === 'signed';
  const today = londonTime().date;

  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div>
      <Link className="text-link" href={`/projects/${id}`}>Back to project</Link>
      <h1>Project operations<span className="period" aria-hidden="true" /></h1>
      <p>{project.data.title}</p>
      {intake.error ? <p role="status">Enquiry verification history is unavailable.</p> : intake.data &&
        <p>Verified intake · <Link href={`/enquiries?enquiry=${intake.data.enquiry_id}`}>{intake.data.source_ref}</Link>
          {' · '}{ukDate.format(new Date(intake.data.verified_at))}</p>}
    </div></header>
    {notice && Object.hasOwn(messages, notice) && <p className="notice" role={notice === 'invalid' || notice === 'failed' ? 'alert' : 'status'}>{messages[notice]}</p>}

    <section className="panel project-card" id="survey" aria-labelledby="survey-title">
      <div className="panel-heading"><h2 id="survey-title">Survey measurements</h2></div>
      <div className="project-card-body stack">
        {surveyResult.error || !survey ? <p role="status">Survey status could not be loaded. Do not issue for construction.</p> :
          <p><strong>{survey.ready ? 'Recorded survey checks are complete' : 'Construction issue is blocked'}</strong> · Concept work can continue. Construction issues must name the room checked. This does not certify the design or survey.</p>}
        {survey?.measurements.length ? <ul className="project-activity">
          {survey.measurements.map((measurement) => <li key={measurement.id}>
            <strong>{measurement.room} · {measurement.label}: {measurement.value_mm} mm</strong>
            <span>{sources[measurement.source_type]} · {measurement.source_ref} · {showProjectDate(measurement.surveyed_on)}</span>
            <span>{measurement.verified_at ? `Verified ${ukDate.format(new Date(measurement.verified_at))}` : 'Not verified'}
              {measurement.required_for_release ? ' · Required for construction' : ' · Reference only'}</span>
            {measurement.verification_note && <span>{measurement.verification_note}</span>}
            {owner && !signed && !measurement.verified_at && measurement.source_type !== 'working_note' &&
              <form className="stack" action={verifyMeasurement}>
                <Hidden id={id} /><input name="measurement" type="hidden" value={measurement.id} />
                <label>Verification evidence<input name="note" required maxLength={400} placeholder="Who checked it and against which survey or drawing" /></label>
                <button className="button secondary">Verify current measurement</button>
              </form>}
          </li>)}
        </ul> : !surveyResult.error && <p className="muted">No survey measurements recorded.</p>}
        {!signed && <details className="project-source"><summary>Capture measurement or revised value</summary>
          <form className="stack" action={captureMeasurement}>
            <Hidden id={id} />
            <div className="form-grid">
              <label>Room<input name="room" required maxLength={80} /></label>
              <label>Measurement name<input name="label" required maxLength={120} placeholder="Door clear width" /></label>
              <label>Value in millimetres<input name="mm" required type="number" min="0.01" max="10000000" step="0.01" /></label>
              <label>Survey date<input name="date" required type="date" max={today} /></label>
              <label>Source<select name="source">{Object.entries(sources).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <label>Source reference<input name="reference" required maxLength={300} placeholder="File and page, site note, or named surveyor" /></label>
            </div>
            <label className="checkbox"><input name="required" type="checkbox" value="yes" defaultChecked /> Required for construction issue</label>
            <p className="muted">Using the same room and measurement name adds a revision without changing the earlier record.</p>
            <button className="button">Capture measurement</button>
          </form>
        </details>}
      </div>
    </section>

    <section className="panel project-card" id="assumptions" aria-labelledby="assumptions-title">
      <div className="panel-heading"><h2 id="assumptions-title">Working assumptions</h2></div>
      <div className="project-card-body stack">
        <p>A working assumption can guide a concept but is not a verified site fact.</p>
        {assumptionResult.error ? <p role="status">Assumptions could not be loaded.</p> :
          <ul className="project-activity">{(assumptionResult.data ?? []).map((row) => <li key={row.id}>
            <strong>{row.title}</strong><span>{row.detail}</span>
            <span>{row.resolved_at ? `Resolved: ${row.resolution}` : row.blocks_release ? 'Open · Blocks construction' : 'Open · Concept only'}</span>
            {owner && !signed && !row.resolved_at && <form className="stack" action={resolveAssumption}>
              <Hidden id={id} /><input name="assumption" type="hidden" value={row.id} />
              <label>Resolution evidence<input name="note" required maxLength={500} /></label>
              <button className="button secondary">Resolve assumption</button>
            </form>}
          </li>)}</ul>}
        {!signed && <details className="project-source"><summary>Record a new assumption</summary>
          <form className="stack" action={proposeAssumption}><Hidden id={id} />
            <label>Name<input name="title" required maxLength={160} /></label>
            <label>Working assumption and how to verify it<textarea name="detail" required maxLength={800} rows={3} /></label>
            <label className="checkbox"><input name="blocks" type="checkbox" value="yes" defaultChecked /> Blocks construction until resolved</label>
            <button className="button">Record assumption</button>
          </form>
        </details>}
      </div>
    </section>

    <section className="panel project-card" id="learning" aria-labelledby="learning-title">
      <div className="panel-heading"><h2 id="learning-title">Propose a studio lesson</h2><Link className="text-link" href="/knowledge">Open Knowledge</Link></div>
      <div className="project-card-body"><form className="stack" action={submitProjectLearning}><Hidden id={id} />
        <p>Save a reusable lesson from this project. It goes to Knowledge for owner review and does not change agent instructions.</p>
        <label>Lesson title<input name="title" required maxLength={160} /></label>
        <label>Suggested practice<textarea name="body" required maxLength={4000} rows={4} /></label>
        <label>Reason and internal evidence reference<input name="note" required minLength={3} maxLength={400} /></label>
        <label className="checkbox"><input name="redacted" type="checkbox" required value="yes" /> I removed client names, addresses and private project details from the reusable text.</label>
        <button className="button">Propose for review</button>
      </form></div>
    </section>

    {owner && <section className="panel project-card" id="feedback" aria-labelledby="feedback-title">
      <div className="panel-heading"><h2 id="feedback-title">Private client feedback</h2></div>
      <div className="project-card-body stack">
        <p>Feedback is visible only to studio owners. Assignment and resolution never send a message to the client.</p>
        {feedbackResult?.error ? <p role="status">Feedback could not be loaded.</p> : feedbackResult?.data?.length ?
          <ul className="project-activity">{feedbackResult.data.map((row) => <li key={row.id}>
            <strong>{row.source === 'client_view' ? 'From the client viewer' : 'Recorded by the studio'} · {ukDate.format(new Date(row.created_at))}</strong>
            <p>{row.body}</p>
            <span>{row.resolved_at ? `Resolved: ${row.resolution}` : row.assigned_owner === uid ? 'Assigned to you' : row.assigned_owner ? 'Assigned to another studio owner' : 'Needs an owner'}</span>
            {!row.resolved_at && <form className="stack" action={workClientFeedback}>
              <Hidden id={id} /><input name="feedback" type="hidden" value={row.id} />
              {row.assigned_owner === uid ? <>
                <label>Resolution or agreed next step<textarea name="note" required maxLength={600} rows={2} /></label>
                <button className="button secondary" name="action" value="resolve">Resolve feedback</button>
              </> : <button className="button secondary" name="action" value="assign">Assign to me</button>}
            </form>}
          </li>)}</ul> : <p className="muted">No feedback recorded.</p>}
        <details className="project-source"><summary>Record feedback received elsewhere</summary>
          <form className="stack" action={recordClientFeedback}><Hidden id={id} />
            <label>Client feedback<textarea name="body" required maxLength={1200} rows={3} /></label>
            <button className="button">Record privately</button>
          </form>
        </details>
      </div>
    </section>}
  </Shell>;
}
