/**
 * Restores the AMR browser session after a server-to-server sign-in (Google One Tap) so that mounted
 * Motion silent sign-in succeeds. A hidden same-origin iframe navigates `/auth/amr-session/sync`, which
 * either redirects to AMR with a one-time ticket or lands on `/auth/amr-session/complete`. The ticket
 * never reaches JavaScript. Everything here is best effort: no UI, no errors surfaced, no retries.
 */
export const AMR_SESSION_SYNC_URL = '/auth/amr-session/sync';
const AMR_SESSION_SYNC_TIMEOUT_MS = 8_000;

let syncInFlight = false;

export function startAmrSessionSync(doc: Document = document, timeoutMs = AMR_SESSION_SYNC_TIMEOUT_MS): void {
  if (syncInFlight || !doc.body) return;
  syncInFlight = true;
  let frame: HTMLIFrameElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    frame?.remove();
    frame = null;
    syncInFlight = false;
  };
  try {
    frame = doc.createElement('iframe');
    frame.hidden = true;
    frame.tabIndex = -1;
    frame.title = '';
    frame.setAttribute('aria-hidden', 'true');
    frame.referrerPolicy = 'no-referrer';
    frame.addEventListener('load', cleanup, { once: true });
    frame.src = AMR_SESSION_SYNC_URL;
    timer = setTimeout(cleanup, timeoutMs);
    doc.body.appendChild(frame);
  } catch {
    // fail-open: the sync is an optional background step; mounted Motion keeps its own sign-in prompt.
    cleanup();
  }
}
