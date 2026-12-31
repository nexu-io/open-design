// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';
import type { LocalAgent } from '../../../shared/local-agents';
import type { ProviderConnection } from '../../../shared/provider-directory';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';

const sent: { event: string; properties: Record<string, unknown> }[] = [];
const mockState = vi.hoisted(() => ({
  account: { state: 'signed-out' as string, plan: undefined as string | undefined, billingUnavailable: false, consoleUrl: 'https://open-design.ai/cloud' },
  cloudWeb: false,
  desktop: false,
  startAccountLogin: vi.fn(async () => undefined),
  agents: [] as LocalAgent[],
  providers: [] as ProviderConnection[],
}));

vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/cloudRuntime')>(),
  getCachedCloudDisklessMode: () => mockState.cloudWeb,
}));
vi.mock('../utils/platformHost', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/platformHost')>(),
  isDesktopApp: () => mockState.desktop,
}));
vi.mock('./accountLogin', async importOriginal => ({
  ...await importOriginal<typeof import('./accountLogin')>(),
  startAccountLogin: mockState.startAccountLogin,
}));

vi.mock('./tracking', () => ({
  trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => {
    sent.push({ event, properties });
    return 'queued';
  }),
}));
vi.mock('./AccountSettings', () => ({
  useAccountSummary: () => ({ account: mockState.account, error: false, refresh: vi.fn(async () => mockState.account) }),
  upgradePlan: (account: { state?: string; plan?: string; billingUnavailable?: boolean } | null | undefined) => {
    const plan = account?.state === 'signed-in' && !account.billingUnavailable ? account.plan?.trim().toLowerCase() : undefined;
    return plan === 'free' || plan === 'go' ? plan : undefined;
  },
}));
vi.mock('./useLocalAgents', () => ({
  useLocalAgents: () => ({ data: { agents: mockState.agents }, error: false, refresh: () => {} }),
  openAgentSettings: vi.fn(),
}));
vi.mock('./useProviderDirectory', () => ({
  useProviderDirectory: () => ({
    data: { providers: mockState.providers, models: [], defaults: {} },
    error: false,
    refresh: () => {},
  }),
}));
vi.mock('./useMediaCatalog', () => ({
  useMediaCatalog: () => ({ catalog: null, failed: false, retry: () => {} }),
}));

const { ModelHub } = await import('./ModelHub');
const { consumePendingAttribution } = await import('./entitlementAttribution');
const { findModelHub } = await import('./modelHubs');
const { FableCollectionSpotlight, resetFableBannerImpressions } = await import('./FableShowcasePrimitives');
const {
  FABLE_5_2_HUB_ID,
  getFableCollectionGames,
  getFableSpotlightCovers,
  resolveFableAccessState,
  resolveFableAgentSelection,
} = await import('./model-hubs/fableCollection');
const { coverUrl } = await import('./game/gameCatalog');
const { reportExploreCollectionBannerView } = await import('./exploreTracking');
const { reportGameCollectionBannerView } = await import('./game/gameTracking');
const { loadReportingTransport } = await import('./reporting');
const { closeMonetizationGate, getMonetizationGateSnapshot } = await import('./monetization/monetizationGateBus');
const { I18nProvider } = await import('../i18n/I18n');
const { NON_ENGLISH_LOCALES } = await import('../i18n/manifest');
const modelHubUi: Record<string, Record<string, string>> = Object.fromEntries(
  await Promise.all(
    NON_ENGLISH_LOCALES.map(async locale => [
      locale,
      (await import(`../i18n/model-hub-ui/${locale}.json`)).default as Record<string, string>,
    ]),
  ),
);

await loadReportingTransport();

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;

const clicks = () => sent.filter(row => row.event === 'ui_click').map(row => row.properties);

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function makeClaudeAgent(models: LocalAgent['models']): LocalAgent {
  return {
    id: 'claude',
    label: 'Claude Code',
    installed: true,
    auth: 'signed-in',
    models,
  };
}

