// @vitest-environment jsdom
import { act } from 'react';
import type { GameCard } from '../../../shared/game-contract';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { designClient } from '../design/designClient';
import { subscribeEntitlementModal, type EntitlementModalRequest } from '../motion/entitlementModalBus';
import { buildGptImageShowcaseCases, buildSeedanceShowcaseCases } from '../motion/model-hubs/curatedCases';
import { HAPPYWAN_TEMPLATE_ENTRIES } from '../motion/model-hubs/happywanCases';
import nanoCatalog from '../motion/model-hubs/nano-banana-3/catalog.json';
import { buildSeedance26ShowcaseCases } from '../motion/model-hubs/seedance26Cases';
import { bundledGames, communityGames } from '../motion/game/gameCatalog';
import { mediaEditorDestination } from '../motion/studioDestinations';
import type { SocialTemplateCard } from '../../../shared/social-templates';
import { consumeSuperAgentHandoff } from '../motion/superAgentHandoff';
import * as runtime from '../motion/game/gameCatalogRuntime';
import { setCachedCloudDisklessMode, setCloudAuthHint, useCloudDisklessMode } from '../utils/cloudRuntime';
import { buildHomeCommunitySpotlights } from './homeCommunityMedia';
import { selectHomeSpotlightGames } from './homeRecommendedRotation';
import {
  bundledSpotlightById,
  clearSpotlightGameCacheForTest,
  HomeTemplateGallery,
  selectRecommendedGames,
  spotlightOfficialGameIds,
} from './HomeTemplateGallery';

const catalog = Array.from({ length: 12 }, (_, i) => ({
  id: 'motion-' + i, title: 'Film ' + i, tags: [], description: '', previewUrl: '/film-' + i + '.mp4',
}));
let socialCatalog: SocialTemplateCard[] = [];
const game = { id: 'race', title: 'Race', genre: 'racing', cover: '/race.webp' };
const media = { id: 'leaf', title: 'Leaf', poster: '/leaf.webp', prompt: 'A leaf in sunlight' };
const openLibrary = vi.fn();
const onOpenGame = vi.fn();
const onOpenProject = vi.fn();
const onNavigate = vi.fn();

let mockMotionState: { catalog?: typeof catalog; failed: boolean; retry?: ReturnType<typeof vi.fn> } = { catalog, failed: false };
vi.mock('../motion/WorkspaceChromeContext', () => ({ useWorkspaceChrome: () => ({ openLibrary }) }));
vi.mock('../motion/useCoveredTemplates', () => ({ useCoveredTemplates: () => mockMotionState }));
vi.mock('./useSocialTemplates', () => ({
  useSocialTemplates: () => ({ catalog: socialCatalog, firstPage: null, failed: false, retry: vi.fn() }),
}));
vi.mock('../motion/game/useGameGallery', () => ({
  useGameGallery: (_enabled: boolean, _category: string, query: string) => ({ page: { games: query ? [] : [game] } }),
}));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/cloudRuntime')>(), useCloudDisklessMode: vi.fn(() => true),
}));
vi.mock('../utils/cloudFeatures', () => ({ useCloudFeatureEnabled: () => true }));
vi.mock('../motion/useIntegrationInfo', () => ({ useIntegrationInfo: () => ({ info: null }) }));
vi.mock('../design/ScaledPreviewThumb', () => ({ ScaledPreviewThumb: () => null }));
vi.mock('./composerCatalog', () => ({
  loadDesignTemplateSummaries: async () => ['mobile-app', 'prototype', 'web-clone', 'deck', 'document', 'webgl']
    .map(scenario => ({ id: scenario, title: scenario, scenario, tags: [], previewUrl: 'about:blank' })),
}));
vi.mock('./ModeResourceShowcase', () => ({
  buildImageCardsByCategory: () => [{ ...media, subtitle: ['GPT Image 2.6', 'Image'], optionsPatch: { imageModelId: 'image-model' } }],
  buildCinemaCardsByCategory: () => [{
    ...media, subtitle: ['Seedance 2.5', '9:16'], optionsPatch: { videoModelId: 'video-model' },
    cinemaTemplate: { scene: 'text-to-video', duration: 8, aspect: '9:16' },
  }, {
    id: 'cinema-hf-3d-animated-kitten-water-drop-sneeze', title: 'Kitten', poster: '/kitten.webp', prompt: 'A kitten sneezes',
    subtitle: ['Seedance 2.5', '16:9'], optionsPatch: { videoModelId: 'video-model' },
    cinemaTemplate: { id: 'hf-3d-animated-kitten-water-drop-sneeze', scene: 'text-to-video', video: '/kitten.mp4', duration: 8, aspect: '16:9' },
  }],
}));

