// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

const ensureActiveLocaleNamespaces = vi.fn<(namespaces: readonly string[]) => Promise<void>>(() => Promise.resolve());

vi.mock('../i18n/messages', () => ({
  ensureActiveLocaleNamespaces: (namespaces: readonly string[]) => ensureActiveLocaleNamespaces(namespaces),
}));

vi.mock('./ExecutionTimeline', () => ({
  ExecutionTimeline: () => null,
  ApprovalCard: () => null,
}));

function stubSaveData(saveData: boolean) {
  Object.defineProperty(navigator, 'connection', {
    configurable: true,
    value: { saveData },
  });
}

afterEach(() => {
  ensureActiveLocaleNamespaces.mockReset();
  ensureActiveLocaleNamespaces.mockResolvedValue();
  vi.resetModules();
  delete (navigator as Navigator & { connection?: unknown }).connection;
});

it('skips speculative preload under Data Saver but still loads required assets locale for component loaders', async () => {
  stubSaveData(true);
  const {
    loadApprovalCardComponent,
    loadExecutionTimelineComponent,
    preloadExecutionTimeline,
  } = await import('./executionTimelinePreload');

  preloadExecutionTimeline();
  await Promise.resolve();
  expect(ensureActiveLocaleNamespaces).not.toHaveBeenCalled();

  const timeline = await loadExecutionTimelineComponent();
  expect(typeof timeline.default).toBe('function');
  expect(ensureActiveLocaleNamespaces).toHaveBeenCalledWith(['assets']);

  ensureActiveLocaleNamespaces.mockClear();
  ensureActiveLocaleNamespaces.mockRejectedValueOnce(new Error('offline locale chunk'));
  const approval = await loadApprovalCardComponent();
  expect(typeof approval.default).toBe('function');
  expect(ensureActiveLocaleNamespaces).toHaveBeenCalledWith(['assets']);
});
