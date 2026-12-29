// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { SuperAgentArtifact, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import type { GameCard } from '../../../shared/game-contract';
import { I18nProvider } from '../i18n/I18n';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { dispatchCloudSignOutAccountChanged, setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { gameApi } from '../motion/game/gameCatalog';
import * as gameTracking from '../motion/game/gameTracking';
import { ArtifactBrowserPane, NEW_VIEWER_TAB_ID } from './ArtifactBrowserPane';

// Keep the real module surface so newly added cloud-runtime exports (such as
// useIsKnownCloudGuest) stay available to transitively imported components.
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/cloudRuntime')>(),
  useCloudDisklessMode: () => true,
  getCachedCloudDisklessMode: () => true,
  isCloudDisklessMode: () => true,
}));

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

function renderNewTabPane(overrides?: {
  activeTabId?: string;
  artifacts?: SuperAgentArtifact[];
  workspaceItems?: SuperAgentResourceAttachment[];
  onOpenResource?: (item: SuperAgentResourceAttachment) => void;
}) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const noop = vi.fn();
  const onOpenResource = overrides?.onOpenResource ?? vi.fn();

  const render = (props?: Partial<ComponentProps<typeof ArtifactBrowserPane>>) =>
    act(async () => {
      root.render(
        <I18nProvider>
          <ArtifactBrowserPane
            chatId="chat-1"
            artifacts={overrides?.artifacts ?? []}
            openTabIds={overrides?.activeTabId ? [overrides.activeTabId] : []}
            activeTabId={overrides?.activeTabId ?? NEW_VIEWER_TAB_ID}
            expanded={false}
            workspaceItems={overrides?.workspaceItems ?? []}
            onSelectTab={noop}
            onCloseTab={noop}
            onNewTab={noop}
            onOpenWebUrl={noop}
            onOpenArtifact={noop}
            onOpenResource={onOpenResource}
            onToggleExpand={noop}
            onClosePane={noop}
            onAttachArtifact={noop}
            onAttachBrowserAnnotation={noop}
            onOpenInDesignStudio={noop}
            onOpenInMotionStudio={noop}
            onOpenInAssets={noop}
            onOpenInBrandKit={noop}
            {...props}
          />
        </I18nProvider>,
      );
    });

  return { container, root, render, onOpenResource };
}

function ownedGamePane(status: GameCard['status'] = 'ready', deliveredShelfRevision?: string) {
  const settings = window.happyDOM.settings;
  const loadFrames = settings.enableIframePageLoading;
  settings.enableIframePageLoading = false;
  onTestFinished(() => { settings.enableIframePageLoading = loadFrames; });
  const game: GameCard = {
    id: 'owned-runner', source: 'mine', title: 'Runner', genre: 'casual', description: '',
    style: null, setting: null, multiplayer: false, maxPlayers: 1, status, cover: null,
    playUrl: '/motion-api/games/owned-runner/play/index.html', controls: '', remixOf: null,
    plays: 0, likes: 0, dislikes: 0, reaction: 0, favorite: false,
    createdAt: '2026-12-01', updatedAt: '2026-12-02', deliveredShelfRevision,
  };
  const artifact: SuperAgentArtifact = {
    id: `game:${game.id}`, projectId: game.id, kind: 'game-project', url: game.playUrl,
    title: game.title, revision: game.updatedAt, createdAt: 1, updatedAt: 2,
  };
  const pane = renderNewTabPane({ activeTabId: artifact.id, artifacts: [artifact] });
  const render = (props?: Partial<ComponentProps<typeof ArtifactBrowserPane>>) => pane.render({
    chatId: null, studioMode: 'game', openedGame: game, ...props,
  });
  const signedRevisions: Array<string | null> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = new URL(String(input), location.href);
    if (url.pathname.endsWith('/preview-url')) {
      const revision = url.searchParams.get('revision');
      signedRevisions.push(revision);
      return Response.json({ url: `/signed/${revision ?? 'current'}/index.html`, revision });
    }
    return Response.json({});
  });
  const frame = () => pane.container.querySelector<HTMLIFrameElement>('iframe[title="Runner"]');
  const refresh = () => pane.container.querySelector<HTMLButtonElement>('button[aria-label="New version ready · Refresh"]');
  return { ...pane, game, artifact, render, signedRevisions, frame, refresh };
}