beforeEach(() => {
  sent.length = 0;
  mockState.cloudWeb = false;
  mockState.desktop = false;
  mockState.startAccountLogin.mockReset();
  mockState.startAccountLogin.mockResolvedValue(undefined);
  closeMonetizationGate();
  resetFableBannerImpressions();
  mockState.account = { state: 'signed-in', plan: 'plus', billingUnavailable: false, consoleUrl: 'https://open-design.ai/cloud' };
  mockState.agents = [
    makeClaudeAgent([{ id: 'claude-fable-5-2', label: 'Claude Fable 5.2', source: 'cli' }]),
  ];
  mockState.providers = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => {}) },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  closeMonetizationGate();
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

it('curates 32 clean embeddable Fable 5.2 works and resolves Fable 5.2 model pinning accurately', () => {
  const hub = findModelHub(FABLE_5_2_HUB_ID);
  expect(hub).not.toBeNull();
  expect(hub?.kind).toBe('game');

  const games = getFableCollectionGames();
  expect(games.length).toBe(32);
  expect(new Set(games.map(g => g.id)).size).toBe(32);

  for (const game of games) {
    expect(game.external?.embeddable).toBe(true);
    expect(game.external?.author).toMatch(/^@/);
    expect(game.external?.postUrl).toMatch(/^https:\/\//);
    expect(game.external?.url).toMatch(/^https?:\/\//);
    expect(coverUrl(game)).toBeTruthy();
  }

  // All 3 Hero spotlight items have 16:9 covers AND hosted MP4 live gameplay previews.
  const spotlights = getFableSpotlightCovers(games);
  expect(spotlights.length).toBe(3);
  for (const item of spotlights) {
    expect(item.cover).toBeTruthy();
    expect(item.previewUrl).toMatch(/^https:\/\/.*\.mp4$/);
  }

  // Exact Fable 5.2 match beats fallback Claude alias.
  const exact = resolveFableAgentSelection([
    makeClaudeAgent([
      { id: 'sonnet', label: 'Claude Sonnet', source: 'alias' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', source: 'cli' },
    ]),
  ]);
  expect(exact).toEqual({
    engine: 'claude',
    agentLabel: 'Claude Code',
    model: 'claude-fable-5-2',
    label: 'Claude Fable 5.2',
    exactFable: true,
  });

  // Non-5.2 Fable family alias does NOT count as exact Fable 5.2 access.
  const familyOnly = resolveFableAgentSelection([
    makeClaudeAgent([{ id: 'claude-fable', label: 'Claude Fable', source: 'alias' }]),
  ]);
  expect(familyOnly).toEqual({
    engine: 'claude',
    agentLabel: 'Claude Code',
    model: 'claude-fable',
    label: 'Claude Fable',
    exactFable: false,
  });

  // Fallback to ready Claude Code agent when CLI exposes generic aliases only.
  const fallback = resolveFableAgentSelection([
    makeClaudeAgent([{ id: 'opus', label: 'Claude Opus', source: 'alias' }]),
  ]);
  expect(fallback).toEqual({
    engine: 'claude',
    agentLabel: 'Claude Code',
    model: 'opus',
    label: 'Claude Opus',
    exactFable: false,
  });

  // Returns null when no ready Fable or Claude agent is installed.
  expect(resolveFableAgentSelection([])).toBeNull();
});

it('localizes all Fable 5.2 hub, model switch, and upgrade strings across all 10 non-English locales', () => {
  const requiredKeys = [
    '{count} playable games',
    'Claude Fable 5.2 Game Collection',
    'Explore collection',
    'Build with Fable 5.2',
    'Play featured game',
    'Turn one prompt into a playable 3D or web game. Try real games built with Fable 5.2 below, or start making your own.',
    'Turn one prompt into a playable 3D or web game — play live or remix in one click.',
    'New model showcase',
    'Fable 5.2 Game Showcase',
    'One-prompt 3D & web games',
    'Play right in your browser',
    'One-click remix any game',
    '3D Worlds & Story',
    'Sims & Casual',
    'Racing & Flight',
    'Action & Shooter',
    'Showing {shown} of {total}',
    'Original post by {author}',
    'Upgrade to use {model}',
    'Switched model to {model}',
    'Switched to {agent} for {target}',
    'Choose or configure {target} in the model picker below.',
    'Sign in again',
    'Check sign-in',
  ];

  for (const locale of NON_ENGLISH_LOCALES) {
    const table = modelHubUi[locale];
    expect(table, `Missing locale table ${locale}`).toBeDefined();
    for (const key of requiredKeys) {
      expect(table[key], `Missing key "${key}" in ${locale}`).toBeTruthy();
      const vars = [...key.matchAll(/\{(\w+)\}/g)].map(m => m[1]);
      for (const variable of vars) {
        expect(table[key], `Missing {${variable}} in ${locale}:${key}`).toContain(`{${variable}}`);
      }
    }
  }
});

it('returns the Fable toolbar to the top even when search already has focus', async () => {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ModelHub
          id={FABLE_5_2_HUB_ID}
          onExplore={() => {}}
          onProvider={() => {}}
          onModel={() => {}}
          onUse={() => {}}
          onSettings={() => {}}
        />
      </I18nProvider>,
    );
  });
  const page = container.querySelector<HTMLElement>('.om-fable-hub-page')!;
  const input = page.querySelector<HTMLInputElement>('input[type="search"]')!;
  input.focus();
  for (const modifier of ['ctrlKey', 'metaKey']) {
    page.scrollTop = 500;
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'k', [modifier]: true }));
    expect(page.scrollTop).toBe(0);
    expect(document.activeElement).toBe(input);
  }
});

