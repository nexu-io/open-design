import { ExploreYearEndArcadeHero } from './ExploreYearEndArcadeHero';
// @vitest-environment happy-dom
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import {
  BLACK_FRIDAY_HERO_STARTS_AT,
  YEAR_END_HERO_ENDS_AT,
  YEAR_END_HERO_PREVIEW_KEY,
  YEAR_END_HERO_STARTS_AT,
  useExploreCampaign,
} from './campaignAttribution';

vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./trackingV2', async () => {
  const actual = await vi.importActual<typeof import('./trackingV2')>('./trackingV2');
  return {
    ...actual,
    trackV2ElementClicked: vi.fn(() => 'queued'),
    trackV2ElementViewed: vi.fn(() => 'queued'),
  };
});
vi.mock('./useMediaCatalog', () => ({
  useMediaCatalog: () => ({ catalog: { models: [], status: { providers: [] } }, failed: false, retry: () => {} }),
}));
vi.mock('./ExploreTemplates', () => ({
  ExploreActionLabel: () => null,
  ExploreTemplateCard: () => null,
  TemplatePromptAction: () => null,
  useExploreTemplates: () => ({ pages: [], loading: false, error: null, retry: () => {} }),
  useExploreTemplateShelf: () => ({ items: [], categories: [], industries: [], collection: null, loading: false, error: null, retry: () => {} }),
}));
vi.mock('../design/scenes/ExploreDesignSection', () => ({ ExploreDesignSection: () => null }));