let host: HTMLDivElement;
let root: Root;
const group = (id: string) => host.querySelector<HTMLElement>(`[data-category="${id}"]`)!;
const click = async (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <HomeTemplateGallery active rotationSlot={0} onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} />
    </I18nProvider>,
  ));
  await vi.waitFor(() => {
    expect(group('image').querySelectorAll('.om-home-template-card')).toHaveLength(8);
    expect(group('video').querySelectorAll('.om-home-template-card')).toHaveLength(8);
  });
});

afterEach(() => {
  mockMotionState = { catalog, failed: false };
  act(() => root.unmount());
  host.remove();
  socialCatalog = [];
  consumeSuperAgentHandoff();
  clearSpotlightGameCacheForTest();
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(useCloudDisklessMode).mockReturnValue(true);
  vi.clearAllMocks();
});

test('rounded template tabs select one category and reveal its panel on arrow navigation', async () => {
  const list = host.querySelector<HTMLElement>('[role="tablist"]')!;
  expect(list.dataset.variant).toBe('rounded');
  const selectedTab = () => list.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]');
  const recommended = selectedTab()[0]!;
  expect(recommended.dataset.tabId).toBe('recommended');
  await act(async () => {
    recommended.focus();
    recommended.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(selectedTab()).toHaveLength(1);
  const game = selectedTab()[0]!;
  expect(game.dataset.tabId).toBe('game');
  expect(host.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe(game.id);
  expect(host.querySelectorAll('[data-category]')).toHaveLength(1);
  expect(group('game')).not.toBeNull();
});

test('More opens each group without a separate dropdown in the category row', async () => {
  expect(host.querySelector('.om-home-template-toolbar')?.textContent).not.toContain('More');
  for (const section of host.querySelectorAll('[data-category]')) {
    const action = section.querySelector('.om-home-template-group-heading button');
    expect(action?.textContent).toBe('More');
    expect(action?.querySelector('svg')).not.toBeNull();
  }
  for (const id of ['document', 'webgl']) {
    await click(`[data-category="${id}"] .om-home-template-group-heading button`);
    expect(host.querySelector('[aria-selected="true"]')?.getAttribute('data-tab-id')).toBe(id);
    await click('[data-tab-id="recommended"]');
    expect(host.querySelector(`[data-tab-id="${id}"]`)).toBeNull();
  }
});

test('Motion previews stop when a focused card leaves the message scroller', async () => {
  await click('[data-tab-id="game"]');
  host.classList.add('om-sa-messages');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  let visibility!: (visible: boolean) => void;
  let playbackRoot: IntersectionObserverInit['root'];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback, private options: IntersectionObserverInit) {}
    observe(target: Element) {
      if (target.getAttribute('data-template-id') !== 'motion-0') return;
      playbackRoot = this.options.root;
      visibility = visible => this.callback([{
        target, isIntersecting: visible, intersectionRatio: visible ? 1 : 0,
      } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    unobserve() {}
    disconnect() {}
  });

  await click('[data-tab-id="motion"]');
  expect(playbackRoot).toBe(host);
  const card = group('motion').querySelector<HTMLElement>('[data-template-id="motion-0"]')!;
  await act(async () => {
    visibility(true);
    card.querySelector('button')!.focus();
  });
  expect(card.querySelector('video')?.getAttribute('src')).toBe('/film-0.mp4');
  await act(async () => visibility(false));
  expect(card.querySelector('video')).toBeNull();
});

test('recommendations group previews in category order and More removes the two-row cap', async () => {
  expect([...host.querySelectorAll<HTMLElement>('[data-category]')].map(node => node.dataset.category))
    .toEqual(['game', 'image', 'video', 'motion', 'mobile-app', 'prototype', 'deck', 'document', 'webgl']);
  expect([...host.querySelectorAll<HTMLElement>('[role="tab"]')].map(node => node.dataset.tabId))
    .toEqual(['recommended', 'game', 'image', 'video', 'motion', 'mobile-app', 'prototype', 'deck']);
  expect(group('motion').querySelectorAll('article')).toHaveLength(8);
  expect(group('prototype').querySelectorAll('[data-design-template]')).toHaveLength(2);
  await click('[data-category="motion"] .om-home-template-group-heading button');
  expect(host.querySelector('[aria-selected="true"]')?.textContent).toBe('Motion');
  expect(host.querySelectorAll('[data-category]')).toHaveLength(1);
  expect(group('motion').querySelectorAll('article')).toHaveLength(12);
  await click('[data-tab-id="deck"]');
  expect(group('deck').querySelector('[data-design-template]')).not.toBeNull();
  expect(group('motion')).toBeNull();
  await click('[data-tab-id="recommended"]');
  expect(group('motion').querySelectorAll('article')).toHaveLength(8);
});

test('image and video recommendations show the model and remix action without a media type icon in both views', async () => {
  const expected = buildHomeCommunitySpotlights(false, 0);
  const checkCard = (kind: 'image' | 'video', title: string, expectedModel: string) => {
    const card = group(kind).querySelector('button.om-hub-showcase-card')!;
    expect(card.getAttribute('aria-label')).toBe(`Remix · ${title}`);
    expect(card.querySelector('.om-hub-showcase-model-tag')?.textContent).toBe(expectedModel);
    expect(group(kind).querySelector('.om-hub-showcase-kind')).toBeNull();
    expect(card.querySelector('.om-hub-showcase-overlay strong')?.textContent).toBe(title);
    expect(card.querySelector('.om-hub-showcase-cta')?.textContent).toBe('Remix');
    expect(card.querySelector('.om-hub-showcase-cta svg')).toBeNull();
  };

  for (const [kind, featured] of [
    ['image', expected.images[0]!] as const,
    ['video', expected.videos[0]!] as const,
  ]) {
    checkCard(kind, featured.title, featured.subtitle[0]!);
    await click(`[data-tab-id="${kind}"]`);
    if (kind === 'video') checkCard(kind, 'Leaf', 'Seedance 2.5');
    else checkCard(kind, featured.title, featured.subtitle[0]!);
    await click(`[data-category="${kind}"] [aria-label="Remix · Leaf"] .om-hub-showcase-cta`);
    expect(onNavigate).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ modality: kind, prompt: media.prompt }));
    await click('[data-tab-id="recommended"]');
  }
});

