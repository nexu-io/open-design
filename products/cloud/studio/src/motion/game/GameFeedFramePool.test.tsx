// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { I18nProvider } from '../../i18n/I18n';
import { resetExternalCoverOriginHealthForTest } from './externalPlayableGames';
import { clearGamePreviewOriginCache, prefetchPublicTrialFrame } from './gameCatalog';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { prefetchGameEntry } from './gameEntryPrefetch';
import { GameFeedFramePool } from './GameFeedFramePool';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeGame(id: string, overrides: Partial<GameCard> = {}): GameCard {
  return {
    id,
    title: `Game ${id}`,
    description: 'Fast arcade action.',
    genre: 'casual',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    tags: ['TOP赚钱'],
    cover: `cover-${id}.webp`,
    playUrl: `/api/games/${id}/play/index.html`,
    plays: 100,
    likes: 0,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Tap to play',
    createdAt: '2026-11-25T00:00:00.000Z',
    updatedAt: '2026-11-25T00:00:00.000Z',
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let prevEnableIframeLoading: boolean | undefined;

type HappyDomWindow = Window & {
  happyDOM?: {
    settings?: {
      enableIframePageLoading?: boolean;
    };
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  const happySettings = (window as HappyDomWindow).happyDOM?.settings;
  if (happySettings) {
    prevEnableIframeLoading = happySettings.enableIframePageLoading;
    happySettings.enableIframePageLoading = false;
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ url: null }), { status: 200 })),
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  resetExternalCoverOriginHealthForTest();
  const happySettings = (window as HappyDomWindow).happyDOM?.settings;
  if (happySettings && prevEnableIframeLoading !== undefined) {
    happySettings.enableIframePageLoading = prevEnableIframeLoading;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('GameFeedFramePool', () => {
  it.each([undefined, '55555555-5555-4555-8555-555555555555'])(
    'reuses a public cloud prewarm when the frame mounts, including publication %s',
    async publication => {
      setCachedCloudDisklessMode(true);
      try {
        const active = makeGame('public-arcade', { templatePublicationId: publication });
        const signedUrl = '/motion-api/games/public-arcade/play/~t/om_gpt_public/index.html?rev=server-revision';
        const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).includes('/preview-url')
          ? Response.json({ url: signedUrl, expiresAt: new Date(Date.now() + 600_000).toISOString() })
          : Response.json({ phase: 'cached' }));
        vi.stubGlobal('fetch', fetcher);
        prefetchPublicTrialFrame({ ...active, source: 'mine' });
        expect(fetcher).not.toHaveBeenCalled();
        const prefetch = prefetchGameEntry(active);
        await vi.advanceTimersByTimeAsync(0);
        const hint = document.head.querySelector<HTMLLinkElement>('link[rel="prefetch"]')!;
        expect(hint).toBeTruthy();
        expect(container.querySelector('iframe')).toBeNull();
        hint.dispatchEvent(new Event('load'));
        await prefetch;
        // Click-time prewarming still shares the signed URL with the actual frame.
        prefetchPublicTrialFrame(active);
        await act(async () => {
          root.render(<I18nProvider initialLocale="en"><GameFeedFramePool
            activeGame={active} transitionDirection={null} audioPref={{ muted: true, volume: 1 }}
            reloadEpochById={{}} activeIframeRef={{ current: null }}
          /></I18nProvider>);
        });
        const urls = fetcher.mock.calls.map(([url]) => String(url));
        expect(urls.some(url => url.includes('/load-status'))).toBe(!publication);
        const requests = urls.filter(url => url.includes('preview-url'));
        expect(requests).toHaveLength(1);
        const params = new URL(requests[0], window.location.href).searchParams;
        expect(params.get('kind')).toBe('template');
        expect(params.get('warm')).toBe('1');
        expect(params.has('rev')).toBe(false);
        expect(params.get('templatePublicationId')).toBe(publication ?? null);
        const element = container.querySelector('iframe')!;
        const frame = new URL(element.src);
        expect(frame.origin).toBe(window.location.origin);
        expect(element.getAttribute('sandbox')?.split(/\s+/).sort()).toEqual([
          'allow-forms', 'allow-modals', 'allow-pointer-lock', 'allow-popups', 'allow-scripts',
        ]);
        expect(frame.href).toBe(hint.href);
        expect(frame.pathname).toContain('/~t/om_gpt_public/');
        expect(frame.searchParams.get('rev')).toBe('server-revision');
        expect(frame.searchParams.get('updatedAt')).toBe(active.updatedAt);
        expect(frame.searchParams.get('templatePublicationId')).toBe(publication ?? null);
      } finally {
        clearGamePreviewOriginCache();
        setCachedCloudDisklessMode(null);
      }
    },
  );

  it('mounts active solo first, staggers warm slots, mutes background frames, and promotes at 0ms', async () => {
    const active = makeGame('beach-soccer-pro', { orientation: 'landscape' });
    const next1 = makeGame('knit-yarn-unravel', { orientation: 'portrait' });
    const next2 = makeGame('hero-rescue-2', { orientation: 'landscape' });
    const prevExternal = makeGame('community-voxel-musou', {
      source: 'community',
      playUrl: 'https://voxel-musou.vercel.app',
      external: {
        url: 'https://voxel-musou.vercel.app',
        author: '@BubuStd',
        postUrl: 'https://x.com/BubuStd/status/1',
        model: 'Opus',
        embeddable: true,
      },
    });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={active}
            nextGame={next1}
            nextGames={[next1, next2]}
            previousGame={prevExternal}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const activeSlot = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="beach-soccer-pro"]',
    )!;
    expect(activeSlot.getAttribute('data-slot-state')).toBe('active');
    expect(activeSlot.getAttribute('data-orientation')).toBe('landscape');
    // Cold start: warm slots must not contend with active game before it is ready or 1200ms fallback passes.
    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="knit-yarn-unravel"]')).toBeNull();
    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="hero-rescue-2"]')).toBeNull();

    const activeIframe = activeSlot.querySelector('iframe')!;
    expect(activeIframe.getAttribute('src')).toContain('/motion-api/games/beach-soccer-pro/play/index.html');
    expect(activeIframe.getAttribute('src')).not.toContain('audioStartMuted=1');

    // Cover artwork shows immediately at 0ms, while loading pill waits 220ms grace period.
    const posterImg = activeSlot.querySelector<HTMLImageElement>('.om-gf-poster-img');
    expect(posterImg?.getAttribute('src')).toContain('/motion-api/games/beach-soccer-pro/play/cover-beach-soccer-pro.webp');
    expect(activeSlot.querySelector('.om-gf-poster-loading')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    expect(activeSlot.querySelector('.om-gf-poster-loading')?.textContent).toContain('Loading…');

    // Active finishes loading -> next1 warms immediately without waiting for 1200ms fallback; next2 waits +450ms.
    await act(async () => {
      activeIframe.dispatchEvent(new Event('load'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const warmSlot1 = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="knit-yarn-unravel"]',
    )!;
    expect(warmSlot1).not.toBeNull();
    expect(warmSlot1.getAttribute('data-slot-state')).toBe('warm');
    expect(warmSlot1.getAttribute('data-orientation')).toBe('portrait');
    const warmIframe1 = warmSlot1.querySelector('iframe')!;
    expect(warmIframe1.getAttribute('src')).toContain('/motion-api/games/knit-yarn-unravel/play/index.html');
    expect(warmIframe1.getAttribute('src')).toContain('audioStartMuted=1');
    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="hero-rescue-2"]')).toBeNull();

    // Advance 460ms -> next2 warms silently; external previous game is still skipped.
    await act(async () => {
      vi.advanceTimersByTime(460);
      await Promise.resolve();
      await Promise.resolve();
    });
    const warmSlot2 = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="hero-rescue-2"]',
    )!;
    expect(warmSlot2).not.toBeNull();
    expect(warmSlot2.getAttribute('data-slot-state')).toBe('warm');
    expect(
      container.querySelector('.om-gf-frame-card[data-slot-game-id="community-voxel-musou"]'),
    ).toBeNull();

    // Promoting warm -> active reuses the exact same DOM <iframe> node and keeps previous active warm as prev.
    const upcoming = makeGame('stickman-sniper-pro', { orientation: 'landscape' });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={next1}
            nextGame={next2}
            nextGames={[next2, upcoming]}
            previousGame={active}
            transitionDirection="down"
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const promotedSlot = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="knit-yarn-unravel"]',
    )!;
    expect(promotedSlot.getAttribute('data-slot-state')).toBe('active');
    expect(promotedSlot.querySelector('iframe')).toBe(warmIframe1);
    expect(
      container.querySelector('.om-gf-frame-card[data-slot-game-id="beach-soccer-pro"]')?.getAttribute('data-slot-state'),
    ).toBe('warm');
  });

  it('unlocks stage-1 warm slot via 1200ms fallback when an active game is still loading', async () => {
    const active = makeGame('idle-big-boss', { orientation: 'portrait' });
    const next1 = makeGame('beach-soccer-pro', { orientation: 'landscape' });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={active}
            nextGame={next1}
            nextGames={[next1]}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="beach-soccer-pro"]')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(1220);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      container.querySelector('.om-gf-frame-card[data-slot-game-id="beach-soccer-pro"]')?.getAttribute('data-slot-state'),
    ).toBe('warm');
  });

  it('shows immediate top progress and 220ms loading pill even while resolveGameFrameUrl is still pending', async () => {
    let resolvePreview!: (value: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/preview-url')) {
          return new Promise<Response>(res => {
            resolvePreview = res;
          });
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }));
      }),
    );
    const active = makeGame('pending-cold-game', { orientation: 'landscape' });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={active}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const activeSlot = container.querySelector<HTMLElement>(
      '.om-gf-frame-card[data-slot-game-id="pending-cold-game"]',
    )!;
    expect(activeSlot.querySelector('iframe')?.getAttribute('src')).toBeNull();
    expect(activeSlot.querySelector('.om-gf-poster-progress')).not.toBeNull();
    expect(activeSlot.querySelector('.om-gf-poster-loading')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    expect(activeSlot.querySelector('.om-gf-poster-loading')?.textContent).toContain('Loading…');

    await act(async () => {
      resolvePreview(new Response(JSON.stringify({ url: null }), { status: 200 }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(activeSlot.querySelector('iframe')?.getAttribute('src')).toContain(
      '/motion-api/games/pending-cold-game/play/index.html',
    );
    expect(activeSlot.querySelector('.om-gf-poster-loading')?.textContent).toContain('Loading…');
  });

  it('keeps non-blocking recovery bar for slow external games, escalates at 8s, handles Retry/Next/Dismiss, and clears on load', async () => {
    const onNext = vi.fn();
    const onBgLoading = vi.fn();
    const turboKart = makeGame('community-turbo-kart', {
      title: 'Turbo Kart Rally',
      source: 'community',
      playUrl: 'https://bridge-mind.github.io/turbo-kart-rally/',
      external: {
        url: 'https://bridge-mind.github.io/turbo-kart-rally/',
        author: '@bridge_mind',
        postUrl: 'https://x.com/bridge_mind/status/1',
        model: 'Opus',
        embeddable: true,
      },
    });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={turboKart}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
            onNext={onNext}
            onActiveBackgroundLoadingChange={onBgLoading}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const slot = () =>
      container.querySelector<HTMLElement>('.om-gf-frame-card[data-slot-game-id="community-turbo-kart"]')!;

    // 0-3.5s: poster + progress visible, no slow bar yet.
    expect(slot().querySelector('.om-gf-poster-layer')).not.toBeNull();
    expect(slot().querySelector('.om-gf-slow-bar')).toBeNull();

    // Past 3500ms: poster reveals frame, top progress stays, and non-blocking slow bar renders.
    await act(async () => {
      vi.advanceTimersByTime(3600);
    });
    await act(async () => { vi.advanceTimersByTime(180); });
    expect(slot().querySelector('.om-gf-poster-layer')).toBeNull();
    expect(slot().querySelector('.om-gf-poster-progress')).not.toBeNull();
    const slowBar = slot().querySelector('.om-gf-slow-bar')!;
    expect(slowBar).not.toBeNull();
    expect(slowBar.textContent).toContain('Still loading…');
    expect(slowBar.querySelector('a')?.getAttribute('href')).toBe(
      'https://bridge-mind.github.io/turbo-kart-rally/',
    );
    expect(onBgLoading).toHaveBeenLastCalledWith(true);

    // Past 8000ms total: escalates to "Taking longer than expected".
    await act(async () => {
      vi.advanceTimersByTime(4500);
    });
    expect(slot().querySelector('.om-gf-slow-bar')?.getAttribute('data-stalled')).toBe('true');
    expect(slot().querySelector('.om-gf-slow-bar')?.textContent).toContain(
      'Taking longer than expected',
    );

    // Clicking Next game invokes onNext.
    const buttons = Array.from(slot().querySelectorAll<HTMLButtonElement>('.om-gf-recovery-btn'));
    buttons.find(btn => btn.textContent?.includes('Next game'))!.click();
    expect(onNext).toHaveBeenCalledTimes(1);

    // Clicking Dismiss hides both the slow bar and the top progress bar until reload.
    await act(async () => {
      slot().querySelector<HTMLButtonElement>('.om-gf-slow-bar-close')!.click();
    });
    expect(slot().querySelector('.om-gf-slow-bar')).toBeNull();
    expect(slot().querySelector('.om-gf-poster-progress')).toBeNull();

    // Clicking Retry (or loading finishes later) resets clean state: advance 3.6s after a fresh mount/retry test.
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={turboKart}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{ 'community-turbo-kart': 1 }}
            activeIframeRef={activeIframeRef}
            onNext={onNext}
            onActiveBackgroundLoadingChange={onBgLoading}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(3600);
    });
    expect(slot().querySelector('.om-gf-slow-bar')).not.toBeNull();

    // Clicking Retry resets back to poster stage cleanly.
    const retryBtn = Array.from(
      slot().querySelectorAll<HTMLButtonElement>('.om-gf-slow-bar .om-gf-recovery-btn'),
    ).find(btn => btn.textContent?.includes('Retry'))!;
    await act(async () => {
      retryBtn.click();
    });
    expect(slot().querySelector('.om-gf-poster-layer')).not.toBeNull();
    expect(slot().querySelector('.om-gf-slow-bar')).toBeNull();

    // Advance past 3.6s again, then fire load -> slow bar and progress bar clear automatically.
    await act(async () => {
      vi.advanceTimersByTime(3600);
    });
    expect(slot().querySelector('.om-gf-slow-bar')).not.toBeNull();
    await act(async () => {
      slot().querySelector('iframe')!.dispatchEvent(new Event('load'));
    });
    expect(slot().querySelector('.om-gf-slow-bar')).toBeNull();
    expect(slot().querySelector('.om-gf-poster-progress')).toBeNull();
    expect(onBgLoading).toHaveBeenLastCalledWith(false);
  });

  it('offers Retry and Next game on slow local downloads, Cocos startup hangs, iframe error, and broken poster covers', async () => {
    const onNext = vi.fn();
    const localGame = makeGame('slow-cocos-local', { title: 'Slow Cocos' });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={localGame}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
            onNext={onNext}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const slot = () =>
      container.querySelector<HTMLElement>('.om-gf-frame-card[data-slot-game-id="slow-cocos-local"]')!;

    // Broken cover image switches cleanly to poster fallback instead of leaving a dead image box.
    await act(async () => {
      slot().querySelector<HTMLImageElement>('.om-gf-poster-img')!.dispatchEvent(new Event('error'));
    });
    expect(slot().querySelector('.om-gf-poster-fallback')?.textContent).toContain('Slow Cocos');

    // Local slow hint at 5000ms attaches interactive Retry + Next game inside poster loading bar.
    await act(async () => {
      vi.advanceTimersByTime(5100);
    });
    const loadingBar = slot().querySelector('.om-gf-poster-loading')!;
    expect(loadingBar.getAttribute('data-interactive')).toBe('true');
    expect(loadingBar.textContent).toContain('Retry');
    expect(loadingBar.textContent).toContain('Next game');

    // Iframe load + Cocos opengame:startup='loading' stays on poster until 8000ms total, then reveals slow recovery dock.
    const iframe = slot().querySelector('iframe')!;
    await act(async () => {
      iframe.dispatchEvent(new Event('load'));
      window.dispatchEvent(
        new MessageEvent('message', {
          source: iframe.contentWindow,
          data: { type: 'opengame:startup', state: 'loading' },
        }),
      );
    });
    expect(slot().querySelector('.om-gf-poster-layer')).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    await act(async () => { vi.advanceTimersByTime(180); });
    expect(slot().querySelector('.om-gf-poster-layer')).toBeNull();
    expect(slot().querySelector('.om-gf-slow-bar')?.textContent).toContain(
      'Taking longer than expected',
    );

    // Runtime startup failure shows alert card with Retry and Next game.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: iframe.contentWindow,
          data: { type: 'opengame:startup', state: 'failed' },
        }),
      );
    });
    const failedCard = slot().querySelector('.om-gf-poster-failed')!;
    expect(failedCard.textContent).toContain('This game could not be loaded.');
    expect(failedCard.textContent).toContain('Retry');
    expect(failedCard.textContent).toContain('Next game');

    // Native iframe error event also triggers failed state after Retry.
    const retryBtn = Array.from(
      failedCard.querySelectorAll<HTMLButtonElement>('.om-gf-recovery-btn'),
    ).find(btn => btn.textContent?.includes('Retry'))!;
    await act(async () => {
      retryBtn.click();
    });
    expect(slot().querySelector('.om-gf-poster-failed')).toBeNull();
    await act(async () => {
      slot().querySelector('iframe')!.dispatchEvent(new Event('error'));
    });
    expect(slot().querySelector('.om-gf-poster-failed')).not.toBeNull();
  });

  it('displays live byte/MB progress, quick Next game at 3s without false stall, pauses warm slots during download, and invokes load-reset on Retry', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/load-status')) {
        return new Response(JSON.stringify({
          id: 'apex-drift-3d',
          phase: 'downloading',
          downloadedBytes: 7 * 1024 * 1024,
          totalBytes: 14 * 1024 * 1024,
          percent: 40,
          bytesPerSec: 2 * 1024 * 1024,
          attempt: 1,
          cached: false,
        }), { status: 200 });
      }
      if (url.includes('/load-reset')) {
        return new Response(JSON.stringify({ reset: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ url: null }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const onNext = vi.fn();
    const active = makeGame('apex-drift-3d', { title: 'Apex Drift 3D', orientation: 'portrait' });
    const next1 = makeGame('hero-rescue-2', { orientation: 'landscape' });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={active}
            nextGame={next1}
            nextGames={[next1]}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
            onNext={onNext}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const slot = () =>
      container.querySelector<HTMLElement>('.om-gf-frame-card[data-slot-game-id="apex-drift-3d"]')!;

    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    const loadingCard = () => slot().querySelector('.om-gf-poster-loading')!;
    expect(loadingCard().textContent).toContain('Downloading game package…');
    expect(loadingCard().textContent).toContain('7.0 MB / 14.0 MB');
    expect(loadingCard().textContent).toContain('First-time download · cached after load');

    // Warm sibling slot must NOT start while active game is actively downloading its bundle.
    await act(async () => {
      vi.advanceTimersByTime(1300);
      await Promise.resolve();
    });
    expect(container.querySelector('.om-gf-frame-card[data-slot-game-id="hero-rescue-2"]')).toBeNull();

    // At 3s+ while healthy download is progressing, offer quick Next game without false stall warning.
    await act(async () => {
      vi.advanceTimersByTime(1600);
      await Promise.resolve();
    });
    expect(loadingCard().textContent).toContain('Next game');
    expect(loadingCard().textContent).not.toContain('Taking longer than expected');

    // At 5.1s+ Retry is also shown and clicking Retry posts to /load-reset.
    await act(async () => {
      vi.advanceTimersByTime(2200);
      await Promise.resolve();
    });
    const retryBtn = Array.from(loadingCard().querySelectorAll<HTMLButtonElement>('.om-gf-recovery-btn'))
      .find(btn => btn.textContent?.includes('Retry'))!;
    expect(retryBtn).toBeDefined();
    await act(async () => {
      retryBtn.click();
      await Promise.resolve();
    });
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).includes('/load-reset') && i?.method === 'POST')).toBe(true);
  });

  it('keys active play outcomes to each load attempt across retry and replay', async () => {
    let phase: 'failed' | 'cached' = 'failed';
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/preview-url')) {
          return Promise.resolve(new Response(JSON.stringify({ url: null }), { status: 200 }));
        }
        if (url.includes('/load-reset')) {
          phase = 'cached';
          return Promise.resolve(new Response(JSON.stringify({ reset: true }), { status: 200 }));
        }
        if (url.includes('/load-status')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: 'retry-outcome-game',
                phase,
                downloadedBytes: 0,
                totalBytes: 0,
                bytesPerSec: 0,
                attempt: 1,
                cached: phase === 'cached',
                ...(phase === 'failed' ? { error: 'Download timed out' } : {}),
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }));
      }),
    );

    const active = makeGame('retry-outcome-game', { orientation: 'landscape' });
    const activeIframeRef = createRef<HTMLIFrameElement | null>() as {
      current: HTMLIFrameElement | null;
    };
    const outcomes: Array<{ id: string; outcome: 'success' | 'failure'; attemptKey: string }> = [];
    const onActivePlayOutcome = (game: GameCard, outcome: 'success' | 'failure', attemptKey: string) => {
      outcomes.push({ id: game.id, outcome, attemptKey });
    };

    const renderPool = async (reloadEpoch: number) => {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedFramePool
              activeGame={active}
              transitionDirection={null}
              audioPref={{ muted: false, volume: 0.7 }}
              reloadEpochById={{ 'retry-outcome-game': reloadEpoch }}
              activeIframeRef={activeIframeRef}
              onActivePlayOutcome={onActivePlayOutcome}
            />
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    await renderPool(0);
    expect(outcomes).toEqual([
      { id: 'retry-outcome-game', outcome: 'failure', attemptKey: `retry-outcome-game\x00${0}` },
    ]);

    // Clicking Retry increments internal retrySeq -> fresh attempt key -> load reports success.
    const retryBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-gf-recovery-btn'))
      .find(btn => btn.textContent?.includes('Retry'))!;
    expect(retryBtn).toBeDefined();
    await act(async () => {
      retryBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const iframeAfterRetry = container.querySelector<HTMLIFrameElement>(
      '.om-gf-frame-card[data-slot-game-id="retry-outcome-game"] iframe',
    )!;
    await act(async () => {
      iframeAfterRetry.dispatchEvent(new Event('load'));
      await Promise.resolve();
    });
    expect(outcomes).toEqual([
      { id: 'retry-outcome-game', outcome: 'failure', attemptKey: `retry-outcome-game\x00${0}` },
      { id: 'retry-outcome-game', outcome: 'success', attemptKey: `retry-outcome-game\x00${1}` },
    ]);

    // Bumping reloadEpoch (Replay) must NOT emit a stale success before the reloaded iframe loads.
    await renderPool(1);
    expect(outcomes.length).toBe(2);
    const iframeAfterReplay = container.querySelector<HTMLIFrameElement>(
      '.om-gf-frame-card[data-slot-game-id="retry-outcome-game"] iframe',
    )!;
    await act(async () => {
      iframeAfterReplay.dispatchEvent(new Event('load'));
      await Promise.resolve();
    });
    expect(outcomes).toEqual([
      { id: 'retry-outcome-game', outcome: 'failure', attemptKey: `retry-outcome-game\x00${0}` },
      { id: 'retry-outcome-game', outcome: 'success', attemptKey: `retry-outcome-game\x00${1}` },
      { id: 'retry-outcome-game', outcome: 'success', attemptKey: `retry-outcome-game\x00${2}` },
    ]);
  });

  it('auto-dismisses external slow-load bar and top progress when user focuses the revealed iframe', async () => {
    const externalTennis = makeGame('community-tennis-go-wild', {
      title: 'Tennis',
      playUrl: '',
      external: { url: 'https://tennis.sixfingerpunch.com/', author: '@photonstorm', embeddable: true },
    });
    const activeIframeRef = { current: null as HTMLIFrameElement | null };
    const onBgLoading = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={externalTennis}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
            onActiveBackgroundLoadingChange={onBgLoading}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const slot = () =>
      container.querySelector<HTMLElement>('.om-gf-frame-card[data-slot-game-id="community-tennis-go-wild"]')!;

    // Advance past stalled escalation (8s) while external iframe never fires window.load.
    await act(async () => {
      vi.advanceTimersByTime(8200);
    });
    await act(async () => { vi.advanceTimersByTime(180); });
    expect(slot().querySelector('.om-gf-poster-layer')).toBeNull();
    expect(slot().querySelector('.om-gf-poster-progress')).not.toBeNull();
    expect(slot().querySelector('.om-gf-slow-bar')?.getAttribute('data-stalled')).toBe('true');
    expect(onBgLoading).toHaveBeenLastCalledWith(true);

    // Programmatic focus + top-level window blur (tab/app switch, DevTools, OS dialog)
    // leaves document.hasFocus() === false and must NOT dismiss the loading indicators.
    const iframe = slot().querySelector<HTMLIFrameElement>('iframe')!;
    expect(new URL(iframe.src).origin).toBe(new URL(externalTennis.external!.url).origin);
    expect(new URL(iframe.src).origin).not.toBe(window.location.origin);
    expect(iframe.getAttribute('sandbox')?.split(/\s+/).sort()).toEqual([
      'allow-pointer-lock', 'allow-popups', 'allow-same-origin', 'allow-scripts',
    ]);
    iframe.focus();
    const hasFocusSpy = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      vi.advanceTimersByTime(10);
      await Promise.resolve();
    });
    expect(slot().querySelector('.om-gf-slow-bar')).not.toBeNull();
    expect(slot().querySelector('.om-gf-poster-progress')).not.toBeNull();
    expect(onBgLoading).toHaveBeenLastCalledWith(true);

    // Real interaction inside the revealed external iframe keeps document.hasFocus() === true
    // while document.activeElement points at the iframe, dismissing both indicators.
    hasFocusSpy.mockReturnValue(true);
    iframe.focus();
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      vi.advanceTimersByTime(10);
      await Promise.resolve();
    });
    hasFocusSpy.mockRestore();

    expect(slot().querySelector('.om-gf-slow-bar')).toBeNull();
    expect(slot().querySelector('.om-gf-poster-progress')).toBeNull();
    expect(onBgLoading).toHaveBeenLastCalledWith(false);
  });

  it('plays the 180ms poster fade-out before unmounting and stops /load-status polling once cached', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/load-status')) {
        return new Response(
          JSON.stringify({
            id: 'cached-fast-game',
            phase: 'cached',
            downloadedBytes: 0,
            totalBytes: 0,
            bytesPerSec: 0,
            attempt: 0,
            cached: true,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ url: null }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const active = makeGame('cached-fast-game', { orientation: 'landscape' });
    const activeIframeRef = { current: null as HTMLIFrameElement | null };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedFramePool
            activeGame={active}
            transitionDirection={null}
            audioPref={{ muted: false, volume: 0.7 }}
            reloadEpochById={{}}
            activeIframeRef={activeIframeRef}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const loadStatusCalls = () =>
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/load-status')).length;
    expect(loadStatusCalls()).toBe(1);

    // Advancing 1.5s while the engine boots must not trigger additional /load-status polls after cached.
    await act(async () => {
      vi.advanceTimersByTime(1500);
      await Promise.resolve();
    });
    expect(loadStatusCalls()).toBe(1);

    // Firing load marks the poster hidden immediately for the 180ms opacity fade, then unmounts it.
    const slot = () =>
      container.querySelector<HTMLElement>('.om-gf-frame-card[data-slot-game-id="cached-fast-game"]')!;
    await act(async () => {
      slot().querySelector('iframe')!.dispatchEvent(new Event('load'));
    });
    expect(slot().querySelector('.om-gf-poster-layer')?.getAttribute('data-hidden')).toBe('true');

    await act(async () => {
      vi.advanceTimersByTime(190);
    });
    expect(slot().querySelector('.om-gf-poster-layer')).toBeNull();
  });

  it('preconnects the isolated preview origin without crossorigin for game iframe navigations', async () => {
    const previewOrigin = 'https://preview-game-test.example.com';
    const meta = document.createElement('meta');
    meta.name = 'openmotion-preview-origin';
    meta.content = previewOrigin;
    document.head.append(meta);
    try {
      const active = makeGame('isolated-preconnect-game');
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedFramePool
              activeGame={active}
              transitionDirection={null}
              audioPref={{ muted: true, volume: 0 }}
              reloadEpochById={{}}
              activeIframeRef={{ current: null }}
            />
          </I18nProvider>,
        );
        await Promise.resolve();
      });
      const link = document.head.querySelector<HTMLLinkElement>(`link[rel="preconnect"][href="${previewOrigin}"]`);
      expect(link).not.toBeNull();
      expect(link?.getAttribute('crossorigin')).toBeNull();
    } finally {
      meta.remove();
      document.head.querySelectorAll(`link[rel="preconnect"][href="${previewOrigin}"]`).forEach(el => el.remove());
    }
  });
});
