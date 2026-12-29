// @vitest-environment happy-dom
import { act, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import * as observability from '@openmotion/observability/browser';
import { I18nProvider } from '../i18n/I18n';
import { lazyWithChunkReload, preloadableLazyWithChunkReload } from '../utils/chunkReload';
import { SectionErrorBoundary } from './SectionErrorBoundary';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('isolates a crash, reports it once and retries only the failed section', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const report = vi.spyOn(observability, 'captureStudioRenderCrash').mockReturnValue('unknown');
  const host = document.createElement('div');
  const root = createRoot(host, { onCaughtError: vi.fn() });
  const error = new Error('Private content');
  let fail = true;
  function Preview() {
    if (fail) throw error;
    return <article>Preview</article>;
  }
  const render = (resetKey: string) => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <textarea defaultValue="Draft" />
      <SectionErrorBoundary section="preview-card" resetKey={resetKey}><Preview /></SectionErrorBoundary>
    </I18nProvider>,
  ));
  try {
    await render('a');
    const draft = host.querySelector('textarea')!;
    draft.value = 'Edited';
    expect(report).toHaveBeenCalledExactlyOnceWith(
      error,
      'SectionErrorBoundary',
      expect.objectContaining({ surface: 'preview-card', componentStack: expect.stringContaining('Preview') }),
    );
    expect(host.textContent).not.toContain(error.message);
    const retry = () => act(async () => host.querySelector('button')!.click());
    await retry();
    expect(report).toHaveBeenCalledTimes(2);
    fail = false;
    await render('a');
    expect(host.querySelector('[role="alert"] button')?.textContent).toBe('Retry');
    await retry();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    const preview = host.querySelector('article');
    expect(preview?.parentElement).toBe(host);
    await render('b');
    expect(host.querySelector('article')).toBe(preview);
    fail = true;
    await render('b');
    expect(host.querySelector('article')).toBeNull();
    fail = false;
    await render('c');
    expect(host.querySelector('article')).toBeTruthy();
    expect(host.querySelector('textarea')).toBe(draft);
    expect(draft.value).toBe('Edited');
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  ['lazy', lazyWithChunkReload],
  ['preloadable', preloadableLazyWithChunkReload],
] as const)('retries the failed %s importer on manual recovery', async (_, wrap) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host, { onCaughtError: vi.fn() });
  const load = vi.fn(async () => ({ default: () => <article>Recovered</article> }))
    .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
  const Page = wrap(load, { storage: null });
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <SectionErrorBoundary><Suspense fallback="Loading"><Page /></Suspense></SectionErrorBoundary>
      </I18nProvider>,
    ));
    expect(host.textContent).toContain('Retry');
    expect(load).toHaveBeenCalledOnce();
    await act(async () => host.querySelector('button')!.click());
    expect(load).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe('Recovered');
  } finally {
    await act(async () => root.unmount());
  }
});

it('does not add a native reload to previously unwrapped imports', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host, { onCaughtError: vi.fn() });
  const reload = vi.fn();
  const Page = lazyWithChunkReload(async () => { throw new Error('ChunkLoadError'); }, { viteOnly: true, reload });
  try {
    await act(async () => root.render(
      <SectionErrorBoundary><Suspense fallback="Loading"><Page /></Suspense></SectionErrorBoundary>,
    ));
    expect(host.textContent).toContain('Retry');
    expect(reload).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});
