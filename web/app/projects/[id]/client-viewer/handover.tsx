import type { ClientHandoverBundle } from '../../../../lib/client-handover';
import { closeClientSnag, publishClientHandover, recordClientSnag } from './actions';

export function HandoverAdmin({ project, bundle, members, published }: {
  project: string;
  bundle: ClientHandoverBundle | null;
  members: { user_id: string; name: string; active: boolean }[];
  published: boolean;
}) {
  const handover = bundle?.handover;
  return <section className="panel" aria-labelledby="handover-admin-heading">
    <h2 id="handover-admin-heading">Handover and aftercare</h2>
    {!bundle ? <p>Handover details are temporarily unavailable.</p> : <>
      <details><summary>Add a client-visible snag</summary>
        <form className="stack" action={recordClientSnag}>
          <input type="hidden" name="project" value={project} />
          <label>Room or area <input name="area" required maxLength={120} /></label>
          <label>Issue and next action <textarea name="description" rows={3} maxLength={600} required /></label>
          <label>Responsible party <select name="actor" defaultValue="studio">
            <option value="studio">Studio</option><option value="client">Client</option><option value="none">For information</option>
          </select></label>
          <label>Target date (optional) <input type="date" name="due" /></label>
          <button className="button secondary">Add snag</button>
        </form>
      </details>
      <ul className="enquiry-list">{bundle.snags.map((snag) => <li key={snag.id}>
        <strong>{snag.area}</strong> · {snag.description} · {snag.closed ? 'Closed' : 'Open'}
        {snag.closure && <p>{snag.closure}</p>}
        {!snag.closed && <form className="stack" action={closeClientSnag}>
          <input type="hidden" name="project" value={project} />
          <input type="hidden" name="snag" value={snag.id} />
          <label>What verified the work was complete? <input name="closure" required maxLength={500} /></label>
          <button className="button secondary">Record snag closure</button>
        </form>}
      </li>)}</ul>
      {handover?.completed_on ? <p>Revision {handover.revision} acknowledged by {handover.client_name} on {handover.completed_on}.</p>
        : published && members.some((member) => member.active) ? <details>
          <summary>{handover ? `Reissue handover (current revision ${handover.revision})` : 'Publish a handover pack'}</summary>
          <form className="stack" action={publishClientHandover}>
            <input type="hidden" name="project" value={project} />
            <input type="hidden" name="prior" value={handover?.revision ?? ''} />
            <label>Final drawings and finishes <textarea name="schedule" maxLength={2000} rows={3} required defaultValue={handover?.final_schedule} /></label>
            <label>Care guidance <textarea name="care" maxLength={2000} rows={3} required defaultValue={handover?.care} /></label>
            <label>Guarantees and support <textarea name="guarantees" maxLength={1500} rows={3} required defaultValue={handover?.guarantees} /></label>
            <label>Verified contact for acknowledgment and aftercare <select name="contact" defaultValue="" required>
              <option value="" disabled>Choose named contact</option>
              {members.filter((member) => member.active).map((member) => <option key={member.user_id} value={member.user_id}>{member.name}</option>)}
            </select></label>
            <label><input type="checkbox" name="snags_checked" value="yes" required /> I personally checked the snag register and the items shown to the client.</label>
            <p>Handover can only be issued when all client decisions, variations and snags are closed. No email is sent.</p>
            <button className="button">Publish verified handover</button>
          </form>
        </details> : <p>Publish the viewer and grant a verified contact before issuing handover.</p>}
      {bundle.aftercare.length > 0 && <>
        <h3>Aftercare drafts</h3>
        <ul>{bundle.aftercare.map((item) => <li key={item.purpose}>
          {item.purpose === 'check_in' ? 'Settling-in check' : 'Review request'} · {item.due_on} · {
            !item.contact_available ? 'Hold: contact needs verification'
              : item.hold_for_snag ? 'Hold: open snag'
              : item.hold_for_feedback ? 'Hold: check private feedback'
              : 'Draft only. Not sent.'
          }
        </li>)}</ul>
      </>}
    </>}
  </section>;
}
