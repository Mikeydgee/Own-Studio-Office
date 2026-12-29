'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { Link2 } from 'lucide-react';
import type { SourcingDecisionOption, SourcingFilter, SourcingProject } from '../../lib/sourcing';
import { addSourcingItem, type SourcingFormState } from './actions';
import styles from './sourcing.module.css';

export function AddSourcingForm({ projects, decisions, defaultProject, filter, projectsUnavailable, decisionsUnavailable, onClose }: {
  projects: SourcingProject[];
  decisions: SourcingDecisionOption[];
  defaultProject?: string;
  filter: SourcingFilter;
  projectsUnavailable?: boolean;
  decisionsUnavailable?: boolean;
  onClose: () => void;
}) {
  const [state, action, pending] = useActionState(addSourcingItem, {} as SourcingFormState);
  const entered = state.values ?? {};

  if (projectsUnavailable) {
    return <div className="stack">
      <p className={styles.warn}>Projects could not be loaded. Refresh the page before adding a product.</p>
      <div className={styles.formActions}><button type="button" className="button secondary" onClick={onClose}>Close</button></div>
    </div>;
  }
  if (!projects.length) {
    return <div className="stack">
      <p className="muted">Create a project first. <Link className="text-link" href="/projects/new">New project</Link></p>
      <div className={styles.formActions}><button type="button" className="button secondary" onClick={onClose}>Close</button></div>
    </div>;
  }

  return <form key={state.values ? JSON.stringify(state.values) : 'initial'} className="stack" action={action}>
    <input type="hidden" name="filter" value={filter} />
    <div className="form-grid">
      <label>Project<select name="project" required defaultValue={entered.project ?? defaultProject ?? projects[0]?.id}>
        {projects.map((project) => <option value={project.id} key={project.id}>{project.title}</option>)}
      </select></label>
      <label>Room<input name="room" required maxLength={80} placeholder="Living room" defaultValue={entered.room ?? ''} /></label>
    </div>
    <label>Product link<input name="url" type="url" required maxLength={2048} placeholder="https://www.example.com/product" defaultValue={entered.url ?? ''} /></label>
    <label>Product title if the page cannot be read<input name="title" maxLength={160} placeholder="Oak reading chair" defaultValue={entered.title ?? ''} /></label>
    <div className="form-grid">
      <label>Supplier<input name="supplier" maxLength={160} placeholder="Read from the page when possible" defaultValue={entered.supplier ?? ''} /></label>
      <label>Price in pounds<input name="price" inputMode="decimal" maxLength={20} placeholder="1250.00" defaultValue={entered.price ?? ''} /></label>
      <label>Lead time<input name="lead_time" maxLength={120} placeholder="6 weeks" defaultValue={entered.lead_time ?? ''} /></label>
      <label>Quantity<input name="quantity" type="number" min={1} max={9999} defaultValue={entered.quantity ?? '1'} /></label>
      <label>Finish or sample<input name="finish" maxLength={200} placeholder="Natural oak, sample approved" defaultValue={entered.finish ?? ''} /></label>
      <label>Needed on site<input name="needed_on" type="date" defaultValue={entered.needed_on ?? ''} /></label>
    </div>
    <label>Linked decision<select name="decision_id" defaultValue={entered.decision_id ?? ''}>
      <option value="">No linked decision</option>
      {projects.map((project) => {
        const rows = decisions.filter((decision) => decision.project_id === project.id);
        return rows.length ? <optgroup label={project.title} key={project.id}>
          {rows.map((decision) => <option value={decision.id} key={decision.id}>{decision.title} · {decision.status}</option>)}
        </optgroup> : null;
      })}
    </select></label>
    {decisionsUnavailable && <p className="notice" role="status">
      Decision choices could not be loaded. You can add the product and link a decision later.
    </p>}
    <p className={styles.smallNote}>
      The Desk reads the page title, main image, price and supplier when it can. The link must be public HTTPS.
      If the page cannot be read, your entries here are still saved by hand — add the product title so it can be saved.
      An item linked to a client decision can be ordered only after that decision is approved.
    </p>
    {state.error && <p className="notice" role="alert">{state.error}</p>}
    <div className={styles.formActions}>
      <button className="button" disabled={pending}><Link2 size={15} aria-hidden /> {pending ? 'Saving…' : 'Add product'}</button>
      <button type="button" className="button secondary" onClick={onClose} disabled={pending}>Cancel</button>
    </div>
  </form>;
}
