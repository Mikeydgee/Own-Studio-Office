import Image from 'next/image';
import type { ReactNode } from 'react';
import type { DeskTheme } from './daybook/desk-theme';

/** The own. Interior Design lockup: ink on Day light, paper on Evening. */
export function Wordmark({ theme = 'evening' }: { theme?: DeskTheme }) {
  return <div className="brand">
    <Image src={theme === 'day' ? '/own-light.png' : '/own-dark.png'} alt="Own. Interior Design"
      width={1200} height={406} sizes="(max-width: 640px) 110px, 176px" priority />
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
        <Wordmark theme={theme} />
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
