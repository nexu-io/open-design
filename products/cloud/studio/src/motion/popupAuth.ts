import { safeLocalStorage } from '../utils/safeStorage';
import { updateAccountSwitch } from '../../../shared/account-switch';
import { motionLaneEnabled } from '../utils/motionLane';
import {
  AUTH_POPUP_CHANNEL_NAME,
  AUTH_POPUP_STORAGE_KEY,
  isAuthPopupResultMessage,
  sanitizeAuthPopupAttemptId,
  type AuthPopupResultMessage,
} from '../../../shared/auth-popup';

export type AuthPopupOutcome =
  | { readonly kind: 'success'; readonly verifiedViaSession?: boolean }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'provider-error' }
  | { readonly kind: 'github_email_unverified' }
  | { readonly kind: 'error' }
  | { readonly kind: 'closed' }
  | { readonly kind: 'blocked' }
  | { readonly kind: 'timeout' };

export interface OpenAuthPopupOptions {
  /** Reserve the window in the click, then navigate after the provider returns its authorization URL. */
  readonly prepareUrl?: () => Promise<string>;
  readonly requireWindowSource?: boolean;
  /** Cancel only this caller's attempt, without affecting a replacement popup. */
  readonly signal?: AbortSignal;
  /** Optional caller-supplied attempt correlation id (auto-generated when omitted). */
  readonly attemptId?: string;
  readonly timeoutMs?: number;
  readonly closeGraceMs?: number;
  readonly pollIntervalMs?: number;
  readonly focusVerifyCooldownMs?: number;
  /**
   * Optional session check executed once if the popup reference disconnects/closes
   * without delivering a completion message, and on parent window refocus while the
   * listener stays alive across cross-origin COOP boundaries.
   */
  readonly verifySessionOnClose?: () => Promise<boolean>;
  /**
   * Fired when `popup.closed` becomes true and `verifySessionOnClose()` has not yet
   * observed a signed-in session. Callers can unlock their retry button while keeping
   * `BroadcastChannel` / `storage` listeners alive in case the disconnect was caused
   * by an upstream IdP `Cross-Origin-Opener-Policy` browsing-context-group switch.
   */
  readonly onPopupDisconnected?: () => void;
}

const DEFAULT_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_CLOSE_GRACE_MS = 250;
const DEFAULT_POLL_INTERVAL_MS = 400;
const DEFAULT_FOCUS_VERIFY_COOLDOWN_MS = 2_000;
const STALE_MESSAGE_TOLERANCE_MS = 1_000;
const POPUP_WIDTH = 520;
const POPUP_HEIGHT = 660;
const POPUP_WINDOW_NAME_PREFIX = 'om-auth-popup-';

interface ActivePopupHandle {
  readonly attemptId: string;
  readonly popup: Window;
  readonly cancel: () => void;
}

let activePopup: ActivePopupHandle | null = null;

/** Generate an opaque, URL-safe correlation ID for a single popup sign-in attempt. */
export function createAuthPopupAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function appendPopupAttemptId(url: string, attemptId: string): string {
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://local.invalid');
    if (!parsed.searchParams.get('popup_id')) {
      parsed.searchParams.set('popup_id', attemptId);
    }
    return url.startsWith('/') ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString();
  } catch {
    return url;
  }
}

function buildPopupFeatures(): string {
  if (typeof window === 'undefined') {
    return `popup=yes,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},resizable=yes,scrollbars=yes`;
  }
  const outerW = window.outerWidth || window.innerWidth || 1280;
  const outerH = window.outerHeight || window.innerHeight || 800;
  const screenX = window.screenX ?? window.screenLeft ?? 0;
  const screenY = window.screenY ?? window.screenTop ?? 0;
  const left = Math.max(0, Math.round(screenX + (outerW - POPUP_WIDTH) / 2));
  const top = Math.max(0, Math.round(screenY + (outerH - POPUP_HEIGHT) / 2));
  return `popup=yes,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},left=${left},top=${top},resizable=yes,scrollbars=yes`;
}

/** Cancel and clean up any in-flight popup sign-in session (e.g., when its parent modal closes). */
export function cancelActiveAuthPopup(): void {
  const current = activePopup;
  if (!current) return;
  activePopup = null;
  current.cancel();
}