it.each([false, true])('loads pinned details once for Game info and Remix (CMS metadata: %s)', async (withMetadata) => {
  setCloudAuthHint('guest');
  onTestFinished(() => setCloudAuthHint(null));
  const pane = ownedGamePane('ready');
  const publication = 'fixture-publication';
  pane.game.source = 'template';
  if (withMetadata) Object.assign(pane.game, { description: 'Gallery summary', controls: 'Tap' });
  pane.game.templatePublicationId = publication;
  pane.artifact.url = pane.game.playUrl + '?templatePublicationId=' + publication;
  const lookup = vi.spyOn(gameApi, 'lookup').mockResolvedValue({
    ...pane.game, description: 'Outrun the storm', controls: 'Tap to dash',
    remix: { skins: [{ id: 'original', name: 'Original', thumb: 'original.png' },
      { id: 'sea', name: 'Sea', thumb: 'sea.png' }], params: [] },
  });
  try {
    await pane.render({
      onUseGameInAgent: vi.fn(),
      gameFeed: {
        currentGame: pane.game, totalPoolCount: 1, transitionDirection: null, cycledNotice: false,
        onNextGame: vi.fn(), onPreviousGame: vi.fn(), onSurpriseMe: vi.fn(),
      },
    });
    expect(lookup).toHaveBeenCalledWith(pane.game.id, publication, true);
    expect(pane.container.querySelector('[data-testid="feed-rail-reskin"]')).toBeTruthy();
    await act(async () => pane.container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click());
    const info = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')]
      .find(item => item.textContent?.includes('Game info'));
    await act(async () => info!.click());
    const section = pane.container.querySelector('section[aria-label="Game info"]');
    expect(section?.textContent).toContain('Outrun the storm');
    expect(section?.textContent).toContain('Tap to dash');
    expect(lookup).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => pane.root.unmount());
  }
});

