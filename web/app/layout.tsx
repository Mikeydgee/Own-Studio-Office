import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import './studio.css';
import './business-loop.css';
import { NavigationLoader } from './navigation-loader';
import { PageLoader } from './page-loader';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Own. Studio Desk',
  description: 'Private workspace for Own. Interior Design',
  robots: { index: false, follow: false },
  icons: { icon: '/icon.png', apple: '/icon-192.png' },
  appleWebApp: { capable: true, title: 'Studio Desk' }
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en-GB"><body>
    <Suspense fallback={<PageLoader />}>{children}</Suspense>
    <Suspense fallback={null}><NavigationLoader /></Suspense>
  </body></html>;
}
