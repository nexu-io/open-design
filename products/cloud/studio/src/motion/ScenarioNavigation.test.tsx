// @vitest-environment happy-dom
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scenarioDefinitions, type ScenarioId } from '../../../shared/scenarios';
import { I18nProvider } from '../i18n/I18n';
import * as mediaThreads from '../composer/mediaThreads';
import { AppSidebar, type AppNavigationProps } from './AppSidebar';
import { selectMegaMenuRecentRuns } from './ScenarioMegaMenu';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';

vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account: null, refresh: vi.fn() }) }));
vi.mock('./githubRepository', async importOriginal => ({
  ...await importOriginal<typeof import('./githubRepository')>(),
  readRepositoryStars: vi.fn(async () => 4100),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement;

const noop = () => {};
const chromeValue: WorkspaceChrome = {
  openLibrary: noop,
  openSkills: noop,
  openSettings: noop,
  openAssets: noop,
  openHome: noop,
  registerEditor: noop,
  assetsOpen: false,
  hasProject: false,
  narrow: false,
  navigationCollapsed: false,
  projectNavigation: null,
  settingsOpen: false,
  workspace: { projects: [] } as unknown as WorkspaceChrome['workspace'],
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('openmotion.app-sidebar.studios-expanded', '1');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.includes('/motion-api/phase1/call') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (body?.arguments?.action === 'scenario' && body?.arguments?.scenario?.command === 'list') {
          return Response.json({
            runs: [
              {
                id: '11111111-1111-1111-1111-111111111111',
                scenarioId: 'black-friday',
                title: 'Holiday Tote Campaign',
                createdAt: 1000,
                updatedAt: 2000,
                archivedAt: null,
                revision: 2,
                activeStepId: 'product-images',
                poolCount: 3,
                doneSteps: 1,
                pendingJobs: 0,
              },
            ],
            nextOffset: null,
          });
        }
      }
      return Response.json({ models: [], status: { providers: [] } });
    }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  setCachedCloudDisklessMode(null);
  setCloudFeatureOverridesForTest(null);
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function baseProps(overrides: Partial<AppNavigationProps> = {}): AppNavigationProps {
  return {
    currentPage: 'explore',
    activeChatId: null,
    destination: null,
    specialty: null,
    motionActive: false,
    settings: null,
    trackingPage: 'explore',
    scenarioActive: null,
    onNewTask: vi.fn(),
    onOpenAgentStart: vi.fn(),
    onSelectChat: vi.fn(),
    onOpenPage: vi.fn(),
    onNavigate: vi.fn(),
    onChooseStudio: vi.fn(),
    onOpenScenario: vi.fn(),
    onOpenScenarioHub: vi.fn(),
    openSettings: vi.fn(),
    openAsset: vi.fn(),
    onCommunity: vi.fn(),
    onSkill: vi.fn(),
    ...overrides,
  };
}

async function renderNav(overrides: Partial<AppNavigationProps> = {}, workspaceOnly = false) {
  const props = baseProps(overrides);
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WorkspaceChromeContext.Provider value={chromeValue}>
          <div data-motion-studio="">
            <AppSidebar {...props} workspaceOnly={workspaceOnly} onCollapse={noop} />
          </div>
        </WorkspaceChromeContext.Provider>
      </I18nProvider>,
    );
  });
  return props;
}

function sidebarButton(label: string) {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    btn => btn.querySelector('.om-app-sidebar-item-label')?.textContent?.trim() === label,
  )!;
}

it.each([false, true])('uses the legacy Short Drama action until OpenTV is configured (workspace: %s)', async workspace => {
  setCachedCloudDisklessMode(true);
  const onOpenShortDrama = vi.fn();
  const onChooseStudio = vi.fn();
  await renderNav({ onOpenShortDrama, onChooseStudio }, workspace);
  await act(async () => sidebarButton('Film & Drama').click());
  expect(onOpenShortDrama).toHaveBeenCalledOnce();
  expect(onChooseStudio).not.toHaveBeenCalled();

  setCloudFeatureOverridesForTest({ opentvCloud: true });
  await renderNav({ onOpenShortDrama, onChooseStudio }, workspace);
  await act(async () => sidebarButton('Film & Drama').click());
  expect(onChooseStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'tv' }));
  expect(onOpenShortDrama).toHaveBeenCalledOnce();
});

