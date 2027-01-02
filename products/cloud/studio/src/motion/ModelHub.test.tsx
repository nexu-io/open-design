// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { SignupGrant } from '../../../shared/signup-grant';

const account = vi.hoisted(() => ({
  state: 'signed-out' as string | null,
  plan: undefined as string | undefined,
  signupGrant: undefined as SignupGrant | null | undefined,
  activeWorkspace: undefined as { id?: string; slug?: string; name?: string; role?: 'owner' | 'admin' | 'editor' | 'viewer'; workspaceType?: 'personal' | 'team' } | undefined,
  error: false,
}));
const defaultCatalog = vi.hoisted(() => ({
  models: [] as Array<Record<string, unknown>>,
  status: { providers: [{ id: 'gemini', label: 'Gemini', available: false }] as Array<Record<string, unknown>>, routes: {} as Record<string, string>, agents: [], capabilities: [] },
}));
const catalogState = vi.hoisted(() => ({
  catalog: defaultCatalog as typeof defaultCatalog | undefined,
  failed: false,
}));
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({
  account: account.state === null ? null : { state: account.state, plan: account.plan, signupGrant: account.signupGrant, activeWorkspace: account.activeWorkspace },
  error: account.error, refresh: vi.fn(),
}) }));
vi.mock('./useMediaCatalog', () => ({ useMediaCatalog: () => ({ catalog: catalogState.catalog, failed: catalogState.failed, retry: () => {} }) }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
import { loadReportingTransport } from './reporting';
import { trackMotion } from './tracking';
import { ModelHub } from './ModelHub';
import { BLACK_FRIDAY_STARTS_AT } from './campaignAttribution';
import { findModelHub } from './modelHubs';
import { buildCorridorArtworks } from './model-hubs/curatedCases';
import { creationModels } from './creationModels';
import { mediaEditorDestination } from './creativeStudios';
import { gptImageStory, storyModels } from './exploreModelStories';
import { I18nProvider } from '../i18n/I18n';
import { ensureLocaleNamespaces } from '../i18n/messages';
import { NON_ENGLISH_LOCALES } from '../i18n/manifest';

const modelHubUiModules = import.meta.glob('../i18n/model-hub-ui/*.json', { eager: true, import: 'default' }) as Record<string, Record<string, string>>;
const modelHubUi: Record<string, Record<string, string>> = Object.fromEntries(
  NON_ENGLISH_LOCALES.map(locale => [locale, modelHubUiModules[`../i18n/model-hub-ui/${locale}.json`] ?? {}]),
);

declare const __MODEL_HUB_PREVIEW_URLS__: Record<string, string>;

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root | undefined;
afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = undefined;
  }
  container?.remove();
  vi.useRealTimers();
  account.state = 'signed-out';
  account.plan = undefined;
  account.signupGrant = undefined;
  account.activeWorkspace = undefined;
  account.error = false;
  catalogState.catalog = defaultCatalog;
  catalogState.failed = false;
});
async function render() {
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  const onProvider = vi.fn();
  const onOpenMcp = vi.fn();
  const onSettings = vi.fn();
  const onUse = vi.fn();
  await act(async () => root!.render(<I18nProvider initialLocale="en"><ModelHub id="gemini-4" onExplore={() => {}} onProvider={onProvider} onOpenMcp={onOpenMcp} onModel={() => {}} onUse={onUse} onSettings={onSettings} /></I18nProvider>));
  return { onProvider, onOpenMcp, onSettings, onUse, hero: () => [...container.querySelectorAll<HTMLButtonElement>('.om-model-hub-hero-copy button')].map(button => button.textContent) };
}