test('image picks dynamically balance both community collections and remix the original template behind each cover', async () => {
  const cards = [...group('image').querySelectorAll<HTMLButtonElement>('.om-home-template-card')];
  const gpt = buildGptImageShowcaseCases(mediaEditorDestination('text-to-image'));
  expect(cards).toHaveLength(8);
  expect(new Set(cards.map(card => card.querySelector('img')?.src)).size).toBe(8);
  for (const [i, card] of cards.entries()) {
    const poster = card.querySelector('img')!.getAttribute('src');
    const isGpt = i % 2 === 0;
    const item = isGpt ? gpt.find(example => example.poster === poster)
      : nanoCatalog.aestheticTemplates.find(example => example.imageUrl === poster);
    expect(item).toBeDefined();
    expect(card.querySelector('.om-hub-showcase-model-tag')?.textContent).toBe(isGpt ? 'GPT Image 2.0' : 'Nano Banana 3');
    await act(async () => card.click());
    const hubId = isGpt ? 'gpt-image-2-6' : 'nano-banana-3';
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspaceRail: true, landing: true, model: null, scene: expect.objectContaining({ id: 'text-to-image' }) }),
      expect.objectContaining({
        prompt: item!.prompt, preferredModel: `hub:${hubId}`,
        source: expect.objectContaining({ hubId, templateId: item!.id }),
        guideExample: expect.objectContaining({ poster, posterAspect: item!.aspectRatio }),
      }),
    );
  }
});

test('Chinese featured image picks keep the original IDs and hand off the localized community prompt', async () => {
  await act(async () => root.render(
    <I18nProvider key="zh-CN" initialLocale="zh-CN">
      <HomeTemplateGallery active rotationSlot={0} onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} />
    </I18nProvider>,
  ));
  await vi.waitFor(() => {
    expect(group('image').querySelectorAll('.om-home-template-card')).toHaveLength(8);
  });
  const { default: prompts } = await import('../motion/model-hubs/nano-banana-3/prompts.zh-CN.json');
  const cards = group('image').querySelectorAll<HTMLButtonElement>('.om-home-template-card');
  const picks = [...cards].filter(card => card.querySelector('.om-hub-showcase-model-tag')?.textContent === 'Nano Banana 3');
  expect(picks).toHaveLength(4);
  for (const card of picks) {
    const poster = card.querySelector('img')!.getAttribute('src');
    const { id } = nanoCatalog.aestheticTemplates.find(item => item.imageUrl === poster)!;
    const prompt = prompts[id as keyof typeof prompts];
    await act(async () => card.click());
    expect(onNavigate.mock.lastCall?.[1]).toMatchObject({
      prompt, guideExample: { prompt, poster }, source: { templateId: id, initialPrompt: prompt, promptEdited: false },
    });
  }
});

test('featured videos play muted hover previews only for compact clips and keep full clips poster-only until clicked', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const expected = buildHomeCommunitySpotlights(false, 0);
  const cards = [...group('video').querySelectorAll<HTMLButtonElement>('.om-home-template-card')];
  const compactIndex = expected.videos.findIndex(item => Boolean(item.previewVideo));
  const oversizedIndex = expected.videos.findIndex(item => !item.previewVideo);
  expect(compactIndex).toBeGreaterThanOrEqual(0);
  expect(oversizedIndex).toBeGreaterThanOrEqual(0);

  const compactCard = cards[compactIndex]!;
  expect(compactCard.querySelector('video')).toBeNull();
  await act(async () => compactCard.focus());
  const preview = compactCard.querySelector('video')!;
  expect(preview.getAttribute('src')).toBe(expected.videos[compactIndex]!.previewVideo);
  expect(preview.muted).toBe(true);
  await act(async () => compactCard.blur());
  expect(compactCard.querySelector('video')).toBeNull();

  const oversizedCard = cards[oversizedIndex]!;
  await act(async () => oversizedCard.focus());
  expect(oversizedCard.querySelector('video')).toBeNull();
  await act(async () => oversizedCard.blur());
  expect(onNavigate).not.toHaveBeenCalled();
});

