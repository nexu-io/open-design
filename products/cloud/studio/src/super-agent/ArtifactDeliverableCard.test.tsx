// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { designRoutes } from '../../../shared/design-project';
import { PUBLIC_BASE_META_NAME, resetPublicBaseCache } from '../../../shared/public-base';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import * as clipboard from '../utils/clipboard';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import * as designCloudClientModule from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import * as cloudExportModule from '../../../packages/opendesign-studio/src/runtime/cloud-export';
import { I18nProvider } from '../i18n/I18n';
import { DesignApiError, designClient } from '../design/designClient';
import { persistGameCopy, resetGameSkinsForTest } from '../motion/game/gameSkins';
import { bundledGames, communityGames, gameApi } from '../motion/game/gameCatalog';
import {
  ArtifactDeliverableCard,
  appendDownloadParam,
  artifactDeliverableMeta,
  clearCachedCloudDesignPreviewUrlsForTest,
} from './ArtifactDeliverableCard';
import { dispatchPrivateAccountChanged } from '../motion/swrCache';
import { SupportingAssetsSection } from './SupportingAssetsSection';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublish/gamePublishStore';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 10));
  });
}

afterEach(() => {
  document.querySelector(`meta[name="${PUBLIC_BASE_META_NAME}"]`)?.remove();
  resetPublicBaseCache();
  setCachedCloudDisklessMode(null);
  setCloudFeatureOverridesForTest(null);
  clearCachedCloudDesignPreviewUrlsForTest();
  resetGamePublishStore();
  resetGameSkinsForTest();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function renderCard(artifact: SuperAgentArtifact, handlers: Partial<Parameters<typeof ArtifactDeliverableCard>[0]> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onOpenArtifactId = handlers.onOpenArtifactId ?? vi.fn();
  const onCopyText = handlers.onCopyText ?? vi.fn();
  const onNotify = handlers.onNotify ?? vi.fn();
  const onOpenInDesignStudio = handlers.onOpenInDesignStudio ?? vi.fn();
  const onOpenInMotionStudio = handlers.onOpenInMotionStudio ?? vi.fn();
  const onOpenInAssets = handlers.onOpenInAssets ?? vi.fn();
  const onOpenInBrandKit = handlers.onOpenInBrandKit ?? vi.fn();

  act(() => {
    root.render(
      <I18nProvider>
        <ArtifactDeliverableCard
          artifact={artifact}
          previewGallery={handlers.previewGallery}
          chatId={handlers.chatId}
          layout={handlers.layout}
          isActiveInViewer={handlers.isActiveInViewer}
          onOpenArtifactId={onOpenArtifactId}
          onCopyText={onCopyText}
          onNotify={onNotify}
          onOpenInDesignStudio={onOpenInDesignStudio}
          onOpenInMotionStudio={onOpenInMotionStudio}
          onOpenInAssets={onOpenInAssets}
          onOpenInBrandKit={onOpenInBrandKit}
        />
      </I18nProvider>,
    );
  });

  return {
    container,
    root,
    onOpenArtifactId,
    onCopyText,
    onNotify,
    onOpenInDesignStudio,
    onOpenInMotionStudio,
    onOpenInAssets,
    onOpenInBrandKit,
  };
}

async function openDesignExportMenu(container: HTMLElement) {
  await flush();
  const trigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')]
    .find(btn => btn.textContent?.includes('Export'))!;
  await act(async () => trigger.click());
  await flush();
  const menu = document.querySelector('[role="menu"][data-menu-panel]');
  expect(menu?.getAttribute('aria-label')).toBe('Export formats');
  const items = [...menu!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.every(item => item.querySelector('.motion-menu-icon'))).toBe(true);
  return { trigger, items };
}

async function openExportMenuLabels(artifact: SuperAgentArtifact) {
  const { container, root } = renderCard(artifact);
  const { items } = await openDesignExportMenu(container);
  const labels = items.map(item => item.textContent?.trim() ?? '');
  act(() => root.unmount());
  container.remove();
  return labels;
}

describe('ArtifactDeliverableCard', () => {
  it('renders Play, Cloud deploy, and Export ZIP for game-project without eager account fetches', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="voxel-musou.zip"',
        },
      }),
    );
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-game-zip');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const gameArtifact: SuperAgentArtifact = {
      id: 'game:g-42',
      kind: 'game-project',
      title: 'Voxel Musou',
      subtitle: '3D Action',
      projectId: 'g-42',
      url: '/motion-api/games/g-42/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container, onOpenArtifactId, onNotify, root } = renderCard(gameArtifact);
    await flush();

    // Lazy WebPublishPopover must not fire background account/status fetches on card mount
    expect(fetchSpy).not.toHaveBeenCalled();

    const text = container.querySelector('.om-sa-deliverable-actions')?.textContent ?? '';
    expect(text).toContain('Play');
    expect(text).toContain('Publish');
    expect(text).toContain('Share');
    expect(text).toContain('Export ZIP');

    // Primary Play button opens the artifact in the viewer
    const playBtn = container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => playBtn.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('game:g-42');

    // Export ZIP hits /cloud-api/games/g-42/export and notifies user
    const exportBtn = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')].find(b =>
      b.textContent?.includes('Export ZIP'),
    )!;
    await act(async () => exportBtn.click());
    await flush();
    expect(fetchSpy).toHaveBeenCalledWith('/cloud-api/games/g-42/export');
    expect(createUrlSpy).toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith('Exported voxel-musou.zip', 'info');

    act(() => root.unmount());
  });

  it.each([true, false])('downloads the resolved Shelf revision only after saving (success: %s)', async succeeds => {
    const game = { ...bundledGames[0], id: 'g-export', shelfProjectId: 'shelf-copy', shelfRevision: 'r1' };
    const deferred = Promise.withResolvers<typeof game>();
    vi.spyOn(gameApi, 'saveRemixState').mockImplementation(() => deferred.promise);
    const fetchZip = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Blob(['zip'])));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
    const { container, onNotify, root } = renderCard({
      id: 'game:g-export', projectId: game.id, kind: 'game-project', title: 'Game',
      createdAt: 1, updatedAt: 1, url: '/cloud-api/games/g-export/play/index.html?revision=r1',
    });
    const saving = persistGameCopy(game, { skinId: 'sea' }).catch(() => {});
    const button = [...container.querySelectorAll('button')].find(item => item.textContent?.includes('Export ZIP'))!;
    await act(async () => button.click());
    expect(fetchZip).not.toHaveBeenCalled();
    await act(async () => {
      if (succeeds) deferred.resolve({ ...game, shelfRevision: 'r2' });
      else deferred.reject(new Error('Game changed'));
      await saving;
    });
    if (succeeds) expect(fetchZip).toHaveBeenCalledWith('/cloud-api/games/g-export/export?revision=r2');
    else {
      expect(fetchZip).not.toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith('Game changed', 'error');
    }
    act(() => root.unmount());
  });

  it('provides tailored share/export actions across design, motion, asset, brand-kit, and web artifacts', async () => {
    const cases: { artifact: SuperAgentArtifact; expected: string[] }[] = [
      {
        artifact: {
          id: 'design:d-1',
          kind: 'design-project',
          title: 'Launch Deck',
          scenario: 'deck',
          projectId: 'd-1',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Open editor', 'Share', 'Export'],
      },
      {
        artifact: {
          id: 'motion:m-1',
          kind: 'motion-project',
          title: 'Product Reel',
          projectId: 'm-1',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Open editor', 'Publish project preview'],
      },
      {
        artifact: {
          id: 'export:e-1',
          kind: 'motion-export',
          title: 'Product Reel.mp4',
          downloadUrl: '/api/exports/e-1/file',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Play', 'Download'],
      },
      {
        artifact: {
          id: 'asset:a-1',
          kind: 'asset-image',
          title: 'Hero Poster',
          assetId: 'a-1',
          versionId: 'v-1',
          url: '/motion-api/assets/a-1/versions/v-1/media',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Preview', 'Download', 'Open in Assets'],
      },
      {
        artifact: {
          id: 'brand:b-1',
          kind: 'brand-kit',
          title: 'OpenDesign Brand',
          kitId: 'b-1',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Preview', 'Export ZIP', 'Open in Brand Kit'],
      },
      {
        artifact: {
          id: 'web:w-1',
          kind: 'web',
          title: 'OpenDesign Docs',
          url: 'https://open-design.app/docs',
          createdAt: 1,
          updatedAt: 2,
        },
        expected: ['Preview', 'Copy link', 'Open in browser'],
      },
    ];

    for (const item of cases) {
      const { container, root } = renderCard(item.artifact);
      await flush();
      const actionText = container.querySelector('.om-sa-deliverable-actions')?.textContent ?? '';
      for (const label of item.expected) {
        expect(actionText).toContain(label);
      }
      if (item.artifact.kind === 'design-project') {
        expect(actionText).not.toContain('Edit in Studio');
      }
      if (item.artifact.kind === 'motion-project') {
        expect(actionText).not.toContain('Export video');
      }
      act(() => root.unmount());
      container.remove();
    }
  });

  it.each(['motion-project', 'motion-export', 'asset-video', 'asset-image'] as const)(
    'offers cloud preview sharing only on the editable Motion project (%s)', kind => {
      setCachedCloudDisklessMode(true);
      const { root, container } = renderCard({
        id: 'artifact', kind, title: 'Reel', projectId: 'motion-reel', createdAt: 1, updatedAt: 1,
      });
      expect(Boolean(container.querySelector('button[aria-label="Publish project preview"]'))).toBe(kind === 'motion-project');
      act(() => root.unmount());
    },
  );

  it('labels an open Motion project as editable and shows the active action without an icon', () => {
    const project: SuperAgentArtifact = {
      id: 'motion:reel', kind: 'motion-project', title: 'Product Reel', projectId: 'reel',
      createdAt: 1, updatedAt: 2,
    };
    const { container, root } = renderCard(project, { isActiveInViewer: true });
    const action = container.querySelector('.om-sa-deliverable-btn[data-primary]');
    expect(container.textContent).toContain('Editable project');
    expect(action?.textContent).toBe('Editable project open');
    expect(action?.hasAttribute('data-viewer-active')).toBe(true);
    expect(action?.querySelector('svg')).toBeNull();
    act(() => root.unmount());
    container.remove();
  });

  it('OPEND-6782: shows a game that ended its turn still building as unfinished, without play, publish, share or export', () => {
    const onOpenArtifactId = vi.fn();
    const unfinished: SuperAgentArtifact = {
      id: 'game:starter-left',
      kind: 'game-project',
      title: 'Starter left behind',
      subtitle: 'casual · Game Studio',
      projectId: 'starter-left',
      buildPhase: 'building',
      url: '/motion-api/games/starter-left/play/index.html?revision=1',
      createdAt: 1,
      updatedAt: 2,
    };
    for (const isActiveInViewer of [false, true]) {
      const { container, root } = renderCard(unfinished, { layout: 'hero', isActiveInViewer, onOpenArtifactId });
      const card = container.querySelector('.om-sa-deliverable-card')!;
      expect(card.getAttribute('data-unfinished')).toBe('true');
      expect(card.getAttribute('data-has-stage')).toBeNull();
      expect(card.querySelector('img')).toBeNull();
      expect(card.textContent).toContain('The Agent stopped before finishing this game.');
      const buttons = [...card.querySelectorAll('.om-sa-deliverable-btn')].map(button => button.textContent ?? '');
      expect(buttons).toEqual([expect.stringContaining('Open')]);
      expect(card.textContent).not.toContain('Playing in Viewer');
      expect(card.textContent).not.toContain('Export ZIP');
      expect(card.textContent).not.toContain('Publish');
      act(() => (card.querySelector('.om-sa-deliverable-btn[data-primary]') as HTMLElement).click());
      expect(onOpenArtifactId).toHaveBeenLastCalledWith('game:starter-left');
      act(() => root.unmount());
      container.remove();
    }

    // A building card that already has a playable revision keeps the normal game actions.
    const { container, root } = renderCard({ ...unfinished, playableRevision: '2' }, { layout: 'hero' });
    const card = container.querySelector('.om-sa-deliverable-card')!;
    expect(card.getAttribute('data-unfinished')).toBeNull();
    expect(card.textContent).toContain('Export ZIP');
    act(() => root.unmount());
    container.remove();
  });

  it('strips internal routing prefixes from model subtitles, frames portrait covers, and reflects active Viewer state', async () => {
    let allowManualError = false;
    const imgErrorSpy = vi.spyOn(HTMLImageElement.prototype, 'dispatchEvent').mockImplementation(function (this: HTMLImageElement, ev: Event) {
      if (ev.type === 'error' && !allowManualError) return false;
      return EventTarget.prototype.dispatchEvent.call(this, ev);
    });
    const portraitGame: SuperAgentArtifact = {
      id: 'game:fruit-stack',
      kind: 'game-project',
      title: '叠叠果摊',
      subtitle: 'casual · Playable ad',
      playableAd: true,
      scenario: 'portrait',
      projectId: 'fruit-stack',
      url: '/motion-api/games/fruit-stack/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container, root } = renderCard(portraitGame, { layout: 'hero', isActiveInViewer: true });

    const card = container.querySelector('.om-sa-deliverable-card')!;
    expect(card.getAttribute('data-layout')).toBe('hero');
    expect(card.getAttribute('data-has-stage')).toBe('true');
    expect(card.getAttribute('data-portrait-cover')).toBe('true');
    expect(card.getAttribute('data-viewer-active')).toBe('true');
    expect(card.querySelector('.om-sa-deliverable-stage')?.getAttribute('data-stage-mode')).toBe('portrait-frame');
    expect(card.querySelector('.om-sa-deliverable-stage-phone')).toBeTruthy();
    expect(card.querySelector('.om-sa-deliverable-stage-play')).toBeNull();
    expect(card.querySelector('.om-sa-deliverable-open-cue')).toBeNull();
    expect(card.textContent).toContain('Portrait 9:16');
    expect(card.querySelector('.om-sa-deliverable-btn[data-primary]')?.textContent).toContain('Playing in Viewer');

    act(() => root.unmount());
    container.remove();

    // Built-in remix cover (cover.webp) renders full-bleed stage and omits "HTML Game" jargon when genre exists
    const remixGame: SuperAgentArtifact = {
      id: 'game:mahjong-3d',
      kind: 'game-project',
      title: '3D 物理麻将',
      subtitle: 'casual · Game Studio',
      playableAd: false,
      scenario: 'portrait',
      projectId: 'mahjong-3d',
      previewUrl: '/motion-api/games/mahjong-3d/play/cover.webp',
      url: '/motion-api/games/mahjong-3d/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const remixRender = renderCard(remixGame, { layout: 'hero', isActiveInViewer: false });
    const remixCard = remixRender.container.querySelector('.om-sa-deliverable-card')!;
    expect(remixCard.getAttribute('data-has-stage')).toBe('true');
    expect(remixCard.querySelector('.om-sa-deliverable-stage')?.getAttribute('data-stage-mode')).toBe('full-bleed');
    expect(remixCard.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-img')?.src).toContain('/play/cover.webp');
    expect(remixCard.querySelector('.om-sa-deliverable-stage-play')).toBeTruthy();
    expect(remixCard.textContent).toContain('Casual');
    expect(remixCard.textContent).toContain('Portrait 9:16');
    expect(remixCard.textContent).not.toContain('HTML Game');
    act(() => remixRender.root.unmount());
    remixRender.container.remove();

    // Legacy remix artifact without previewUrl falls back from assets/cover.png to cover.webp on image error
    const legacyRemix: SuperAgentArtifact = {
      id: 'game:legacy-remix',
      kind: 'game-project',
      title: '3D 物理麻将',
      subtitle: 'casual · Game Studio',
      scenario: 'portrait',
      projectId: 'legacy-remix',
      url: '/motion-api/games/legacy-remix/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const legacyRender = renderCard(legacyRemix, { layout: 'hero' });
    const firstImg = legacyRender.container.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-phone-img')!;
    expect(firstImg.src).toContain('/play/assets/cover.png');
    await act(async () => {
      allowManualError = true;
      firstImg.dispatchEvent(new Event('error'));
      allowManualError = false;
    });
    const fallbackImg = legacyRender.container.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-img');
    expect(fallbackImg?.src).toContain('/play/cover.webp');
    expect(legacyRender.container.querySelector('.om-sa-deliverable-stage')?.getAttribute('data-stage-mode')).toBe('full-bleed');
    act(() => legacyRender.root.unmount());
    legacyRender.container.remove();
    imgErrorSpy.mockRestore();

    const imageAsset: SuperAgentArtifact = {
      id: 'asset:img-1',
      kind: 'asset-image',
      title: '果摊晨市背景',
      subtitle: 'account:gpt-image-2',
      assetId: 'img-1',
      versionId: 'v-1',
      url: '/motion-api/assets/img-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const imgRender = renderCard(imageAsset);
    await flush();
    expect(imgRender.container.textContent).toContain('GPT Image 2');
    expect(imgRender.container.textContent).not.toContain('account:');
    act(() => imgRender.root.unmount());
    imgRender.container.remove();
  });

  it('plays supporting audio inline and previews supporting images in a lightbox without switching the Viewer', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'dispatchEvent').mockImplementation(function (this: HTMLImageElement, ev: Event) {
      if (ev.type === 'error') return false;
      return EventTarget.prototype.dispatchEvent.call(this, ev);
    });
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    });

    const onOpenArtifactId = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const audioArtifact: SuperAgentArtifact = {
      id: 'asset:bgm-1',
      kind: 'asset-audio',
      title: '果摊晨曲',
      subtitle: 'account:elevenlabs-music-v2',
      assetId: 'bgm-1',
      versionId: 'v-1',
      url: '/motion-api/assets/bgm-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const imgArtifact: SuperAgentArtifact = {
      id: 'asset:bg-1',
      kind: 'asset-image',
      title: '果摊晨市背景',
      subtitle: 'account:gpt-image-2',
      assetId: 'bg-1',
      versionId: 'v-1',
      url: '/motion-api/assets/bg-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SupportingAssetsSection
            assets={[audioArtifact, imgArtifact]}
            onOpenArtifactId={onOpenArtifactId}
            onOpenInAssets={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush();

    // Audio row shows compact BGM badge and cleaned model tooltip without raw account: prefix
    const audioMain = container.querySelector<HTMLButtonElement>('.om-sa-audio-row .om-sa-audio-main')!;
    expect(audioMain.title).toContain('ElevenLabs Music v2');
    expect(container.textContent).not.toContain('account:');

    // Audio plays inline without invoking onOpenArtifactId
    await act(async () => audioMain.click());
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // The image card uses its cleaned model tooltip and opens the Viewer.
    const imgMain = container.querySelector<HTMLButtonElement>('.om-sa-visual-card[data-kind="asset-image"] .om-sa-visual-card-trigger')!;
    expect(imgMain.title).toContain('GPT Image 2');
    await act(async () => imgMain.click());
    await flush();
    expect(document.querySelector('.om-sa-lightbox-popup')).toBeNull();
    expect(onOpenArtifactId).toHaveBeenCalledExactlyOnceWith(imgArtifact.id);

    act(() => root.unmount());
    expect(pauseSpy).toHaveBeenCalled();
    container.remove();
  });

  it('opens and toggles the game publish wizard from the game deliverable card, and hides Publish on bundled templates', async () => {
    const gameArtifact: SuperAgentArtifact = {
      id: 'game:gold-jar',
      kind: 'game-project',
      title: 'Gold Jar',
      subtitle: 'casual · Playable ad',
      playableAd: true,
      scenario: 'portrait',
      projectId: 'gold-jar',
      entry: 'index.html',
      url: '/motion-api/games/gold-jar/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };

    const onOpenArtifactId = vi.fn();
    const { container, root } = renderCard(gameArtifact, {
      chatId: 'chat-game-1',
      layout: 'hero',
      isActiveInViewer: false,
      onOpenArtifactId,
    });
    await flush();

    const publishBtn = () => container.querySelector<HTMLButtonElement>('.om-sa-deliverable-publish-btn');
    expect(publishBtn()).toBeTruthy();
    expect(publishBtn()?.textContent).toContain('Publish');
    expect(publishBtn()?.getAttribute('aria-pressed')).toBe('false');
    expect(publishBtn()?.hasAttribute('data-active')).toBe(false);

    // Clicking Publish when viewer is closed opens the publish session and opens the game artifact in the viewer
    await act(async () => publishBtn()!.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('game:gold-jar');
    expect(gamePublishSessionFor('game:gold-jar')).toMatchObject({
      open: true,
      chatId: 'chat-game-1',
      gameId: 'gold-jar',
      gameTitle: 'Gold Jar',
      orientation: 'portrait',
      link: { targetId: 'gold-jar', filePath: 'index.html', title: 'Gold Jar' },
    });

    // When viewer is still closed (isActiveInViewer=false), clicking Publish keeps the session open and re-opens the viewer
    onOpenArtifactId.mockClear();
    await act(async () => publishBtn()!.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('game:gold-jar');
    expect(gamePublishSessionFor('game:gold-jar')?.open).toBe(true);

    // Once active in viewer with publish session open, button reflects active state and toggles the panel closed on click
    act(() => {
      root.render(
        <I18nProvider>
          <ArtifactDeliverableCard
            artifact={gameArtifact}
            chatId="chat-game-1"
            layout="hero"
            isActiveInViewer
            onOpenArtifactId={onOpenArtifactId}
          />
        </I18nProvider>,
      );
    });
    expect(publishBtn()?.getAttribute('aria-pressed')).toBe('true');
    expect(publishBtn()?.hasAttribute('data-active')).toBe(true);

    onOpenArtifactId.mockClear();
    await act(async () => publishBtn()!.click());
    expect(gamePublishSessionFor('game:gold-jar')?.open).toBe(false);
    expect(publishBtn()?.getAttribute('aria-pressed')).toBe('false');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // Closing or reopening externally via store keeps the card button synced
    await act(async () => gamePublishActions.reopen('game:gold-jar'));
    expect(publishBtn()?.getAttribute('aria-pressed')).toBe('true');

    act(() => root.unmount());
    container.remove();

    // Bundled template and community games are trial-only and must not expose Publish
    expect(bundledGames.length).toBeGreaterThan(0);
    const bundled = bundledGames[0]!;
    const templateRender = renderCard({
      id: `game:${bundled.id}`,
      kind: 'game-project',
      title: bundled.title,
      projectId: bundled.id,
      url: `/motion-api/games/${bundled.id}/play/index.html`,
      createdAt: 1,
      updatedAt: 2,
    }, { layout: 'hero' });
    expect(templateRender.container.querySelector('.om-sa-deliverable-publish-btn')).toBeNull();
    act(() => templateRender.root.unmount());
    templateRender.container.remove();

    expect(communityGames.length).toBeGreaterThan(0);
    const community = communityGames[0]!;
    const communityRender = renderCard({
      id: `game:${community.id}`,
      kind: 'game-project',
      title: community.title,
      projectId: community.id,
      url: community.playUrl,
      createdAt: 1,
      updatedAt: 2,
    }, { layout: 'hero' });
    expect(communityRender.container.querySelector('.om-sa-deliverable-publish-btn')).toBeNull();
    act(() => communityRender.root.unmount());
    communityRender.container.remove();
  });

  it('plays audio deliverable cards inline with exclusive playback and scrubber without opening the Viewer', async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { value: false, configurable: true });
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { value: true, configurable: true });
      this.dispatchEvent(new Event('pause'));
    });

    const onOpenArtifactId = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const bgmArtifact: SuperAgentArtifact = {
      id: 'asset:bgm-1',
      kind: 'asset-audio',
      title: 'Orbital Defense BGM',
      subtitle: 'account:elevenlabs-music-v2',
      assetId: 'bgm-1',
      versionId: 'v-1',
      url: '/motion-api/assets/bgm-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const sfxArtifact: SuperAgentArtifact = {
      id: 'asset:sfx-1',
      kind: 'asset-audio',
      title: 'Cannon Overload SFX',
      subtitle: 'account:elevenlabs-sound-v3',
      assetId: 'sfx-1',
      versionId: 'v-1',
      url: '/motion-api/assets/sfx-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <div>
            <ArtifactDeliverableCard artifact={bgmArtifact} onOpenArtifactId={onOpenArtifactId} onOpenInAssets={vi.fn()} />
            <ArtifactDeliverableCard artifact={sfxArtifact} onOpenArtifactId={onOpenArtifactId} onOpenInAssets={vi.fn()} />
          </div>
        </I18nProvider>,
      );
    });
    await flush();

    const cards = [...container.querySelectorAll<HTMLElement>('.om-sa-deliverable-card[data-kind="asset-audio"]')];
    expect(cards).toHaveLength(2);
    // Inline audio cards omit the right-chevron drill-in cue
    expect(cards[0].querySelector('.om-sa-deliverable-open-cue')).toBeNull();
    expect(cards[1].querySelector('.om-sa-deliverable-open-cue')).toBeNull();

    const firstPlayBtn = cards[0].querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => firstPlayBtn.click());
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(onOpenArtifactId).not.toHaveBeenCalled();
    expect(cards[0].getAttribute('data-playing')).toBe('true');
    expect(firstPlayBtn.textContent).toContain('Pause');
    expect(cards[0].querySelector('.om-sa-deliverable-audio-player')).toBeTruthy();
    expect(cards[0].querySelector('[data-odui-component="slider"]')).toBeTruthy();

    // Starting the second audio card pauses the first card exclusively
    const secondPlayBtn = cards[1].querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => secondPlayBtn.click());
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(pauseSpy).toHaveBeenCalled();
    expect(cards[0].getAttribute('data-playing')).toBeNull();
    expect(cards[1].getAttribute('data-playing')).toBe('true');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });

  it('previews image and video deliverable cards in a centered lightbox with zoom, gallery navigation, and Viewer escalation', async () => {
    let allowManualError = false;
    vi.spyOn(HTMLImageElement.prototype, 'dispatchEvent').mockImplementation(function (this: HTMLImageElement, ev: Event) {
      if (ev.type === 'error' && !allowManualError) return false;
      return EventTarget.prototype.dispatchEvent.call(this, ev);
    });
    const onOpenArtifactId = vi.fn();
    const imgArtifact: SuperAgentArtifact = {
      id: 'asset:img-1',
      kind: 'asset-image',
      title: 'Fleet Sprite Sheet',
      subtitle: 'account:gpt-image-2',
      assetId: 'img-1',
      versionId: 'v-1',
      url: '/motion-api/assets/img-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const videoArtifact: SuperAgentArtifact = {
      id: 'asset:vid-1',
      kind: 'asset-video',
      title: 'Launch Intro Clip',
      subtitle: 'account:kling-v2',
      assetId: 'vid-1',
      versionId: 'v-1',
      url: '/motion-api/assets/vid-1/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };

    const { container, root } = renderCard(imgArtifact, {
      previewGallery: [imgArtifact, videoArtifact],
      onOpenArtifactId,
    });
    await flush();

    // Image deliverable card omits drill-in chevron and opens lightbox instead of Viewer
    expect(container.querySelector('.om-sa-deliverable-open-cue')).toBeNull();
    const previewBtn = container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => previewBtn.click());
    await flush();

    expect(onOpenArtifactId).not.toHaveBeenCalled();
    const popup = document.querySelector<HTMLElement>('.om-sa-lightbox-popup')!;
    expect(popup).toBeTruthy();
    expect(popup.hasAttribute('data-feedback-modal')).toBe(true);
    expect(popup.querySelector('.om-sa-lightbox-image-frame')).toBeTruthy();
    const lightboxImg = popup.querySelector<HTMLImageElement>('.om-sa-lightbox-img')!;
    expect(lightboxImg.src).toContain('/motion-api/assets/img-1/versions/v-1/media');
    expect(popup.querySelector('.om-sa-lightbox-counter')?.textContent).toBe('1/2');

    // Zoom controls update readout and image transform
    const zoomInBtn = popup.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!;
    const resetZoomBtn = popup.querySelector<HTMLButtonElement>('.om-sa-lightbox-zoom-readout')!;
    expect(resetZoomBtn.textContent).toBe('100%');
    await act(async () => zoomInBtn.click());
    expect(resetZoomBtn.textContent).toBe('125%');
    await act(async () => resetZoomBtn.click());
    expect(resetZoomBtn.textContent).toBe('100%');

    // Failed image load shows recoverable error UI and Retry restores the image
    await act(async () => {
      allowManualError = true;
      lightboxImg.dispatchEvent(new Event('error'));
      allowManualError = false;
    });
    expect(popup.querySelector('.om-sa-lightbox-error')?.textContent).toContain('Could not load image preview');
    const retryBtn = popup.querySelector<HTMLButtonElement>('.om-sa-lightbox-error button')!;
    await act(async () => retryBtn.click());
    expect(popup.querySelector('.om-sa-lightbox-img')).toBeTruthy();

    // Next preview switches gallery item to the video clip inline inside the lightbox
    const nextBtn = popup.querySelector<HTMLButtonElement>('button[aria-label="Next preview"]')!;
    await act(async () => nextBtn.click());
    await flush();
    expect(popup.querySelector('.om-sa-lightbox-counter')?.textContent).toBe('2/2');
    expect(popup.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')?.getAttribute('src')).toContain('/motion-api/assets/vid-1/versions/v-1/media');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    // Open in Viewer escalates the currently viewed gallery item to the right-hand Viewer
    const openViewerBtn = [...popup.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')].find(btn =>
      btn.textContent?.includes('Open in Viewer'),
    )!;
    await act(async () => openViewerBtn.click());
    expect(onOpenArtifactId).toHaveBeenCalledWith('asset:vid-1');

    act(() => root.unmount());
    container.remove();
  });

  it('preserves newly mounted video source when switching video to video or retrying a failed video in the lightbox', async () => {
    const onOpenArtifactId = vi.fn();
    const videoA: SuperAgentArtifact = {
      id: 'asset:vid-a',
      kind: 'asset-video',
      title: 'Clip A',
      assetId: 'vid-a',
      versionId: 'v-1',
      url: '/motion-api/assets/vid-a/versions/v-1/media',
      createdAt: 1,
      updatedAt: 2,
    };
    const videoB: SuperAgentArtifact = {
      id: 'asset:vid-b',
      kind: 'asset-video',
      title: 'Clip B',
      assetId: 'vid-b',
      versionId: 'v-1',
      url: '/motion-api/assets/vid-b/versions/v-1/media',
      createdAt: 3,
      updatedAt: 4,
    };

    const { container, root } = renderCard(videoA, {
      previewGallery: [videoA, videoB],
      onOpenArtifactId,
    });
    await flush();

    const playBtn = container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
    await act(async () => playBtn.click());
    await flush();

    const popup = document.querySelector<HTMLElement>('.om-sa-lightbox-popup')!;
    const firstVideo = popup.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')!;
    expect(firstVideo.getAttribute('src')).toContain('/motion-api/assets/vid-a/versions/v-1/media');

    // Switch directly from video A to video B: old video releases without stripping the new video src
    const nextBtn = popup.querySelector<HTMLButtonElement>('button[aria-label="Next preview"]')!;
    await act(async () => nextBtn.click());
    await flush();

    const secondVideo = popup.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')!;
    expect(secondVideo).not.toBe(firstVideo);
    expect(secondVideo.getAttribute('src')).toContain('/motion-api/assets/vid-b/versions/v-1/media');

    // Trigger video load error and click Retry: retried video keeps its src intact
    await act(async () => {
      secondVideo.dispatchEvent(new Event('error'));
    });
    expect(popup.querySelector('.om-sa-lightbox-error')?.textContent).toContain('Could not load video preview');
    const retryBtn = popup.querySelector<HTMLButtonElement>('.om-sa-lightbox-error button')!;
    await act(async () => retryBtn.click());
    await flush();

    const retriedVideo = popup.querySelector<HTMLVideoElement>('.om-sa-lightbox-video')!;
    expect(retriedVideo.getAttribute('src')).toContain('/motion-api/assets/vid-b/versions/v-1/media');
    expect(onOpenArtifactId).not.toHaveBeenCalled();

    act(() => root.unmount());
    container.remove();
  });

  it('renders a direct one-click Download card for exported design workspace-file artifacts with Unicode filenames', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'Content-Disposition': `attachment; filename="AI-0.pptx"; filename*=UTF-8''${encodeURIComponent('AI产品发布0.pptx')}`,
        },
      }),
    );
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-design-pptx');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const downloadUrl = '/motion-api/design/projects/d-1/exports/e-1?download=1';
    const exportArtifact: SuperAgentArtifact = {
      id: 'design-export:d-1:e-1',
      kind: 'workspace-file',
      title: 'AI产品发布0.pptx',
      subtitle: 'PPTX · 240 KB',
      projectId: 'd-1',
      filePath: 'AI产品发布0.pptx',
      downloadUrl,
      sizeBytes: 245760,
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      createdAt: 1,
      updatedAt: 2,
    };

    const { container, onOpenArtifactId, onNotify, root } = renderCard(exportArtifact);
    await flush();

    expect(container.textContent).toContain('PPTX');
    expect(container.textContent).toContain('AI产品发布0.pptx');
    expect(container.querySelector('.om-sa-deliverable-open-cue')).toBeNull();

    const downloadButtons = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')].filter(b =>
      b.textContent?.includes('Download'),
    );
    expect(downloadButtons).toHaveLength(1);

    await act(async () => downloadButtons[0].click());
    await flush();

    expect(fetchSpy).toHaveBeenCalledWith(downloadUrl);
    expect(createUrlSpy).toHaveBeenCalled();
    expect(onOpenArtifactId).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith('Downloaded AI产品发布0.pptx', 'info');

    act(() => root.unmount());
    container.remove();
  });

  it('uses updatedAt instead of rev for timestamp game cover cache-busting and preserves pinned Shelf revision', async () => {
    let allowManualError = false;
    vi.spyOn(HTMLImageElement.prototype, 'dispatchEvent').mockImplementation(function (this: HTMLImageElement, ev: Event) {
      if (ev.type === 'error' && !allowManualError) return false;
      return EventTarget.prototype.dispatchEvent.call(this, ev);
    });

    const timestamp = '2026-12-09T03:45:12.345Z';
    const unpinned: SuperAgentArtifact = {
      id: 'game:g-cover-ts',
      kind: 'game-project',
      title: 'Cover Test',
      projectId: 'g-cover-ts',
      revision: timestamp,
      url: '/motion-api/games/g-cover-ts/play/index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const first = renderCard(unpinned, { layout: 'hero' });
    const img1 = first.container.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-img')!;
    const url1 = new URL(img1.getAttribute('src')!, 'http://localhost');
    expect(url1.pathname).toBe('/motion-api/games/g-cover-ts/play/assets/cover.png');
    expect(url1.searchParams.get('rev')).toBeNull();
    expect(url1.searchParams.get('revision')).toBeNull();
    expect(url1.searchParams.get('updatedAt')).toBe(timestamp);

    allowManualError = true;
    await act(async () => {
      img1.dispatchEvent(new Event('error'));
    });
    allowManualError = false;
    const imgFallback = first.container.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-img')!;
    const urlFallback = new URL(imgFallback.getAttribute('src')!, 'http://localhost');
    expect(urlFallback.pathname).toBe('/motion-api/games/g-cover-ts/play/cover.webp');
    expect(urlFallback.searchParams.get('rev')).toBeNull();
    expect(urlFallback.searchParams.get('revision')).toBeNull();
    expect(urlFallback.searchParams.get('updatedAt')).toBe(timestamp);
    act(() => first.root.unmount());
    first.container.remove();

    const pinned: SuperAgentArtifact = {
      id: 'game:g-cover-ts@18',
      kind: 'game-project',
      title: 'Cover Test V1',
      projectId: 'g-cover-ts',
      revision: timestamp,
      url: '/motion-api/games/g-cover-ts/play/index.html?revision=18',
      createdAt: 1,
      updatedAt: 2,
    };
    const second = renderCard(pinned, { layout: 'hero' });
    const img2 = second.container.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-img')!;
    const url2 = new URL(img2.getAttribute('src')!, 'http://localhost');
    expect(url2.pathname).toBe('/motion-api/games/g-cover-ts/play/assets/cover.png');
    expect(url2.searchParams.get('rev')).toBeNull();
    expect(url2.searchParams.get('revision')).toBe('18');
    expect(url2.searchParams.get('updatedAt')).toBe(timestamp);
    act(() => second.root.unmount());
    second.container.remove();

    const externalCdnCover: SuperAgentArtifact = {
      id: 'game:g-cdn-cover',
      kind: 'game-project',
      title: 'CDN Cover',
      projectId: 'g-cdn-cover',
      revision: timestamp,
      previewUrl: 'https://r.open-design.ai/files/' + 'a'.repeat(64),
      url: '/motion-api/games/g-cdn-cover/play/index.html?revision=18',
      createdAt: 1,
      updatedAt: 2,
    };
    const third = renderCard(externalCdnCover, { layout: 'hero' });
    const img3 = third.container.querySelector<HTMLImageElement>('.om-sa-deliverable-stage-img')!;
    expect(img3.src).toBe('https://r.open-design.ai/files/' + 'a'.repeat(64));
    act(() => third.root.unmount());
    third.container.remove();
  });

  it('isolates V1 and V2 historical game delivery cards across Preview, Export ZIP, Publish, and Share (SA-09)', async () => {
    setCachedCloudDisklessMode(true);
    const v1: SuperAgentArtifact = {
      id: 'game:g-sa09@18',
      kind: 'game-project',
      title: 'Neon Runner',
      subtitle: 'Arcade',
      projectId: 'g-sa09',
      revision: '2026-12-09T01:00:00.000Z',
      playableRevision: '18',
      url: '/motion-api/games/g-sa09/play/index.html?revision=18',
      createdAt: 1,
      updatedAt: 2,
    };
    const v2: SuperAgentArtifact = {
      id: 'game:g-sa09@19',
      kind: 'game-project',
      title: 'Neon Runner',
      subtitle: 'Arcade',
      projectId: 'g-sa09',
      revision: '2026-12-09T02:00:00.000Z',
      playableRevision: '19',
      url: '/motion-api/games/g-sa09/play/index.html?revision=19',
      createdAt: 3,
      updatedAt: 4,
    };

    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      requests.push({ url, method, body });
      if (url.startsWith('/cloud-api/games/g-sa09/export')) {
        return new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06]), {
          status: 200,
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': 'attachment; filename="neon-runner.zip"',
          },
        });
      }
      if (url.startsWith('/motion-api/web-publish/game/g-sa09') && method === 'GET') {
        return new Response(JSON.stringify({
          active: null,
          publications: [],
          accountSignedIn: true,
          freshness: 'unknown',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.startsWith('/motion-api/web-publish/game/g-sa09') && method === 'POST') {
        const publication = {
          url: 'https://preview.games.test/share/game/neon-v1/index.html',
          status: 'published',
          filePath: 'index.html',
          sourceRevision: body?.revision ?? '18',
        };
        return new Response(JSON.stringify({
          publication,
          deployment: publication,
          url: publication.url,
          updated: true,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-sa09-zip');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const onOpenArtifactId = vi.fn();
    const cardV1 = renderCard(v1, { chatId: 'chat-sa09', isActiveInViewer: true, onOpenArtifactId });
    const cardV2 = renderCard(v2, { chatId: 'chat-sa09', isActiveInViewer: false, onOpenArtifactId });
    await flush();

    // Only V1 is marked active in viewer
    expect(cardV1.container.querySelector('.om-sa-deliverable-btn[data-primary]')?.textContent).toContain('Playing in Viewer');
    expect(cardV2.container.querySelector('.om-sa-deliverable-btn[data-primary]')?.textContent).toContain('Play');

    // Clicking V1 vs V2 opens distinct per-revision artifact IDs
    await act(async () => cardV1.container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!.click());
    await act(async () => cardV2.container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!.click());
    expect(onOpenArtifactId).toHaveBeenNthCalledWith(1, 'game:g-sa09@18');
    expect(onOpenArtifactId).toHaveBeenNthCalledWith(2, 'game:g-sa09@19');

    // Export ZIP pins to each card's own Shelf revision
    const exportV1 = [...cardV1.container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')]
      .find(btn => btn.textContent?.includes('Export ZIP'))!;
    const exportV2 = [...cardV2.container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')]
      .find(btn => btn.textContent?.includes('Export ZIP'))!;
    await act(async () => exportV1.click());
    await flush();
    await act(async () => exportV2.click());
    await flush();
    expect(requests.map(r => r.url)).toContain('/cloud-api/games/g-sa09/export?revision=18');
    expect(requests.map(r => r.url)).toContain('/cloud-api/games/g-sa09/export?revision=19');

    // Publish opens a session scoped to V1's artifactId & revision without pressing V2
    const publishV1 = cardV1.container.querySelector<HTMLButtonElement>('.om-sa-deliverable-publish-btn')!;
    const publishV2 = cardV2.container.querySelector<HTMLButtonElement>('.om-sa-deliverable-publish-btn')!;
    await act(async () => publishV1.click());
    await flush();
    expect(publishV1.getAttribute('aria-pressed')).toBe('true');
    expect(publishV2.getAttribute('aria-pressed')).toBe('false');
    expect(gamePublishSessionFor('game:g-sa09@18')?.revision).toBe('18');
    expect(gamePublishSessionFor('game:g-sa09@18')?.link?.revision).toBe('18');
    expect(gamePublishSessionFor('game:g-sa09@19')).toBeUndefined();

    act(() => {
      cardV1.root.unmount();
      cardV2.root.unmount();
    });
    cardV1.container.remove();
    cardV2.container.remove();
  });

  it('distinguishes deck, document, and poster design-project badges and export options', async () => {
    const deckArtifact: SuperAgentArtifact = {
      id: 'design:d-deck',
      kind: 'design-project',
      title: 'Q3 Deck',
      scenario: 'deck',
      projectId: 'd-deck',
      createdAt: 1,
      updatedAt: 2,
    };
    const docArtifact: SuperAgentArtifact = {
      id: 'design:d-doc',
      kind: 'design-project',
      title: 'Q3 Report',
      scenario: 'document',
      projectId: 'd-doc',
      createdAt: 1,
      updatedAt: 2,
    };
    const posterArtifact: SuperAgentArtifact = {
      id: 'design:d-poster',
      kind: 'design-project',
      title: 'Launch Poster',
      scenario: 'poster',
      projectId: 'd-poster',
      createdAt: 1,
      updatedAt: 2,
    };

    expect(artifactDeliverableMeta(deckArtifact)).toMatchObject({ icon: 'slideshow-line', typeLabel: 'Slide deck' });
    expect(artifactDeliverableMeta(docArtifact)).toMatchObject({ icon: 'file-text-line', typeLabel: 'Document' });
    expect(artifactDeliverableMeta(posterArtifact)).toMatchObject({ icon: 'file-image-line', typeLabel: 'Poster' });

    expect(await openExportMenuLabels(deckArtifact)).toEqual(['Export PDF', 'Export PPTX', 'Export HTML', 'Export ZIP']);
    expect(await openExportMenuLabels(docArtifact)).toEqual(['Export PDF', 'Export HTML', 'Export ZIP']);
    expect(await openExportMenuLabels(posterArtifact)).toEqual(['Export PNG', 'Export PDF', 'Export HTML', 'Export ZIP']);
  });

  it('closes the cloud prototype menu and exports the selected format once', async () => {
    setCachedCloudDisklessMode(true);
    const download = vi.spyOn(designClient, 'downloadExport').mockResolvedValue('prototype.html');
    const { container, root } = renderCard({
      id: 'design:d-prototype', kind: 'design-project', title: 'Prototype', scenario: 'prototype',
      projectId: 'd-prototype', entry: 'index.html', createdAt: 1, updatedAt: 2,
    });
    const { trigger, items } = await openDesignExportMenu(container);
    const html = items.find(item => item.textContent?.trim() === 'Export HTML')!;
    await act(async () => html.click());
    await flush();
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith('d-prototype', { format: 'html', filePath: 'index.html' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    act(() => root.unmount());
    container.remove();
  });

  it('OPEND-6865: hides local-only PDF/PNG/PPTX design exports in cloud mode while keeping HTML/ZIP and workspace-file downloads', async () => {
    setCachedCloudDisklessMode(true);

    const deckArtifact: SuperAgentArtifact = {
      id: 'design:d-cloud-deck',
      kind: 'design-project',
      title: 'Cloud Deck',
      scenario: 'deck',
      projectId: 'd-cloud-deck',
      createdAt: 1,
      updatedAt: 2,
    };
    const docArtifact: SuperAgentArtifact = {
      id: 'design:d-cloud-doc',
      kind: 'design-project',
      title: 'Cloud Doc',
      scenario: 'document',
      projectId: 'd-cloud-doc',
      createdAt: 1,
      updatedAt: 2,
    };
    const posterArtifact: SuperAgentArtifact = {
      id: 'design:d-cloud-poster',
      kind: 'design-project',
      title: 'Cloud Poster',
      scenario: 'poster',
      projectId: 'd-cloud-poster',
      createdAt: 1,
      updatedAt: 2,
    };
    const webArtifact: SuperAgentArtifact = {
      id: 'design:d-cloud-web',
      kind: 'design-project',
      title: 'Cloud Prototype',
      scenario: 'prototype',
      projectId: 'd-cloud-web',
      createdAt: 1,
      updatedAt: 2,
    };

    expect(await openExportMenuLabels(deckArtifact)).toEqual(['Export HTML', 'Export ZIP']);
    expect(await openExportMenuLabels(docArtifact)).toEqual(['Export HTML', 'Export ZIP']);
    expect(await openExportMenuLabels(posterArtifact)).toEqual(['Export HTML', 'Export ZIP']);
    expect(await openExportMenuLabels(webArtifact)).toEqual(['Export ZIP', 'Export HTML', 'OpenDesign ZIP']);

    // Direct downloadable workspace-file artifacts remain unaffected in cloud mode.
    const workspaceFile: SuperAgentArtifact = {
      id: 'file:export-1',
      kind: 'workspace-file',
      title: 'report.pdf',
      downloadUrl: '/cloud-api/files/export-1/download',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container, root } = renderCard(workspaceFile);
    await flush();
    expect(container.querySelector('.om-sa-deliverable-btn[data-primary]')?.textContent).toContain('Download');
    act(() => root.unmount());
    container.remove();
  });

  it.each([
    [true, 'Share link copied', 'info'],
    [false, 'Could not copy to clipboard', 'error'],
  ] as const)('reports exactly one cloud share result after copying (success: %s)', async (success, message, tone) => {
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ opendesignCloud: true });
    vi.spyOn(designCloudClientModule, 'resolveDesignCloudRuntime').mockResolvedValue({
      workspaceId: 'ws-1', workspaceMemberId: 'mem-1',
    });
    vi.spyOn(designCloudClientModule, 'createDesignCloudClient').mockReturnValue({
      getPublication: async () => ({ status: 'active', url: '/share/example' }),
    } as unknown as ReturnType<typeof designCloudClientModule.createDesignCloudClient>);
    vi.spyOn(window, 'location', 'get').mockReturnValue(new URL('https://studio.example.test/') as unknown as Location);
    const copy = vi.spyOn(clipboard, 'copyTextToClipboard').mockResolvedValue(success);
    const onNotify = vi.fn();
    const { container, root } = renderCard({
      id: 'design:example', kind: 'design-project', title: 'Example', scenario: 'webgl',
      projectId: 'example', entry: 'index.html', createdAt: 1, updatedAt: 2,
    }, { onNotify, onCopyText: () => onNotify('Copied to clipboard', 'info') });
    try {
      await flush();
      const share = [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Share');
      await act(async () => share!.click());
      await flush();
      expect(onNotify.mock.calls).toEqual([[message, tone]]);
      expect(copy).toHaveBeenCalledExactlyOnceWith('https://studio.example.test/share/example');
    } finally {
      act(() => root.unmount());
    }
  });

  it('aligns OpenDesign Cloud card export menu with top-right CloudExportMenu (HTML, ZIP, PNG, JPG, PDF, Print/Vector PDF, PPTX)', async () => {
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ opendesignCloud: true });

    const deckArtifact: SuperAgentArtifact = {
      id: 'design:d-od-deck',
      kind: 'design-project',
      title: 'AURA 01 新品发布会',
      scenario: 'deck',
      projectId: 'd-od-deck',
      entry: 'index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container: deckContainer, root: deckRoot } = renderCard(deckArtifact);
    const deckMenu = await openDesignExportMenu(deckContainer);
    expect(deckMenu.items.map(item => item.textContent?.trim())).toEqual(['Export HTML', 'Export ZIP', 'Export PNG', 'Export JPG', 'Export PDF', 'Print / Vector PDF', 'Export PPTX']);
    const deckPptx = deckMenu.items.find(item => item.dataset.testid === 'card-cloud-export-pptx')!;
    expect(deckPptx.getAttribute('aria-disabled')).not.toBe('true');
    act(() => deckRoot.unmount());
    deckContainer.remove();

    // Non-deck HTML project disables PPTX unless HTML deck detection discovers slide markup.
    vi.spyOn(designCloudClientModule, 'resolveDesignCloudRuntime').mockResolvedValue({
      workspaceId: 'ws-1',
      workspaceMemberId: 'mem-1',
    });
    const readProjectFileText = vi.fn().mockResolvedValue('<html><body><main><h1>Landing</h1></main></body></html>');
    vi.spyOn(designCloudClientModule, 'createDesignCloudClient').mockReturnValue({
      workspaceId: 'ws-1',
      workspaceMemberId: 'mem-1',
      readProjectFileText,
    } as unknown as ReturnType<typeof designCloudClientModule.createDesignCloudClient>);

    const webArtifact: SuperAgentArtifact = {
      id: 'design:d-od-web',
      kind: 'design-project',
      title: 'Landing Page',
      scenario: 'prototype',
      projectId: 'd-od-web',
      entry: 'index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container: webContainer, root: webRoot } = renderCard(webArtifact);
    const webMenu = await openDesignExportMenu(webContainer);
    await flush();
    expect(webMenu.items.map(item => item.textContent?.trim())).toEqual(['Export HTML', 'Export ZIP', 'Export PNG', 'Export JPG', 'Export PDF', 'Print / Vector PDF', 'Export PPTX']);
    const webPptx = webMenu.items.find(item => item.dataset.testid === 'card-cloud-export-pptx')!;
    expect(webPptx.getAttribute('aria-disabled')).toBe('true');
    expect(readProjectFileText).toHaveBeenCalledWith('d-od-web', 'index.html', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    act(() => webRoot.unmount());
    webContainer.remove();

    // Unlabelled project whose HTML contains <deck-stage> slides enables PPTX after lazy deck probe.
    readProjectFileText.mockResolvedValueOnce(
      '<html><body><deck-stage><section data-screen-label="01">One</section><section data-screen-label="02">Two</section></deck-stage></body></html>',
    );
    const inferredDeckArtifact: SuperAgentArtifact = {
      id: 'design:d-od-inferred-deck',
      kind: 'design-project',
      title: 'Unlabelled Slides',
      scenario: 'prototype',
      projectId: 'd-od-inferred-deck',
      entry: 'index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container: inferredContainer, root: inferredRoot } = renderCard(inferredDeckArtifact);
    await openDesignExportMenu(inferredContainer);
    await flush();
    await flush();
    const inferredPptx = document.querySelector<HTMLElement>('[data-testid="card-cloud-export-pptx"]')!;
    expect(inferredPptx.getAttribute('aria-disabled')).not.toBe('true');
    act(() => inferredRoot.unmount());
    inferredContainer.remove();
  });

  it('executes OpenDesign Cloud PPTX, PDF, and synchronous-window Print/Vector PDF exports from the chat card', async () => {
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ opendesignCloud: true });

    vi.spyOn(designCloudClientModule, 'resolveDesignCloudRuntime').mockResolvedValue({
      workspaceId: 'ws-42',
      workspaceMemberId: 'mem-7',
    });
    const fakeClient = {
      workspaceId: 'ws-42',
      workspaceMemberId: 'mem-7',
    } as unknown as ReturnType<typeof designCloudClientModule.createDesignCloudClient>;
    vi.spyOn(designCloudClientModule, 'createDesignCloudClient').mockReturnValue(fakeClient);
    const pptxSpy = vi.spyOn(cloudExportModule, 'exportProjectAsBrowserPptx').mockResolvedValue('AURA_Deck.pptx');
    const pdfSpy = vi.spyOn(cloudExportModule, 'exportProjectAsBrowserPdf').mockResolvedValue('AURA_Deck.pdf');
    const printSpy = vi.spyOn(cloudExportModule, 'exportProjectAsPrintPdf').mockResolvedValue({ ok: true });
    const fakeWin = { close: vi.fn() } as unknown as Window;
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(fakeWin);

    const deckArtifact: SuperAgentArtifact = {
      id: 'design:d-od-run',
      kind: 'design-project',
      title: 'AURA Deck',
      scenario: 'deck',
      projectId: 'd-od-run',
      entry: 'index.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const { container, root, onNotify } = renderCard(deckArtifact);

    // 1. Export PPTX
    let menu = await openDesignExportMenu(container);
    const pptxItem = menu.items.find(item => item.dataset.testid === 'card-cloud-export-pptx')!;
    await act(async () => pptxItem.click());
    await flush();
    expect(pptxSpy).toHaveBeenCalledWith(expect.objectContaining({
      client: fakeClient,
      projectId: 'd-od-run',
      filePath: 'index.html',
      fallbackTitle: 'AURA Deck',
      signal: expect.any(AbortSignal),
    }));
    expect(onNotify).toHaveBeenCalledWith('Exported AURA_Deck.pptx', 'info');

    // 2. Export PDF
    menu = await openDesignExportMenu(container);
    const pdfItem = menu.items.find(item => item.dataset.testid === 'card-cloud-export-pdf')!;
    await act(async () => pdfItem.click());
    await flush();
    expect(pdfSpy).toHaveBeenCalledWith(expect.objectContaining({
      client: fakeClient,
      projectId: 'd-od-run',
      filePath: 'index.html',
      fallbackTitle: 'AURA Deck',
    }));
    expect(onNotify).toHaveBeenCalledWith('Exported AURA_Deck.pdf', 'info');

    // 3. Print / Vector PDF opens popup synchronously inside click handler and hands window to exportProjectAsPrintPdf
    menu = await openDesignExportMenu(container);
    const printItem = menu.items.find(item => item.dataset.testid === 'card-cloud-export-print-pdf')!;
    await act(async () => printItem.click());
    await flush();
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    expect(printSpy).toHaveBeenCalledWith(expect.objectContaining({
      client: fakeClient,
      projectId: 'd-od-run',
      filePath: 'index.html',
      fallbackTitle: 'AURA Deck',
      targetWindow: fakeWin,
    }));

    // 4. Popup-blocked path notifies clearly without calling exportProjectAsPrintPdf
    openSpy.mockReturnValueOnce(null);
    printSpy.mockClear();
    menu = await openDesignExportMenu(container);
    const printItemBlocked = menu.items.find(item => item.dataset.testid === 'card-cloud-export-print-pdf')!;
    await act(async () => printItemBlocked.click());
    await flush();
    expect(printSpy).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith(
      'Popup blocked by browser. Allow pop-ups for this site and try again.',
      'error',
    );

    act(() => root.unmount());
    container.remove();
  });

  it('anchors the Design deliverable ScaledPreviewThumb iframe to top-left origin so it is never clipped down-right (OPEND-8507)', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    try {
      const designArtifact: SuperAgentArtifact = {
        id: 'design:d-thumb-8507',
        kind: 'design-project',
        title: 'Caustic Pool',
        scenario: 'prototype',
        projectId: 'd-thumb-8507',
        entry: 'index.html',
        url: '/cloud-api/design/raw/d-thumb-8507/index.html',
        createdAt: 1,
        updatedAt: 2,
      };
      const { container, root } = renderCard(designArtifact, { layout: 'hero' });
      await flush();
      const iframe = container.querySelector<HTMLIFrameElement>('.om-sa-deliverable-design-thumb .om-design-thumb-art > iframe');
      expect(iframe).not.toBeNull();
      expect(iframe!.style.transformOrigin).toBe('top left');
      act(() => root.unmount());
      container.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('never mounts an iframe with an expired om_dpt_ artifact URL in cloud mode and re-signs via getProject (OPEND-8724)', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    setCachedCloudDisklessMode(true);
    const makeToken = (iatSec: number, expSec: number, tag: string) =>
      `om_dpt_${btoa(JSON.stringify({ iat: iatSec, exp: expSec })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.${tag}`;

    const nowSec = Math.floor(Date.now() / 1000);
    const expiredToken = makeToken(nowSec - 5 * 3600, nowSec - 4 * 3600, 'expired');
    const freshToken = makeToken(nowSec, nowSec + 3600, 'fresh1');
    const projectId = 'cb02aaf6-648a-5198-819c-a149f809bc04';
    const expiredUrl = `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${expiredToken}/index.html?rev=1`;
    const freshBase = `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${freshToken}/`;

    let resolveProject!: (value: { project: any }) => void;
    const getProjectSpy = vi.spyOn(designClient, 'getProject').mockImplementation(
      () => new Promise(resolve => { resolveProject = resolve; }),
    );

    try {
      const artifact: SuperAgentArtifact = {
        id: `design:${projectId}`,
        kind: 'design-project',
        title: 'Kai Wen Portfolio',
        scenario: 'prototype',
        projectId,
        entry: 'index.html',
        revision: '1',
        url: expiredUrl,
        createdAt: 1,
        updatedAt: 2,
      };
      const { container, root } = renderCard(artifact, { layout: 'hero' });

      // While getProject is still in flight, no iframe may be mounted with the expired token.
      expect(container.querySelector('iframe')).toBeNull();
      expect(getProjectSpy).toHaveBeenCalledWith(projectId);

      await act(async () => {
        resolveProject({
          project: {
            id: projectId,
            title: 'Kai Wen Portfolio',
            scenario: 'prototype',
            entry: 'index.html',
            revision: '1',
            previewBase: freshBase,
          },
        });
        await Promise.resolve();
      });
      await flush();

      const iframe = container.querySelector<HTMLIFrameElement>('iframe');
      expect(iframe).not.toBeNull();
      expect(iframe!.getAttribute('src')).toBe(`${freshBase}index.html?rev=1&thumb=1`);
      expect(iframe!.getAttribute('src')).not.toContain(expiredToken);

      act(() => root.unmount());
      container.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('re-signs on om:thumb-auth-expired postMessage (bounded retries) and clears cache on account change (OPEND-8724)', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    setCachedCloudDisklessMode(true);
    const makeToken = (iatSec: number, expSec: number, tag: string) =>
      `om_dpt_${btoa(JSON.stringify({ iat: iatSec, exp: expSec })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.${tag}`;

    const nowSec = Math.floor(Date.now() / 1000);
    const initialToken = makeToken(nowSec, nowSec + 3600, 'initial');
    const refreshedToken1 = makeToken(nowSec + 10, nowSec + 3610, 'refresh1');
    const refreshedToken2 = makeToken(nowSec + 20, nowSec + 3620, 'refresh2');
    const projectId = 'cb02aaf6-648a-5198-819c-a149f809bc05';
    const initialUrl = `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${initialToken}/index.html?rev=1`;

    let call = 0;
    const getProjectSpy = vi.spyOn(designClient, 'getProject').mockImplementation(async () => {
      call += 1;
      const tok = call === 1 ? refreshedToken1 : refreshedToken2;
      return {
        project: {
          id: projectId,
          title: 'Portfolio',
          scenario: 'prototype',
          entry: 'index.html',
          revision: '1',
          previewBase: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${tok}/`,
        } as any,
      };
    });

    try {
      const artifact: SuperAgentArtifact = {
        id: `design:${projectId}`,
        kind: 'design-project',
        title: 'Portfolio',
        scenario: 'prototype',
        projectId,
        entry: 'index.html',
        revision: '1',
        url: initialUrl,
        createdAt: 1,
        updatedAt: 2,
      };
      const { container, root } = renderCard(artifact, { layout: 'hero' });
      await flush();

      const firstFrame = container.querySelector<HTMLIFrameElement>('iframe')!;
      expect(firstFrame.getAttribute('src')).toContain(initialToken);
      const emitThumbAuthExpired = (source: MessageEventSource | null) => {
        Reflect.apply(window.dispatchEvent, window, [
          new MessageEvent('message', { data: { type: 'om:thumb-auth-expired' }, source }),
        ]);
      };

      // Simulate isolated preview 401 sentinel posting om:thumb-auth-expired.
      await act(async () => {
        emitThumbAuthExpired(firstFrame.contentWindow);
        await Promise.resolve();
      });
      await flush();

      expect(getProjectSpy).toHaveBeenCalledTimes(1);
      const secondFrame = container.querySelector<HTMLIFrameElement>('iframe')!;
      expect(secondFrame.getAttribute('src')).toContain(refreshedToken1);

      // Trigger a second expiry and then a third — retries must be bounded at 2.
      await act(async () => {
        emitThumbAuthExpired(secondFrame.contentWindow);
        await Promise.resolve();
      });
      await flush();
      expect(getProjectSpy).toHaveBeenCalledTimes(2);
      const thirdFrame = container.querySelector<HTMLIFrameElement>('iframe')!;
      expect(thirdFrame.getAttribute('src')).toContain(refreshedToken2);

      await act(async () => {
        emitThumbAuthExpired(thirdFrame.contentWindow);
        await Promise.resolve();
      });
      await flush();
      // Exhausting auth-expired retries must also stop 60s background polling.
      expect(getProjectSpy).toHaveBeenCalledTimes(2);
      // After retries are exhausted, expired iframe is unmounted rather than showing raw 401 JSON.
      expect(container.querySelector('iframe')).toBeNull();

      // Account/workspace switch clears cached preview URLs, rejects pre-switch artifact.url,
      // and immediately re-fetches a token scoped to the new account/workspace.
      const workspaceBToken = makeToken(nowSec + 30, nowSec + 3630, 'workspaceB');
      getProjectSpy.mockResolvedValueOnce({
        project: {
          id: projectId,
          title: 'Portfolio',
          scenario: 'prototype',
          entry: 'index.html',
          revision: '1',
          previewBase: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${workspaceBToken}/`,
        } as any,
      });
      await act(async () => {
        dispatchPrivateAccountChanged(false);
        await Promise.resolve();
      });
      await flush();

      expect(getProjectSpy).toHaveBeenCalledTimes(3);
      const workspaceBFrame = container.querySelector<HTMLIFrameElement>('iframe');
      expect(workspaceBFrame?.getAttribute('src')).toContain(workspaceBToken);
      expect(workspaceBFrame?.getAttribute('src')).not.toContain(initialToken);
      act(() => root.unmount());
      container.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps renewing after two reactive recoveries: proactive renewal resets the burst and spaced expiries get a fresh budget (OPEND-8724)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', undefined);
    setCachedCloudDisklessMode(true);
    const makeToken = (iatSec: number, expSec: number, tag: string) =>
      `om_dpt_${btoa(JSON.stringify({ iat: iatSec, exp: expSec })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.${tag}`;

    const startMs = Date.now();
    const startSec = Math.floor(startMs / 1000);
    const projectId = 'cb02aaf6-648a-5198-819c-a149f809bc0b';

    let call = 0;
    const getProjectSpy = vi.spyOn(designClient, 'getProject').mockImplementation(async () => {
      call += 1;
      const iatSec = Math.floor(Date.now() / 1000);
      return {
        project: {
          id: projectId,
          title: 'Long-Lived Portfolio',
          scenario: 'prototype',
          entry: 'index.html',
          revision: '1',
          previewBase: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${makeToken(iatSec, iatSec + 3600, `renew${call}`)}/`,
        } as any,
      };
    });

    const emitThumbAuthExpired = (source: MessageEventSource | null) => {
      Reflect.apply(window.dispatchEvent, window, [
        new MessageEvent('message', { data: { type: 'om:thumb-auth-expired' }, source }),
      ]);
    };
    const settle = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    };

    try {
      const initialToken = makeToken(startSec, startSec + 3600, 'initial');
      const artifact: SuperAgentArtifact = {
        id: `design:${projectId}`,
        kind: 'design-project',
        title: 'Long-Lived Portfolio',
        scenario: 'prototype',
        projectId,
        entry: 'index.html',
        revision: '1',
        url: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${initialToken}/index.html?rev=1`,
        createdAt: 1,
        updatedAt: 2,
      };
      const { container, root } = renderCard(artifact, { layout: 'hero' });
      await settle();
      expect(container.querySelector('iframe')?.getAttribute('src')).toContain(initialToken);

      // Two reactive recoveries succeed within seconds: the burst count reaches its cap (2).
      for (let i = 0; i < 2; i += 1) {
        const frame = container.querySelector<HTMLIFrameElement>('iframe')!;
        await act(async () => {
          emitThumbAuthExpired(frame.contentWindow);
          await Promise.resolve();
        });
        await settle();
      }
      expect(getProjectSpy).toHaveBeenCalledTimes(2);
      expect(container.querySelector('iframe')?.getAttribute('src')).toContain('renew2');

      // ~55m later, proactive visibility polling still renews the token instead of returning early
      // at the exhausted reactive burst cap; the successful renewal also clears that burst count.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(55 * 60_000);
      });
      expect(getProjectSpy).toHaveBeenCalledTimes(3);
      expect(container.querySelector('iframe')?.getAttribute('src')).toContain('renew3');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2 * 60_000);
      });
      expect(getProjectSpy).toHaveBeenCalledTimes(3);

      // More than an hour after the reactive recoveries (and well past the 5-minute burst
      // window), a new expiry still re-signs cleanly instead of hiding the preview permanently.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(53 * 60_000);
      });
      const freshFrame = container.querySelector<HTMLIFrameElement>('iframe')!;
      expect(freshFrame).toBeTruthy();
      const callsBeforeSpacedExpiry = getProjectSpy.mock.calls.length;
      await act(async () => {
        emitThumbAuthExpired(freshFrame.contentWindow);
        await Promise.resolve();
      });
      await settle();
      expect(getProjectSpy.mock.calls.length).toBe(callsBeforeSpacedExpiry + 1);
      expect(container.querySelector('iframe')?.getAttribute('src')).toContain(`renew${callsBeforeSpacedExpiry + 1}`);

      act(() => root.unmount());
      container.remove();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('starts a fresh auth retry budget when an expiry arrives after the burst window (OPEND-8724)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', undefined);
    setCachedCloudDisklessMode(true);
    const makeToken = (iatSec: number, expSec: number, tag: string) =>
      `om_dpt_${btoa(JSON.stringify({ iat: iatSec, exp: expSec })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.${tag}`;

    const startMs = Date.now();
    const startSec = Math.floor(startMs / 1000);
    const projectId = 'cb02aaf6-648a-5198-819c-a149f809bc0c';

    let call = 0;
    const getProjectSpy = vi.spyOn(designClient, 'getProject').mockImplementation(async () => {
      call += 1;
      const iatSec = Math.floor(Date.now() / 1000);
      return {
        project: {
          id: projectId,
          title: 'Windowed Portfolio',
          scenario: 'prototype',
          entry: 'index.html',
          revision: '1',
          previewBase: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${makeToken(iatSec, iatSec + 3600, `window${call}`)}/`,
        } as any,
      };
    });

    const emitThumbAuthExpired = (source: MessageEventSource | null) => {
      Reflect.apply(window.dispatchEvent, window, [
        new MessageEvent('message', { data: { type: 'om:thumb-auth-expired' }, source }),
      ]);
    };
    const settle = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    };

    try {
      const initialToken = makeToken(startSec, startSec + 3600, 'initial');
      const artifact: SuperAgentArtifact = {
        id: `design:${projectId}`,
        kind: 'design-project',
        title: 'Windowed Portfolio',
        scenario: 'prototype',
        projectId,
        entry: 'index.html',
        revision: '1',
        url: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${initialToken}/index.html?rev=1`,
        createdAt: 1,
        updatedAt: 2,
      };
      const { container, root } = renderCard(artifact, { layout: 'hero' });
      await settle();

      // Two rapid recoveries exhaust the burst budget within seconds.
      for (let i = 0; i < 2; i += 1) {
        const frame = container.querySelector<HTMLIFrameElement>('iframe')!;
        await act(async () => {
          emitThumbAuthExpired(frame.contentWindow);
          await Promise.resolve();
        });
        await settle();
      }
      expect(getProjectSpy).toHaveBeenCalledTimes(2);
      expect(container.querySelector('iframe')?.getAttribute('src')).toContain('window2');

      // Six minutes later (past the 5-minute burst window, before the 55-minute proactive renewal),
      // the next expiry belongs to a new cycle and must still re-sign.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6 * 60_000);
      });
      expect(getProjectSpy).toHaveBeenCalledTimes(2);
      const laterFrame = container.querySelector<HTMLIFrameElement>('iframe')!;
      await act(async () => {
        emitThumbAuthExpired(laterFrame.contentWindow);
        await Promise.resolve();
      });
      await settle();
      expect(getProjectSpy).toHaveBeenCalledTimes(3);
      expect(container.querySelector('iframe')?.getAttribute('src')).toContain('window3');

      act(() => root.unmount());
      container.remove();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('clears expired URL immediately on hidden tab return (>1h, even with clock skew) without remounting expired iframe (OPEND-8724)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', undefined);
    setCachedCloudDisklessMode(true);
    const makeToken = (iatSec: number, expSec: number, tag: string) =>
      `om_dpt_${btoa(JSON.stringify({ iat: iatSec, exp: expSec })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.${tag}`;

    // Simulate client clock lagging 15 minutes behind the server clock so claims.exp still appears
    // > Date.now() + 5m after 60 minutes of local elapsed time.
    const startMs = Date.now();
    const serverStartSec = Math.floor((startMs + 15 * 60_000) / 1000);
    const initialToken = makeToken(serverStartSec, serverStartSec + 3600, 'hour0');
    const renewedToken = makeToken(serverStartSec + 3700, serverStartSec + 7300, 'hour1');
    const projectId = 'cb02aaf6-648a-5198-819c-a149f809bc06';
    let resolveRenewal!: (value: { project: any }) => void;
    const getProjectSpy = vi.spyOn(designClient, 'getProject').mockImplementation(
      () => new Promise(resolve => { resolveRenewal = resolve; }),
    );
    let hidden = false;
    const originalHiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });

    try {
      const artifact: SuperAgentArtifact = {
        id: `design:${projectId}`,
        kind: 'design-project',
        title: 'Long Session Deck',
        scenario: 'prototype',
        projectId,
        entry: 'index.html',
        revision: '1',
        url: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${initialToken}/index.html?rev=1`,
        createdAt: 1,
        updatedAt: 2,
      };
      const { container, root } = renderCard(artifact, { layout: 'hero' });
      await act(async () => { await Promise.resolve(); });

      expect(container.querySelector('iframe')?.getAttribute('src')).toContain(initialToken);
      expect(getProjectSpy).not.toHaveBeenCalled();

      // Hide the tab for 60 minutes, then return.
      const emitVisibilityChange = () => Reflect.apply(document.dispatchEvent, document, [new Event('visibilitychange')]);
      await act(async () => {
        hidden = true;
        emitVisibilityChange();
      });
      vi.setSystemTime(startMs + 60 * 60_000);

      await act(async () => {
        hidden = false;
        emitVisibilityChange();
        await Promise.resolve();
      });

      // Even though claims.exp is still > Date.now() + 5m due to 15m client clock skew,
      // the local elapsed renew window (55m) expired: no expired iframe may mount while getProject is in-flight.
      expect(getProjectSpy).toHaveBeenCalledWith(projectId);
      expect(container.querySelector('iframe')).toBeNull();

      await act(async () => {
        resolveRenewal({
          project: {
            id: projectId,
            title: 'Long Session Deck',
            scenario: 'prototype',
            entry: 'index.html',
            revision: '1',
            previewBase: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${renewedToken}/`,
          },
        });
        await Promise.resolve();
      });

      expect(container.querySelector('iframe')?.getAttribute('src')).toContain(renewedToken);

      act(() => root.unmount());
      container.remove();
    } finally {
      if (originalHiddenDesc) Object.defineProperty(document, 'hidden', originalHiddenDesc);
      else delete (document as { hidden?: boolean }).hidden;
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('fetches new project immediately when switching projectId mid-flight and stops polling on permanent 404 (OPEND-8724)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', undefined);
    setCachedCloudDisklessMode(true);
    const makeToken = (iatSec: number, expSec: number, tag: string) =>
      `om_dpt_${btoa(JSON.stringify({ iat: iatSec, exp: expSec })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.${tag}`;

    const nowSec = Math.floor(Date.now() / 1000);
    const tokenA = makeToken(nowSec, nowSec + 3600, 'projA');
    const tokenB = makeToken(nowSec, nowSec + 3600, 'projB');
    const projectA = 'cb02aaf6-648a-5198-819c-a149f809bc07';
    const projectB = 'cb02aaf6-648a-5198-819c-a149f809bc08';
    const projectDeleted = 'cb02aaf6-648a-5198-819c-a149f809bc09';

    let resolveA!: (value: { project: any }) => void;
    const getProjectSpy = vi.spyOn(designClient, 'getProject').mockImplementation((id: string) => {
      if (id === projectA) {
        return new Promise(resolve => { resolveA = resolve; });
      }
      if (id === projectB) {
        return Promise.resolve({
          project: {
            id: projectB,
            title: 'Project B',
            scenario: 'prototype',
            entry: 'index.html',
            revision: '2',
            previewBase: `https://preview.example.test/motion-api/design/raw/${projectB}/~t/${tokenB}/`,
          } as any,
        });
      }
      return Promise.reject(new DesignApiError('NOT_FOUND', 'Design project not found', 404));
    });

    try {
      const artifactA: SuperAgentArtifact = {
        id: `design:${projectA}`,
        kind: 'design-project',
        title: 'Project A',
        scenario: 'prototype',
        projectId: projectA,
        entry: 'index.html',
        revision: '1',
        url: `${designRoutes.raw(projectA, 'index.html')}?rev=1`,
        createdAt: 1,
        updatedAt: 2,
      };
      const artifactB: SuperAgentArtifact = {
        ...artifactA,
        id: `design:${projectB}`,
        title: 'Project B',
        projectId: projectB,
        revision: '2',
        url: `${designRoutes.raw(projectB, 'index.html')}?rev=2`,
      };
      const artifactDeleted: SuperAgentArtifact = {
        ...artifactA,
        id: `design:${projectDeleted}`,
        title: 'Deleted Project',
        projectId: projectDeleted,
        revision: '3',
        url: `${designRoutes.raw(projectDeleted, 'index.html')}?rev=3`,
      };

      const { container, root, onOpenArtifactId } = renderCard(artifactA, { layout: 'hero' });
      await act(async () => { await Promise.resolve(); });
      expect(getProjectSpy).toHaveBeenCalledWith(projectA);

      // Switch to projectB while projectA's getProject is still in-flight: must immediately fetch projectB.
      await act(async () => {
        root.render(
          <I18nProvider>
            <ArtifactDeliverableCard artifact={artifactB} layout="hero" onOpenArtifactId={onOpenArtifactId} />
          </I18nProvider>,
        );
        await Promise.resolve();
      });
      expect(getProjectSpy).toHaveBeenCalledWith(projectB);
      expect(container.querySelector('iframe')?.getAttribute('src')).toContain(tokenB);

      // Late resolution of projectA must not overwrite projectB or poison cache.
      await act(async () => {
        resolveA({
          project: {
            id: projectA,
            title: 'Project A',
            scenario: 'prototype',
            entry: 'index.html',
            revision: '1',
            previewBase: `https://preview.example.test/motion-api/design/raw/${projectA}/~t/${tokenA}/`,
          },
        });
        await Promise.resolve();
      });
      expect(container.querySelector('iframe')?.getAttribute('src')).toContain(tokenB);

      // Permanent 404 stops 60s visibility polling.
      getProjectSpy.mockClear();
      await act(async () => {
        root.render(
          <I18nProvider>
            <ArtifactDeliverableCard artifact={artifactDeleted} layout="hero" onOpenArtifactId={onOpenArtifactId} />
          </I18nProvider>,
        );
        await Promise.resolve();
      });
      expect(getProjectSpy).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5 * 60_000);
      });
      expect(getProjectSpy).toHaveBeenCalledTimes(1);

      act(() => root.unmount());
      container.remove();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('OPEND-8724: never mounts an expired om_dpt_ token in cloud mode, mints fresh previewBase, and renews before 1h expiry or tab wake', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 23, 12, 0, 0));
    setCachedCloudDisklessMode(true);
    const minute = 60_000;
    const projectId = 'cb02aaf6-648a-5198-819c-a149f809bc04';
    const makeToken = (iatOffsetMs: number, name: string) => {
      const iat = Math.floor((Date.now() + iatOffsetMs) / 1000);
      return `om_dpt_${btoa(JSON.stringify({ iat, exp: iat + 3600 })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.${name}`;
    };
    const makeBase = (tok: string) => `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${tok}/`;
    const advance = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };

    try {
      const expiredToken = makeToken(-5 * 60 * minute, 'expired');
      const staleArtifact: SuperAgentArtifact = {
        id: `design:${projectId}`,
        kind: 'design-project',
        title: 'Kai Wen Portfolio',
        scenario: 'prototype',
        projectId,
        entry: 'index.html',
        revision: '1',
        url: `${makeBase(expiredToken)}index.html?rev=1`,
        createdAt: 1,
        updatedAt: 2,
      };

      // Hold first getProject promise so we can assert ZERO iframe mounts with the expired URL while in flight.
      let resolveFirst!: (val: { project: { id: string; entry: string; revision: string; previewBase: string } }) => void;
      const firstPromise = new Promise<{ project: { id: string; entry: string; revision: string; previewBase: string } }>(resolve => {
        resolveFirst = resolve;
      });
      // Simulate server clock running 20 minutes behind viewer clock on fresh tokens (like design.test.tsx).
      const freshBase1 = makeBase(makeToken(-20 * minute, 'fresh1'));
      const getProjectSpy = vi.spyOn(designClient, 'getProject').mockImplementationOnce(
        () => firstPromise as unknown as ReturnType<typeof designClient.getProject>,
      );

      const { container, root } = renderCard(staleArtifact, { layout: 'hero' });
      await advance(0);
      // Expired persisted URL must NEVER mount an iframe.
      expect(container.querySelector('.om-sa-deliverable-design-thumb iframe')).toBeNull();
      expect(getProjectSpy).toHaveBeenCalledTimes(1);

      // Once fresh previewBase resolves, the iframe mounts directly with the fresh token.
      await act(async () => {
        resolveFirst({ project: { id: projectId, entry: 'index.html', revision: '1', previewBase: freshBase1 } });
        await Promise.resolve();
      });
      await advance(0);
      const iframe1 = container.querySelector<HTMLIFrameElement>('.om-sa-deliverable-design-thumb iframe');
      expect(iframe1).not.toBeNull();
      expect(iframe1!.getAttribute('src')).toContain('fresh1');
      expect(iframe1!.getAttribute('src')).not.toContain('expired');

      // 55 minutes later (measured from receipt time, immune to the 20m server clock skew),
      // proactive renewal rotates the iframe to fresh2 before the 1h token lapses.
      let nextTokenName = 'fresh2';
      getProjectSpy.mockImplementation(async () => ({
        project: {
          id: projectId,
          entry: 'index.html',
          revision: '1',
          previewBase: makeBase(makeToken(-20 * minute, nextTokenName)),
        },
      }) as unknown as Awaited<ReturnType<typeof designClient.getProject>>);

      await advance(54 * minute);
      expect(getProjectSpy).toHaveBeenCalledTimes(1);
      await advance(2 * minute);
      expect(getProjectSpy).toHaveBeenCalledTimes(2);
      const iframe2 = container.querySelector<HTMLIFrameElement>('.om-sa-deliverable-design-thumb iframe');
      expect(iframe2?.getAttribute('src')).toContain('fresh2');

      // If the browser sleeps / stays hidden past expiry and then wakes up, visibilitychange
      // immediately clears the expired URL so ScaledPreviewThumb cannot remount it before refresh finishes.
      let resolveWake!: (val: { project: { id: string; entry: string; revision: string; previewBase: string } }) => void;
      getProjectSpy.mockImplementationOnce(
        () => new Promise(resolve => { resolveWake = resolve; }) as unknown as ReturnType<typeof designClient.getProject>,
      );
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      await act(async () => { Reflect.apply(document.dispatchEvent, document, [new Event('visibilitychange')]); });
      vi.setSystemTime(Date.now() + 90 * minute);
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      await act(async () => { Reflect.apply(document.dispatchEvent, document, [new Event('visibilitychange')]); });
      expect(container.querySelector('.om-sa-deliverable-design-thumb iframe')).toBeNull();

      nextTokenName = 'fresh3';
      const wakeBase = makeBase(makeToken(0, 'fresh3'));
      await act(async () => {
        resolveWake({ project: { id: projectId, entry: 'index.html', revision: '1', previewBase: wakeBase } });
        await Promise.resolve();
      });
      await advance(0);
      const iframe3 = container.querySelector<HTMLIFrameElement>('.om-sa-deliverable-design-thumb iframe');
      expect(iframe3?.getAttribute('src')).toContain('fresh3');

      act(() => root.unmount());
      container.remove();
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('brands TV Studio canvas and interactive artifacts with Short Drama Studio icon, tone, and non-duplicated subtitle', async () => {
    const tvCanvasWithSubtitle: SuperAgentArtifact = {
      id: 'tv:proj-1:canvas-1',
      kind: 'web',
      title: '剑冢雨 · 20s 国风仙侠动态漫剧',
      subtitle: 'Short Drama Studio',
      url: 'https://open-design.example/opentv-app/projects/proj-1/canvas/canvas-1?cloud=1&embed=studio&workspaceId=ws-1',
      createdAt: 1,
      updatedAt: 2,
    };
    const tvZipWithoutSubtitle: SuperAgentArtifact = {
      id: 'tv:proj-2:canvas-2',
      kind: 'web',
      title: '霓虹雨夜',
      url: 'https://open-design.example/opentv-app/projects/proj-2/canvas/canvas-2?cloud=1&embed=studio',
      createdAt: 1,
      updatedAt: 2,
    };
    const tvInteractive: SuperAgentArtifact = {
      id: 'tv-interactive:proj-3:story-1',
      kind: 'web',
      title: '金銮惊变',
      subtitle: 'TV Studio',
      url: 'https://open-design.example/opentv-app/projects/proj-3/interactive/canvas-3?story=story-1',
      createdAt: 1,
      updatedAt: 2,
    };
    const tvInteractiveQueryOnly: SuperAgentArtifact = {
      id: 'tv-interactive:proj-ig:story-1',
      kind: 'web',
      title: '最后一通外卖',
      url: '/opentv-app/projects/proj-ig/interactive?cloud=1&embed=studio&story=story-1',
      createdAt: 1,
      updatedAt: 2,
    };
    const tvInteractiveAbsoluteQueryOnly: SuperAgentArtifact = {
      id: 'tv-interactive:proj-ig2:story-2',
      kind: 'web',
      title: '夜班电梯',
      url: 'https://open-design.example/opentv-app/projects/proj-ig2/interactive?cloud=1&embed=studio&story=story-2',
      createdAt: 1,
      updatedAt: 2,
    };

    for (const artifact of [
      tvCanvasWithSubtitle,
      tvZipWithoutSubtitle,
      tvInteractive,
      tvInteractiveQueryOnly,
      tvInteractiveAbsoluteQueryOnly,
    ]) {
      const meta = artifactDeliverableMeta(artifact);
      expect(meta).toEqual({
        icon: 'clapperboard-line',
        tone: 'video',
        typeLabel: 'Short Drama Studio',
        primaryActionLabel: 'Open editor',
        primaryActionIcon: 'clapperboard-line',
      });
    }

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <div>
            <ArtifactDeliverableCard artifact={tvCanvasWithSubtitle} onOpenArtifactId={vi.fn()} />
            <ArtifactDeliverableCard artifact={tvZipWithoutSubtitle} onOpenArtifactId={vi.fn()} />
            <ArtifactDeliverableCard artifact={tvInteractiveQueryOnly} onOpenArtifactId={vi.fn()} />
          </div>
        </I18nProvider>,
      );
    });
    await flush();

    const cards = [...container.querySelectorAll<HTMLElement>('.om-sa-deliverable-card')];
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(card.querySelector('.om-sa-deliverable-icon')?.getAttribute('data-tone')).toBe('video');
      expect(card.querySelector('[data-odui-icon="clapperboard-line"]')).toBeTruthy();
      expect(card.querySelector('[data-odui-icon="global-line"]')).toBeNull();
      // Never renders "网页" or duplicated "短剧工作室 · 短剧工作室".
      expect(card.querySelector('.om-sa-deliverable-meta small')?.textContent?.trim()).toBe('短剧工作室');
      expect(card.textContent).not.toContain('网页');
      expect(card.textContent).not.toContain('复制链接');
      expect(card.textContent).not.toContain('在系统浏览器中打开');
    }

    act(() => root.unmount());
    container.remove();
  });

  it('keeps Design deliverable thumbnail iframe stable when cloud signed preview tokens rotate for the same revision', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    setCachedCloudDisklessMode(true);
    const makeSignedToken = (iatOffsetSec: number, label: string) => {
      const iat = Math.floor(Date.now() / 1000) + iatOffsetSec;
      const payload = btoa(JSON.stringify({ iat, exp: iat + 3600 }))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      return `om_dpt_${payload}.${label}`;
    };
    try {
      const firstUrl = `https://preview.example.test/motion-api/design/raw/d-stable-1/~t/${makeSignedToken(-10, 'tok1')}/index.html?rev=2`;
      const rotatedUrl = `https://preview.example.test/motion-api/design/raw/d-stable-1/~t/${makeSignedToken(0, 'tok2')}/index.html?rev=2`;
      const baseArtifact: SuperAgentArtifact = {
        id: 'design:d-stable-1',
        kind: 'design-project',
        title: 'Storyboard Handoff',
        scenario: 'document',
        projectId: 'd-stable-1',
        entry: 'index.html',
        revision: '2',
        url: firstUrl,
        createdAt: 1,
        updatedAt: 2,
      };
      const { container, root } = renderCard(baseArtifact, { layout: 'hero' });
      await flush();

      const thumb = container.querySelector<HTMLElement>('.om-sa-deliverable-design-thumb')!;
      const initialIframe = thumb.querySelector<HTMLIFrameElement>('iframe')!;
      expect(initialIframe).toBeTruthy();
      expect(initialIframe.getAttribute('src')).toContain(firstUrl);

      await act(async () => {
        initialIframe.dispatchEvent(new Event('load'));
      });
      expect(thumb.getAttribute('data-loaded')).toBe('true');

      // Re-rendering with a rotated signed token for the same project + revision must not reset the loaded preview.
      await act(async () => {
        root.render(
          <I18nProvider>
            <ArtifactDeliverableCard
              artifact={{ ...baseArtifact, url: rotatedUrl, updatedAt: 3 }}
              layout="hero"
              onOpenArtifactId={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      await flush();

      const nextIframe = thumb.querySelector<HTMLIFrameElement>('iframe')!;
      expect(nextIframe).toBe(initialIframe);
      expect(nextIframe.getAttribute('src')).toContain(firstUrl);
      expect(thumb.getAttribute('data-loaded')).toBe('true');

      act(() => root.unmount());
      container.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('plays and downloads an opendesign_present TV asset-video deliverable card on merged site (/studio/_api/site) without corrupting /api/opentv/ or query params', async () => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', PUBLIC_BASE_META_NAME);
    meta.setAttribute('content', '/studio');
    meta.setAttribute('data-origin', 'https://open-design.ai');
    meta.setAttribute('data-api', '/studio/_api/site');
    meta.setAttribute('data-auth', '/studio/_api/game');
    meta.setAttribute('data-assets', '/studio-assets/game/build-1');
    document.head.appendChild(meta);
    resetPublicBaseCache();

    const stitchedMp4 = 'fed0f7b2-d02b-421a-8ce3-4907f99498e6.mp4';
    const expectedMediaUrl = `/studio/_api/site/api/opentv/assets/tv-proj-1/${stitchedMp4}/file`;
    const expectedDownloadUrl = `${expectedMediaUrl}?download=1&filename=ep2.mp4`;

    // appendDownloadParam must not mangle an existing ?download=1&filename=... query string
    expect(appendDownloadParam(`/api/opentv/assets/tv-proj-1/${stitchedMp4}/file?download=1&filename=ep2.mp4`)).toBe(
      `/api/opentv/assets/tv-proj-1/${stitchedMp4}/file?download=1&filename=ep2.mp4`,
    );

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([0, 1, 2]), {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Disposition': 'attachment; filename="ep2.mp4"',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-tv-mp4');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const tvVideoArtifact: SuperAgentArtifact = {
      id: `tv-asset:tv-proj-1:${stitchedMp4}`,
      kind: 'asset-video',
      title: 'EP2 Final Cut',
      projectId: 'tv-proj-1',
      url: `/api/opentv/assets/tv-proj-1/${stitchedMp4}/file`,
      downloadUrl: `/api/opentv/assets/tv-proj-1/${stitchedMp4}/file?download=1&filename=ep2.mp4`,
      createdAt: 1,
      updatedAt: 2,
    };

    try {
      const { container, root, onNotify } = renderCard(tvVideoArtifact, { layout: 'hero' });
      await flush();

      // Hero stage video must use merged-site apiPath, NOT /motion-api/opentv/...
      const stageVideo = container.querySelector<HTMLVideoElement>('video.om-sa-deliverable-stage-img');
      expect(stageVideo?.getAttribute('src')).toBe(expectedMediaUrl);

      // Clicking Play opens MediaPreviewLightbox with the normalized merged-site URL
      const playButton = container.querySelector<HTMLButtonElement>('.om-sa-deliverable-btn[data-primary]')!;
      await act(async () => playButton.click());
      await flush();

      const lightboxVideo = document.querySelector<HTMLVideoElement>('video.om-sa-lightbox-video');
      expect(lightboxVideo?.getAttribute('src')).toBe(expectedMediaUrl);

      // Clicking Download fetches the merged-site downloadUrl with ?download=1&filename=ep2.mp4 intact
      const downloadButton = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-deliverable-btn')]
        .find(b => b.textContent?.includes('Download'))!;
      await act(async () => downloadButton.click());
      await flush();

      expect(fetchSpy).toHaveBeenCalledWith(expectedDownloadUrl);
      expect(createUrlSpy).toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith('Downloaded ep2.mp4', 'info');

      act(() => root.unmount());
      container.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