import { trackMotion } from './tracking';
import { trackV2ElementClicked } from './trackingV2';
import { ExploreBlackFridaySpotlight } from './ExploreBlackFridaySpotlight';
import { ExploreSeedanceBanner } from './ExploreStories';
import { ExploreStudios } from './ExploreStudios';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const chrome: WorkspaceChrome = {
  openModelSettings: vi.fn(),
  openProviderSettings: vi.fn(),
  openAccountSettings: vi.fn(),
  openSubscriptionSettings: vi.fn(),
  openLibrary: vi.fn(),
  openSkills: vi.fn(),
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // Home's shelves and news load catalogs; keep them offline (they fall back to their bundled data).
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
  window.history.replaceState(null, '', '/explore');
  try { localStorage.removeItem(YEAR_END_HERO_PREVIEW_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem('opengame.explore.floating-prompt.dismissed'); } catch { /* ignore */ }
  vi.mocked(trackMotion).mockClear();
  vi.mocked(trackV2ElementClicked).mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  setCloudFeatureOverridesForTest(null);
  act(() => root.unmount());
  container.remove();
  window.history.replaceState(null, '', '/explore');
  try { localStorage.removeItem(YEAR_END_HERO_PREVIEW_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem('opengame.explore.floating-prompt.dismissed'); } catch { /* ignore */ }
  vi.mocked(trackMotion).mockClear();
  vi.mocked(trackV2ElementClicked).mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderExplore(
  onModelHub = vi.fn(),
  onBuildGameInSuperAgent = vi.fn(),
  onOpenGameStudio = vi.fn(),
  medium: 'video' | null = null,
) {
  function ExploreTestPage() {
    const filters = { community: null, medium };
    const campaign = useExploreCampaign(filters);
    return <I18nProvider initialLocale="zh-CN">
      <WorkspaceChromeContext.Provider value={chrome}>
        <ExploreStudios
          active
          campaign={campaign}
          filters={filters}
          onNavigate={vi.fn()}
          onChooseStudio={vi.fn()}
          onSelectDesignScene={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionEditor={vi.fn()}
          motionEditorDisabled={false}
          onSkill={vi.fn()}
          onOpenBlackFriday={vi.fn()}
          onModel={vi.fn()}
          onModelHub={onModelHub}
          onCreators={vi.fn()}
          onMcp={vi.fn()}
          onStartScenario={vi.fn()}
          onOpenGameStudio={onOpenGameStudio}
          onBuildGameInSuperAgent={onBuildGameInSuperAgent}
        />
      </WorkspaceChromeContext.Provider>
    </I18nProvider>;
  }
  act(() => root.render(<ExploreTestPage />));
  return { onModelHub, onBuildGameInSuperAgent, onOpenGameStudio };
}

/** Home lazy-loads its landing; wait for it (real timeouts, only Date and intervals are faked). */
async function waitForHome() {
  for (let attempt = 0; attempt < 200 && !container.querySelector('.om-home-landing'); attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
  expect(container.querySelector('.om-home-landing')).not.toBeNull();
}
const heroRow = () => container.querySelector<HTMLElement>('.om-home-row-hero');

it.each([false, true])('gates the video collection for TV in Explore (enabled: %s)', enabled => {
  setCloudFeatureOverridesForTest({ opentvCloud: enabled });
  renderExplore(undefined, undefined, undefined, 'video');
  expect(Boolean(container.querySelector('.om-studio-collection[data-studio="tv"]'))).toBe(enabled);
});

it('keeps Explore navigation usable while a recommendation shelf retries in Chinese', async () => {
  const shelf = vi.spyOn(await import('./MotionTemplateShelf'), 'MotionTemplateShelf');
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    shelf.mockImplementation(() => { throw new Error('shelf'); });
    const { onModelHub } = renderExplore();
    await waitForHome();
    const retry = container.querySelector<HTMLButtonElement>('.om-home-templates [role="alert"] button')!;
    expect(retry.textContent).toBe('重试');
    const model = container.querySelector<HTMLButtonElement>('.om-home-model[data-hub="seedance-2-5"]')!;
    act(() => model.click());
    expect(onModelHub).toHaveBeenCalled();
    shelf.mockImplementation(() => <span>Recovered shelf</span>);
    await act(async () => retry.click());
    expect(container.textContent).toContain('Recovered shelf');
    expect(model.isConnected).toBe(true);
  } finally {
    shelf.mockRestore();
    errors.mockRestore();
  }
});

it('keeps home without any campaign hero before 2026-11-25 20:00 +08:00', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(BLACK_FRIDAY_HERO_STARTS_AT - 1000);
  renderExplore();
  await waitForHome();

  expect(container.querySelector('[data-bf-hero]')).toBeNull();
  expect(container.querySelector('[data-bf-spotlight]')).toBeNull();
  expect(heroRow()?.hasAttribute('data-campaign')).toBe(false);
  expect([...(heroRow()?.children ?? [])].map(node => node.className)).toEqual([expect.stringContaining('om-home-agent')]);
});

it('keeps home without the retired Black Friday hero or grid card before 2026-12-10 17:00 +08:00', async () => {
  expect(YEAR_END_HERO_STARTS_AT).toBe(Date.parse('2026-12-10T17:00:00+08:00'));
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(YEAR_END_HERO_STARTS_AT - 60_000);
  const { onModelHub } = renderExplore();
  await waitForHome();

  expect(heroRow()?.hasAttribute('data-campaign')).toBe(false);
  expect(heroRow()?.querySelector('.om-home-campaign [data-bf-hero]')).toBeNull();
  expect(heroRow()?.querySelector('.om-home-agent')).not.toBeNull();
  expect(container.querySelector('[data-arcade-hero="yearend-purple"]')).toBeNull();
  expect(container.querySelector<HTMLElement>('.om-home-grid-campaign')).toBeNull();

  const seedanceCard = container.querySelector<HTMLButtonElement>('.om-home-model[data-hub="seedance-2-5"]')!;
  const gptImageCard = container.querySelector<HTMLButtonElement>('.om-home-model[data-hub="gpt-image-2-6"]')!;
  act(() => seedanceCard.click());
  act(() => gptImageCard.click());
  expect(onModelHub).toHaveBeenNthCalledWith(1, 'seedance-2-5');
  expect(onModelHub).toHaveBeenNthCalledWith(2, 'gpt-image-2-6');
});

it('starts with models in the Year-End preview via ?preview=yearend-hero', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(YEAR_END_HERO_STARTS_AT - 6 * 3600_000);
  window.history.replaceState(null, '', '/explore?preview=yearend-hero');
  renderExplore();
  await waitForHome();

  expect(container.querySelector('[data-arcade-hero="yearend-purple"]')).toBeNull();
  expect(container.querySelector('.om-home-landing > :first-child')?.classList.contains('om-home-row-studios-section')).toBe(true);
  expect(container.querySelector('[data-bf-spotlight]')).not.toBeNull();
  expect(heroRow()).toBeNull();
  const yearEndGridCard = container.querySelector<HTMLElement>('.om-home-grid-campaign');
  expect(yearEndGridCard?.getAttribute('data-campaign-theme')).toBe('year-end');
  expect(yearEndGridCard?.textContent).toContain('YEAR-END');
  expect(yearEndGridCard?.textContent).toContain('UP TO 60% OFF');
  expect(yearEndGridCard?.textContent).toContain('领取年终 4 折');
  const yearEndGridCta = yearEndGridCard?.querySelector<HTMLAnchorElement>('.om-home-grid-campaign-cta');
  expect(yearEndGridCta?.href).toContain('od_campaign_id=year_end_2026');
});

it('starts with models during the Year-End campaign and restores the regular layout on expiry', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(YEAR_END_HERO_ENDS_AT - 1000);
  renderExplore();
  await waitForHome();

  expect(container.querySelector('[data-arcade-hero="yearend-purple"]')).toBeNull();
  expect(container.querySelector('.om-home-landing > :first-child')?.classList.contains('om-home-row-studios-section')).toBe(true);
  expect(container.querySelector('[data-bf-spotlight]')).not.toBeNull();
  expect(heroRow()).toBeNull();
  const yearEndGridCard = container.querySelector<HTMLElement>('.om-home-grid-campaign');
  expect(yearEndGridCard?.getAttribute('data-campaign-theme')).toBe('year-end');
  expect(yearEndGridCard?.textContent).toContain('YEAR-END');
  expect(yearEndGridCard?.textContent).toContain('UP TO 60% OFF');
  expect(yearEndGridCard?.textContent).toContain('领取年终 4 折');
  const yearEndGridCta = yearEndGridCard?.querySelector<HTMLAnchorElement>('.om-home-grid-campaign-cta');
  expect(yearEndGridCta?.href).toContain('od_campaign_id=year_end_2026');

  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(container.querySelector('[data-bf-hero]')).toBeNull();
  expect(container.querySelector('[data-bf-spotlight]')).toBeNull();
  expect(heroRow()?.hasAttribute('data-campaign')).toBe(false);
  expect(heroRow()?.querySelector('.om-home-agent')).not.toBeNull();
});

function renderArcadeHero() {
  const onBuildGameInSuperAgent = vi.fn();
  const onOpenGameStudio = vi.fn();
  act(() => root.render(
    <I18nProvider initialLocale="zh-CN">
      <WorkspaceChromeContext.Provider value={chrome}>
        <main className="om-explore">
          <ExploreYearEndArcadeHero active onStartGame={onBuildGameInSuperAgent} onOpenGameStudio={onOpenGameStudio} />
        </main>
      </WorkspaceChromeContext.Provider>
    </I18nProvider>
  ));
  return { onBuildGameInSuperAgent, onOpenGameStudio };
}

it('cycles Year-End perk headlines on CRT click and hands off non-empty prompts to Game Super Agent', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(YEAR_END_HERO_STARTS_AT);
  const { onBuildGameInSuperAgent } = renderArcadeHero();

  const hero = container.querySelector<HTMLElement>('[data-arcade-hero="yearend-purple"]')!;
  const crtScreen = hero.querySelector<HTMLElement>('[role="button"][tabindex="0"]')!;
  expect(hero.getAttribute('data-playing')).toBe('true');
  expect(hero.textContent).toContain('YEAR END');
  expect(hero.textContent).toContain('60% OFF');

  act(() => crtScreen.click());
  if (!hero.textContent?.includes('生成图片')) {
    act(() => crtScreen.click());
  }
  expect(hero.textContent).toContain('Nano Banana 3 生成图片');
  act(() => crtScreen.click());
  expect(hero.textContent).toContain('PLAY & REMIX');
  act(() => crtScreen.click());
  expect(hero.textContent).toContain('Go 低至 $7/月，Pro / Max / Ultra 低至 4 折 · 全工作室通用');

  const input = hero.querySelector<HTMLInputElement>('input[type="text"]')!;
  const form = hero.querySelector<HTMLFormElement>('form')!;
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '像素横版闯关');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(onBuildGameInSuperAgent).toHaveBeenCalledWith('像素横版闯关');
});