it('selects only the current destination even when an old media fragment remains', async () => {
  const active: mediaThreads.MediaThread = {
    id: 'image-1', title: 'Media task', turns: [{ kind: 'image', scene: 'text-to-image', ids: ['job-1'] }],
  };
  vi.spyOn(mediaThreads, 'useMediaThreads');
  vi.mocked(mediaThreads.useMediaThreads, { partial: true }).mockReturnValue({ active, threads: [active], jobs: new Map() });
  const mediaLink = () => container.querySelector<HTMLAnchorElement>('a[href="/agent#media-image-1"]')!;

  await renderNav({ currentPage: 'agent' }, true);
  expect(mediaLink().getAttribute('aria-current')).toBe('page');
  expect(container.querySelector('.om-app-sidebar-new-task[aria-current="page"]')).toBeNull();
  await renderNav({ currentPage: 'agent', activeChatId: 'chat-1' }, true);
  expect(mediaLink().hasAttribute('aria-current')).toBe(false);
  await renderNav({ currentPage: 'explore' }, true);
  expect(mediaLink().hasAttribute('aria-current')).toBe(false);

  const previousUrl = location.href;
  try {
    history.replaceState(history.state, '', '/explore?embed=1&sidebar=0&hostChrome=1');
    await renderNav({ currentPage: 'agent' }, true);
    const link = container.querySelector<HTMLAnchorElement>('a[href$="#media-image-1"]')!;
    expect(link.getAttribute('href')).toBe('/agent?embed=1&sidebar=0&hostChrome=1#media-image-1');
  } finally {
    history.replaceState(history.state, '', previousUrl);
  }
});

it('selects only Film & Drama after leaving Motion Studio', async () => {
  const props = { currentPage: null, onOpenShortDrama: vi.fn() };
  await renderNav({ ...props, motionActive: true }, true);
  const shortDramaButtons = [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
    btn => btn.querySelector('.om-app-sidebar-item-label')?.textContent?.trim() === 'Film & Drama',
  );
  expect(shortDramaButtons).toHaveLength(1);
  expect(sidebarButton('Motion Studio').getAttribute('aria-current')).toBe('page');
  await renderNav({ ...props, shortDramaActive: true }, true);
  const selected = container.querySelectorAll('.om-app-sidebar-item[data-active="true"]');
  expect(selected).toHaveLength(1);
  expect(selected[0]).toBe(sidebarButton('Film & Drama'));
  expect(sidebarButton('Motion Studio').hasAttribute('aria-current')).toBe(false);
});