describe('owned cloud game deliveries in the open preview', () => {
  it('loads a new committed revision automatically and waits for Refresh once the player interacts', async () => {
    const pane = ownedGamePane('ready', 'shelf-a');
    const refreshSpy = vi.spyOn(gameTracking, 'reportGamePreviewRefresh');
    const card = vi.spyOn(gameApi, 'cloudCard').mockResolvedValue({ ...pane.game, updatedAt: 'new title timestamp' });
    try {
      await pane.render();
      const first = pane.frame();
      expect(first?.src).toContain('/signed/shelf-a/index.html');
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(card).toHaveBeenCalledTimes(2);
      expect(pane.frame()).toBe(first);
      expect(pane.signedRevisions).toEqual(['shelf-a']);
      expect(refreshSpy).not.toHaveBeenCalled();

      card.mockResolvedValue({ ...pane.game, deliveredShelfRevision: 'shelf-b' });
      await act(() => vi.advanceTimersByTimeAsync(5000));
      const second = pane.frame();
      expect(second).not.toBe(first);
      expect(second?.src).toContain('/signed/shelf-b/index.html');
      expect(pane.refresh()).toBeNull();
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(refreshSpy).toHaveBeenNthCalledWith(1, 'preview_auto_refresh', expect.objectContaining({ id: 'owned-runner' }), 'owned-runner');

      await act(async () => second!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      card.mockResolvedValue({ ...pane.game, deliveredShelfRevision: 'shelf-c' });
      await act(async () => window.dispatchEvent(new Event('focus')));
      expect(pane.frame()).toBe(second);
      expect(pane.frame()?.src).toContain('/signed/shelf-b/index.html');
      expect(pane.signedRevisions).toEqual(['shelf-a', 'shelf-b']);
      expect(pane.refresh()).toBeTruthy();
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      await act(async () => pane.refresh()!.click());
      expect(pane.frame()?.src).toContain('/signed/shelf-c/index.html');
      expect(pane.refresh()).toBeNull();
      expect(refreshSpy).toHaveBeenCalledTimes(2);
      expect(refreshSpy).toHaveBeenNthCalledWith(2, 'preview_manual_refresh', expect.objectContaining({ id: 'owned-runner' }), 'owned-runner');
    } finally {
      await act(async () => pane.root.unmount());
    }
  });

  it('recognizes the first delivery after a legacy draft opens and waits until it is ready', async () => {
    const pane = ownedGamePane('draft');
    const card = vi.spyOn(gameApi, 'cloudCard').mockResolvedValue({ ...pane.game, deliveredShelfRevision: 'first-save' });
    try {
      await pane.render();
      expect(pane.frame()).toBeNull();
      card.mockResolvedValue({ ...pane.game, deliveredShelfRevision: 'first-save', status: 'ready' });
      await act(async () => window.dispatchEvent(new Event('focus')));
      expect(pane.frame()?.src).toContain('/signed/first-save/index.html');
      expect(pane.signedRevisions).toEqual(['first-save']);
    } finally {
      await act(async () => pane.root.unmount());
    }
  });

  it('pauses in Code and keeps an explicitly selected historical revision pinned', async () => {
    const pane = ownedGamePane('ready', 'opened');
    const card = vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(pane.game);
    try {
      await pane.render();
      await act(async () => pane.container.querySelector<HTMLButtonElement>('button[data-tab-id="code"]')!.click());
      const codeReads = card.mock.calls.length;
      await act(async () => window.dispatchEvent(new Event('focus')));
      await act(() => vi.advanceTimersByTimeAsync(10000));
      expect(card).toHaveBeenCalledTimes(codeReads);

      const historic = { ...pane.artifact, url: `${pane.game.playUrl}?revision=historical` };
      await pane.render({ artifacts: [historic] });
      await act(async () => pane.container.querySelector<HTMLButtonElement>('button[data-tab-id="preview"]')!.click());
      const historicalReads = card.mock.calls.length;
      const frame = pane.frame();
      expect(frame?.src).toContain('/signed/historical/index.html');
      card.mockResolvedValue({ ...pane.game, deliveredShelfRevision: 'latest' });
      await act(() => vi.advanceTimersByTimeAsync(10000));
      expect(card).toHaveBeenCalledTimes(historicalReads);
      expect(pane.frame()).toBe(frame);
      expect(pane.refresh()).toBeNull();
    } finally {
      await act(async () => pane.root.unmount());
    }
  });

  it('switches cleanly between V1 and V2 per-revision delivery tabs and scopes Share status to each revision (SA-09)', async () => {
    const pane = ownedGamePane('ready', '19');
    const v1: SuperAgentArtifact = {
      ...pane.artifact,
      id: `game:${pane.game.id}@18`,
      url: `${pane.game.playUrl}?revision=18`,
      playableRevision: '18',
    };
    const v2: SuperAgentArtifact = {
      ...pane.artifact,
      id: `game:${pane.game.id}@19`,
      url: `${pane.game.playUrl}?revision=19`,
      playableRevision: '19',
    };
    vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(pane.game);
    const shareUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = new URL(String(input), location.href);
      if (url.pathname.endsWith('/preview-url')) {
        const revision = url.searchParams.get('revision');
        pane.signedRevisions.push(revision);
        return Response.json({ url: `/signed/${revision ?? 'current'}/index.html`, revision });
      }
      if (url.pathname.includes('/web-publish/game/')) {
        shareUrls.push(url.pathname + url.search);
        return Response.json({ active: null, publications: [], accountSignedIn: true, freshness: 'unknown' });
      }
      return Response.json({});
    });
    try {
      await pane.render({ artifacts: [v1, v2], openTabIds: [v1.id, v2.id], activeTabId: v1.id });
      expect(pane.frame()?.src).toContain('/signed/18/index.html');
      const shareV1 = pane.container.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!;
      await act(async () => shareV1.click());
      expect(shareUrls.some(url => url.includes('revision=18'))).toBe(true);

      await pane.render({ artifacts: [v1, v2], openTabIds: [v1.id, v2.id], activeTabId: v2.id });
      expect(pane.frame()?.src).toContain('/signed/19/index.html');
      const shareV2 = pane.container.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!;
      await act(async () => shareV2.click());
      expect(shareUrls.some(url => url.includes('revision=19'))).toBe(true);
    } finally {
      await act(async () => pane.root.unmount());
    }
  });

  it('checks once on visibility restore and ignores pending reads when the preview becomes hidden or inactive', async () => {
    const pane = ownedGamePane('ready', 'shelf-a');
    let resolveCard!: (game: GameCard) => void;
    const card = vi.spyOn(gameApi, 'cloudCard').mockImplementation(() => new Promise(resolve => { resolveCard = resolve; }));
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    try {
      await pane.render();
      const first = pane.frame();
      await act(async () => window.dispatchEvent(new Event('focus')));
      await act(() => vi.advanceTimersByTimeAsync(10000));
      expect(card).toHaveBeenCalledTimes(1);

      hidden.mockReturnValue(true);
      await act(async () => document.dispatchEvent(new Event('visibilitychange')));
      expect(card.mock.calls[0]?.[1]?.aborted).toBe(true);
      await act(async () => resolveCard({ ...pane.game, deliveredShelfRevision: 'stale' }));
      await act(() => vi.advanceTimersByTimeAsync(10000));
      expect(card).toHaveBeenCalledTimes(1);
      expect(pane.frame()).toBe(first);

      hidden.mockReturnValue(false);
      await act(async () => document.dispatchEvent(new Event('visibilitychange')));
      expect(card).toHaveBeenCalledTimes(2);
      await pane.render({ active: false });
      expect(card.mock.calls[1]?.[1]?.aborted).toBe(true);
      await act(async () => resolveCard({ ...pane.game, deliveredShelfRevision: 'inactive' }));
      await act(async () => window.dispatchEvent(new Event('focus')));
      expect(card).toHaveBeenCalledTimes(2);
      expect(pane.signedRevisions).toEqual(['shelf-a']);
    } finally {
      await act(async () => pane.root.unmount());
    }
  });
});

