'use client';

import { useEffect, useState } from 'react';
import type { IntegrationCard } from '../../lib/integrations-view';
import { changePushSubscription } from './push-actions';

export function PushSettings({ publicKey, card }: { publicKey?: string; card?: IntegrationCard }) {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;
    setSupported(true);
    void navigator.serviceWorker.getRegistration().then(async (registration) => {
      setEnabled(Boolean(await registration?.pushManager.getSubscription()));
    }).catch(() => {});
  }, []);

  async function change() {
    setBusy(true);
    setMessage('');
    setError(false);
    try {
      if (!enabled && await Notification.requestPermission() !== 'granted') {
        setError(true);
        setMessage('Allow notifications in your browser to enable push.');
        return;
      }
      const registration = await navigator.serviceWorker.register('/studio-sw.js');
      await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (enabled && subscription) {
        if (!await changePushSubscription('disable', subscription.toJSON())) throw new Error();
        await subscription.unsubscribe();
        setEnabled(false);
        setMessage('Push is off on this device.');
      } else if (publicKey) {
        const key = Uint8Array.from(atob(publicKey.replaceAll('-', '+').replaceAll('_', '/') + '='), (character) => character.charCodeAt(0));
        subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        if (!await changePushSubscription('enable', subscription.toJSON())) {
          await subscription.unsubscribe();
          throw new Error();
        }
        setEnabled(true);
        setMessage('Push is on for this device.');
      }
    } catch {
      setError(true);
      setMessage('Push settings could not be saved on this device.');
    } finally {
      setBusy(false);
    }
  }

  const configured = Boolean(publicKey);
  const label = configured ? 'Connected' : 'Setup required';
  return <section className="panel integration ix-card" id="card-push" aria-labelledby="push-title">
    <div className="integration-head"><span className="status" data-status={configured ? 'done' : 'attention'}>{label}</span></div>
    <h2 id="push-title">Push notifications</h2>
    <p>Receive review reminders and studio alerts on this device. On iPhone or iPad, open Studio Desk from the Home Screen.</p>
    <p className="ix-next"><strong>Next step:</strong> {card?.nextStep ?? (configured ? 'Turn push on for this device.' : 'Set STUDIO_VAPID_PUBLIC_KEY, STUDIO_VAPID_PRIVATE_KEY and STUDIO_VAPID_SUBJECT in Vercel, then deploy.')}</p>
    {!configured && <p className="ix-missing">Needs: <code>STUDIO_VAPID_PUBLIC_KEY</code>, <code>STUDIO_VAPID_PRIVATE_KEY</code>, <code>STUDIO_VAPID_SUBJECT</code>.</p>}
    {!supported && <p className="muted">{configured ? 'Push is unavailable in this browser.' : 'Push setup required.'}</p>}
    {supported && (configured || enabled) && <button className="button secondary project-action" onClick={change} disabled={busy}>
      {busy ? 'Checking this device…' : enabled ? 'Turn off push on this device' : 'Turn on push on this device'}
    </button>}
    {message && <p role={error ? 'alert' : 'status'} className={error ? 'notice' : 'security-notice'}>{message}</p>}
  </section>;
}