test('video recommendations dynamically weave Seedance 2.6, HappyWan, and Seedance 2.5 while keeping catalog order in the Video tab', async () => {
  const videoDest = mediaEditorDestination('text-to-video');
  const sd26 = buildSeedance26ShowcaseCases(videoDest);
  const sd25 = buildSeedanceShowcaseCases(videoDest);
  const cards = [...group('video').querySelectorAll<HTMLButtonElement>('.om-home-template-card')];
  expect(cards).toHaveLength(8);
  expect(cards.map(card => card.querySelector('.om-hub-showcase-model-tag')?.textContent)).toEqual([
    'Seedance 2.6', 'HappyWan', 'Seedance 2.5',
    'Seedance 2.6', 'HappyWan', 'Seedance 2.5',
    'Seedance 2.6', 'HappyWan',
  ]);
  for (const [index, expectedHub] of [
    [0, 'seedance-2-6'] as const,
    [1, 'happywan'] as const,
    [2, 'seedance-2-5'] as const,
  ]) {
    const card = cards[index]!;
    const title = card.querySelector('.om-hub-showcase-title')?.textContent;
    const pool = expectedHub === 'seedance-2-6' ? sd26 : expectedHub === 'happywan' ? HAPPYWAN_TEMPLATE_ENTRIES : sd25;
    const entry = pool.find(item => item.title === title)!;
    expect(entry).toBeDefined();
    await act(async () => card.click());
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspaceRail: true, landing: true, model: null, scene: expect.objectContaining({ id: 'text-to-video' }) }),
      expect.objectContaining({
        modality: 'video',
        preferredModel: `hub:${expectedHub}`,
        prompt: entry.prompt,
        source: expect.objectContaining({ hubId: expectedHub, templateId: entry.id }),
        guideExample: expect.objectContaining({ poster: entry.poster, clip: entry.video, posterAspect: entry.aspectRatio }),
      }),
    );
  }
  await click('[data-category="video"] .om-home-template-group-heading button');
  expect([...group('video').querySelectorAll('img')].map(img => img.getAttribute('src'))).toEqual(['/leaf.webp', '/kitten.webp']);
});

test('cards open the corresponding game, Motion preview, Design preview or populated media draft', async () => {
  const expectedGames = selectHomeSpotlightGames(bundledGames, communityGames, 'en', { rotationSlot: 0 });
  await click('.om-home-game-card button');
  expect(onOpenGame).toHaveBeenCalledWith(expectedGames[0]!.id);
  await click('[data-template-id="motion-0"] button');
  expect(openLibrary).toHaveBeenCalledWith(expect.any(HTMLButtonElement), catalog[0]);
  for (const kind of ['image', 'video']) {
    await click(`[data-tab-id="${kind}"]`);
    await click(`[data-category="${kind}"] .om-home-template-card[aria-label="Remix · Leaf"]`);
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspaceRail: true, landing: true, model: kind + '-model', scene: expect.objectContaining({ id: 'text-to-' + kind }) }),
      expect.objectContaining({ modality: kind, prompt: media.prompt }),
    );
  }
  expect(onNavigate).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
    shotPreferences: { aspect: '9:16', duration: 8 },
  }));
  await click('[data-tab-id="recommended"]');
  await click('[data-design-template="prototype"] button');
  expect(document.querySelector('.om-design-tpl-detail-popup')?.textContent).toContain('Remix');
  expect(onOpenProject).not.toHaveBeenCalled();
});

test('game recommendations derive dynamically from landscape & display-policy eligible games and rotate across weeks', async () => {
  const expectedWeek0 = selectHomeSpotlightGames(bundledGames, communityGames, 'en', { rotationSlot: 0 });
  const covers = [...group('game').querySelectorAll<HTMLImageElement>('.om-home-game-cover')];
  expect(covers).toHaveLength(8);
  expect(covers.map(img => img.getAttribute('src'))).toEqual(
    expectedWeek0.map(item => (item.cover === 'cover.webp' ? runtime.coverUrl({ id: item.id, cover: 'cover.webp' }) : item.cover)),
  );
  // Advance rotationSlot by 1 week and verify Game, Image, and Video spotlights all rotate cleanly.
  const week0Images = [...group('image').querySelectorAll('.om-hub-showcase-title')].map(n => n.textContent);
  const week0Videos = [...group('video').querySelectorAll('.om-hub-showcase-title')].map(n => n.textContent);
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <HomeTemplateGallery active rotationSlot={1} onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} />
    </I18nProvider>,
  ));
  const week1Games = [...group('game').querySelectorAll<HTMLImageElement>('.om-home-game-cover')].map(img => img.getAttribute('src'));
  const week1Images = [...group('image').querySelectorAll('.om-hub-showcase-title')].map(n => n.textContent);
  const week1Videos = [...group('video').querySelectorAll('.om-hub-showcase-title')].map(n => n.textContent);
  expect(week1Games).not.toEqual(covers.map(img => img.getAttribute('src')));
  expect(week1Images).not.toEqual(week0Images);
  expect(week1Videos).not.toEqual(week0Videos);

  await click('[data-tab-id="game"]');
  expect(group('game').querySelectorAll('article')).toHaveLength(1);
  await click('.om-home-game-card button');
  expect(onOpenGame).toHaveBeenCalledWith('race');
});

