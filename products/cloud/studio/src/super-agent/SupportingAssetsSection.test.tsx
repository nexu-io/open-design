// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentArtifact, SuperAgentLiveMediaJob } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { languages, translate } from '../i18n/messages';
import {
  LiveMediaShelf,
  SupportingAssetsSection,
  clampSupportingVisualRatio,
  formatLiveMediaStageLabel,
  formatSupportingAudioClock,
} from './SupportingAssetsSection';
import { resolveLiveMediaStudioId } from './chatStudioId';
import { closeMonetizationGate } from '../motion/monetization/monetizationGateBus';

const mockUseModelThumbnail = vi.fn((_src?: string, _enabled?: boolean) => ({
  thumbnailUrl: null as string | null,
  loading: false,
}));

vi.mock('../motion/ModelAssetPreview', () => ({
  ModelAssetPreview: ({ src, title, animation }: { src: string; title: string; animation?: string }) => (
    <div data-testid="mock-model-preview" data-model-src={src} data-model-title={title} data-animation={animation ?? ''} />
  ),
}));

vi.mock('../motion/modelThumbnail', () => ({
  useModelThumbnail: (src?: string, enabled?: boolean) => mockUseModelThumbnail(src, enabled),
}));

vi.mock('../components/ui/VideoFrameThumbnail', () => ({
  VideoFrameThumbnail: ({ src }: { src: string }) => <div data-testid="mock-video-thumb" data-src={src} />,
}));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('SupportingAssetsSection helpers', () => {
  it('clamps visual aspect ratios to [2/3, 16/9] and uses contain for extreme strips, transparent PNGs, and 3D', () => {
    const portrait = clampSupportingVisualRatio(1080, 1920, 'asset-image');
    expect(portrait.ratio).toBeCloseTo(2 / 3, 4);
    expect(portrait.fit).toBe('cover');

    const landscape = clampSupportingVisualRatio(1920, 1080, 'asset-image');
    expect(landscape.ratio).toBeCloseTo(16 / 9, 4);
    expect(landscape.fit).toBe('cover');

    const strip = clampSupportingVisualRatio(2000, 400, 'asset-image');
    expect(strip.ratio).toBeCloseTo(16 / 9, 4);
    expect(strip.fit).toBe('contain');

    const cutout = clampSupportingVisualRatio(1024, 1024, 'asset-image', true);
    expect(cutout.ratio).toBe(1);
    expect(cutout.fit).toBe('contain');

    const model = clampSupportingVisualRatio(1920, 1080, 'asset-3d');
    expect(model.ratio).toBe(1);
    expect(model.fit).toBe('contain');
  });

  it('formats sub-second SFX durations cleanly instead of 0:00', () => {
    expect(formatSupportingAudioClock(0.48, true)).toBe('0.5s');
    expect(formatSupportingAudioClock(0.12, true)).toBe('0.1s');
    expect(formatSupportingAudioClock(24, false)).toBe('0:24');
    expect(formatSupportingAudioClock(2, false)).toBe('0:02');
  });
});

