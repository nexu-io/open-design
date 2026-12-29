// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./i18n/initialLocale', () => ({ readInitialLocaleChoice: () => ({ locale: 'en' }) }));
vi.mock('./router/initialExplore', () => ({ initialLandingPage: () => 'explore' }));
vi.mock('./router/pageImports', () => ({
  loadExplorePage: () => new Promise(() => {}),
  loadSuperAgentPage: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"><div class="motion-loading" role="status"><span class="motion-loading-mark" role="progressbar" aria-label="OpenDesign"></span></div></div>';
  sessionStorage.clear();
  vi.doMock('./main', () => {
    const error = new Error('Required Studio module is unavailable');
    window.dispatchEvent(Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload: error }));
    throw error;
  });
});

afterEach(() => {
  vi.doUnmock('./main');
  vi.restoreAllMocks();
  sessionStorage.clear();
  document.body.replaceChildren();
});

async function startAndCheck(check: (reload: ReturnType<typeof vi.spyOn>) => Promise<void>) {
  const listen = vi.spyOn(window, 'addEventListener');
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await import('./startStudio');
    await check(reload);
  } finally {
    for (const [type, listener] of listen.mock.calls) {
      if (type === 'vite:preloadError') window.removeEventListener(type, listener);
    }
  }
}

it('retains the startup shell during the first automatic reload, even while a speculative import is pending', async () => {
  await startAndCheck(async reload => {
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.querySelector('#root > .motion-loading')?.getAttribute('role')).toBe('status');
    expect(document.querySelector('#root > .motion-loading button')).toBeNull();
  });
});

it('replaces the initial loading shell when the required main import rejects after the automatic reload', async () => {
  sessionStorage.setItem('openmotion.chunk-reload', JSON.stringify({ href: window.location.href, at: Date.now() }));
  await startAndCheck(async reload => {
    await vi.waitFor(() => {
      expect(document.querySelector('#root > .motion-loading[role="alert"] button')?.textContent)
        .toBe('Failed to load · Click to reload');
    });
    expect(reload).not.toHaveBeenCalled();
  });
});

it('OPEND-6657: automatically reloads once when main dynamic import fails with a chunk load error without vite:preloadError', async () => {
  vi.doMock('./main', () => {
    throw new TypeError('Failed to fetch dynamically imported module: https://studio.test/editor-assets/main-zSmyRxQ4.js');
  });
  await startAndCheck(async reload => {
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.querySelector('#root > .motion-loading')?.getAttribute('role')).toBe('status');
    expect(document.querySelector('#root > .motion-loading button')).toBeNull();
  });

  // A repeated chunk failure within the cooldown window must show manual recovery instead of looping or hanging.
  vi.resetModules();
  await startAndCheck(async reload => {
    reload.mockClear();
    await vi.waitFor(() => {
      expect(document.querySelector('#root > .motion-loading[role="alert"] button')?.textContent)
        .toBe('Failed to load · Click to reload');
    });
    expect(reload).not.toHaveBeenCalled();
  });
});

it('delays manual startup recovery until a legacy handoff is abandoned', async () => {
  const { beginLegacyHandoff } = await import('./utils/chunkLoadRecovery');
  const release = beginLegacyHandoff();
  const failed = Promise.withResolvers<void>();
  vi.doMock('./main', () => {
    failed.resolve();
    throw new Error('Startup failed');
  });
  await startAndCheck(async reload => {
    await failed.promise;
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(document.querySelector('#root > .motion-loading')?.getAttribute('role')).toBe('status');
    release();
    await vi.waitFor(() => expect(document.querySelector('#root > .motion-loading[role="alert"] button')).not.toBeNull());
    expect(reload).not.toHaveBeenCalled();
  });
});

it('reveals manual startup recovery if an automatic reload was cancelled', async () => {
  vi.useFakeTimers();
  try {
    await startAndCheck(async reload => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(5000);
      expect(reload).toHaveBeenCalledOnce();
      expect(document.querySelector('#root > .motion-loading[role="alert"] button')).toBeTruthy();
    });
  } finally {
    vi.useRealTimers();
  }
});
