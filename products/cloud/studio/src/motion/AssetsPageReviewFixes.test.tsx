// @vitest-environment happy-dom
import { act, useRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import type { LibraryAsset } from '../../../shared/asset-library';
import { apiUrl } from '../../../shared/api-paths';
import { AssetDetailWorkspace } from './AssetDetailWorkspace';
import { SoundStudioWorkspace } from './SoundStudioWorkspace';
import { deleteLibraryAsset, deleteLibraryAssetVersion, importLibraryAssetFromUrl } from './assetClient';
import { canInviteWorkspaceMembers, openWorkspaceInvite } from './workspaceInvite';
import { AssetsBulkActionBar, AssetsLibraryDialogs, AssetsLibraryHeader } from './AssetsLibraryOverlays';
import { ensureLocaleNamespaces, translate } from '../i18n/messages';
import { mediaEditorDestination } from './creativeStudios';
import { GameAssetsRow } from './game/GameAssetsSection';
import { summarizeBulkRemovalSelection, useAssetsLibraryActions, type BulkStudioProjectKind } from './useAssetsLibraryActions';

vi.mock('../i18n/I18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (text: string, values?: Record<string, string | number>) =>
      text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match)),
    formatDate: () => 'Nov 15',
  }),
}));
vi.mock('./ResizablePane', () => ({
  ResizablePane: ({ className, children }: { className?: string; children: ReactNode }) => (
    <div className={className}>{children}</div>
  ),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeAsset(id = 'asset-1'): LibraryAsset {
  return {
    id,
    name: 'Hero Poster',
    modality: 'image',
    createdAt: 1,
    updatedAt: 2,
    currentVersionId: 'v2',
    versions: [
      { id: 'v1', createdAt: 1, source: 'upload', filename: 'hero-1.png', mimeType: 'image/png', bytes: 1024, sha256: 'a', references: [] },
      { id: 'v2', createdAt: 2, source: 'upload', filename: 'hero-2.png', mimeType: 'image/png', bytes: 2048, sha256: 'b', references: [] },
    ],
  };
}

describe('assetClient cloud prefix routes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses /motion-api/assets prefix for import-url and delete version requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ ok: true, assetId: 'a1' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

    await importLibraryAssetFromUrl({ url: 'https://assets.example.test/banner.png', name: 'Banner' });
    const importUrl = apiUrl('assets/import-url');
    expect(importUrl.startsWith(apiUrl(''))).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      importUrl,
      expect.objectContaining({ method: 'POST' }),
    );

    await deleteLibraryAsset('asset/1', { permanent: true });
    const permanentDeleteUrl = apiUrl('assets/asset%2F1?permanent=true');
    expect(permanentDeleteUrl.startsWith(apiUrl(''))).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      permanentDeleteUrl,
      expect.objectContaining({ method: 'DELETE' }),
    );

    await deleteLibraryAsset('asset/1');
    const softDeleteUrl = apiUrl('assets/asset%2F1');
    expect(fetchSpy).toHaveBeenCalledWith(
      softDeleteUrl,
      expect.objectContaining({ method: 'DELETE' }),
    );

    await deleteLibraryAssetVersion('asset/1', 'ver 2');
    const deleteVersionUrl = apiUrl('assets/asset%2F1/versions/ver%202');
    expect(deleteVersionUrl.startsWith(apiUrl(''))).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      deleteVersionUrl,
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
});

describe('workspaceInvite permission & fallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('restricts invite CTA to owner and admin roles only', () => {
    expect(canInviteWorkspaceMembers(false, { role: 'owner' })).toBe(false);
    expect(canInviteWorkspaceMembers(true, { role: 'owner' })).toBe(true);
    expect(canInviteWorkspaceMembers(true, { role: 'admin' })).toBe(true);
    expect(canInviteWorkspaceMembers(true, { role: 'editor' })).toBe(false);
    expect(canInviteWorkspaceMembers(true, { role: 'viewer' })).toBe(false);
  });

  it('opens /team with workspaceId when present and falls back to account settings otherwise', () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    const fallback = vi.fn();

    openWorkspaceInvite('https://console.example.test/settings', { externalWorkspaceId: 'ext-ws-9' }, fallback);
    expect(openSpy).toHaveBeenCalledWith(
      'https://console.example.test/team?workspaceId=ext-ws-9&invite=auto&workspaceScope=invite',
      '_blank',
      'noopener,noreferrer',
    );
    expect(fallback).not.toHaveBeenCalled();

    openSpy.mockClear();
    openWorkspaceInvite('https://console.example.test/settings', { externalWorkspaceId: null }, fallback);
    expect(openSpy).not.toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledTimes(1);
  });
});