it('lets the Fable catalog track shrink below the category strip intrinsic width', () => {
  const css = readFileSync(path.resolve(__dirname, 'sceneDiscovery.css'), 'utf8');
  expect(css).toMatch(/\.om-fable-catalog\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
});

it('renders native GameMasonry tiles with preview ids, routes Play to native game detail, pins Fable 5.2 on Build/Remix, and emits valid telemetry', async () => {
  const onExplore = vi.fn();
  const onPlayGame = vi.fn();
  const onBuildGame = vi.fn();
  const onRemixGame = vi.fn();

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <ModelHub
          id={FABLE_5_2_HUB_ID}
          hasProject
          onExplore={onExplore}
          onProvider={() => {}}
          onModel={() => {}}
          onUse={() => {}}
          onSettings={() => {}}
          onPlayGame={onPlayGame}
          onBuildGame={onBuildGame}
          onRemixGame={onRemixGame}
        />
      </I18nProvider>,
    );
  });

  const hub = container.querySelector<HTMLElement>('.om-fable-hub-page')!;
  const toolbar = hub.querySelector('.om-gallery-header')!;
  expect(toolbar.closest('.om-gallery-sticky-header')).toBeNull();
  expect(toolbar.querySelector('.om-back-to-explore')).not.toBeNull();

  // 1. Page view & GameMasonry tiles with data-game-preview-id for hover video playback
  expect(sent.some(r => r.event === 'page_view' && r.properties.hub_id === FABLE_5_2_HUB_ID)).toBe(true);
  const tiles = container.querySelectorAll<HTMLElement>('.om-fable-game-tile');
  expect(tiles.length).toBe(32);
  expect(tiles[0].dataset.gamePreviewId).toBeTruthy();

  // 1b. Hero spotlight deck switches via arrow / back-card click without leaving page, and plays when front card is clicked
  const getFrontTitle = () => container.querySelector('.om-fable-hero-stack-card[data-front="true"] strong')?.textContent;
  const initialFrontTitle = getFrontTitle();
  expect(initialFrontTitle).toBeTruthy();
  const nextSpotlightBtn = container.querySelectorAll<HTMLButtonElement>('.om-fable-hero-stack-nav')[1]!;
  await act(async () => nextSpotlightBtn.click());
  const secondFrontTitle = getFrontTitle();
  expect(secondFrontTitle).toBeTruthy();
  expect(secondFrontTitle).not.toBe(initialFrontTitle);
  expect(onPlayGame).not.toHaveBeenCalled();

  const backCard = container.querySelector<HTMLButtonElement>('.om-fable-hero-stack-card[data-layer="1"]')!;
  await act(async () => backCard.click());
  const thirdFrontTitle = getFrontTitle();
  expect(thirdFrontTitle).not.toBe(secondFrontTitle);
  expect(onPlayGame).not.toHaveBeenCalled();

  // 2. Hero CTA builds with exact Fable 5.2 selection pinned
  const buildBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-fable-hero-actions button')]
    .find(btn => btn.textContent?.includes('用 Fable 5.2 做游戏'))!;
  expect(buildBtn).toBeDefined();
  await act(async () => buildBtn.click());
  expect(onBuildGame).toHaveBeenCalledOnce();
  expect(onBuildGame).toHaveBeenCalledWith({
    engine: 'claude',
    agentLabel: 'Claude Code',
    model: 'claude-fable-5-2',
    label: 'Claude Fable 5.2',
    exactFable: true,
  });

  // 3. Genre filter uses Motion pill style, switches category & updates tile count
  const tabs = [...container.querySelectorAll<HTMLButtonElement>('.om-fable-toolbar .om-filter-pill')];
  const racingTab = tabs.find(tab => tab.textContent?.includes('竞速与飞行'))!;
  await act(async () => racingTab.click());
  expect(racingTab.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelectorAll('.om-fable-game-tile').length).toBe(6);

  // Switch back to All and search by @op7418
  await act(async () => tabs[0].click());
  const searchInput = container.querySelector<HTMLInputElement>('.om-fable-hub-page input[type="search"]')!;
  await act(async () => setInputValue(searchInput, '@op7418'));
  const filteredTiles = container.querySelectorAll<HTMLElement>('.om-fable-game-tile');
  expect(filteredTiles.length).toBe(1);
  expect(filteredTiles[0].dataset.gameId).toBe('community-mist-locked-mountain-gate');

  // 4. Clicking cover delegates to existing native Game Detail view (no custom modal)
  const coverButton = filteredTiles[0].querySelector<HTMLButtonElement>('.om-fable-game-tile-cover')!;
  await act(async () => coverButton.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(onPlayGame).toHaveBeenCalledOnce();
  expect(onPlayGame.mock.calls[0][0].id).toBe('community-mist-locked-mountain-gate');

  // 5. Clicking tile Remix hands off game ONLY (keeps user's existing default model untouched)
  const remixBtn = filteredTiles[0].querySelector<HTMLButtonElement>('.om-fable-game-tile-remix')!;
  await act(async () => remixBtn.click());
  expect(onRemixGame).toHaveBeenCalledOnce();
  expect(onRemixGame.mock.calls[0].length).toBe(1);
  expect(onRemixGame.mock.calls[0][0].id).toBe('community-mist-locked-mountain-gate');

  // 6. All telemetry events pass closed-field schema & never leak titles/authors/queries
  for (const row of sent) {
    expect(validProperties(studioEvents, row.event, row.properties), JSON.stringify(row)).toBe(true);
  }
  const serialized = JSON.stringify(sent);
  expect(serialized).not.toContain('@op7418');
  expect(serialized).not.toContain('Mist-Locked');
  expect(clicks().some(c => c.element === 'open_game' && c.hub_id === FABLE_5_2_HUB_ID)).toBe(true);
  expect(clicks().some(c => c.element === 'remix_game' && c.hub_id === FABLE_5_2_HUB_ID)).toBe(true);
});