describe('SupportingAssetsSection component', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
    mockUseModelThumbnail.mockReset().mockReturnValue({ thumbnailUrl: null, loading: false });
    vi.restoreAllMocks();
  });

  it('renders the visual rail and inline audio, and opens visual assets in the Viewer', async () => {
    mockUseModelThumbnail.mockReturnValue({
      thumbnailUrl: 'data:image/png;base64,fake3drender',
      loading: false,
    });
    const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const pauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    });

    const onOpenArtifactId = vi.fn();
    const assets: SuperAgentArtifact[] = [
      {
        id: 'asset:img-cover:v1',
        kind: 'asset-image',
        title: 'Pond Cover',
        subtitle: 'account:gpt-image-2',
        assetId: 'img-cover',
        versionId: 'v1',
        url: '/motion-api/assets/img-cover/versions/v1/file',
        width: 1024,
        height: 1536,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'asset:img-duck:v1',
        kind: 'asset-image',
        title: 'Duck Concept',
        subtitle: 'account:gpt-image-2',
        assetId: 'img-duck',
        versionId: 'v1',
        url: '/motion-api/assets/img-duck/versions/v1/file',
        width: 1024,
        height: 1024,
        transparent: true,
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'asset:glb-duck:v1',
        kind: 'asset-3d',
        title: 'Yellow Duck 3D',
        subtitle: 'script:opendesign-3d',
        assetId: 'glb-duck',
        versionId: 'v1',
        url: '/motion-api/assets/glb-duck/versions/v1/file',
        previewUrl: '/motion-api/assets/img-duck/versions/v1/file',
        sizeBytes: 1_500_000,
        animationCount: 2,
        triangleCount: 18_400,
        createdAt: 3,
        updatedAt: 3,
      },
      {
        id: 'asset:sfx-coin:v1',
        kind: 'asset-audio',
        title: 'Coin Ding',
        subtitle: 'account:elevenlabs-sound-v3',
        assetId: 'sfx-coin',
        versionId: 'v1',
        url: '/motion-api/assets/sfx-coin/versions/v1/file',
        durationSec: 0.48,
        audioKind: 'sfx',
        waveform: [12, 85, 64, 30, 18, 10],
        createdAt: 4,
        updatedAt: 4,
      },
      {
        id: 'asset:bgm-pond:v1',
        kind: 'asset-audio',
        title: 'Pond Stroll',
        subtitle: 'account:elevenlabs-music-v2',
        assetId: 'bgm-pond',
        versionId: 'v1',
        url: '/motion-api/assets/bgm-pond/versions/v1/file',
        durationSec: 42,
        audioKind: 'music',
        waveform: [30, 50, 72, 60, 80, 48],
        createdAt: 5,
        updatedAt: 5,
      },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <SupportingAssetsSection
            assets={assets}
            onOpenArtifactId={onOpenArtifactId}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    // 5 assets show no filter pills or audio collapse toggle
    expect(container.querySelector('.om-sa-supporting-filters')).toBeNull();
    expect(container.querySelector('.om-sa-supporting-expand-btn')).toBeNull();

    // Horizontal visual rail (3 cards) appears above audio list (2 rows)
    const visualRail = container.querySelector('.om-sa-visual-rail')!;
    const audioList = container.querySelector('.om-sa-audio-list')!;
    expect(visualRail.querySelectorAll('.om-sa-visual-card')).toHaveLength(3);
    expect(audioList.querySelectorAll('.om-sa-audio-row')).toHaveLength(2);
    expect(visualRail.compareDocumentPosition(audioList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Every visual card renders a top-left modality badge ("图片" for images, "3D" for 3D)
    const badges = Array.from(visualRail.querySelectorAll('.om-sa-visual-type-badge')).map(el => el.textContent?.trim());
    expect(badges).toEqual(['图片', '图片', '3D']);

    // Raw routing IDs never leak into visible card copy
    expect(container.textContent).not.toContain('script:opendesign-3d');
    expect(container.textContent).not.toContain('account:');

    // 3D card displays the real offscreen-rendered 3D model snapshot instead of duplicating the 2D reference image
    const card3d = container.querySelector('.om-sa-visual-card[data-kind="asset-3d"]')!;
    expect(card3d.querySelector('img.om-sa-visual-3d-render')?.getAttribute('src')).toBe('data:image/png;base64,fake3drender');
    expect(card3d.textContent).toContain('1.4 MB');
    expect(card3d.textContent).toContain('含动画');

    // Sub-second SFX displays "0.5s" instead of "0:00" and resets waveform highlight cleanly on ended
    const audioRows = container.querySelectorAll('.om-sa-audio-row');
    expect(audioRows[0].textContent).toContain('音效');
    expect(audioRows[0].textContent).toContain('0.5s');
    expect(audioRows[0].textContent).not.toContain('0:00');
    expect(audioRows[0].querySelectorAll('.om-sa-audio-wave-btn rect')).toHaveLength(20);
    expect(audioRows[1].textContent).toContain('配乐');
    expect(audioRows[1].textContent).toContain('0:42');

    // Play -> ended resets played bars back to 0 (no stuck green waveform)
    const sfxAudio = audioRows[0].querySelector('audio') as HTMLAudioElement;
    await act(async () => {
      (audioRows[0].querySelector('.om-sa-audio-play-btn') as HTMLButtonElement).click();
    });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(onOpenArtifactId).not.toHaveBeenCalled();
    await act(async () => {
      sfxAudio.dispatchEvent(new Event('ended'));
    });
    expect(audioRows[0].querySelectorAll('.om-sa-audio-bar-played')).toHaveLength(0);
    expect(audioRows[0].querySelector('.om-sa-audio-time')?.textContent).toBe('0.5s');

    await act(async () => {
      (card3d.querySelector('.om-sa-visual-card-trigger') as HTMLButtonElement).click();
    });
    const imageButtons = visualRail.querySelectorAll<HTMLButtonElement>('.om-sa-visual-card[data-kind="asset-image"] .om-sa-visual-card-trigger');
    for (const button of imageButtons) {
      await act(async () => button.click());
    }
    expect(onOpenArtifactId.mock.calls).toEqual([
      ['asset:glb-duck:v1'], ['asset:img-cover:v1'], ['asset:img-duck:v1'],
    ]);
    expect(document.querySelector('.om-sa-lightbox-popup')).toBeNull();

    act(() => root!.unmount());
    root = null;
    expect(pauseSpy).toHaveBeenCalled();
  });

  it('keeps all visual items in a horizontal scrollable rail with left/right buttons, modality filter pills, and audio folding for large batches', async () => {
    const assets: SuperAgentArtifact[] = [];
    for (let i = 1; i <= 7; i += 1) {
      assets.push({
        id: `asset:img-${i}:v1`,
        kind: 'asset-image',
        title: `Scene Art ${i}`,
        url: `/motion-api/assets/img-${i}/versions/v1/file`,
        width: i % 2 === 0 ? 1024 : 1600,
        height: i % 2 === 0 ? 1536 : 900,
        createdAt: i,
        updatedAt: i,
      });
    }
    for (let i = 1; i <= 3; i += 1) {
      assets.push({
        id: `asset:glb-${i}:v1`,
        kind: 'asset-3d',
        title: `Prop 3D ${i}`,
        url: `/motion-api/assets/glb-${i}/versions/v1/file`,
        sizeBytes: 900_000,
        createdAt: 10 + i,
        updatedAt: 10 + i,
      });
    }
    for (let i = 1; i <= 6; i += 1) {
      assets.push({
        id: `asset:aud-${i}:v1`,
        kind: 'asset-audio',
        title: `Track ${i}`,
        url: `/motion-api/assets/aud-${i}/versions/v1/file`,
        durationSec: 5 * i,
        audioKind: i === 1 ? 'music' : 'sfx',
        createdAt: 20 + i,
        updatedAt: 20 + i,
      });
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={assets}
            onOpenArtifactId={vi.fn()}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // All 10 visual items sit in the single-row horizontal rail; audio folds to 4 + toggle for remaining 2
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(10);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(4);
    const expandAudioBtn = container.querySelector<HTMLButtonElement>('.om-sa-supporting-expand-btn')!;
    expect(expandAudioBtn.textContent).toContain('Show 2 more audio');

    // Modality filter pills show only non-empty buckets
    const filterTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-sa-supporting-filter-pill'));
    expect(filterTabs.map(btn => btn.textContent?.trim())).toEqual(['All', 'Images7', '3D3', 'Audio6']);

    // Simulate horizontal overflow -> right scroll button appears and scrolls the rail, then left scroll button appears
    const rail = container.querySelector<HTMLDivElement>('.om-sa-visual-rail')!;
    const scrollBySpy = vi.fn(({ left }: { left?: number }) => {
      rail.scrollLeft = Math.max(0, rail.scrollLeft + (left ?? 0));
      rail.dispatchEvent(new Event('scroll'));
    });
    Object.defineProperty(rail, 'clientWidth', { configurable: true, value: 420 });
    Object.defineProperty(rail, 'scrollWidth', { configurable: true, value: 1800 });
    (rail as unknown as { scrollBy: typeof scrollBySpy }).scrollBy = scrollBySpy;

    await act(async () => {
      rail.dispatchEvent(new Event('scroll'));
    });

    const nextBtn = container.querySelector<HTMLButtonElement>('.om-sa-rail-nav--next');
    expect(nextBtn).toBeTruthy();
    expect(container.querySelector('.om-sa-rail-nav--prev')).toBeNull();

    await act(async () => nextBtn!.click());
    expect(scrollBySpy).toHaveBeenCalledTimes(1);
    expect(rail.scrollLeft).toBeGreaterThan(0);
    expect(container.querySelector('.om-sa-rail-nav--prev')).toBeTruthy();

    // Expand audio -> reveals all 6 audio tracks inside bounded scrollable list
    await act(async () => expandAudioBtn.click());
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(6);
    expect(container.querySelector('.om-sa-audio-list')?.getAttribute('data-scrollable')).toBe('true');

    // Filter to 3D -> shows only 3D cards and hides audio rows
    const tab3d = filterTabs.find(btn => btn.textContent?.includes('3D'))!;
    await act(async () => tab3d.click());
    expect(container.querySelectorAll('.om-sa-visual-card')).toHaveLength(3);
    expect(container.querySelectorAll('.om-sa-audio-row')).toHaveLength(0);
  });

  it('opens a supporting video directly in the Viewer', async () => {
    const onOpenArtifactId = vi.fn();
    const videoArtifact: SuperAgentArtifact = {
      id: 'asset:vid-sup-1',
      kind: 'asset-video',
      title: 'Boss Intro Clip',
      assetId: 'vid-sup-1',
      versionId: 'v-1',
      url: '/motion-api/assets/vid-sup-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={[videoArtifact]}
            onOpenArtifactId={onOpenArtifactId}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const trigger = container.querySelector<HTMLButtonElement>('.om-sa-visual-card[data-kind="asset-video"] .om-sa-visual-card-trigger')!;
    await act(async () => trigger.click());
    await flush();

    expect(onOpenArtifactId).toHaveBeenCalledExactlyOnceWith(videoArtifact.id);
    expect(document.querySelector('.om-sa-lightbox-popup')).toBeNull();
  });

  it('renders synchronized dot-matrix particle canvases on active live visual and audio generation cards without altering failed cards', async () => {
    const now = Date.now();
    const jobs: SuperAgentLiveMediaJob[] = [
      {
        id: 'job-img-1',
        capabilityId: 'image.generate',
        modality: 'image',
        title: 'Hero Sprite',
        state: 'running',
        stage: 'generating',
        startedAt: now - 4000,
        updatedAt: now,
      },
      {
        id: 'job-aud-1',
        capabilityId: 'audio.bgm',
        modality: 'audio',
        title: 'Main Theme',
        state: 'running',
        stage: 'generating',
        startedAt: now - 2000,
        updatedAt: now,
      },
      {
        id: 'job-img-fail',
        capabilityId: 'image.generate',
        modality: 'image',
        title: 'Failed Sketch',
        state: 'failed',
        stage: 'failed',
        startedAt: now - 8000,
        updatedAt: now - 1000,
      },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <LiveMediaShelf
            jobs={jobs}
            completedArtifacts={[]}
            onOpenArtifactId={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const activeVisual = container.querySelector('.om-sa-visual-card--live[data-live-state="running"]');
    expect(activeVisual?.getAttribute('data-loading-scheme')).toBe('particles');
    expect(activeVisual?.querySelector('canvas.om-sa-particles-canvas')).toBeTruthy();
    expect(activeVisual?.querySelector('.om-sa-particles-stage-shimmer')).toBeTruthy();
    expect(activeVisual?.querySelector('.om-sa-live-media-progress')).toBeNull();

    const activeAudio = container.querySelector('.om-sa-audio-row--live[data-live-state="running"]');
    expect(activeAudio?.getAttribute('data-loading-scheme')).toBe('particles');
    expect(activeAudio?.querySelector('canvas.om-sa-particles-canvas')).toBeTruthy();
    expect(activeAudio?.querySelector('.om-sa-live-media-progress')).toBeNull();

    const failedVisual = container.querySelector('.om-sa-visual-card--live[data-live-state="failed"]');
    expect(failedVisual?.getAttribute('data-loading-scheme')).toBeNull();
    expect(failedVisual?.querySelector('canvas.om-sa-particles-canvas')).toBeNull();
    expect(failedVisual?.querySelector('.om-sa-live-visual-stage')).toBeTruthy();
  });

  it('renders 9 parallel video jobs (4 running + 5 plan-queued) as non-error particle loading cards with the non-blocking upgrade bar, studioId attribution, and zero per-card cancel buttons', async () => {
    closeMonetizationGate();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('settings/account')) {
          return Response.json({ state: 'signed-in', plan: 'free', billingUnavailable: false });
        }
        return Response.json({});
      }),
    );

    expect(resolveLiveMediaStudioId({ projectKind: 'game', intent: 'chat' })).toBe('game');
    expect(resolveLiveMediaStudioId({ projectKind: 'motion', intent: 'chat' })).toBe('motion');
    expect(resolveLiveMediaStudioId({ projectKind: undefined, intent: 'video' })).toBe('motion');
    expect(resolveLiveMediaStudioId({ projectKind: undefined, intent: 'design' })).toBe('design');
    expect(resolveLiveMediaStudioId({ projectKind: undefined, intent: 'chat' })).toBe('super_agent');

    const nineVideoJobs: SuperAgentLiveMediaJob[] = Array.from({ length: 9 }, (_, idx) => {
      const isRunning = idx < 4;
      return {
        id: `vid-shot-${idx + 1}`,
        modality: 'video',
        title: `Shot ${idx + 1}`,
        state: isRunning ? 'running' : 'queued',
        stage: isRunning ? 'generating' : 'queued_concurrency',
        ...(isRunning ? {} : { queueReason: 'concurrency_limit' as const }),
        concurrencyLimit: 4,
        startedAt: 1_000 + idx,
        updatedAt: 2_000 + idx,
      };
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    try {
      await act(async () => {
        root!.render(
          <I18nProvider initialLocale="zh-CN">
            <LiveMediaShelf
              jobs={nineVideoJobs}
              artifacts={[]}
              studioId="motion"
              onOpenArtifactId={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      await act(async () => {
        await flush();
      });

      // All 9 videos render as live loading cards (4 running + 5 queued, 0 failed error cards).
      expect(container.querySelectorAll('.om-sa-visual-card--live[data-live-state="running"]')).toHaveLength(4);
      const queuedCards = container.querySelectorAll('.om-sa-visual-card--live[data-live-state="queued"]');
      expect(queuedCards).toHaveLength(5);
      expect(container.querySelectorAll('.om-sa-visual-card--live[data-live-state="failed"]')).toHaveLength(0);
      for (const card of Array.from(queuedCards)) {
        expect(card.getAttribute('data-loading-scheme')).toBe('particles');
        expect(card.textContent).toContain('并发排队中，等待空闲槽位…');
        expect(card.querySelector('button[aria-label*="取消"]')).toBeNull();
      }

      // ConcurrencyQueueUpgradeBar is retired; concurrency limits route through the unified blocking modal / B6 card.
      expect(container.querySelector('[data-testid="concurrency-queue-upgrade-bar"]')).toBeNull();
    } finally {
      closeMonetizationGate();
      vi.unstubAllGlobals();
    }
  });

  it('recovers a failed visual thumbnail when the artifact URL updates to a post-commit version (OPEND-6755)', async () => {
    const baseArtifact: SuperAgentArtifact = {
      id: 'pilot-asset:chat-1:assets/star.png',
      kind: 'asset-image',
      title: 'Red Star',
      url: '/cloud-api/super-agent/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fstar.png&raw=1&v=req-mid-turn',
      previewUrl: '/cloud-api/super-agent/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fstar.png&raw=1&v=req-mid-turn',
      createdAt: 1000,
      updatedAt: 1000,
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={[baseArtifact]}
            onOpenArtifactId={vi.fn()}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const firstImg = container.querySelector<HTMLImageElement>('.om-sa-visual-card-img');
    expect(firstImg?.getAttribute('src')).toBe(baseArtifact.url);

    // Simulate a mid-turn 404 before Shelf commit.
    await act(async () => {
      firstImg!.dispatchEvent(new Event('error'));
    });
    await flush();
    expect(container.querySelector('.om-sa-visual-card-img')).toBeNull();

    // Once Pilot commits the turn to Shelf, the artifact URL advances to the committed version.
    // Simulate a synchronously-complete image on remount to verify the layout effect clears the skeleton immediately.
    const completeDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete');
    const widthDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalWidth');
    const heightDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalHeight');
    Object.defineProperty(HTMLImageElement.prototype, 'complete', { configurable: true, get: () => true });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => 512 });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', { configurable: true, get: () => 512 });
    try {
      const committedUrl = '/cloud-api/super-agent/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fstar.png&raw=1&v=rev-2';
      await act(async () => {
        root!.render(
          <I18nProvider initialLocale="en">
            <SupportingAssetsSection
              assets={[{ ...baseArtifact, url: committedUrl, previewUrl: committedUrl, updatedAt: 2000 }]}
              onOpenArtifactId={vi.fn()}
              onOpenInAssets={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      await flush();

      const refreshedImg = container.querySelector<HTMLImageElement>('.om-sa-visual-card-img');
      expect(refreshedImg?.getAttribute('src')).toBe(committedUrl);
      expect(refreshedImg?.getAttribute('data-loaded')).toBe('true');
      expect(container.querySelector('.om-sa-visual-skeleton')).toBeNull();
    } finally {
      if (completeDesc) Object.defineProperty(HTMLImageElement.prototype, 'complete', completeDesc);
      else delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).complete;
      if (widthDesc) Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', widthDesc);
      else delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).naturalWidth;
      if (heightDesc) Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', heightDesc);
      else delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).naturalHeight;
    }
  });

  it('formats submitting, generating, queued, and remote_ready live media stages cleanly across all 10 non-English locales', () => {
    const tEn = (key: string) => translate('en', key);
    const tZh = (key: string) => translate('zh-CN', key);
    const baseJob: SuperAgentLiveMediaJob = {
      id: 'job-stage-1',
      modality: 'audio',
      capabilityId: 'music',
      title: 'Battle BGM',
      state: 'running',
      stage: 'submitting',
      startedAt: 1_000,
      updatedAt: 1_000,
    };

    expect(formatLiveMediaStageLabel(tEn, baseJob)).toBe('Starting generation…');
    expect(formatLiveMediaStageLabel(tZh, baseJob)).toBe('正在启动生成…');
    expect(formatLiveMediaStageLabel(tEn, { ...baseJob, stage: 'generating' })).toBe('Generating music…');
    expect(formatLiveMediaStageLabel(tEn, { ...baseJob, capabilityId: 'sound-effects', stage: 'generating' })).toBe('Generating sound effect…');
    expect(formatLiveMediaStageLabel(tEn, { ...baseJob, state: 'queued', stage: 'queued' })).toBe('Queued…');
    expect(formatLiveMediaStageLabel(tEn, { ...baseJob, state: 'queued', stage: 'queued_concurrency', queueReason: 'concurrency_limit' })).toBe('Queued · waiting for slot…');
    expect(formatLiveMediaStageLabel(tEn, { ...baseJob, state: 'queued', stage: 'queued_busy', queueReason: 'server_busy' })).toBe('Service busy · retrying automatically…');
    // Stale numeric progress must never pollute remote_ready stage copy.
    expect(formatLiveMediaStageLabel(tEn, { ...baseJob, stage: 'remote_ready', progress: 85 })).toBe('Generated · waiting to save…');
    expect(formatLiveMediaStageLabel(tZh, { ...baseJob, stage: 'remote_ready', progress: 85 })).toBe('已生成，等待写入工程…');

    const requiredStageKeys = [
      'Starting generation…',
      'Generating music…',
      'Generating sound effect…',
      'Queued…',
      'Queued · waiting for slot…',
      'Service busy · retrying automatically…',
      'Generated · waiting to save…',
    ];
    for (const { locale } of languages) {
      if (locale === 'en') continue;
      for (const key of requiredStageKeys) {
        const localized = translate(locale, key);
        expect(localized.trim(), `${locale}: ${key}`).not.toBe('');
        expect(localized, `${locale}: ${key}`).not.toBe(key);
      }
    }
  });

  it('renders remote_ready visual and audio cards calmly with zero particle rAF, zero spinners, frozen elapsed duration, and rank ordering', async () => {
    vi.useFakeTimers();
    const baseTime = 1_700_000_000_000;
    vi.setSystemTime(baseTime);

    const jobs: SuperAgentLiveMediaJob[] = [
      {
        id: 'vis-superseded',
        modality: 'image',
        title: 'Superseded Art',
        state: 'failed',
        stage: 'failed',
        superseded: true,
        startedAt: baseTime - 40_000,
        updatedAt: baseTime - 35_000,
        finishedAt: baseTime - 35_000,
      },
      {
        id: 'vis-completed',
        modality: 'image',
        title: 'Saved Sprite',
        state: 'completed',
        stage: 'completed',
        artifactId: 'asset:saved:v1',
        previewUrl: assetMediaUrl('saved', 'v1'),
        startedAt: baseTime - 30_000,
        updatedAt: baseTime - 20_000,
        finishedAt: baseTime - 20_000,
      },
      {
        id: 'vis-failed',
        modality: 'image',
        title: 'Failed Sprite',
        state: 'failed',
        stage: 'failed',
        startedAt: baseTime - 25_000,
        updatedAt: baseTime - 18_000,
        finishedAt: baseTime - 18_000,
      },
      {
        id: 'vis-remote-ready',
        modality: 'image',
        title: 'Ready On Remote',
        state: 'running',
        stage: 'remote_ready',
        startedAt: baseTime - 15_000,
        remoteCompletedAt: baseTime - 12_000,
        updatedAt: baseTime - 12_000,
      },
      {
        id: 'vis-submitting',
        modality: 'image',
        title: 'Starting Sprite',
        state: 'running',
        stage: 'submitting',
        startedAt: baseTime - 2_000,
        updatedAt: baseTime,
      },
      {
        id: 'aud-remote-ready',
        modality: 'audio',
        capabilityId: 'music',
        title: 'Boss BGM',
        state: 'running',
        stage: 'remote_ready',
        startedAt: baseTime - 10_000,
        remoteCompletedAt: baseTime - 6_000,
        updatedAt: baseTime - 6_000,
      },
      {
        id: 'aud-remote-ready-no-ts',
        modality: 'audio',
        capabilityId: 'sound-effects',
        title: 'Jump SFX',
        state: 'running',
        stage: 'remote_ready',
        startedAt: baseTime - 9_000,
        updatedAt: baseTime - 5_000,
      },
      {
        id: 'aud-active',
        modality: 'audio',
        capabilityId: 'sound-effects',
        title: 'Coin SFX',
        state: 'running',
        stage: 'generating',
        startedAt: baseTime - 3_000,
        updatedAt: baseTime,
      },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    try {
      await act(async () => {
        root!.render(
          <I18nProvider initialLocale="zh-CN">
            <LiveMediaShelf
              jobs={jobs}
              artifacts={[]}
              onOpenArtifactId={vi.fn()}
            />
          </I18nProvider>,
        );
      });

      // Visual rail priority order: active (0) -> remote_ready (1) -> failed (2) -> completed (3) -> superseded (4).
      const visualCards = Array.from(container.querySelectorAll('.om-sa-visual-rail .om-sa-visual-card'));
      expect(visualCards.map(el => el.querySelector('.om-sa-visual-card-title')?.textContent)).toEqual([
        'Starting Sprite',
        'Ready On Remote',
        'Failed Sprite',
        'Saved Sprite',
        'Superseded Art',
      ]);

      // remote_ready visual card: calm static emblem, no particle canvas, frozen 3s elapsed badge.
      const readyVisual = visualCards[1]!;
      expect(readyVisual.getAttribute('data-live-state')).toBe('running');
      expect(readyVisual.getAttribute('data-live-stage')).toBe('remote_ready');
      expect(readyVisual.getAttribute('data-loading-scheme')).toBeNull();
      expect(readyVisual.querySelector('canvas.om-sa-particles-canvas')).toBeNull();
      expect(readyVisual.querySelector('.om-sa-spin')).toBeNull();
      expect(readyVisual.querySelector('[data-odui-icon="checkbox-circle-line"]')).toBeTruthy();
      expect(readyVisual.textContent).toContain('已生成，等待写入工程…');
      expect(readyVisual.querySelector('.om-sa-live-media-timer')?.textContent).toBe('3s');

      // Audio list priority order: active (0) -> remote_ready (1).
      const audioRows = Array.from(container.querySelectorAll('.om-sa-audio-list .om-sa-audio-row'));
      expect(audioRows.map(el => el.querySelector('.om-sa-audio-title')?.textContent)).toEqual([
        'Coin SFX',
        'Boss BGM',
        'Jump SFX',
      ]);

      const readyAudioWithTs = audioRows[1]!;
      expect(readyAudioWithTs.getAttribute('data-live-state')).toBe('running');
      expect(readyAudioWithTs.getAttribute('data-live-stage')).toBe('remote_ready');
      expect(readyAudioWithTs.getAttribute('data-loading-scheme')).toBeNull();
      expect(readyAudioWithTs.querySelector('canvas.om-sa-particles-canvas')).toBeNull();
      expect(readyAudioWithTs.querySelector('.om-sa-spin')).toBeNull();
      expect(readyAudioWithTs.querySelector('[data-odui-icon="checkbox-circle-line"]')).toBeTruthy();
      expect(readyAudioWithTs.textContent).toContain('已生成，等待写入工程…');
      expect(readyAudioWithTs.querySelector('.om-sa-live-media-timer')?.textContent).toBe('4s');

      // remote_ready without remoteCompletedAt hides the timer cleanly instead of ticking.
      const readyAudioNoTs = audioRows[2]!;
      expect(readyAudioNoTs.getAttribute('data-live-stage')).toBe('remote_ready');
      expect(readyAudioNoTs.querySelector('.om-sa-live-media-timer')).toBeNull();

      // Advancing wall clock by 10s updates active jobs, while remote_ready timers remain frozen.
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(visualCards[0]!.querySelector('.om-sa-live-media-timer')?.textContent).toBe('12s');
      expect(readyVisual.querySelector('.om-sa-live-media-timer')?.textContent).toBe('3s');
      expect(audioRows[0]!.querySelector('.om-sa-live-media-timer')?.textContent).toBe('13s');
      expect(readyAudioWithTs.querySelector('.om-sa-live-media-timer')?.textContent).toBe('4s');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps uncommitted mid-turn pilot-asset images in a quiet remote_ready state instead of a broken image fallback while still rendering committed library images (OPEND-8621)', async () => {
    const midTurnUrl = '/cloud-api/super-agent/file-content?chatId=chat-8621&rootKey=workspace%3Achat-8621&path=assets%2Fwitch_sparks.png&raw=1&v=mjob_witch';
    const libraryUrl = assetMediaUrl('lib-img-1', 'v1');
    const jobs: SuperAgentLiveMediaJob[] = [
      {
        id: 'mjob_witch',
        modality: 'image',
        capabilityId: 'text-to-image',
        title: 'witch_sparks',
        state: 'completed',
        stage: 'completed',
        artifactId: 'pilot-asset:chat-8621:assets/witch_sparks.png',
        previewUrl: midTurnUrl,
        startedAt: 1000,
        updatedAt: 5000,
        finishedAt: 5000,
      },
      {
        id: 'mjob_lib',
        modality: 'image',
        capabilityId: 'text-to-image',
        title: 'Ready Sprite',
        state: 'completed',
        stage: 'completed',
        artifactId: 'asset:lib-img-1:v1',
        assetId: 'lib-img-1',
        versionId: 'v1',
        previewUrl: libraryUrl,
        startedAt: 1000,
        updatedAt: 4000,
        finishedAt: 4000,
      },
    ];
    const artifacts: SuperAgentArtifact[] = [
      {
        id: 'pilot-asset:chat-8621:assets/witch_sparks.png',
        kind: 'asset-image',
        title: 'witch_sparks',
        filePath: 'assets/witch_sparks.png',
        url: midTurnUrl,
        previewUrl: midTurnUrl,
        createdAt: 5000,
        updatedAt: 5000,
      },
      {
        id: 'asset:lib-img-1:v1',
        kind: 'asset-image',
        title: 'Ready Sprite',
        assetId: 'lib-img-1',
        versionId: 'v1',
        url: libraryUrl,
        previewUrl: libraryUrl,
        createdAt: 4000,
        updatedAt: 4000,
      },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <LiveMediaShelf
            jobs={jobs}
            artifacts={artifacts}
            onOpenArtifactId={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    // Uncommitted pilot-asset stays in quiet remote_ready state (no broken <img> or fallback icon).
    const remoteReadyCard = container.querySelector('.om-sa-visual-card--live[data-live-stage="remote_ready"]');
    expect(remoteReadyCard).not.toBeNull();
    expect(remoteReadyCard?.textContent).toContain('witch_sparks');
    expect(remoteReadyCard?.querySelector('img')).toBeNull();
    expect(container.querySelector('.om-sa-visual-fallback')).toBeNull();

    // Committed library asset renders its thumbnail immediately.
    const completedImgs = Array.from(container.querySelectorAll<HTMLImageElement>('.om-sa-visual-card-img'));
    expect(completedImgs).toHaveLength(1);
    expect(completedImgs[0]?.getAttribute('src')).toBe(libraryUrl);
  });

  it('keeps a reused pilot-asset card with stale assetId/versionId and a mid-turn URL in remote_ready instead of rendering stale bytes (OPEND-8621)', async () => {
    const midTurnUrl = '/cloud-api/super-agent/file-content?chatId=chat-8621&rootKey=workspace%3Achat-8621&path=assets%2Fwitch_sparks.png&raw=1&v=mjob_new';
    const job: SuperAgentLiveMediaJob = {
      id: 'mjob_new',
      modality: 'image',
      capabilityId: 'text-to-image',
      title: 'witch_sparks',
      state: 'completed',
      stage: 'completed',
      artifactId: 'pilot-asset:chat-8621:assets/witch_sparks.png',
      previewUrl: midTurnUrl,
      startedAt: 1000,
      updatedAt: 5000,
      finishedAt: 5000,
    };
    const reusedArtifact: SuperAgentArtifact = {
      id: 'pilot-asset:chat-8621:assets/witch_sparks.png',
      kind: 'asset-image',
      title: 'witch_sparks',
      filePath: 'assets/witch_sparks.png',
      assetId: 'stale-asset',
      versionId: 'stale-version',
      url: midTurnUrl,
      previewUrl: midTurnUrl,
      createdAt: 5000,
      updatedAt: 5000,
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <LiveMediaShelf
            jobs={[job]}
            artifacts={[reusedArtifact]}
            onOpenArtifactId={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    expect(container.querySelector('[data-live-stage="remote_ready"]')).not.toBeNull();
    expect(container.querySelector('.om-sa-visual-card-img')).toBeNull();
  });

  it('surfaces errorSummary and fallback reason on failed live audio and visual cards without cluttering superseded attempts', async () => {
    const now = Date.now();
    const jobs: SuperAgentLiveMediaJob[] = [
      {
        id: 'job-aud-err',
        capabilityId: 'music',
        modality: 'audio',
        title: 'NOVA ONE trailer score 15s',
        state: 'failed',
        stage: 'failed',
        errorSummary: 'Music model timed out after 90s while rendering 15s soundtrack',
        startedAt: now - 10_000,
        updatedAt: now - 1_000,
      },
      {
        id: 'job-aud-generic',
        capabilityId: 'music',
        modality: 'audio',
        title: 'Backup Score',
        state: 'failed',
        stage: 'failed',
        errorSummary: 'Generation failed',
        startedAt: now - 9_000,
        updatedAt: now - 1_000,
      },
      {
        id: 'job-aud-superseded',
        capabilityId: 'music',
        modality: 'audio',
        title: 'Old Attempt',
        state: 'failed',
        stage: 'failed',
        superseded: true,
        errorSummary: 'Should stay hidden',
        startedAt: now - 12_000,
        updatedAt: now - 5_000,
      },
      {
        id: 'job-vis-err',
        capabilityId: 'text-to-image',
        modality: 'image',
        title: 'Hero Poster',
        state: 'failed',
        stage: 'failed',
        errorSummary: 'Prompt rejected by safety filter',
        startedAt: now - 8_000,
        updatedAt: now - 1_000,
      },
    ];

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <LiveMediaShelf
            jobs={jobs}
            completedArtifacts={[]}
            onOpenArtifactId={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const audioErrors = [...container.querySelectorAll('.om-sa-live-audio-error')];
    expect(audioErrors).toHaveLength(2);
    expect(audioErrors[0]?.textContent).toBe('Music model timed out after 90s while rendering 15s soundtrack');
    expect(audioErrors[0]?.getAttribute('title')).toBe('Music model timed out after 90s while rendering 15s soundtrack');
    expect(audioErrors[1]?.textContent).toBe('未返回具体原因，请重试或切换模型');

    const supersededRow = container.querySelector('.om-sa-audio-row--live[data-superseded="true"]');
    expect(supersededRow?.querySelector('.om-sa-live-audio-error')).toBeNull();

    const visualError = container.querySelector('.om-sa-live-visual-error');
    expect(visualError?.textContent).toBe('Prompt rejected by safety filter');
    expect(visualError?.getAttribute('title')).toBe('Prompt rejected by safety filter');
  });
});