/**
 * Open a centered same-origin OIDC popup window synchronously inside a user click
 * gesture and resolve once the callback delivers a correlated result or the attempt ends.
 *
 * Security & COOP resilience:
 * - Every attempt uses a unique window name and `attemptId` (`popup_id`), eliminating
 *   cross-tab window hijacking and `BroadcastChannel`/`storage` cross-talk.
 * - If an upstream IdP sends `Cross-Origin-Opener-Policy: same-origin`, `popup.closed`
 *   flips to `true` while the user is still signing in. Rather than tearing down
 *   `BroadcastChannel` / `storage` listeners on disconnect, we unlock the caller via
 *   `onPopupDisconnected` (if provided) and keep listeners + refocus session checks alive
 *   until completion, cancel, retry, or timeout.
 */
export function openAuthPopup(
  url: string,
  options: OpenAuthPopupOptions = {},
): Promise<AuthPopupOutcome> {
  if (options.signal?.aborted) return Promise.resolve({ kind: 'closed' });
  if (typeof window === 'undefined' || typeof window.open !== 'function') {
    return Promise.resolve({ kind: 'blocked' });
  }

  // Cancel any stale prior attempt before starting a fresh popup session.
  cancelActiveAuthPopup();

  const attemptId = sanitizeAuthPopupAttemptId(options.attemptId) ?? createAuthPopupAttemptId();
  const targetUrl = appendPopupAttemptId(url, attemptId);
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const focusVerifyCooldownMs = options.focusVerifyCooldownMs ?? DEFAULT_FOCUS_VERIFY_COOLDOWN_MS;
  const expectedOrigin = window.location.origin;

  let switchId: string | undefined;
  const clearPopupSwitch = () => {
    if (switchId) updateAccountSwitch(safeLocalStorage(), window, switchId, { phase: 'clear' });
  };
  let settled = false;
  let disconnected = false;
  let lastFocusCheckAt = 0;
  let verifyInFlight = false;
  let popupRef: Window | null = null;
  let channel: BroadcastChannel | null = null;
  let pollTimer: number | null = null;
  let timeoutTimer: number | null = null;
  let closeGraceTimer: number | null = null;
  let resolveOutcome!: (outcome: AuthPopupOutcome) => void;

  const outcomePromise = new Promise<AuthPopupOutcome>((resolve) => {
    resolveOutcome = resolve;
  });

  const cleanup = (closeWindow = false) => {
    options.signal?.removeEventListener('abort', onAbort);
    window.removeEventListener('message', onMessage);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onParentFocus);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore BroadcastChannel close errors.
      }
      channel = null;
    }
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (timeoutTimer !== null) {
      window.clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
    if (closeGraceTimer !== null) {
      window.clearTimeout(closeGraceTimer);
      closeGraceTimer = null;
    }
    if (closeWindow && popupRef) {
      try {
        if (!popupRef.closed) popupRef.close();
      } catch {
        // Ignore cross-origin window close restrictions.
      }
    }
    if (activePopup?.attemptId === attemptId) {
      activePopup = null;
    }
  };

  const finish = (outcome: AuthPopupOutcome, closeWindow = false) => {
    if (settled) return;
    settled = true;
    if (outcome.kind !== 'success' || outcome.verifiedViaSession) clearPopupSwitch();
    cleanup(closeWindow);
    resolveOutcome(outcome);
  };

  const onAbort = () => finish({ kind: 'closed' }, true);

  const matchesAttempt = (msg: AuthPopupResultMessage): boolean => {
    if (msg.ts < startedAt - STALE_MESSAGE_TOLERANCE_MS) return false;
    return msg.attemptId === attemptId;
  };

  const handleSignal = (raw: unknown) => {
    if (!isAuthPopupResultMessage(raw)) return;
    if (!matchesAttempt(raw)) return;
    const githubEmailUnverified = (raw.status === 'provider-error' || raw.status === 'error')
      && raw.signInHint === 'github_email_unverified';
    finish({ kind: githubEmailUnverified ? 'github_email_unverified' : raw.status }, true);
  };

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== expectedOrigin) return;
    if (options.requireWindowSource && (!popupRef || event.source !== popupRef)) return;
    if (popupRef && event.source && event.source !== popupRef) return;
    if (motionLaneEnabled() && event.source && event.source === popupRef &&
        event.data?.type === 'om:account-switch-start' && event.data.attemptId === attemptId &&
        typeof event.data.id === 'string') {
      switchId = event.data.id;
      return;
    }
    handleSignal(event.data);
  };

  const onStorage = (event: StorageEvent) => {
    if (event.key !== AUTH_POPUP_STORAGE_KEY || !event.newValue) return;
    try {
      handleSignal(JSON.parse(event.newValue));
    } catch {
      // Ignore malformed storage entries.
    }
  };

  const runSessionCheck = (onSignedOut: () => void) => {
    if (!options.verifySessionOnClose || settled || verifyInFlight) {
      if (!options.verifySessionOnClose) onSignedOut();
      return;
    }
    verifyInFlight = true;
    lastFocusCheckAt = Date.now();
    void options
      .verifySessionOnClose()
      .then((signedIn) => {
        verifyInFlight = false;
        if (settled) return;
        if (signedIn) {
          finish({ kind: 'success', verifiedViaSession: true }, false);
        } else {
          onSignedOut();
        }
      })
      .catch(() => {
        verifyInFlight = false;
        if (!settled) onSignedOut();
      });
  };

  const onParentFocus = () => {
    if (!disconnected || settled || !options.verifySessionOnClose) return;
    if (Date.now() - lastFocusCheckAt < focusVerifyCooldownMs) return;
    runSessionCheck(() => {
      // Keep listeners alive until cancel, retry, or timeout in case popup is still open.
    });
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      onParentFocus();
    }
  };

  // Attach listeners BEFORE opening the popup so even an instant callback is never missed.
  options.signal?.addEventListener('abort', onAbort, { once: true });
  window.addEventListener('message', onMessage);
  window.addEventListener('storage', onStorage);
  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(AUTH_POPUP_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => handleSignal(event.data);
    } catch {
      channel = null;
    }
  }

  let opened: Window | null = null;
  try {
    opened = window.open(options.prepareUrl ? 'about:blank' : targetUrl, `${POPUP_WINDOW_NAME_PREFIX}${attemptId}`, buildPopupFeatures());
  } catch {
    opened = null;
  }

  if (!opened || opened.closed) {
    finish({ kind: 'blocked' }, false);
    return outcomePromise;
  }

  if (settled) {
    return outcomePromise;
  }

  popupRef = opened;
  if (options.prepareUrl) {
    void options.prepareUrl().then(destination => {
      if (!settled && !opened.closed) opened.location.replace(destination);
    }).catch(() => finish({ kind: 'error' }, true));
  }
  try {
    opened.focus();
  } catch {
    // Ignore focus restrictions.
  }

  activePopup = {
    attemptId,
    popup: opened,
    cancel: () => finish({ kind: 'closed' }, true),
  };

  pollTimer = window.setInterval(() => {
    if (settled || !popupRef) return;
    let isClosed = false;
    try {
      isClosed = Boolean(popupRef.closed);
    } catch {
      isClosed = false;
    }
    if (!isClosed) return;
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    closeGraceTimer = window.setTimeout(() => {
      closeGraceTimer = null;
      if (settled) return;
      runSessionCheck(() => {
        clearPopupSwitch();
        if (options.onPopupDisconnected) {
          // Keep BroadcastChannel/storage + focus session checks alive across COOP BCG switches,
          // while letting the modal unlock its CTA button in case the user closed the popup.
          disconnected = true;
          window.addEventListener('focus', onParentFocus);
          document.addEventListener('visibilitychange', onVisibilityChange);
          options.onPopupDisconnected();
          return;
        }
        finish({ kind: 'closed' }, false);
      });
    }, closeGraceMs);
  }, pollIntervalMs);

  timeoutTimer = window.setTimeout(() => {
    finish({ kind: 'timeout' }, true);
  }, timeoutMs);

  return outcomePromise;
}
