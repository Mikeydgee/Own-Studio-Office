'use client';

import { useEffect } from 'react';
import {
  bucketForVital, deviceClassFromWidth, type WebBucket, type WebDeviceClass, type WebEventName, type WebRouteClass
} from '../lib/web-measurement';

interface WirePayload {
  event: WebEventName;
  route_class: WebRouteClass;
  duration_ms?: number | null;
  value_bucket?: WebBucket | null;
  device_class?: WebDeviceClass | null;
}

function measurementOptedOut() {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const dnt = nav.doNotTrack ?? (window as unknown as { doNotTrack?: string }).doNotTrack;
  return dnt === '1' || nav.globalPrivacyControl === true;
}

/** Send one aggregate event to the first-party beacon. Never throws. */
export function trackWebEvent(payload: WirePayload) {
  if (typeof window === 'undefined' || measurementOptedOut()) return;
  const body = JSON.stringify(payload);
  try {
    if (typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon('/api/events', blob)) return;
    }
    void fetch('/api/events', {
      method: 'POST', body, keepalive: true,
      headers: { 'content-type': 'application/json' }
    }).catch(() => {});
  } catch {
    // Measurement must never interfere with booking.
  }
}

export function trackBookingFormStart(routeClass: WebRouteClass = 'book') {
  if (typeof window === 'undefined') return;
  trackWebEvent({ event: 'booking_form_start', route_class: routeClass, device_class: deviceClassFromWidth(window.innerWidth) });
}

type Entry = { startTime?: number; value?: number; duration?: number; hadRecentInput?: boolean; interactionId?: number };

/**
 * Public-page measurement. Mount only on /book, /answers and /privacy.
 * Sends a page view and bucketed Core Web Vitals (LCP, CLS, INP) with no path,
 * query, referrer, token or personal data. Respects Do Not Track / GPC.
 */
export function WebMeasure({ routeClass }: { routeClass: WebRouteClass }) {
  useEffect(() => {
    if (measurementOptedOut()) return;
    trackWebEvent({ event: 'page_view', route_class: routeClass, device_class: deviceClassFromWidth(window.innerWidth) });

    let lcp: number | null = null;
    let inp: number | null = null;
    let cls = 0;
    let sawCls = false;
    const observers: PerformanceObserver[] = [];

    const observe = (type: string, handle: (entries: Entry[]) => void, extra: Record<string, unknown> = {}) => {
      if (typeof PerformanceObserver === 'undefined') return;
      try {
        const observer = new PerformanceObserver((list) => handle(list.getEntries() as unknown as Entry[]));
        observer.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
        observers.push(observer);
      } catch {
        // The browser does not support this entry type; skip it quietly.
      }
    };

    observe('largest-contentful-paint', (entries) => {
      for (const entry of entries) if (typeof entry.startTime === 'number') lcp = entry.startTime;
    });
    observe('layout-shift', (entries) => {
      for (const entry of entries) {
        if (entry.hadRecentInput) continue;
        if (typeof entry.value === 'number' && entry.value >= 0) { cls += entry.value; sawCls = true; }
      }
    });
    const rememberInp = (entries: Entry[]) => {
      for (const entry of entries) {
        if (typeof entry.duration !== 'number' || entry.duration < 0) continue;
        if (entry.interactionId !== undefined && entry.interactionId === 0) continue;
        inp = Math.max(inp ?? 0, entry.duration);
      }
    };
    observe('event', rememberInp, { durationThreshold: 16 });
    observe('first-input', rememberInp);

    let sent = false;
    const flush = () => {
      if (sent || measurementOptedOut()) return;
      sent = true;
      const device = deviceClassFromWidth(window.innerWidth);
      if (lcp !== null) {
        const ms = Math.round(Math.min(600_000, Math.max(0, lcp)));
        trackWebEvent({ event: 'web_vital_lcp', route_class: routeClass, duration_ms: ms, value_bucket: bucketForVital('web_vital_lcp', ms), device_class: device });
      }
      if (inp !== null) {
        const ms = Math.round(Math.min(600_000, Math.max(0, inp)));
        trackWebEvent({ event: 'web_vital_inp', route_class: routeClass, duration_ms: ms, value_bucket: bucketForVital('web_vital_inp', ms), device_class: device });
      }
      if (sawCls) {
        trackWebEvent({ event: 'web_vital_cls', route_class: routeClass, duration_ms: null, value_bucket: bucketForVital('web_vital_cls', cls), device_class: device });
      }
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      flush();
      for (const observer of observers) observer.disconnect();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [routeClass]);

  return null;
}
