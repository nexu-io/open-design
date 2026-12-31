import type { EventBusListener } from '../contracts/events.ts';

type ChannelClose = (state: 'pending' | 'acknowledged' | 'failed') => Promise<void>;

/** One delivery per listener, with an independent release handle for each subscription. */
export class EventBusChannel {
  readonly listeners = new Map<EventBusListener, number>();
  private readonly onClose: ChannelClose;
  private pending?: Set<PromiseWithResolvers<void>>;

  constructor(onClose: ChannelClose, ready?: Promise<unknown>) {
    this.onClose = onClose;
    // Only one handler per channel stays attached to a stalled ACK. Individual waiters can detach.
    if (ready) {
      const pending = new Set<PromiseWithResolvers<void>>();
      this.pending = pending;
      void ready.then(() => {
        this.pending = undefined;
        for (const waiter of pending) waiter.resolve();
        if (!this.listeners.size) return onClose('acknowledged');
      }, error => {
        for (const waiter of pending) waiter.reject(error);
        return onClose('failed');
      }).catch(() => {});
    }
  }

  async subscribe(listener: EventBusListener, signal?: AbortSignal): Promise<() => Promise<void>> {
    signal?.throwIfAborted();
    this.listeners.set(listener, (this.listeners.get(listener) ?? 0) + 1);
    const waiter = this.pending && Promise.withResolvers<void>();
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      signal?.removeEventListener('abort', abort);
      const remaining = this.listeners.get(listener)! - 1;
      if (remaining) this.listeners.set(listener, remaining);
      else this.listeners.delete(listener);
      if (!this.listeners.size) await this.onClose(this.pending ? 'pending' : 'acknowledged');
    };
    const abort = () => {
      if (waiter && this.pending?.delete(waiter)) waiter.reject(signal?.reason);
      void release().catch(() => {});
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (waiter) {
      this.pending?.add(waiter);
      try {
        await waiter.promise;
      } catch (error) {
        await release();
        throw error;
      }
    }
    return release;
  }
}