it('opens cloud sharing from the Motion project viewer', async () => {
  const artifact: SuperAgentArtifact = {
    id: 'reel', kind: 'motion-project', projectId: 'project-id', title: 'Motion reel', createdAt: 1, updatedAt: 1,
  };
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
    active: null, publications: [], accountSignedIn: true, freshness: 'unknown',
  }));
  const pane = renderNewTabPane({ artifacts: [artifact], activeTabId: artifact.id });
  try {
    await pane.render();
    const share = pane.container.querySelector<HTMLButtonElement>('button[aria-label="Publish project preview"]');
    expect(share).toBeTruthy();
    await act(async () => share!.click());
    expect(fetch.mock.calls.some(([url]) => String(url).startsWith('/motion-api/web-publish/motion/project-id'))).toBe(true);
    expect(document.body.textContent).toContain('Publish project preview & copy link');
  } finally {
    await act(async () => pane.root.unmount());
  }
});

describe('ArtifactBrowserPane cloud quick-open games', () => {
  it('fetches default cloud games immediately on new tab, separates session artifacts, and opens templates/community/projects with exact previewUrl', async () => {
    const pubId = '12345678-1234-4123-8123-123456789abc';
    const searchSpy = vi.spyOn(gameApi, 'search').mockResolvedValue({
      query: '',
      projects: [
        {
          id: 'my-space-game',
          title: 'My Space Game',
          description: 'Owned draft',
          genre: 'shooter',
          style: 'pixel',
          status: 'ready',
          cover: null,
          revision: 'r1',
          updatedAt: '2026-12-02T10:00:00.000Z',
        },
      ],
      templates: [
        {
          id: 'catch-fish',
          title: 'Catch Fish',
          description: 'Official template',
          genre: 'casual',
          style: null,
          cover: null,
          source: 'template',
          templatePublicationId: pubId,
        },
        {
          id: 'community-little-prince',
          title: 'The Little Prince: Star Journey',
          description: 'Watercolour 3D planet exploration',
          genre: 'story',
          style: '3d',
          cover: null,
          source: 'community',
          external: {
            url: 'https://littleprince.dev/',
            author: '@Saccc_c',
            postUrl: 'https://x.com/Saccc_c/status/2109962425512734739',
            model: 'Opus 5.5',
            embeddable: true,
          },
        },
      ],
    });

    const sessionArtifact: SuperAgentArtifact = {
      id: 'game:session-only',
      kind: 'game-project',
      title: 'Current Session Draft',
      projectId: 'session-only',
      createdAt: 1,
      updatedAt: 1,
    };

    const { container, root, render, onOpenResource } = renderNewTabPane({
      artifacts: [sessionArtifact],
    });

    try {
      await render();
      await act(async () => {
        await Promise.resolve();
      });

      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(searchSpy).toHaveBeenCalledWith('', expect.objectContaining({ scope: 'all', limit: 12 }));

      const sections = [...container.querySelectorAll('.om-sa-newtab-section')];
      expect(sections.length).toBeGreaterThanOrEqual(2);
      expect(sections[0]?.textContent).toContain('Current Session Draft');
      expect(sections[1]?.textContent).toContain('My Space Game');
      expect(sections[1]?.textContent).toContain('Catch Fish');
      expect(sections[1]?.textContent).toContain('The Little Prince: Star Journey');

      // Click community external game -> forwards external https URL in previewUrl
      const communityBtn = [...sections[1]!.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent?.includes('The Little Prince: Star Journey'),
      )!;
      await act(async () => {
        communityBtn.click();
      });
      expect(onOpenResource).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'community-little-prince',
          kind: 'game-project',
          previewUrl: 'https://littleprince.dev/',
        }),
      );

      // Click official Prism template -> forwards pinned templatePublicationId in previewUrl
      const templateBtn = [...sections[1]!.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent?.includes('Catch Fish'),
      )!;
      await act(async () => {
        templateBtn.click();
      });
      expect(onOpenResource).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'catch-fish',
          kind: 'game-project',
          previewUrl: `/motion-api/games/catch-fish/play/index.html?templatePublicationId=${pubId}`,
        }),
      );
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('debounces typed queries, preserves server-ranked synonym matches, retries on error, and refreshes on account change', async () => {
    const searchSpy = vi
      .spyOn(gameApi, 'search')
      .mockResolvedValueOnce({ query: '', projects: [], templates: [] })
      .mockRejectedValueOnce(new Error('temporary 503'))
      .mockResolvedValue({
        query: '水彩',
        projects: [],
        templates: [
          {
            id: 'community-little-prince',
            title: 'The Little Prince: Star Journey',
            description: 'Matched by Chinese description on server',
            genre: 'story',
            style: '3d',
            cover: null,
            source: 'community',
            external: {
              url: 'https://littleprince.dev/',
              author: '@Saccc_c',
              postUrl: 'https://x.com/Saccc_c/status/2109962425512734739',
              model: 'Opus 5.5',
              embeddable: true,
            },
          },
        ],
      });

    const { container, root, render } = renderNewTabPane();

    try {
      await render();
      await act(async () => {
        await Promise.resolve();
      });

      const searchInput = container.querySelector<HTMLInputElement>('.om-sa-newtab-search input')!;
      expect(searchInput).toBeTruthy();

      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, '水彩');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      const retryBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent === 'Retry loading games',
      )!;
      expect(retryBtn).toBeTruthy();

      await act(async () => {
        retryBtn.click();
        await vi.advanceTimersByTimeAsync(200);
      });

      // Server-matched item whose English title does not contain "水彩" must still be shown
      expect(container.textContent).toContain('The Little Prince: Star Journey');

      // Account change clears stale results and triggers a refresh
      await act(async () => {
        window.dispatchEvent(new Event('motion:account-changed'));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(searchSpy).toHaveBeenCalledTimes(4);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('preserves non-game workspace quick-open resources alongside 12 cloud templates without crowding them out', async () => {
    vi.spyOn(gameApi, 'search').mockResolvedValue({
      query: '',
      projects: [],
      templates: Array.from({ length: 12 }, (_, idx) => ({
        id: `tpl-${idx + 1}`,
        title: `Template ${idx + 1}`,
        description: 'Official template',
        genre: 'casual' as const,
        style: null,
        cover: null,
        source: 'template' as const,
      })),
    });

    const workspaceItems: SuperAgentResourceAttachment[] = [
      { id: 'design-1', kind: 'design-project', title: 'Landing Page Mockup' },
      { id: 'asset-1', kind: 'asset', title: 'Hero Sprite Sheet', versionId: 'v1', modality: 'image' },
      { id: 'kit-1', kind: 'brand-kit', title: 'Studio Brand Kit' },
    ];

    const { container, root, render } = renderNewTabPane({ workspaceItems });

    try {
      await render();
      await act(async () => {
        await Promise.resolve();
      });

      const quickOpenSection = container.querySelector('.om-sa-newtab-section')!;
      const cards = [...quickOpenSection.querySelectorAll<HTMLButtonElement>('.om-sa-newtab-card')];
      expect(cards.length).toBe(12);
      expect(quickOpenSection.textContent).toContain('Landing Page Mockup');
      expect(quickOpenSection.textContent).toContain('Hero Sprite Sheet');
      expect(quickOpenSection.textContent).toContain('Studio Brand Kit');
      expect(quickOpenSection.textContent).toContain('Template 1');
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('searches cloud games inside GameStudioTopbar switcher and opens selected community game', async () => {
    const searchSpy = vi.spyOn(gameApi, 'search').mockResolvedValue({
      query: '小王子',
      projects: [],
      templates: [
        {
          id: 'community-little-prince',
          title: 'The Little Prince: Star Journey',
          description: 'Watercolour 3D planet exploration',
          genre: 'story',
          style: '3d',
          cover: null,
          source: 'community',
          external: {
            url: 'https://littleprince.dev/',
            author: '@Saccc_c',
            postUrl: 'https://x.com/Saccc_c/status/2109962425512734739',
            model: 'Opus 5.5',
            embeddable: true,
          },
        },
      ],
    });

    const openArtifact: SuperAgentArtifact = {
      id: 'game:comet-guard',
      kind: 'game-project',
      title: 'Comet Guard',
      projectId: 'comet-guard',
      url: '/motion-api/games/comet-guard/play/index.html',
      createdAt: 1,
      updatedAt: 1,
    };

    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const noop = vi.fn();
    const onOpenResource = vi.fn();

    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <ArtifactBrowserPane
              chatId="chat-1"
              studioMode="game"
              artifacts={[openArtifact]}
              openTabIds={[openArtifact.id]}
              activeTabId={openArtifact.id}
              expanded={false}
              workspaceItems={[]}
              onSelectTab={noop}
              onCloseTab={noop}
              onNewTab={noop}
              onOpenWebUrl={noop}
              onOpenArtifact={noop}
              onOpenResource={onOpenResource}
              onToggleExpand={noop}
              onClosePane={noop}
              onAttachArtifact={noop}
              onAttachBrowserAnnotation={noop}
              onOpenInDesignStudio={noop}
              onOpenInMotionStudio={noop}
              onOpenInAssets={noop}
              onOpenInBrandKit={noop}
            />
          </I18nProvider>,
        );
      });

      // No cloud search at rest when viewing an open tab
      expect(searchSpy).not.toHaveBeenCalled();

      // Open GameStudioTopbar switcher popover and type a Chinese community query
      const trigger = container.querySelector<HTMLButtonElement>('.om-sa-game-target-trigger')!;
      expect(trigger).toBeTruthy();
      await act(async () => {
        trigger.click();
      });

      const input = document.querySelector<HTMLInputElement>('.om-sa-game-url-form input')!;
      expect(input).toBeTruthy();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '小王子');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      expect(searchSpy).toHaveBeenCalledWith('小王子', expect.objectContaining({ scope: 'all', limit: 6 }));

      const suggestRow = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-suggest-row')].find(
        btn => btn.textContent?.includes('The Little Prince: Star Journey'),
      )!;
      expect(suggestRow).toBeTruthy();
      await act(async () => {
        suggestRow.click();
      });

      expect(onOpenResource).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'community-little-prince',
          kind: 'game-project',
          previewUrl: 'https://littleprince.dev/',
        }),
      );
    } finally {
      await act(async () => root.unmount());
    }
  });
});