function localCatalog() {
  vi.mocked(useCloudDisklessMode).mockReturnValue(false);
  return {
    bundle: vi.spyOn(runtime, 'loadBundledGames'),
    service: vi.spyOn(runtime.gameApi, 'catalog'),
  };
}

const race = { ...game, status: 'published' } as GameCard;
const gameSkeleton = '[data-category="game"] .om-home-template-skeleton';
const gameRetry = '[data-category="game"] .om-home-template-more';

test('local Game waits for the bundle when the service has no catalog override', async () => {
  const { bundle, service } = localCatalog();
  const pending = Promise.withResolvers<GameCard[]>();
  bundle.mockReturnValue(pending.promise);
  service.mockResolvedValue({ games: [] });
  await click('[data-tab-id="game"]');
  expect(host.querySelectorAll(gameSkeleton)).toHaveLength(8);
  expect(host.textContent).not.toContain('No matching templates');
  await act(async () => pending.resolve([race]));
  expect(group('game').textContent).toContain('Race');
  expect(host.querySelector(gameSkeleton)).toBeNull();
});

test.each(['bundle', 'service'])('local Game waits for the remaining source after %s fails', async failed => {
  const { bundle, service } = localCatalog();
  const pending = Promise.withResolvers<GameCard[]>();
  bundle.mockImplementation(async () => {
    if (failed === 'bundle') throw new Error('offline');
    return pending.promise;
  });
  service.mockImplementation(async () => {
    if (failed === 'service') throw new Error('offline');
    return { games: await pending.promise };
  });
  await click('[data-tab-id="game"]');
  expect(host.querySelector(gameSkeleton)).not.toBeNull();
  expect(host.querySelector(gameRetry)).toBeNull();
  await act(async () => pending.resolve([race]));
  expect(group('game').textContent).toContain('Race');
  expect(host.querySelector(gameRetry)).toBeNull();
});

test('an authoritative empty catalog wins over a late bundle', async () => {
  const { bundle, service } = localCatalog();
  const pending = Promise.withResolvers<GameCard[]>();
  bundle.mockReturnValue(pending.promise);
  service.mockResolvedValue({ games: [], templateSource: 'prism' });
  await click('[data-tab-id="game"]');
  expect(host.querySelector(gameSkeleton)).toBeNull();
  await act(async () => pending.resolve([race]));
  expect(host.querySelector('[data-category="game"] [aria-label="Race"]')).toBeNull();
  expect(host.querySelector(gameRetry)).toBeNull();
});

test.each([true, false])('preserves the last Prism catalog during a delayed Game tab refresh (empty: %s)', async empty => {
  const { bundle, service } = localCatalog();
  const pending = Promise.withResolvers<GameCard[]>();
  const previous = empty ? [] : [{ ...race, id: 'remote', title: 'Remote game' }];
  bundle.mockResolvedValue([race]);
  service.mockResolvedValueOnce({ games: previous, templateSource: 'prism' })
    .mockImplementationOnce(async () => ({ games: await pending.promise, templateSource: 'prism' }));
  await click('[data-tab-id="game"]');
  await click('[data-tab-id="image"]');
  await click('[data-tab-id="game"]');
  expect(service).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[data-category="game"] [aria-label="Race"]')).toBeNull();
  expect(host.textContent?.includes('Remote game')).toBe(!empty);
  await act(async () => pending.resolve([race]));
  expect(group('game').textContent).toContain('Race');
  expect(host.textContent).not.toContain('Remote game');
});

test('local Game retries both unavailable sources in place', async () => {
  const { bundle, service } = localCatalog();
  bundle.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([race]);
  service.mockRejectedValue(new Error('unavailable'));
  await click('[data-tab-id="game"]');
  expect(host.querySelector(gameRetry)?.textContent).toBe('Try again');
  expect(host.textContent).not.toContain('No matching templates');
  await click(gameRetry);
  expect(bundle).toHaveBeenCalledTimes(2);
  expect(service).toHaveBeenCalledTimes(2);
  expect(group('game').textContent).toContain('Race');
  expect(host.querySelector(gameRetry)).toBeNull();
});

