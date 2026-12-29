// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { attributedEntryId, currentProductId } from '../../../../shared/product-identity';
import { I18nProvider } from '../../i18n/I18n';
import { BLACK_FRIDAY_ENDS_AT, BLACK_FRIDAY_STARTS_AT } from '../campaignAttribution';
import { setMotionSignedIn } from '../trackingContext';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { setPrivateSwrIdentity } from '../swrCache';
import { readGameAudioPref, writeGameAudioPref } from './gameAudioPref';
import { writeStoredGameReaction } from './gameReactions';
import { FEED_HIGH_INTENT_PLAY_MS, GameFeedStage, resolveViewerReaction } from './GameFeedStage';
import { GameStageOverrideContext } from './gameStageOverride';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function sampleGame(overrides: Partial<GameCard> = {}): GameCard {
  return {
    id: 'feed-game-1',
    title: 'Feed Runner',
    description: 'Dash past obstacles in neon traffic.',
    genre: 'racing',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'portrait',
    status: 'published',
    tags: ['TOP赚钱'],
    cover: '/api/games/feed-game-1/play/cover.png',
    playUrl: '/api/games/feed-game-1/play/index.html',
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'community',
    external: {
      url: 'https://example.com/game',
      author: '@runner',
      postUrl: 'https://x.com/runner/status/1',
      model: 'Opus',
      embeddable: true,
    },
    remixOf: null,
    controls: 'Swipe left or right',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe('GameFeedStage', () => {
  it('switches Next and Previous via buttons, wheel on rail, and Alt+Arrow keys without hijacking bare arrows', async () => {
    const onNext = vi.fn();
    const onPrevious = vi.fn();
    const iframeRef = createRef<HTMLIFrameElement>();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            libraryCount={291}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            onNext={onNext}
            onPrevious={onPrevious}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Next game"]')!.click();
    });
    expect(onNext).toHaveBeenCalledTimes(1);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Previous game"]')!.click();
    });
    expect(onPrevious).toHaveBeenCalledTimes(1);

    // Plain ArrowDown belongs to gameplay and must NOT advance the feed.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(onNext).toHaveBeenCalledTimes(1);

    // Alt+ArrowDown / Alt+ArrowUp switch feed safely.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
    });
    expect(onNext).toHaveBeenCalledTimes(2);
    expect(onPrevious).toHaveBeenCalledTimes(2);

    // Wheel on rail switches with cooldown.
    const rail = container.querySelector('.om-gf-rail')!;
    await act(async () => {
      rail.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }));
    });
    expect(onNext).toHaveBeenCalledTimes(3);
    await act(async () => {
      rail.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }));
    });
    expect(onNext).toHaveBeenCalledTimes(3);
  });

  it('toggles Like persistence, opens More menu and Game Info card, and dispatches Remix/Share/Replay', async () => {
    const onReplay = vi.fn();
    const onRemix = vi.fn();
    const onShare = vi.fn();
    const iframeRef = createRef<HTMLIFrameElement>();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            libraryCount={291}
            transitionDirection="down"
            iframeRef={iframeRef}
            canRemix
            onNext={() => {}}
            onPrevious={() => {}}
            onReplay={onReplay}
            onRemix={onRemix}
            onShare={onShare}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const initialLabel = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
    expect(initialLabel).toMatch(/^\d[\d,]*$/);
    const initialCount = Number(initialLabel.replaceAll(',', ''));

    const likeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Like"]')!;
    await act(async () => {
      likeBtn.click();
    });
    const likedBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')!;
    expect(likedBtn.getAttribute('aria-pressed')).toBe('true');

    const incrementedLabel = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
    expect(Number(incrementedLabel.replaceAll(',', ''))).toBe(initialCount + 1);
    const railBurst = likedBtn.querySelector('[data-game-like-burst]');
    expect(railBurst).not.toBeNull();
    expect(railBurst!.querySelector('.om-gf-like-ring')).not.toBeNull();
    expect(railBurst!.querySelector('.om-gf-like-plus')?.textContent).toBe('+1');
    expect(railBurst!.querySelectorAll('.om-gf-like-thumb-particle').length).toBe(4);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Remix"]')!.click();
      container.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!.click();
    });
    expect(onRemix).toHaveBeenCalledTimes(1);
    expect(onShare).toHaveBeenCalledTimes(1);

    // Open More popover -> Game info & Replay
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    const menuItems = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')];
    expect(document.querySelector('.om-gf-more-menu')).not.toBeNull();
    const infoItem = menuItems.find(item => item.textContent?.includes('Game info'))!;
    expect(infoItem).toBeTruthy();

    await act(async () => {
      infoItem.click();
    });
    const infoRegion = container.querySelector<HTMLElement>('section[aria-label="Game info"]');
    expect(infoRegion).not.toBeNull();
    expect(infoRegion!.textContent).toContain('Swipe left or right');
    expect(infoRegion!.textContent).toContain('291 games in library');
    expect(infoRegion!.textContent).not.toContain('Copy pending approval');
    expect(infoRegion!.querySelector('[data-game-news]')?.textContent).toContain('Earnings news');
    expect(infoRegion!.querySelector('.om-gf-info-pill-count')?.textContent).toBe(incrementedLabel);

    // Dislike clears Like cleanly, and clicking Info Like pill bursts inside the Info card without double counting
    const infoPills = [...infoRegion!.querySelectorAll<HTMLButtonElement>('button.om-gf-info-pill')];
    await act(async () => {
      infoPills[1].click();
    });
    expect(container.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(infoPills[1]?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      infoPills[0].click();
    });
    expect(infoPills[0].querySelector('[data-game-like-burst]')).not.toBeNull();
    expect(infoRegion!.querySelector('.om-gf-info-pill-count')?.textContent).toBe(incrementedLabel);

    // Replay menu item
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    const replayItem = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')]
      .find(item => item.textContent?.includes('Replay'))!;
    await act(async () => {
      replayItem.click();
    });
    expect(onReplay).toHaveBeenCalledTimes(1);
  });

  it('displays seeded numeric likes even when server likes is 0 and avoids double-counting on onGameUpdated', async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const initial = sampleGame({
      id: 'knit-yarn-unravel',
      source: 'template',
      external: undefined,
      likes: 0,
      reaction: 0,
      plays: 0,
    });
    // A Response body can only be consumed once, and the stage now also resolves the account summary
    // on mount, so every request needs its own fresh Response.
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ...initial, likes: 1, reaction: 1 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const renderWithGame = async (g: GameCard) => {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={g}
              libraryCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix={false}
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title={g.title} src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });
    };

    try {
      await renderWithGame(initial);
      const startText = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
      expect(startText).toMatch(/^\d[\d,]*$/);
      const startCount = Number(startText.replaceAll(',', ''));

      await act(async () => {
        container.querySelector<HTMLButtonElement>('.om-gf-rail button[aria-label="Like"]')!.click();
      });
      const afterClickText = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
      expect(Number(afterClickText.replaceAll(',', ''))).toBe(startCount + 1);

      // Re-render with server-updated game (likes: 1, reaction: 1): count must NOT jump by +2.
      await renderWithGame({ ...initial, likes: 1, reaction: 1 });
      const afterSyncText = container.querySelector('.om-gf-rail-item[data-action="like"] .om-gf-rail-label')!.textContent!;
      expect(Number(afterSyncText.replaceAll(',', ''))).toBe(startCount + 1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('hides rail on viewport fullscreen and rotates bottom-right system nudge carousel (Like + GitHub)', async () => {
    vi.useFakeTimers();
    const iframeRef = createRef<HTMLIFrameElement>();
    const originalFullscreenDesc = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ orientation: 'landscape', reaction: 0, likes: 0 })}
              libraryCount={295}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });

      // Framed card matches landscape orientation inside wrapped stage area
      const frameCard = container.querySelector<HTMLElement>('.om-gf-stage-area .om-gf-frame-card');
      expect(frameCard?.getAttribute('data-orientation')).toBe('landscape');

      // Advance past 2200ms carousel reveal delay -> shows Like slide + 2 dots
      await act(async () => {
        vi.advanceTimersByTime(2300);
      });
      const carousel = container.querySelector<HTMLElement>('.om-gf-nudge-carousel');
      expect(carousel).not.toBeNull();
      expect(carousel?.getAttribute('data-tone')).toBe('like');
      expect(carousel?.textContent).toContain('Enjoying this game?');

      // Advance 5000ms -> rotates automatically to GitHub Star CTA
      await act(async () => {
        vi.advanceTimersByTime(5100);
      });
      expect(carousel?.getAttribute('data-tone')).toBe('github');
      const ghLink = carousel?.querySelector<HTMLAnchorElement>('a.om-gf-nudge-slide');
      expect(ghLink?.getAttribute('href')).toBe('https://github.com/nexu-io/open-design');
      expect(ghLink?.textContent).toContain('Star us on GitHub');

      // Clicking Like dot switches back and clicking Like slide likes + collapses to GitHub only
      const dots = [...carousel!.querySelectorAll<HTMLButtonElement>('.om-gf-nudge-dot')];
      expect(dots).toHaveLength(2);
      await act(async () => {
        dots[0].click();
      });
      expect(carousel?.getAttribute('data-tone')).toBe('like');

      await act(async () => {
        carousel!.querySelector<HTMLButtonElement>('button.om-gf-nudge-slide')!.click();
      });
      expect(container.querySelector('.om-gf-rail button[aria-label="Liked"]')).not.toBeNull();
      expect(carousel?.getAttribute('data-tone')).toBe('github');
      expect(carousel!.querySelectorAll('.om-gf-nudge-dot')).toHaveLength(0);

      // Fullscreen requests `.om-gf-viewport` so the rail is outside fullscreen & shows Exit button
      const viewportEl = container.querySelector<HTMLElement>('.om-gf-viewport')!;
      const requestFullscreen = vi.fn(() => {
        Object.defineProperty(document, 'fullscreenElement', {
          configurable: true,
          value: viewportEl,
        });
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      });
      viewportEl.requestFullscreen = requestFullscreen;

      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
        await Promise.resolve();
      });
      const fsItem = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')]
        .find(item => item.textContent?.includes('Full screen'))!;
      await act(async () => {
        fsItem.click();
      });
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[data-game-feed-stage]')?.getAttribute('data-fullscreen')).toBe('true');
      expect(container.querySelector('.om-gf-fs-exit')).not.toBeNull();
    } finally {
      if (originalFullscreenDesc) {
        Object.defineProperty(document, 'fullscreenElement', originalFullscreenDesc);
      } else {
        delete (document as unknown as { fullscreenElement?: unknown }).fullscreenElement;
      }
      vi.useRealTimers();
    }
  });

  it('activates embedded WebView fallback fullscreen when native requestFullscreen rejects and exits on Escape or button', async ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const iframeRef = createRef<HTMLIFrameElement>();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            libraryCount={295}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            onNext={() => {}}
            onPrevious={() => {}}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const viewportEl = container.querySelector<HTMLElement>('.om-gf-viewport')!;
    viewportEl.requestFullscreen = vi.fn(() => Promise.reject(new Error('Disallowed in embedded webview')));

    async function enterFullscreen() {
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      });
      const item = [...document.querySelectorAll<HTMLElement>('.om-gf-more-menu [role="menuitem"]')]
        .find(item => item.textContent?.includes('Full screen'));
      expect(item).toBeDefined();
      await act(async () => { item!.click(); });
    }

    await enterFullscreen();
    expect(container.querySelector('[data-game-feed-stage]')?.getAttribute('data-fullscreen')).toBe('true');
    expect(container.querySelector('.om-gf-container')?.getAttribute('data-fallback-fullscreen')).toBe('true');
    const exitBtn = container.querySelector<HTMLButtonElement>('.om-gf-fs-exit');
    expect(exitBtn).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[data-game-feed-stage]')?.getAttribute('data-fullscreen')).toBeNull();
    expect(container.querySelector('.om-gf-container')?.getAttribute('data-fallback-fullscreen')).toBeNull();

    // A rejected request must not re-enter fullscreen when its 120 ms timeout expires.
    act(() => { vi.advanceTimersByTime(150); });
    expect(container.querySelector('[data-game-feed-stage]')?.getAttribute('data-fullscreen')).toBeNull();
    await enterFullscreen();
    expect(container.querySelector('.om-gf-container')?.getAttribute('data-fallback-fullscreen')).toBe('true');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-gf-fs-exit')!.click();
    });
    expect(container.querySelector('.om-gf-container')?.getAttribute('data-fallback-fullscreen')).toBeNull();
  });

  it('disables Previous button, Alt+ArrowUp, and wheel-up when canGoPrevious is false', async () => {
    const onNext = vi.fn();
    const onPrevious = vi.fn();
    const iframeRef = createRef<HTMLIFrameElement>();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            canGoPrevious={false}
            libraryCount={291}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            onNext={onNext}
            onPrevious={onPrevious}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    const prevBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Previous game"]')!;
    expect(prevBtn.disabled).toBe(true);

    await act(async () => {
      prevBtn.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
      container.querySelector('.om-gf-rail')!.dispatchEvent(new WheelEvent('wheel', { deltaY: -60, bubbles: true }));
    });
    expect(onPrevious).not.toHaveBeenCalled();

    // Next still works normally.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Next game"]')!.click();
    });
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('shows external audio notice for cross-origin games and syncs controlled audioPref for local games', async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const onChangeAudioPref = vi.fn();

    // External community game (cross-origin iframe cannot be muted via postMessage)
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame()}
            libraryCount={291}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            audioPref={{ muted: false, volume: 0.7 }}
            onChangeAudioPref={onChangeAudioPref}
            onNext={() => {}}
            onPrevious={() => {}}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    expect(document.querySelector('.om-gf-more-menu .om-gf-audio-external')).not.toBeNull();
    expect(document.querySelector('.om-gf-more-menu .om-gf-audio-row')).toBeNull();

    // Local game shows interactive volume row and forwards mute toggle to shared onChangeAudioPref
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={sampleGame({ id: 'local-arcade', source: 'template', external: undefined })}
            libraryCount={291}
            transitionDirection={null}
            iframeRef={iframeRef}
            canRemix
            audioPref={{ muted: false, volume: 0.7 }}
            onChangeAudioPref={onChangeAudioPref}
            onNext={() => {}}
            onPrevious={() => {}}
            onReplay={() => {}}
          >
            <iframe ref={iframeRef} title="Local Arcade" src="about:blank" />
          </GameFeedStage>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click();
      await Promise.resolve();
    });
    expect(document.querySelector('.om-gf-more-menu .om-gf-audio-row')).not.toBeNull();
    expect(document.querySelector('.om-gf-more-menu .om-gf-audio-external')).toBeNull();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.om-gf-more-menu button[aria-label="Mute"]')!.click();
    });
    expect(onChangeAudioPref).toHaveBeenCalledWith({ muted: true, volume: 0.7 });
  });

  it('keeps Enjoying nudge carousel hidden while warm-pool game is still loading and reveals it after load', async () => {
    vi.useFakeTimers();
    const happySettings = (window as Window & { happyDOM?: { settings?: { enableIframePageLoading?: boolean } } }).happyDOM?.settings;
    const prevIframeLoading = happySettings?.enableIframePageLoading;
    if (happySettings) happySettings.enableIframePageLoading = false;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: null }), { status: 200 })));

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ id: 'apex-drift-3d', source: 'template', external: undefined })}
              libraryCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              useWarmFramePool
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            />
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      // Even past 2200ms carousel delay, nudge must stay hidden while game has not finished loading.
      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(container.querySelector('.om-gf-nudge-carousel')).toBeNull();

      // Once active iframe loads, nudge carousel reveals after the 2200ms settle delay.
      const iframe = container.querySelector<HTMLIFrameElement>('iframe')!;
      await act(async () => {
        iframe.dispatchEvent(new Event('load'));
        await Promise.resolve();
      });
      await act(async () => {
        vi.advanceTimersByTime(2300);
      });
      expect(container.querySelector('.om-gf-nudge-carousel')?.textContent).toContain('Enjoying this game?');
    } finally {
      if (happySettings && prevIframeLoading !== undefined) {
        happySettings.enableIframePageLoading = prevIframeLoading;
      }
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('unlocks 1-Click Remix & Sign In and Black Friday 50% Off countdown nudges after sustained play or switching games', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60 * 60 * 1000);
    const iframeRef = createRef<HTMLIFrameElement>();
    const onRemix = vi.fn();

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ id: 'feed-first', source: 'template', external: undefined })}
              libraryCount={120}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
              onRemix={onRemix}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });

      // Advance past high-intent play threshold (15s) -> conversion slides unlock
      await act(async () => {
        vi.advanceTimersByTime(FEED_HIGH_INTENT_PLAY_MS + 100);
      });

      const carousel = container.querySelector<HTMLElement>('.om-gf-nudge-carousel');
      expect(carousel).not.toBeNull();
      const dots = [...carousel!.querySelectorAll<HTMLButtonElement>('.om-gf-nudge-dot')];
      expect(dots.length).toBeGreaterThanOrEqual(3);

      // Select Remix conversion slide -> label + clicking invokes onRemix
      const remixDot = dots.find(dot => dot.getAttribute('aria-label') === '1-Click Remix & Sign In')!;
      expect(remixDot).toBeTruthy();
      await act(async () => {
        remixDot.click();
      });
      expect(carousel?.getAttribute('data-nudge-id')).toBe('remix-convert');
      expect(carousel?.getAttribute('data-tone')).toBe('accent');
      expect(carousel?.textContent).toContain('1-Click Remix & Sign In');
      await act(async () => {
        carousel!.querySelector<HTMLButtonElement>('button.om-gf-nudge-slide')!.click();
      });
      expect(onRemix).toHaveBeenCalledTimes(1);

      // Retired Black Friday nudge slide is no longer shown
      expect(dots.find(dot => dot.getAttribute('aria-label') === 'Black Friday 50% Off')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('unlocks conversion nudges on game switch and hides the Black Friday slide after BLACK_FRIDAY_ENDS_AT', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(BLACK_FRIDAY_ENDS_AT + 1000);
    const iframeRef = createRef<HTMLIFrameElement>();
    const onRemix = vi.fn();

    try {
      const renderGame = async (id: string) => {
        await act(async () => {
          root.render(
            <I18nProvider initialLocale="en">
              <GameFeedStage
                game={sampleGame({ id, source: 'template', external: undefined })}
                libraryCount={120}
                transitionDirection={null}
                iframeRef={iframeRef}
                canRemix
                onNext={() => {}}
                onPrevious={() => {}}
                onReplay={() => {}}
                onRemix={onRemix}
              >
                <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
              </GameFeedStage>
            </I18nProvider>,
          );
          await Promise.resolve();
        });
      };

      await renderGame('feed-game-a');
      await act(async () => {
        vi.advanceTimersByTime(2300);
      });
      // Switch to a second game -> immediately unlocks Remix nudge without waiting 15s
      await renderGame('feed-game-b');

      const carousel = container.querySelector<HTMLElement>('.om-gf-nudge-carousel')!;
      expect(carousel).not.toBeNull();
      const dotLabels = [...carousel.querySelectorAll<HTMLButtonElement>('.om-gf-nudge-dot')]
        .map(dot => dot.getAttribute('aria-label'));
      expect(dotLabels).toContain('1-Click Remix & Sign In');
      expect(dotLabels).not.toContain('Black Friday 50% Off');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])('starts hosted guest sign-in from the game nudge with canRemix=%s', async canRemix => {
    const originalUrl = window.location.href;
    const returnTo = '/agent?mode=game&game=feed-game-1#play';
    window.history.replaceState(null, '', returnTo);
    setCachedCloudDisklessMode(true);
    vi.useFakeTimers();
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    const onRemix = vi.fn();
    const onSignIn = vi.fn();
    const iframeRef = createRef<HTMLIFrameElement>();
    try {
      await act(async () => root.render(<I18nProvider initialLocale="en">
        <GameFeedStage game={sampleGame()} libraryCount={2} transitionDirection={null} iframeRef={iframeRef}
          canRemix={canRemix} isSignedIn={false} onNext={() => {}} onPrevious={() => {}} onReplay={() => {}}
          onRemix={onRemix} onSignIn={onSignIn}>
          <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
        </GameFeedStage>
      </I18nProvider>));
      await act(async () => { vi.advanceTimersByTime(FEED_HIGH_INTENT_PLAY_MS + 100); });
      const label = canRemix ? '1-Click Remix & Sign In' : 'Sign in to save & remix';
      await act(async () => container.querySelector<HTMLButtonElement>(`[role="tab"][aria-label="${label}"]`)!.click());
      await act(async () => container.querySelector<HTMLButtonElement>(`.om-gf-nudge-slide[aria-label="${label}"]`)!.click());
      const login = new URL(String(assign.mock.calls[0]?.[0]), window.location.origin);
      expect(login.pathname).toBe('/auth/login');
      expect(login.searchParams.get('returnTo')).toBe(returnTo);
      expect(login.searchParams.get('surface')).toBe('cloud_web');
      expect(login.searchParams.get('hook_id')).toBe('onboarding_signin');
      expect(login.searchParams.get('entry_id')).toMatch(/^[0-9a-f-]{36}$/);
      expect(onRemix).not.toHaveBeenCalled();
      expect(onSignIn).not.toHaveBeenCalled();
    } finally {
      assign.mockRestore();
      setCachedCloudDisklessMode(null);
      vi.useRealTimers();
      window.history.replaceState(null, '', originalUrl);
    }
  });

  it('shows 1-Click Remix for signed-in users, gates remix/sign-in nudges off owned games, and offers sign-in fallback only on non-mine games', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(BLACK_FRIDAY_ENDS_AT + 1000);
    const iframeRef = createRef<HTMLIFrameElement>();
    const onRemix = vi.fn();
    const onSignIn = vi.fn();

    try {
      // 1) Signed-in state inferred from shared motion sign-in context when isSignedIn prop is omitted
      setMotionSignedIn(true);
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ id: 'feed-signed-in', source: 'template', external: undefined })}
              libraryCount={120}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
              onRemix={onRemix}
              onSignIn={onSignIn}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });
      await act(async () => {
        vi.advanceTimersByTime(FEED_HIGH_INTENT_PLAY_MS + 100);
      });
      let dotLabels = [...container.querySelectorAll<HTMLButtonElement>('.om-gf-nudge-dot')]
        .map(dot => dot.getAttribute('aria-label'));
      expect(dotLabels).toContain('1-Click Remix');
      expect(dotLabels).not.toContain('1-Click Remix & Sign In');

      // 2) User's own game (source === 'mine'): never shows 1-Click Remix or Sign in to save & remix
      setMotionSignedIn(false);
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ id: 'owned-game', source: 'mine', external: undefined })}
              libraryCount={120}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix={false}
              isSignedIn={false}
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
              onRemix={onRemix}
              onSignIn={onSignIn}
            >
              <iframe ref={iframeRef} title="Owned Game" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });
      dotLabels = [...container.querySelectorAll<HTMLButtonElement>('.om-gf-nudge-dot')]
        .map(dot => dot.getAttribute('aria-label'));
      expect(dotLabels).not.toContain('1-Click Remix');
      expect(dotLabels).not.toContain('1-Click Remix & Sign In');
      expect(dotLabels).not.toContain('Sign in to save & remix');

      // 3) Signed-out user playing a non-mine non-remixable game sees Sign in to save & remix
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ id: 'community-game', source: 'community' })}
              libraryCount={120}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix={false}
              isSignedIn={false}
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
              onSignIn={onSignIn}
            >
              <iframe ref={iframeRef} title="Community Game" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });
      dotLabels = [...container.querySelectorAll<HTMLButtonElement>('.om-gf-nudge-dot')]
        .map(dot => dot.getAttribute('aria-label'));
      expect(dotLabels).toContain('Sign in to save & remix');
    } finally {
      setMotionSignedIn(undefined);
      vi.useRealTimers();
    }
  });

  it('consumes ?info=news once for the targeted game and stays closed after remounting', async () => {
    const previousUrl = window.location.href;
    const iframeRef = createRef<HTMLIFrameElement>();
    const targetGame = sampleGame({ id: 'news-target-game' });
    window.history.replaceState(null, '', '/?game=news-target-game&info=news');

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={targetGame}
              transitionDirection={null}
              iframeRef={iframeRef}
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="News Target" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });

      expect(new URLSearchParams(window.location.search).has('info')).toBe(false);
      expect(container.querySelector('.om-gf-info-card')).toBeTruthy();
      expect(container.querySelector('.om-gf-info-card')?.textContent).not.toContain('games in library');

      // Unmount and remount the same game; Game info must remain closed now that ?info=news was consumed.
      await act(async () => {
        root.unmount();
      });
      root = createRoot(container);
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={targetGame}
              transitionDirection={null}
              iframeRef={iframeRef}
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="News Target" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
      });

      expect(container.querySelector('.om-gf-info-card')).toBeNull();
    } finally {
      window.history.replaceState(null, '', previousUrl);
    }
  });

  it('TC-SC-04: syncs community game likes in cloud mode and rolls back with a floating toast on API error without altering audio prefs', async () => {
    setCachedCloudDisklessMode(true);
    // A signed-in session is the situation under test, so the stage resolves identity and the
    // account-scoped reaction cache directly instead of probing the account summary first.
    setMotionSignedIn(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    writeGameAudioPref({ muted: true, volume: 0.35 });

    const requests: Array<{ url: string; method: string; body?: string }> = [];
    let failNextReaction = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        requests.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
        if (url.includes('/cloud-api/games/interactions')) {
          return new Response(
            JSON.stringify({
              items: {
                'feed-game-1': {
                  id: 'feed-game-1',
                  gameId: 'feed-game-1',
                  source: 'community',
                  reaction: 0,
                  favorite: false,
                  likes: 12,
                  dislikes: 0,
                  favorites: 0,
                  plays: 120,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/cloud-api/games/feed-game-1/reaction')) {
          if (failNextReaction) {
            return new Response(JSON.stringify({ code: 'INTERNAL_ERROR', error: 'DB unavailable' }), {
              status: 500,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              id: 'feed-game-1',
              gameId: 'feed-game-1',
              source: 'community',
              reaction: 1,
              favorite: false,
              likes: 13,
              dislikes: 0,
              favorites: 0,
              plays: 120,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      const onGameUpdated = vi.fn();

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame()}
              libraryCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
              onGameUpdated={onGameUpdated}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      // Clicking Like on a community game in cloud mode calls POST /cloud-api/games/:id/reaction with source='community'
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Like"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      const reactReq = requests.find(r => r.url.includes('/reaction'));
      expect(reactReq).toBeTruthy();
      expect(reactReq?.method).toBe('POST');
      expect(JSON.parse(reactReq!.body!)).toEqual({ value: 1, source: 'community' });
      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');

      // When subsequent un-like fails with 500, optimistic state rolls back to Liked and shows a floating error toast
      failNextReaction = true;
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(document.body.textContent).toContain('Could not save reaction. Please try again.');
      expect(readGameAudioPref()).toEqual({ muted: true, volume: 0.35 });

      // A 401 retires the former private scope; show sign-in without reviving its reaction.
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(JSON.stringify({ code: 'UNAUTHORIZED', error: 'Sign in required' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      );
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Liked"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
      expect(document.body.textContent).toContain('Sign in to save your reaction.');
      expect(localStorage.getItem('om.game-feed.reactions.v2:user-a:ws-a')).toBeNull();
    } finally {
      setCachedCloudDisklessMode(null);
      setMotionSignedIn(undefined);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-05: never shows a catalog card viewer state in cloud mode before account-scoped hydration', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity(null);
    // Hydration fails: without an authoritative answer the card's own `.state.json` fields must not surface.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/cloud-api/games/interactions')
          ? new Response(JSON.stringify({ code: 'INTERNAL_ERROR', error: 'hydration unavailable' }), {
              status: 500,
              headers: { 'content-type': 'application/json' },
            })
          : new Response(JSON.stringify({}), { status: 200 }),
      ),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ reaction: 1, favorite: true })}
              libraryCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(container.querySelector('button[aria-label="Liked"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
      expect(container.querySelector('button[aria-label="Disliked"]')).toBeNull();
      // Nothing was written into unscoped guest storage for a signed-out cloud visitor.
      expect(localStorage.getItem('om.game-feed.reactions')).toBeNull();
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-06: replaces the previous account reaction with authoritative cloud state on account change', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    // Account A had liked this game on this browser.
    writeStoredGameReaction('feed-game-1', 'like');
    let serverReaction = 1;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/cloud-api/games/interactions')) {
          return new Response(
            JSON.stringify({
              items: {
                'feed-game-1': {
                  id: 'feed-game-1',
                  gameId: 'feed-game-1',
                  source: 'community',
                  reaction: serverReaction,
                  favorite: false,
                  likes: 12,
                  dislikes: 0,
                  favorites: 0,
                  plays: 120,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ reaction: 1 })}
              libraryCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');

      // Account B owns no reaction on the server: the previous account's like must disappear immediately.
      serverReaction = 0;
      setPrivateSwrIdentity({ userId: 'user-b', workspaceId: 'ws-b' });
      await act(async () => {
        window.dispatchEvent(new Event('motion:account-changed'));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Liked"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-07: clears cached reactions when the account signs out, even if hydration then fails', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    writeStoredGameReaction('feed-game-1', 'like');
    let hydrationFails = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/cloud-api/games/interactions')) {
          if (hydrationFails) {
            return new Response(JSON.stringify({ code: 'UNAUTHORIZED', error: 'Sign in required' }), {
              status: 401,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              items: {
                'feed-game-1': {
                  id: 'feed-game-1',
                  gameId: 'feed-game-1',
                  source: 'community',
                  reaction: 1,
                  favorite: false,
                  likes: 13,
                  dislikes: 0,
                  favorites: 0,
                  plays: 120,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameFeedStage
              game={sampleGame({ reaction: 1 })}
              libraryCount={291}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </I18nProvider>,
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Liked"]')?.getAttribute('aria-pressed')).toBe('true');

      // Signing out and failing to re-hydrate must not fall back to the catalog card's viewer state.
      hydrationFails = true;
      setPrivateSwrIdentity(null);
      await act(async () => {
        window.dispatchEvent(new Event('motion:account-changed'));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[aria-label="Liked"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('false');
      // Confirmed account boundaries retire the former account's persisted cache as well.
      expect(localStorage.getItem('om.game-feed.reactions.v2:user-a:ws-a')).toBeNull();
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });
  it('TC-SC-08: keeps the rail button and like count in sync when trustCardViewerState receives authoritative cloud updates', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    let resolvePendingHydration: (() => void) | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/cloud-api/games/interactions')) {
          return new Promise<Response>(resolve => {
            resolvePendingHydration = () =>
              resolve(
                new Response(
                  JSON.stringify({
                    items: {
                      'feed-game-1': {
                        id: 'feed-game-1',
                        gameId: 'feed-game-1',
                        source: 'template',
                        reaction: 0,
                        favorite: false,
                        likes: 12,
                        dislikes: 0,
                        favorites: 0,
                        plays: 120,
                      },
                    },
                  }),
                  { status: 200, headers: { 'content-type': 'application/json' } },
                ),
              );
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      const renderCard = async (overrides: Partial<GameCard>) => {
        await act(async () => {
          root.render(
            <I18nProvider initialLocale="en">
              <GameFeedStage
                game={sampleGame({ source: 'template', likes: 12, reaction: 0, ...overrides })}
                libraryCount={10}
                transitionDirection={null}
                iframeRef={iframeRef}
                canRemix
                trustCardViewerState
                onNext={() => {}}
                onPrevious={() => {}}
                onReplay={() => {}}
              >
                <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
              </GameFeedStage>
            </I18nProvider>,
          );
          await Promise.resolve();
          await Promise.resolve();
        });
      };

      const readRailCount = () =>
        Number(container.querySelector('[data-action="like"] .om-gf-rail-label')?.textContent?.trim());

      await renderCard({ likes: 12, reaction: 0 });
      const initialCount = readRailCount();
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('false');
      expect(resolvePendingHydration).not.toBeNull();

      // Simulate an authoritative Like settling in the sibling detail footer: card reaction & likes update.
      await renderCard({ likes: 13, reaction: 1 });
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(readRailCount()).toBe(initialCount + 1);

      // The older in-flight hydration snapshot arrives with stale reaction=0 and must not revert the rail.
      await act(async () => {
        resolvePendingHydration?.();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(readRailCount()).toBe(initialCount + 1);

      // Clearing the like in the sibling detail footer unlights the rail and restores the count.
      await renderCard({ likes: 12, reaction: 0 });
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('false');
      expect(readRailCount()).toBe(initialCount);
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });

  it('TC-SC-09: does not let a parent hydration re-seed cancel an in-flight feed reaction write', async () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    let resolveReact: (() => void) | null = null;
    const onGameUpdated = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/cloud-api/games/interactions')) {
          return new Response(JSON.stringify({ items: {} }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (/\/cloud-api\/games\/[^/]+\/reaction$/.test(url)) {
          return new Promise<Response>(resolve => {
            resolveReact = () =>
              resolve(
                new Response(
                  JSON.stringify({
                    id: 'feed-game-1',
                    gameId: 'feed-game-1',
                    source: 'template',
                    reaction: 1,
                    favorite: false,
                    likes: 13,
                    dislikes: 0,
                    favorites: 0,
                    plays: 120,
                  }),
                  { status: 200, headers: { 'content-type': 'application/json' } },
                ),
              );
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    try {
      const iframeRef = createRef<HTMLIFrameElement>();
      const renderCard = async (overrides: Partial<GameCard>) => {
        await act(async () => {
          root.render(
            <I18nProvider initialLocale="en">
              <GameFeedStage
                game={sampleGame({ source: 'template', likes: 12, reaction: 0, ...overrides })}
                libraryCount={10}
                transitionDirection={null}
                iframeRef={iframeRef}
                canRemix
                trustCardViewerState
                onGameUpdated={onGameUpdated}
                onNext={() => {}}
                onPrevious={() => {}}
                onReplay={() => {}}
              >
                <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
              </GameFeedStage>
            </I18nProvider>,
          );
          await Promise.resolve();
          await Promise.resolve();
        });
      };

      const readRailCount = () =>
        Number(container.querySelector('[data-action="like"] .om-gf-rail-label')?.textContent?.trim());

      await renderCard({ likes: 12, reaction: 0 });
      const initialCount = readRailCount();

      // User clicks Like in the rail while the write request stays in flight.
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[data-variant="like"]')?.click();
        await Promise.resolve();
      });
      expect(resolveReact).not.toBeNull();

      // A pre-click parent hydration snapshot arrives and re-seeds the card with stale reaction: -1.
      await renderCard({ likes: 12, reaction: -1 });
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('false');

      // The in-flight Like write settles on the server — it must NOT be dropped by the card re-seed.
      await act(async () => {
        resolveReact?.();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onGameUpdated).toHaveBeenCalledWith(expect.objectContaining({ id: 'feed-game-1', reaction: 1, likes: 13 }));
      expect(container.querySelector('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(readRailCount()).toBe(initialCount + 1);
      expect(JSON.parse(localStorage.getItem('om.game-feed.reactions.v2:user-a:ws-a') ?? '{}')).toEqual({
        'feed-game-1': 'like',
      });
    } finally {
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
      vi.unstubAllGlobals();
    }
  });
});

describe('resolveViewerReaction', () => {
  it('never falls back to the catalog card reaction in cloud mode unless trustCardViewerState is enabled', () => {
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity(null);
    // No identity scope: a raw catalog card's reaction must not leak into a signed-out cloud view.
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 1 }, true)).toBeNull();
    // Neutralized/authoritative parent cards explicitly opt in via trustCardViewerState.
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 1 }, true, true)).toBe('like');
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 0 }, true, true)).toBeNull();

    setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
    writeStoredGameReaction('feed-game-1', 'dislike');
    // The identity-scoped cache is the only pre-hydration source for untrusted cloud cards.
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 1 }, true)).toBe('dislike');
    // Trusted authoritative cards win over stale localStorage entries (e.g. after footer clear).
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 0 }, true, true)).toBeNull();
    // Local mode still reads the device cache and may fall back to the card.
    expect(resolveViewerReaction({ id: 'feed-game-1', reaction: 1 }, false)).toBe('dislike');
    expect(resolveViewerReaction({ id: 'other-game', reaction: -1 }, false)).toBe('dislike');
    expect(resolveViewerReaction({ id: 'other-game', reaction: -1 }, true)).toBeNull();

    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
  });

  it('places the 1-click reskin toggle directly below Remix, reflects active state, and keeps Remix consistent', async () => {
    const iframeRef = createRef<HTMLIFrameElement>();
    const onRemix = vi.fn();
    let reskinOpen = true;
    const onToggle = vi.fn(() => { reskinOpen = !reskinOpen; });
    const renderStage = (withReskin: boolean) => act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStageOverrideContext.Provider value={withReskin ? { stage: null, reskin: { open: reskinOpen, onToggle } } : null}>
            <GameFeedStage
              game={sampleGame()}
              libraryCount={4}
              transitionDirection={null}
              iframeRef={iframeRef}
              canRemix
              onRemix={onRemix}
              onShare={() => {}}
              onNext={() => {}}
              onPrevious={() => {}}
              onReplay={() => {}}
            >
              <iframe ref={iframeRef} title="Feed Runner" src="about:blank" />
            </GameFeedStage>
          </GameStageOverrideContext.Provider>
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    await renderStage(false);
    expect(container.querySelector('[data-testid="feed-rail-reskin"]')).toBeNull();

    await renderStage(true);
    const items = [...container.querySelectorAll<HTMLElement>('.om-gf-rail-item')].map(el => el.dataset.action);
    expect(items.indexOf('reskin')).toBe(items.indexOf('remix') + 1);

    const reskinBtn = container.querySelector<HTMLButtonElement>('[data-testid="feed-rail-reskin"]')!;
    expect(reskinBtn.getAttribute('aria-pressed')).toBe('true');
    expect(reskinBtn.dataset.active).toBe('true');

    await act(async () => { reskinBtn.click(); });
    expect(onToggle).toHaveBeenCalledTimes(1);
    await renderStage(true);
    expect(container.querySelector<HTMLButtonElement>('[data-testid="feed-rail-reskin"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector<HTMLButtonElement>('[data-testid="feed-rail-reskin"]')?.dataset.active).toBeUndefined();

    // Remix button keeps invoking the standard feed onRemix callback instead of being hijacked.
    const remixBtn = container.querySelector<HTMLButtonElement>('.om-gf-rail-item[data-action="remix"] button')!;
    await act(async () => { remixBtn.click(); });
    expect(onRemix).toHaveBeenCalledTimes(1);
  });
});