it('opens Super Agent creation modes and launches game creation from the navigation spotlight', async () => {
  const props = await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Create · Features"]')!;
  await act(async () => trigger.click());
  const menu = document.querySelector('.om-creative-menu-agent')!;
  const cards = [...menu.querySelectorAll<HTMLButtonElement>('.om-scene-tile')];
  const more = [...menu.querySelectorAll<HTMLButtonElement>('.om-agent-nav-list button')];
  expect(cards.map(card => card.querySelector('strong')?.textContent)).toEqual(['Build a game', 'Generate image', 'Generate video', 'Create audio']);
  expect(cards[0].querySelector('[data-nav-badge="NEW"]')?.textContent).toBe('NEW');
  expect(more.map(row => row.textContent)).toEqual(['Coding', 'Cinema Video', 'Create slides', 'Build a website']);
  await act(async () => cards[2].click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('motion');
  await act(async () => trigger.click());
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.om-creative-menu-agent .om-scene-tile')[1].click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('image');

  await act(async () => trigger.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.om-agent-nav-list button')!.click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('coding');

  await act(async () => trigger.click());
  const spotlight = document.querySelector<HTMLButtonElement>('.om-creative-menu-agent .om-audio-menu-spotlight')!;
  expect(spotlight.querySelector('[data-nav-badge="NEW"]')?.textContent).toBe('NEW');
  expect(spotlight.querySelector('strong')?.textContent).toBe('Build a minigame in minutes');
  await act(async () => spotlight.click());
  expect(props.onOpenAgentStart).toHaveBeenLastCalledWith('game');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

const SIDEBAR_STUDIOS_EN = ['Marketing & Ads', 'Film & Drama', 'Motion Studio', 'Game Studio'];

it('keeps Workflows and Design Studio out of the Studios list while exposing Marketing & Ads (ads)', async () => {
  await renderNav();
  expect(sidebarButton('Workflows')).toBeUndefined();
  expect(sidebarButton('Marketing & Ads')).toBeTruthy();
  expect(sidebarButton('Design Studio')).toBeUndefined();
});

it('highlights Marketing & Ads (ads) in the sidebar on scenario hub and active scenario routes', async () => {
  await renderNav({ currentPage: null, scenarioActive: 'hub' });
  expect(sidebarButton('Marketing & Ads')?.getAttribute('aria-current')).toBe('page');

  await renderNav({ currentPage: null, scenarioActive: 'ai-influencer' as ScenarioId });
  expect(sidebarButton('Marketing & Ads')?.getAttribute('aria-current')).toBe('page');
});

it('lists the four active cloud studios in the collapsed Studios flyout without deprecated studios, Workflows, or Design Studio', async () => {
  localStorage.setItem('openmotion.app-sidebar.studios-expanded', '0');
  const props = await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Studios · More Studio"]')!;
  await act(async () => trigger.click());
  const flyout = document.querySelector<HTMLElement>('.om-sidebar-studios-flyout')!;
  expect(flyout).not.toBeNull();
  const buttons = [...flyout.querySelectorAll<HTMLButtonElement>('button')];
  for (const hidden of ['Workflows', 'Design Studio', 'Cinema Studio', 'Shorts Studio', 'Explainer Studio', '3D']) {
    expect(buttons.find(btn => btn.textContent?.includes(hidden)), hidden).toBeUndefined();
  }
  expect(sidebarButton('3D')).toBeUndefined();
  for (const studio of SIDEBAR_STUDIOS_EN) {
    expect(buttons.find(btn => btn.textContent?.includes(studio)), studio).toBeTruthy();
  }
  const flyoutMotion = buttons.find(btn => btn.textContent?.includes('Motion Studio'))!;
  expect(flyoutMotion.querySelector('[data-nav-badge]')).toBeNull();
  await act(async () => flyoutMotion.click());
  expect(props.onChooseStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'motion' }));
});

it('deduplicates recent runs per sub-workflow and caps the mega-menu recent strip to 3 items with overflow count', () => {
  const mk = (id: string, scenarioId: ScenarioId, title: string, updatedAt: number, archivedAt: number | null = null) => ({
    id,
    scenarioId,
    title,
    createdAt: updatedAt - 1000,
    updatedAt,
    archivedAt,
    revision: 1,
    activeStepId: 'brief',
    poolCount: 0,
    doneSteps: 0,
    pendingJobs: 0,
  });

  const { visible, hiddenCount } = selectMegaMenuRecentRuns([
    mk('r1', 'black-friday', 'Black Friday Latest', 5000),
    mk('r2', 'black-friday', 'Black Friday Older Duplicate', 4500),
    mk('r3', 'motion-full-chain', 'Motion Film Draft', 4000),
    mk('r4', 'design-full-chain', 'Landing Page Draft', 3500),
    mk('r5', 'ai-influencer', 'Creator Episode', 3000),
    mk('r6', 'gemini-4-neon', 'Archived Neon', 2500, 2600),
  ]);

  expect(visible.map(r => r.id)).toEqual(['r1', 'r3', 'r4']);
  expect(hiddenCount).toBe(2);
});

it('lists the active cloud studios in order: Marketing & Ads, Film & Drama, Motion, Game without deprecated entries', async () => {
  await renderNav();
  const labels = [...container.querySelectorAll<HTMLElement>('.om-app-sidebar-sublist .om-app-sidebar-item-label')].map(el => el.textContent?.trim());
  expect(labels).toEqual(SIDEBAR_STUDIOS_EN);
  expect(labels).not.toContain('Design Studio');
  expect(sidebarButton('3D')).toBeUndefined();
});

it('localizes workspace studios without duplicate media shortcuts in the sidebar', async () => {
  for (const [locale, expectedStudios] of [
    ['en', ['Marketing & Ads', 'Film & Drama', 'Motion Studio', 'Design Studio', 'Game Studio']],
    ['zh-CN', ['营销广告', '影视漫剧', '视频工作室', '设计工作室', '游戏工作室']],
  ] as const) {
    await act(async () => {
      root!.render(
        <I18nProvider key={`workspace-${locale}`} initialLocale={locale}>
          <WorkspaceChromeContext.Provider value={chromeValue}>
            <AppSidebar {...baseProps({ onOpenShortDrama: vi.fn() })} workspaceOnly onCollapse={noop} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    const sections = [...container.querySelectorAll<HTMLElement>('.om-app-sidebar-section[role="group"]')];
    expect(sections, locale).toHaveLength(1);
    const filmBadge = sections[0].querySelector('[data-studio="tv"] [data-nav-badge="NEW"]')!;
    const odiBadge = container.querySelector('.om-app-sidebar-odi [data-nav-badge="NEW"]')!;
    expect(filmBadge.className).toBe(odiBadge.className);
    expect(filmBadge.getAttribute('data-size')).toBe(odiBadge.getAttribute('data-size'));
    expect(filmBadge.hasAttribute('data-entrance')).toBe(false);
    const studiosLabels = [...sections[0].querySelectorAll<HTMLElement>('.om-app-sidebar-item-label')].map(el => el.textContent?.trim());
    expect(studiosLabels, locale).toEqual([...expectedStudios]);
    expect(container.querySelector('.om-app-sidebar-nav [data-modality]'), locale).toBeNull();
    expect(container.querySelector('.om-app-sidebar-nav + .om-app-sidebar-tasks'), locale).not.toBeNull();
    expect(
      [...sections[0].querySelectorAll('[data-nav-badge]')].map(node => [node.closest('[data-studio]')?.getAttribute('data-studio'), node.textContent]),
      locale,
    ).toEqual([['tv', 'NEW']]);
  }
});

it('localizes the sidebar studios including OpenAds and never lists Design Studio across all 11 supported locales', async () => {
  const locales = ['zh-CN', 'en', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr'] as const;
  for (const locale of locales) {
    await act(async () => {
      root!.render(
        <I18nProvider key={locale} initialLocale={locale}>
          <WorkspaceChromeContext.Provider value={chromeValue}>
            <AppSidebar {...baseProps()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    const labels = [...container.querySelectorAll<HTMLElement>('.om-app-sidebar-sublist .om-app-sidebar-item-label')].map(el => el.textContent?.trim());
    expect(labels, locale).toHaveLength(4);
    expect(labels, locale).not.toContain('Design Studio');
    if (locale === 'zh-CN') {
      expect(labels).toEqual(['营销广告', '影视漫剧', '视频工作室', '游戏工作室']);
    }
    if (locale === 'en') expect(labels).toEqual(SIDEBAR_STUDIOS_EN);
  }
});

it('announces controlled flyout panels and moves/restores keyboard focus on open and Escape', async () => {
  await renderNav();
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Create · Features"]')!;
  expect(trigger.getAttribute('aria-controls')).toBeNull();
  trigger.focus();

  // detail === 0 models keyboard activation (Enter/Space) on a native button.
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  const panel = document.getElementById('om-sidebar-flyout-agent')!;
  expect(panel).not.toBeNull();
  expect(trigger.getAttribute('aria-controls')).toBe('om-sidebar-flyout-agent');
  expect(panel.contains(document.activeElement)).toBe(true);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  expect(document.getElementById('om-sidebar-flyout-workflows')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
