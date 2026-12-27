'use client';

import { useEffect, useRef, type TextareaHTMLAttributes } from 'react';

/** A textarea that grows with its content so the prepared reply is never cut off. */
export function AutoTextarea({ value, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function fit() {
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + 2}px`;
    }
    fit();
    window.addEventListener('resize', fit);
    document.fonts?.ready.then(fit).catch(() => undefined);
    return () => window.removeEventListener('resize', fit);
  }, [value]);

  return <textarea {...props} ref={ref} rows={2} value={value} />;
}
