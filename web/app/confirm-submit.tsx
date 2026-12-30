'use client';

import { useEffect, useRef, useState } from 'react';

export interface ConfirmSubmitProps {
  /** Button text before confirmation. */
  label: string;
  /** Question shown in the inline confirmation. Name the record. */
  question: string;
  /** Submit button text inside the confirmation. */
  confirmLabel: string;
  /** Text of the button that closes the confirmation without submitting. */
  keepLabel?: string;
  /** Hidden fields sent when the confirmation submits. */
  fields?: Record<string, string>;
  /** Classes for the first button. Defaults to 'button secondary'. */
  className?: string;
  /** Classes for the confirm button. Defaults to 'button danger'. */
  confirmClassName?: string;
  /** Disable the first button, for pending forms. */
  disabled?: boolean;
  /** Optional name/value for the confirmation submit button. */
  submitName?: string;
  submitValue?: string;
  /** Accessible name for the confirmation group. */
  groupLabel?: string;
}

/**
 * Inline two-step confirm for destructive actions (UI-08). The first click
 * reveals a question that names the record. Cancel closes the question and
 * returns focus to the first button. Confirm submits the same form once.
 */
export function ConfirmSubmit({
  label, question, confirmLabel, keepLabel = 'Cancel', fields = {}, className = 'button secondary',
  confirmClassName = 'button danger', disabled = false, submitName, submitValue, groupLabel
}: ConfirmSubmitProps) {
  const [confirming, setConfirming] = useState(false);
  const firstRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      firstRef.current?.focus();
    }
  }, [confirming]);

  if (!confirming) {
    return <button
      ref={firstRef}
      type="button"
      className={className}
      disabled={disabled}
      aria-expanded={false}
      onClick={() => setConfirming(true)}
    >{label}</button>;
  }

  return <span className="confirm-inline" role="group" aria-label={groupLabel ?? question}>
    {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <span className="confirm-question">{question}</span>
    <button
      ref={confirmRef}
      type="submit"
      className={confirmClassName}
      name={submitName}
      value={submitValue}
    >{confirmLabel}</button>
    <button
      type="button"
      className="button secondary"
      onClick={() => { restoreFocus.current = true; setConfirming(false); }}
    >{keepLabel}</button>
  </span>;
}
