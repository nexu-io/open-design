// A conversation view applies the patches the server streams while a turn runs, and subscribes again when it
// missed an event (OPEND-6160).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { chatStreamSnapshot, chatStreamUpdate } from '../../../shared/super-agent-stream';
import { clearSuperAgentCache, getSuperAgentChat, peekCachedSuperAgentChat, subscribeSuperAgentChat, updateSuperAgentQueuedMessage } from './superAgentClient';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { setClientCacheOverrideForTest } from '../utils/clientCacheMode';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  readyState = 0;
  onerror: (() => void) | null = null;
  listeners = new Map<string, ((event: MessageEvent) => void)[]>();
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  emit(type: string, data: string, lastEventId: string) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data, lastEventId } as MessageEvent);
  }
}

const chat = (reply: string, updatedAt: number) => ({
  id: 'chat-1', title: 'Snake', state: 'running', updatedAt, engine: 'pilot', artifacts: [], approvals: [],
  messages: [
    { id: 'm0', role: 'user', text: 'Make a snake game', createdAt: 0, status: 'completed' },
    { id: 'm1', role: 'assistant', text: reply, createdAt: 1, status: 'streaming' },
  ],
}) as unknown as SuperAgentChat;

describe('conversation stream', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps streamed Motion metadata on a delayed queue PATCH but accepts a newer revision', async () => {
    setClientCacheOverrideForTest(true);
    clearSuperAgentCache();
    const live = { ...chat('Ready', 100), artifacts: [
      { id: 'export:j', kind: 'motion-export', jobId: 'j', durationSec: 12, exportAvailable: false },
    ] };
    const receipt = Promise.withResolvers<Response>();
    const late = { ...live, artifacts: [{ ...live.artifacts[0], durationSec: 13, exportAvailable: true }] };
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(receipt.promise)
      .mockResolvedValueOnce(Response.json({ conversation: { ...late, updatedAt: 101 } })));
    const close = subscribeSuperAgentChat(live.id, () => {});
    try {
      const sent = updateSuperAgentQueuedMessage(live.id, 'q1', { text: 'Edit' });
      FakeEventSource.instances[0].emit('chat', JSON.stringify(live), '1');
      receipt.resolve(Response.json({ conversation: late }));
      await sent;
      expect(peekCachedSuperAgentChat(live.id)?.artifacts).toEqual(live.artifacts);
      await updateSuperAgentQueuedMessage(live.id, 'q1', { text: 'Edit again' });
      expect(peekCachedSuperAgentChat(live.id)?.artifacts).toEqual(late.artifacts);
    } finally {
      close();
      clearSuperAgentCache();
      setClientCacheOverrideForTest(null);
    }
  });

  it('applies patches to the conversation and subscribes again after a missed event', () => {
    const shown: SuperAgentChat[] = [];
    const unsubscribe = subscribeSuperAgentChat('chat-1', next => shown.push(next));
    const source = FakeEventSource.instances[0];

    const one = chatStreamUpdate(undefined, chat('Buil', 1), '1');
    source.emit('chat', one.update.data, '1');
    const two = chatStreamUpdate(one.state, chat('Building', 2), '2');
    expect(two.update.event).toBe('chat-patch');
    source.emit('chat-patch', two.update.data, '2');
    expect(shown.at(-1)).toEqual(chat('Building', 2));

    // Event 3 never arrived; the patch for event 4 does not apply to what the view holds.
    const three = chatStreamUpdate(two.state, chat('Building the', 3), '3');
    const four = chatStreamUpdate(three.state, chat('Building the game', 4), '4');
    source.emit('chat-patch', four.update.data, '4');
    expect(shown).toHaveLength(2);
    expect(source.closed).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(2);

    unsubscribe();
    expect(FakeEventSource.instances[1].closed).toBe(true);
  });

  it.each(['snapshot', 'gap'])('ODSM-114 resumes one running task at event 3 after a disconnect (%s)', async mode => {
    const first = chat('Building', 1);
    const second = chat('Building the game', 2);
    const final = chat('Built the game', 3);
    final.state = 'idle';
    final.messages[1].status = 'completed';
    const shown: SuperAgentChat[] = [];
    const onError = vi.fn();
    const read = vi.fn(async () => Response.json({ conversation: final }));
    vi.stubGlobal('fetch', read);
    const unsubscribe = subscribeSuperAgentChat(first.id, next => shown.push(next), onError);
    try {
      const stream = FakeEventSource.instances[0];
      const one = chatStreamUpdate(undefined, first, '1');
      stream.emit(one.update.event, one.update.data, '1');
      // The browser is reconnecting. Event 2 remains on the server.
      stream.onerror?.();
      const two = chatStreamUpdate(one.state, second, '2');
      expect(onError).toHaveBeenCalledOnce();
      expect(shown).toEqual([first]);
      expect(shown[0].state).toBe('running');
      expect(stream.closed).toBe(false);
      expect(FakeEventSource.instances).toHaveLength(1);

      const three = chatStreamUpdate(two.state, final, '3');
      expect(three.update.event).toBe('chat-patch');
      if (mode === 'snapshot') {
        // A normal reconnect starts with the running task as of the last server event.
        stream.emit('chat', chatStreamSnapshot(two.state), '2');
        expect(shown).toEqual([first, second]);
        stream.emit(three.update.event, three.update.data, '3');
        expect(FakeEventSource.instances).toHaveLength(1);
      } else {
        // A delta based on the missing event must trigger a full subscription.
        stream.emit(three.update.event, three.update.data, '3');
        expect(shown).toEqual([first]);
        expect(stream.closed).toBe(true);
        expect(FakeEventSource.instances).toHaveLength(2);
        const resumed = FakeEventSource.instances[1];
        expect(resumed.url).toBe(stream.url);
        resumed.emit('chat', chatStreamSnapshot(three.state), '3');
      }
      const { conversation } = await getSuperAgentChat(first.id, { fresh: true });
      expect(read).toHaveBeenCalledOnce();
      expect(shown.at(-1)).toEqual(conversation);
      expect(conversation).toEqual(final);
      expect(shown.map(value => value.updatedAt)).toEqual(mode === 'snapshot' ? [1, 2, 3] : [1, 3]);
    } finally {
      unsubscribe();
    }
    expect(FakeEventSource.instances.every(stream => stream.closed)).toBe(true);
  });

  it('retires the unscoped startup stream when the cache identity is established', () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity(null);
    setClientCacheOverrideForTest(true);
    clearSuperAgentCache();
    const shown = vi.fn();
    const onError = vi.fn();
    const unsubscribe = subscribeSuperAgentChat('chat-1', shown, onError);
    try {
      const source = FakeEventSource.instances[0];
      const initial = chatStreamUpdate(undefined, chat('Building', 1), '1');
      setPrivateSwrIdentity({ userId: 'test-user', workspaceId: 'test-workspace' });
      // The scope was unresolved when this same-account test subscription opened.
      // It must not seed a response into the newly established scope or reconnect.
      source.emit('chat', initial.update.data, '1');
      source.emit('chat-patch', chatStreamUpdate(initial.state, chat('Building the game', 2), '2').update.data, '2');
      source.onerror?.();
      expect(source.closed).toBe(true);
      expect(shown).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(peekCachedSuperAgentChat('chat-1')).toBeUndefined();
      expect(FakeEventSource.instances).toHaveLength(1);
    } finally {
      unsubscribe();
      setClientCacheOverrideForTest(null);
      setPrivateSwrIdentity(null);
      setCachedCloudDisklessMode(null);
      clearSuperAgentCache();
    }
  });

  describe('silent and closed stream recovery', () => {
    const conversationResponse = (status: number) =>
      new Response(JSON.stringify(status === 200 ? { conversation: chat('Building', 1) } : { error: 'nope' }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    const failClosed = (source: FakeEventSource) => {
      source.readyState = 2;
      source.onerror?.();
    };

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it.each(['running', 'waiting'])('refreshes a silent %s turn and keeps watching the replacement stream', async state => {
      const active = { ...chat('Building', 2), state };
      const done = { ...chat('Built', 3), state: 'idle' };
      const read = vi.fn()
        .mockResolvedValueOnce(Response.json({ conversation: active }))
        .mockResolvedValueOnce(Response.json({ conversation: done }));
      vi.stubGlobal('fetch', read);
      const shown = vi.fn();
      const close = subscribeSuperAgentChat('chat-1', shown);
      const first = FakeEventSource.instances[0];
      first.emit('chat', JSON.stringify({ ...chat('B', 1), state }), '1');
      await vi.advanceTimersByTimeAsync(44_999);
      expect(read).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(read).toHaveBeenCalledOnce();
      expect(shown).toHaveBeenLastCalledWith(active);
      expect(first.closed).toBe(true);
      expect(FakeEventSource.instances).toHaveLength(2);
      first.emit('chat', JSON.stringify(chat('Late', 4)), '4');
      first.onerror?.();
      await vi.advanceTimersByTimeAsync(45_000);
      expect(read).toHaveBeenCalledTimes(2);
      expect(shown.mock.calls.map(([value]) => value.updatedAt)).toEqual([1, 2, 3]);
      expect(FakeEventSource.instances).toHaveLength(2);
      expect(FakeEventSource.instances[1].closed).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      close();
    });

    it('counts pings, snapshots and patches as activity without changing the patch base on ping', async () => {
      const read = vi.fn();
      vi.stubGlobal('fetch', read);
      const shown = vi.fn();
      const close = subscribeSuperAgentChat('chat-1', shown);
      const stream = FakeEventSource.instances[0];
      stream.emit('chat', JSON.stringify(chat('B', 1)), '1');
      await vi.advanceTimersByTimeAsync(30_000);
      const second = chatStreamUpdate(undefined, chat('Buil', 2), '2');
      stream.emit('chat', second.update.data, '2');
      for (let i = 0; i < 5; i++) {
        await vi.advanceTimersByTimeAsync(30_000);
        stream.emit('ping', '{}', '');
      }
      await vi.advanceTimersByTimeAsync(30_000);
      const third = chatStreamUpdate(second.state, chat('Building', 3), '3');
      stream.emit('chat-patch', third.update.data, '3');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(read).not.toHaveBeenCalled();
      expect(shown).toHaveBeenCalledTimes(3);
      expect(shown).toHaveBeenLastCalledWith(chat('Building', 3));
      close();
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each(['idle', 'error', 'failed', 'cancelled'])('stops watching when the turn becomes %s', async state => {
      const read = vi.fn();
      vi.stubGlobal('fetch', read);
      const close = subscribeSuperAgentChat('chat-1', vi.fn());
      const stream = FakeEventSource.instances[0];
      stream.emit('chat', JSON.stringify(chat('B', 1)), '1');
      stream.emit('chat', JSON.stringify({ ...chat('Done', 2), state }), '2');
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(read).not.toHaveBeenCalled();
      close();
    });

    it.each(['ping', 'chat', 'chat-patch'])('discards a delayed read when a %s arrives during resync', async event => {
      const pending = Promise.withResolvers<Response>();
      const read = vi.fn().mockReturnValue(pending.promise);
      vi.stubGlobal('fetch', read);
      const shown = vi.fn();
      const close = subscribeSuperAgentChat('chat-1', shown);
      const stream = FakeEventSource.instances[0];
      const first = chatStreamUpdate(undefined, chat('B', 1), '1');
      stream.emit('chat', first.update.data, '1');
      await vi.advanceTimersByTimeAsync(45_000);
      const latest = chat('Building', 3);
      const patch = chatStreamUpdate(first.state, latest, '3');
      stream.emit(event, event === 'ping' ? '{}' : event === 'chat' ? JSON.stringify(latest) : patch.update.data, '3');
      pending.resolve(Response.json({ conversation: chat('Late', 2) }));
      await vi.advanceTimersByTimeAsync(0);
      expect(read).toHaveBeenCalledOnce();
      expect(shown).toHaveBeenLastCalledWith(event === 'ping' ? chat('B', 1) : latest);
      expect(stream.closed).toBe(false);
      expect(FakeEventSource.instances).toHaveLength(1);
      close();
    });

    it('releases the old read on a patch gap without clearing the pending read on the replacement stream', async () => {
      const oldRead = Promise.withResolvers<Response>();
      const nextRead = Promise.withResolvers<Response>();
      const read = vi.fn().mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(nextRead.promise);
      vi.stubGlobal('fetch', read);
      const shown = vi.fn();
      const close = subscribeSuperAgentChat('chat-1', shown);
      const first = FakeEventSource.instances[0];
      first.emit('chat', JSON.stringify(chat('B', 1)), '1');
      await vi.advanceTimersByTimeAsync(45_000);
      first.emit('chat-patch', JSON.stringify({ base: 'missing' }), '3');
      expect(read.mock.calls[0][1].signal.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(45_000);
      expect(read).toHaveBeenCalledTimes(2);
      oldRead.resolve(conversationResponse(403));
      await vi.advanceTimersByTimeAsync(15_000);
      expect(read).toHaveBeenCalledTimes(2);
      nextRead.resolve(Response.json({ conversation: { ...chat('Done', 4), state: 'idle' } }));
      await vi.advanceTimersByTimeAsync(0);
      expect(shown.mock.calls.map(([value]) => value.updatedAt)).toEqual([1, 4]);
      expect(FakeEventSource.instances[1].closed).toBe(false);
      close();
    });

    it('shares a pending watchdog read across ticks and a concurrent permanent disconnect', async () => {
      const pending = Promise.withResolvers<Response>();
      const read = vi.fn().mockReturnValue(pending.promise);
      vi.stubGlobal('fetch', read);
      const shown = vi.fn();
      const close = subscribeSuperAgentChat('chat-1', shown);
      const stream = FakeEventSource.instances[0];
      stream.emit('chat', JSON.stringify(chat('B', 1)), '1');
      await vi.advanceTimersByTimeAsync(120_000);
      failClosed(stream);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(read).toHaveBeenCalledOnce();
      pending.resolve(Response.json({ conversation: chat('Building', 2) }));
      await vi.advanceTimersByTimeAsync(0);
      expect(shown).toHaveBeenLastCalledWith(chat('Building', 2));
      expect(FakeEventSource.instances).toHaveLength(2);
      close();
    });

    it.each([401, 403, 404])('retires a silent stream after HTTP %i', async status => {
      const read = vi.fn().mockResolvedValue(conversationResponse(status));
      vi.stubGlobal('fetch', read);
      const close = subscribeSuperAgentChat('chat-1', vi.fn());
      const stream = FakeEventSource.instances[0];
      stream.emit('chat', JSON.stringify(chat('B', 1)), '1');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(stream.closed).toBe(true);
      expect(read).toHaveBeenCalledOnce();
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
      close();
    });

    it.each(['watchdog', 'reopen'])('ignores an in-flight %s read after unsubscribe, including cache writes', async mode => {
      setClientCacheOverrideForTest(true);
      clearSuperAgentCache();
      const pending = Promise.withResolvers<Response>();
      const read = vi.fn().mockReturnValue(pending.promise);
      vi.stubGlobal('fetch', read);
      const shown = vi.fn();
      const close = subscribeSuperAgentChat('chat-1', shown);
      try {
        const stream = FakeEventSource.instances[0];
        stream.emit('chat', JSON.stringify(chat('B', 1)), '1');
        if (mode === 'reopen') failClosed(stream);
        await vi.advanceTimersByTimeAsync(mode === 'reopen' ? 1_000 : 45_000);
        expect(read).toHaveBeenCalledOnce();
        close();
        expect(read.mock.calls[0][1].signal.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
        pending.resolve(Response.json({ conversation: chat('Late', 2) }));
        await vi.advanceTimersByTimeAsync(0);
        expect(peekCachedSuperAgentChat('chat-1')?.updatedAt).not.toBe(2);
        expect(shown).toHaveBeenCalledOnce();
        expect(FakeEventSource.instances).toHaveLength(1);
      } finally {
        close();
        clearSuperAgentCache();
        setClientCacheOverrideForTest(null);
      }
    });

    it('shows the completed HTTP snapshot before reopening even if SSE keeps failing', async () => {
      const done = { ...chat('Done', 2), state: 'idle' };
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ conversation: done })));
      const seen: [string, number][] = [];
      const close = subscribeSuperAgentChat('chat-1', next => seen.push([next.state, FakeEventSource.instances.length]));
      const stream = FakeEventSource.instances[0];
      stream.emit('chat', JSON.stringify(chat('B', 1)), '1');
      failClosed(stream);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(seen).toEqual([['running', 1], ['idle', 1]]);
      failClosed(FakeEventSource.instances[1]);
      close();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('does not reopen if the snapshot callback unsubscribes', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(conversationResponse(200)));
      const close = subscribeSuperAgentChat('chat-1', () => close());
      failClosed(FakeEventSource.instances[0]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('subscribes again once the server answers, backing off while it does not', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(conversationResponse(503))
        .mockResolvedValueOnce(conversationResponse(200));
      vi.stubGlobal('fetch', fetchMock);
      const onError = vi.fn();
      const unsubscribe = subscribeSuperAgentChat('chat-1', vi.fn(), onError);

      failClosed(FakeEventSource.instances[0]);
      expect(onError).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(FakeEventSource.instances).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(2_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(FakeEventSource.instances).toHaveLength(2);
      expect(FakeEventSource.instances[1].url).toBe(FakeEventSource.instances[0].url);

      unsubscribe();
      expect(FakeEventSource.instances[1].closed).toBe(true);
    });

    it('does not subscribe again to a conversation that is gone or no longer readable', async () => {
      for (const status of [401, 403, 404]) {
        FakeEventSource.instances = [];
        const fetchMock = vi.fn().mockResolvedValue(conversationResponse(status));
        vi.stubGlobal('fetch', fetchMock);
        const unsubscribe = subscribeSuperAgentChat('chat-1', vi.fn(), vi.fn());

        failClosed(FakeEventSource.instances[0]);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(FakeEventSource.instances).toHaveLength(1);
        unsubscribe();
      }
    });

    it('leaves a stream the browser is still retrying alone, and stops retrying after unsubscribe', async () => {
      const fetchMock = vi.fn().mockResolvedValue(conversationResponse(200));
      vi.stubGlobal('fetch', fetchMock);
      const unsubscribe = subscribeSuperAgentChat('chat-1', vi.fn(), vi.fn());

      FakeEventSource.instances[0].onerror?.();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchMock).not.toHaveBeenCalled();

      failClosed(FakeEventSource.instances[0]);
      unsubscribe();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(FakeEventSource.instances).toHaveLength(1);
    });
  });
});
