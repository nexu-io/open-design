import { UnconfirmedDesignChange, type AssetDesignProject, type AssetDesignTrash, type TrashedDesign } from './assetDesignTrash';
import { useCallback, useEffect, useLayoutEffect, useRef, useMemo, useState, type MutableRefObject } from 'react';
import { assetMediaUrl, assetVersion, type LibraryAsset } from '../../../shared/asset-library';
import { buildSuperAgentHandoff } from '../../../shared/capability-hub';
import type { GameCard } from '../../../shared/game-contract';
import type { Locale, Translate } from '../i18n/I18n';
import type { AssetDraft } from './AssetComposer';
import type { AssetCardActions } from './AssetBrowserMenu';
import { assetRequest, deleteLibraryAsset, deleteLibraryAssetVersion, importLibraryAssetFromUrl, updateLibraryAssetVisibility } from './assetClient';
import * as tracking from './pageTracking';
import { trackV2ElementClicked } from './trackingV2';
import type { TvProjectCard } from './tv/TvAssetsSection';
import { buildBulkSuperAgentHandoff, resolveBulkSuperAgentAttachments } from './useAssetsPageUpgrades';
import type { SavedProject } from './useWorkspace';

type ToastAction = { key: string; label: string; onClick: () => void };
export type BulkStudioProjectKind = 'design' | 'motion' | 'game' | 'tv';
export type TrashedStudioProjectKind = 'design' | 'motion';

function parseTrashedProjectSelectionId(
  id: string,
): { kind: TrashedStudioProjectKind; projectId: string } | null {
  const match = /^trash-(design|motion):(.+)$/.exec(id);
  if (!match) return null;
  return { kind: match[1] as TrashedStudioProjectKind, projectId: match[2] };
}

function isPermanentBulkProjectKind(kind: BulkStudioProjectKind): boolean {
  return kind === 'game' || kind === 'tv';
}

function parseBulkProjectSelectionId(
  id: string,
): { kind: BulkStudioProjectKind; projectId: string } | null {
  const match = /^(design|motion|game|tv):(.+)$/.exec(id);
  if (!match) return null;
  return { kind: match[1] as BulkStudioProjectKind, projectId: match[2] };
}

export function summarizeBulkRemovalSelection(ids: readonly string[]): {
  trashCount: number;
  permanentCount: number;
  totalCount: number;
} {
  let trashCount = 0;
  let permanentCount = 0;
  for (const id of ids) {
    const parsed = parseBulkProjectSelectionId(id);
    if (parsed && isPermanentBulkProjectKind(parsed.kind)) permanentCount++;
    else trashCount++;
  }
  return { trashCount, permanentCount, totalCount: ids.length };
}

