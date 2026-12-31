import { createTask } from './studio-actions';
import { isEnquiryId, lanes, team } from '../lib/studio';
import type { DashboardParams } from './dashboard';

export function WorkForm({ params, owner }: { params: DashboardParams; owner: boolean }) {
  const lane = lanes.find((l) => l === params.lane) ?? 'eDesign';
  const reference = typeof params.reference === 'string' ? params.reference.slice(0, 200) : '';
  return <section className="panel work-form" id="new-task">
    <div className="panel-heading"><div><p className="eyebrow">Studio work</p><h2>New task</h2></div></div>
    <form className="stack" action={createTask}>
      {isEnquiryId(params.enquiry) && <input type="hidden" name="enquiry" value={params.enquiry} />}
      <label>Title<input name="title" required maxLength={160} placeholder="Review the brief for the main bedroom" /></label>
      <div className="form-grid">
        <label>Service<select name="lane" defaultValue={lane}>{lanes.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Assign to<select name="agent" defaultValue={params.assignee === 'pam' ? 'pam' : 'michael'}>
          {Object.entries(team).filter(([id]) => owner || id !== 'oscar').map(([id, person]) =>
            <option value={id} key={id}>{person.name} · {person.role}</option>)}
        </select></label>
        <label>Enquiry or work reference<input name="reference" maxLength={200} defaultValue={reference} /></label>
        <label>Review by<input name="due" type="date" /></label>
      </div>
      <label>Brief<textarea name="detail" required maxLength={8000} rows={5} placeholder="Add the relevant brief, measurements or decisions." /></label>
      <button className="button">Add to queue</button>
    </form>
  </section>;
}
