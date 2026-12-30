'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import {
  ArrowRight, CalendarClock, CalendarDays, Check, CircleAlert, Clock3, Download, ExternalLink,
  Mail, RefreshCw, X
} from 'lucide-react';
import { formatBookingDate } from '../../lib/booking';
import { bookingMailEvidence, type BookingMailEvidence } from '../../lib/commercial';
import {
  bookingMailRecordView, parseBookingMailEvent, repairActionLabel, repairWillDoText,
  type BookingCounts, type BookingDiaryGroup, type BookingDiaryItem, type BookingEmailPreview,
  type BookingMailRecord, type BookingPreviews, type BookingSyncPanel, type StatusTone
} from '../../lib/booking-diary';
import {
  decideReschedule, repairAllBookingCalendarSync, repairBookingCalendarSync, updateBooking
} from './actions';
import styles from './bookings.module.css';

export type BookingDialogPanel = 'details' | 'confirm' | 'cancel' | 'accept' | 'decline' | 'repair' | 'sync-all';

interface NoticeView {
  text: string;
  tone: 'status' | 'alert';
}

interface BookingEmailReceipt {
  booking_id: string;
  outbox_id: string;
  mail_kind: string;
  status: string;
  provider_accepted: boolean;
  sent_at: string | null;
  delivery_status: string | null;
  delivery_event_at: string | null;
  approved_at: string;
}

const receiptKinds: Record<string, string> = {
  confirmed: 'Confirmation', cancelled: 'Cancellation',
  reschedule_accepted: 'Accepted reschedule', reschedule_declined: 'Declined reschedule'
};

const receiptEvidenceLabels: Record<BookingMailEvidence, string> = {
  not_queued: 'No email queued', queued: 'Queued or sending', attention: 'Needs attention',
  accepted: 'Provider accepted, delivery unverified', delivered: 'Provider reported delivery',
  delayed: 'Provider reported a delay', bounced: 'Provider reported a bounce', complained: 'Provider reported a complaint'
};

interface BookingsViewProps {
  groups: BookingDiaryGroup[];
  counts: BookingCounts;
  syncPanel: BookingSyncPanel;
  total: number;
  mail: BookingMailRecord[];
  previews: Record<string, BookingPreviews>;
  receipts: BookingEmailReceipt[];
  receiptsUnavailable: boolean;
  owner: boolean;
  emailReady: boolean;
  unavailable: boolean;
  mailUnavailable: boolean;
  notice: NoticeView | null;
  openBooking: string | null;
  openPanel: BookingDialogPanel | null;
}

function statusLabel(status: string) {
  return status === 'pending' ? 'To confirm' : status === 'confirmed' ? 'Confirmed' : status === 'cancelled' ? 'Cancelled' : 'Booking';
}

function statusTone(status: string): StatusTone {
  return status === 'pending' ? 'attention' : status === 'confirmed' ? 'done' : 'failed';
}

function syncTone(state: string): StatusTone {
  if (state === 'healthy') return 'done';
  if (state === 'needs_sync') return 'failed';
  return 'attention';
}

function waiterText(waiter: BookingDiaryItem['waiter'], owner: boolean) {
  if (waiter === 'owner') return owner ? 'You' : 'The studio owner';
  if (waiter === 'calendar') return owner ? 'You and Google Calendar' : 'The studio owner and Google Calendar';
  if (waiter === 'email-setup') return owner ? 'You (connect email in Integrations)' : 'The studio owner (connect email)';
  return 'No one';
}

function repairCopy(action: BookingDiaryItem['sync']['action']) {
  if (action === 'create') {
    return 'Creates the missing Google Calendar event for this confirmed booking at its current time. It never sends a client email.';
  }
  if (action === 'update') {
    return 'Updates the Google Calendar event so it matches this booking at its current time. It never sends a client email.';
  }
  if (action === 'remove') {
    return 'Removes the Google Calendar event left behind by this cancelled booking. It never sends a client email.';
  }
  return repairWillDoText;
}

function Pill({ tone, children }: { tone: StatusTone; children: React.ReactNode }) {
  return <span className="status" data-status={tone}>{children}</span>;
}

function OutcomeBox({ step, icon, tone, label, detail, small }: {
  step: 'calendar' | 'email'; icon: React.ReactNode; tone: StatusTone; label: string; detail: string; small?: string | null;
}) {
  return <div className={styles.outcome} data-step={step}>
    <div className={styles.outcomeHead}>
      <span className={styles.outcomeLabel}>{icon}{step === 'calendar' ? 'Calendar' : 'Email'}</span>
      <Pill tone={tone}>{label}</Pill>
    </div>
    <p className={styles.outcomeDetail}>{detail}</p>
    {small && <small className={styles.outcomeSmall}>{small}</small>}
  </div>;
}

