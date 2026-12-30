import { interruptsSignIn } from './accountStorage';
import { safeLocalStorage } from './safeStorage';

/** The document sets this once. Provider responses, query parameters and drafts never select the API. */
function readHostedPopupOrigin() {
  if (typeof document === 'undefined' || window.top !== window) return null;
  // The desktop app signs in through the system browser. Its 1.0 shell exposes no bridge here, only Electron's UA.
  if (/\bElectron\/\d/.test(navigator.userAgent)) return null;
  const markers = document.head.querySelectorAll('meta[data-hosted-popup-origin]');
  if (markers.length !== 1) return null;
  const value = markers[0].getAttribute('data-hosted-popup-origin');
  if (!value || value !== markers[0].getAttribute('data-hosted-popup-issuer') || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === 'https:' && url.origin === value && url.origin !== window.location.origin ? value : null;
}

export const hostedPopupApi = readHostedPopupOrigin();
const key = 'om.hosted-popup.owner.v1';
let cancelLocal: (() => void) | undefined;
const listeners = new Set<() => void>();

export function hostedPopupPending(): boolean {
  if (!hostedPopupApi) return false;
  if (cancelLocal) return true;
  try {
    return Number(safeLocalStorage()?.getItem(key)?.split(':')[0]) > Date.now();
  } catch {
    // fail-open: A blocked storage area prevents claiming a popup and triggers hosted recovery.
    return false;
  }
}

export function subscribeHostedPopup(change: () => void) {
  if (!hostedPopupApi) return () => {};
  listeners.add(change);
  const storage = (event: StorageEvent) => { if (event.key === key) change(); };
  window.addEventListener('storage', storage);
  return () => {
    listeners.delete(change);
    window.removeEventListener('storage', storage);
  };
}

/** A session broadcast belongs to this tab. Do not remove another tab's popup claim. */
export function cancelLocalHostedPopup() {
  if (!cancelLocal) return false;
  cancelLocal();
  return true;
}

export function cancelHostedPopup() {
  cancelLocalHostedPopup();
  if (hostedPopupApi) {
    try { safeLocalStorage()?.removeItem(key); } catch { /* fail-open: The local attempt has already been cancelled. */ }
  }
}

/** Store only an expiring random ownership marker. A newer tab supersedes an older popup. */
export function claimHostedPopup(cancel: () => void, signal: AbortSignal, onSwitch = cancel) {
  cancelLocal?.();
  const storageArea = safeLocalStorage();
  if (!storageArea) throw new Error('Storage unavailable');
  const marker = String(Date.now() + 10 * 60_000) + ':' + crypto.randomUUID();
  storageArea.setItem(key, marker);
  cancelLocal = cancel;
  const current = () => !signal.aborted && storageArea.getItem(key) === marker && Number(marker.split(':')[0]) > Date.now();
  const storage = (event: StorageEvent) => {
    if (!current()) return cancel();
    if (!interruptsSignIn(event)) return;
    // A storage event may arrive before the matching session broadcast cancels this claim.
    if (event.key === 'om:account-switch-pending') onSwitch();
    else cancel();
  };
  window.addEventListener('storage', storage);
  window.addEventListener('pagehide', cancel);
  signal.addEventListener('abort', () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener('pagehide', cancel);
    if (cancelLocal === cancel) cancelLocal = undefined;
    if (storageArea.getItem(key) === marker) storageArea.removeItem(key);
    listeners.forEach(change => change());
  }, { once: true });
  listeners.forEach(change => change());
  return current;
}
