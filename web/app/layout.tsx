import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import './studio.css';
import './business-loop.css';
import './ibm-ui.css';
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

// Carbon White and g100 page backgrounds for browser chrome.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#161616' }
  ]
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en-GB"><body>
    <Suspense fallback={<PageLoader />}>{children}</Suspense>
    <Suspense fallback={null}><NavigationLoader /></Suspense>
  </body></html>;
}