it('guides guests to sign in on Open in Motion Studio and always surfaces Connect MCP until connected', async () => {
  account.state = 'signed-out';
  let view = await render();
  expect(view.hero()).toContain('Open in Motion Studio');
  expect(view.hero()).toContain('Connect MCP');
  const [openBtn, mcpBtn] = [...container.querySelectorAll<HTMLButtonElement>('.om-model-hub-hero-copy button')];
  await act(async () => openBtn.click());
  expect(view.onSettings).toHaveBeenCalledWith('account');
  await act(async () => mcpBtn.click());
  expect(view.onOpenMcp).toHaveBeenCalled();
  act(() => root!.unmount());
  root = undefined;
  container.remove();

  account.state = 'signed-in';
  const fetchSpy = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ connections: [{ activeTokenCount: 1 }] }),
  });
  vi.stubGlobal('fetch', fetchSpy);
  view = await render();
  expect(fetchSpy).toHaveBeenCalledWith(
    '/motion-api/connections',
    expect.objectContaining({ credentials: 'same-origin' }),
  );
  expect(view.hero()).toContain('Open in Motion Studio');
  expect(view.hero()).toContain('Connected to Gemini · MCP');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-model-hub-connected')!.click());
  expect(view.onOpenMcp).toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('renders curated Seedance 2.5 and GPT Image 2.0 showcase galleries with lightbox preview and remix handoff', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
  for (const hubId of ['seedance-2-5', 'gpt-image-2-6'] as const) {
    const hub = findModelHub(hubId)!;
    const firstCase = hub.cases![0];
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    const onScene = vi.fn();
    await act(async () => root!.render(
      <I18nProvider initialLocale="zh-CN">
        <ModelHub id={hubId} onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={onScene} onSettings={() => {}} />
      </I18nProvider>,
    ));

    const promoPill = container.querySelector<HTMLAnchorElement>('.om-hub-promo-pill');
    expect(promoPill).not.toBeNull();
    expect(promoPill!.getAttribute('target')).toBeNull();
    expect(promoPill!.getAttribute('rel')).toBeNull();

    const cards = container.querySelectorAll<HTMLElement>('.om-hub-showcase-card');
    expect(cards.length).toBe(hubId === 'seedance-2-5' ? 70 : 35);

    const expectedKind = hubId === 'seedance-2-5' ? 'video' : 'image';
    const kindBadge = cards[0].querySelector<HTMLElement>('.om-hub-showcase-kind')!;
    expect(kindBadge).not.toBeNull();
    expect(kindBadge.dataset.kind).toBe(expectedKind);
    expect(kindBadge.querySelector('svg')?.getAttribute('data-odui-icon')).toBe(expectedKind === 'video' ? 'movie-line' : 'image-line');

    const remix = cards[0].querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!;
    const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => { remix.dispatchEvent(key); });
    expect(key.defaultPrevented).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const preview = cards[0].querySelector<HTMLButtonElement>('.om-hub-showcase-open')!;
    preview.focus();
    await act(async () => preview.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(container.contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
    expect(dialog?.contains(document.activeElement)).toBe(true);
    if (hubId === 'seedance-2-5') {
      const video = dialog!.querySelector<HTMLVideoElement>('video.om-hub-lightbox-video');
      expect(video).not.toBeNull();
      expect(video!.getAttribute('src')).toBe(firstCase.videoHd ?? firstCase.video);
    }
    const credit = dialog!.querySelector<HTMLAnchorElement>('.om-hub-lightbox-credit');
    if (firstCase.author && firstCase.sourceUrl) {
      expect(credit).not.toBeNull();
      expect(credit!.getAttribute('href')).toBe(firstCase.sourceUrl);
      expect(credit!.textContent).toContain(firstCase.author);
    } else {
      expect(credit).toBeNull();
    }
    const promptBox = dialog!.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(promptBox.value.length).toBeGreaterThan(0);

    const remixBtn = dialog!.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!;
    expect(remixBtn.textContent).toContain('一键做同款');
    await act(async () => remixBtn.click());

    expect(onScene).toHaveBeenCalledOnce();
    const [destination, draft] = onScene.mock.calls[0];
    expect(destination.scene.modality).toBe(hubId === 'seedance-2-5' ? 'video' : 'image');
    expect(draft).toMatchObject({
      modality: hubId === 'seedance-2-5' ? 'video' : 'image',
      prompt: promptBox.value,
      references: [],
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    act(() => root!.unmount());
    root = undefined;
    container.remove();
  }
});

it('falls back from videoHd to video and then poster when non-X lightbox streams fail', async () => {
  const seedance = findModelHub('seedance-2-5')!;
  const firstCase = seedance.cases![0];
  const originalVideo = firstCase.video;
  const originalVideoHd = firstCase.videoHd;
  firstCase.videoHd = 'https://example.com/hd.mp4';
  firstCase.video = 'https://example.com/sd.mp4';
  try {
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));
    await act(async () => container.querySelector<HTMLElement>('.om-hub-showcase-open')!.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const hdVideo = dialog.querySelector<HTMLVideoElement>('video.om-hub-lightbox-video')!;
    expect(hdVideo.getAttribute('src')).toBe('https://example.com/hd.mp4');

    await act(async () => { hdVideo.dispatchEvent(new Event('error')); });
    const sdVideo = dialog.querySelector<HTMLVideoElement>('video.om-hub-lightbox-video')!;
    expect(sdVideo.getAttribute('src')).toBe('https://example.com/sd.mp4');

    await act(async () => { sdVideo.dispatchEvent(new Event('error')); });
    expect(dialog.querySelector('video.om-hub-lightbox-video')).toBeNull();
    expect(dialog.querySelector<HTMLImageElement>('.om-hub-lightbox-media img')!.getAttribute('src')).toBe(firstCase.poster);
  } finally {
    firstCase.video = originalVideo;
    firstCase.videoHd = originalVideoHd;
  }
});

it('provides self-contained text prompts for every Seedance 2.6 remix', () => {
  const cases = findModelHub('seedance-2-6')!.cases!;
  const wrappers = /seedance\s*2\.[05]\b|^prompt\s*[:：\n]|[⬇👇⤵]/iu;
  const missingInputs = /@|(?:image|video)\s*#?\d+\b|image reference \d|(?:start(?:ing)?|initial|reference|uploaded|supplied|provided)[ -]+(?:images?|frames?)\b|参考图|参考帧|首帧/i;
  const thirdPartyMarks = /\bhiggs(?:field|\s+soup)?\b|happy\s*wan|\b(?:libtv|tapnow|oiioii)\b/i;
  for (const { id, prompt } of cases) {
    expect(prompt?.trim(), id).toBeTruthy();
    expect(prompt, id).not.toMatch(wrappers);
    expect(prompt, id).not.toMatch(missingInputs);
    expect(prompt, id).not.toMatch(thirdPartyMarks);
  }
});

it('serves all curated Seedance and GPT Image showcase media exclusively from first-party assets', () => {
  const locked = __MODEL_HUB_PREVIEW_URLS__;
  const firstPartyCdn = /^https:\/\/releases\.open-design\.ai\/open-motion\/media\/sha256\/[a-f0-9]{64}\.(webp|mp4)$/;
  const seedance = findModelHub('seedance-2-5')!;
  const gptImage = findModelHub('gpt-image-2-6')!;
  const studioCdn = /^https:\/\/releases\.open-design\.ai\/open-game\/media\/sha256\/[a-f0-9]{64}\.(webp|mp4)$/;
  const seedance26 = findModelHub('seedance-2-6')!;
  expect(seedance.cases).toHaveLength(70);
  expect(seedance26.cases).toHaveLength(106);
  expect(new Set(seedance26.cases!.map(item => item.video)).size).toBe(106);
  expect(seedance26.cases!.some(item => item.id === 'sd26-hfl-567')).toBe(false);
  expect(gptImage.cases).toHaveLength(35);

  for (const item of [...seedance.cases!, ...seedance26.cases!]) {
    expect(item.poster).toBe(locked[`hub-${item.id}.webp`]);
    expect(item.video).toBe(locked[`hub-${item.id}.mp4`]);
    const cdn = item.id.startsWith('sd26-') ? studioCdn : firstPartyCdn;
    expect(item.poster, `${item.id} poster`).toMatch(cdn);
    expect(item.video, `${item.id} video`).toMatch(cdn);
    expect(item.videoHd, `${item.id} videoHd`).toBeUndefined();
  }
  for (const item of gptImage.cases!) {
    expect(item.poster, `${item.id} poster`).toBeTruthy();
    if (/^https?:\/\//.test(item.poster)) {
      expect(item.poster).toBe(locked[`hub-${item.id}.webp`]);
      expect(item.poster, `${item.id} poster`).toMatch(firstPartyCdn);
    } else {
      expect(item.poster, `${item.id} bundled poster`).toMatch(/\.(webp|avif)$/);
    }
  }
});

it('interleaves the local GPT showcase artwork and the locked gallery posters in the corridor', () => {
  const videoCases = findModelHub('seedance-2-5')!.cases!;
  const imageCases = findModelHub('gpt-image-2-6')!.cases!.filter(item => item.id !== 'gi-28');
  const corridor = buildCorridorArtworks();
  expect(corridor).toHaveLength(videoCases.length + imageCases.length);
  const localIds = imageCases.filter(item => !item.poster.startsWith('https:')).map(item => item.id);
  expect(localIds).toEqual(['gi-1', 'gi-7', 'gi-21', 'gi-22', 'gi-23']);
  expect(corridor).toEqual(videoCases.flatMap((item, index) =>
    imageCases[index] ? [item.poster, imageCases[index].poster] : [item.poster]));
});

it('plays X-hosted Seedance showcase videos inside a no-referrer srcDoc iframe on hover and lightbox', async () => {
  const seedance = findModelHub('seedance-2-5')!;
  const xCase = seedance.cases![0];
  const originalVideo = xCase.video;
  const originalVideoHd = xCase.videoHd;
  xCase.video = 'https://video.twimg.com/amplify_video/2111041977894797313/vid/avc1/640x360/sample.mp4';
  xCase.videoHd = 'https://video.twimg.com/amplify_video/2111041977894797313/vid/avc1/1280x720/sample-hd.mp4';
  try {
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));

    const xCard = [...container.querySelectorAll<HTMLElement>('.om-hub-showcase-card')]
      .find(card => card.querySelector('.om-hub-showcase-open')?.getAttribute('aria-label') === xCase.title)!;
    expect(xCard).toBeDefined();
    await act(async () => xCard.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    const hoverIframe = xCard.querySelector<HTMLIFrameElement>('iframe.om-hub-showcase-video')!;
    expect(hoverIframe).not.toBeNull();
    expect(hoverIframe.getAttribute('srcdoc')).toContain('name="referrer" content="no-referrer"');
    expect(hoverIframe.getAttribute('srcdoc')).toContain(xCase.video!);

    await act(async () => xCard.querySelector<HTMLButtonElement>('.om-hub-showcase-open')!.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const lightboxIframe = dialog.querySelector<HTMLIFrameElement>('iframe.om-hub-lightbox-video')!;
    expect(lightboxIframe).not.toBeNull();
    expect(lightboxIframe.getAttribute('srcdoc')).toContain(xCase.videoHd ?? xCase.video!);
  } finally {
    xCase.video = originalVideo;
    xCase.videoHd = originalVideoHd;
  }
});

it('ships complete, self-contained prompts and full 10-locale showcase translations while adapting masonry columns', async () => {
  const originalWidth = window.innerWidth;
  try {
    for (const [width, expectedCols] of [[375, 1], [768, 2], [1024, 3], [1440, 4]] as const) {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      container = document.createElement('div'); document.body.append(container);
      root = createRoot(container);
      await act(async () => root!.render(
        <I18nProvider initialLocale="en">
          <ModelHub id="seedance-2-5" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
        </I18nProvider>,
      ));
      expect(container.querySelectorAll('.om-hub-masonry-col').length, `width ${width}`).toBe(expectedCols);
      act(() => root!.unmount());
      root = undefined;
      container.remove();
    }

    const locales = ['zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr'] as const;
    for (const hubId of ['seedance-2-5', 'gpt-image-2-6']) {
      for (const example of findModelHub(hubId)!.cases!) {
        expect(example.prompt, `placeholder ref in ${example.id}`).not.toMatch(/<<<image_|uploaded image|Transform your photo|Empower your digital identity|Surround yourself with/i);
        expect(example.prompt, `clipped ending in ${example.id}`).not.toMatch(/\b(a|an|the|and|of|to|in|on|with|from|into|through|beneath|behind|above|across|as|at|for|or)\.\s*$/i);
        for (const locale of locales) {
          const messages = modelHubUi[locale] as Record<string, string>;
          expect(messages[example.title], `${locale} title: ${example.title}`).toBeTruthy();
          expect(messages[example.prompt], `${locale} prompt: ${example.id}`).toBeTruthy();
        }
      }
    }

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    const firstSeedance = findModelHub('seedance-2-5')!.cases![0];
    for (const locale of locales) {
      const messages = modelHubUi[locale] as Record<string, string>;
      container = document.createElement('div'); document.body.append(container);
      root = createRoot(container);
      await act(async () => root!.render(
        <I18nProvider key={locale} initialLocale={locale}>
          <ModelHub id="seedance-2-5" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
        </I18nProvider>,
      ));
      expect(container.textContent, locale).toContain(messages['Start Creating']);
      expect(container.textContent, locale).toContain(messages['Cinema & VFX']);
      expect(container.textContent, locale).toContain(messages['Fashion & Visual']);
      expect(container.textContent, locale).toContain(messages[firstSeedance.title]);
      await act(async () => container.querySelector<HTMLElement>('.om-hub-showcase-open')!.click());
      expect(document.querySelector('.om-hub-lightbox-cta')!.textContent, locale).toContain(messages['Remix this look']);
      expect(document.querySelector<HTMLTextAreaElement>('.om-hub-lightbox textarea')!.value, locale)
        .toBe(messages[firstSeedance.prompt]);
      act(() => root!.unmount());
      root = undefined;
      container.remove();
    }
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  }
});

it('only mounts showcase card video playback on hover/focus and stops when leaving', async () => {
  const seedance = findModelHub('seedance-2-5')!;
  const firstCase = seedance.cases![0];
  const originalVideo = firstCase.video;
  const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  firstCase.video = 'https://example.com/seedance-preview.mp4';
  try {
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="zh-CN">
        <ModelHub id="seedance-2-5" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));

    const firstCard = container.querySelector<HTMLElement>('.om-hub-showcase-card')!;
    // Resting state: never autoplays video
    expect(firstCard.querySelector('video')).toBeNull();

    // Hover/focus mounts and plays the preview video
    await act(async () => firstCard.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    const hoverVideo = firstCard.querySelector<HTMLVideoElement>('video.om-hub-showcase-video');
    expect(hoverVideo).not.toBeNull();
    expect(hoverVideo!.getAttribute('src')).toBe('https://example.com/seedance-preview.mp4');

    // Leaving unmounts the video and returns to the static poster
    await act(async () => firstCard.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
    expect(firstCard.querySelector('video')).toBeNull();
  } finally {
    firstCase.video = originalVideo;
    playSpy.mockRestore();
    pauseSpy.mockRestore();
  }
});

it('carries and preselects the hub model on remix and hero CTA only when returned by the backend catalog', async () => {
  const opendesignProvider = { id: 'opendesign', label: 'OpenDesign', protocol: 'opendesign', category: 'gateway', kinds: ['image', 'video'], configured: true, enabled: true, available: true };
  const imageModelsWithGpt2 = [
    { id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5', label: 'Seedream 5.5', modality: 'image', mode: 'text-to-image', source: 'builtin' },
    { id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst', modality: 'image', mode: 'text-to-image', source: 'builtin' },
    { id: 'opendesign:gpt-image-2.0', provider: 'opendesign', modelId: 'gpt-image-2.0', label: 'GPT Image 2.0', modality: 'image', mode: 'text-to-image', source: 'builtin' },
  ];
  const videoModelsWithSeedance = [
    { id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video', source: 'builtin' },
    { id: 'opendesign:doubao-seedance-2-5-flash-261115', provider: 'opendesign', modelId: 'doubao-seedance-2-5-flash-261115', label: 'Seedance 2.5 Flash', modality: 'video', mode: 'text-to-video', source: 'builtin' },
    { id: 'opendesign:doubao-seedance-2-5-260628', provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video', source: 'builtin' },
  ];

  // 1. Backend returns GPT Image 2.0 + Seedance 2.5 -> remix & hero CTA carry and preselect exact preferred model
  for (const [hubId, models, expectedId] of [
    ['gpt-image-2-6', imageModelsWithGpt2, 'opendesign:gpt-image-2.0'],
    ['seedance-2-5', videoModelsWithSeedance, 'opendesign:doubao-seedance-2-5-260628'],
  ] as const) {
    catalogState.catalog = {
      models: [...models],
      status: { providers: [opendesignProvider], routes: {}, agents: [], capabilities: [] },
    };
    const onScene = vi.fn();
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="zh-CN">
        <ModelHub id={hubId} onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={onScene} onSettings={() => {}} />
      </I18nProvider>,
    ));

    // Card "做同款" CTA
    await act(async () => container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!.click());
    expect(onScene).toHaveBeenCalledTimes(1);
    const [remixDest, remixDraft] = onScene.mock.calls[0];
    expect(remixDest.model).toBe(expectedId);
    expect(remixDraft.preferredModel).toBe(expectedId);

    // Creation page resolves and selects that exact model
    const resolved = creationModels(
      catalogState.catalog as Parameters<typeof creationModels>[0],
      remixDest.scene.modality,
      remixDest.model,
      remixDest,
      0,
      remixDraft.preferredModel,
    );
    expect(resolved.selected?.id).toBe(expectedId);
    expect(resolved.preferred?.id).toBe(expectedId);

    // Hero primary CTA ("前往生图" / "开始创作") also carries the matched model
    await act(async () => container.querySelector<HTMLButtonElement>('.om-hub-editorial-cta')!.click());
    expect(onScene).toHaveBeenCalledTimes(2);
    expect(onScene.mock.calls[1][0].model).toBe(expectedId);

    act(() => root!.unmount());
    root = undefined;
    container.remove();
  }

  // 2. Backend does NOT return GPT Image 2.x -> remix & hero CTA leave model unselected (no fake pin)
  const catalogWithoutGpt2 = {
    models: [
      { id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5', label: 'Seedream 5.5', modality: 'image', mode: 'text-to-image', source: 'builtin' },
      { id: 'opendesign:nano-banana-2', provider: 'opendesign', modelId: 'nano-banana-2', label: 'Nano Banana 2', modality: 'image', mode: 'text-to-image', source: 'builtin' },
    ],
    status: { providers: [opendesignProvider], routes: { image: 'opendesign:seedream-5.5' }, agents: [], capabilities: [] },
  };
  catalogState.catalog = catalogWithoutGpt2;
  const onSceneMissing = vi.fn();
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(
    <I18nProvider initialLocale="zh-CN">
      <ModelHub id="gpt-image-2-6" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={onSceneMissing} onSettings={() => {}} />
    </I18nProvider>,
  ));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!.click());
  const [missingDest, missingDraft] = onSceneMissing.mock.calls[0];
  expect(missingDest.model).toBeNull();
  expect(missingDraft.preferredModel).toBeUndefined();
  const resolvedMissing = creationModels(
    catalogWithoutGpt2 as Parameters<typeof creationModels>[0],
    'image',
    missingDest.model,
    missingDest,
    0,
    missingDraft.preferredModel,
  );
  expect(resolvedMissing.selected?.id).toBe('opendesign:seedream-5.5');
  act(() => root!.unmount());
  root = undefined;
  container.remove();

  // 3. Catalog still loading on ModelHub -> passes soft hub hint; creationModels selects only if backend returns it
  catalogState.catalog = undefined;
  const onSceneLoading = vi.fn();
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(
    <I18nProvider initialLocale="zh-CN">
      <ModelHub id="gpt-image-2-6" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={onSceneLoading} onSettings={() => {}} />
    </I18nProvider>,
  ));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!.click());
  const [loadingDest, loadingDraft] = onSceneLoading.mock.calls[0];
  expect(loadingDest.model).toBeNull();
  expect(loadingDraft.preferredModel).toBe('hub:gpt-image-2-6');

  const liveWithGpt2 = {
    models: [
      { id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5', label: 'Seedream 5.5', modality: 'image', mode: 'text-to-image', source: 'builtin' },
      { id: 'opendesign:gpt-image-2', provider: 'opendesign', modelId: 'gpt-image-2', label: 'GPT Image 2.0', modality: 'image', mode: 'text-to-image', source: 'builtin' },
    ],
    status: { providers: [opendesignProvider], routes: { image: 'opendesign:seedream-5.5' }, agents: [], capabilities: [] },
  };
  expect(creationModels(liveWithGpt2 as Parameters<typeof creationModels>[0], 'image', null, loadingDest, 0, loadingDraft.preferredModel).selected?.id)
    .toBe('opendesign:gpt-image-2');
  expect(creationModels(catalogWithoutGpt2 as Parameters<typeof creationModels>[0], 'image', null, loadingDest, 0, loadingDraft.preferredModel).selected?.id)
    .toBe('opendesign:seedream-5.5');
  // Explicit user switch overrides soft hub hint
  expect(creationModels(liveWithGpt2 as Parameters<typeof creationModels>[0], 'image', 'opendesign:seedream-5.5', loadingDest, 0, loadingDraft.preferredModel).selected?.id)
    .toBe('opendesign:seedream-5.5');

  // 4. Explore story models + Cinema template preferredModel work for both live and guest/compatible catalogs
  expect(storyModels(gptImageStory, liveWithGpt2 as Parameters<typeof storyModels>[1])[0]?.id).toBe('opendesign:gpt-image-2');
  expect(storyModels(gptImageStory, catalogWithoutGpt2 as Parameters<typeof storyModels>[1])).toEqual([]);
  const guestVideoCatalog = {
    models: videoModelsWithSeedance,
    status: { providers: [], routes: {}, agents: [], capabilities: [] },
  };
  const guestCinemaResolved = creationModels(
    guestVideoCatalog as Parameters<typeof creationModels>[0],
    'video',
    null,
    mediaEditorDestination('text-to-video'),
    0,
    'doubao-seedance-2-5-260628',
  );
  expect(guestCinemaResolved.preferred?.id).toBe('opendesign:doubao-seedance-2-5-260628');
});

it('localizes the Nano Banana 3 workbench and template controls in German', async () => {
  await ensureLocaleNamespaces('de', ['model-hub', 'game']);
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(
    <I18nProvider initialLocale="de">
      <ModelHub id="nano-banana-3" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
    </I18nProvider>,
  ));

  expect(container.querySelector('.om-nb3-core-title')?.textContent).toBe('Kernfunktionen');
  expect(container.querySelector<HTMLInputElement>('input[type="search"]')?.placeholder).toBe('Bildvorlagen suchen …');
  expect(container.querySelector('.om-nb3-more-btn')?.textContent).toBe('Mehr laden (noch 243)');
  const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  expect(tabs.some(button => button.textContent === 'Architektur')).toBe(true);
  const inpaint = tabs.find(button => button.textContent === 'Lokale Bildkorrektur');
  expect(inpaint).toBeDefined();
  await act(async () => inpaint!.click());
  expect(container.querySelector('.om-nb3-slider-meta > span')?.textContent).toBe('Vergleichen');
  expect(container.querySelector('[aria-label="Vergleichsregler für die lokale Bildkorrektur"]')).not.toBeNull();

  const upscale = tabs.find(button => button.textContent === '8K-Hochskalierung');
  expect(upscale).toBeDefined();
  await act(async () => upscale!.click());
  expect(container.querySelector('.om-nb3-slider-meta > span')?.textContent).toBe('Zoom');
  expect(container.querySelector('[aria-label="Zoomstufe beim Hochskalieren"]')).not.toBeNull();
});

