// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_POPUP_MESSAGE_TYPE } from '../../../../shared/auth-popup';
import type { GameCard } from '../../../../shared/game-contract';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest } from '../AccountSettings';
import { clearAuthPendingDraft, readAuthPendingDraft } from '../authRecoveryStore';
import { EntitlementModalHost } from '../EntitlementModalHost';
import { cancelActiveAuthPopup } from '../popupAuth';
import { AgentTasksProvider } from '../../super-agent/AgentTasksContext';
import { setPrivateSwrIdentity } from '../swrCache';
import { setMotionSignedIn } from '../trackingContext';
import { GameFeedStage } from './GameFeedStage';
import { setGameReactionUserScope } from './gameReactions';

vi.mock('../tracking', () => ({
  trackMotion: vi.fn(),
  isBrowserTrackingSuppressed: () => true,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_GAME: GameCard = {
  id: 'comet-guard',
  title: 'Comet Guard',
  description: 'Defend the orbital station.',
  genre: 'shooter',
  style: 'pixel',
  setting: 'space',
  orientation: 'landscape',
  status: 'ready',
  playUrl: '/cloud-api/games/comet-guard/play/index.html',
  cover: null,
  likes: 10,
  dislikes: 0,
  plays: 42,
  reaction: 0,
  favorite: false,
  source: 'template',
  remixOf: null,
  updatedAt: '2026-12-02T00:00:00.000Z',
  tags: [],
};

async function flush(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('Game interaction Option B popup sign-in & in-place auto-resume', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    localStorage.clear();
    sessionStorage.clear();
    clearAuthPendingDraft();
    resetAccountSummaryCacheForTest();
    setMotionSignedIn(undefined);
    setPrivateSwrIdentity(null);
    setGameReactionUserScope(undefined);
    setCachedCloudDisklessMode(true);
    // Stub HTMLDialogElement.showModal/close for happy-dom.
    HTMLDialogElement.prototype.showModal ??= function showModal() {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function close() {
      this.removeAttribute('open');
    };
  });

  afterEach(() => {
    cancelActiveAuthPopup();
    act(() => root.unmount());
    host.remove();
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    setGameReactionUserScope(undefined);
    setMotionSignedIn(undefined);
    resetAccountSummaryCacheForTest();
    clearAuthPendingDraft();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('skips doomed 401 on confirmed guest Like, opens the popup sign-in modal, and replays the Like in place without reloading the game', async () => {
    let signedIn = false;
    let serverLikes = 10;
    let serverReaction: -1 | 0 | 1 = 0;
    const reactionBodies: unknown[] = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const parsed = new URL(url, window.location.origin);
      if (parsed.pathname.endsWith('/account/summary')) {
        if (!signedIn) {
          return Response.json({ code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 });
        }
        return Response.json({
          state: 'signed-in',
          user: { id: 'user-popup-1', email: 'player@example.test', name: 'Player' },
          activeWorkspace: { id: 'ws-popup-1', name: 'Workspace' },
          plan: 'free',
        });
      }
      if (parsed.pathname.endsWith('/games/interactions')) {
        return Response.json({
          items: {
            'comet-guard': {
              likes: serverLikes,
              dislikes: 0,
              plays: 42,
              reaction: signedIn ? serverReaction : 0,
              favorite: false,
            },
          },
        });
      }
      if (parsed.pathname.endsWith('/games/comet-guard/reaction')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { value: -1 | 0 | 1 };
        reactionBodies.push(body);
        if (!signedIn) {
          return Response.json({ code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 });
        }
        serverReaction = body.value;
        serverLikes = body.value === 1 ? 11 : 10;
        return Response.json({
          likes: serverLikes,
          dislikes: 0,
          plays: 42,
          reaction: serverReaction,
          favorite: false,
        });
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const mockPopup = { closed: false, close: vi.fn(), focus: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockPopup as unknown as Window);
    const onGameUpdated = vi.fn();
    let activeGame = SAMPLE_GAME;

    const iframeRef = { current: null as HTMLIFrameElement | null };
    const renderTree = () => {
      act(() => {
        root.render(
          <I18nProvider initialLocale="en">
            <EntitlementModalHost />
            <GameFeedStage
              game={activeGame}
              iframeRef={iframeRef}
              onNext={() => {}}
              onPrevious={() => {}}
              onGameUpdated={(next) => {
                activeGame = next;
                onGameUpdated(next);
              }}
            >
              <div data-testid="live-game-canvas">Active game progress</div>
            </GameFeedStage>
          </I18nProvider>,
        );
      });
    };

    renderTree();
    await flush();

    // Eager account summary confirmed guest state -> clicking Like opens EntitlementPromoModal
    // immediately without sending a doomed 401 reaction POST.
    const likeBtn = host.querySelector<HTMLButtonElement>('button[data-variant="like"]')!;
    act(() => likeBtn.click());
    await flush(10);

    expect(likeBtn.getAttribute('aria-pressed')).toBe('false');
    expect(reactionBodies).toEqual([]);
    // Popup mode must NOT write a redirect pending draft upfront (prevents WorkspaceFrame double-replay).
    expect(readAuthPendingDraft()).toBeNull();

    // Direct popup sign-in starts immediately without rendering the retired .om-epm-modal marketing wall.
    await vi.waitFor(() => {
      expect(openSpy).toHaveBeenCalledTimes(1);
    });
    expect(host.querySelector('.om-epm-modal')).toBeNull();
    const openedUrl = String(openSpy.mock.calls[0]?.[0] ?? '');
    expect(openedUrl).toContain('/auth/login?');
    expect(openedUrl).toContain('popup=1');
    const attemptId = new URL(openedUrl, window.location.origin).searchParams.get('popup_id');
    expect(attemptId).toBeTruthy();

    // Popup completes OIDC sign-in and notifies parent window with matching attemptId.
    signedIn = true;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: { type: AUTH_POPUP_MESSAGE_TYPE, status: 'success', attemptId, ts: Date.now() },
        }),
      );
    });
    await flush(12);

    // Modal closed, pending draft cleared, Like replayed in place, live game DOM never unmounted.
    expect(host.querySelector('.om-epm-cta')).toBeNull();
    expect(readAuthPendingDraft()).toBeNull();
    expect(reactionBodies).toEqual([{ value: 1, source: 'template' }]);
    expect(host.querySelector<HTMLButtonElement>('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-testid="live-game-canvas"]')?.textContent).toBe('Active game progress');
    expect(onGameUpdated).toHaveBeenCalledWith(expect.objectContaining({ id: 'comet-guard', reaction: 1, likes: 11 }));
  });

  it('recovers from an expired-session 401 via popup sign-in and skips redundant post-login hydration', async () => {
    let sessionValid = false;
    let summaryProbeCount = 0;
    let interactionReads = 0;
    const reactionBodies: unknown[] = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const parsed = new URL(url, window.location.origin);
      if (parsed.pathname.endsWith('/account/summary')) {
        summaryProbeCount += 1;
        // Initial probe thinks the user is signed in; cookie then expires before Like is clicked.
        if (summaryProbeCount === 1 || sessionValid) {
          return Response.json({
            state: 'signed-in',
            user: { id: 'user-popup-2', email: 'player2@example.test', name: 'Player 2' },
            activeWorkspace: { id: 'ws-popup-2', name: 'Workspace 2' },
            plan: 'free',
          });
        }
        return Response.json({ code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 });
      }
      if (parsed.pathname.endsWith('/games/interactions')) {
        interactionReads += 1;
        return Response.json({
          items: {
            'comet-guard': { likes: 10, dislikes: 0, plays: 42, reaction: 0, favorite: false },
          },
        });
      }
      if (parsed.pathname.endsWith('/games/comet-guard/reaction')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { value: -1 | 0 | 1 };
        reactionBodies.push(body);
        if (!sessionValid) {
          return Response.json({ code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 });
        }
        return Response.json({
          likes: 11,
          dislikes: 0,
          plays: 42,
          reaction: body.value,
          favorite: false,
        });
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const mockPopup = { closed: false, close: vi.fn(), focus: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockPopup as unknown as Window);
    const iframeRef = { current: null as HTMLIFrameElement | null };

    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <EntitlementModalHost />
          <GameFeedStage game={SAMPLE_GAME} iframeRef={iframeRef} onNext={() => {}} onPrevious={() => {}}>
            <div data-testid="live-game-canvas">Active game progress</div>
          </GameFeedStage>
        </I18nProvider>,
      );
    });
    await flush();

    // First Like hits expired session -> 401 rolls back and opens popup sign-in modal.
    const likeBtn = host.querySelector<HTMLButtonElement>('button[data-variant="like"]')!;
    act(() => likeBtn.click());
    await flush(10);
    expect(likeBtn.getAttribute('aria-pressed')).toBe('false');
    expect(reactionBodies).toEqual([{ value: 1, source: 'template' }]);

    await vi.waitFor(() => {
      expect(openSpy).toHaveBeenCalledTimes(1);
    });
    const readsBeforePopupSignIn = interactionReads;
    const openedUrl = String(openSpy.mock.calls[0]?.[0] ?? '');
    const attemptId = new URL(openedUrl, window.location.origin).searchParams.get('popup_id');

    sessionValid = true;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: { type: AUTH_POPUP_MESSAGE_TYPE, status: 'success', attemptId, ts: Date.now() },
        }),
      );
    });
    await flush(12);

    // Replayed Like succeeded and skipped a redundant stale post-login hydration read.
    expect(reactionBodies).toEqual([
      { value: 1, source: 'template' },
      { value: 1, source: 'template' },
    ]);
    expect(interactionReads).toBe(readsBeforePopupSignIn);
    expect(likeBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('falls back to full-page OIDC redirect with saved pending draft when the browser blocks window.open', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/games/comet-guard/reaction')) {
          return Response.json({ code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 });
        }
        return Response.json({ items: {} });
      }),
    );

    vi.spyOn(window, 'open').mockReturnValue(null);
    const assignSpy = vi.spyOn(window.location, 'assign').mockImplementation(() => {});

    const iframeRef = { current: null as HTMLIFrameElement | null };
    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <EntitlementModalHost />
          <GameFeedStage game={SAMPLE_GAME} iframeRef={iframeRef} onNext={() => {}} onPrevious={() => {}}>
            <div />
          </GameFeedStage>
        </I18nProvider>,
      );
    });
    await flush();

    act(() => host.querySelector<HTMLButtonElement>('button[data-variant="like"]')!.click());
    await vi.waitFor(() => {
      expect(assignSpy).toHaveBeenCalledTimes(1);
    });
    await flush(6);

    expect(assignSpy).toHaveBeenCalledTimes(1);
    const redirectUrl = String(assignSpy.mock.calls[0]?.[0] ?? '');
    expect(redirectUrl).toContain('/auth/login?');
    expect(redirectUrl).not.toContain('popup=1');
    // Pending draft remains persisted so WorkspaceFrame auto-resumes on return.
    expect(readAuthPendingDraft()).toMatchObject({
      action: 'game_reaction',
      gameId: 'comet-guard',
      reactionValue: 1,
      autoResume: true,
    });
  });

  it('clears the saved pending draft when the user dismisses the sign-in modal without signing in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/games/comet-guard/reaction')) {
          return Response.json({ code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 });
        }
        return Response.json({ items: {} });
      }),
    );

    const iframeRef = { current: null as HTMLIFrameElement | null };
    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <EntitlementModalHost />
          <GameFeedStage game={SAMPLE_GAME} iframeRef={iframeRef} onNext={() => {}} onPrevious={() => {}}>
            <div />
          </GameFeedStage>
        </I18nProvider>,
      );
    });
    await flush();

    const mockPopup = { closed: false, close: vi.fn(), focus: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockPopup as unknown as Window);
    act(() => host.querySelector<HTMLButtonElement>('button[data-variant="like"]')!.click());
    await vi.waitFor(() => {
      expect(openSpy).toHaveBeenCalledTimes(1);
    });
    expect(readAuthPendingDraft()).toBeNull();
    mockPopup.closed = true;
    await flush(10);

    expect(host.querySelector('.om-epm-modal')).toBeNull();
    expect(readAuthPendingDraft()).toBeNull();
  });

  it('does not fire reaction mutations or open the sign-in modal if GameFeedStage unmounts while sign-in is pending', async () => {
    let signedIn = false;
    const reactionBodies: unknown[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const parsed = new URL(url, window.location.origin);
        if (parsed.pathname.endsWith('/account/summary')) {
          return signedIn
            ? Response.json({
                state: 'signed-in',
                user: { id: 'user-unmount', email: 'u@example.test', name: 'U' },
                activeWorkspace: { id: 'ws-unmount', name: 'WS' },
                plan: 'free',
              })
            : Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
        }
        if (parsed.pathname.endsWith('/games/comet-guard/reaction')) {
          if (!signedIn) {
            return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
          }
          reactionBodies.push(JSON.parse(String(init?.body ?? '{}')));
          return Response.json({ likes: 11, dislikes: 0, plays: 42, reaction: 1, favorite: false });
        }
        return Response.json({ items: {} });
      }),
    );

    const mockPopup = { closed: false, close: vi.fn(), focus: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockPopup as unknown as Window);
    const iframeRef = { current: null as HTMLIFrameElement | null };

    const renderWithFeed = (showFeed: boolean) => {
      act(() => {
        root.render(
          <I18nProvider initialLocale="en">
            <EntitlementModalHost />
            {showFeed && (
              <GameFeedStage game={SAMPLE_GAME} iframeRef={iframeRef} onNext={() => {}} onPrevious={() => {}}>
                <div />
              </GameFeedStage>
            )}
          </I18nProvider>,
        );
      });
    };

    renderWithFeed(true);
    await flush();

    act(() => host.querySelector<HTMLButtonElement>('button[data-variant="like"]')!.click());
    await vi.waitFor(() => {
      expect(openSpy).toHaveBeenCalledTimes(1);
    });
    const openedUrl = String(openSpy.mock.calls[0]?.[0] ?? '');
    const attemptId = new URL(openedUrl, window.location.origin).searchParams.get('popup_id');

    // User navigates away (unmounting GameFeedStage) while the global modal & popup are open.
    renderWithFeed(false);
    await flush(4);

    signedIn = true;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: { type: AUTH_POPUP_MESSAGE_TYPE, status: 'success', attemptId, ts: Date.now() },
        }),
      );
    });
    await flush(10);

    // Unmounted GameFeedStage must NOT fire a stale POST /reaction.
    expect(reactionBodies).toEqual([]);
  });

  it('skips redundant post-login GameFeedStage hydration when a sibling surface already started a reaction write in the new epoch', async () => {
    let interactionReads = 0;
    let activeToken = 0;
    const reactionOrder = {
      begin: () => ++activeToken,
      current: () => activeToken,
    };
    const onGameUpdated = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const parsed = new URL(url, window.location.origin);
        if (parsed.pathname.endsWith('/games/interactions')) {
          interactionReads += 1;
          return Response.json({
            items: {
              'comet-guard': { likes: 10, dislikes: 0, plays: 42, reaction: 0, favorite: false },
            },
          });
        }
        return Response.json({});
      }),
    );

    const iframeRef = { current: null as HTMLIFrameElement | null };
    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameFeedStage
            game={SAMPLE_GAME}
            iframeRef={iframeRef}
            trustCardViewerState
            isSignedIn={false}
            reactionOrder={reactionOrder}
            onGameUpdated={onGameUpdated}
            onNext={() => {}}
            onPrevious={() => {}}
          >
            <div />
          </GameFeedStage>
        </I18nProvider>,
      );
    });
    await flush(8);
    expect(interactionReads).toBe(1);

    // Simulate post-login sequence: `motion:account-changed` fires, then sibling detail footer
    // immediately begins reaction token T1 BEFORE React flushes `accountEpoch = 1`.
    act(() => {
      window.dispatchEvent(new Event('motion:account-changed'));
      reactionOrder.begin();
    });
    await flush(10);

    // GameFeedStage Effect 2 must NOT issue a redundant stale GET /games/interactions that would
    // impersonate T1 and overwrite the sibling surface's committed reaction back to 0.
    expect(interactionReads).toBe(1);
    expect(onGameUpdated).not.toHaveBeenCalledWith(expect.objectContaining({ reaction: 0 }), activeToken);
  });

  it('keeps mounted children intact inside AgentTasksProvider across popup sign-in account transitions', async () => {
    let signedIn = false;
    let childMountCount = 0;
    const reactionBodies: unknown[] = [];

    function MountSentinel() {
      const mountedOnce = { current: false };
      if (!mountedOnce.current) {
        mountedOnce.current = true;
      }
      return <div data-testid="sentinel-child">Alive</div>;
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const parsed = new URL(url, window.location.origin);
        if (parsed.pathname.endsWith('/account/summary')) {
          return signedIn
            ? Response.json({
                state: 'signed-in',
                user: { id: 'user-stable-1', email: 'stable@example.test', name: 'Stable' },
                activeWorkspace: { id: 'ws-stable-1', name: 'WS' },
                plan: 'free',
              })
            : Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
        }
        if (parsed.pathname.endsWith('/super-agent/chats')) {
          return Response.json({ conversations: [] });
        }
        if (parsed.pathname.endsWith('/games/comet-guard/reaction')) {
          if (!signedIn) return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
          reactionBodies.push(JSON.parse(String(init?.body ?? '{}')));
          return Response.json({ likes: 11, dislikes: 0, plays: 42, reaction: 1, favorite: false });
        }
        return Response.json({ items: {} });
      }),
    );

    const mockPopup = { closed: false, close: vi.fn(), focus: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockPopup as unknown as Window);
    const iframeRef = { current: null as HTMLIFrameElement | null };

    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <AgentTasksProvider activeChatId={null}>
            <EntitlementModalHost />
            <GameFeedStage game={SAMPLE_GAME} iframeRef={iframeRef} onNext={() => {}} onPrevious={() => {}}>
              <div
                ref={el => {
                  if (el) childMountCount += 1;
                }}
              >
                <MountSentinel />
              </div>
            </GameFeedStage>
          </AgentTasksProvider>
        </I18nProvider>,
      );
    });
    await flush(10);
    const mountsBefore = childMountCount;
    expect(mountsBefore).toBeGreaterThan(0);

    act(() => host.querySelector<HTMLButtonElement>('button[data-variant="like"]')!.click());
    await vi.waitFor(() => {
      expect(openSpy).toHaveBeenCalledTimes(1);
    });
    const openedUrl = String(openSpy.mock.calls[0]?.[0] ?? '');
    const attemptId = new URL(openedUrl, window.location.origin).searchParams.get('popup_id');

    signedIn = true;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          data: { type: AUTH_POPUP_MESSAGE_TYPE, status: 'success', attemptId, ts: Date.now() },
        }),
      );
    });
    await flush(12);

    // AgentTasksProvider must NOT remount children on guest -> signed-in owner switch,
    // so GameFeedStage stays mounted and replays the Like in place.
    expect(childMountCount).toBe(mountsBefore);
    expect(reactionBodies).toEqual([{ value: 1, source: 'template' }]);
    expect(host.querySelector<HTMLButtonElement>('button[data-variant="like"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('probes GET /auth/session on popup close and avoids /account/summary 401 when guest cancels sign-in', async () => {
    setCloudAuthHint('guest');
    const requestedPaths: string[] = [];
    let sessionAuthenticated = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const parsed = new URL(url, window.location.origin);
        requestedPaths.push(parsed.pathname);
        if (parsed.pathname === '/auth/session') {
          return Response.json({ authenticated: sessionAuthenticated, authMode: 'oidc' }, { status: 200 });
        }
        if (parsed.pathname.endsWith('/account/summary')) {
          return sessionAuthenticated
            ? Response.json({
                state: 'signed-in',
                user: { id: 'user-probe-1', email: 'probe@example.test', name: 'Probe' },
                activeWorkspace: { id: 'ws-probe-1', name: 'WS' },
                plan: 'free',
              })
            : Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
        }
        if (parsed.pathname.endsWith('/games/comet-guard/reaction')) {
          return Response.json({ likes: 11, dislikes: 0, plays: 42, reaction: 1, favorite: false });
        }
        return Response.json({ items: {} });
      }),
    );

    const mockPopup = { closed: false, close: vi.fn(), focus: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(mockPopup as unknown as Window);
    const iframeRef = { current: null as HTMLIFrameElement | null };

    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <EntitlementModalHost />
          <GameFeedStage game={SAMPLE_GAME} iframeRef={iframeRef} onNext={() => {}} onPrevious={() => {}}>
            <div>Game Frame</div>
          </GameFeedStage>
        </I18nProvider>,
      );
    });
    await flush(10);

    vi.useFakeTimers();
    try {
      act(() => host.querySelector<HTMLButtonElement>('button[data-variant="like"]')!.click());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      // User closes the OIDC popup without signing in.
      mockPopup.closed = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(900);
      });

      // Must probe /auth/session (200) and never fire /motion-api/account/summary (which would 401).
      expect(requestedPaths).toContain('/auth/session');
      expect(requestedPaths.filter(p => p.endsWith('/account/summary'))).toEqual([]);
      expect(host.querySelector('.om-epm-modal')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