test('Recommended search shows a skeleton until the local catalog can rule out matches', async () => {
  const { bundle, service } = localCatalog();
  const pending = Promise.withResolvers<GameCard[]>();
  bundle.mockReturnValue(pending.promise);
  service.mockRejectedValue(new Error('offline'));
  const input = host.querySelector<HTMLInputElement>('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'missing-game-name');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelector(gameSkeleton)).not.toBeNull();
  expect(host.textContent).not.toContain('No matching templates');
  await act(async () => pending.resolve([race]));
  expect(host.textContent).toContain('No matching templates');
});

test('search narrows recommendations and Escape restores the groups', async () => {
  const input = host.querySelector<HTMLInputElement>('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Film 11');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelectorAll('[data-category]')).toHaveLength(1);
  expect(group('motion').querySelectorAll('article')).toHaveLength(1);
  expect(group('motion').textContent).toContain('Film 11');
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(group('motion').querySelectorAll('article')).toHaveLength(8);
  expect(group('deck')).not.toBeNull();
});

test('cloud guest clicking Remix on a Design template opens guest sign-in instead of calling createProject', async () => {
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  const createSpy = vi.spyOn(designClient, 'createProject').mockRejectedValue(new Error('should not be called'));
  const modalRequests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(request => modalRequests.push(request));
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <HomeTemplateGallery active rotationSlot={0} onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} />
      </I18nProvider>,
    ));
    await click('[data-design-template="prototype"] button');
    const remixBtn = [...document.querySelectorAll<HTMLButtonElement>('.om-design-tpl-detail-popup button')]
      .find(btn => btn.textContent?.trim() === 'Remix')!;
    expect(remixBtn).toBeDefined();
    await act(async () => remixBtn.click());
    expect(createSpy).not.toHaveBeenCalled();
    expect(document.querySelector('.om-design-tpl-detail-popup')).toBeNull();
    expect(modalRequests).toHaveLength(1);
    expect(modalRequests[0]).toMatchObject({
      mode: 'guest',
      hookId: 'template_use',
      preferPopup: true,
      attribution: { studioId: 'design', sceneId: 'prototype', templateId: 'prototype', gateReason: 'guest_signin' },
    });
  } finally {
    unsubscribe();
  }
});

test('PromptCard debounces rapid mouse sweeps, honors reduced motion, and stops on scroll offscreen or hidden tab', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

  // 1. Rapid mouse sweep under 150ms never mounts a video element.
  vi.useFakeTimers();
  const compactIndex = buildHomeCommunitySpotlights(false, 0).videos.findIndex(item => Boolean(item.previewVideo));
  expect(compactIndex).toBeGreaterThanOrEqual(0);
  const card = group('video').querySelectorAll<HTMLButtonElement>('.om-home-template-card')[compactIndex]!;
  // React 19 maps onPointerEnter/onPointerLeave from bubbling pointerover/pointerout events in jsdom.
  const makeMousePointer = (type: 'pointerover' | 'pointerout') => {
    const ev = new MouseEvent(type, { bubbles: true });
    Object.defineProperty(ev, 'pointerType', { value: 'mouse' });
    return ev;
  };
  await act(async () => {
    card.dispatchEvent(makeMousePointer('pointerover'));
    vi.advanceTimersByTime(100);
    card.dispatchEvent(makeMousePointer('pointerout'));
    vi.advanceTimersByTime(200);
  });
  expect(card.querySelector('video')).toBeNull();

  // Staying hovered for 150ms mounts the preview video.
  await act(async () => {
    card.dispatchEvent(makeMousePointer('pointerover'));
    vi.advanceTimersByTime(160);
  });
  expect(card.querySelector('video')).not.toBeNull();
  await act(async () => { card.dispatchEvent(makeMousePointer('pointerout')); });
  expect(card.querySelector('video')).toBeNull();
  vi.useRealTimers();

  // 2. Hidden tab stops focused video playback immediately.
  const visSpy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  await act(async () => card.focus());
  expect(card.querySelector('video')).not.toBeNull();
  visSpy.mockReturnValue('hidden');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(card.querySelector('video')).toBeNull();
  visSpy.mockReturnValue('visible');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(card.querySelector('video')).not.toBeNull();
  await act(async () => card.blur());

  // 3. Reduced motion suppresses PromptCard video playback completely.
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  await act(async () => root.render(null));
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <HomeTemplateGallery active rotationSlot={0} onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} />
    </I18nProvider>,
  ));
  const reducedCard = group('video').querySelectorAll<HTMLButtonElement>('.om-home-template-card')[compactIndex]!;
  await act(async () => reducedCard.focus());
  expect(reducedCard.querySelector('video')).toBeNull();
});

