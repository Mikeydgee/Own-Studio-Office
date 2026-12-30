import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireMember } from '../../../../lib/access';
import { isEnquiryId } from '../../../../lib/studio';
import { measurementLabels, type MeasurementKey, type MeasurementRow } from '../../../../lib/studio-work-evidence';
import { projectBuildingTypes, ukJurisdictions, ukPlaybook } from '../../../../lib/studio-uk-playbooks';
import { Shell } from '../../../shell';
import { saveProjectDesignInputs, saveVerifiedMeasurement } from './actions';

export const dynamic = 'force-dynamic';

type FormMeasurement = MeasurementRow;
function MeasurementForm({ project, rooms, drawings, previous }: {
  project: string; rooms: { id: string; name: string }[]; drawings: { id: string; drawing_ref: string; revision: string }[];
  previous?: FormMeasurement;
}) {
  return <form action={saveVerifiedMeasurement} className="stack">
    <input type="hidden" name="project" value={project} />
    <input type="hidden" name="prior" value={previous?.revision ?? 0} />
    {previous ? <>
      <input type="hidden" name="measurement" value={previous.id} />
      <input type="hidden" name="room" value={previous.room_id} />
      <input type="hidden" name="metric" value={previous.measurement_key} />
    </> : <>
      <label>Room <select name="room" required defaultValue="">
        <option value="">Choose the room</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
      </select></label>
      <label>Measurement <select name="metric" required defaultValue="">
        <option value="">Choose what was measured</option>
        {Object.entries(measurementLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </>}
    <label>Millimetres <input name="millimetres" inputMode="numeric" pattern="[0-9]{1,7}" required defaultValue={previous?.value_mm} /></label>
    <label>Recorded survey or drawing <select name="drawing" required defaultValue={previous?.source_drawing_id ?? ''}>
      <option value="">Choose the source revision</option>
      {drawings.map((drawing) => <option key={drawing.id} value={drawing.id}>{drawing.drawing_ref} · revision {drawing.revision}</option>)}
    </select></label>
    <label>Where this was measured <textarea name="evidence" minLength={5} maxLength={500} required rows={2} /></label>
    <label className="checkbox"><input type="checkbox" name="measured" value="yes" required />
      I checked this against the recorded site measurement. This is not an estimate or a design allowance.
    </label>
    <button className="button secondary">{previous ? 'Record corrected measurement' : 'Verify measurement'}</button>
  </form>;
}

export default async function ProjectDesignContext({ params, searchParams }: {
  params: Promise<{id: string}>; searchParams: Promise<{status?: string}>
}) {
  const { db, owner } = await requireMember();
  const [{ id }, { status }] = await Promise.all([params, searchParams]);
  if (!isEnquiryId(id)) notFound();
  const [project, design, rooms, facts, drawings] = await Promise.all([
    db.from('studio_projects').select('id,title,current_stage').eq('id', id).maybeSingle(),
    db.from('studio_project_design_inputs').select('jurisdiction,building_type,unusual_geometry,recorded_at').eq('project_id', id).maybeSingle(),
    db.from('studio_project_rooms').select('id,name,active').eq('project_id', id).order('name').limit(100),
    db.from('studio_project_measurements').select('id,room_id,measurement_key,value_mm,revision,source_drawing_id,source_drawing_revision,source_note,verified_at')
      .eq('project_id', id).order('verified_at', { ascending: false }).limit(100),
    db.from('studio_drawing_issues').select('id,drawing_ref,revision,voided_at').eq('project_id', id)
      .order('issued_on', { ascending: false }).limit(100)
  ]);
  if (project.error || design.error || rooms.error || facts.error || drawings.error) {
    return <Shell active="projects" owner={owner}><p className="notice" role="alert">Design evidence could not be loaded. Try again before issue.</p></Shell>;
  }
  if (!project.data) notFound();
  const measuredRooms = (rooms.data ?? []).filter((room) => room.active);
  const sourceDrawings = (drawings.data ?? []).filter((drawing) => !drawing.voided_at);
  const playbook = ukPlaybook({ jurisdiction: design.data?.jurisdiction ?? null, building: design.data?.building_type ?? null,
    stage: project.data.current_stage, unusualGeometry: design.data?.unusual_geometry });
  return <Shell active="projects" owner={owner}>
    <header className="page-heading"><div><p className="eyebrow">{project.data.title}</p><h1>Design evidence<span className="period" aria-hidden="true" /></h1></div>
      <Link className="button secondary" href={`/projects/${id}`}>Back to project</Link></header>
    {status === 'saved' && <p className="notice" role="status">Saved. Check dependent drafts before issue.</p>}
    {['invalid', 'changed'].includes(status ?? '') && <p className="notice" role="alert">Not saved. Check the current room, source revision and values.</p>}
    <section className="panel integration" aria-labelledby="design-guidance">
      <h2 id="design-guidance">Jurisdiction and work type</h2>
      <p>{playbook.summary}</p>
      {playbook.references.length > 0 && <ul>{playbook.references.map((reference) => <li key={reference.key}>
        <a className="text-link" href={reference.url}>{reference.label}</a> {reference.applies}
      </li>)}</ul>}
      {owner ? <form action={saveProjectDesignInputs} className="stack">
        <input type="hidden" name="project" value={id} />
        <label>Jurisdiction <select name="jurisdiction" defaultValue={design.data?.jurisdiction ?? ''} required>
          <option value="">Choose jurisdiction</option>
          {Object.entries(ukJurisdictions).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Building <select name="building" defaultValue={design.data?.building_type ?? ''} required>
          <option value="">Choose building type</option>
          {Object.entries(projectBuildingTypes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label className="checkbox"><input type="checkbox" name="atypical" value="yes" defaultChecked={design.data?.unusual_geometry} /> Slopes, beams, bulkheads or unusual geometry</label>
        <button className="button secondary">Save design inputs</button>
      </form> : <p>{design.data ? 'The studio owner has recorded these design inputs.' : 'Design inputs have not been recorded.'}</p>}
    </section>
    <section className="panel integration" aria-labelledby="measured-values">
      <h2 id="measured-values">Verified site measurements</h2>
      <p>Use only dimensions tied to recorded survey or drawing revisions. Changing a measurement invalidates dependent drafts, not unrelated work.</p>
      {(facts.data ?? []).length === 0 && <p>No verified site measurements are recorded.</p>}
      {(facts.data ?? []).map((fact: FormMeasurement) => {
        const room = (rooms.data ?? []).find((item) => item.id === fact.room_id);
        const drawing = sourceDrawings.find((item) => item.id === fact.source_drawing_id && item.revision === fact.source_drawing_revision);
        return <article id={`measurement-${fact.id}`} key={fact.id} className="panel integration">
          <h3>{room?.name ?? 'Room'} · {measurementLabels[fact.measurement_key as MeasurementKey]}: {fact.value_mm} mm</h3>
          <p>Measurement revision {fact.revision}. {drawing ? `Source: ${drawing.drawing_ref}, revision ${fact.source_drawing_revision}.` : 'Source revision is no longer active. Reverify before use.'}</p>
          <p>{fact.source_note}</p>
          {owner && room?.active && sourceDrawings.length > 0 && <details><summary>Correct measurement</summary>
            <MeasurementForm project={id} rooms={measuredRooms} drawings={sourceDrawings} previous={fact} />
          </details>}
        </article>;
      })}
      {owner && (measuredRooms.length && sourceDrawings.length ?
        <details><summary>Add a measured dimension</summary><MeasurementForm project={id} rooms={measuredRooms} drawings={sourceDrawings} /></details>
        : <p>Add project rooms and record the supporting survey or drawing before verifying a dimension.</p>)}
    </section>
  </Shell>;
}
