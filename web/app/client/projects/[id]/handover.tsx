import Link from 'next/link';
import { stableClientPath } from '../../../../lib/client-viewer';
import { type ClientHandoverBundle } from '../../../../lib/client-handover';
import { clientActor } from '../../../../lib/client-viewer';
import { acceptHandover } from './actions';

export function ClientHandoverPanel({ project, bundle }: { project: string; bundle: ClientHandoverBundle | null }) {
  const handover = bundle?.handover;
  return <section className="panel" id="client-handover" aria-labelledby="client-handover-heading">
    <h2 id="client-handover-heading">Handover and remaining work</h2>
    {!bundle ? <p>Handover is temporarily unavailable.</p> : <>
      {bundle.snags.length > 0 && <ul className="enquiry-list">
        {bundle.snags.map((item) => <li key={item.id}>
          <strong>{item.area}</strong> · {item.closed ? 'Closed' : clientActor(item.next_owner)}
          {item.due_on && !item.closed && ` · target ${item.due_on}`}
          <p>{item.description}</p>{item.closure && <p>{item.closure}</p>}
        </li>)}
      </ul>}
      {handover ? <article>
        <h3>Issued handover · Revision {handover.revision}</h3>
        <Link className="button secondary" href={`${stableClientPath(project)}/handover/${handover.revision}`} prefetch={false}>
          Download issued handover PDF
        </Link>
        <dl className="proposal-list">
          <div><dt>Final drawings and finishes</dt><dd>{handover.final_schedule}</dd></div>
          <div><dt>Care guidance</dt><dd>{handover.care}</dd></div>
          <div><dt>Guarantees and support</dt><dd>{handover.guarantees}</dd></div>
        </dl>
        {handover.snag_snapshot.length > 0 && <details><summary>Works closed at this issue</summary>
          <ul>{handover.snag_snapshot.map((item,index) => <li key={index}>
            {item.area}: {item.description} {item.closure && <>· {item.closure}</>}
          </li>)}</ul>
        </details>}
        {handover.completed_on ? <p>Acknowledged by {handover.client_name} on {handover.completed_on}.</p>
          : handover.can_accept ? <form className="stack" action={acceptHandover}>
            <input type="hidden" name="project" value={project} />
            <input type="hidden" name="revision" value={handover.revision} />
            <label><input name="confirm" type="checkbox" value="yes" required /> I confirm receipt of this exact handover.</label>
            <button className="button">Acknowledge handover revision {handover.revision}</button>
          </form>
          : <p>Handover acknowledgment is not open for this account and revision.</p>}
      </article> : <p>The studio will share the handover pack once the remaining work has been checked.</p>}
    </>}
  </section>;
}