describe('viewer read-only protection in detail, header, and Trash bulk bar', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('hides all mutating controls in AssetDetailWorkspace when readOnly is true while preserving Download', async () => {
    const asset = makeAsset();
    await act(async () => {
      root.render(
        <AssetDetailWorkspace
          asset={asset}
          versionId="v1"
          active
          uploading={false}
          readOnly
          navigation={<div />}
          onBack={() => {}}
          onVersion={() => {}}
          onUpdate={vi.fn()}
          onDeleteVersion={vi.fn()}
          onEdit={vi.fn()}
          onReference={vi.fn()}
          onUpload={vi.fn()}
          onOpenReference={() => {}}
          onDownload={() => {}}
        />,
      );
    });

    const buttons = [...container.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent?.trim());
    expect(buttons).not.toContain('Rename');
    expect(buttons).not.toContain('Edit as new version');
    expect(buttons).not.toContain('Use as reference');
    expect(buttons).not.toContain('Delete version');
    expect(buttons).not.toContain('Make current version');
    expect(buttons).not.toContain('Upload new version');
    expect(buttons).not.toContain('Move to trash');
    expect(container.querySelector('a[download]')?.textContent).toContain('Download');
  });

  it('hides Upload in header and hides Select/Restore/Delete/Empty trash in Trash bar for viewers', async () => {
    const asset = makeAsset();
    const fakeActions = {
      bulkSelecting: false,
      bulkSelectedIds: [],
      bulkActionBusy: false,
      setBulkSelecting: vi.fn(),
      setBulkSelectedIds: vi.fn(),
      setTrashingBulk: vi.fn(),
      runBulkTrashOrRestore: vi.fn(),
      setBulkDeleteMode: vi.fn(),
    } as unknown as ReturnType<typeof useAssetsLibraryActions>;

    await act(async () => {
      root.render(
        <>
          <AssetsLibraryHeader
            kind="all"
            isTeamWorkspace
            activeWorkspaceName="Design Team"
            signedOutLibrary={false}
            localGuestEntry={false}
            hostedGuest={false}
            workspaceReadOnly
            uploading={false}
            designView={false}
            motionView={false}
            gamesView={false}
            browser={{ query: '', setQuery: vi.fn(), submitQuery: vi.fn() } as never}
            onOpenTrash={vi.fn()}
            onGuestUpload={vi.fn()}
            onUploadLocal={vi.fn()}
            onOpenImportUrl={vi.fn()}
          />
          <AssetsBulkActionBar
            kind="trash"
            workspaceReadOnly
            visibleAssets={[asset]}
            actions={fakeActions}
            onExitTrash={vi.fn()}
          />
        </>,
      );
    });

    expect(container.querySelector('.om-asset-workspace-pill')?.textContent).toContain('Design Team');
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent?.trim());
    expect(labels).not.toContain('Upload');
    expect(labels).toContain('Back to assets');
    expect(labels).not.toContain('Select');
    expect(labels).not.toContain('Empty trash');
  });

  it('hides composer, upload, recreate, and Move to trash in SoundStudioWorkspace when readOnly is true', async () => {
    const audioAsset: LibraryAsset = {
      id: 'audio-1',
      name: 'Theme Track',
      modality: 'audio',
      createdAt: 1,
      updatedAt: 2,
      currentVersionId: 'av1',
      versions: [
        { id: 'av1', createdAt: 1, source: 'generated', prompt: 'ambient synth', filename: 'theme.mp3', mimeType: 'audio/mpeg', bytes: 2048, sha256: 'aa', duration: 12, references: [] },
      ],
    };
    const browser = {
      kind: 'audio' as const,
      audioKind: 'all' as const,
      setAudioKind: vi.fn(),
      query: '',
      setQuery: vi.fn(),
      submitQuery: vi.fn(),
      source: 'all',
      setSource: vi.fn(),
      sort: 'newest',
      setSort: vi.fn(),
      data: { assets: [audioAsset], total: 1, nextOffset: null },
      settledData: { assets: [audioAsset], total: 1, nextOffset: null },
      stale: false,
      loading: false,
      error: undefined,
      authRequired: false,
      page: 0,
      setPage: vi.fn(),
      retry: vi.fn(),
    };
    const studio = {
      destination: mediaEditorDestination('music'),
      catalog: { catalog: { models: [], status: { routes: {}, providers: [], agents: [], capabilities: [] } }, failed: false, retry: vi.fn() },
      remember: vi.fn(),
      chooseModel: vi.fn(),
    };

    await act(async () => {
      root.render(
        <SoundStudioWorkspace
          active
          readOnly
          studio={studio}
          draft={{ modality: 'audio', prompt: '', references: [] }}
          setDraft={vi.fn()}
          browser={browser}
          jobs={[]}
          uploading={false}
          updatingAssets={new Set()}
          mobileView="library"
          setMobileView={vi.fn()}
          onOpenAsset={vi.fn()}
          onCancelJob={vi.fn()}
          onRetrySave={vi.fn(async () => {})}
          onResumeJob={vi.fn(async () => {})}
          onViewJob={vi.fn()}
          onCreated={vi.fn()}
          onError={vi.fn()}
          onNotify={vi.fn()}
          onDownload={vi.fn()}
        />,
      );
    });

    expect(container.querySelector('.om-sound-composer-pane')).toBeNull();
    expect(container.querySelector('.om-sound-toolbar-actions')).toBeNull();
    expect(container.querySelector('a[download]')).not.toBeNull();
    const buttonLabels = [...container.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent?.trim());
    expect(buttonLabels).not.toContain('Recreate');
    expect(buttonLabels).not.toContain('Upload');

    const moreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
    expect(moreBtn).not.toBeNull();
    await act(async () => { moreBtn!.click(); });
    const menuItems = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].map(el => el.textContent?.trim());
    expect(menuItems).toContain('Asset details');
    expect(menuItems).not.toContain('Move to trash');
  });

  it('localizes new assets copy in non-English locales', async () => {
    await ensureLocaleNamespaces('ja', ['core', 'assets']);
    expect(translate('ja', 'Invite teammates')).not.toBe('Invite teammates');
    expect(translate('ja', 'Delete version')).not.toBe('Delete version');
  });

  it('requires irreversible-delete confirmation for Game/TV bulk selections and updates copy for mixed selections', async () => {
    expect(summarizeBulkRemovalSelection(['asset-1', 'design:d1', 'motion:m1'])).toEqual({
      trashCount: 3,
      permanentCount: 0,
      totalCount: 3,
    });
    expect(summarizeBulkRemovalSelection(['game:g1', 'tv:t1'])).toEqual({
      trashCount: 0,
      permanentCount: 2,
      totalCount: 2,
    });
    expect(summarizeBulkRemovalSelection(['asset-1', 'game:g1', 'tv:t1'])).toEqual({
      trashCount: 1,
      permanentCount: 2,
      totalCount: 3,
    });

    const runBulkTrashOrRestore = vi.fn(async () => {});
    const setTrashingBulk = vi.fn();
    const mixedActions = {
      bulkSelecting: true,
      bulkSelectedIds: ['asset-1', 'game:g1', 'tv:t1'],
      bulkActionBusy: false,
      trashingBulk: true,
      renamingAsset: null,
      renameDraft: '',
      trashingAsset: null,
      trashingBusy: false,
      deletingAsset: null,
      deletingBusy: false,
      importUrlOpen: false,
      importUrlValue: '',
      importUrlName: '',
      importUrlBusy: false,
      importUrlError: null,
      bulkDeleteMode: null,
      bulkDeleting: false,
      trashAssets: [],
      setBulkSelecting: vi.fn(),
      setBulkSelectedIds: vi.fn(),
      setTrashingBulk,
      runBulkTrashOrRestore,
      setBulkDeleteMode: vi.fn(),
    } as unknown as ReturnType<typeof useAssetsLibraryActions>;

    await act(async () => {
      root.render(
        <>
          <AssetsBulkActionBar
            kind="all"
            workspaceReadOnly={false}
            visibleAssets={[makeAsset()]}
            selectableIds={['asset-1', 'game:g1', 'tv:t1']}
            actions={mixedActions}
            onExitTrash={vi.fn()}
          />
          <AssetsLibraryDialogs workspaceReadOnly={false} actions={mixedActions} />
        </>,
      );
    });

    expect(container.textContent).toContain('Remove (3)');
    expect(document.body.textContent).toContain('Move to trash and delete permanently?');
    expect(document.body.textContent).toContain('Move 1 selected items to trash (restorable) and permanently delete 2 Game/TV projects? Permanent deletions cannot be undone.');

    const confirmBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      b => b.textContent?.trim() === 'Trash & delete permanently',
    );
    expect(confirmBtn).toBeDefined();
    await act(async () => { confirmBtn!.click(); });
    expect(runBulkTrashOrRestore).toHaveBeenCalledWith(true, { allowPermanentProjectDelete: true });
  });

  it('blocks Game/TV permanent deletion inside runBulkTrashOrRestore unless allowPermanentProjectDelete is explicit', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const removeProject = vi.fn(async (_kind: BulkStudioProjectKind, _id: string) => {});
    const showToast = vi.fn();
    const stableVisibleAssets = [makeAsset('a1')];
    const stableSelectableIds = ['design:d1', 'game:g1', 'tv:t1', 'a1'];
    const noop = vi.fn();
    const updateMock = vi.fn(async () => true);
    const translateFn = (text: string, values?: Record<string, string | number>) =>
      text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));
    let captured!: ReturnType<typeof useAssetsLibraryActions>;

    function Harness() {
      const selectedRef = useRef<LibraryAsset | undefined>(undefined);
      captured = useAssetsLibraryActions({
        studio: false,
        kind: 'all',
        gamesView: false,
        designView: false,
        motionView: false,
        tvView: false,
        workspaceReadOnly: false,
        visibleAssets: stableVisibleAssets,
        selectableIds: stableSelectableIds,
        onBulkRemoveProject: removeProject,
        onAfterBulkRemoveProjects: noop,
        selected: undefined,
        selectedAssetRef: selectedRef,
        versionId: '',
        setSelected: noop,
        setVersionId: noop,
        closePreview: noop,
        refresh: noop,
        update: updateMock,
        startDraft: noop,
        locale: 'en',
        t: translateFn,
        showToast,
        onError: noop,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await act(async () => {
      captured.setBulkSelecting(true);
      captured.setBulkSelectedIds(['design:d1', 'game:g1', 'tv:t1']);
    });

    // Without allowPermanentProjectDelete, only trashable design project is removed; game/tv stay untouched and selected.
    await act(async () => { await captured.runBulkTrashOrRestore(true); });
    expect(removeProject).toHaveBeenCalledTimes(1);
    expect(removeProject).toHaveBeenCalledWith('design', 'd1');
    expect(captured.bulkSelectedIds).toEqual(['game:g1', 'tv:t1']);

    // With explicit permanent-delete confirmation, game & tv projects are deleted and toast reports permanent deletion.
    removeProject.mockClear();
    showToast.mockClear();
    await act(async () => { await captured.runBulkTrashOrRestore(true, { allowPermanentProjectDelete: true }); });
    expect(removeProject).toHaveBeenCalledTimes(2);
    expect(removeProject).toHaveBeenCalledWith('game', 'g1');
    expect(removeProject).toHaveBeenCalledWith('tv', 't1');
    expect(captured.bulkSelectedIds).toEqual([]);
    expect(showToast).toHaveBeenCalledWith('Permanently deleted 2 projects', 'info');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports GameAssetsRow rendered column count through onColumnsChange so Select all matches rendered games', async () => {
    const games: GameCard[] = Array.from({ length: 6 }, (_, index) => ({
      id: `game-${index + 1}`,
      title: `Game ${index + 1}`,
      description: '',
      genre: 'shooter',
      status: 'ready',
      source: 'mine',
      createdAt: `2026-12-0${index + 1}T00:00:00Z`,
      updatedAt: `2026-12-0${index + 1}T00:00:00Z`,
    }));
    const reportedColumns: number[] = [];

    await act(async () => {
      root.render(
        <GameAssetsRow
          data={{ games, error: false, retry: vi.fn() }}
          onColumnsChange={cols => reportedColumns.push(cols)}
          onViewAll={vi.fn()}
        />,
      );
    });

    expect(reportedColumns.length).toBeGreaterThan(0);
    const renderedTiles = container.querySelectorAll('[data-project-card]');
    expect(renderedTiles.length).toBe(reportedColumns.at(-1));
  });

  it('OPEND-9853: empties trash and permanently deletes >100 MB video assets via REST DELETE instead of phase1/call', async () => {
    const videoA: LibraryAsset = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'qa_9284_over100mb.mp4',
      modality: 'video',
      createdAt: 1,
      updatedAt: 2,
      trashedAt: 3,
      currentVersionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      versions: [
        {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          createdAt: 1,
          source: 'upload',
          filename: 'media.mp4',
          mimeType: 'video/mp4',
          bytes: 109_806_000,
          sha256: 'a'.repeat(64),
          references: [],
        },
      ],
    };
    const videoB: LibraryAsset = {
      ...videoA,
      id: '22222222-2222-4222-8222-222222222222',
      currentVersionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      versions: [
        {
          ...videoA.versions[0],
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        },
      ],
    };

    const requests: Array<{ url: string; method: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push({ url, method });
      // Mirror the live cloud API contract: phase1/call rejects openmotion_assets_use action=delete with HTTP 400.
      if (url === apiUrl('phase1/call') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string; arguments?: { action?: string } };
        if (body.name === 'openmotion_assets_use' && body.arguments?.action === 'delete') {
          return new Response(
            JSON.stringify({ code: 'INVALID_ARGUMENT', error: 'action must be one of list, get, ...', applied: false }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }
      const deleteMatch = new RegExp(`^${apiUrl('assets')}/([^/?]+)\\?permanent=true$`).exec(url);
      if (deleteMatch && method === 'DELETE') {
        return new Response(
          JSON.stringify({ assetId: decodeURIComponent(deleteMatch[1]), deleted: true, decrementedBlobs: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected ${method} ${url}` }), { status: 500 });
    });

    const showToast = vi.fn();
    const onError = vi.fn();
    const refresh = vi.fn();
    const closePreview = vi.fn();
    const noop = vi.fn();
    const updateMock = vi.fn(async () => true);
    const stableVisibleAssets = [videoA, videoB];
    const translateFn = (text: string, values?: Record<string, string | number>) =>
      text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));
    let captured!: ReturnType<typeof useAssetsLibraryActions>;

    function Harness() {
      const selectedRef = useRef<LibraryAsset | undefined>(videoA);
      captured = useAssetsLibraryActions({
        studio: false,
        kind: 'trash',
        gamesView: false,
        designView: false,
        motionView: false,
        tvView: false,
        workspaceReadOnly: false,
        visibleAssets: stableVisibleAssets,
        selected: videoA,
        selectedAssetRef: selectedRef,
        versionId: videoA.currentVersionId,
        setSelected: noop,
        setVersionId: noop,
        closePreview,
        refresh,
        update: updateMock,
        startDraft: noop,
        locale: 'en',
        t: translateFn,
        showToast,
        onError,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });

    // 1. Empty trash deletes both >100 MB copies via DELETE /motion-api/assets/:id?permanent=true.
    await act(async () => { captured.setBulkDeleteMode('all'); });
    await act(async () => { await captured.confirmBulkPermanentDelete(); });

    expect(onError).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('Permanently deleted 2 items', 'info');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(closePreview).toHaveBeenCalledTimes(1);
    expect(requests).toEqual([
      { url: apiUrl(`assets/${videoA.id}?permanent=true`), method: 'DELETE' },
      { url: apiUrl(`assets/${videoB.id}?permanent=true`), method: 'DELETE' },
    ]);

    // 2. Single permanent delete from trash card also uses REST DELETE ?permanent=true.
    requests.length = 0;
    showToast.mockClear();
    onError.mockClear();
    refresh.mockClear();
    await act(async () => { captured.setDeletingAsset(videoB); });
    await act(async () => { await captured.confirmPermanentDelete(); });

    expect(onError).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('Asset deleted permanently', 'info');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(requests).toEqual([
      { url: apiUrl(`assets/${videoB.id}?permanent=true`), method: 'DELETE' },
    ]);

    // 3. Selected permanent delete in Trash also uses REST DELETE ?permanent=true.
    requests.length = 0;
    showToast.mockClear();
    onError.mockClear();
    refresh.mockClear();
    await act(async () => {
      captured.setBulkSelecting(true);
      captured.setBulkSelectedIds([videoA.id]);
      captured.setBulkDeleteMode('selected');
    });
    await act(async () => { await captured.confirmBulkPermanentDelete(); });

    expect(onError).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('Permanently deleted 1 items', 'info');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(requests).toEqual([
      { url: apiUrl(`assets/${videoA.id}?permanent=true`), method: 'DELETE' },
    ]);
  });
});
