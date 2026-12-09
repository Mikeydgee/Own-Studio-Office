'use client';

import { useEffect, useState } from 'react';
import { changePushSubscription } from './push-actions';

export function PushSettings({ publicKey }: { publicKey?: string }) {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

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
    try {
      if (!enabled && await Notification.requestPermission() !== 'granted') {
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
      } else if (publicKey) {
        const key = Uint8Array.from(atob(publicKey.replaceAll('-', '+').replaceAll('_', '/') + '='), (character) => character.charCodeAt(0));
        subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        if (!await changePushSubscription('enable', subscription.toJSON())) {
          await subscription.unsubscribe();
          throw new Error();
        }
        setEnabled(true);
      }
    } catch {
      setMessage('Push settings could not be saved on this device.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel integration">
    <h2>Push notifications</h2>
    <p>Receive review reminders and studio alerts on this device. On iPhone or iPad, open Studio Desk from the Home Screen.</p>
    {supported && (publicKey || enabled) ? <button className="button secondary project-action" onClick={change} disabled={busy}>
      {enabled ? 'Turn off push on this device' : 'Turn on push on this device'}
    </button> : <p className="muted">{publicKey ? 'Push is unavailable in this browser.' : 'Push setup required.'}</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
