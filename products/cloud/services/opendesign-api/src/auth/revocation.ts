import type { DesignBillingScope } from './design-auth-context.js';
import { DesignAccessError, validId } from './design-authorize.js';

export interface DesignAccessChange {
  workspaceId: string;
  /** Omit the member for a workspace-wide change, e.g. deletion or a billing freeze. */
  memberId?: string;
  memberChange?: 'removed' | 'updated' | 'added';
}

interface Task {
  binding: DesignBillingScope;
  refresh(): Promise<'allowed' | 'cancelled' | 'cancelFailed' | 'unavailable' | 'closed'>;
}

/**
 * Register each running or queued operation on its owning worker, including after takeover.
 * Deliver AMR changes to every worker. Events are invalidations, never authority to grant access
 * or transfer projects. Call reconcile after reconnect and from the worker's recovery loop.
 */
export function createDesignRevocation<B extends DesignBillingScope>(
  { check }: { check: (binding: B) => Promise<unknown> },
) {
  const tasks = new Set<Task>();

  function track(original: B, cancel: () => void | Promise<void>) {
    if (![original.workspaceId, original.appUserId, original.workspaceMemberId, original.requestId].every(validId)) {
      throw new DesignAccessError('INVALID_ARGUMENT', 'Missing operation binding');
    }
    const binding = Object.freeze({ ...original });
    let closed = false;
    let denied: DesignAccessError | undefined;
    let cancellation: Promise<boolean> | undefined;
    let generation = 0;

    function stop() {
      // Latch before invoking the worker. A failed cancellation must never reopen write access.
      return cancellation ??= Promise.resolve().then(cancel).then(() => {
        tasks.delete(task);
        return true;
      }, () => {
        cancellation = undefined;
        return false;
      });
    }

    async function verify() {
      if (closed) throw new DesignAccessError('FORBIDDEN', 'Operation already finished');
      if (denied) throw denied;
      const start = generation;
      try {
        await check(binding);
      } catch (error) {
        if (!closed && error instanceof DesignAccessError && [401, 403, 404].includes(error.status)) {
          denied ??= error;
          void stop();
        }
        throw error;
      }
      // A removal or a newer invalidation may have arrived while the old check was in flight.
      if (closed || denied) throw denied ?? new DesignAccessError('FORBIDDEN', 'Operation already finished');
      if (start !== generation) throw new DesignAccessError('AUTH_UNAVAILABLE', 'Recheck operation access');
    }

    const task: Task = {
      binding,
      async refresh() {
        generation++;
        try {
          await verify();
          return 'allowed';
        } catch {
          if (closed) return 'closed';
          if (!denied) return 'unavailable';
          return await stop() ? 'cancelled' : 'cancelFailed';
        }
      },
    };
    tasks.add(task);
    return {
      /** Call immediately before dispatch, and again under the project lock before writeback. */
      check: verify,
      close() {
        closed = true;
        tasks.delete(task);
      },
    };
  }

  async function reconcile(change?: DesignAccessChange) {
    if (change && (!validId(change.workspaceId) || (change.memberId !== undefined && !validId(change.memberId)))) {
      throw new DesignAccessError('INVALID_ARGUMENT', 'Invalid access change');
    }
    const selected = [...tasks].filter(({ binding }) => !change || (binding.workspaceId === change.workspaceId &&
      (change.memberId === undefined || binding.workspaceMemberId === change.memberId)));
    const result = { checked: selected.length, allowed: 0, cancelled: 0, cancelFailed: 0, unavailable: 0, closed: 0 };
    // Bound concurrent AMR lookups even after a missed workspace-wide notification.
    for (let i = 0; i < selected.length; i += 8) {
      const outcomes = await Promise.all(selected.slice(i, i + 8).map(task => task.refresh()));
      for (const outcome of outcomes) result[outcome]++;
    }
    return result;
  }

  return { track, handle: (change: DesignAccessChange) => reconcile(change), reconcile: () => reconcile() };
}