describe('cloud game preview error fallback and narrow mobile viewport scaling (OPEND-6589, OPEND-6660)', () => {
  it('automatically reauthorizes a pending public trial after account hydration', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('authenticated');
    setPrivateSwrIdentity(null);
    const pane = ownedGamePane('ready');
    pane.game.source = 'template';
    pane.game.templatePublicationId = 'fixture-publication';
    pane.artifact.url = pane.game.playUrl + '?templatePublicationId=fixture-publication';
    vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(pane.game);
    let finishFirstGrant!: (value: Response) => void;
    let requests = 0;
    const previewResponse = (label: string) => Response.json({
      url: '/motion-api/games/owned-runner/play/~t/om_gpt_fixture_' + label + '.sig/index.html',
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      if (!String(input).includes('/preview-url')) return Response.json({});
      if (++requests === 1) return new Promise<Response>(resolve => { finishFirstGrant = resolve; });
      return previewResponse('second');
    });
    try {
      await pane.render();
      expect(requests).toBe(1);
      await act(async () => {
        setPrivateSwrIdentity({ userId: 'fixture', workspaceId: 'workspace' });
        finishFirstGrant(previewResponse('first'));
      });
      expect(requests).toBe(2);
      expect(pane.frame()?.src).toContain('fixture_second');
      expect(pane.container.textContent).not.toContain('Could not load game files');
      const loadedFrame = pane.frame();
      await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
      expect(pane.frame()).toBe(loadedFrame);
      expect(requests).toBe(2);
    } finally {
      await act(async () => pane.root.unmount());
      setPrivateSwrIdentity(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('retires a standalone private game frame before the new account grant resolves', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('authenticated');
    setPrivateSwrIdentity({ userId: 'fixture-a', workspaceId: 'workspace' });
    const pane = ownedGamePane('ready');
    vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(pane.game);
    let finishNewGrant!: (value: Response) => void;
    let requests = 0;
    const previewResponse = (label: string) => Response.json({
      url: '/motion-api/games/owned-runner/play/~t/om_gpt_fixture_' + label + '.sig/index.html',
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = new URL(String(input), location.href);
      if (!url.pathname.endsWith('/preview-url')) return Response.json({});
      if (++requests === 1) return previewResponse('first');
      return new Promise<Response>(resolve => { finishNewGrant = resolve; });
    });
    try {
      await pane.render();
      expect(pane.frame()?.src).toContain('fixture_first');
      await act(async () => {
        setPrivateSwrIdentity({ userId: 'fixture-b', workspaceId: 'workspace' });
      });
      expect(pane.frame()?.src ?? '').not.toContain('fixture_first');
      await act(async () => { finishNewGrant(previewResponse('second')); });
      expect(pane.frame()?.src).toContain('fixture_second');
      await act(async () => {
        setPrivateSwrIdentity(null);
        dispatchCloudSignOutAccountChanged();
      });
      expect(pane.frame()?.src ?? '').not.toContain('fixture_second');
    } finally {
      await act(async () => pane.root.unmount());
      setPrivateSwrIdentity(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('shows a retryable error state instead of falling back to an unauthenticated main-origin URL when preview-url fails (OPEND-6589)', async () => {
    const pane = ownedGamePane('ready');
    vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(pane.game);
    let failPreview = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = new URL(String(input), location.href);
      if (url.pathname.endsWith('/preview-url')) {
        if (failPreview) {
          return new Response(JSON.stringify({ error: 'Game not found' }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          });
        }
        return Response.json({
          url: '/motion-api/games/owned-runner/play/~t/om_gpt_recovered.sig/index.html',
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        });
      }
      return Response.json({});
    });

    try {
      await pane.render();
      expect(pane.frame()).toBeNull();
      const alert = pane.container.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('Could not load game files');
      const retryBtn = [...pane.container.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent?.trim() === 'Retry',
      );
      expect(retryBtn).toBeTruthy();

      failPreview = false;
      await act(async () => {
        retryBtn!.click();
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(pane.frame()?.src).toContain('/play/~t/om_gpt_recovered.sig/index.html');
    } finally {
      await act(async () => pane.root.unmount());
    }
  });

  it('proportionally scales mobile 390x844 preset inside a narrow 350x278 split pane instead of squishing the iframe (OPEND-6660)', async () => {
    const settings = window.happyDOM.settings;
    const loadFrames = settings.enableIframePageLoading;
    settings.enableIframePageLoading = false;
    onTestFinished(() => { settings.enableIframePageLoading = loadFrames; });

    let resizeCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) { resizeCallback = cb; }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    const game: GameCard = {
      id: 'stardust-tap', source: 'mine', title: 'Stardust Tap', genre: 'casual', description: '',
      style: null, setting: null, multiplayer: false, maxPlayers: 1, status: 'ready', cover: null,
      playUrl: '/motion-api/games/stardust-tap/play/index.html', controls: '', remixOf: null,
      plays: 0, likes: 0, dislikes: 0, reaction: 0, favorite: false, orientation: 'portrait',
      createdAt: '2026-12-01', updatedAt: '2026-12-02', deliveredShelfRevision: 'rev-1',
    };
    const artifact: SuperAgentArtifact = {
      id: `game:${game.id}`, projectId: game.id, kind: 'game-project', url: game.playUrl,
      title: game.title, revision: game.updatedAt, createdAt: 1, updatedAt: 2,
    };
    const pane = renderNewTabPane({ activeTabId: artifact.id, artifacts: [artifact] });
    vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(game);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = new URL(String(input), location.href);
      if (url.pathname.endsWith('/preview-url')) {
        return Response.json({ url: '/signed/rev-1/index.html', revision: 'rev-1' });
      }
      return Response.json({});
    });

    try {
      await pane.render({ chatId: null, studioMode: 'game', openedGame: game });
      const stage = pane.container.querySelector<HTMLElement>('.om-sa-iframe-stage')!;
      expect(stage.getAttribute('data-viewport')).toBe('mobile');
      const initialIframe = pane.container.querySelector<HTMLIFrameElement>('iframe[title="Stardust Tap"]')!;
      expect(initialIframe).toBeTruthy();
      Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 350 });
      Object.defineProperty(stage, 'clientHeight', { configurable: true, value: 278 });

      await act(async () => {
        resizeCallback?.([], {} as ResizeObserver);
      });

      const frame = pane.container.querySelector<HTMLElement>('.om-sa-iframe-frame')!;
      expect(frame.getAttribute('data-scaled')).toBe('true');
      expect(pane.container.querySelector<HTMLIFrameElement>('iframe[title="Stardust Tap"]')).toBe(initialIframe);
      const scaledWidth = parseFloat(frame.style.width);
      const scaledHeight = parseFloat(frame.style.height);
      expect(scaledWidth).toBeLessThanOrEqual(350);
      expect(scaledHeight).toBeLessThanOrEqual(278);
      // Preserves portrait 390:844 ratio (~0.462) rather than clamping into a 350x278 landscape box.
      expect(scaledWidth / scaledHeight).toBeCloseTo(390 / 844, 1);

      const scaleBox = pane.container.querySelector<HTMLElement>('.om-sa-iframe-scale-box')!;
      expect(scaleBox).toBeTruthy();
      expect(scaleBox.style.width).toBe('390px');
      expect(scaleBox.style.height).toBe('844px');
      expect(scaleBox.style.transform).toMatch(/^scale\(0\.\d+\)$/);
    } finally {
      vi.unstubAllGlobals();
      await act(async () => pane.root.unmount());
    }
  });

  it('settles isolated preview lease errors as failure(network_error/upstream), recovers on Retry, and emits zero events for private guest previews (OPEND-6953)', async () => {
    const { buildBrowserTrackingRuntimeConfig } = await import('../../../shared/tracking-runtime-config.ts');
    const { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } = await import('../motion/trackingV2');
    type Packet = { event_name: string; studio: string; work_type: string; trace_id?: string; properties: Record<string, unknown> };
    const packets: Packet[] = [];
    const workLoads = () => packets.filter(packet => packet.event_name === 'work_load_finished');

    Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '0' });
    configureTrackingV2(buildBrowserTrackingRuntimeConfig({
      protocol: 'v2', env: 'test', surface: 'cloud_web', appVersion: '2.0.0', appCommit: '1234567',
      posthogEnabled: true, allowlistEnabled: true,
    }));

    // 1. Failed /preview-url lease settles as failure(network_error/upstream), and Retry recovers with a fresh load_id.
    const pane = ownedGamePane('ready', 'rev-lease');
    vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(pane.game);
    let failLease = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init?: RequestInit) => {
      const url = new URL(String(input), location.href);
      if (url.pathname.endsWith('/motion-api/tracking')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: Packet[] };
        if (Array.isArray(body.events)) packets.push(...body.events);
        return Response.json({ ok: true });
      }
      if (url.pathname.endsWith('/preview-url')) {
        if (failLease) return Response.json({ error: 'Preview lease failed' }, { status: 503 });
        return Response.json({ url: '/signed/rev-lease/index.html', revision: 'rev-lease' });
      }
      return Response.json({});
    });

    try {
      await pane.render();
      await flushTrackingV2();
      expect(workLoads()).toHaveLength(1);
      expect(workLoads()[0]).toMatchObject({
        studio: 'game',
        work_type: 'game',
        properties: {
          work_id: 'owned-runner',
          load_scene: 'studio_preview',
          is_owner_view: true,
          outcome: 'failure',
          failure_code: 'network_error',
          failure_category: 'upstream',
        },
      });
      const failedLoadId = workLoads()[0]!.properties.load_id;

      failLease = false;
      const retryBtn = [...pane.container.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent?.trim() === 'Retry',
      )!;
      await act(async () => {
        retryBtn.click();
        await vi.advanceTimersByTimeAsync(10);
      });
      const recoveredFrame = pane.frame()!;
      expect(recoveredFrame).toBeTruthy();
      act(() => { recoveredFrame.dispatchEvent(new Event('load')); });
      await act(async () => { vi.advanceTimersByTime(0); });
      await act(async () => pane.root.unmount());
      await flushTrackingV2();

      expect(workLoads()).toHaveLength(2);
      expect(workLoads()[1]!.properties).toMatchObject({
        work_id: 'owned-runner',
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'success',
      });
      expect(workLoads()[1]!.properties.load_id).not.toBe(failedLoadId);

      // 2. Cloud guest blocked from private preview must emit zero work_load_finished events (no spurious cancelled on unmount).
      packets.length = 0;
      setCachedCloudDisklessMode(true);
      setCloudAuthHint('guest');
      const guestPane = ownedGamePane('ready', 'rev-private');
      vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(guestPane.game);
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init?: RequestInit) => {
        const url = new URL(String(input), location.href);
        if (url.pathname.endsWith('/motion-api/tracking')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { events?: Packet[] };
          if (Array.isArray(body.events)) packets.push(...body.events);
          return Response.json({ ok: true });
        }
        return Response.json({});
      });
      await guestPane.render();
      await act(async () => guestPane.root.unmount());
      await flushTrackingV2();
      expect(workLoads()).toHaveLength(0);
    } finally {
      setCloudAuthHint(null);
      setCachedCloudDisklessMode(null);
      resetTrackingV2ForTests();
      sessionStorage.clear();
    }
  });

  it('hides cloud share and publish controls for non-owner team members on a teammate game (OPEND-8965)', async () => {
    const teammateGame: GameCard = {
      id: 'teammate-drift',
      title: '巅峰漂移',
      description: 'Team game owned by Owner A',
      genre: 'racing',
      style: '3d',
      status: 'ready',
      cover: null,
      source: 'mine',
      visibility: 'team',
      isOwner: false,
      updatedAt: '2026-12-24T10:00:00.000Z',
    };
    const artifact: SuperAgentArtifact = {
      id: `game:${teammateGame.id}`,
      kind: 'game-project',
      projectId: teammateGame.id,
      title: teammateGame.title,
      url: `/motion-api/games/${teammateGame.id}/play/index.html`,
      createdAt: 1,
      updatedAt: 1,
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/motion-api/games/${teammateGame.id}/play/index.html`)) {
        return new Response('<html><body>ok</body></html>', { status: 200 });
      }
      if (url.includes(`/motion-api/games/${teammateGame.id}`)) {
        return Response.json(teammateGame);
      }
      return Response.json({});
    });
    vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(teammateGame);

    const pane = renderNewTabPane({
      artifacts: [artifact],
      activeTabId: artifact.id,
      openedGame: teammateGame,
      studioMode: 'game',
    });
    try {
      await pane.render();
      await act(async () => {
        await Promise.resolve();
      });
      const shareBtn = pane.container.querySelector<HTMLButtonElement>('button.om-sa-share-trigger:not(.om-sa-publish-trigger)');
      const publishBtn = pane.container.querySelector<HTMLButtonElement>('button.om-sa-publish-trigger');
      expect(shareBtn).toBeNull();
      expect(publishBtn).toBeNull();
      // Must not fire any web-publish request for a non-owner team member's game.
      expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/web-publish/game/'))).toBe(false);
    } finally {
      await act(async () => pane.root.unmount());
    }
  });
});