it('starts hosted web sign-in from the Fable hub without detouring through account settings', async () => {
  const onSettings = vi.fn();
  const onBuildGame = vi.fn();
  mockState.cloudWeb = true;
  mockState.account = { state: 'signed-out', plan: undefined, billingUnavailable: false, consoleUrl: 'https://open-design.ai/cloud' };
  mockState.agents = [];
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ModelHub
          id={FABLE_5_2_HUB_ID}
          onExplore={() => {}}
          onProvider={() => {}}
          onModel={() => {}}
          onUse={() => {}}
          onSettings={onSettings}
          onBuildGame={onBuildGame}
        />
      </I18nProvider>,
    );
  });
  const signIn = container.querySelector<HTMLButtonElement>('.om-fable-hero-actions button[data-primary]')!;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await act(async () => signIn.click());
    expect(signIn.disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => signIn.click());
    expect(mockState.startAccountLogin).toHaveBeenCalledOnce();
    expect(clicks().filter(c => c.element === 'sign_in')).toHaveLength(1);
    const signInClick = clicks().find(c => c.element === 'sign_in');
    expect(signInClick?.entry_id).toBeTruthy();
    expect(mockState.startAccountLogin).toHaveBeenCalledWith({
      hookId: 'model_hub_signin',
      entryId: signInClick?.entry_id,
      studioId: 'game',
      hubId: FABLE_5_2_HUB_ID,
    });
    expect(onSettings).not.toHaveBeenCalled();
    expect(onBuildGame).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(signIn.disabled).toBe(false);
    await act(async () => signIn.click());
    expect(mockState.startAccountLogin).toHaveBeenCalledTimes(2);
    expect(signIn.disabled).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it.each(['desktop', 'rejection'] as const)('preserves account settings fallback for hosted %s sign-in', async fallback => {
  const onSettings = vi.fn();
  mockState.cloudWeb = true;
  mockState.desktop = fallback === 'desktop';
  mockState.account = { state: 'signed-out', plan: undefined, billingUnavailable: false, consoleUrl: 'https://open-design.ai/cloud' };
  mockState.agents = [];
  if (fallback === 'rejection') mockState.startAccountLogin.mockRejectedValueOnce(new Error('Could not start sign-in'));
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <ModelHub
          id={FABLE_5_2_HUB_ID}
          onExplore={() => {}}
          onProvider={() => {}}
          onModel={() => {}}
          onUse={() => {}}
          onSettings={onSettings}
        />
      </I18nProvider>,
    );
  });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-fable-hero-actions button[data-primary]')!.click());
  const signInClick = clicks().find(c => c.element === 'sign_in');
  expect(mockState.startAccountLogin).toHaveBeenCalledTimes(fallback === 'rejection' ? 1 : 0);
  expect(onSettings).toHaveBeenCalledExactlyOnceWith('account');
  expect(container.querySelector<HTMLButtonElement>('.om-fable-hero-actions button[data-primary]')!.disabled).toBe(false);
  expect(consumePendingAttribution('sign_in', 'settings_signin')).toMatchObject({
    hookId: 'model_hub_signin',
    entryId: signInClick?.entry_id,
  });
});

