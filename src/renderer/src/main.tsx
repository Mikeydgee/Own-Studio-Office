import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary, reportRendererFailure } from './components/ErrorBoundary';
import brandMark from '@brandkit/own/icon.png?url';
import wordmark from '@brandkit/own/wordmark.png?url';
import './design/global.css';
import './i18n';

// The code arrived and runs: main's boot watchdog reads this flag from the
// page on screen, so a page already replaced cannot answer for a new one
// (bootWatchdog.ts).
(window as Window & { __cthStarted?: boolean }).__cthStarted = true;

const favicon = document.createElement('link');
favicon.rel = 'icon';
favicon.type = 'image/png';
favicon.href = brandMark;
document.head.appendChild(favicon);

const splashMark = document.querySelector('#cth-splash .mk');
if (splashMark) {
  const img = document.createElement('img');
  img.src = wordmark;
  img.alt = "own.";
  img.style.cssText = 'width:114px;height:42px;padding:8px 12px;object-fit:contain;background:#1C1A16;display:block';
  splashMark.replaceWith(img);
}

// Errors outside a render (an event handler, a timer, a promise) are failure
// reports too (docs/designs/auto-report-failures.md).
window.addEventListener('error', (e) => reportRendererFailure('renderer-error', e.error));
window.addEventListener('unhandledrejection', (e) => reportRendererFailure('renderer-error', e.reason));

const root = document.getElementById('root');
if (!root) throw new Error('No root element');

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