it('keeps empty or whitespace Year-End Hero submit on Explore, focuses input, and reveals lightweight starter idea chips with a Game Studio link', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(YEAR_END_HERO_STARTS_AT);
  const { onBuildGameInSuperAgent, onOpenGameStudio } = renderArcadeHero();

  const input = container.querySelector<HTMLInputElement>('[data-arcade-hero="yearend-purple"] input[type="text"]')!;
  const form = container.querySelector<HTMLFormElement>('[data-arcade-hero="yearend-purple"] form')!;
  expect(input).not.toBeNull();
  expect(container.querySelector('[data-hero-ideas-popover="true"]')).toBeNull();

  act(() => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(onBuildGameInSuperAgent).not.toHaveBeenCalled();
  expect(onOpenGameStudio).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
  expect(container.querySelector('[data-hero-ideas-popover="true"]')).not.toBeNull();

  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(container.querySelector('[data-hero-ideas-popover="true"]')).toBeNull();
  expect(document.activeElement).toBe(input);

  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '   ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(input.value).toBe('');
  expect(container.querySelector('[data-hero-ideas-popover="true"]')).not.toBeNull();

  const platformerChip = container.querySelector<HTMLButtonElement>('[data-hero-idea="pixel-platformer"]')!;
  act(() => { platformerChip.focus(); platformerChip.click(); });
  expect(container.querySelector('[data-hero-ideas-popover="true"]')).not.toBeNull();
  expect(input.value).toContain('像素');
  expect(document.activeElement).toBe(input);
  act(() => container.querySelector<HTMLButtonElement>('[data-hero-idea="garden-td"]')!.click());
  expect(input.value).toContain('花园塔防');
  expect(input.value).not.toContain('像素');
  expect(container.querySelector('[data-hero-ideas-studio]')).not.toBeNull();
  expect(onBuildGameInSuperAgent).not.toHaveBeenCalled();
  expect(onOpenGameStudio).not.toHaveBeenCalled();

  const edited = input.value + '，加入双人模式';
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, edited);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.querySelector('[data-hero-ideas-popover]')).toBeNull();
  act(() => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(onBuildGameInSuperAgent).toHaveBeenCalledTimes(1);
  expect(onBuildGameInSuperAgent).toHaveBeenCalledWith(edited);
  expect(input.value).toBe('');

  act(() => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  const studioLink = container.querySelector<HTMLButtonElement>('[data-hero-ideas-studio="true"]')!;
  act(() => studioLink.click());
  expect(container.querySelector('[data-hero-ideas-popover="true"]')).toBeNull();
  expect(onOpenGameStudio).toHaveBeenCalledTimes(1);

  act(() => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  const surpriseChip = container.querySelector<HTMLButtonElement>('[data-hero-idea="surprise"]')!;
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.7);
  try {
    act(() => { surpriseChip.focus(); surpriseChip.click(); });
    const firstIdea = input.value;
    expect(firstIdea).toContain('咖啡馆');
    expect(container.querySelector('[data-hero-idea="surprise"]')).toBe(surpriseChip);
    act(() => surpriseChip.click());
    expect(input.value).not.toBe(firstIdea);
  } finally {
    random.mockRestore();
  }
  expect(onBuildGameInSuperAgent).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(input);
  expect(container.querySelector('[data-hero-ideas-popover]')).not.toBeNull();
  const draft = input.value;
  act(() => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
  expect(container.querySelector('[data-hero-ideas-popover]')).toBeNull();
  expect(input.value).toBe(draft);
});

it('renders the Hot Games Bento rail without idle animation loops and opens Game Studio on card click', () => {
  const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const onOpenGame = vi.fn();
  try {
    act(() => root.render(
      <I18nProvider initialLocale="en">
        <ExploreBlackFridaySpotlight
          active
          onNavigate={vi.fn()}
          onOpenMotionEditor={vi.fn()}
          motionEditorDisabled={false}
          onOpenBlackFriday={vi.fn()}
          onModelHub={vi.fn()}
          onOpenGame={onOpenGame}
        />
      </I18nProvider>,
    ));

    expect(rafSpy).not.toHaveBeenCalled();
    const firstCard = container.querySelector<HTMLButtonElement>('[data-bf-spotlight] [data-scene="plants-vs-zombies"]')!;
    expect(firstCard).not.toBeNull();
    act(() => firstCard.click());
    expect(onOpenGame).toHaveBeenCalledWith('plants-vs-zombies');
  } finally {
    rafSpy.mockRestore();
  }
});

it('keeps a game preview open during sibling carousel scrolling and dismisses it when its own rail moves', () => {
  vi.useFakeTimers();
  act(() => root.render(
    <I18nProvider initialLocale="en">
      <ExploreBlackFridaySpotlight active onOpenGame={vi.fn()} />
      <div className="om-fable-marquee-scroller" />
    </I18nProvider>,
  ));
  const card = container.querySelector<HTMLButtonElement>('[data-scene="gold-miner"]')!;
  const rail = container.querySelector('.om-editorial-rail-scroller')!;
  const sibling = container.querySelector('.om-fable-marquee-scroller')!;
  vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(240, 320, 180, 105));
  const preview = () => document.body.querySelector('.om-editorial-hover-card');
  const enter = () => act(() => {
    card.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
  });
  const advance = () => act(() => { vi.advanceTimersByTime(100); });
  const scroll = (target: Element) => act(() => { target.dispatchEvent(new Event('scroll')); });

  enter();
  scroll(sibling);
  advance();
  const opened = preview();
  expect(opened).not.toBeNull();
  scroll(sibling);
  expect(preview()).toBe(opened);
  scroll(rail);
  expect(preview()).toBeNull();
  enter();
  advance();
  expect(preview()).not.toBeNull();
  scroll(container);
  expect(preview()).toBeNull();

  enter();
  scroll(rail);
  advance();
  expect(preview()).toBeNull();
});

