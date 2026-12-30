// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { communityGames } from '../motion/game/gameCatalog';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { preloadArtifactBrowserPane, SuperAgentWorkspace } from './SuperAgentWorkspace';
import { clearSuperAgentCache, superAgentCacheOwner } from './superAgentClient';
import { isTrialGameArtifact } from './gamePublish/gamePublishEntry';
import { DEEP_LINK_OWNER_WAIT_MS, useRequestedGameDeepLink } from './useRequestedGameDeepLink';

const ownedGame = { ...communityGames[0], id: 'cold-owned', title: 'Cold owned', source: 'mine' as const,
  external: undefined, multiplayer: false, status: 'ready', playUrl: '/cloud-api/games/cold-owned/play/index.html' };

// A signed-in cloud document starts with an "unknown" auth hint and no private cache owner
// until the account summary returns.
function coldOwnedGameDeepLink() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  clearSuperAgentCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('unknown');
  setPrivateSwrIdentity(null);
  const settings = window.happyDOM.settings;
  const loadFrames = settings.enableIframePageLoading;
  settings.enableIframePageLoading = false;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    settings.enableIframePageLoading = loadFrames;
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    clearSuperAgentCache();
    vi.unstubAllGlobals();
  });
  const cardOwners: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), location.href);
    if (url.pathname === `/cloud-api/games/${ownedGame.id}/card`) {
      cardOwners.push(superAgentCacheOwner());
      return Response.json({ ...ownedGame, deliveredShelfRevision: 'r1' });
    }
    if (url.pathname === `/cloud-api/games/${ownedGame.id}/preview-url`) {
      return Response.json({ url: '/signed/r1/index.html', revision: url.searchParams.get('revision') });
    }
    if (url.pathname === '/cloud-api/games') return Response.json({ games: [], counts: { all: 0 }, total: 0, nextOffset: null });
    return Response.json({});
  }));
  const render = () => act(async () => {
    root.render(<I18nProvider initialLocale="en">
      <SuperAgentWorkspace active isGameStudioRoute chatId={null} requestedMode="game" requestedGameId={ownedGame.id}
        onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
    </I18nProvider>);
  });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  const frame = () => container.querySelector<HTMLIFrameElement>('.om-sa-viewer iframe');
  return { cardOwners, frame, render, settle };
}

async function expectSignedPreview(frame: () => HTMLIFrameElement | null) {
  // Flush the suspended viewer before polling for the signed URL on a cold module cache.
  await act(async () => { await preloadArtifactBrowserPane(); });
  await vi.waitFor(() => expect(frame()?.src).toContain('/signed/r1/index.html'));
}

it('opens a private game deep link after a cold signed-in tab establishes its account owner', async () => {
  const { cardOwners, frame, render, settle } = coldOwnedGameDeepLink();
  await render();
  await settle();
  // The private card is not read under the unknown owner, so the preview cannot open and then be reset.
  expect(cardOwners).toEqual([]);
  expect(frame()).toBeNull();

  // The account summary establishes the owner after the deep-link effect first ran.
  await act(async () => {
    setCloudAuthHint('authenticated');
    expect(setPrivateSwrIdentity({ userId: 'test-user', workspaceId: 'test-workspace' })).toBe(true);
  });
  await expectSignedPreview(frame);
  expect(cardOwners.length).toBeGreaterThan(0);
  expect(cardOwners.every(owner => owner.startsWith('cloud:test-user'))).toBe(true);
  await settle();
  expect(frame()?.src).toContain('/signed/r1/index.html');
});

it('still opens a private game deep link when the account owner never resolves', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => { vi.useRealTimers(); });
  const { cardOwners, frame, render, settle } = coldOwnedGameDeepLink();
  await render();
  await settle();
  expect(cardOwners).toEqual([]);
  await act(async () => { await vi.advanceTimersByTimeAsync(DEEP_LINK_OWNER_WAIT_MS); });
  await expectSignedPreview(frame);
  expect(cardOwners[0]).toMatch(/^cloud:\|/);
});

it('reads the card immediately for a known guest without waiting for an owner', async () => {
  const { cardOwners, render, settle } = coldOwnedGameDeepLink();
  setCloudAuthHint('guest');
  await render();
  await settle();
  expect(cardOwners.length).toBeGreaterThan(0);
  expect(cardOwners.every(owner => owner.startsWith('cloud:|'))).toBe(true);
});

it('opens an unpinned community game offline with a bundled cover and no catalog source', async () => {
  const id = 'community-little-prince';
  const resolve = vi.fn();
  const root = createRoot(document.createElement('div'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setCachedCloudDisklessMode(false);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  function Link() {
    useRequestedGameDeepLink({ active: true, gameId: id, publicationId: null, owner: 'local', guest: false,
      handled: { current: null }, onClear: vi.fn(), onResolve: resolve });
    return null;
  }
  try {
    await act(async () => { root.render(<Link />); });
    await vi.dynamicImportSettled();
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ id, cover: expect.stringContaining('little-prince.webp') }), id, undefined);
    expect(fetch).not.toHaveBeenCalled();
    expect(isTrialGameArtifact({ id, kind: 'game-project', projectId: id, title: 'Trial', url: '', createdAt: 1, updatedAt: 1 })).toBe(true);
  } finally {
    act(() => root.unmount());
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  }
});
