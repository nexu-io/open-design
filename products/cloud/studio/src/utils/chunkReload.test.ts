// @vitest-environment happy-dom
import { beginLegacyHandoff, warmModule } from './chunkLoadRecovery';
import { describe, expect, it, vi } from 'vitest';
import { attemptChunkReload, bindVitePreloadErrorReload, isChunkLoadError, preloadableLazyWithChunkReload } from './chunkReload';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('chunkReload', () => {
  it('recognizes stale dynamic-import and chunk load errors only', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: http://127.0.0.1:62280/editor-assets/App-old.js'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /editor-assets/settings.css'))).toBe(false);
    expect(isChunkLoadError(new Error('Loading CSS chunk 42 failed'))).toBe(true);
    expect(isChunkLoadError(new Error('ChunkLoadError: Loading chunk App failed'))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
  });

  it('reloads once per URL within the cooldown window and avoids reload loops', () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    let clock = 1_000;
    const urlA = 'http://127.0.0.1:62280/?project=project&session=project#project/project';
    const urlB = 'http://127.0.0.1:62280/?project=other&session=other#project/other';

    expect(attemptChunkReload({ href: urlA, now: () => clock, storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    // Second failure on the same URL within cooldown must not loop.
    clock += 3_000;
    expect(attemptChunkReload({ href: urlA, now: () => clock, storage, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // Different URL or expired cooldown can reload again.
    expect(attemptChunkReload({ href: urlB, now: () => clock, storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);

    clock += 20_000;
    expect(attemptChunkReload({ href: urlB, now: () => clock, storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it('keeps a failed speculative import from refreshing the editor, while a simultaneous required failure still recovers', async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    const onReloadInitiated = vi.fn();
    const dispose = bindVitePreloadErrorReload(window, { storage: memoryStorage(), reload }, onReloadInitiated);
    const raise = (error: Error) => window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: error }));
    try {
      await warmModule(async () => {
        const error = new Error('failed optional download');
        raise(error);
        throw error;
      });
      await vi.runAllTimersAsync();
      expect(reload).not.toHaveBeenCalled();
      expect(onReloadInitiated).not.toHaveBeenCalled();
      await warmModule(async () => { raise(new Error('failed required download')); });
      await vi.runAllTimersAsync();
      expect(reload).toHaveBeenCalledOnce();
      expect(onReloadInitiated).toHaveBeenCalledOnce();
    } finally {
      dispose();
      vi.useRealTimers();
    }
  });

  it('does not attempt automatic reload without functioning session storage', () => {
    const reload = vi.fn();
    expect(attemptChunkReload({ storage: null, reload })).toBe(false);
    const storageGetter = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });
    try {
      expect(attemptChunkReload({ reload })).toBe(false);
      expect(reload).not.toHaveBeenCalled();
    } finally {
      storageGetter.mockRestore();
    }
  });

  it('keeps a rejected Vite import out of named export adapters while reloading', async () => {
    const reload = vi.fn();
    const deps = { storage: memoryStorage(), reload };
    const target = new EventTarget();
    const cleanup = bindVitePreloadErrorReload(target, deps);
    const select = vi.fn((module: { ExecutionTimeline: () => null }) => ({ default: module.ExecutionTimeline }));
    const fail = async (): Promise<{ ExecutionTimeline: () => null }> => {
      const error = new TypeError('Failed to fetch dynamically imported module');
      const event = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload: error });
      target.dispatchEvent(event);
      // Vite's catch handler returns undefined if the listener cancels the event.
      if (!event.defaultPrevented) throw error;
      return undefined!;
    };
    try {
      const timeline = preloadableLazyWithChunkReload(() => fail().then(select), deps);
      const settled = vi.fn();
      void timeline.preload().then(settled, settled);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(reload).toHaveBeenCalledOnce();
      expect(select).not.toHaveBeenCalled();
      expect(settled).not.toHaveBeenCalled();

      // A second, distinct failure in the cooldown must reach manual recovery.
      const settings = preloadableLazyWithChunkReload(() => fail().then(select), deps);
      await expect(settings.preload()).rejects.toThrow('Failed to fetch dynamically imported module');
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      cleanup();
    }
  });

  it.each(['shared', 'later', 'warm only', 'persistent'])('recovers a warmed script only on demand (%s)', async mode => {
    vi.useFakeTimers();
    const target = new EventTarget();
    const reload = vi.fn();
    const deps = { storage: memoryStorage(), reload };
    const dispose = bindVitePreloadErrorReload(target, deps);
    const ready = { default: () => null };
    const fail = async (): Promise<typeof ready> => {
      const payload = new TypeError('Failed to fetch dynamically imported module');
      target.dispatchEvent(Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload }));
      throw payload;
    };
    const request = vi.fn(async () => ready).mockImplementationOnce(fail);
    let pending: Promise<typeof ready> | undefined;
    const load = () => pending ??= request().catch(error => { pending = undefined; throw error; });
    const view = preloadableLazyWithChunkReload(load, deps);
    try {
      const warm = warmModule(load);
      const settled = vi.fn();
      const shared = mode === 'shared' || mode === 'persistent';
      if (shared) void view.preload().catch(settled);
      await warm;
      await vi.advanceTimersByTimeAsync(1);
      expect(request).toHaveBeenCalledOnce();
      expect(reload).toHaveBeenCalledTimes(shared ? 1 : 0);
      expect(settled).not.toHaveBeenCalled();
      if (mode === 'warm only') return;
      if (shared) {
        await vi.advanceTimersByTimeAsync(3000);
        expect(settled).toHaveBeenCalledOnce();
      }
      if (mode === 'persistent') {
        request.mockImplementationOnce(fail);
        await expect(view.preload()).rejects.toThrow('Failed to fetch dynamically imported module');
      } else {
        await expect(view.preload()).resolves.toBe(ready);
      }
      expect(request).toHaveBeenCalledTimes(2);
      expect(reload).toHaveBeenCalledTimes(shared ? 1 : 0);
    } finally {
      dispose();
      vi.useRealTimers();
    }
  });

  it('respects a reload guard refusal even if the lazy consumer could reload', async () => {
    const target = new EventTarget();
    const reload = vi.fn();
    const dispose = bindVitePreloadErrorReload(target, { storage: null, reload });
    const payload = new TypeError('Failed to fetch dynamically imported module');
    const view = preloadableLazyWithChunkReload(async () => {
      target.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload }));
      throw payload;
    }, { storage: memoryStorage(), reload });
    try {
      await expect(view.preload()).rejects.toBe(payload);
      expect(reload).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });

  it.each(['stylesheet', 'script'])('separates a speculative %s failure from a required import', async kind => {
    vi.useFakeTimers();
    const target = new EventTarget();
    const reload = vi.fn();
    const deps = { storage: memoryStorage(), reload };
    const dispose = bindVitePreloadErrorReload(target, deps);
    const style = new Error('Unable to preload CSS for /editor-assets/settings.css');
    const script = new TypeError('Failed to fetch dynamically imported module');
    const [optional, required] = kind === 'stylesheet' ? [style, script] : [script, style];
    const fail = async (payload: Error): Promise<never> => {
      const event = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload });
      target.dispatchEvent(event);
      if (event.defaultPrevented) throw new Error('Unexpected cancellation');
      throw payload;
    };
    try {
      const view = preloadableLazyWithChunkReload(() => fail(required), deps);
      const settled = vi.fn();
      let warmError: unknown;
      await warmModule(async () => {
        void view.preload().catch(settled);
        await fail(optional).catch(error => { warmError = error; throw error; });
      });
      expect(warmError).toBe(optional);
      await vi.advanceTimersByTimeAsync(1);
      expect(reload).toHaveBeenCalledOnce();
      if (required === style) expect(settled).toHaveBeenCalledWith(style);
      else expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3000);
      expect(settled).toHaveBeenCalledWith(required);
    } finally {
      dispose();
      vi.useRealTimers();
    }
  });

  it.each(['cancelled', 'storage blocked', 'offline', 'cooldown'])('cancels the CSS event only when the original reload guard allows it (%s)', async mode => {
    const reload = vi.fn();
    const deps = { storage: mode === 'storage blocked' ? null : memoryStorage(), reload };
    const target = new EventTarget();
    const dispose = bindVitePreloadErrorReload(target, deps);
    vi.useFakeTimers();
    try {
      if (mode === 'offline') vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      if (mode === 'cooldown') attemptChunkReload(deps);
      const baseModule = vi.fn(async () => ({ default: () => null }));
      const lazy = preloadableLazyWithChunkReload(async () => {
        const payload = new Error('Unable to preload CSS for /editor-assets/settings.css');
        const event = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload });
        if (target.dispatchEvent(event)) throw payload;
        return baseModule();
      }, deps);
      const settled = vi.fn();
      void lazy.preload().then(() => settled('loaded'), () => settled('rejected'));
      await vi.advanceTimersByTimeAsync(50);
      const continued = mode === 'cancelled' || mode === 'offline';
      expect(settled).toHaveBeenCalledWith(continued ? 'loaded' : 'rejected');
      expect(baseModule).toHaveBeenCalledTimes(continued ? 1 : 0);
      expect(reload).toHaveBeenCalledTimes(mode === 'storage blocked' ? 0 : 1);
    } finally {
      dispose();
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it.each([undefined, null, 'module failed', 42])('preserves a non-object import rejection (%s)', payload => {
    const target = new EventTarget();
    const reload = vi.fn();
    const dispose = bindVitePreloadErrorReload(target, { storage: memoryStorage(), reload });
    try {
      const event = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      dispose();
    }
  });

  it.each(['cancelled', 'handoff storage failure', 'offline', 'blocked storage', 'reload throws'])('releases pending imports after %s and allows a fresh attempt', async mode => {
    vi.useFakeTimers();
    const release = mode === 'handoff storage failure' ? beginLegacyHandoff() : undefined;
    try {
      const reload = vi.fn(() => { if (mode === 'reload throws') throw new Error('blocked'); });
      const storage = memoryStorage();
      const deps = { storage: mode === 'blocked storage' ? null : storage, reload };
      if (mode === 'offline') vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const error = new TypeError('Failed to fetch dynamically imported module');
      const importer = vi.fn(async () => ({ default: () => null })).mockRejectedValueOnce(error);
      const lazy = preloadableLazyWithChunkReload(importer, deps);
      const settled = vi.fn();
      void lazy.preload().then(settled, settled);
      await vi.advanceTimersByTimeAsync(0);
      if (release) {
        storage.setItem = () => { throw new Error('storage blocked after handoff'); };
        release();
      }
      await vi.advanceTimersByTimeAsync(5000);
      expect(settled).toHaveBeenCalledWith(error);
      expect(reload).toHaveBeenCalledTimes(mode === 'cancelled' || mode === 'reload throws' ? 1 : 0);
      await expect(lazy.preload()).resolves.toHaveProperty('default');
      expect(importer).toHaveBeenCalledTimes(2);
    } finally {
      release?.();
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it('does not add automatic reloads for CSS errors outside the Vite listener', async () => {
    const reload = vi.fn();
    const error = new Error('Unable to preload CSS for /editor-assets/settings.css');
    const lazy = preloadableLazyWithChunkReload(async () => { throw error; }, { storage: memoryStorage(), reload });
    const settled = vi.fn();
    void lazy.preload().catch(settled);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(reload).not.toHaveBeenCalled();
    expect(settled).toHaveBeenCalledWith(error);
  });
});