it('leads with Seedance 2.6 and renders Nano Banana 3 and Happywan hubs with remix handoff and empty-state fallback', async () => {
  const { modelHubs } = await import('./modelHubs');
  expect(modelHubs.slice(0, 3).map(hub => hub.id)).toEqual(['seedance-2-6', 'nano-banana-3', 'happywan']);

  // Nano Banana 3 uses the dedicated interactive NanoBananaModelHubView.
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(
    <I18nProvider initialLocale="zh-CN">
      <ModelHub id="nano-banana-3" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={vi.fn()} onSettings={() => {}} />
    </I18nProvider>,
  ));
  expect(container.querySelector('h1')?.textContent).toContain('Nano Banana 3');
  expect(container.querySelector('.om-nb3-hero-banner')).toBeNull();
  expect(container.textContent).not.toMatch(/注册即赠送|100 Free Generations/i);
  expect(container.querySelector('.om-nb3-core')).not.toBeNull();
  act(() => root!.unmount());
  root = undefined;
  container.remove();

  // Happywan uses the showcase masonry hub with lightbox duration remix handoff and empty-state fallback.
  for (const hubId of ['happywan'] as const) {
    const hub = findModelHub(hubId)!;
    expect(hub.cases!.length).toBeGreaterThan(0);
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    const onScene = vi.fn();
    await act(async () => root!.render(
      <I18nProvider initialLocale="zh-CN">
        <ModelHub id={hubId} onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={onScene} onSettings={() => {}} />
      </I18nProvider>,
    ));

    expect(container.querySelector('h1')?.textContent).toBe(hub.latestModel);
    const cards = container.querySelectorAll<HTMLElement>('.om-hub-showcase-card');
    expect(cards.length).toBe(hub.cases!.length);
    const kindBadge = cards[0].querySelector<HTMLElement>('.om-hub-showcase-kind')!;
    const expectedModality = hubId === 'nano-banana-3' ? 'image' : 'video';
    expect(kindBadge.dataset.kind).toBe(expectedModality);

    await act(async () => cards[0].querySelector<HTMLButtonElement>('.om-hub-showcase-open')!.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const promptField = dialog.querySelector<HTMLElement>('.om-hub-lightbox-prompt-field')!;
    expect(promptField).not.toBeNull();
    const promptBox = promptField.querySelector<HTMLTextAreaElement>('textarea.om-hub-lightbox-prompt')!;
    expect(promptBox).not.toBeNull();
    expect(promptBox.value.length).toBeGreaterThan(0);
    await act(async () => {
      promptField.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(promptBox);
    if (hubId === 'happywan') {
      const expectedDuration = Math.round(hub.cases![0].durationSec ?? 5);
      expect(dialog.querySelector('.om-hub-lightbox-chips')?.textContent).toContain(`${expectedDuration} 秒`);
      await act(async () => dialog.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!.click());
      expect(onScene).toHaveBeenCalledOnce();
      const [destination, draft] = onScene.mock.calls[0];
      expect(destination.scene.modality).toBe('video');
      expect(draft).toMatchObject({
        modality: 'video',
        prompt: promptBox.value,
        references: [],
        shotPreferences: { duration: expectedDuration },
      });
    } else {
      await act(async () => dialog.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!.click());
      expect(onScene).toHaveBeenCalledOnce();
      const [destination, draft] = onScene.mock.calls[0];
      expect(destination.scene.modality).toBe('image');
      expect(draft).toMatchObject({ modality: 'image', prompt: promptBox.value, references: [] });
    }

    act(() => root!.unmount());
    root = undefined;
    container.remove();

    // Empty showcase array still stays on the showcase layout with a clean empty state instead of falling back to Gemini 4.
    const originalCases = hub.cases;
    hub.cases = [];
    try {
      container = document.createElement('div'); document.body.append(container);
      root = createRoot(container);
      await act(async () => root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ModelHub id={hubId} onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
        </I18nProvider>,
      ));
      expect(container.querySelector('.om-model-hub-showcase')).not.toBeNull();
      expect(container.querySelector('.om-hub-showcase-empty')?.textContent).toContain('模板持续上新中');
    } finally {
      hub.cases = originalCases;
    }
    act(() => root!.unmount());
    root = undefined;
    container.remove();
  }
});

it('keeps the BF pill impression entry_id aligned with the first click when account status resolves afterwards', async () => {
  await loadReportingTransport();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in' })));
  vi.mocked(trackMotion).mockClear();
  const prevState = account.state;
  try {
    account.state = null;
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));

    const tracked = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({
      event,
      properties: properties as Record<string, unknown>,
    }));
    expect(tracked().some(item => item.event === 'surface_view' && item.properties.hook_id === 'model_hub_bf_pill')).toBe(false);

    const pill = container.querySelector<HTMLAnchorElement>('.om-hub-promo-pill')!;
    expect(pill).not.toBeNull();
    pill.addEventListener('click', event => event.preventDefault());
    const initialHref = pill.href;
    await act(async () => {
      pill.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(pill.href).not.toBe(initialHref);

    const click = tracked().find(item => item.event === 'ui_click' && item.properties.hook_id === 'model_hub_bf_pill');
    expect(click).toBeDefined();
    const clickedEntryId = String(click!.properties.entry_id);

    account.state = 'signed-in';
    await act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));

    const impressions = tracked().filter(item => item.event === 'surface_view' && item.properties.hook_id === 'model_hub_bf_pill');
    expect(impressions).toHaveLength(1);
    expect(impressions[0].properties).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_header',
      element: 'banner',
      hook_id: 'model_hub_bf_pill',
      entry_id: clickedEntryId,
      hub_id: 'seedance-2-5',
      signed_in: true,
    });
  } finally {
    account.state = prevState;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('resolves the hub against live authorization and keeps scoped grants in the requested family', async () => {
  const { buildOpenDesignPreviewModels } = await import('../../../shared/opendesign-preview-catalog');
  const { isModelRunnableOnProvider } = await import('../../../shared/gateway');
  const preview = buildOpenDesignPreviewModels().find(candidate => candidate.modelId === 'nano-banana-3-lite')!;
  const lite = { ...preview, source: 'live' as const };
  const flagship = { ...lite, id: 'opendesign:nano-banana-3', modelId: 'nano-banana-3', label: 'Nano Banana 3' };
  const other = { ...lite, id: 'opendesign:other', modelId: 'other', label: 'Another model' };
  const destination = mediaEditorDestination('text-to-image');
  const free: import('../../../shared/gateway').ProviderState = {
    id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
    credentialSource: 'environment' as const, verification: 'verified' as const, reason: '',
    plan: 'free', mediaEntitlement: 'not-included' as const, signupGrantState: 'active' as const,
    signupGrantExpiresAt: new Date(Date.now() + 3600_000).toISOString(), entitledModelIds: [lite.id],
  };
  const resolve = (models: typeof lite[], provider = free) => creationModels({
    mode: 'opendesign', models, status: { routes: { image: other.id }, providers: [provider], agents: [], capabilities: [] },
  }, 'image', null, destination, 0, 'hub:nano-banana-3');
  expect(resolve([flagship, other, lite]).selected?.id).toBe(lite.id);
  expect(resolve([flagship, other]).selected).toBeUndefined();
  expect(resolve([lite, flagship], { ...free, hasWalletBalance: true }).selected?.id).toBe(flagship.id);
  expect(resolve([flagship], { ...free, plan: 'go', entitledModelIds: [flagship.id] }).selected?.id).toBe(flagship.id);
  expect(isModelRunnableOnProvider(preview, [free])).toBe(false);
  expect(isModelRunnableOnProvider(lite, [{ ...free, plan: undefined, mediaEntitlement: 'unknown', signupGrantState: undefined, entitledModelIds: undefined }])).toBe(false);
  expect(isModelRunnableOnProvider(flagship, [free])).toBe(false);
  expect(isModelRunnableOnProvider(lite, [{ ...free, signupGrantExpiresAt: '2020-01-01T00:00:00Z' }])).toBe(false);
  expect(resolve([flagship, lite], { ...free, plan: undefined, mediaEntitlement: 'unknown',
    signupGrantState: 'unknown', entitledModelIds: [flagship.id] }).selected?.id).toBe(flagship.id);
  expect(resolve([lite], { ...free, entitledModelIds: [], signupGrantState: 'unknown' }).selected).toBeUndefined();
  expect(resolve([other], { ...free, plan: 'plus', mediaEntitlement: 'included' }).selected?.id).toBe(other.id);
  const usage = {
    enabled: true, status: 'active' as const, expiresAt: null, balanceUsd: '0.08', defaultImageModelId: lite.modelId,
    models: [{ publicModelId: lite.modelId, requestKind: 'image_generations' as const }],
  };
  const scoped = { ...free, plan: 'go', signupGrantOnlyModelIds: [lite.id], entitledModelIds: [lite.id, flagship.id] };
  const fromHub = (models: typeof lite[], pin?: string) => creationModels({
    mode: 'opendesign', models, status: { routes: {}, providers: [scoped], agents: [], capabilities: [] },
  }, 'image', pin, destination, 0, 'hub:nano-banana-3', usage);
  expect(fromHub([flagship, lite]).selected?.id).toBe(lite.id);
  expect(fromHub([flagship]).selected).toBeUndefined();
  expect(fromHub([flagship, lite], flagship.id).selected?.id).toBe(flagship.id);
  expect(fromHub([lite], flagship.id).selected).toBeUndefined();
  expect(fromHub([lite], 'account:nano-banana-3').selected).toBeUndefined();
  expect(resolve([flagship], { ...free, credentialSource: 'stored', entitledModelIds: [] }).selected?.id).toBe(flagship.id);
  expect(resolve([flagship, lite], { ...free, entitledModelIds: [flagship.id], signupGrantOnlyModelIds: [flagship.id] }).selected?.id).toBe(flagship.id);
  expect(resolve([lite, flagship], { ...free, plan: 'plus', mediaEntitlement: 'included' }).selected?.id).toBe(flagship.id);
});

it.each(['missing', 'failed', 'none', 'active', 'wallet'] as const)('shows signup gift copy only for a known signed-in account gift (%s)', async state => {
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  setCachedCloudDisklessMode(true);
  try {
    account.state = 'signed-in';
    account.plan = 'free';
    account.error = state === 'failed';
    if (state === 'wallet') catalogState.catalog = { ...defaultCatalog, status: { ...defaultCatalog.status, providers: [{
      id: 'opendesign', credentialSource: 'environment', available: true, plan: 'free',
      mediaEntitlement: 'not-included', hasWalletBalance: true,
    }] } };
    account.signupGrant = state === 'none' || state === 'wallet' ? null : state === 'missing' ? undefined : {
      status: 'active', remainingUsd: '0.08', expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      allowedModels: ['nano-banana-3-lite'],
    };
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<I18nProvider initialLocale="en">
      <ModelHub id="nano-banana-3" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
    </I18nProvider>));
    expect(container.textContent).not.toContain('Signup gift status is unavailable.');
    expect(container.textContent).not.toContain('Standard Free signup gift:');
    expect(container.textContent?.includes('Shared signup gift remaining:')).toBe(state === 'active');
    expect(container.textContent?.includes('No active signup gift remains.')).toBe(state === 'none');
  } finally {
    setCachedCloudDisklessMode(false);
  }
});

