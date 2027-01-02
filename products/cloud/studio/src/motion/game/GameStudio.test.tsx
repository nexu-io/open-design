// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import type { GameCard, GameCreated } from '../../../../shared/game-contract';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { currentProductId } from '../../../../shared/product-identity';
import { I18nProvider } from '../../i18n/I18n';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../WorkspaceChromeContext';
import {
  clearActiveTemplateAttribution,
  readActiveTemplateAttribution,
  rememberActiveTemplateAttribution,
} from '../entitlementAttribution';
import { MonetizationGateModal } from '../monetization/MonetizationGateModal';
import {
  closeMonetizationGate,
  getMonetizationGateSnapshot,
} from '../monetization/monetizationGateBus';
import { clearGamePreviewOriginCache } from './gameCatalogRuntime';
import { detectGameMonetizationGate, GameStudio, isAuthRequiredError } from './GameStudio';

const mocks = vi.hoisted(() => ({
  trackMotion: vi.fn(async () => 'queued'),
}));

vi.mock('../tracking', () => ({ trackMotion: mocks.trackMotion }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flushUi(ticks = 8) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeGame(overrides: Partial<GameCard> = {}): GameCard {
  return {
    id: 'neon-drifter',
    title: 'Neon Drifter',
    description: 'High-speed synthwave arcade racer.',
    genre: 'racing',
    style: '3d',
    setting: 'cyberpunk',
    multiplayer: false,
    maxPlayers: 1,
    status: 'published',
    cover: null,
    playUrl: '/api/games/neon-drifter/play/index.html',
    plays: 42,
    likes: 7,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    external: null,
    remixOf: null,
    controls: 'Arrow keys to steer',
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
    ...overrides,
  };
}

function makeChrome(overrides: Partial<WorkspaceChrome> = {}): WorkspaceChrome {
  return {
    workspace: {} as WorkspaceChrome['workspace'],
    switchingDisabled: false,
    saveState: 'saved',
    openLibrary: vi.fn(),
    openConnections: vi.fn(),
    openModelSettings: vi.fn(),
    openProviderSettings: vi.fn(),
    openAccountSettings: vi.fn(),
    openSubscriptionSettings: vi.fn(),
    openHome: vi.fn(),
    openAssets: vi.fn(),
    openInSuperAgent: vi.fn(),
    assetsOpen: false,
    openSkills: vi.fn(),
    skillsOpen: false,
    toggleSidebar: vi.fn(),
    sidebarOpen: false,
    navigationCollapsed: false,
    registerEditor: vi.fn(),
    beforeViewChange: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('GameStudio error classifiers', () => {
  it('classifies 401, AUTH_REQUIRED, and session-expired errors while ignoring 5xx errors', () => {
    expect(isAuthRequiredError(Object.assign(new Error('Unauthorized'), { status: 401 }))).toBe(true);
    expect(isAuthRequiredError(Object.assign(new Error('Sign in'), { code: 'AUTH_REQUIRED' }))).toBe(true);
    expect(isAuthRequiredError(Object.assign(new Error('Expired'), { errorCode: 'SESSION_EXPIRED' }))).toBe(true);
    expect(isAuthRequiredError(Object.assign(new Error('Retry'), { sessionExpired: true }))).toBe(true);
    expect(isAuthRequiredError(new Error('AUTH_REQUIRED: sign in to continue'))).toBe(true);
    expect(isAuthRequiredError(Object.assign(new Error('Unauthorized'), { status: 503 }))).toBe(false);
    expect(isAuthRequiredError(new Error('Disk full'))).toBe(false);
  });

  it('classifies balance, quota, concurrency, and Free/Go plan entitlement errors distinctly for Game Studio', () => {
    expect(detectGameMonetizationGate(Object.assign(new Error('Insufficient credits'), { status: 402 }))).toMatchObject({
      kind: 'balance',
      reason: 'insufficient_balance',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });
    expect(detectGameMonetizationGate(Object.assign(new Error('Quota exceeded'), { code: 'QUOTA_EXCEEDED' }))).toMatchObject({
      kind: 'balance',
      reason: 'quota_exceeded',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });
    expect(detectGameMonetizationGate(Object.assign(new Error('Busy'), { code: 'CONCURRENCY_LIMIT' }), 'video')).toMatchObject({
      kind: 'concurrency',
      reason: 'concurrency_limit',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'video',
    });
    expect(detectGameMonetizationGate(Object.assign(new Error('Requires OpenDesign Plus'), { status: 403, code: 'PLAN_REQUIRED' }))).toMatchObject({
      kind: 'plan',
      reason: 'plan_not_included',
      hookId: 'studio_free_gate',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });
    expect(detectGameMonetizationGate(Object.assign(new Error('Insufficient credits'), { status: 502 }))).toBeNull();
  });
});

describe('GameStudio end-to-end transport: monetization gates, 401 sign-in modal, and cloud share popover', () => {
  let root: Root;
  let container: HTMLDivElement;
  let clipboardWrite: ReturnType<typeof vi.fn>;
  let fetchMock: ReturnType<typeof vi.fn>;
  let currentAccount: AccountSummary;
  let refreshedAccount: AccountSummary;
  let templateGame: GameCard;
  let myGame: GameCard;
  let customFetchHandler: ((url: string, method: string, init?: RequestInit) => Response | Promise<Response> | null) | null;

  beforeEach(() => {
    vi.clearAllMocks();
    closeMonetizationGate();
    clearActiveTemplateAttribution();
    window.history.replaceState(null, '', '/studios/game');
    (window as unknown as { __OM_SOURCE_PRODUCT__?: string }).__OM_SOURCE_PRODUCT__ = 'opengame';

    templateGame = makeGame({ id: 'neon-drifter', title: 'Neon Drifter', source: 'template' });
    myGame = makeGame({ id: 'my-dungeon', title: 'My Dungeon', source: 'mine' });
    currentAccount = {
      state: 'signed-in',
      plan: 'free',
      user: { name: 'Alex', email: 'alex@example.com' },
      consoleUrl: 'https://open-design.ai',
    };
    refreshedAccount = { ...currentAccount };
    customFetchHandler = null;

    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (customFetchHandler) {
        const override = await customFetchHandler(url, method, init);
        if (override) return override;
      }
      if ((url === '/motion-api/settings/account' || url === '/motion-api/account/summary') && method === 'GET') {
        return jsonResponse(currentAccount);
      }
      if (url === '/motion-api/settings/account?refresh=true' && method === 'GET') {
        currentAccount = refreshedAccount;
        return jsonResponse(refreshedAccount);
      }
      if (url === '/motion-api/settings/account/login' && method === 'POST') {
        // Mirror gateway/account.ts login(), which clears cached billing until refresh=true runs.
        currentAccount = {
          state: 'signed-in',
          user: { name: 'Alex', email: 'alex@example.com' },
          consoleUrl: 'https://open-design.ai',
        };
        return jsonResponse(currentAccount);
      }
      if (url.split('?')[0] === '/cloud-api/games' && method === 'GET') {
        return jsonResponse({ games: [templateGame, myGame] });
      }
      if (/^\/motion-api\/games\/[^/]+\/preview-url/.test(url) && method === 'GET') {
        return jsonResponse({ url: null });
      }
      if (/^\/motion-api\/games\/[^/]+\/play$/.test(url) && method === 'POST') {
        return jsonResponse(url.includes(myGame.id) ? myGame : templateGame);
      }
      if (url.startsWith('/motion-api/web-publish/game/') && method === 'GET') {
        const targetId = url.split('/').pop()?.split('?')[0] ?? templateGame.id;
        return jsonResponse({
          targetKind: 'game',
          targetId,
          projectId: targetId,
          accountSignedIn: currentAccount.state === 'signed-in',
          accountState: currentAccount.state,
          freshness: 'unknown',
          fileCount: 4,
          totalBytes: 4096,
          bundledAssetCount: 1,
          publications: [],
          deployments: [],
          active: null,
        });
      }
      return new Response('<!doctype html><html><body></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    clipboardWrite = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: clipboardWrite },
      configurable: true,
    });

    if (typeof globalThis.IntersectionObserver === 'undefined') {
      class MockIntersectionObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    }
    if (typeof globalThis.ResizeObserver === 'undefined') {
      class MockResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal('ResizeObserver', MockResizeObserver);
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    closeMonetizationGate();
    clearActiveTemplateAttribution();
    delete (window as unknown as { __OM_SOURCE_PRODUCT__?: string }).__OM_SOURCE_PRODUCT__;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('prefetches the same signed entry that the Studio tile opens in the iframe', async () => {
    vi.useFakeTimers();
    setCachedCloudDisklessMode(true);
    const previewRequests: string[] = [];
    customFetchHandler = url => {
      if (!url.includes(`/games/${templateGame.id}/preview-url`)) return null;
      previewRequests.push(url);
      return jsonResponse({ url: apiUrl(`games/${templateGame.id}/play/~t/om_gpt_test/index.html?rev=published`) });
    };
    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
          </I18nProvider>,
        );
      });
      const tile = container.querySelector<HTMLButtonElement>(`[data-game-preview-id="${templateGame.id}"] .om-game-tile-cover`)!;
      act(() => tile.focus());
      await act(async () => { await vi.advanceTimersByTimeAsync(120); });
      const link = document.head.querySelector<HTMLLinkElement>('link[rel="prefetch"]')!;
      const href = link.href;
      link.dispatchEvent(new Event('load'));
      expect(document.querySelector('.om-game-project iframe')).toBeNull();
      await act(async () => tile.click());
      expect(document.querySelector<HTMLIFrameElement>('.om-game-project iframe')?.src).toBe(href);
      expect(previewRequests).toHaveLength(1);
    } finally {
      clearGamePreviewOriginCache();
      setCachedCloudDisklessMode(null);
      vi.useRealTimers();
    }
  });

  it('renders StudioFreeGateCard with opengame-* attribution for Free accounts and opens MonetizationGateModal from real HTTP 402 responses through motionApi', async () => {
    customFetchHandler = (url, method) => {
      if (url === '/cloud-api/games' && method === 'POST') {
        return jsonResponse({ error: 'Insufficient balance', code: 'BALANCE_LOW' }, 402);
      }
      return null;
    };

    const chrome = makeChrome();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
            <MonetizationGateModal />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const freeGate = container.querySelector('[data-testid="game-studio-free-gate"]');
    expect(freeGate).not.toBeNull();
    const pricingLink = freeGate!.querySelector<HTMLAnchorElement>('a[href*="pricing"]')!;
    expect(pricingLink).not.toBeNull();
    const url = new URL(pricingLink.href);
    expect(url.searchParams.get('od_origin')).toBe(currentProductId());
    expect(url.searchParams.get('od_origin')).toBe('opengame');
    expect(url.searchParams.get('od_entry_source')).toBe('studio_free_gate');
    expect(url.searchParams.get('od_entry_id')).toMatch(/^opengame-[0-9a-f-]{36}$/i);
    expect(url.searchParams.get('od_placement_id')).toBe('gui__studio__game__all');
    expect(url.searchParams.has('utm_source')).toBe(false);

    // Proactive inline bar omits redundant "Signed in;" and "Manage subscription" chrome.
    expect(freeGate!.textContent).not.toContain('Signed in;');
    expect(freeGate!.textContent).not.toContain('Manage subscription');

    // Submitting a game that hits real HTTP 402 through motionApi opens MonetizationGateModal with studioId='game'.
    const sendBtn = container.querySelector<HTMLButtonElement>('.om-game-hero .om-game-send')!;
    await act(async () => {
      sendBtn.click();
    });
    await flushUi();

    expect(getMonetizationGateSnapshot()).toMatchObject({
      kind: 'balance',
      reason: 'insufficient_balance',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });
    expect(document.querySelector('[data-testid="balance-gate-dialog"]')).not.toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  async function editDraft(value: string) {
    const input = container.querySelector<HTMLTextAreaElement>('.om-game-hero textarea')!;
    expect(input.disabled).toBe(false);
    expect(input.readOnly).toBe(false);
    await act(async () => {
      input.focus();
      expect(document.activeElement).toBe(input);
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // The dock mirrors React state, so changing only the DOM value cannot pass.
    expect(container.querySelector<HTMLTextAreaElement>('.om-game-hero textarea')?.value).toBe(value);
    expect(container.querySelector<HTMLTextAreaElement>('.om-game-dock textarea')?.value).toBe(value);
  }

  describe.each(['creation', 'template remix'] as const)('%s', action => {
    beforeEach(() => {
      // Exercise the template controls without loading a game from a local preview server.
      const { settings } = window.happyDOM;
      const previous = settings.enableIframePageLoading;
      settings.enableIframePageLoading = false;
      return () => { settings.enableIframePageLoading = previous; };
    });

    it.each([
      [402, 'insufficient_balance', 'Request declined'],
      [429, 'rate_limited', 'Too many requests'],
      [503, 'service_unavailable', 'Service unavailable'],
    ] as const)(`ODSM-202 handles game ${action} HTTP %i without confusing service failures with low balance`, async (status, code, error) => {
      const remix = action === 'template remix';
      const attempts: Array<{ url: string; body: unknown }> = [];
      const transactions: string[] = [];
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const initialUrl = window.location.href;
      customFetchHandler = (url, method, init) => {
        if (method === 'POST' && /^\/cloud-api\/games(?:\/[^/]+\/remix)?$/.test(url)) {
          attempts.push({ url, body: JSON.parse(String(init?.body)) });
          return jsonResponse({ error, code }, status);
        }
        if (/upgrade-handoff|checkout|recharge|payment|purchase|top-?up|orders/i.test(url)) {
          transactions.push(url);
          return jsonResponse({ error: 'Unexpected transaction' }, 400);
        }
        return null;
      };
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <WorkspaceChromeContext.Provider value={makeChrome()}>
              <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
              <MonetizationGateModal />
            </WorkspaceChromeContext.Provider>
          </I18nProvider>,
        );
      });
      await flushUi();
      const draft = 'Add a moonlit track to Neon Drifter';
      await editDraft(draft);
      if (remix) {
        const tile = container.querySelector<HTMLButtonElement>(`[data-game-preview-id="${templateGame.id}"] .om-game-tile-cover`)!;
        await act(async () => tile.click());
        await flushUi();
        expect(new URL(window.location.href).searchParams.get('game')).toBe(templateGame.id);
        const toolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
        const button = [...toolbar.querySelectorAll('button')].find(btn => btn.textContent?.includes('Remix'))!;
        await act(async () => button.click());
      } else {
        await act(async () => container.querySelector<HTMLButtonElement>('.om-game-hero .om-game-send')!.click());
      }
      await flushUi();

      expect(attempts).toEqual([{
        url: remix ? `/cloud-api/games/${templateGame.id}/remix` : '/cloud-api/games',
        body: remix ? expect.any(Object) : expect.objectContaining({ prompt: draft }),
      }]);
      expect(container.querySelector<HTMLTextAreaElement>('.om-game-hero textarea')?.value).toBe(draft);
      const expectedUrl = new URL(initialUrl);
      if (remix) expectedUrl.searchParams.set('game', templateGame.id);
      expect(window.location.href).toBe(expectedUrl.href);
      const dialog = document.querySelector('[data-testid="balance-gate-dialog"]');
      const retry = 'Action not completed. Please try again.';
      if (status === 402) {
        expect(getMonetizationGateSnapshot()).toMatchObject({ kind: 'balance', reason: 'insufficient_balance' });
        expect(dialog?.textContent).toContain('Credits required to continue');
        expect(dialog?.querySelector('[data-testid="monetization-gate-cta"]')).not.toBeNull();
        expect(document.body.textContent).not.toContain(retry);
      } else {
        expect(getMonetizationGateSnapshot()).toBeNull();
        expect(dialog).toBeNull();
        expect(document.body.textContent).toContain(retry);
        if (remix) {
          const back = document.querySelector<HTMLButtonElement>('.om-game-project [aria-label="All games"]')!;
          await act(async () => back.click());
          await flushUi();
        }
        expect(container.querySelector<HTMLTextAreaElement>('.om-game-hero textarea')?.value).toBe(draft);
        await editDraft('Add a sunrise track with two hairpin turns');
        expect(container.querySelector<HTMLButtonElement>('.om-game-hero .om-game-send')?.disabled).toBe(false);
        expect(window.location.href).toBe(initialUrl);
      }
      expect(attempts).toHaveLength(1);
      expect(transactions).toHaveLength(0);
      expect(open).not.toHaveBeenCalled();
    });
  });

  it('in the cloud, sends the brief and its options to the Agent instead of creating a game first', async () => {
    const posts: string[] = [];
    customFetchHandler = (url, method) => {
      if (method === 'POST') posts.push(url);
      return null;
    };
    setCachedCloudDisklessMode(true);
    try {
      const chrome = makeChrome();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <WorkspaceChromeContext.Provider value={chrome}>
              <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
            </WorkspaceChromeContext.Provider>
          </I18nProvider>,
        );
      });
      await flushUi();
      const textarea = container.querySelector<HTMLTextAreaElement>('.om-game-hero textarea')!;
      await act(async () => {
        // Confirm the preselected landscape ratio without changing its value.
        container.querySelector<HTMLButtonElement>('.om-game-hero [role=radio][aria-checked=true]')!.click();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Dodge falling stars');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('.om-game-hero .om-game-send')!.click();
      });
      await flushUi();
      expect(posts.filter(url => url === '/cloud-api/games')).toEqual([]);
      expect(chrome.openInSuperAgent).toHaveBeenCalledWith(expect.objectContaining({
        prompt: 'Dodge falling stars', mode: 'game', newChat: true, autoSend: true,
        contextTags: expect.arrayContaining([
          expect.objectContaining({ label: 'Shooter', source: 'default' }),
          expect.objectContaining({ label: '16:9', source: 'explicit' }),
          expect.objectContaining({ label: 'Single player', source: 'default' }),
        ]),
      }));
    } finally {
      setCachedCloudDisklessMode(null);
    }
  });

  it('opens the sign-in modal on real HTTP 401 AUTH_REQUIRED, refreshes billing via useAccountSignIn to reveal Free plan gate, and retries create', async () => {
    currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
    refreshedAccount = {
      state: 'signed-in',
      plan: 'free',
      user: { name: 'Alex', email: 'alex@example.com' },
      consoleUrl: 'https://open-design.ai',
    };
    const createdPayload: GameCreated = {
      game: makeGame({ id: 'created-1', title: 'Space Arena', source: 'mine', status: 'draft' }),
      agentInstruction: 'Build Space Arena',
    };
    let createAttempts = 0;
    customFetchHandler = (url, method) => {
      if (url === '/cloud-api/games' && method === 'POST') {
        createAttempts += 1;
        if (createAttempts === 1) {
          return jsonResponse({ error: 'Authentication required', code: 'AUTH_REQUIRED' }, 401);
        }
        return jsonResponse(createdPayload, 201);
      }
      return null;
    };

    const chrome = makeChrome();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    // Guest inline gate carries opengame-* attribution too.
    const guestGate = container.querySelector('[data-testid="game-studio-signin-gate"]');
    expect(guestGate).not.toBeNull();
    const guestPricingLink = guestGate!.querySelector<HTMLAnchorElement>('a[href*="pricing"]')!;
    expect(new URL(guestPricingLink.href).searchParams.get('od_entry_id')).toMatch(/^opengame-[0-9a-f-]{36}$/i);

    // Triggering create while signed out receives HTTP 401 -> opens sign-in modal, no error toast.
    const sendBtn = container.querySelector<HTMLButtonElement>('.om-game-hero .om-game-send')!;
    await act(async () => {
      sendBtn.click();
    });
    await flushUi();

    const authModal = document.querySelector('[data-testid="game-auth-modal"]');
    expect(authModal).not.toBeNull();
    expect(document.body.textContent).not.toContain('The game could not be created');

    // Completing sign-in uses useAccountSignIn -> posts settings/account/login, refreshes billing (?refresh=true), reveals Free gate, and retries create.
    const signInSubmit = document.querySelector<HTMLButtonElement>('[data-testid="game-auth-submit"]')!;
    await act(async () => {
      signInSubmit.click();
    });
    await flushUi(12);

    const loginCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === '/motion-api/settings/account/login' && (init?.method ?? 'GET').toUpperCase() === 'POST',
    );
    expect(loginCall).toBeTruthy();
    expect(JSON.parse(String(loginCall![1]?.body))).toMatchObject({
      hookId: 'session_expired_401',
      studioId: 'game',
      entryId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    });
    expect(
      fetchMock.mock.calls.some(([url, init]) => String(url) === '/motion-api/settings/account?refresh=true' && (init?.method ?? 'GET').toUpperCase() === 'GET'),
    ).toBe(true);
    expect(document.querySelector('[data-testid="game-auth-modal"]')).toBeNull();
    expect(createAttempts).toBe(2);
    // Refreshed billing repopulated plan='free', so StudioFreeGateCard is now visible instead of the guest card.
    expect(container.querySelector('[data-testid="game-studio-free-gate"]')).not.toBeNull();
  });

  it('opens the sign-in modal when favorite fails with real HTTP 401 AUTH_REQUIRED inside GameProject', async () => {
    currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
    customFetchHandler = (url, method) => {
      if (url === `/cloud-api/games/${templateGame.id}/favorite` && method === 'POST') {
        return jsonResponse({ error: 'AUTH_REQUIRED', code: 'AUTH_REQUIRED' }, 401);
      }
      return null;
    };

    const chrome = makeChrome();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={templateGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const favBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Add to favorites"]')!;
    expect(favBtn).not.toBeNull();
    await act(async () => {
      favBtn.click();
    });
    await flushUi();

    expect(document.querySelector('[data-testid="game-auth-modal"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Could not save. Try again.');
  });

  it('routes card toolbar share buttons (template & mine) and GameFeedStage onShare to WebPublishPopover instead of copying localhost', async () => {
    currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
    const chrome = makeChrome();

    // 1. Template game detail view: card footer toolbar & GameFeedStage share open WebPublishPopover.
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={templateGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const toolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
    expect(toolbar).not.toBeNull();
    expect(toolbar.querySelector('button[aria-label="Copy link"]')).toBeNull();

    const toolbarShareTrigger = toolbar.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!;
    expect(toolbarShareTrigger).not.toBeNull();
    await act(async () => {
      toolbarShareTrigger.click();
    });
    await flushUi();

    // Popover opens and guides signed-out users to sign in for a public cloud link.
    let popover = document.querySelector('.om-web-publish-popover');
    expect(popover).not.toBeNull();
    expect(popover!.textContent).toContain('Sign in with OpenDesign');
    expect(clipboardWrite).not.toHaveBeenCalled();

    // Close popover, then trigger GameFeedStage's Share button.
    const closePopoverBtn = popover!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    await act(async () => {
      closePopoverBtn.click();
    });
    await flushUi();
    expect(document.querySelector('.om-web-publish-popover')).toBeNull();

    const feedShareBtn = document.querySelector<HTMLButtonElement>('[data-action="share"] button[aria-label="Share"]')!;
    expect(feedShareBtn).not.toBeNull();
    await act(async () => {
      feedShareBtn.click();
    });
    await flushUi();

    popover = document.querySelector('.om-web-publish-popover');
    expect(popover).not.toBeNull();
    expect(popover!.textContent).toContain('Sign in with OpenDesign');
    expect(clipboardWrite).not.toHaveBeenCalled();

    // 2. User's own game (source: 'mine'): card footer toolbar also opens WebPublishPopover, never copies localhost.
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={myGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const mineToolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
    expect(mineToolbar).not.toBeNull();
    expect(mineToolbar.querySelector('button[aria-label="Copy link"]')).toBeNull();
    const mineShareTrigger = mineToolbar.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!;
    expect(mineShareTrigger).not.toBeNull();
    await act(async () => {
      mineShareTrigger.click();
    });
    await flushUi();

    const minePopover = document.querySelector('.om-web-publish-popover');
    expect(minePopover).not.toBeNull();
    expect(clipboardWrite).not.toHaveBeenCalled();
  });

  it('hides upgrade and sign-in gates for Plus accounts and avoids duplicate Free gate cards across hero and detail views', async () => {
    const chrome = makeChrome();
    currentAccount = {
      state: 'signed-in',
      plan: 'plus',
      user: { name: 'Alex', email: 'alex@example.com' },
      consoleUrl: 'https://open-design.ai',
    };
    refreshedAccount = { ...currentAccount };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    expect(container.querySelector('[data-testid="game-studio-free-gate"]')).toBeNull();
    expect(container.querySelector('[data-testid="game-studio-signin-gate"]')).toBeNull();

    // Free account with open detail shows only the detail gate (never both hero & detail simultaneously).
    currentAccount = {
      state: 'signed-in',
      plan: 'free',
      user: { name: 'Alex', email: 'alex@example.com' },
      consoleUrl: 'https://open-design.ai',
    };
    refreshedAccount = { ...currentAccount };
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={templateGame.id} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    expect(container.querySelector('[data-testid="game-studio-free-gate"]')).toBeNull();
    expect(document.querySelector('[data-testid="game-detail-free-gate"]')).not.toBeNull();
  });

  it('opens MonetizationGateModal with plan-upgrade copy (not depleted credits) on HTTP 403 PLAN_REQUIRED remix and never copies localhost when offline', async () => {
    const chrome = makeChrome();
    customFetchHandler = (url, method) => {
      if (url === `/cloud-api/games/${templateGame.id}/remix` && method === 'POST') {
        return jsonResponse({ error: 'Requires OpenDesign Plus', code: 'PLAN_REQUIRED' }, 403);
      }
      return null;
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={templateGame.id} />
            <MonetizationGateModal />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const toolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
    const remixBtn = [...toolbar.querySelectorAll<HTMLButtonElement>('button')].find(btn =>
      btn.textContent?.includes('Remix'),
    )!;
    await act(async () => {
      remixBtn.click();
    });
    await flushUi();

    expect(getMonetizationGateSnapshot()).toMatchObject({
      kind: 'plan',
      reason: 'plan_not_included',
      hookId: 'studio_free_gate',
      pageName: 'creative_studio',
      studioId: 'game',
      modality: 'all',
    });
    const dialog = document.querySelector('[data-testid="plan-gate-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Upgrade to Plus');
    expect(dialog.textContent).toContain('Upgrade to Plus to generate images, video, 3D assets, SFX, and music across all studios.');
    expect(dialog.textContent).not.toContain('depleted');
    expect(dialog.textContent).not.toContain('Credits required to continue');
    const cta = dialog.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    expect(cta.textContent).toContain('Upgrade plan');
    expect(new URL(cta.href).searchParams.get('od_entry_source')).toBe('studio_free_gate');
    expect(new URL(cta.href).searchParams.get('plan')).toBe('plus');

    // When the local service is offline, Share notifies instead of copying a localhost URL.
    await act(async () => {
      closeMonetizationGate();
    });
    customFetchHandler = (url, method) => {
      if (url.split('?')[0] === '/cloud-api/games' && method === 'GET') {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return null;
    };
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId="tidebreaker" />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const offlineToolbar = document.querySelector('footer[role="toolbar"][aria-label="Game actions"]')!;
    const offlineShareBtn = offlineToolbar.querySelector<HTMLButtonElement>('button[aria-label="Share"]')!;
    expect(offlineShareBtn).not.toBeNull();
    await act(async () => {
      offlineShareBtn.click();
    });
    await flushUi();

    expect(clipboardWrite).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Start the local game service to publish and share online.');
  });

  it('keeps GameAuthModal open_browser_signin and cancel_sign_in tracking on creative_studio instead of settings', async () => {
    currentAccount = {
      state: 'authorizing',
      userCode: 'ABCD-1234',
      authorizationUrl: 'https://open-design.ai/activate?code=ABCD-1234',
      consoleUrl: 'https://open-design.ai',
    };
    customFetchHandler = (url, method) => {
      if (url === '/cloud-api/games' && method === 'POST') {
        return jsonResponse({ error: 'Authentication required', code: 'AUTH_REQUIRED' }, 401);
      }
      if (url === '/motion-api/settings/account/cancel' && method === 'POST') {
        currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
        return jsonResponse(currentAccount);
      }
      return null;
    };

    const chrome = makeChrome();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });
    await flushUi();

    const sendBtn = container.querySelector<HTMLButtonElement>('.om-game-hero .om-game-send')!;
    await act(async () => {
      sendBtn.click();
    });
    await flushUi();

    mocks.trackMotion.mockClear();
    const browserLink = document.querySelector<HTMLAnchorElement>('[data-testid="game-auth-authorizing"] a')!;
    expect(browserLink).not.toBeNull();
    browserLink.addEventListener('click', event => event.preventDefault());
    await act(async () => {
      browserLink.click();
    });

    const cancelBtn = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="game-auth-modal"] button')].find(btn =>
      btn.textContent?.includes('Cancel sign-in'),
    )!;
    expect(cancelBtn).not.toBeNull();
    await act(async () => {
      cancelBtn.click();
    });
    await flushUi();

    const uiClicks = mocks.trackMotion.mock.calls
      .filter(([event]) => event === 'ui_click')
      .map(([, props]) => props as Record<string, unknown>);

    const browserClick = uiClicks.find(p => p.element === 'open_browser_signin');
    expect(browserClick).toMatchObject({
      page_name: 'creative_studio',
      area: 'entitlement_modal',
      hook_id: 'session_expired_401',
      studio_id: 'game',
      entry_id: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    });

    const cancelClick = uiClicks.find(p => p.element === 'cancel_sign_in');
    expect(cancelClick).toMatchObject({
      page_name: 'creative_studio',
      area: 'entitlement_modal',
      hook_id: 'session_expired_401',
      studio_id: 'game',
      entry_id: browserClick!.entry_id,
    });

    expect(uiClicks.some(p => p.page_name === 'settings')).toBe(false);
  });

  it('never attributes blank mine games as templates during guest sign-in, while preserving remixOf for remixed mine games', async () => {
    const remixedMine = makeGame({
      id: 'my-remixed-racer',
      title: 'My Remixed Racer',
      source: 'mine',
      remixOf: templateGame.id,
    });
    currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
    customFetchHandler = (url, method) => {
      if (url === '/cloud-api/games' && method === 'GET') {
        return jsonResponse({ games: [templateGame, myGame, remixedMine] });
      }
      return null;
    };

    try {
      // 1. Blank `source: 'mine'` game (no remixOf): guest sign-in must not store tpl_<blankGameId> or leak it into later upgrade URLs.
      rememberActiveTemplateAttribution({ gameId: 'stale-catalog-template' });
      const chrome = makeChrome();
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <WorkspaceChromeContext.Provider value={chrome}>
              <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={myGame.id} />
            </WorkspaceChromeContext.Provider>
          </I18nProvider>,
        );
      });
      await flushUi();
      expect(readActiveTemplateAttribution()).toBeNull();

      const blankSignInGate = document.querySelector('[data-testid="game-detail-signin-gate"]');
      expect(blankSignInGate).not.toBeNull();
      const blankGuestPricingUrl = new URL(blankSignInGate!.querySelector<HTMLAnchorElement>('a[href*="pricing"]')!.href);
      expect(blankGuestPricingUrl.searchParams.get('od_placement_id')).toBe('gui__studio__game__all');
      expect(blankGuestPricingUrl.searchParams.has('game_id')).toBe(false);

      await act(async () => {
        blankSignInGate!.querySelector<HTMLButtonElement>('button')!.click();
      });
      await flushUi();
      expect(readActiveTemplateAttribution()).toBeNull();

      const blankSubmit = document.querySelector<HTMLButtonElement>('[data-testid="game-auth-submit"]')!;
      expect(blankSubmit).not.toBeNull();
      await act(async () => {
        blankSubmit.click();
      });
      await flushUi(12);

      const blankLoginCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url).endsWith('/settings/account/login') && (init?.method ?? 'GET').toUpperCase() === 'POST',
      );
      expect(blankLoginCall).toBeTruthy();
      const blankLoginBody = JSON.parse(String(blankLoginCall![1]?.body)) as Record<string, unknown>;
      expect(blankLoginBody).toMatchObject({ hookId: 'studio_generate', studioId: 'game' });
      expect(blankLoginBody.gameId).toBeUndefined();
      expect(readActiveTemplateAttribution()).toBeNull();

      // Post-sign-in Free gate URL stays 4-segment with no tpl_<blankGameId> contamination.
      const blankFreeGate = document.querySelector('[data-testid="game-detail-free-gate"]');
      expect(blankFreeGate).not.toBeNull();
      const blankFreePricingUrl = new URL(blankFreeGate!.querySelector<HTMLAnchorElement>('a[href*="pricing"]')!.href);
      expect(blankFreePricingUrl.searchParams.get('od_placement_id')).toBe('gui__studio__game__all');
      expect(blankFreePricingUrl.searchParams.has('game_id')).toBe(false);

      // 2. Remixed `source: 'mine'` game (with remixOf): preserves `remixOf` template ID on sign-in and post-sign-in upgrade URLs.
      await act(async () => root.unmount());
      root = createRoot(container);
      fetchMock.mockClear();
      currentAccount = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <WorkspaceChromeContext.Provider value={chrome}>
              <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={remixedMine.id} />
            </WorkspaceChromeContext.Provider>
          </I18nProvider>,
        );
      });
      await flushUi();

      const remixSignInGate = document.querySelector('[data-testid="game-detail-signin-gate"]');
      expect(remixSignInGate).not.toBeNull();
      await act(async () => {
        remixSignInGate!.querySelector<HTMLButtonElement>('button')!.click();
      });
      await flushUi();
      expect(readActiveTemplateAttribution()).toEqual({ gameId: templateGame.id });

      const remixSubmit = document.querySelector<HTMLButtonElement>('[data-testid="game-auth-submit"]')!;
      expect(remixSubmit).not.toBeNull();
      await act(async () => {
        remixSubmit.click();
      });
      await flushUi(12);

      const remixLoginCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url).endsWith('/settings/account/login') && (init?.method ?? 'GET').toUpperCase() === 'POST',
      );
      expect(remixLoginCall).toBeTruthy();
      expect(JSON.parse(String(remixLoginCall![1]?.body))).toMatchObject({
        hookId: 'studio_generate',
        studioId: 'game',
        gameId: templateGame.id,
      });

      const remixFreeGate = document.querySelector('[data-testid="game-detail-free-gate"]');
      expect(remixFreeGate).not.toBeNull();
      const remixFreePricingUrl = new URL(remixFreeGate!.querySelector<HTMLAnchorElement>('a[href*="pricing"]')!.href);
      expect(remixFreePricingUrl.searchParams.get('od_placement_id')).toBe(`gui__studio__game__all__tpl_${templateGame.id}`);
      expect(remixFreePricingUrl.searchParams.get('game_id')).toBe(templateGame.id);
    } finally {
      clearActiveTemplateAttribution();
    }
  });
});