it('keeps the poster visible instead of revealing a failed or JSON hover-preview iframe', async () => {
  vi.useFakeTimers();
  const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
    cb(0);
    return 1;
  });
  try {
    act(() => root.render(
      <I18nProvider initialLocale="zh-CN">
        <ExploreBlackFridaySpotlight active onOpenGame={vi.fn()} />
      </I18nProvider>,
    ));

    const firstCard = container.querySelector<HTMLButtonElement>('[data-bf-spotlight] [data-scene="plants-vs-zombies"]')!;
    vi.spyOn(firstCard, 'getBoundingClientRect').mockReturnValue({
      left: 20, top: 420, width: 320, height: 196, right: 340, bottom: 616, x: 20, y: 420, toJSON: () => ({}),
    });

    act(() => {
      firstCard.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(340);
    });

    const hoverCard = document.body.querySelector<HTMLElement>('.om-editorial-hover-card')!;
    expect(hoverCard).not.toBeNull();
    expect(hoverCard.getAttribute('data-live')).toBe('false');

    const iframe = hoverCard.querySelector<HTMLIFrameElement>('iframe.om-editorial-hover-frame')!;
    expect(iframe).not.toBeNull();
    const src = iframe.getAttribute('src') ?? '';
    expect(src).toContain('/motion-api/games/plants-vs-zombies/play/index.html');
    expect(src).toContain('gameStartup=1');
    expect(src).toContain('audioBridge=1');
    expect(src).toContain('omMuted=1');

    // Simulate a 503 template-fetch error stub posting opengame:startup='failed' right as iframe load fires.
    act(() => {
      iframe.dispatchEvent(new Event('load'));
      window.dispatchEvent(new MessageEvent('message', {
        source: iframe.contentWindow,
        data: { type: 'opengame:startup', state: 'failed' },
      }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(hoverCard.getAttribute('data-live')).toBe('false');
    expect(hoverCard.querySelector('iframe.om-editorial-hover-frame')).toBeNull();
    expect(hoverCard.querySelector('img.om-editorial-hover-poster')).not.toBeNull();
  } finally {
    rafSpy.mockRestore();
  }
});

it('reveals the hover-preview iframe once HTML loads cleanly and respects Cocos loading/ready states', async () => {
  vi.useFakeTimers();
  const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
    cb(0);
    return 1;
  });
  try {
    act(() => root.render(
      <I18nProvider initialLocale="en">
        <ExploreBlackFridaySpotlight active onOpenGame={vi.fn()} />
      </I18nProvider>,
    ));

    const goldMinerCard = container.querySelector<HTMLButtonElement>('[data-bf-spotlight] [data-scene="gold-miner"]')!;
    vi.spyOn(goldMinerCard, 'getBoundingClientRect').mockReturnValue({
      left: 360, top: 420, width: 200, height: 120, right: 560, bottom: 540, x: 360, y: 420, toJSON: () => ({}),
    });

    act(() => {
      goldMinerCard.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(340);
    });

    const hoverCard = document.body.querySelector<HTMLElement>('.om-editorial-hover-card')!;
    const iframe = hoverCard.querySelector<HTMLIFrameElement>('iframe.om-editorial-hover-frame')!;
    expect(iframe).not.toBeNull();

    // Cocos reports loading before scene mount: stay on poster even after native load.
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframe.contentWindow,
        data: { type: 'opengame:startup', state: 'loading' },
      }));
      iframe.dispatchEvent(new Event('load'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(hoverCard.getAttribute('data-live')).toBe('false');

    // Once Cocos reports ready, fade in the live preview.
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        source: iframe.contentWindow,
        data: { type: 'opengame:startup', state: 'ready' },
      }));
    });
    expect(hoverCard.getAttribute('data-live')).toBe('true');
  } finally {
    rafSpy.mockRestore();
  }
});