it('hands a hosted guest NB3 template to the login-return composer without pinning a public preview', async () => {
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  setCachedCloudDisklessMode(true);
  try {
    account.state = 'signed-out';
    const { buildOpenDesignPreviewModels } = await import('../../../shared/opendesign-preview-catalog');
    const preview = buildOpenDesignPreviewModels().find(candidate => candidate.modelId === 'nano-banana-3-lite')!;
    catalogState.catalog = { ...defaultCatalog, models: [preview] };
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    const onScene = vi.fn();
    await act(async () => root!.render(<I18nProvider initialLocale="en">
      <ModelHub id="nano-banana-3" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={onScene} onSettings={() => {}} />
    </I18nProvider>));
    expect(container.textContent).not.toContain('Nano Banana 3 Lite generates 1K images');
    expect(container.textContent).not.toContain('Standard Free signup gift:');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-hub-showcase-open')!.click());
    const prompt = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!.value;
    await act(async () => document.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!.click());
    const [destination, draft] = onScene.mock.calls[0];
    expect(destination.model).toBeNull();
    expect(draft).toMatchObject({ preferredModel: 'hub:nano-banana-3', prompt, references: [] });
    expect(draft.model).toBeUndefined();
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('hides the Model Hub Year-End discount pill and skips its impression for Ultra subscribers', async () => {
  await loadReportingTransport();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));
  vi.mocked(trackMotion).mockClear();
  const prevState = account.state;
  const prevPlan = account.plan;
  try {
    account.state = 'signed-in';
    account.plan = 'ultra';
    container = document.createElement('div'); document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));
    expect(container.querySelector('.om-hub-promo-pill')).toBeNull();
    const impressions = vi.mocked(trackMotion).mock.calls.filter(([event, properties]) =>
      event === 'surface_view' && (properties as { hook_id?: string }).hook_id === 'model_hub_bf_pill',
    );
    expect(impressions).toHaveLength(0);
  } finally {
    account.state = prevState;
    account.plan = prevPlan;
    vi.useRealTimers();
  }
});

