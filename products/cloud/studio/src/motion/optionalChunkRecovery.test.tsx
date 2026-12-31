// @vitest-environment happy-dom
import { act, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { FlyoutErrorBoundary } from './sidebarFlyoutGuards';
import { OptionalModalErrorBoundary } from './OptionalModalErrorBoundary';
import { WorkspaceSearchTrigger } from './WorkspaceSearchTrigger';

const search = vi.hoisted(() => ({ failed: true }));
vi.mock('./SidebarSearch', () => ({
  SidebarSearch: () => {
    if (search.failed) throw new Error('Unavailable');
    return 'Search ready';
  },
}));

beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));
afterEach(() => vi.unstubAllGlobals());

it.each([FlyoutErrorBoundary, OptionalModalErrorBoundary])('retries an optional view when reopened (%#)', async Boundary => {
  const host = document.createElement('div');
  const root = createRoot(host, { onCaughtError: vi.fn() });
  const load = vi.fn(async () => ({ default: () => <article>Recovered</article> }))
    .mockRejectedValueOnce(new Error('ChunkLoadError'));
  const View = lazyWithChunkReload(load, { storage: null });
  const open = () => act(async () => root.render(<Boundary><Suspense fallback="Loading"><View /></Suspense></Boundary>));
  try {
    await open();
    expect(host.textContent).toBe('');
    await act(async () => root.render(null));
    await open();
    expect(host.textContent).toBe('Recovered');
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
  }
});

it('lets the fallback trigger reopen a failed search', async () => {
  const host = document.createElement('div');
  const root = createRoot(host, { onCaughtError: vi.fn() });
  const noop = vi.fn();
  try {
    await act(async () => root.render(
      <WorkspaceSearchTrigger sidebar={{ visible: true, onOpen: noop }} destination={null}
        onChoose={noop} onSkill={noop} onAsset={noop} onStudio={noop} onScene={noop}
        onAccount={noop} onLibrary={noop} onCommunity={noop} />,
    ));
    await act(async () => host.querySelector('button')!.click());
    search.failed = false;
    await act(async () => host.querySelector('button')!.click());
    expect(host.textContent).toBe('Search ready');
  } finally {
    await act(async () => root.unmount());
  }
});
