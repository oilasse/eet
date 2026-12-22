// Browser side of push notifications: subscribe through the service worker and keep the
// server's copy of places and preferences in step with the app.

import { PUSH_URL } from './config.js?v=202612220208';
import { settings } from './store.js?v=202612220208';

export const serverUrl = () => (settings.pushServer || PUSH_URL || '').replace(/\/+$/, '');

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// 'ok' | 'install' (iPhone, not added to Home Screen) | 'unsupported' | 'noserver'
export function support() {
  const api = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!api) return isIOS() && !standalone() ? 'install' : 'unsupported';
  if (isIOS() && !standalone()) return 'install';
  if (!serverUrl()) return 'noserver';
  return 'ok';
}

function keyBytes(b64) {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4);
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

async function post(path, body) {
  const r = await fetch(serverUrl() + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `server ${r.status}`);
  return j;
}

async function registration() {
  return navigator.serviceWorker.ready;
}

export async function subscription() {
  if (!('serviceWorker' in navigator)) return null;
  // `ready` never settles when no worker is registered, so ask first
  if (!(await navigator.serviceWorker.getRegistration())) return null;
  return (await registration()).pushManager.getSubscription();
}

// Must be called straight from a tap: iOS only shows the permission prompt for user actions.
export async function enable(body) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed');
  const r = await fetch(serverUrl() + '/vapid');
  if (!r.ok) throw new Error(`push server ${r.status}`);
  const { publicKey } = await r.json();
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  return post('/subscribe', { subscription: sub.toJSON(), ...body });
}

export async function update(body) {
  const sub = await subscription();
  if (!sub) return null;
  return post('/subscribe', { subscription: sub.toJSON(), ...body });
}

export async function disable() {
  const sub = await subscription();
  if (!sub) return;
  await post('/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

export async function test() {
  const sub = await subscription();
  if (!sub) throw new Error('Not subscribed on this device');
  return post('/test', { endpoint: sub.endpoint });
}

export async function briefTest() {
  const sub = await subscription();
  if (!sub) throw new Error('Not subscribed on this device');
  return post('/brief-test', { endpoint: sub.endpoint });
}

// reminders and timers on the push server
export async function remCall(path, body) {
  if (!serverUrl()) throw new Error('No push server');
  return post(path, body);
}

// what the server knows about this device: {registered, log, beat, queued, next, retrying}
export async function health() {
  const sub = await subscription();
  if (!sub) return { subscribed: false };
  return { subscribed: true, ...(await post('/health', { endpoint: sub.endpoint })) };
}

// headlines through the push server: {feeds:[{url, title, items:[{title, link, ts}], error}]}
export async function news(urls) {
  if (!serverUrl()) throw new Error('No push server');
  const q = new URLSearchParams();
  for (const u of urls) q.append('u', u);
  const r = await fetch(`${serverUrl()}/news?${q}`);
  if (!r.ok) throw new Error(`news ${r.status}`);
  return r.json();
}
