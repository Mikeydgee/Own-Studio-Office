import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import './studio.css';
import './business-loop.css';
import './atlassian-ui.css';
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

// Atlassian light and dark surface colours for browser chrome.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8f8f8' },
    { media: '(prefers-color-scheme: dark)', color: '#18191a' }
  ]
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en-GB"><body>
    <Suspense fallback={<PageLoader />}>{children}</Suspense>
    <Suspense fallback={null}><NavigationLoader /></Suspense>
  </body></html>;
}
