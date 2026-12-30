import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import { preload } from 'react-dom';
import './studio.css';
import './today/quiet-desk.css';
import { NavigationLoader } from './navigation-loader';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Own. Studio Desk',
  description: 'Private workspace for Own. Interior Design',
  robots: { index: false, follow: false },
  icons: { icon: '/icon.png', apple: '/icon-192.png' },
  appleWebApp: { capable: true, title: 'Studio Desk' }
};

// Own paper and night canvas for browser chrome.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f1ea' },
    { media: '(prefers-color-scheme: dark)', color: '#1c1a16' }
  ]
};

export default function Layout({ children }: { children: ReactNode }) {
  // The display face carries the above-the-fold heading on /sign-in and /book.
  preload('/cormorant-garamond.woff2', { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  return <html lang="en-GB"><body>
    {/* No Suspense here: a streamed shell would turn not-found pages into HTTP 200. */}
    {children}
    <Suspense fallback={null}><NavigationLoader /></Suspense>
  </body></html>;
}
