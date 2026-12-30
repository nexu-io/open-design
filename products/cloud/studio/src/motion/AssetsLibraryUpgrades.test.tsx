// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryAsset } from '../../../shared/asset-library';
import { PUBLIC_BASE_META_NAME, resetPublicBaseCache } from '../../../shared/public-base';
import { AssetDetailWorkspace } from './AssetDetailWorkspace';
import { AssetCardActionMenu } from './AssetBrowserMenu';
import { AssetGalleryToolbar } from './AssetGalleryToolbar';
import { AssetsBulkActionBar } from './AssetsLibraryOverlays';
import { useAssetsLibraryActions } from './useAssetsLibraryActions';
import { useAssetBrowser } from './AssetBrowser';
import { ProjectCardMoreMenu, ProjectEditDialog } from './ProjectCardPrimitives';
import { TvAssetsGrid, type MyTvWorkspace } from './tv/TvAssetsSection';
import { TrashedMotionProjectsSection } from './TrashedStudioProjectsSection';
import { useStudioProjectCardManager } from './AssetsProjectsBridge';
import { useAssetDetailQuickActions, resolveBulkSuperAgentAttachments, buildBulkSuperAgentHandoff } from './useAssetsPageUpgrades';
import { assetRequest } from './assetClient';
import * as pageTracking from './pageTracking';
import * as trackingV2 from './trackingV2';
import { invalidateAssetListCache } from './assetCache';