function EmailBlock({ preview, emailReady, owner }: {
  preview?: BookingEmailPreview; emailReady: boolean; owner: boolean;
}) {
  if (!preview) {
    return <p className={styles.warn} role="alert">
      The client email preview could not be prepared. Refresh the page before confirming.
    </p>;
  }
  const willQueue = emailReady && preview.ready;
  return <div className={styles.emailBlock}>
    {!emailReady && <p className={styles.warn} role="status">
      Email is not configured. The booking will still change, but no client email will be queued.{' '}
      {owner ? 'Connect email in Integrations to queue client emails.' : 'Ask the studio owner to connect email in Integrations.'}
    </p>}
    {emailReady && !preview.ready && <p className={styles.warn} role="alert">
      {preview.reason ?? 'This email cannot be queued yet.'} The booking will still change.
    </p>}
    <p className={styles.emailIntro}>
      {willQueue ? 'Exact client email that will be queued:' : 'Client email preview (not queued):'}
    </p>
    <dl className={styles.emailMeta}>
      <div><dt>To</dt><dd>{preview.recipient}</dd></div>
      <div><dt>Subject</dt><dd>{preview.subject || '(no subject)'}</dd></div>
    </dl>
    <pre className={styles.emailBody} tabIndex={0} aria-label="Email message">{preview.body || '(no message)'}</pre>
  </div>;
}

function ApprovalCheckbox({ preview }: { preview: BookingEmailPreview }) {
  return <label className={`checkbox ${styles.approval}`}>
    <input type="checkbox" name="approve_email" value="yes" required />
    <span>I have read this email and approve queueing it to <strong>{preview.recipient}</strong>.</span>
  </label>;
}

