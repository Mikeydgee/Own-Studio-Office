'use client';

import { useActionState, useTransition, type FormEvent } from 'react';

/**
 * Run a server action from a normal onSubmit handler instead of the form
 * `action` prop. React only auto-resets uncontrolled fields for the form
 * action prop, so this keeps everything the owner typed when validation
 * returns an error.
 */
export function usePreservedFormAction<State>(
  action: (state: Awaited<State>, form: FormData) => State | Promise<State>,
  initial: Awaited<State>
) {
  const [state, dispatch, pending] = useActionState(action, initial);
  const [starting, startTransition] = useTransition();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || starting) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => { dispatch(data); });
  };
  return { state, pending: pending || starting, submit };
}
