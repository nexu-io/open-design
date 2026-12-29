import { LOGIN_TIMEOUT_MS } from '../../../../../packages/opentv-shared/account-login.ts';

// Keep one timer and at most one status request per browser authorization.
export function pollBrowserLogin(check: (refresh: boolean) => Promise<boolean>, win = window, doc = document, onStop?: (expired: boolean) => void) {
  const deadline = Date.now() + LOGIN_TIMEOUT_MS;
  let stopped = false;
  let checking = false;
  let accountUpdated = false;
  let recheckRequested = false;
  let timer: number;

  function stop(expired = false) {
    if (stopped) return;
    stopped = true;
    win.clearTimeout(timer);
    win.removeEventListener('focus', poll);
    doc.removeEventListener('visibilitychange', onVisibility);
    onStop?.(expired);
  }

  function onVisibility() {
    if (doc.visibilityState === 'visible') void poll();
  }

  async function poll() {
    if (stopped) return;
    if (checking) {
      recheckRequested = true;
      return;
    }
    win.clearTimeout(timer);
    if (Date.now() >= deadline) return stop(true);
    checking = true;
    try {
      // The server already verified and cached the account before sending SSE.
      const refresh = !accountUpdated;
      accountUpdated = false;
      if (await check(refresh)) stop();
    } finally {
      checking = false;
      if (!stopped && recheckRequested) {
        recheckRequested = false;
        void poll();
      } else if (!stopped) {
        timer = win.setTimeout(poll, 2500);
      }
    }
  }

  win.addEventListener('focus', poll);
  doc.addEventListener('visibilitychange', onVisibility);
  timer = win.setTimeout(poll, 2500);
  return Object.assign(stop, {
    isActive: () => !stopped,
    onAccountUpdated() {
      accountUpdated = true;
      void poll();
    },
  });
}

export interface BrowserLoginPollCheck<TStatus extends { signedIn?: boolean; loginPending?: boolean; error?: string }> {
  attempt: number;
  getLoginAttempt: () => number;
  nextAccountRequest: () => number;
  getAccountRequest: () => number;
  isSignedIn: () => boolean;
  fetchStatus: () => Promise<TStatus | null>;
  onPending?: (status: TStatus) => void;
  onIncomplete?: (status: TStatus) => void;
  onSignedIn: (status: TStatus) => Promise<void> | void;
}

// Run one browser-login poll check. Returns true only when polling should stop.
export async function checkBrowserLoginOnce<TStatus extends { signedIn?: boolean; loginPending?: boolean; error?: string }>(
  params: BrowserLoginPollCheck<TStatus>,
): Promise<boolean> {
  if (params.attempt !== params.getLoginAttempt() || params.isSignedIn()) return true;
  const pollReq = params.nextAccountRequest();
  const status = await params.fetchStatus().catch(() => null);
  if (params.attempt !== params.getLoginAttempt() || params.isSignedIn()) return true;
  // A concurrent account refresh bumped accountRequest. Ignore only this stale response and
  // keep polling so browser authorization can still complete.
  if (pollReq !== params.getAccountRequest()) return false;
  if (!status) return false;
  if (!status.signedIn) {
    if (status.loginPending && !status.error) {
      params.onPending?.(status);
      return false;
    }
    params.onIncomplete?.(status);
    return true;
  }
  await params.onSignedIn(status);
  return true;
}