function BookingDialog({ eyebrow, title, meta, onClose, children }: {
  eyebrow: string; title: string; meta?: string | null; onClose: () => void; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className={styles.dialog} aria-labelledby="booking-dialog-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.dialogBody}>
      <header className={styles.dialogHead}>
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2 id="booking-dialog-title">{title}</h2>
          {meta && <p className={styles.dialogMeta}>{meta}</p>}
        </div>
        <button type="button" className={`quiet ${styles.dialogClose}`} onClick={onClose} aria-label="Close dialog">
          <X size={19} aria-hidden />
        </button>
      </header>
      {children}
    </div>
  </dialog>;
}

function Card({ item, owner, onTrigger, hrefFor }: {
  item: BookingDiaryItem;
  owner: boolean;
  onTrigger: (id: string) => void;
  hrefFor: (id: string, panel: BookingDialogPanel) => string;
}) {
  const { row, sync, mail } = item;
  const link = (panel: BookingDialogPanel, label: string, variant?: 'primary' | 'danger') =>
    <Link key={panel}
      className={`${styles.action} ${variant === 'primary' ? styles.actionPrimary : ''} ${variant === 'danger' ? styles.actionDanger : ''}`}
      href={hrefFor(row.id, panel)} scroll={false} prefetch={false} aria-haspopup="dialog"
      aria-label={`${label} for ${row.name}`}
      data-booking-trigger={row.id} onClick={() => onTrigger(row.id)}>{label}</Link>;
  const rescheduleWaiting = row.status !== 'cancelled' && row.reschedule_status === 'requested' && Boolean(item.requestedWhen);
  return <article className={styles.card} id={`booking-${row.id}`} data-group={item.group}>
    <div className={styles.cardHead}>
      <div className={styles.cardWhen}>
        <CalendarDays size={15} aria-hidden />
        <time dateTime={row.starts_at}>{item.when}</time>
        <span className={styles.kind}>{item.kindLabel}</span>
      </div>
      <div className={styles.cardStatuses}>
        <Pill tone={statusTone(row.status)}>{statusLabel(row.status)}</Pill>
        {row.reschedule_status === 'requested' && <Pill tone="attention">Reschedule requested</Pill>}
        {row.reschedule_status === 'accepted' && <Pill tone="done">Reschedule accepted</Pill>}
        {row.reschedule_status === 'declined' && <Pill tone="attention">Reschedule declined</Pill>}
      </div>
    </div>

    <h3 className={styles.cardName}>{row.name}</h3>
    <p className={styles.contact}><Mail size={13} aria-hidden /> {row.email}{row.phone ? ` · ${row.phone}` : ''}</p>

    {rescheduleWaiting && item.requestedWhen && <p className={styles.rescheduleLine}>
      The client asked to move to <strong>{item.requestedWhen}</strong>. The current time is {item.when}. The client is waiting for a decision.
    </p>}

    <p className={styles.nextStep}><strong>Next step:</strong> {item.nextStep}</p>
    {item.waiter !== 'nobody' && <p className={styles.waitsOn}><strong>Waits on:</strong> {waiterText(item.waiter, owner)}</p>}

    <div className={styles.outcomes}>
      <OutcomeBox step="calendar" icon={<CalendarClock size={14} aria-hidden />} tone={syncTone(sync.state)}
        label={sync.label} detail={sync.detail}
        small={sync.at ? `Last attempt ${formatBookingDate(sync.at)}` : null} />
      <OutcomeBox step="email" icon={<Mail size={14} aria-hidden />} tone={mail.tone}
        label={mail.label} detail={mail.detail} />
    </div>

    {!owner && item.ownerAction && <p className={styles.ownerNote}>
      Only the studio owner can confirm, cancel, decide a reschedule or repair the calendar.
    </p>}

    <div className={styles.cardActions}>
      {owner && row.status === 'pending' && link('confirm', 'Confirm', 'primary')}
      {owner && rescheduleWaiting && link('accept', 'Accept new time', row.status === 'pending' ? undefined : 'primary')}
      {owner && rescheduleWaiting && link('decline', 'Decline')}
      {owner && sync.action && link('repair', 'Repair calendar')}
      {link('details', 'Details & calendar')}
      {owner && row.status !== 'cancelled' && link('cancel', 'Cancel', 'danger')}
      {row.task_id && <Link className={styles.taskLink} href={`/?task=${row.task_id}#review`} prefetch={false}>
        Open task <ArrowRight size={13} aria-hidden />
      </Link>}
    </div>
  </article>;
}

export function BookingsView({
  groups, counts, syncPanel, total, mail, previews, receipts, receiptsUnavailable, owner, emailReady, unavailable, mailUnavailable, notice,
  openBooking, openPanel
}: BookingsViewProps) {
  const router = useRouter();
  const pathname = usePathname();
  const lastTrigger = useRef<string | null>(null);
  const wasOpen = useRef(false);

  const allItems = groups.flatMap((group) => group.items);
  const openItem = openBooking ? allItems.find((item) => item.row.id === openBooking) ?? null : null;
  const activePanel: BookingDialogPanel | null = openPanel === 'sync-all'
    ? (syncPanel.needsSync > 0 ? 'sync-all' : null)
    : openItem && openPanel ? openPanel : null;

  useEffect(() => {
    if (activePanel) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const id = lastTrigger.current;
    lastTrigger.current = null;
    if (!id) return;
    requestAnimationFrame(() => {
      const selector = id === 'sync-all'
        ? '[data-booking-trigger="sync-all"]'
        : `[data-booking-trigger="${id}"]`;
      document.querySelector<HTMLElement>(selector)?.focus();
    });
  }, [activePanel]);

  const closeDialog = () => router.push(pathname, { scroll: false });
  const hrefFor = (id: string, panel: BookingDialogPanel) =>
    `${pathname}?booking=${encodeURIComponent(id)}&panel=${panel}`;
  const remember = (id: string | null) => { lastTrigger.current = id; };

  const visibleGroups = groups.filter((group) => group.key !== 'history' || group.items.length > 0);
  const overview = [
    { key: 'confirm', label: 'Requests to confirm', count: counts.toConfirm, note: counts.toConfirm ? 'Confirm or cancel' : 'Nothing waiting', icon: <CircleAlert size={15} aria-hidden /> },
    { key: 'reschedule', label: 'Reschedules waiting', count: counts.reschedules, note: counts.reschedules ? 'Accept or decline' : 'Nothing waiting', icon: <CalendarClock size={15} aria-hidden /> },
    { key: 'calendar', label: 'Calendar sync issues', count: counts.calendarIssues, note: counts.calendarIssues ? 'Repair the event' : 'All in sync', icon: <RefreshCw size={15} aria-hidden /> },
    { key: 'upcoming', label: 'Upcoming confirmed', count: counts.upcoming, note: counts.upcoming ? 'In time order' : 'None upcoming', icon: <Clock3 size={15} aria-hidden /> }
  ] as const;

  return <>
    <header className="page-heading">
      <div>
        <p className="eyebrow">Studio diary</p>
        <h1>Bookings<span className="period">.</span></h1>
        <p>Requests, reschedules, calendar sync and confirmed visits in the order they need a person.</p>
      </div>
      <Link className="button secondary" href="/book" prefetch={false}>Open booking page</Link>
    </header>

    {notice && <p className="notice" role={notice.tone}>{notice.text}</p>}
    {unavailable && <p className="notice" role="alert">Bookings could not be loaded. Refresh to try again.</p>}
    {!unavailable && mailUnavailable && <p className="notice" role="alert">
      Email outcomes could not be loaded. Calendar and booking details are still shown.
    </p>}

    {!unavailable && total > 0 && <nav className={styles.overview} aria-label="Diary groups">
      {overview.map((item) => <a key={item.key} href={`#group-${item.key}`} className={styles.overviewCard}
        data-tone={item.count > 0 ? 'attention' : 'clear'}>
        <span className={styles.overviewLabel}>{item.icon}{item.label}</span>
        <strong>{item.count}</strong>
        <small>{item.note}</small>
      </a>)}
    </nav>}

    {!unavailable && total > 0 && <section className={`panel ${styles.syncPanel}`} aria-labelledby="calendar-sync-heading">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Calendar sync</p>
          <h2 id="calendar-sync-heading">{syncPanel.headline}</h2>
        </div>
        {owner && syncPanel.needsSync > 0 && <Link
          className={`button ${styles.syncButton}`}
          href={`${pathname}?panel=sync-all`} scroll={false} prefetch={false} aria-haspopup="dialog"
          data-booking-trigger="sync-all" onClick={() => remember('sync-all')}>
          <RefreshCw size={15} aria-hidden /> Sync all that need it
        </Link>}
      </div>
      <div className={styles.syncBody}>
        <p className={styles.syncSummary}>
          {syncPanel.healthy} healthy
          {syncPanel.notConnected > 0 && ` · ${syncPanel.notConnected} calendar not connected`}
          {syncPanel.failed > 0 && ` · ${syncPanel.failed} with a missing or out-of-date event`}
          {syncPanel.pending > 0 && ` · ${syncPanel.pending} waiting for confirmation`}
        </p>
        <div className={styles.syncColumns}>
          <div>
            <h3 className={styles.subHeading}>What needs fixing</h3>
            <ul className={styles.bullets}>
              {syncPanel.whatNeedsFixing.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
          <div>
            <h3 className={styles.subHeading}>What a repair will do</h3>
            <p>{syncPanel.whatRepairWillDo}</p>
          </div>
        </div>
        {owner && syncPanel.notConnected > 0 && <p className={styles.inlineNote}>
          Google Calendar is not connected. <Link className="text-link" href="/integrations" prefetch={false}>Connect Google Calendar in Integrations</Link> if a repair reports that it is not connected.
        </p>}
        {!owner && syncPanel.needsSync > 0 && <p className={styles.ownerNote}>
          Only the studio owner can repair calendar sync.
        </p>}
      </div>
    </section>}

    {!unavailable && total === 0 && <section className="panel">
      <p className="empty">No bookings yet. The public page is at <Link className="text-link" href="/book" prefetch={false}>/book</Link>.</p>
    </section>}

    {!unavailable && total > 0 && <div className={styles.groups}>
      {visibleGroups.map((group) => <section key={group.key} id={`group-${group.key}`} className={styles.group}
        aria-labelledby={`group-${group.key}-title`}>
        <div className={styles.groupHead}>
          <p className="eyebrow">
            {group.items.length === 0 ? 'Nothing waiting' : `${group.items.length} ${group.items.length === 1 ? 'booking' : 'bookings'}`}
          </p>
          <h2 id={`group-${group.key}-title`}>{group.title}</h2>
          <p className={styles.groupDescription}>{group.description}</p>
        </div>
        {group.items.length > 0
          ? <div className={styles.cards}>
            {group.items.map((item) => <Card key={item.row.id} item={item} owner={owner}
              onTrigger={(id) => remember(id)} hrefFor={hrefFor} />)}
          </div>
          : <p className={styles.groupEmpty}>
            <Check size={15} aria-hidden /> {group.empty}
          </p>}
      </section>)}
    </div>}

    {activePanel && (activePanel === 'sync-all' || openItem) && <BookingDialog
      eyebrow={activePanel === 'details' && openItem ? 'Booking details' : activePanel === 'sync-all' ? 'Calendar sync' : activePanel === 'confirm' ? 'Requests to confirm'
        : activePanel === 'cancel' ? 'Cancel booking' : activePanel === 'accept' || activePanel === 'decline' ? 'Reschedule waiting' : 'Calendar sync'}
      title={activePanel === 'details' && openItem ? openItem.row.name : activePanel === 'sync-all' ? 'Sync calendar events'
        : activePanel === 'confirm' ? 'Confirm booking' : activePanel === 'cancel' ? 'Cancel this booking'
          : activePanel === 'accept' ? 'Accept the new time' : activePanel === 'decline' ? 'Decline the reschedule'
            : 'Repair calendar event'}
      meta={openItem ? `${openItem.when} · ${openItem.kindLabel} · ${statusLabel(openItem.row.status)}` : null}
      onClose={closeDialog}>
      <DialogContent panel={activePanel} item={openItem} syncPanel={syncPanel} mail={mail}
        mailUnavailable={mailUnavailable} previews={previews} receipts={receipts} receiptsUnavailable={receiptsUnavailable}
        owner={owner} emailReady={emailReady}
        notice={notice} hrefFor={hrefFor} onTrigger={remember} onClose={closeDialog} />
    </BookingDialog>}
  </>;
}

function DialogContent({ panel, item, syncPanel, mail, mailUnavailable, previews, receipts, receiptsUnavailable, owner, emailReady, notice, hrefFor, onTrigger, onClose }: {
  panel: BookingDialogPanel;
  item: BookingDiaryItem | null;
  syncPanel: BookingSyncPanel;
  mail: BookingMailRecord[];
  mailUnavailable: boolean;
  previews: Record<string, BookingPreviews>;
  receipts: BookingEmailReceipt[];
  receiptsUnavailable: boolean;
  owner: boolean;
  emailReady: boolean;
  notice: NoticeView | null;
  hrefFor: (id: string, panel: BookingDialogPanel) => string;
  onTrigger: (id: string | null) => void;
  onClose: () => void;
}) {
  if (panel === 'sync-all') {
    if (!owner) return <p className="notice" role="alert">Only the studio owner can repair calendar sync.</p>;
    return <div className={styles.dialogStack}>
      <p>The studio diary has <strong>{syncPanel.needsSync} {syncPanel.needsSync === 1 ? 'booking' : 'bookings'}</strong> that need calendar sync.</p>
      <section>
        <h3 className={styles.subHeading}>What needs fixing</h3>
        <ul className={styles.issueList}>
          {syncPanel.issues.map((issue) => <li key={issue.id}>
            <div className={styles.issueHead}>
              <strong>{issue.name}</strong>
              <span className={styles.issueLabel}>{issue.label}</span>
            </div>
            <p>{issue.detail}</p>
            {issue.at && <small>Last attempt {formatBookingDate(issue.at)}</small>}
          </li>)}
        </ul>
      </section>
      <section>
        <h3 className={styles.subHeading}>What a repair will do</h3>
        <p>{repairWillDoText}</p>
      </section>
      {syncPanel.notConnected > 0 && <p className={styles.warn}>
        Google Calendar is not connected for {syncPanel.notConnected} of these bookings. Connect it in{' '}
        <Link className="text-link" href="/integrations" prefetch={false}>Integrations</Link> before repairing if the repair reports that it is not connected.
      </p>}
      <form action={repairAllBookingCalendarSync} className={styles.formActions}>
        <button className="button" type="submit">Sync {syncPanel.needsSync} {syncPanel.needsSync === 1 ? 'booking' : 'bookings'}</button>
        <button className="button secondary" type="button" onClick={onClose}>Close</button>
      </form>
    </div>;
  }
  if (!item) return null;
  const { row, sync } = item;
  const preview = previews[row.id] ?? {};
  const backToDetails = (label = 'Back to details') =>
    <Link className="button secondary" href={hrefFor(row.id, 'details')} scroll={false} prefetch={false}
      data-booking-trigger={row.id} onClick={() => onTrigger(row.id)}>{label}</Link>;
  const ownerOnly = <p className="notice" role="alert">Only the studio owner can change this booking.</p>;

  if (panel === 'confirm') {
    if (!owner) return ownerOnly;
    if (row.status !== 'pending') {
      return <div className={styles.dialogStack}>
        <p className="notice" role="status">This booking is not waiting for confirmation. Refresh and check the booking.</p>
        <div className={styles.formActions}>{backToDetails()}</div>
      </div>;
    }
    const confirmPreview = preview.confirm;
    const willQueue = emailReady && Boolean(confirmPreview?.ready);
    return <form action={updateBooking} className="stack">
      <input type="hidden" name="booking" value={row.id} />
      <input type="hidden" name="operation" value="confirm" />
      <input type="hidden" name="manage_token" value={preview.manage_token ?? ''} />
      <p>Confirm <strong>{row.name}</strong> for <strong>{item.when}</strong>. The studio calendar event is created if it is missing and Google Calendar is connected. The calendar and email outcomes are reported separately.</p>
      <EmailBlock preview={confirmPreview} emailReady={emailReady} owner={owner} />
      {willQueue && confirmPreview && <ApprovalCheckbox preview={confirmPreview} />}
      <div className={styles.formActions}>
        <button className="button" type="submit">{willQueue ? 'Confirm and queue email' : 'Confirm booking'}</button>
        {backToDetails()}
      </div>
    </form>;
  }

  if (panel === 'cancel') {
    if (!owner) return ownerOnly;
    if (row.status === 'cancelled') {
      return <div className={styles.dialogStack}>
        <p className="notice" role="status">This booking is already cancelled. No second cancellation email is sent.</p>
        <div className={styles.formActions}>{backToDetails()}</div>
      </div>;
    }
    const cancelPreview = preview.cancel;
    const willQueue = emailReady && Boolean(cancelPreview?.ready);
    return <form action={updateBooking} className="stack">
      <input type="hidden" name="booking" value={row.id} />
      <input type="hidden" name="operation" value="cancel" />
      <input type="hidden" name="manage_token" value={preview.manage_token ?? ''} />
      <p className={styles.warnBox} role="note">
        <strong>This cannot be undone.</strong> The booking is marked cancelled. Its Google Calendar event is removed when one is recorded and the calendar is connected. A second cancel sends no second email.
      </p>
      <p>Cancelling <strong>{row.name}</strong> at <strong>{item.when}</strong>.</p>
      <EmailBlock preview={cancelPreview} emailReady={emailReady} owner={owner} />
      {willQueue && cancelPreview && <ApprovalCheckbox preview={cancelPreview} />}
      <div className={styles.formActions}>
        <button className="button" type="submit">{willQueue ? 'Cancel booking and queue email' : 'Cancel booking'}</button>
        {backToDetails('Keep the booking')}
      </div>
    </form>;
  }

  if (panel === 'accept' || panel === 'decline') {
    if (!owner) return ownerOnly;
    const requested = row.status !== 'cancelled' && row.reschedule_status === 'requested' && row.requested_starts_at;
    if (!requested) {
      return <div className={styles.dialogStack}>
        <p className="notice" role="status">This booking has no reschedule request waiting for a decision. Refresh and check the booking.</p>
        <div className={styles.formActions}>{backToDetails()}</div>
      </div>;
    }
    const decisionPreview = panel === 'accept' ? preview.accept : preview.decline;
    const willQueue = emailReady && Boolean(decisionPreview?.ready);
    return <form action={decideReschedule} className="stack">
      <input type="hidden" name="booking" value={row.id} />
      <input type="hidden" name="decision" value={panel} />
      <input type="hidden" name="requested" value={row.requested_starts_at ?? ''} />
      <input type="hidden" name="manage_token" value={preview.manage_token ?? ''} />
      {panel === 'accept'
        ? <p>Move this booking from <strong>{item.when}</strong> to <strong>{item.requestedWhen}</strong>. The calendar event is moved (or created if missing), the reschedule task closes, and the calendar and email outcomes are reported separately.</p>
        : <p>Keep the original time, <strong>{item.when}</strong>. The calendar event is not changed, the reschedule task closes, and the reschedule reply email is handled separately from the calendar.</p>}
      <EmailBlock preview={decisionPreview} emailReady={emailReady} owner={owner} />
      {willQueue && decisionPreview && <ApprovalCheckbox preview={decisionPreview} />}
      <div className={styles.formActions}>
        <button className="button" type="submit">
          {panel === 'accept'
            ? (willQueue ? 'Accept and queue email' : 'Accept new time')
            : (willQueue ? 'Decline and queue email' : 'Decline request')}
        </button>
        {backToDetails()}
      </div>
    </form>;
  }

  if (panel === 'repair') {
    if (!owner) return ownerOnly;
    if (!sync.needsRepair) {
      return <div className={styles.dialogStack}>
        <p className="notice" role="status">This booking calendar is already in sync. No repair is needed.</p>
        <div className={styles.formActions}>{backToDetails()}</div>
      </div>;
    }
    return <div className={styles.dialogStack}>
      <div className={styles.repairState}>
        <Pill tone={syncTone(sync.state)}>{sync.label}</Pill>
        <span>{sync.detail}</span>
        {sync.at && <small>Last attempt {formatBookingDate(sync.at)}</small>}
      </div>
      <section className={styles.infoBox}>
        <h3 className={styles.subHeading}>What needs fixing</h3>
        <p><strong>{row.name}</strong> · {item.kindLabel} · {item.when}. {sync.detail}</p>
      </section>
      <section className={styles.infoBox}>
        <h3 className={styles.subHeading}>What a repair will do</h3>
        <p>{repairCopy(sync.action)}</p>
      </section>
      {sync.state === 'not_connected' && <p className={styles.warn}>
        Google Calendar is not connected. <Link className="text-link" href="/integrations" prefetch={false}>Connect Google Calendar in Integrations</Link> before a repair can create, update or remove an event.
      </p>}
      {sync.action
        ? <form action={repairBookingCalendarSync} className={styles.formActions}>
          <input type="hidden" name="booking" value={row.id} />
          <button className="button" type="submit"><RefreshCw size={15} aria-hidden /> {repairActionLabel(sync.action)}</button>
          {backToDetails()}
        </form>
        : <div className={styles.formActions}>
          <p className="muted">A calendar repair is already running for this booking. Refresh in a moment.</p>
          {backToDetails()}
        </div>}
      <p className={styles.smallNote}>No client email is sent by a calendar repair.</p>
    </div>;
  }

  // Details panel.
  const bookingMailRecords = mail.flatMap((record) => {
    const parsed = parseBookingMailEvent(record.source_event);
    if (!parsed || parsed.bookingId !== row.id) return [];
    const view = bookingMailRecordView(record, row.email);
    return view ? [view] : [];
  });
  const dialogLink = (panelName: BookingDialogPanel, label: string, variant?: 'primary' | 'danger') =>
    <Link key={panelName}
      className={`${styles.action} ${variant === 'primary' ? styles.actionPrimary : ''} ${variant === 'danger' ? styles.actionDanger : ''}`}
      href={hrefFor(row.id, panelName)} scroll={false} prefetch={false} aria-haspopup="dialog"
      aria-label={`${label} for ${row.name}`}
      data-booking-trigger={row.id} onClick={() => onTrigger(row.id)}>{label}</Link>;
  const rescheduleWaiting = row.status !== 'cancelled' && row.reschedule_status === 'requested' && Boolean(item.requestedWhen);

  return <div className={styles.dialogStack}>
    {notice && <p className="notice" role={notice.tone}>{notice.text}</p>}

    <div className={styles.detailSummary}>
      <p className={styles.nextStep}><strong>Next step:</strong> {item.nextStep}</p>
      {item.waiter !== 'nobody' && <p className={styles.waitsOn}><strong>Waits on:</strong> {waiterText(item.waiter, owner)}</p>}
      {rescheduleWaiting && item.requestedWhen && <p className={styles.rescheduleLine}>
        The client asked to move to <strong>{item.requestedWhen}</strong>. The current time is {item.when}. The client is waiting for a decision.
      </p>}
    </div>

    <div className={styles.outcomes}>
      <OutcomeBox step="calendar" icon={<CalendarClock size={14} aria-hidden />} tone={syncTone(sync.state)}
        label={sync.label} detail={sync.detail}
        small={sync.at ? `Last attempt ${formatBookingDate(sync.at)}` : null} />
      <OutcomeBox step="email" icon={<Mail size={14} aria-hidden />} tone={item.mail.tone}
        label={item.mail.label} detail={item.mail.detail} />
    </div>

    {owner && item.mail.taskId && <p>
      <Link className="text-link" href={`/?task=${item.mail.taskId}#review`} prefetch={false}>
        Open email task on Today <ArrowRight size={13} aria-hidden />
      </Link>
    </p>}

    <section>
      <h3 className={styles.subHeading}>Booking details</h3>
      <dl className={styles.detailGrid}>
        <div><dt>Status</dt><dd>{statusLabel(row.status)}{row.cancelled_via === 'client' ? ' by the client' : ''}</dd></div>
        <div><dt>When</dt><dd><time dateTime={row.starts_at}>{item.when}</time> · Europe/London</dd></div>
        <div><dt>Service</dt><dd>{item.kindLabel}</dd></div>
        <div><dt>Name</dt><dd>{row.name}</dd></div>
        <div><dt>Email</dt><dd>{row.email}</dd></div>
        <div><dt>Phone</dt><dd>{row.phone || 'Not given'}</dd></div>
      </dl>
    </section>

    <section>
      <h3 className={styles.subHeading}>Internal notes</h3>
      {row.notes ? <p className={`prose ${styles.notes}`}>{row.notes}</p> : <p className="muted">No notes from the client.</p>}
      <p className={styles.smallNote}>Internal notes stay on the studio page and are never shown on the public or client pages.</p>
    </section>

    <section>
      <h3 className={styles.subHeading}>Add to calendar</h3>
      {item.exportOffer.available && item.exportOffer.links
        ? <div className={styles.exportLinks}>
          <a className="button secondary" href={item.exportOffer.links.ics_path} download={item.exportOffer.links.ics_filename}>
            <Download size={14} aria-hidden /> Download .ics
          </a>
          <a className="button secondary" href={item.exportOffer.links.google_url} target="_blank" rel="noreferrer">
            Google Calendar <ExternalLink size={13} aria-hidden />
          </a>
          <a className="button secondary" href={item.exportOffer.links.outlook_url} target="_blank" rel="noreferrer">
            Outlook <ExternalLink size={13} aria-hidden />
          </a>
        </div>
        : <p className="muted">{item.exportOffer.reason ?? 'Calendar export is not available for this booking.'}</p>}
    </section>

    <section>
      <h3 className={styles.subHeading}>Studio tasks</h3>
      <div className={styles.taskLinks}>
        {row.task_id && <Link className="text-link" href={`/?task=${row.task_id}#review`} prefetch={false}>
          Open the booking task on Today <ArrowRight size={13} aria-hidden />
        </Link>}
        {item.rescheduleTaskId && <Link className="text-link" href={`/?task=${item.rescheduleTaskId}#review`} prefetch={false}>
          Open the reschedule task on Today <ArrowRight size={13} aria-hidden />
        </Link>}
        {!row.task_id && !item.rescheduleTaskId && <p className="muted">No studio task is linked to this booking yet.</p>}
      </div>
    </section>

    <section>
      <h3 className={styles.subHeading}>Email history</h3>
      {mailUnavailable
        ? <p className={styles.warn}>Email outcomes could not be loaded. Refresh to try again.</p>
        : bookingMailRecords.length
          ? <ul className={styles.mailHistory}>
            {bookingMailRecords.map((record) => <li key={record.sourceEvent}>
              <div className={styles.mailHistoryHead}>
                <strong>{record.name}</strong>
                <Pill tone={record.tone}>{record.label}</Pill>
              </div>
              <p className="muted">{record.detail}</p>
              {owner && <Link className="text-link" href={`/?task=${record.taskId}#review`} prefetch={false}>
                Open email task <ArrowRight size={12} aria-hidden />
              </Link>}
            </li>)}
          </ul>
          : <p className="muted">No client email has been queued for this booking yet.</p>}
    </section>

    {owner && <section>
      <h3 className={styles.subHeading}>Booking email receipts</h3>
      {receiptsUnavailable
        ? <p className={styles.warn}>Email receipt could not be checked. Refresh to try again.</p>
        : (() => {
          const bookingReceipts = receipts.filter((receipt) => receipt.booking_id === row.id);
          return bookingReceipts.length
            ? <ul className={styles.mailHistory}>
              {bookingReceipts.map((receipt) => {
                const evidence = bookingMailEvidence({ ...receipt, provider_id: receipt.provider_accepted ? 'recorded' : null });
                const at = evidence === 'accepted' ? receipt.sent_at : receipt.delivery_event_at;
                return <li key={receipt.outbox_id}>
                  <div className={styles.mailHistoryHead}>
                    <strong>{receiptKinds[receipt.mail_kind] ?? 'Booking email'}</strong>
                    <span>{receiptEvidenceLabels[evidence]}</span>
                  </div>
                  {at && <p className="muted"><time dateTime={at}>{formatBookingDate(at)}</time></p>}
                </li>;
              })}
            </ul>
            : <p className="muted">No booking email found for this entry.</p>;
        })()}
    </section>}

    {item.ownerAction && <footer className={styles.dialogActions}>
      {owner
        ? <>
          {row.status === 'pending' && dialogLink('confirm', 'Confirm booking', 'primary')}
          {rescheduleWaiting && dialogLink('accept', 'Accept new time', row.status === 'pending' ? undefined : 'primary')}
          {rescheduleWaiting && dialogLink('decline', 'Decline reschedule')}
          {sync.action && dialogLink('repair', 'Repair calendar')}
          {row.status !== 'cancelled' && dialogLink('cancel', 'Cancel booking', 'danger')}
        </>
        : <p className={styles.ownerNote}>Only the studio owner can confirm, cancel, decide a reschedule or repair the calendar.</p>}
    </footer>}
  </div>;
}
