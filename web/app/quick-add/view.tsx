'use client';

import { Plus, Send, StickyNote, Users, ClipboardList, X } from 'lucide-react';
import { useActionState, useEffect, useRef, useState } from 'react';
import { followupReasons } from '../../lib/followups';
import { nextTabIndex } from '../dialog-focus';
import { growthChannels } from '../../lib/growth';
import { isQuickAddKind, quickAddConfirmations, quickAddKinds, type QuickAddKind } from '../../lib/quick-add';
import { quickAdd, type QuickAddState } from './actions';

const kindIcons = {
  task: ClipboardList, lead: Users, note: StickyNote, followup: Send
} as const;

interface Context {
  projectId?: string;
  name?: string;
  email?: string;
}

/** Read the screen you are on so the box can fill in what it already knows. */
function readContext(): Context {
  try {
    const url = new URL(window.location.href);
    const projectId = url.pathname.match(/^\/projects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:$|\/)/i)?.[1];
    const name = url.searchParams.get('name')?.trim() || undefined;
    const email = url.searchParams.get('email')?.trim() || undefined;
    return { projectId, name, email };
  } catch {
    return {};
  }
}

export function QuickAdd({ owner, today }: { owner: boolean; today: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<QuickAddKind>('task');
  const [context, setContext] = useState<Context>({});
  const [state, action, pending] = useActionState(quickAdd, {} as QuickAddState);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const openPanel = () => {
    setContext(readContext());
    setOpen(true);
  };

  // Native <dialog>: showModal() puts the panel in the top layer and keeps
  // keyboard focus inside. Closing restores focus to the Quick add trigger.
  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : triggerRef.current;
      if (!node.open) node.showModal();
      const first = node.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])'
      );
      first?.focus();
      return;
    }
    if (node.open) node.close();
    const target = returnFocus.current;
    returnFocus.current = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }, [open]);

  const kinds = quickAddKinds.filter((item) => owner || (item.kind !== 'lead' && item.kind !== 'followup'));
  const current = kinds.find((item) => item.kind === kind) ?? kinds[0];

  return <>
    <button ref={triggerRef} className="quick-add-trigger" type="button" onClick={openPanel} aria-haspopup="dialog">
      <Plus size={17} aria-hidden /> Quick add
    </button>
    <dialog ref={dialogRef} className="quick-add-panel" aria-label="Quick add"
      onCancel={(event) => { event.preventDefault(); setOpen(false); }}>
      {open && <>
        <header>
          <div><p className="eyebrow">Without leaving this page</p><h2>Quick add</h2></div>
          <button className="quiet" type="button" onClick={() => setOpen(false)} aria-label="Close quick add"><X size={17} /></button>
        </header>
        <div className="quick-add-tabs" role="tablist" aria-label="What to add">
          {kinds.map((item, index) => {
            const Icon = kindIcons[item.kind];
            const selected = current.kind === item.kind;
            return <button type="button" role="tab" id={`quick-add-tab-${item.kind}`}
              aria-selected={selected} aria-controls={`quick-add-panel-${item.kind}`}
              tabIndex={selected ? 0 : -1} data-active={selected}
              ref={(node) => { tabRefs.current[item.kind] = node; }}
              key={item.kind} onClick={() => setKind(item.kind)}
              onKeyDown={(event) => {
                const next = nextTabIndex(event.key, index, kinds.length);
                if (next === null) return;
                event.preventDefault();
                const nextKind = kinds[next].kind;
                setKind(nextKind);
                tabRefs.current[nextKind]?.focus();
              }}>
              <Icon size={14} aria-hidden /> {item.label}
            </button>;
          })}
        </div>

        {context.name && <p className="quick-add-context">Using {context.name}{context.projectId ? ' · this project' : ''}</p>}

        <form action={action} className="stack" key={kind} role="tabpanel"
          id={`quick-add-panel-${kind}`} aria-labelledby={`quick-add-tab-${kind}`}>
          <input type="hidden" name="kind" value={kind} />
          {kind === 'task' && <>
            <label>Task<input name="title" required maxLength={160} autoFocus placeholder="Call the supplier about oak" /></label>
            <label>Detail<textarea name="detail" rows={2} maxLength={2000} placeholder="What needs doing" /></label>
            <label>Due<input name="due_on" type="date" defaultValue={today} /></label>
          </>}

          {kind === 'note' && <>
            <input type="hidden" name="project" value={context.projectId ?? ''} />
            <label>Note<textarea name="body" rows={4} required maxLength={2000} autoFocus
              placeholder="Window seat in oak, not painted. Check the lead time." /></label>
            <div className="form-grid">
              <label>Customer<input name="customer_name" maxLength={120} defaultValue={context.name ?? ''} placeholder="Optional" /></label>
              <label>Email<input name="customer_email" type="email" maxLength={254} defaultValue={context.email ?? ''} placeholder="Optional" /></label>
            </div>
          </>}

          {kind === 'lead' && <>
            <label>Lead<input name="name" required maxLength={120} autoFocus placeholder="Kitchen, West Bridgford" /></label>
            <div className="form-grid">
              <label>Contact<input name="customer_name" maxLength={120} defaultValue={context.name ?? ''} /></label>
              <label>Value (£)<input name="value" inputMode="decimal" placeholder="18000" /></label>
            </div>
            <div className="form-grid">
              <label>Channel<select name="channel" defaultValue="website">
                {Object.entries(growthChannels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select></label>
              <label>Next date<input name="next_on" type="date" defaultValue={today} /></label>
            </div>
            <label>Next step<input name="next_step" maxLength={300} placeholder="Send the fee proposal" /></label>
          </>}

          {kind === 'followup' && <>
            <label>Customer<input name="customer_name" required maxLength={120} autoFocus defaultValue={context.name ?? ''} /></label>
            <div className="form-grid">
              <label>Email<input name="customer_email" type="email" maxLength={254} defaultValue={context.email ?? ''} /></label>
              <label>Reason<select name="reason" defaultValue="reply">
                {Object.entries(followupReasons).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select></label>
            </div>
            <label>What to say<textarea name="detail" rows={3} required maxLength={500}
              placeholder="Ask whether the quote works, and offer a short call." /></label>
            <label>Due<input name="due_on" type="date" defaultValue={today} /></label>
          </>}

          {state.ok && isQuickAddKind(state.ok) && state.ok === kind &&
            <p className="quick-add-ok" role="status">{quickAddConfirmations[state.ok]}</p>}
          {state.error && <p className="quick-add-error" role="alert">{state.error}</p>}

          <button className="button" disabled={pending}>{pending ? 'Saving…' : current.action}</button>
        </form>
      </>}
    </dialog>
  </>;
}