test('live mounted home recommendations advance automatically across Monday 00:00 UTC without remounting', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 27, 23, 59, 59));
  await act(async () => root.render(null));
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <HomeTemplateGallery active onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} />
    </I18nProvider>,
  ));
  await act(async () => { await Promise.resolve(); });

  const sundayGames = [...group('game').querySelectorAll<HTMLImageElement>('.om-home-game-cover')].map(n => n.getAttribute('src'));
  const sundayImages = [...group('image').querySelectorAll('.om-hub-showcase-title')].map(n => n.textContent);
  const sundayVideos = [...group('video').querySelectorAll('.om-hub-showcase-title')].map(n => n.textContent);
  expect(sundayGames).toHaveLength(8);
  expect(sundayImages).toHaveLength(8);
  expect(sundayVideos).toHaveLength(8);

  await act(async () => {
    vi.advanceTimersByTime(2000);
  });

  const mondayGames = [...group('game').querySelectorAll<HTMLImageElement>('.om-home-game-cover')].map(n => n.getAttribute('src'));
  const mondayImages = [...group('image').querySelectorAll('.om-hub-showcase-title')].map(n => n.textContent);
  const mondayVideos = [...group('video').querySelectorAll('.om-hub-showcase-title')].map(n => n.textContent);
  expect(mondayGames).not.toEqual(sundayGames);
  expect(mondayImages).not.toEqual(sundayImages);
  expect(mondayVideos).not.toEqual(sundayVideos);
});

test('PromptCard stops playing when a focused video card leaves the message scroller', async () => {
  host.classList.add('om-sa-messages');
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const compactIndex = buildHomeCommunitySpotlights(false, 0).videos.findIndex(item => Boolean(item.previewVideo));
  const card = group('video').querySelectorAll<HTMLButtonElement>('.om-home-template-card')[compactIndex]!;
  let visibility!: (visible: boolean) => void;
  let observedRoot: IntersectionObserverInit['root'];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback, private options: IntersectionObserverInit) {}
    observe(target: Element) {
      if (target !== card) return;
      observedRoot = this.options.root;
      visibility = visible => this.callback([{
        target, isIntersecting: visible, intersectionRatio: visible ? 1 : 0,
      } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    unobserve() {}
    disconnect() {}
  });
  await act(async () => card.focus());
  expect(observedRoot).toBe(host);
  await act(async () => visibility(true));
  expect(card.querySelector('video')).not.toBeNull();
  await act(async () => visibility(false));
  expect(card.querySelector('video')).toBeNull();
});

test('selectRecommendedGames backfills 8 cloud games when bundled templates are stripped in Docker builds (OPEND-8529)', () => {
  const makeGame = (id: string) => ({
    id,
    title: id,
    description: '',
    genre: 'casual' as const,
    orientation: 'landscape' as const,
    multiplayer: false,
    maxPlayers: 1,
    status: 'published' as const,
    source: 'template' as const,
    playUrl: runtime.gameTrialPath(id),
    cover: runtime.coverUrl({ id, cover: 'cover.webp' }),
    plays: 0,
    likes: 0,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    remixOf: null,
    createdAt: '',
    updatedAt: '',
  });
  const liveGames = [
    makeGame('live-1'),
    makeGame('billiards-3d-pro'),
    makeGame('live-2'),
    makeGame('plants-vs-zombies'),
    makeGame('live-3'),
    makeGame('live-4'),
    makeGame('live-5'),
    makeGame('live-6'),
    makeGame('live-7'),
  ];
  const picks = selectRecommendedGames([], [], liveGames, true, 'en', 8, 0);
  expect(picks).toHaveLength(8);
  expect(picks.slice(0, 2).map(g => g.id)).toEqual(['plants-vs-zombies', 'billiards-3d-pro']);
  // Even when only 1 bundled game survives, cloud mode still fills all 8 slots without duplicates.
  const partialPicks = selectRecommendedGames([makeGame('billiards-3d-pro')], [], liveGames, true, 'en', 8, 0);
  expect(partialPicks).toHaveLength(8);
  expect(new Set(partialPicks.map(g => g.id)).size).toBe(8);
});

test('zero-result search hides failed Motion retry shelf and offers Clear search + Create with AI (OPEND-8956)', async () => {
  mockMotionState = { catalog: undefined, failed: true, retry: vi.fn() };
  const onTryPrompt = vi.fn();
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <HomeTemplateGallery active onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} onTryPrompt={onTryPrompt} />
    </I18nProvider>,
  ));
  const input = host.querySelector<HTMLInputElement>('input[type="search"], input[aria-label="Search templates"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, '海报pppt');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(host.querySelector('[data-category="motion"]')).toBeNull();
  const empty = host.querySelector('.om-home-template-empty');
  expect(empty?.textContent).toContain('No matching templates.');
  const buttons = Array.from(empty!.querySelectorAll('button'));
  const aiBtn = buttons.find(b => b.textContent?.includes('Create with AI'))!;
  expect(aiBtn).toBeTruthy();
  await act(async () => aiBtn.click());
  expect(onTryPrompt).toHaveBeenCalledWith('海报pppt');
  const clearBtn = buttons.find(b => b.textContent?.includes('Clear search'))!;
  expect(clearBtn).toBeTruthy();
  await act(async () => clearBtn.click());
  expect(input.value).toBe('');
});

