const POLL_INTERVAL = 5 * 60_000;
const CHECKOUT_DELAYS = [5_000, 15_000, 30_000, 60_000];

export interface BalancePollRefreshOptions {
  reconcile?: boolean;
}

interface BalancePollingOptions {
  refresh: (signal: AbortSignal, options?: BalancePollRefreshOptions) => Promise<number | undefined>;
  hasPendingOrder?: () => boolean;
  onCheckoutTimeout?: () => void;
  window: Pick<Window, 'setTimeout' | 'clearTimeout' | 'addEventListener' | 'removeEventListener'>;
  document: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
}

export function createBalancePolling({ refresh: readBalance, hasPendingOrder, onCheckoutTimeout, window, document }: BalancePollingOptions) {
  let disposed = false;
  let request: AbortController | undefined;
  let timer: number | undefined;
  let balance: number | undefined;
  let awaitingReturn = false;
  let checkoutActive = false;
  let checks: number[] = [];

  function pause() {
    window.clearTimeout(timer);
    request?.abort();
    request = undefined;
  }

  async function poll(force = false, reconcile = false): Promise<number | undefined> {
    if (disposed || (!force && document.visibilityState !== 'visible')) return undefined;
    if (request) {
      if (!force) return undefined;
      request.abort();
      request = undefined;
    }
    window.clearTimeout(timer);
    const controller = new AbortController();
    request = controller;
    let resolved: number | undefined;
    try {
      const next = await readBalance(controller.signal, reconcile ? { reconcile: true } : undefined);
      if (!controller.signal.aborted && next !== undefined) {
        // Concurrent usage can debit the wallet while a top-up is settling.
        if (balance !== undefined && next > balance && !hasPendingOrder?.()) {
          checks = [];
          checkoutActive = false;
        }
        balance = next;
        resolved = next;
      }
    } catch {
      // fail-open: preserve the last known balance and continue polling after transient errors.
    } finally {
      if (request === controller) {
        request = undefined;
        // Keep deadlines relative to the first return, even after another focus or a slow response.
        const now = Date.now();
        checks = checks.filter((deadline) => deadline > now);
        if (checkoutActive && checks.length === 0) {
          checkoutActive = false;
          onCheckoutTimeout?.();
        }
        if (document.visibilityState === 'visible') {
          timer = window.setTimeout(refresh, checks.length ? checks[0] - now : POLL_INTERVAL);
        }
      }
    }
    return resolved;
  }

  function refresh() {
    void poll();
  }

  function onReturn() {
    if (document.visibilityState !== 'visible') return;
    if (awaitingReturn) {
      awaitingReturn = false;
      checkoutActive = true;
      const now = Date.now();
      checks = CHECKOUT_DELAYS.map((delay) => now + delay);
    }
    refresh();
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') onReturn();
    else pause();
  }

  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onVisibility);
  refresh();

  return {
    markCheckout() {
      if (disposed) return;
      awaitingReturn = true;
      checkoutActive = false;
      if (!checks.length) return;
      checks = [];
      if (!request && document.visibilityState === 'visible') {
        window.clearTimeout(timer);
        timer = window.setTimeout(refresh, POLL_INTERVAL);
      }
    },
    startCheckoutPolling() {
      if (disposed) return;
      awaitingReturn = false;
      checkoutActive = true;
      const now = Date.now();
      checks = CHECKOUT_DELAYS.map((delay) => now + delay);
      if (!request && document.visibilityState === 'visible') {
        window.clearTimeout(timer);
        timer = window.setTimeout(refresh, checks[0] - now);
      }
    },
    clearCheckout() {
      if (disposed) return;
      awaitingReturn = false;
      checkoutActive = false;
      if (!checks.length) return;
      checks = [];
      if (!request && document.visibilityState === 'visible') {
        window.clearTimeout(timer);
        timer = window.setTimeout(refresh, POLL_INTERVAL);
      }
    },
    refresh(options?: { force?: boolean; reconcile?: boolean }) {
      return poll(Boolean(options?.force), Boolean(options?.reconcile));
    },
    dispose() {
      disposed = true;
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onVisibility);
      pause();
    },
  };
}