it('adapts the Hero status bar and CTA dynamically across real account, plan, local Agent, and BYOK provider states', async () => {
  const onSettings = vi.fn();
  const onProvider = vi.fn();
  const onBuildGame = vi.fn();
  const anthropicProvider: ProviderConnection = {
    id: 'anthropic',
    label: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    kinds: ['text'],
    category: 'language',
    configured: true,
    enabled: true,
    available: true,
    custom: false,
    credentialSource: 'stored',
    reason: '',
  };

  // Pure state matrix sanity checks
  expect(resolveFableAccessState({ account: null, agents: [], providers: [] }).kind).toBe('loading');
  expect(resolveFableAccessState({
    account: { state: 'signed-in', plan: 'pro', consoleUrl: 'https://open-design.ai/cloud' },
    agents: [],
    providers: [],
  })).toMatchObject({ kind: 'cloud-ready', canBuildDirectly: true });
  expect(resolveFableAccessState({
    account: { state: 'reauth-required', consoleUrl: 'https://open-design.ai/cloud' },
    agents: [],
    providers: [],
  })).toMatchObject({ kind: 'reauth-required', requiresSignIn: true });

  // Case 1: Signed out with no local Fable/Claude agent and no BYOK -> prompts sign-in.
  mockState.account = { state: 'signed-out', plan: undefined, billingUnavailable: false, consoleUrl: 'https://open-design.ai/cloud' };
  mockState.agents = [];
  mockState.providers = [];
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <ModelHub
          id={FABLE_5_2_HUB_ID}
          onExplore={() => {}}
          onProvider={onProvider}
          onModel={() => {}}
          onUse={() => {}}
          onSettings={onSettings}
          onBuildGame={onBuildGame}
        />
      </I18nProvider>,
    );
  });

  const signInHint = container.querySelector<HTMLElement>('.om-fable-access-hint')!;
  expect(signInHint.dataset.accessState).toBe('setup-required');
  const signInCta = container.querySelector<HTMLButtonElement>('.om-fable-hero-actions button[data-primary]')!;
  await act(async () => signInCta.click());
  expect(onSettings).toHaveBeenCalledWith('account');
  expect(onBuildGame).not.toHaveBeenCalled();

  // Case 2: Signed out, but Anthropic BYOK API key is connected -> Hero stays clean with no extra status bar.
  mockState.providers = [anthropicProvider];
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <ModelHub
          id={FABLE_5_2_HUB_ID}
          onExplore={() => {}}
          onProvider={onProvider}
          onModel={() => {}}
          onUse={() => {}}
          onSettings={onSettings}
          onBuildGame={onBuildGame}
        />
      </I18nProvider>,
    );
  });
  expect(container.querySelector('.om-fable-access-hint')).toBeNull();

  // Case 3: Signed in on Free plan without exact local Fable 5.2 or BYOK -> primary CTA triggers native Plus upgrade gate + subtle links.
  mockState.providers = [];
  mockState.account = { state: 'signed-in', plan: 'free', billingUnavailable: false, consoleUrl: 'https://open-design.ai/cloud' };
  mockState.agents = [makeClaudeAgent([{ id: 'sonnet', label: 'Claude Sonnet', source: 'alias' }])];
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <ModelHub
          id={FABLE_5_2_HUB_ID}
          onExplore={() => {}}
          onProvider={onProvider}
          onModel={() => {}}
          onUse={() => {}}
          onSettings={onSettings}
          onBuildGame={onBuildGame}
        />
      </I18nProvider>,
    );
  });

  const freeHint = container.querySelector<HTMLElement>('.om-fable-access-hint')!;
  expect(freeHint.dataset.accessState).toBe('plan-upgrade-required');
  const upgradeCta = container.querySelector<HTMLButtonElement>('.om-fable-hero-actions button[data-primary]')!;
  expect(upgradeCta.textContent).toContain('升级使用 Claude Fable 5.2');
  await act(async () => upgradeCta.click());
  expect(getMonetizationGateSnapshot()).toMatchObject({
    kind: 'balance',
    reason: 'plan_not_included',
    pageName: 'model_hub',
    studioId: 'game',
    hookId: 'model_hub_upgrade',
  });
  expect(onBuildGame).not.toHaveBeenCalled();
});