test('hydrates missing featured games via cloudCard when cloud builds prune manifests', async () => {
  const bundledId = spotlightOfficialGameIds[0];
  const originalBundled = new Map(bundledSpotlightById);
  const bundle = vi.spyOn(runtime, 'loadBundledGames');
  const cloudCardSpy = vi.spyOn(runtime.gameApi, 'cloudCard').mockImplementation(async (id: string) => ({
    ...originalBundled.get(id)!,
    cover: `https://r.open-design.ai/files/${id}.webp`,
    playUrl: runtime.gameTrialPath(id),
  }));
  try {
    for (const id of spotlightOfficialGameIds.slice(1)) bundledSpotlightById.delete(id);
    await act(async () => root.render(null));
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <HomeTemplateGallery active rotationSlot={0} onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} />
      </I18nProvider>,
    ));
    expect(bundle).not.toHaveBeenCalled();
    expect(cloudCardSpy).toHaveBeenCalledTimes(spotlightOfficialGameIds.length - 1);
    const expected = selectHomeSpotlightGames(bundledGames, communityGames, 'en', { rotationSlot: 0 });
    const covers = [...group('game').querySelectorAll<HTMLImageElement>('.om-home-game-cover')];
    expect(covers).toHaveLength(expected.length);
    expect(covers.map(img => img.getAttribute('src'))).toEqual(
      expected.map(item => (item.source === 'community'
        ? item.cover
        : item.id === bundledId
          ? runtime.coverUrl({ id: bundledId, cover: 'cover.webp' })
          : `https://r.open-design.ai/files/${item.id}.webp`)),
    );
  } finally {
    for (const [id, card] of originalBundled) bundledSpotlightById.set(id, card);
  }
});

test('Viral on Social tab appears after Slides, previews video in dialog, and queues a structured template handoff', async () => {
  socialCatalog = [{
    id: 'surprise-unboxing',
    title: 'Surprise Unboxing',
    tagline: 'Pet unboxing surprise reveal',
    summary: 'Upload one pet photo for a 13s vertical unboxing clip.',
    category: 'social-viral',
    studio: 'video',
    badge: 'Pets',
    estimatedDurationLabel: '13s',
    tags: ['pet', 'unboxing'],
    aspectRatio: '9:16',
    coverUrl: 'https://r.open-design.ai/files/' + 'a'.repeat(64),
    previewVideoUrl: 'https://r.open-design.ai/files/' + 'b'.repeat(64),
    featured: true,
    sortOrder: 4,
    inputForm: {
      ctaLabel: 'Make this video',
      submitHint: 'Upload a front-facing photo of your pet after entering chat.',
      fields: [
        { key: 'petPhoto', label: 'Upload pet photo', type: 'image', required: true },
        { key: 'note', label: 'Extra twist', type: 'text', required: false, placeholder: 'Add a birthday hat' },
      ],
    },
  }];

  await act(async () => root.render(null));
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <HomeTemplateGallery active onOpenGame={onOpenGame} onOpenProject={onOpenProject} onNavigate={onNavigate} />
    </I18nProvider>,
  ));

  expect([...host.querySelectorAll<HTMLElement>('[role="tab"]')].map(node => node.dataset.tabId))
    .toEqual(['recommended', 'game', 'image', 'video', 'motion', 'mobile-app', 'prototype', 'deck', 'social']);

  await click('[data-tab-id="social"]');
  const card = group('social').querySelector<HTMLButtonElement>('[data-social-template-id="surprise-unboxing"]')!;
  expect(card).not.toBeNull();
  await act(async () => card.click());

  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog).not.toBeNull();
  expect(dialog.querySelector('video')?.getAttribute('src')).toBe(socialCatalog[0]!.previewVideoUrl);
  expect(dialog.textContent).toContain('Surprise Unboxing');
  expect(dialog.textContent).toContain('13s');

  const textarea = dialog.querySelector<HTMLTextAreaElement>('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Make the gift a squeaky duck');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    dialog.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!.click();
  });

  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const handoff = consumeSuperAgentHandoff();
  expect(handoff).not.toBeNull();
  expect(handoff!.autoSend).toBe(false);
  expect(handoff!.newChat).toBe(false);
  expect(handoff!.preserveExistingText).toBe(true);
  expect(handoff!.prompt).toBe('Make the gift a squeaky duck');
  expect(handoff!.attachments).toEqual([
    expect.objectContaining({
      kind: 'social-template',
      id: 'surprise-unboxing',
      title: 'Surprise Unboxing',
      uploadLabel: 'Upload pet photo',
      submitHint: 'Upload a front-facing photo of your pet after entering chat.',
    }),
  ]);
});
