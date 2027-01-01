import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import { requireMember } from '../../lib/access';
import { noticeLabel, noticePath } from '../../lib/notice-target';
import { ownerAlertCopy, type OwnerNoticePayload } from '../../lib/owner-notifications';
import { ukDate } from '../../lib/studio';
import { clearOwnerAlert, clearOwnerAlerts } from './actions';

interface AlertRow {
  id: string;
  kind: string;
  payload: OwnerNoticePayload;
  created_at: string;
}

export async function OwnerNoticeBar() {
  const { db, owner } = await requireMember();
  if (!owner) return null;
  const { data } = await db.rpc('studio_owner_alerts');
  const alerts = (data ?? []) as AlertRow[];
  if (!alerts.length) return null;

  return <section className="notice-bar" aria-label="Studio alerts">
    <details>
      <summary>
        <CircleAlert size={16} aria-hidden />
        <strong>{alerts.length === 1 ? '1 studio alert' : `${alerts.length} studio alerts`}</strong>
        <span className="notice-bar-review">Review</span>
      </summary>
      <div className="notice-bar-list">
        {alerts.map((alert) => {
          const [title, body] = ownerAlertCopy(alert.kind, alert.payload);
          const target = noticePath(alert.kind, alert.payload);
          return <article className="notice-bar-item" key={alert.id}>
            <div>
              <strong>{title}</strong>
              <p>{body}</p>
              {target !== '/' && <Link className="text-link" href={target}>{noticeLabel(alert.kind)}</Link>}
              <small>{ukDate.format(new Date(alert.created_at))}</small>
            </div>
            <form action={clearOwnerAlert}>
              <input type="hidden" name="alert" value={alert.id} />
              <button className="quiet notice-clear" aria-label={`Clear ${title}`}>Clear</button>
            </form>
          </article>;
        })}
        <div className="notice-bar-actions">
          <form action={clearOwnerAlerts}>
            <button className="button secondary">Clear all</button>
          </form>
        </div>
      </div>
    </details>
  </section>;
}