it('renders the concise Fable 5.2 campaign banners (banner & explore) without template counts and invokes onOpen', async () => {
  const onOpen = vi.fn();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <FableCollectionSpotlight variant="banner" onOpen={onOpen} />
      </I18nProvider>,
    );
  });

  const banner = container.querySelector<HTMLElement>('.om-fable-spotlight');
  expect(banner).not.toBeNull();
  expect(banner!.querySelectorAll('.om-fable-cover-card').length).toBe(3);
  expect(banner!.textContent).toContain('Fable 5.2 游戏专题');
  expect(banner!.textContent).not.toContain('32');

  await act(async () => banner!.querySelector<HTMLButtonElement>('.om-fable-spotlight-cta')!.click());
  expect(onOpen).toHaveBeenCalledOnce();

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <FableCollectionSpotlight variant="explore" onOpen={onOpen} />
      </I18nProvider>,
    );
  });

  const exploreBanner = container.querySelector<HTMLElement>('[data-collection="fable-5-2"]');
  expect(exploreBanner).not.toBeNull();
  expect(exploreBanner!.classList.contains('om-claude-stories')).toBe(true);
  expect(exploreBanner!.querySelectorAll('.om-story-item').length).toBe(2);
  expect(exploreBanner!.textContent).not.toContain('32');
  await act(async () => exploreBanner!.querySelector<HTMLButtonElement>('.om-story-card')!.click());
  expect(onOpen).toHaveBeenCalledTimes(2);
});