vi.mock('../i18n/I18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (text: string, params?: Record<string, string | number>) =>
      params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text,
    formatDate: () => 'Dec 26, 2026',
  }),
}));
vi.mock('./assetClient', () => ({ assetRequest: vi.fn() }));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/cloudRuntime')>(),
  useCloudDisklessMode: () => true,
  useIsKnownCloudGuest: () => false,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  invalidateAssetListCache();
  vi.mocked(assetRequest).mockReset();
  vi.mocked(assetRequest).mockResolvedValue({ assets: [], total: 0, nextOffset: null });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('Asset Library UX upgrades', () => {
  it('renders Open in new tab, Copy link, and Edit project in ProjectCardMoreMenu even when read-only', async () => {
    const onOpenInNewTab = vi.fn();
    const onCopyLink = vi.fn();
    const onEdit = vi.fn();
    await act(async () => {
      root.render(
        <ProjectCardMoreMenu
          isTeamWorkspace={false}
          canToggleVisibility={false}
          canRename={false}
          canDelete={false}
          callbacks={{ onOpenInNewTab, onCopyLink, onEdit }}
        />,
      );
    });
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    expect(trigger).toBeTruthy();
    await act(async () => trigger.click());
    const items = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')];
    expect(items.map(i => i.textContent)).toEqual(['Open in new tab', 'Copy link']);
    await act(async () => items[0].click());
    expect(onOpenInNewTab).toHaveBeenCalledTimes(1);
  });

  it('ProjectEditDialog submits updated name and visibility in team workspace and shows private status in personal workspace', async () => {
    const onSubmit = vi.fn();
    const onInvite = vi.fn();
    await act(async () => {
      root.render(
        <ProjectEditDialog
          title="Edit project"
          initialValue="Old Name"
          initialVisibility="private"
          isTeamWorkspace
          canToggleVisibility
          onClose={() => {}}
          onSubmit={onSubmit}
        />,
      );
    });
    const teamRadio = [...document.querySelectorAll<HTMLElement>('[role=radio]')].find(el => el.textContent?.includes('Team shared'))!;
    expect(teamRadio).toBeTruthy();
    await act(async () => teamRadio.click());
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Project name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'New Name');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const saveBtn = [...document.querySelectorAll<HTMLButtonElement>('button[type=submit]')][0]!;
    await act(async () => saveBtn.click());
    expect(onSubmit).toHaveBeenCalledWith('New Name', 'team');

    await act(async () => {
      root.render(
        <ProjectEditDialog
          title="Edit project"
          initialValue="Solo"
          isTeamWorkspace={false}
          canToggleVisibility={false}
          onInviteTeammates={onInvite}
          onClose={() => {}}
          onSubmit={onSubmit}
        />,
      );
    });
    expect(document.body.textContent).toContain('Private project');
    const inviteBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Invite teammates'))!;
    expect(inviteBtn).toBeTruthy();
    await act(async () => inviteBtn.click());
    expect(onInvite).toHaveBeenCalledTimes(1);
  });

  it('TvAssetsGrid renders 3-grid collage cover without synthetic sub-type filter pills', async () => {
    const workspace: MyTvWorkspace = {
      projects: [
        { id: 'p1', title: 'Neon Drama', kind: 'short-drama', visibility: 'private', createdAt: '2026-12-26T10:00:00Z' },
        { id: 'p2', title: 'Manga Quest', kind: 'comic-drama', visibility: 'team', createdAt: '2026-12-25T10:00:00Z' },
      ],
      assets: [
        { assetId: 'a1', projectId: 'p1', projectTitle: 'Neon Drama', kind: 'image', url: 'https://cdn.example/1.png', createdAt: '2026-12-26T10:00:00Z' },
        { assetId: 'a2', projectId: 'p1', projectTitle: 'Neon Drama', kind: 'image', url: 'https://cdn.example/2.png', createdAt: '2026-12-26T09:00:00Z' },
        { assetId: 'a3', projectId: 'p1', projectTitle: 'Neon Drama', kind: 'image', url: 'https://cdn.example/3.png', createdAt: '2026-12-26T08:00:00Z' },
      ],
      error: false,
      retry: () => {},
    };
    await act(async () => {
      root.render(<TvAssetsGrid data={workspace} query="" cardSize="lg" sort="newest" viewMode="grid" />);
    });
    const collage = container.querySelector('.om-tv-collage[data-count="3"]');
    expect(collage).toBeTruthy();
    expect(collage!.querySelectorAll('img.om-asset-tv-thumb')).toHaveLength(3);
    expect(container.querySelector('.om-asset-subfilters')).toBeNull();
  });

  it('TrashedMotionProjectsSection renders card grid with click selection and card menu restore', async () => {
    const onRestore = vi.fn();
    const onDelete = vi.fn();
    const onQuickSelect = vi.fn();
    await act(async () => {
      root.render(
        <TrashedMotionProjectsSection
          projects={[
            { id: 'm1', title: 'Old Reel', createdAt: 1000, openedAt: 2000, trashedAt: 3000 },
          ]}
          onQuickToggleSelect={onQuickSelect}
          onRestore={onRestore}
          onDeletePermanently={onDelete}
        />,
      );
    });
    expect(container.querySelector('.om-asset-grid .om-asset-tile')).toBeTruthy();
    expect(container.textContent).toContain('Old Reel');
    const cardBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Old Reel"]')!;
    await act(async () => cardBtn.click());
    expect(onQuickSelect).toHaveBeenCalledWith('m1');

    const moreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    await act(async () => moreBtn.click());
    const restoreItem = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(el => el.textContent?.includes('Restore'))!;
    await act(async () => restoreItem.click());
    expect(onRestore).toHaveBeenCalledTimes(1);
  });

  it('AssetGalleryToolbar displays tab counts and Card size / Group by date controls without unbacked client filters', async () => {
    const onCardSize = vi.fn();
    const onGroupByDate = vi.fn();
    function Harness() {
      const browser = useAssetBrowser({ kind: 'image' });
      return (
        <AssetGalleryToolbar
          browser={browser}
          onKindChange={() => {}}
          tabCounts={{ all: 12, design: 3, motion: 2, games: 1, tv: 2, image: 4, trash: 2 }}
          onDesign={() => {}}
          onMotion={() => {}}
          onGames={() => {}}
          onTv={() => {}}
          cardSize="md"
          onCardSizeChange={onCardSize}
          groupByDate={false}
          onGroupByDateChange={onGroupByDate}
          viewMode="grid"
          onViewModeChange={() => {}}
        />
      );
    }
    await act(async () => root.render(<Harness />));
    expect(container.querySelectorAll('.om-asset-tab-count').length).toBeGreaterThanOrEqual(6);
    expect(container.querySelector('button[aria-label="Model"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Date range"]')).toBeNull();

    const sortBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Sort"]')!;
    await act(async () => sortBtn.click());
    const largeOpt = [...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')].find(el => el.textContent === 'Large')!;
    await act(async () => largeOpt.click());
    expect(onCardSize).toHaveBeenCalledWith('lg');
  });

  it('AssetDetailWorkspace exposes Copy image, Copy URL, and Quick tools for images', async () => {
    const onCopyImage = vi.fn();
    const onCopyUrl = vi.fn();
    const onQuick = vi.fn();
    const asset: LibraryAsset = {
      id: 'img-1',
      name: 'Hero Poster',
      modality: 'image',
      currentVersionId: 'v1',
      createdAt: 1000,
      updatedAt: 1000,
      versions: [{
        id: 'v1',
        source: 'generated',
        mimeType: 'image/png',
        bytes: 2048,
        width: 1024,
        height: 1024,
        createdAt: 1000,
        references: [],
      }],
    };
    await act(async () => {
      root.render(
        <AssetDetailWorkspace
          asset={asset}
          versionId="v1"
          active
          uploading={false}
          navigation={<div />}
          onBack={() => {}}
          onVersion={() => {}}
          onOpenReference={() => {}}
          onDownload={() => {}}
          onCopyImage={onCopyImage}
          onCopyUrl={onCopyUrl}
          onQuickStudioAction={onQuick}
        />,
      );
    });
    const copyImgBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Copy image'))!;
    const copyUrlBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Copy URL'))!;
    const relightBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Relight'))!;
    await act(async () => copyImgBtn.click());
    await act(async () => copyUrlBtn.click());
    await act(async () => relightBtn.click());
    expect(onCopyImage).toHaveBeenCalledTimes(1);
    expect(onCopyUrl).toHaveBeenCalledTimes(1);
    expect(onQuick).toHaveBeenCalledWith('relight');
  });

  it('Copy link and Copy URL preserve the merged-site od-public-base prefix', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const meta = document.createElement('meta');
    meta.name = PUBLIC_BASE_META_NAME;
    meta.content = '/studio';
    meta.setAttribute('data-origin', window.location.origin);
    meta.setAttribute('data-api', '/studio/_api/site');
    meta.setAttribute('data-auth', '/studio/_api/auth');
    meta.setAttribute('data-assets', '/studio/_assets');
    document.head.appendChild(meta);
    resetPublicBaseCache();

    let copyProjectLink: (() => void) | undefined;
    let copyAssetUrl: (() => Promise<void>) | undefined;
    const sampleAsset: LibraryAsset = {
      id: 'asset-42',
      name: 'Poster',
      modality: 'image',
      currentVersionId: 'ver-1',
      createdAt: 1000,
      updatedAt: 1000,
      versions: [{
        id: 'ver-1',
        source: 'generated',
        mimeType: 'image/png',
        bytes: 1024,
        width: 512,
        height: 512,
        createdAt: 1000,
        references: [],
      }],
    };
    function ClipboardHarness() {
      const manager = useStudioProjectCardManager({
        refreshDesign: () => {},
        refreshMotion: () => {},
        refreshTv: () => {},
        onToast: () => {},
        onError: () => {},
      });
      const detail = useAssetDetailQuickActions({
        selected: sampleAsset,
        version: sampleAsset.versions[0],
        validateLibraryReference: () => undefined,
        reportUseAsReference: () => {},
        onToastInfo: () => {},
        onError: () => {},
        t: (text: string) => text,
      });
      copyProjectLink = () => manager.tvActions.onCopyLink?.({ id: 'tv-9', title: 'Pilot', activeCanvasId: 'c1' });
      copyAssetUrl = detail.copySelectedUrl;
      return null;
    }

    try {
      await act(async () => root.render(<ClipboardHarness />));
      await act(async () => { copyProjectLink?.(); });
      await act(async () => { await copyAssetUrl?.(); });
      expect(writeText).toHaveBeenNthCalledWith(
        1,
        `${window.location.origin}/studio/tv/projects/tv-9/canvas/c1`,
      );
      expect(writeText).toHaveBeenNthCalledWith(
        2,
        `${window.location.origin}/studio/_api/site/motion-api/assets/asset-42/versions/ver-1/file`,
      );
    } finally {
      meta.remove();
      resetPublicBaseCache();
    }
  });

  it('ProjectCardMoreMenu exposes Create from asset even on teammate shared projects', async () => {
    const onCreateWithProject = vi.fn();
    await act(async () => {
      root.render(
        <ProjectCardMoreMenu
          isTeamWorkspace
          visibility="team"
          canToggleVisibility={false}
          canRename={false}
          canDelete={false}
          callbacks={{ onOpenInNewTab: vi.fn(), onCopyLink: vi.fn(), onCreateWithProject }}
        />,
      );
    });
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    await act(async () => trigger.click());
    const items = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')];
    expect(items.map(i => i.textContent)).toEqual(['Open in new tab', 'Copy link', 'Create from asset']);
    await act(async () => items[2].click());
    expect(onCreateWithProject).toHaveBeenCalledTimes(1);
  });

  it('allows selecting teammate shared projects for Super Agent creation while disabling removal', async () => {
    const openInSuperAgent = vi.fn();
    const onBulkRemoveProject = vi.fn();
    const sharedDesign = {
      id: 'd-team',
      title: 'Shared Brand System',
      scenario: 'design-system' as const,
      source: 'blank' as const,
      entry: 'index.html',
      revision: 'r1',
      designSystemId: 'ds-1',
      templateId: null,
      versionId: null,
      versionLabel: null,
      visibility: 'team' as const,
      isOwner: false,
      createdAt: 1000,
      updatedAt: 2000,
    };

    function SharedSelectHarness() {
      const selectedAssetRef = { current: undefined };
      const actions = useAssetsLibraryActions({
        studio: false,
        kind: 'all',
        gamesView: false,
        designView: true,
        motionView: false,
        isTeamWorkspace: true,
        workspaceReadOnly: false,
        visibleAssets: [],
        designProjects: [sharedDesign],
        selectableIds: ['design:d-team'],
        unmanageableIds: new Set(['design:d-team']),
        onBulkRemoveProject,
        selected: undefined,
        selectedAssetRef,
        versionId: '',
        setSelected: () => {},
        setVersionId: () => {},
        closePreview: () => {},
        refresh: () => {},
        update: async () => true,
        startDraft: () => {},
        openInSuperAgent,
        locale: 'en',
        t: (text: string, params?: Record<string, string | number>) =>
          params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text,
        showToast: () => {},
        onError: () => {},
      });
      return (
        <div>
          <button type="button" data-testid="select-shared" onClick={() => actions.quickToggleSelectId('design:d-team')}>
            pick
          </button>
          <AssetsBulkActionBar
            kind="all"
            workspaceReadOnly={false}
            visibleAssets={[]}
            selectableIds={['design:d-team']}
            actions={actions}
            onExitTrash={() => {}}
          />
        </div>
      );
    }

    await act(async () => root.render(<SharedSelectHarness />));
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="select-shared"]')!.click());
    const createBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Create with selected (1)'))!;
    const trashBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Move to trash (0)'))!;
    expect(createBtn).toBeTruthy();
    expect(createBtn.disabled).toBe(false);
    expect(trashBtn).toBeTruthy();
    expect(trashBtn.disabled).toBe(true);
    await act(async () => createBtn.click());
    expect(openInSuperAgent).toHaveBeenCalledTimes(1);
    expect(openInSuperAgent.mock.calls[0][0].attachments).toEqual([
      expect.objectContaining({ kind: 'design-project', id: 'd-team', title: 'Shared Brand System' }),
    ]);
    expect(onBulkRemoveProject).not.toHaveBeenCalled();
  });

  it('AssetCardActionMenu shows Continue from last frame only on video assets', async () => {
    const onContinue = vi.fn();
    const makeAsset = (modality: 'video' | 'image'): LibraryAsset => ({
      id: `${modality}-1`,
      name: `Sample ${modality}`,
      modality,
      currentVersionId: 'v1',
      createdAt: 1000,
      updatedAt: 1000,
      versions: [{
        id: 'v1',
        source: 'generated',
        mimeType: modality === 'video' ? 'video/mp4' : 'image/png',
        bytes: 2048,
        createdAt: 1000,
        references: [],
      }],
    });

    await act(async () => {
      root.render(
        <AssetCardActionMenu
          key="image"
          asset={makeAsset('image')}
          isTrashed={false}
          cardActions={{ onReuse: vi.fn(), onContinueFromLastFrame: onContinue }}
          triggerClassName="menu-btn"
        />,
      );
    });
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!.click());
    expect([...document.querySelectorAll<HTMLElement>('[role=menuitem]')].map(el => el.textContent)).toEqual(['Create from asset']);

    await act(async () => {
      root.render(
        <AssetCardActionMenu
          key="video"
          asset={makeAsset('video')}
          isTrashed={false}
          cardActions={{ onReuse: vi.fn(), onContinueFromLastFrame: onContinue }}
          triggerClassName="menu-btn"
        />,
      );
    });
    const videoBtn = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    await act(async () => videoBtn.click());
    const videoItems = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')];
    expect(videoItems.map(el => el.textContent)).toEqual(['Create from asset', 'Continue from last frame']);
    await act(async () => videoItems[1].click());
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('AssetsBulkActionBar sends multiple selected assets together into Super Agent', async () => {
    const openInSuperAgent = vi.fn();
    const makeAsset = (id: string, name: string): LibraryAsset => ({
      id,
      name,
      modality: 'image',
      currentVersionId: `v-${id}`,
      createdAt: 1000,
      updatedAt: 1000,
      versions: [{
        id: `v-${id}`,
        source: 'generated',
        mimeType: 'image/png',
        bytes: 1024,
        createdAt: 1000,
        references: [],
      }],
    });
    const assets = [makeAsset('a1', 'Poster A'), makeAsset('a2', 'Poster B')];

    function BulkCreateHarness() {
      const selectedAssetRef = { current: undefined };
      const actions = useAssetsLibraryActions({
        studio: false,
        kind: 'all',
        gamesView: false,
        designView: false,
        motionView: false,
        workspaceReadOnly: false,
        visibleAssets: assets,
        selected: undefined,
        selectedAssetRef,
        versionId: '',
        setSelected: () => {},
        setVersionId: () => {},
        closePreview: () => {},
        refresh: () => {},
        update: async () => true,
        startDraft: () => {},
        openInSuperAgent,
        locale: 'en',
        t: (text: string, params?: Record<string, string | number>) =>
          params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text,
        showToast: () => {},
        onError: () => {},
      });
      return (
        <div>
          <button type="button" data-testid="select-all-now" onClick={() => { actions.setBulkSelecting(true); actions.setBulkSelectedIds(['a1', 'a2']); }}>
            arm
          </button>
          <AssetsBulkActionBar
            kind="all"
            workspaceReadOnly={false}
            visibleAssets={assets}
            actions={actions}
            onExitTrash={() => {}}
          />
        </div>
      );
    }

    await act(async () => root.render(<BulkCreateHarness />));
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="select-all-now"]')!.click());
    const createBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Create with selected (2)'))!;
    expect(createBtn).toBeTruthy();
    await act(async () => createBtn.click());
    expect(openInSuperAgent).toHaveBeenCalledTimes(1);
    const handoff = openInSuperAgent.mock.calls[0][0];
    expect(handoff.attachments).toHaveLength(2);
    expect(handoff.attachments.map((item: { id: string }) => item.id)).toEqual(['a1', 'a2']);
  });

  it('resolveBulkSuperAgentAttachments & buildBulkSuperAgentHandoff bundle design, motion, game, tv projects and media assets together', () => {
    const attachments = resolveBulkSuperAgentAttachments({
      selectedIds: ['design:d1', 'motion:m1', 'game:g1', 'tv:t1', 'img-1'],
      visibleAssets: [{
        id: 'img-1',
        name: 'Key Visual',
        modality: 'image',
        currentVersionId: 'v1',
        createdAt: 1000,
        updatedAt: 1000,
        versions: [{ id: 'v1', source: 'generated', mimeType: 'image/png', bytes: 1024, createdAt: 1000, references: [] }],
      }],
      designProjects: [{ id: 'd1', title: 'Landing Page', scenario: 'web', source: 'blank', entry: 'index.html', revision: 'r1', designSystemId: null, templateId: null, versionId: null, versionLabel: null, createdAt: 1000, updatedAt: 2000 }],
      motionProjects: [{ id: 'm1', title: 'Launch Reel', createdAt: 1000, openedAt: 2000 }],
      games: [{ id: 'g1', title: 'Arcade Run', description: '', genre: 'arcade', status: 'ready', source: 'mine', cover: '', createdAt: '2026-12-26T00:00:00Z', updatedAt: '2026-12-26T01:00:00Z' }],
      tvProjects: [{ id: 't1', title: 'Cyber Drama Ep1', kind: 'short-drama', createdAt: '2026-12-26T00:00:00Z' }],
    });
    expect(attachments.map(a => `${a.kind}:${a.id}`)).toEqual([
      'design-project:d1',
      'motion-project:m1',
      'game-project:g1',
      'tv-project:t1',
      'asset:img-1',
    ]);
    const mixed = buildBulkSuperAgentHandoff(attachments, 'zh-CN')!;
    expect(mixed.mode).toBeUndefined();
    expect(mixed.attachments).toHaveLength(5);
    expect(mixed.prompt).toContain('5');

    const designOnly = buildBulkSuperAgentHandoff([attachments[0]], 'en')!;
    expect(designOnly.mode).toBe('design');
    expect(designOnly.attachments?.map(a => a.kind)).toEqual(['design-project']);
  });

  it('tracks single-asset Super Agent handoff as continue_in_agent and isolates add_reference from use_as_reference', async () => {
    const clickV2Spy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const openInSuperAgent = vi.fn();
    const videoAsset: LibraryAsset = {
      id: 'vid-1',
      name: 'Hero Clip',
      modality: 'video',
      currentVersionId: 'v1',
      createdAt: 1000,
      updatedAt: 1000,
      versions: [{ id: 'v1', source: 'generated', mimeType: 'video/mp4', bytes: 4096, createdAt: 1000, references: [] }],
    };
    let onReuse: ((asset: LibraryAsset) => void) | undefined;
    let onLastFrame: ((asset: LibraryAsset) => void) | undefined;
    function ActionTrackingHarness() {
      const selectedAssetRef = { current: undefined };
      const actions = useAssetsLibraryActions({
        studio: false,
        kind: 'all',
        gamesView: false,
        designView: false,
        motionView: false,
        workspaceReadOnly: false,
        visibleAssets: [videoAsset],
        onContinueFromLastFrame: () => {},
        selected: undefined,
        selectedAssetRef,
        versionId: '',
        setSelected: () => {},
        setVersionId: () => {},
        closePreview: () => {},
        refresh: () => {},
        update: async () => true,
        startDraft: () => {},
        openInSuperAgent,
        locale: 'en',
        t: (text: string) => text,
        showToast: () => {},
        onError: () => {},
      });
      onReuse = actions.libraryCardActions?.onReuse;
      onLastFrame = actions.libraryCardActions?.onContinueFromLastFrame;
      return null;
    }

    await act(async () => root.render(<ActionTrackingHarness />));
    await act(async () => { onReuse?.(videoAsset); });
    expect(openInSuperAgent).toHaveBeenCalledTimes(1);
    expect(clickV2Spy).toHaveBeenCalledWith({
      page: 'home',
      scene: 'my_works',
      area: 'assets_library',
      element: 'continue_in_agent',
      option_value: 'video',
      nav_target: 'chat',
    });
    expect(clickV2Spy).not.toHaveBeenCalledWith(expect.objectContaining({ element: 'create' }));

    await act(async () => { onLastFrame?.(videoAsset); });
    expect(clickV2Spy).toHaveBeenCalledWith({
      page: 'home',
      scene: 'my_works',
      area: 'assets_library',
      element: 'use_as_reference',
      option_value: 'video',
      nav_target: 'studio',
    });

    clickV2Spy.mockClear();
    pageTracking.reportAssetsClick('asset_create', 'add_reference', { task_mode: 'direct' });
    expect(clickV2Spy).toHaveBeenCalledWith(expect.objectContaining({
      page: 'home',
      scene: 'my_works',
      area: 'asset_create',
      element: 'add_reference',
      option_value: 'direct',
    }));
  });
});
