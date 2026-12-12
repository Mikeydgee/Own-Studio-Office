'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { Link2, Plus } from 'lucide-react';
import type { SourcingDecisionOption, SourcingProject } from '../../lib/sourcing';
import { addSourcingItem, type SourcingFormState } from './actions';
import styles from './sourcing.module.css';

export function AddSourcingForm({ projects, decisions, defaultProject, startOpen }: {
  projects: SourcingProject[];
  decisions: SourcingDecisionOption[];
  defaultProject?: string;
  startOpen: boolean;
}) {
  const [state, action, pending] = useActionState(addSourcingItem, {} as SourcingFormState);
  const entered = state.values ?? {};

  return <details className={styles.add} open={startOpen || Boolean(state.error)}>
    <summary className={styles.addSummary}><Plus size={16} aria-hidden /> Add a product link</summary>
    {projects.length === 0
      ? <div className={styles.addForm}><p className="muted">Create a project first. <Link className="text-link" href="/projects/new">New project</Link></p></div>
      : <form key={state.values ? JSON.stringify(state.values) : 'initial'} className={`stack ${styles.addForm}`} action={action}>
        <div className="form-grid">
          <label>Project<select name="project" required defaultValue={entered.project ?? defaultProject}>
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
        <p className="muted">The Desk reads the page title, main image, price and supplier when it can. The link must be public HTTPS. Add the quantity, finish and needed-on-site date so the buying view can plan the order.</p>
        {state.error && <p className="notice" role="alert">{state.error}</p>}
        <button className="button" disabled={pending}><Link2 size={15} aria-hidden /> {pending ? 'Saving…' : 'Add product'}</button>
      </form>}
  </details>;
}