it('reports schema-valid surface_view impressions for Fable 5.2 entry banners and the Black Friday pill', async () => {
  // 1. Entry banner impressions only fire once active, survive remounts (e.g., locale/community switches),
  //    and emit schema-valid payloads independently per placement.
  const onExploreImpression = vi.fn(() => reportExploreCollectionBannerView(FABLE_5_2_HUB_ID));
  const onGameImpression = vi.fn(() => reportGameCollectionBannerView(FABLE_5_2_HUB_ID));
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <FableCollectionSpotlight key="zh-CN/" variant="explore" active={false} onImpression={onExploreImpression} onOpen={() => {}} />
      </I18nProvider>,
    );
  });
  expect(onExploreImpression).not.toHaveBeenCalled();

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <FableCollectionSpotlight key="zh-CN/" variant="explore" active onImpression={onExploreImpression} onOpen={() => {}} />
      </I18nProvider>,
    );
  });
  // Remount with a new key (matching ExploreCollection's `key={locale + '/' + community}`) must not double-count.
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <FableCollectionSpotlight key="en/" variant="explore" active onImpression={onExploreImpression} onOpen={() => {}} />
      </I18nProvider>,
    );
  });
  expect(onExploreImpression).toHaveBeenCalledTimes(1);

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <FableCollectionSpotlight key="game-1" variant="banner" active onImpression={onGameImpression} onOpen={() => {}} />
      </I18nProvider>,
    );
  });
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <FableCollectionSpotlight key="game-2" variant="banner" active onImpression={onGameImpression} onOpen={() => {}} />
      </I18nProvider>,
    );
  });
  expect(onGameImpression).toHaveBeenCalledTimes(1);

  const bannerViews = sent.filter(row => row.event === 'surface_view');
  expect(bannerViews).toHaveLength(2);
  expect(bannerViews[0].properties).toEqual({
    page_name: 'explore',
    area: 'explore_collection',
    element: 'banner',
    collection_id: FABLE_5_2_HUB_ID,
    hub_id: FABLE_5_2_HUB_ID,
  });
  expect(bannerViews[1].properties).toEqual({
    page_name: 'creative_studio',
    studio_id: 'game',
    area: 'game_market',
    element: 'banner',
    collection_id: FABLE_5_2_HUB_ID,
    hub_id: FABLE_5_2_HUB_ID,
  });
  for (const row of bannerViews) {
    expect(validProperties(studioEvents, 'surface_view', row.properties)).toBe(true);
  }

  // 2. Fable 5.2 hub Black Friday pill emits surface_view and shares entry_id with its click event.
  sent.length = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ModelHub
            id={FABLE_5_2_HUB_ID}
            onExplore={() => {}}
            onProvider={() => {}}
            onModel={() => {}}
            onUse={() => {}}
            onSettings={() => {}}
          />
        </I18nProvider>,
      );
    });

    const bfViews = sent.filter(
      row => row.event === 'surface_view' && row.properties.hook_id === 'model_hub_bf_pill',
    );
    expect(bfViews).toHaveLength(1);
    expect(bfViews[0].properties).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_header',
      element: 'banner',
      hook_id: 'model_hub_bf_pill',
      campaign_id: 'year_end_2026',
      hub_id: FABLE_5_2_HUB_ID,
      signed_in: true,
    });
    expect(typeof bfViews[0].properties.entry_id).toBe('string');
    expect(validProperties(studioEvents, 'surface_view', bfViews[0].properties)).toBe(true);

    const bfPill = container.querySelector<HTMLAnchorElement>('.om-hub-promo-pill')!;
    expect(bfPill).not.toBeNull();
    // The local service is unreachable here, so the click settles on its Pricing fallback before it reports.
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    await act(async () => {
      bfPill.addEventListener('click', event => event.preventDefault(), { once: true });
      bfPill.click();
    });

    const findBfClick = () => clicks().find(c => c.element === 'claim_offer' && c.hook_id === 'model_hub_bf_pill');
    await vi.waitFor(() => expect(findBfClick()).toBeDefined());
    const bfClick = findBfClick();
    expect(bfClick?.destination).toBe('landing_pricing');
    expect(bfClick?.entry_id).toBe(bfViews[0].properties.entry_id);
    expect(validProperties(studioEvents, 'ui_click', bfClick!)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('uses container queries for narrow-pane Fable banner layout, wrapping option pills, and top clearance', async () => {
  const onOpen = vi.fn();
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <FableCollectionSpotlight variant="banner" onOpen={onOpen} />
      </I18nProvider>,
    );
  });

  const host = container.querySelector<HTMLElement>('.om-fable-spotlight-host');
  const banner = host?.querySelector<HTMLElement>('.om-fable-spotlight');
  expect(host).not.toBeNull();
  expect(banner).not.toBeNull();

  const discoveryCss = readFileSync(path.resolve(__dirname, 'fableSpotlight.css'), 'utf8');
  expect(discoveryCss).toMatch(/\.om-fable-spotlight-host\s*\{[^}]*container:\s*fable-spotlight\s*\/\s*inline-size/s);
  expect(discoveryCss).toMatch(/@container fable-spotlight \(width < 680px\)/);
  expect(discoveryCss).not.toMatch(/@media\s*\(max-width:\s*760px\)\s*\{\s*\.om-fable-spotlight\b/);
  expect(discoveryCss).toMatch(/:root\[data-motion-ui\]\[data-motion-studio\]\s+\.om-fable-spotlight-cta[\s\S]*?white-space:\s*nowrap/);

  const superAgentCss = readFileSync(path.resolve(__dirname, '../super-agent/superAgent.css'), 'utf8');
  const narrow520Start = superAgentCss.indexOf('@container sa-stream (max-width: 520px)');
  const narrow460Start = superAgentCss.indexOf('@container sa-stream (max-width: 460px)');
  expect(narrow520Start).toBeGreaterThan(-1);
  expect(narrow460Start).toBeGreaterThan(narrow520Start);
  const narrow520Block = superAgentCss.slice(narrow520Start, narrow460Start);
  expect(narrow520Block).toMatch(/\.om-sa-composer-top-bar\s*\{[^}]*flex-wrap:\s*wrap/s);
  expect(narrow520Block).not.toMatch(/\.om-sa-composer-top-bar\s*\{[^}]*flex-wrap:\s*nowrap/s);
  expect(superAgentCss).toMatch(/@container sa-stream \(max-width: 640px\)[\s\S]*?\.om-sa-stream\[data-mode='game'\]\s+\.om-sa-mode-showcase/);
});

