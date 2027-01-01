import { createHash } from 'node:crypto';
import { notFound } from 'next/navigation';
import { ExternalLink, Image as ImageIcon } from 'lucide-react';
import { classifyClientRead } from '../../../../lib/client-portal';
import { workerConfigured } from '../../../../lib/config';
import {
  canDecideSourcing, formatSourcingQuantity, sourcingDecisionLabel, sourcingStatusLabel,
  sourcingStatusTone, type SourcingItem
} from '../../../../lib/sourcing';
import { systemClient } from '../../../../lib/supabase';
import { AuthShell } from '../../../auth-shell';
import { decideSourcingItem } from './actions';
import styles from '../../sourcing.module.css';

export const dynamic = 'force-dynamic';

interface Board {
  project_title: string;
  items: (SourcingItem & { decision_source?: 'client_link' | 'studio' | null })[] | null;
}

const notices: Record<string, string> = {
  approved: 'Thank you. Your approval is saved.',
  declined: 'Thank you. Your note is saved for the studio.',
  invalid: 'Add your name before you choose.',
  unavailable: 'That choice could not be saved. The terms may have changed, the item may already be decided or the link may have expired. Review the current details before trying again.'
};

function BoardUnavailable() {
  return <AuthShell layout="page">
    <div className={styles.publicHead}>
      <p className="eyebrow">Sourcing board</p>
      <h1>This board is temporarily unavailable</h1>
      <p className="prose" role="alert">We could not load your sourcing board just now. Your link is still valid. Try again in a moment, or email <a className="text-link" href="mailto:desk@ownsupport.co.uk">desk@ownsupport.co.uk</a> if it keeps happening.</p>
      <a className="button secondary" href="?retry=1">Try again</a>
    </div>
  </AuthShell>;
}

export default async function SourcingShare({ params, searchParams }: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const [{ token }, { notice }] = await Promise.all([params, searchParams]);
  if (!workerConfigured() || !/^[A-Za-z0-9_-]{43}$/.test(token)) notFound();

  const result = await systemClient().rpc('studio_sourcing_board', {
    link_hash: createHash('sha256').update(token).digest('hex')
  }).maybeSingle<Board>();
  const read = classifyClientRead(result);
  if (read.state === 'missing') notFound();
  if (read.state === 'unavailable') return <BoardUnavailable />;
  const data = read.data;

  const items = data.items ?? [];
  const rooms = [...new Set(items.map((item) => item.room))];

  return <AuthShell layout="page">
    <div className={styles.publicHead}>
      <p className="eyebrow">Sourcing board</p>
      <h1>{data.project_title}</h1>
      <p className="prose">Review the pieces selected for this project. Approve or decline each one, and add a note if you want to explain your choice.</p>
    </div>

    {notice && notices[notice] && <p className="notice" role={notice === 'invalid' || notice === 'unavailable' ? 'alert' : 'status'}>
      {notices[notice]}
    </p>}

    {items.length === 0
      ? <p className="empty">No pieces have been added yet. The studio will update this board.</p>
      : rooms.map((room) => <section className={styles.publicRoom} key={room}>
        <h2>{room}</h2>
        <ul className={styles.publicItems}>
          {items.filter((item) => item.room === room).map((item) => <li className={styles.publicItem} key={item.id}>
            {item.image_url
              ? <img src={item.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
              : <span className={styles.imageFallback}><ImageIcon size={20} aria-hidden /></span>}
            <div className={styles.publicBody}>
              <span className="status" data-status={sourcingStatusTone(item.status)}>{sourcingStatusLabel[item.status]}</span>
              <a href={item.url} target="_blank" rel="noreferrer">{item.title}<ExternalLink size={12} aria-hidden /></a>
              <p>{[
                item.supplier,
                formatSourcingQuantity(item),
                item.finish ? `Finish ${item.finish}` : null,
                item.lead_time ? `Lead time ${item.lead_time}` : null
              ].filter(Boolean).join(' · ')}</p>
              {item.terms_revision != null && canDecideSourcing(item.status)
                ? <details className={styles.decision}>
                  <summary>Approve or decline</summary>
                  <form className="stack" action={decideSourcingItem}>
                    <input type="hidden" name="token" value={token} />
                    <input type="hidden" name="item" value={item.id} />
                    <input type="hidden" name="revision" value={item.terms_revision} />
                    <p className="muted">Revision {item.terms_revision} · your decision applies to the details above.</p>
                    <label>Your name<input name="name" required maxLength={120} autoComplete="name" /></label>
                    <label>Note (optional)<textarea name="note" maxLength={500} rows={2} /></label>
                    <div className="project-buttons">
                      <button className="button" name="decision" value="approved">Approve</button>
                      <button className="button secondary" name="decision" value="declined">Decline</button>
                    </div>
                  </form>
                </details>
                : item.decision_source
                  ? <p>{sourcingDecisionLabel(item.status)}{item.decision_source === 'studio' ? ' by the studio'
                    : item.decided_by_name ? ` by ${item.decided_by_name}` : ''}.
                    {item.client_note ? ` “${item.client_note}”` : ''}</p>
                  : <p>{sourcingStatusLabel[item.status]}. The original decision details are not recorded on this board.</p>}
            </div>
          </li>)}
        </ul>
      </section>)}

    <p className="muted">Prices are shown in pounds. This link expires after 30 days.</p>
  </AuthShell>;
}
