import { confirmLeave, type ShellSdk } from '@opendesignai/shell-sdk';
import { insideProduct, shellHref } from './paths';

type Guard = () => Promise<boolean>;
type Pending = { target: string | null; recheckGuard: boolean; finish(ok: boolean): void };

export function createWorkbenchNavigation(sdk: ShellSdk, basePath: string, publish: () => void) {
  const current = () => insideProduct(basePath, location.href);
  let href = current() ?? '/';
  let observed = href;
  let active = true;
  let guard: Guard | null = null;
  let sequence = 0;
  let pending: Pending | undefined;
  let queue = Promise.resolve();
  let restoration: { done: Promise<void>; finish(): void } | undefined;

  function restore() {
    if (restoration) return;
    let finish!: () => void;
    const done = new Promise<void>(resolve => {
      const timer = window.setTimeout(() => finish(), 5000);
      finish = () => {
        window.clearTimeout(timer);
        if (restoration?.finish === finish) restoration = undefined;
        resolve();
      };
    });
    restoration = { done, finish };
    void sdk.chrome.navigate({ to: shellHref(basePath, href), replace: true }).then(result => {
      if (!result.ok) finish();
      else if (current() === href) finish();
    }).catch(finish);
  }

  function syncRoute(fromEvent = false) {
    const next = current();
    if (!active || next === null) return;
    if (next === href) {
      if (observed !== next) sequence++;
      observed = next;
      restoration?.finish();
      // A real traversal can arrive at a different history entry with the
      // same URL. An invoke acknowledgement alone isn't such a traversal.
      if (fromEvent && pending?.target === null) pending.finish(true);
      return;
    }
    if (observed === next) return;
    observed = next;
    const ticket = ++sequence;
    const commit = () => {
      if (!active || ticket !== sequence) return;
      href = next;
      publish();
      const request = pending;
      if (request) request.finish(request.target === null || request.target === next);
    };
    // An exact target can reuse approval only when the caller doesn't need
    // a fresh check. The old file may still be edited while chrome is busy.
    if (!guard || (pending?.target === next && !pending.recheckGuard)) { commit(); return; }
    void guard().catch(() => false).then(ok => {
      if (!active || ticket !== sequence) return;
      if (ok) commit();
      else {
        pending?.finish(false);
        restore();
      }
    });
  }

  const onPopstate = () => syncRoute(true);
  window.addEventListener('popstate', onPopstate);
  const offLeave = sdk.chrome.on('leaveRequested', async ({ requestId }) => {
    const currentGuard = guard;
    const ticket = sequence;
    if (currentGuard && await currentGuard().catch(() => false) && active && ticket === sequence) {
      if (requestId) await confirmLeave(sdk, requestId);
      else await sdk.chrome.setLeaveGuard({ id: 'workbench', guard: null });
    }
  });

  // chrome.navigate returns an acknowledgement, not a commit receipt. The
  // shell ignores concurrent navigation while busy, so serialize requests
  // until the previous URL actually commits (or is rejected/times out).
  function waitForRoute(action: () => Promise<{ ok: boolean }>, target: string | null, recheckGuard = false) {
    return new Promise<boolean>(resolve => {
      const timer = window.setTimeout(() => finish(false), 5000);
      const finish = (ok: boolean) => {
        window.clearTimeout(timer);
        if (pending?.finish === finish) pending = undefined;
        resolve(ok);
      };
      pending = { target, recheckGuard, finish };
      void Promise.resolve().then(async () => {
        if (!active || pending?.finish !== finish) return;
        const result = await action();
        if (!result.ok) finish(false);
        else syncRoute();
      }).catch(() => finish(false));
    });
  }

  function enqueue(valid: () => boolean, action: () => Promise<boolean>) {
    const result = queue.then(async () => {
      if (restoration) await restoration.done;
      return active && valid() ? action() : false;
    }).catch(() => false);
    queue = result.then(() => undefined);
    return result;
  }

  function setGuard(next: Guard | null) {
    guard = next;
    void sdk.chrome.setLeaveGuard({ id: 'workbench', guard: guard ? { message: 'OpenDesign has pending edits.' } : null });
  }

  function revoke() {
    sequence++;
    pending?.finish(false);
    restoration?.finish();
    if (guard) setGuard(null);
    href = current() ?? '/';
    observed = href;
  }

  return {
    href: () => href,
    navigate(path: string, replace: boolean | undefined, valid: () => boolean, recheckGuard = false) {
      return enqueue(valid, () => {
        const to = shellHref(basePath, path);
        return href === path
          ? Promise.resolve(true)
          : waitForRoute(() => sdk.chrome.navigate({ to, replace }), path, recheckGuard);
      });
    },
    back(fallback: string, valid: () => boolean) {
      return enqueue(valid, () => {
        const to = shellHref(basePath, fallback);
        const index = (window.history.state as { idx?: unknown } | null)?.idx;
        const canGoBack = typeof index === 'number' && index > 0;
        if (!canGoBack && href === fallback) return Promise.resolve(true);
        return waitForRoute(() => sdk.chrome.back({ fallback: to }), canGoBack ? null : fallback);
      });
    },
    setGuard,
    revoke,
    dispose() {
      active = false;
      revoke();
      window.removeEventListener('popstate', onPopstate);
      offLeave();
    },
  };
}