it('hides the BYOK API key entry in FableModelHubView when modelProviders is disabled and keeps it when enabled (OPEND-6658)', async () => {
  const onSettings = vi.fn();
  const onProvider = vi.fn();
  const renderHub = async () => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ModelHub
            id={FABLE_5_2_HUB_ID}
            onExplore={() => {}}
            onProvider={onProvider}
            onModel={() => {}}
            onUse={() => {}}
            onSettings={onSettings}
          />
        </I18nProvider>,
      );
    });
  };

  try {
    setCloudFeatureOverridesForTest({ modelProviders: false });

    // Signed out: hides BYOK link and avoids rendering an empty access-hint container.
    mockState.account = { state: 'signed-out', plan: undefined, billingUnavailable: false, consoleUrl: 'https://open-design.ai/cloud' };
    mockState.agents = [];
    mockState.providers = [];
    await renderHub();
    expect(container.querySelector('.om-fable-access-hint')).toBeNull();
    expect(container.textContent).not.toContain('Connect your own API key');

    // Signed in on Free plan: keeps View plans while hiding Connect your own API key.
    mockState.account = { state: 'signed-in', plan: 'free', billingUnavailable: false, consoleUrl: 'https://open-design.ai/cloud' };
    await renderHub();
    const gatedHint = container.querySelector<HTMLElement>('.om-fable-access-hint');
    expect(gatedHint).not.toBeNull();
    expect(gatedHint?.textContent).toContain('View plans');
    expect(gatedHint?.textContent).not.toContain('Connect your own API key');

    // Enabled: shows Connect your own API key again.
    setCloudFeatureOverridesForTest({ modelProviders: true });
    await renderHub();
    expect(container.querySelector('.om-fable-access-hint')?.textContent).toContain('Connect your own API key');
  } finally {
    setCloudFeatureOverridesForTest(null);
  }
});
