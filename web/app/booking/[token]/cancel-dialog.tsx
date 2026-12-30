'use client';

import { useEffect, useRef, useState } from 'react';
import { cancelClientBooking } from './actions';

/**
 * Client self-service cancellation needs a confirmation step. The trigger and
 * confirmation use a native dialog so Escape works, focus stays inside and
 * focus returns to the trigger when the dialog closes.
 */
export function CancelBooking({ token }: { token: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open) {
      if (!node.open) node.showModal();
      return;
    }
    if (node.open) node.close();
    trigger.current?.focus();
  }, [open]);

  return <>
    <button ref={trigger} type="button" className="button secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      Cancel booking
    </button>
    <dialog
      ref={dialog}
      className="booking-cancel-dialog"
      aria-labelledby="cancel-booking-title"
      onCancel={(event) => { event.preventDefault(); setOpen(false); }}
      onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
    >
      <h2 id="cancel-booking-title">Cancel this booking?</h2>
      <p>This cannot be undone. The studio will be told and your time will be released.</p>
      <div className="booking-cancel-actions">
        <form action={cancelClientBooking}>
          <input type="hidden" name="token" value={token} />
          <button className="button" type="submit">Yes, cancel my booking</button>
        </form>
        <button className="button secondary" type="button" onClick={() => setOpen(false)}>Keep my booking</button>
      </div>
    </dialog>
    <style>{`
      .booking-cancel-dialog {
        width: min(460px, calc(100vw - 28px));
        margin: auto;
        padding: 24px;
        border: 1px solid var(--rule, #d9d2c7);
        background: var(--card, #fffdf9);
        color: var(--ink, #241f1a);
      }
      .booking-cancel-dialog::backdrop { background: rgba(28, 26, 22, .48); }
      .booking-cancel-dialog h2 { font-size: 1.5rem; margin-bottom: 10px; }
      .booking-cancel-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
      .booking-cancel-actions form { margin: 0; }
    `}</style>
  </>;
}
