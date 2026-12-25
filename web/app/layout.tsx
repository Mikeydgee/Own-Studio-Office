import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import './studio.css';
import './business-loop.css';
import './google-ui.css';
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

// Material 3 colour scheme: the browser chrome follows the tonal surface in light and dark.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fef7ff' },
    { media: '(prefers-color-scheme: dark)', color: '#141218' }
  ]
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en-GB"><body>
    <Suspense fallback={<PageLoader />}>{children}</Suspense>
    <Suspense fallback={null}><NavigationLoader /></Suspense>
  </body></html>;
}