export function useAssetsLibraryActions({
  designTrash,
  trashedDesignProjects,
  studio,
  kind,
  gamesView,
  designView,
  motionView,
  tvView = false,
  isTeamWorkspace = false,
  workspaceReadOnly,
  visibleAssets,
  designProjects,
  motionProjects,
  games,
  tvProjects,
  selectableIds,
  unmanageableIds,
  trashedProjectCount = 0,
  onRestoreTrashedProject,
  onDeleteTrashedProjectPermanently,
  onAfterTrashProjectMutation,
  onRestoreAllProjects,
  onEmptyTrashedProjects,
  onBulkRemoveProject,
  onAfterBulkRemoveProjects,
  onContinueFromLastFrame,
  continuingLastFrameAssetId,
  selected,
  selectedAssetRef,
  versionId,
  setSelected,
  setVersionId,
  onAssetRoute,
  closePreview,
  refresh,
  update,
  startDraft,
  openInSuperAgent,
  locale,
  t,
  showToast,
  onError,
}: {
  designTrash?: AssetDesignTrash;
  trashedDesignProjects?: TrashedDesign[];
  studio: boolean;
  kind: string;
  gamesView: boolean;
  designView: boolean;
  motionView: boolean;
  tvView?: boolean;
  isTeamWorkspace?: boolean;
  workspaceReadOnly: boolean;
  visibleAssets: LibraryAsset[];
  designProjects?: AssetDesignProject[] | null;
  motionProjects?: SavedProject[] | null;
  games?: GameCard[] | null;
  tvProjects?: TvProjectCard[] | null;
  selectableIds?: string[];
  unmanageableIds?: ReadonlySet<string>;
  trashedProjectCount?: number;
  onRestoreTrashedProject?: (kind: TrashedStudioProjectKind, projectId: string) => Promise<void>;
  onDeleteTrashedProjectPermanently?: (kind: TrashedStudioProjectKind, projectId: string) => Promise<void>;
  onAfterTrashProjectMutation?: (kinds: ReadonlySet<TrashedStudioProjectKind>) => void;
  onRestoreAllProjects?: () => Promise<{ restored: number; failed: number; unconfirmed?: number }>;
  onEmptyTrashedProjects?: () => Promise<{ deleted: number; failed: number }>;
  onBulkRemoveProject?: (kind: BulkStudioProjectKind, projectId: string) => Promise<void>;
  onAfterBulkRemoveProjects?: (kinds: ReadonlySet<BulkStudioProjectKind>) => void;
  onContinueFromLastFrame?: (asset: LibraryAsset) => void;
  continuingLastFrameAssetId?: string | null;
  selected: LibraryAsset | undefined;
  selectedAssetRef: MutableRefObject<LibraryAsset | undefined>;
  versionId: string;
  setSelected: (asset: LibraryAsset | undefined) => void;
  setVersionId: (versionId: string) => void;
  onAssetRoute?: (assetId: string | null, versionId: string | null) => void;
  closePreview: () => void;
  refresh: () => void;
  update: (assetId: string, changes: Record<string, unknown>) => Promise<boolean>;
  startDraft: (next: AssetDraft) => void;
  openInSuperAgent?: (handoff: ReturnType<typeof buildSuperAgentHandoff>) => void;
  locale: Locale;
  t: Translate;
  showToast: (message: string, tone: 'info' | 'error', layer?: 'feedback', action?: ToastAction) => void;
  onError: (message: string) => void;
}) {
  const [renamingAsset, setRenamingAsset] = useState<LibraryAsset | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deletingAsset, setDeletingAsset] = useState<LibraryAsset | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [trashingAsset, setTrashingAsset] = useState<LibraryAsset | null>(null);
  const [trashingBulk, setTrashingBulk] = useState(false);
  const [trashingBusy, setTrashingBusy] = useState(false);
  const [importUrlOpen, setImportUrlOpen] = useState(false);
  const [importUrlValue, setImportUrlValue] = useState('');
  const [importUrlName, setImportUrlName] = useState('');
  const [importUrlBusy, setImportUrlBusy] = useState(false);
  const [importUrlError, setImportUrlError] = useState<string | null>(null);
  const [bulkSelecting, setBulkSelecting] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const bulkSelectedIdSet = useMemo(() => new Set(bulkSelectedIds), [bulkSelectedIds]);
  const [bulkDeleteMode, setBulkDeleteMode] = useState<'selected' | 'all' | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkActionBusy, setBulkActionBusy] = useState(false);

  const bulkPending = useRef(false);
  useLayoutEffect(() => {
    setBulkSelectedIds([]);
    setBulkSelecting(false);
    setBulkDeleteMode(null);
    setTrashingBulk(false);
  }, [designTrash]);

  // A refreshed list may contain a different deletion generation under the same id.
  useLayoutEffect(() => {
    setBulkSelectedIds(ids => ids.some(id => id.startsWith('trash-design:'))
      ? ids.filter(id => !id.startsWith('trash-design:'))
      : ids);
  }, [trashedDesignProjects]);

  const trashAssets = useMemo(
    () => (kind === 'trash' ? visibleAssets : []),
    [kind, visibleAssets],
  );

  const effectiveSelectableIds = useMemo(
    () => selectableIds ?? visibleAssets.map(item => item.id),
    [selectableIds, visibleAssets],
  );

  useEffect(() => {
    if (workspaceReadOnly) {
      setBulkSelecting(false);
      setBulkSelectedIds([]);
      setBulkDeleteMode(null);
      setRenamingAsset(null);
      setTrashingAsset(null);
      setTrashingBulk(false);
      setDeletingAsset(null);
      setImportUrlOpen(false);
      return;
    }
    const validIds = new Set(effectiveSelectableIds);
    setBulkSelectedIds(prev => (prev.every(id => validIds.has(id)) ? prev : prev.filter(id => validIds.has(id))));
    if (effectiveSelectableIds.length === 0) setBulkSelecting(false);
  }, [workspaceReadOnly, kind, gamesView, designView, motionView, tvView, effectiveSelectableIds]);

  useEffect(() => {
    setBulkSelectedIds([]);
    setBulkDeleteMode(null);
  }, [kind, gamesView, designView, motionView, tvView]);

  const toggleBulkSelectId = useCallback((id: string) => {
    if (workspaceReadOnly) return;
    setBulkSelectedIds(prev => (
      prev.includes(id)
        ? prev.filter(item => item !== id)
        : [...prev, id]
    ));
  }, [workspaceReadOnly]);

  const toggleBulkSelect = useCallback((asset: LibraryAsset) => {
    toggleBulkSelectId(asset.id);
  }, [toggleBulkSelectId]);

  const quickToggleSelectId = useCallback((id: string) => {
    if (workspaceReadOnly) return;
    setBulkSelectedIds(prev => {
      const exists = prev.includes(id);
      const next = exists ? prev.filter(item => item !== id) : [...prev, id];
      setBulkSelecting(next.length > 0);
      return next;
    });
  }, [workspaceReadOnly]);

  const quickToggleSelect = useCallback((asset: LibraryAsset) => {
    quickToggleSelectId(asset.id);
  }, [quickToggleSelectId]);

  const toggleBulkSelectIds = useCallback((ids: string[], shouldSelect: boolean) => {
    if (workspaceReadOnly || !ids.length) return;
    const idSet = new Set(ids);
    setBulkSelectedIds(prev => {
      const next = shouldSelect
        ? [...prev, ...ids.filter(id => !prev.includes(id))]
        : prev.filter(id => !idSet.has(id));
      setBulkSelecting(next.length > 0);
      return next;
    });
  }, [workspaceReadOnly]);

  const downloadableSelectedAssets = useMemo(() => {
    if (!bulkSelectedIds.length) return [];
    const byId = new Map(visibleAssets.map(item => [item.id, item]));
    const matched: LibraryAsset[] = [];
    for (const id of bulkSelectedIds) {
      if (parseBulkProjectSelectionId(id)) continue;
      const found = byId.get(id);
      if (found) matched.push(found);
    }
    return matched;
  }, [bulkSelectedIds, visibleAssets]);

  const runBulkDownload = useCallback(() => {
    if (!downloadableSelectedAssets.length) return;
    downloadableSelectedAssets.forEach((asset, index) => {
      const current = assetVersion(asset);
      if (!current) return;
      window.setTimeout(() => {
        const link = document.createElement('a');
        link.href = `${assetMediaUrl(asset.id, current.id)}?download=1`;
        link.download = asset.name;
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.remove();
      }, index * 160);
    });
    tracking.reportAssetsClick('assets_library', 'download_asset');
    showToast(t('Downloading {count} assets', { count: downloadableSelectedAssets.length }), 'info');
  }, [downloadableSelectedAssets, showToast, t]);

  const removableSelectedIds = useMemo(
    () => {
      const blocked = new Set(unmanageableIds);
      for (const project of designProjects ?? []) {
        if (!project.scenario || project.canManageProject === false) blocked.add('design:' + project.id);
      }
      return bulkSelectedIds.filter(id => !blocked.has(id));
    },
    [bulkSelectedIds, unmanageableIds, designProjects],
  );

  const creatableSelectedAttachments = useMemo(
    () => resolveBulkSuperAgentAttachments({
      selectedIds: bulkSelectedIds,
      visibleAssets,
      designProjects,
      motionProjects,
      games,
      tvProjects,
    }),
    [bulkSelectedIds, visibleAssets, designProjects, motionProjects, games, tvProjects],
  );

  const canBulkCreate = Boolean(openInSuperAgent) && !workspaceReadOnly;

  const runBulkCreateInSuperAgent = useCallback(() => {
    if (!openInSuperAgent || workspaceReadOnly || !creatableSelectedAttachments.length) return;
    const MAX_BULK_CREATE_ASSETS = 8;
    const capped = creatableSelectedAttachments.slice(0, MAX_BULK_CREATE_ASSETS);
    const handoff = buildBulkSuperAgentHandoff(capped, locale, t);
    if (!handoff) return;
    const distinctKinds = new Set(capped.map(item => (item.kind === 'asset' ? (item.modality ?? 'other') : item.kind)));
    const onlyKind = distinctKinds.size === 1 ? [...distinctKinds][0] : 'all';
    const optionValue = onlyKind === 'design-project'
      ? 'design'
      : onlyKind === 'motion-project'
        ? 'motion'
        : onlyKind === 'game-project'
          ? 'game'
          : onlyKind === 'tv-project' || onlyKind === 'video'
            ? 'video'
            : onlyKind === 'image'
              ? 'image'
              : onlyKind === 'all'
                ? 'all'
                : 'other';
    trackV2ElementClicked({
      page: 'home',
      scene: 'my_works',
      area: 'assets_library',
      element: 'continue_in_agent',
      option_value: optionValue,
      nav_target: 'chat',
    });
    openInSuperAgent(handoff);
    if (creatableSelectedAttachments.length > MAX_BULK_CREATE_ASSETS) {
      showToast(t('Attached the first {count} selected assets to Super Agent', { count: MAX_BULK_CREATE_ASSETS }), 'info');
    }
    setBulkSelectedIds([]);
    setBulkSelecting(false);
  }, [creatableSelectedAttachments, locale, openInSuperAgent, showToast, t, workspaceReadOnly]);

  const runRestoreAllTrash = useCallback(async () => {
    if (workspaceReadOnly || bulkDeleting || bulkActionBusy || bulkPending.current) return;
    if (!trashAssets.length && !trashedProjectCount) return;
    bulkPending.current = true;
    setBulkActionBusy(true);
    let restored = 0;
    let failed = 0;
    let unconfirmed = 0;
    try {
      for (const asset of trashAssets) {
        if (designTrash && !designTrash.isCurrent()) return;
        try {
          await assetRequest({ action: 'update', assetId: asset.id, changes: { trashed: false } });
          restored++;
          if (selectedAssetRef.current?.id === asset.id) closePreview();
        } catch {
          failed++;
        }
      }
      if (designTrash && !designTrash.isCurrent()) return;
      if (onRestoreAllProjects) {
        const projectResult = await onRestoreAllProjects();
        restored += projectResult.restored;
        failed += projectResult.failed;
        unconfirmed += projectResult.unconfirmed ?? 0;
      }
      if (designTrash && !designTrash.isCurrent()) return;
      setBulkSelectedIds([]);
      setBulkSelecting(false);
      if (unconfirmed) {
        onError(t('Restored {restored} items. {failed} failed and {unconfirmed} could not be confirmed. Check the refreshed list.', { restored, failed, unconfirmed }));
      } else if (restored > 0) {
        showToast(
          failed > 0
            ? t('Restored {restored} items ({failed} failed)', { restored, failed })
            : t('Restored {count} items', { count: restored }),
          failed > 0 ? 'error' : 'info',
        );
      } else if (failed > 0) {
        onError(t('Failed to restore items from trash.'));
      }
      if (trashAssets.length > 0) refresh();
    } finally {
      bulkPending.current = false;
      setBulkActionBusy(false);
    }
  }, [
    designTrash,
    bulkDeleting,
    bulkActionBusy,
    closePreview,
    onError,
    onRestoreAllProjects,
    refresh,
    selectedAssetRef,
    showToast,
    t,
    trashAssets,
    trashedProjectCount,
    workspaceReadOnly,
  ]);

  const runBulkTrashOrRestore = async (
    trashed: boolean,
    options?: { allowPermanentProjectDelete?: boolean },
  ) => {
    const targetIds = trashed ? removableSelectedIds : bulkSelectedIds;
    if (workspaceReadOnly || !targetIds.length || bulkDeleting || bulkActionBusy || bulkPending.current) return;
    bulkPending.current = true;
    setBulkActionBusy(true);
    let trashedCount = 0;
    let permanentlyDeletedCount = 0;
    let restoredCount = 0;
    let failed = 0;
    let unconfirmed = 0;
    let touchedAssets = false;
    const skippedPermanentIds: string[] = [];
    const touchedProjects = new Set<BulkStudioProjectKind>();
    const touchedTrashProjects = new Set<TrashedStudioProjectKind>();
    try {
      for (const selectionId of new Set(targetIds)) {
        if (designTrash && !designTrash.isCurrent()) return;
        const parsedTrashProject = !trashed ? parseTrashedProjectSelectionId(selectionId) : null;
        const parsedProject = trashed ? parseBulkProjectSelectionId(selectionId) : null;
        if (parsedProject && isPermanentBulkProjectKind(parsedProject.kind) && !options?.allowPermanentProjectDelete) {
          skippedPermanentIds.push(selectionId);
          continue;
        }
        try {
          if (parsedTrashProject && onRestoreTrashedProject) {
            touchedTrashProjects.add(parsedTrashProject.kind);
            await onRestoreTrashedProject(parsedTrashProject.kind, parsedTrashProject.projectId);
            restoredCount++;
          } else if (parsedProject && onBulkRemoveProject) {
            touchedProjects.add(parsedProject.kind);
            await onBulkRemoveProject(parsedProject.kind, parsedProject.projectId);
            if (isPermanentBulkProjectKind(parsedProject.kind)) permanentlyDeletedCount++;
            else trashedCount++;
          } else if (!parsedProject && !parsedTrashProject) {
            await assetRequest({ action: 'update', assetId: selectionId, changes: { trashed } });
            touchedAssets = true;
            if (trashed) trashedCount++;
            else restoredCount++;
            if (selectedAssetRef.current?.id === selectionId) closePreview();
          }
        } catch (error) {
          if (error instanceof UnconfirmedDesignChange) unconfirmed++;
          else failed++;
        }
      }
      if (designTrash && !designTrash.isCurrent()) return;
      setBulkSelectedIds(skippedPermanentIds);
      if (failed === 0 && skippedPermanentIds.length === 0) setBulkSelecting(false);
      if ((failed || unconfirmed) && options?.allowPermanentProjectDelete) {
        onError(t('Permanently deleted {deleted}. Moved to trash {trashed}. Failed {failed}. Unconfirmed {unconfirmed}. Check the refreshed list.', {
          deleted: permanentlyDeletedCount, trashed: trashedCount, failed, unconfirmed,
        }));
      } else if (failed || unconfirmed) {
        onError(t('Completed {completed}. Failed {failed}. Unconfirmed {unconfirmed}. Check the refreshed list.', {
          completed: trashedCount + permanentlyDeletedCount + restoredCount, failed, unconfirmed,
        }));
      } else if (trashedCount > 0 && permanentlyDeletedCount > 0) {
        showToast(t('Moved {trashed} items to trash and permanently deleted {deleted} projects', {
          trashed: trashedCount,
          deleted: permanentlyDeletedCount,
        }), 'info');
      } else if (permanentlyDeletedCount > 0) {
        showToast(t('Permanently deleted {count} projects', { count: permanentlyDeletedCount }), 'info');
      } else if (trashedCount > 0) {
        showToast(t('Moved {count} assets to trash', { count: trashedCount }), 'info');
      } else if (restoredCount > 0) {
        showToast(t('Restored {count} items', { count: restoredCount }), 'info');
      }
      if (touchedAssets) refresh();
      if (touchedProjects.size > 0) onAfterBulkRemoveProjects?.(touchedProjects);
      if (touchedTrashProjects.size > 0) onAfterTrashProjectMutation?.(touchedTrashProjects);
    } finally {
      bulkPending.current = false;
      setBulkActionBusy(false);
    }
  };

  const libraryCardActions = useMemo<AssetCardActions | undefined>(() => {
    if (studio) return undefined;
    return {
      onDownload: asset => {
        const current = assetVersion(asset);
        if (!current) return;
        const link = document.createElement('a');
        link.href = assetMediaUrl(asset.id, current.id);
        link.download = asset.name;
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.remove();
        tracking.reportAssetsClick('assets_library', 'download_asset', { modality: asset.modality });
        showToast(t('Download started'), 'info');
      },
      onRename: workspaceReadOnly ? undefined : asset => {
        setRenamingAsset(asset);
        setRenameDraft(asset.name);
      },
      onToggleVisibility: workspaceReadOnly || !isTeamWorkspace ? undefined : (asset, nextVisibility) => {
        void updateLibraryAssetVisibility(asset.id, nextVisibility)
          .then(() => {
            showToast(
              nextVisibility === 'team' ? t('Shared with team') : t('Set to private'),
              'info',
            );
            refresh();
          })
          .catch((error: Error) => {
            onError(error.message || t('Failed to update visibility.'));
          });
      },
      onReuse: workspaceReadOnly ? undefined : asset => {
        const current = assetVersion(asset);
        if (!current) return;
        if (openInSuperAgent) {
          const optionValue = asset.modality === 'image' || asset.modality === 'video' || asset.modality === 'audio' || asset.modality === '3d'
            ? asset.modality
            : 'other';
          trackV2ElementClicked({
            page: 'home',
            scene: 'my_works',
            area: 'assets_library',
            element: 'continue_in_agent',
            option_value: optionValue,
            nav_target: 'chat',
          });
          openInSuperAgent(buildSuperAgentHandoff({
            kind: 'asset',
            id: asset.id,
            title: asset.name,
            modality: asset.modality,
            versionId: current.id,
            previewUrl: assetMediaUrl(asset.id, current.id),
            model: current.model,
            prompt: current.prompt,
          }, {
            locale,
            newChat: true,
            autoSend: false,
          }));
          return;
        }
        tracking.reportAssetsClick('assets_library', 'create_asset', { modality: asset.modality });
        if (asset.modality === '3d') return;
        startDraft({
          modality: asset.modality,
          prompt: current.prompt ?? '',
          model: current.model,
          parameters: current.parameters,
          target: { asset, versionId: current.id },
          references: asset.modality === 'image' ? [{ reference: { assetId: asset.id, versionId: current.id }, name: asset.name }] : [],
        });
      },
      onContinueFromLastFrame: workspaceReadOnly || !onContinueFromLastFrame ? undefined : asset => {
        trackV2ElementClicked({
          page: 'home',
          scene: 'my_works',
          area: 'assets_library',
          element: 'use_as_reference',
          option_value: 'video',
          nav_target: 'studio',
        });
        onContinueFromLastFrame(asset);
      },
      continuingLastFrameAssetId,
      onTrash: workspaceReadOnly ? undefined : asset => { setTrashingAsset(asset); },
      onRestore: workspaceReadOnly ? undefined : asset => { void update(asset.id, { trashed: false }); },
      onDeletePermanently: workspaceReadOnly ? undefined : asset => { setDeletingAsset(asset); },
    };
  }, [studio, isTeamWorkspace, t, openInSuperAgent, locale, workspaceReadOnly, showToast, startDraft, onContinueFromLastFrame, continuingLastFrameAssetId, update, refresh, onError]);

  const submitRename = async () => {
    if (workspaceReadOnly || !renamingAsset) return;
    const nextName = renameDraft.trim();
    if (!nextName || nextName === renamingAsset.name) {
      setRenamingAsset(null);
      return;
    }
    const ok = await update(renamingAsset.id, { name: nextName });
    if (ok) setRenamingAsset(null);
  };

  const confirmMoveSingleToTrash = async () => {
    if (workspaceReadOnly || !trashingAsset || trashingBusy) return;
    const target = trashingAsset;
    setTrashingBusy(true);
    try {
      await assetRequest({ action: 'update', assetId: target.id, changes: { trashed: true } });
      if (selectedAssetRef.current?.id === target.id) closePreview();
      setTrashingAsset(null);
      refresh();
      showToast(
        t('Moved to trash — you can restore it there'),
        'info',
        'feedback',
        { key: 'undo', label: t('Undo'), onClick: () => { void update(target.id, { trashed: false }); } },
      );
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setTrashingBusy(false);
    }
  };

  const confirmPermanentDelete = async () => {
    if (workspaceReadOnly || !deletingAsset || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await deleteLibraryAsset(deletingAsset.id, { permanent: true });
      if (selectedAssetRef.current?.id === deletingAsset.id) closePreview();
      showToast(t('Asset deleted permanently'), 'info');
      setDeletingAsset(null);
      refresh();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setDeletingAsset(null);
        return;
      }
      onError((error as Error).message);
    } finally {
      setDeletingBusy(false);
    }
  };

  const submitImportUrl = async () => {
    if (workspaceReadOnly || importUrlBusy) return;
    const rawUrl = importUrlValue.trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      setImportUrlError(t('Please enter a valid http:// or https:// URL.'));
      return;
    }
    setImportUrlBusy(true);
    setImportUrlError(null);
    try {
      await importLibraryAssetFromUrl({
        url: rawUrl,
        name: importUrlName.trim() || undefined,
      });
      tracking.reportLibraryImport('library_button', 1, 1);
      showToast(t('Imported asset from URL'), 'info');
      setImportUrlOpen(false);
      setImportUrlValue('');
      setImportUrlName('');
      refresh();
    } catch (error) {
      setImportUrlError((error as Error).message || t('Import failed. Check that the URL is publicly reachable.'));
    } finally {
      setImportUrlBusy(false);
    }
  };

  const confirmBulkPermanentDelete = async () => {
    if (workspaceReadOnly || !bulkDeleteMode || bulkDeleting || bulkPending.current) return;
    if (bulkDeleteMode === 'all' ? trashedDesignProjects?.length : bulkSelectedIds.some(id => id.startsWith('trash-design:'))) {
      setBulkDeleteMode(null);
      return;
    }
    const targetIds = bulkDeleteMode === 'all'
      ? trashAssets.map(item => item.id)
      : bulkSelectedIds;
    const emptyingProjects = bulkDeleteMode === 'all' && Boolean(onEmptyTrashedProjects) && trashedProjectCount > 0;
    if (!targetIds.length && !emptyingProjects) {
      setBulkDeleteMode(null);
      return;
    }
    setBulkDeleting(true);
    let deleted = 0;
    let failed = 0;
    let touchedAssets = false;
    const touchedTrashProjects = new Set<TrashedStudioProjectKind>();
    try {
      for (const selectionId of targetIds) {
        if (designTrash && !designTrash.isCurrent()) return;
        const parsedTrashProject = parseTrashedProjectSelectionId(selectionId);
        try {
          if (parsedTrashProject && onDeleteTrashedProjectPermanently) {
            await onDeleteTrashedProjectPermanently(parsedTrashProject.kind, parsedTrashProject.projectId);
            touchedTrashProjects.add(parsedTrashProject.kind);
            deleted++;
          } else if (!parsedTrashProject) {
            await deleteLibraryAsset(selectionId, { permanent: true });
            touchedAssets = true;
            deleted++;
            if (selectedAssetRef.current?.id === selectionId) closePreview();
          }
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') {
            setBulkDeleteMode(null);
            return;
          }
          failed++;
        }
      }
      if (emptyingProjects && onEmptyTrashedProjects) {
        const projectResult = await onEmptyTrashedProjects();
        deleted += projectResult.deleted;
        failed += projectResult.failed;
      }
      setBulkDeleteMode(null);
      setBulkSelectedIds([]);
      if (bulkDeleteMode === 'all' || failed === 0) setBulkSelecting(false);
      if (deleted > 0) {
        showToast(
          failed > 0
            ? t('Deleted {deleted} items ({failed} failed)', { deleted, failed })
            : t('Permanently deleted {count} items', { count: deleted }),
          failed > 0 ? 'error' : 'info',
        );
      } else if (failed > 0) {
        onError(t('Failed to permanently delete selected assets.'));
      }
      if (touchedAssets) refresh();
      if (touchedTrashProjects.size > 0) onAfterTrashProjectMutation?.(touchedTrashProjects);
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleDeleteAssetVersion = async (targetVersionId: string): Promise<boolean> => {
    if (workspaceReadOnly || !selected) return false;
    try {
      await deleteLibraryAssetVersion(selected.id, targetVersionId);
      const { asset: fresh } = await assetRequest<{ asset: LibraryAsset }>({ action: 'get', assetId: selected.id });
      const nextVersionId = targetVersionId === versionId || !assetVersion(fresh, versionId)
        ? fresh.currentVersionId
        : versionId;
      selectedAssetRef.current = fresh;
      setSelected(fresh);
      setVersionId(nextVersionId);
      onAssetRoute?.(fresh.id, nextVersionId);
      showToast(t('Version deleted'), 'info');
      refresh();
      return true;
    } catch (error) {
      onError((error as Error).message || t('Failed to delete version.'));
      return false;
    }
  };

  return {
    renamingAsset,
    setRenamingAsset,
    renameDraft,
    setRenameDraft,
    deletingAsset,
    setDeletingAsset,
    deletingBusy,
    trashingAsset,
    setTrashingAsset,
    trashingBulk,
    setTrashingBulk,
    trashingBusy,
    importUrlOpen,
    setImportUrlOpen,
    importUrlValue,
    setImportUrlValue,
    importUrlName,
    setImportUrlName,
    importUrlBusy,
    importUrlError,
    setImportUrlError,
    bulkSelecting,
    setBulkSelecting,
    bulkSelectedIds,
    setBulkSelectedIds,
    bulkSelectedIdSet,
    bulkDeleteMode,
    setBulkDeleteMode,
    bulkDeleting,
    bulkActionBusy,
    warnAboutDesignLinks: designTrash?.remote && removableSelectedIds.some(id => id.startsWith('design:')),
    hasTrashedDesigns: Boolean(trashedDesignProjects?.length),
    trashAssets,
    downloadableSelectedAssets,
    removableSelectedIds,
    creatableSelectedCount: creatableSelectedAttachments.length,
    canBulkCreate,
    toggleBulkSelect,
    toggleBulkSelectId,
    quickToggleSelect,
    quickToggleSelectId,
    toggleBulkSelectIds,
    runBulkCreateInSuperAgent,
    runBulkDownload,
    runRestoreAllTrash,
    runBulkTrashOrRestore,
    libraryCardActions,
    submitRename,
    confirmMoveSingleToTrash,
    confirmPermanentDelete,
    submitImportUrl,
    confirmBulkPermanentDelete,
    handleDeleteAssetVersion,
  };
}