it('preserves Seedance 2.6 preview selection when remixing from Model Hub in standalone signed-out mode', async () => {
  const standaloneSignedOutCatalog = {
    models: [
      { id: 'atlascloud:seedance-2.0', provider: 'atlascloud', modelId: 'seedance-2.0', label: 'Seedance 2.0', modality: 'video', mode: 'text-to-video', source: 'builtin' },
      { id: 'fal:wan-2.2', provider: 'fal', modelId: 'wan-2.2', label: 'Wan 2.2', modality: 'video', mode: 'text-to-video', source: 'builtin' },
    ],
    status: {
      providers: [
        { id: 'account', label: 'OpenDesign', configured: false, available: false },
        { id: 'opendesign', label: 'OpenDesign Cloud', configured: false, available: false },
        { id: 'atlascloud', label: 'Atlas Cloud', configured: false, available: false },
        { id: 'fal', label: 'fal.ai', configured: false, available: false },
      ],
      routes: {},
      agents: [],
      capabilities: [],
    },
  };
  catalogState.catalog = standaloneSignedOutCatalog;
  const onScene = vi.fn();
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(
    <I18nProvider initialLocale="en">
      <ModelHub id="seedance-2-6" onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={onScene} onSettings={() => {}} />
    </I18nProvider>,
  ));

  // 1. Clicking Remix this preserves hub:seedance-2-6 and resolves to Seedance 2.6 preview (not Seedance 2.5).
  await act(async () => container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!.click());
  const [remixDest, remixDraft] = onScene.mock.calls[0];
  expect(remixDest.model).toBeNull();
  expect(remixDraft.preferredModel).toBe('hub:seedance-2-6');
  const remixResolved = creationModels(
    standaloneSignedOutCatalog as Parameters<typeof creationModels>[0],
    'video',
    remixDest.model,
    remixDest,
    0,
    remixDraft.preferredModel,
  );
  expect(remixResolved.preferred?.id).toBe('account:doubao-seedance-2-6-261215');

  // 2. Clicking the primary hub CTA also preserves hub:seedance-2-6 instead of falling back to Seedance 2.5.
  onScene.mockClear();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-hub-editorial-cta')!.click());
  const [heroDest, heroDraft] = onScene.mock.calls[0];
  expect(heroDest.model).toBeNull();
  expect(heroDraft.preferredModel).toBe('hub:seedance-2-6');
  const heroResolved = creationModels(
    standaloneSignedOutCatalog as Parameters<typeof creationModels>[0],
    'video',
    heroDest.model,
    heroDest,
    0,
    heroDraft.preferredModel,
  );
  expect(heroResolved.preferred?.id).toBe('account:doubao-seedance-2-6-261215');
});

it('hides the non-showcase View plans CTA for signed-in team non-owners while keeping it for owners', async () => {
  account.state = 'signed-in';
  account.plan = 'free';
  account.activeWorkspace = { id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role: 'editor', workspaceType: 'team' };
  await render();
  const teamPath = container.querySelector('.om-model-hub-path[data-recommended="true"]');
  expect(teamPath?.textContent).toContain('Contact your workspace owner');
  expect(teamPath?.querySelector('button')).toBeNull();

  act(() => root!.unmount());
  root = undefined;
  container.remove();

  account.activeWorkspace = { id: 'ws-personal', slug: 'personal', name: 'Personal', role: 'owner', workspaceType: 'personal' };
  await render();
  const ownerPath = container.querySelector('.om-model-hub-path[data-recommended="true"]');
  expect(ownerPath?.querySelector('button')?.textContent).toContain('View plans');
});