it('falls back to poster when a same-origin hover-preview iframe loads a non-HTML JSON error document', async () => {
  vi.useFakeTimers();
  const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
    cb(0);
    return 1;
  });
  try {
    act(() => root.render(
      <I18nProvider initialLocale="zh-CN">
        <ExploreBlackFridaySpotlight active onOpenGame={vi.fn()} />
      </I18nProvider>,
    ));

    const firstCard = container.querySelector<HTMLButtonElement>('[data-bf-spotlight] [data-scene="plants-vs-zombies"]')!;
    vi.spyOn(firstCard, 'getBoundingClientRect').mockReturnValue({
      left: 20, top: 420, width: 320, height: 196, right: 340, bottom: 616, x: 20, y: 420, toJSON: () => ({}),
    });

    act(() => {
      firstCard.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(340);
    });

    const hoverCard = document.body.querySelector<HTMLElement>('.om-editorial-hover-card')!;
    const iframe = hoverCard.querySelector<HTMLIFrameElement>('iframe.om-editorial-hover-frame')!;
    expect(iframe).not.toBeNull();

    Object.defineProperty(iframe, 'contentDocument', {
      configurable: true,
      value: { contentType: 'application/json' },
    });

    act(() => {
      iframe.dispatchEvent(new Event('load'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(hoverCard.getAttribute('data-live')).toBe('false');
    expect(hoverCard.querySelector('iframe.om-editorial-hover-frame')).toBeNull();
  } finally {
    rafSpy.mockRestore();
  }
});

it('restores focus to hero prompt when non-input floating dock controls own focus on scroll-back and reports dock dismissal analytics', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(YEAR_END_HERO_STARTS_AT);
  const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
  try {
  renderArcadeHero();

  const hero = container.querySelector<HTMLElement>('[data-arcade-hero="yearend-purple"]')!;
  const heroInput = hero.querySelector<HTMLInputElement>('input[type="text"]')!;
  const heroPromptWrap = heroInput.closest('form')?.parentElement as HTMLElement;
  const scrollRoot = hero.closest<HTMLElement>('.om-explore');
  expect(heroPromptWrap).not.toBeNull();
  expect(hero.getAttribute('data-ui')).toBe('visible');

  if (scrollRoot) {
    vi.spyOn(scrollRoot, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 1280,
      height: 800,
      right: 1280,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  }
  const dispatchScroll = () => (scrollRoot ?? window).dispatchEvent(new Event('scroll'));

  let promptBottom = -40;
  vi.spyOn(heroPromptWrap, 'getBoundingClientRect').mockImplementation(() => ({
    left: 0,
    top: promptBottom - 48,
    width: 640,
    height: 48,
    right: 640,
    bottom: promptBottom,
    x: 0,
    y: promptBottom - 48,
    toJSON: () => ({}),
  }));

  // Scroll past hero so the floating prompt dock becomes visible.
  act(() => {
    dispatchScroll();
  });
  const dock = document.querySelector<HTMLElement>('[data-explore-floating-prompt="true"]')!;
  expect(dock).not.toBeNull();
  expect(dock.getAttribute('data-visible')).toBe('true');

  // Focus the non-input dismiss button inside the floating dock, then scroll back to the hero.
  const dismissBtn = dock.querySelector<HTMLButtonElement>('[data-floating-prompt-dismiss="true"]')!;
  expect(dismissBtn).not.toBeNull();
  act(() => {
    dismissBtn.focus();
  });
  expect(document.activeElement).toBe(dismissBtn);

  promptBottom = 160;
  act(() => {
    // Simulate inert clearing activeElement before the visibility effect runs.
    dock.setAttribute('inert', '');
    dismissBtn.blur();
    dispatchScroll();
  });
  expect(dock.getAttribute('data-visible')).toBe('false');
  expect(document.activeElement).toBe(heroInput);

  // Scroll back out and dismiss the dock; verify both v2 and campaign ui_click analytics fire.
  promptBottom = -40;
  act(() => {
    dispatchScroll();
  });
  expect(dock.getAttribute('data-visible')).toBe('true');

  vi.mocked(trackMotion).mockClear();
  vi.mocked(trackV2ElementClicked).mockClear();
  act(() => {
    dismissBtn.click();
  });
  expect(dock.getAttribute('data-visible')).toBe('false');
  expect(trackV2ElementClicked).toHaveBeenCalledWith(expect.objectContaining({
    page: 'explore',
    area: 'hero',
    element: 'dismiss',
    hook_id: 'campaign_cta',
    entry_id: expect.any(String),
  }));
  expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({
    page_name: 'explore',
    area: 'campaign_banner',
    element: 'close_banner',
    hook_id: 'explore_bf_hero',
    campaign_id: 'year_end_2026',
    entry_id: expect.any(String),
  }));
  } finally {
    matchMediaSpy.mockRestore();
  }
});

it('renders the Skills shelf below Templates on Explore Home and emits 2.0 tracking on card, submit, and view-all clicks', async () => {
  await renderExplore();
  const headings = [...container.querySelectorAll('h2')].map(node => node.textContent?.trim());
  const skillsHeading = [...container.querySelectorAll('h2')].find(node => node.textContent?.trim() === 'Skills');
  expect(skillsHeading, `expected Skills heading in ${JSON.stringify(headings)}`).toBeTruthy();
  const skillsSection = skillsHeading!.closest('section')!;
  expect(skillsSection).toBeTruthy();

  vi.mocked(trackV2ElementClicked).mockClear();
  const firstCard = skillsSection.querySelector<HTMLButtonElement>('button[data-skill-id]');
  expect(firstCard).toBeTruthy();
  act(() => { firstCard!.click(); });
  expect(trackV2ElementClicked).toHaveBeenCalledWith(
    expect.objectContaining({ page: 'explore', area: 'explore_feed', element: 'open_detail', position: 1 }),
    { studio: 'motion', workType: 'motion' },
  );

  const submitLink = skillsSection.querySelector<HTMLAnchorElement>('a[href*="CONTRIBUTING.md"]');
  expect(submitLink).toBeTruthy();
  submitLink!.addEventListener('click', event => event.preventDefault(), { once: true });
  act(() => { submitLink!.click(); });
  expect(trackV2ElementClicked).toHaveBeenCalledWith(
    expect.objectContaining({ page: 'explore', area: 'explore_feed', element: 'open_external', option_value: 'submit_skill', nav_target: 'external' }),
    { studio: 'motion', workType: 'motion' },
  );

  const viewAll = [...skillsSection.querySelectorAll<HTMLButtonElement>('button')]
    .find(btn => btn.textContent?.includes('查看全部') || btn.textContent?.includes('View all'));
  expect(viewAll).toBeTruthy();
  act(() => { viewAll!.click(); });
  expect(trackV2ElementClicked).toHaveBeenCalledWith(
    expect.objectContaining({ page: 'explore', area: 'explore_feed', element: 'view_all', option_value: 'skills' }),
    { studio: 'motion', workType: 'motion' },
  );
  expect(chrome.openSkills).toHaveBeenCalled();
});
