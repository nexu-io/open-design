// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { desktopJobsBridge, previewSandbox } from './desktopJobs';

const permissions = 'allow-scripts allow-same-origin allow-pointer-lock';
afterEach(() => { vi.unstubAllGlobals(); });

it('only recognizes the top-level bridge', () => {
  const report = vi.fn();
  vi.stubGlobal('window', { top: {}, odJobsV1: { report } });
  expect(desktopJobsBridge()).toBeUndefined();
});

it('keeps same-origin and unresolved desktop preview sources opaque', () => {
  vi.stubGlobal('odJobsV1', { report: vi.fn() });
  for (const url of [null, '', '/preview', location.origin + '/game', 'blob:' + location.origin + '/id', 'about:blank']) {
    expect(previewSandbox(url, permissions)).toBe('allow-scripts allow-pointer-lock');
  }
  expect(previewSandbox('https://preview.example.org/game', permissions)).toBe(permissions);
});

it('preserves browser and legacy sandbox policies', () => {
  for (const host of [undefined, {}]) {
    vi.stubGlobal('odJobsV1', host);
    expect(previewSandbox('/game', permissions)).toBe(permissions);
  }
});
