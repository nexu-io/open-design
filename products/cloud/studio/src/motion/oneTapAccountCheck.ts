import { browserRequest } from './diagnosticRequests';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import { useSyncExternalStore } from 'react';

let pending = 0;
const listeners = new Set<() => void>();
type AccountEvidence = 'document' | 'guest' | 'unknown' | 'invalid';
let evidence: AccountEvidence = 'document';

// Only the initial document or an explicit server result can establish a guest.
export function publishOneTapAccount(next: AccountEvidence = 'unknown') {
  evidence = next;
  listeners.forEach(listener => listener());
}

export function hasOneTapGuestEvidence() {
  return evidence === 'guest' || (evidence === 'document' && isKnownCloudGuest());
}

// Several account consumers can share one frame and a bounded gateway read. Keep
// the prompt paused until the last consumer publishes or discards its result.
export function pauseAutomaticOneTap(): () => void {
  if (++pending === 1) listeners.forEach(listener => listener());
  return () => {
    if (--pending === 0) listeners.forEach(listener => listener());
  };
}

export function isOneTapAccountCheckPending(): boolean {
  return pending > 0;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useOneTapAccountCheck() {
  return useSyncExternalStore(subscribe, () => pending ? 'pending' : evidence, () => 'unknown');
}

/** Only an explicit guest response allows an automatic credential exchange. */
export async function probeBrowserSession(trackingSuppressed: boolean, signal?: AbortSignal) {
  const response = await browserRequest(trackingSuppressed ? '/auth/session?tracking=off' : '/auth/session', {
    method: 'GET', credentials: 'same-origin', cache: 'no-store', ...(signal ? { signal } : {}),
  });
  if (response.status === 401) return 'unauthorized';
  if (!response.ok) return 'unknown';
  const data = await response.json();
  if (data?.authenticated === true) return 'authenticated';
  return data?.authenticated === false ? 'guest' : 'unknown';
}
