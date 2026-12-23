import Image from 'next/image';
import type { ReactNode } from 'react';

/** PERF-12: public pages import only this small shell, not the workspace shell. */
export function Wordmark() {
  return <div className="brand">
    <Image src="/wordmark.png" alt="Own." width={76} height={19} priority />
    <span>Studio Desk</span>
  </div>;
}

export function AuthShell({ children }: { children: ReactNode }) {
  return <main className="auth-shell">
    <div className="auth-brand"><Wordmark /><p>Own. Interior Design</p></div>
    <div className="auth-content">{children}</div>
  </main>;
}
