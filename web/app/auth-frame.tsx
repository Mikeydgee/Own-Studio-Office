import Image from 'next/image';
import type { ReactNode } from 'react';
import type { DeskTheme } from './daybook/desk-theme';

export function Wordmark() {
  return <div className="brand">
    <Image src="/wordmark.png" alt="Own." width={76} height={19} priority />
    <span>Studio Desk</span>
  </div>;
}

/**
 * The Drafting Room frame for sign-in, MFA, booking and client pages. It is
 * presentational on purpose so the error page can use it on the client too.
 */
export function AuthFrame({ theme, layout = 'sheet', children }: {
  theme: DeskTheme;
  layout?: 'sheet' | 'page';
  children: ReactNode;
}) {
  return <div className={`daybook desk-auth auth-layout-${layout}`} data-desk-theme={theme}>
    <main className="auth-shell">
      <aside className="auth-brand">
        <Wordmark />
        <div className="auth-brand-copy">
          <p>Own. Interior Design<span className="period" aria-hidden="true" /></p>
          <span>Nottingham · Studio Desk</span>
        </div>
      </aside>
      <div className="auth-content">
        {layout === 'sheet' ? <div className="auth-sheet">{children}</div> : children}
      </div>
    </main>
  </div>;
}
