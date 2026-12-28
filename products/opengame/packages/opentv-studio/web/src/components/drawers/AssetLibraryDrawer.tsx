import { apiPath } from '../../../../../../shared/public-base.ts';
import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiAppsLine from 'open-design-ui/icons/apps-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFolderAddLine from 'open-design-ui/icons/folder-add-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMultiImageLine from 'open-design-ui/icons/multi-image-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiShareForwardLine from 'open-design-ui/icons/share-forward-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import { ModelAssetIcon } from '@/components/common/ToolIcons';
import { openMediaLightbox } from '@/utils/nodeVisuals';
import { useI18n } from '@/store/useI18n';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { cn } from 'open-design-ui/cn';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import {
  ASSET_UPLOAD_ACCEPT,
  buildTextNodeDataFromContent,
  inferAspectRatioFromDimensions,
} from '@shared/asset-drop';
import { isExternalAssetUrl } from '@shared/asset-urls';
import type { AssetCategory, AssetItem, CrossStudioSource } from '@shared/types';
import {
  getCrossStudioBadgeLabel,
  isCrossStudioAsset,
  toWorkspaceModalityParam,
} from '@shared/workspace-assets';
import { cloudEnabled, isCloud } from '@/api/cloud';
import { api } from '@/api/client';
import { useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { OPENTV_ASSET_MIME } from '@/utils/canvasDrop';
import { mergeCopiedAssetMetadata, setDraggedInternalAssetKind } from '@/utils/inPlaceNodeAssetFill';
import { FloatingDrawerShell } from './FloatingDrawerShell';

type AssetDrawerTab = 'local' | 'history' | 'team' | 'upload';
type AssetDrawerScope = 'project' | 'all' | 'workspace';

const WORKSPACE_PAGE_SIZE = 36;

const assetCategoryNames: Record<AssetCategory, string> = {
  character: '角色', scene: '场景', item: '道具', image: '图片', video: '视频',
  final: '成片', audio: '音频', script: '剧本', model3d: '3D 模型', other: '其他',
};

let pendingAssetDrawerTab: AssetDrawerTab | null = null;

export function requestAssetDrawerTab(tab: AssetDrawerTab): void {
  pendingAssetDrawerTab = tab;
  const state = useAppStore.getState();
  state.setActiveDrawer('assets');
  state.uiEvents.dispatchEvent(new CustomEvent('opentv:asset-drawer-tab', { detail: { tab } }));
}

export const AssetLibraryDrawer: React.FC = () => {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const projectAssets = useAppStore((s) => s.projectAssets);
  const allAssets = useAppStore((s) => s.allAssets);
  const refreshProjectAssets = useAppStore((s) => s.refreshProjectAssets);
  const refreshAllAssets = useAppStore((s) => s.refreshAllAssets);
  const uploadAsset = useAppStore((s) => s.uploadAsset);
  const addNode = useAppStore((s) => s.addNode);
  const openModal = useAppStore((s) => s.openModal);
  const openDirector3D = useAppStore((s) => s.openDirector3D);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tab, setTab] = useState<AssetDrawerTab>(() => {
    const initial = pendingAssetDrawerTab ?? 'local';
    pendingAssetDrawerTab = null;
    return initial;
  });
  const [scope, setScope] = useState<AssetDrawerScope>('project');
  const [studioSource, setStudioSource] = useState<CrossStudioSource>('all');
  const [kindFilter, setKindFilter] = useState<'all' | 'image' | 'video' | 'audio' | 'script' | 'model3d'>('all');
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);

  const [workspaceAssets, setWorkspaceAssets] = useState<AssetItem[]>([]);
  const [workspaceTotal, setWorkspaceTotal] = useState(0);
  const [workspaceNextOffset, setWorkspaceNextOffset] = useState<number | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceLoadingMore, setWorkspaceLoadingMore] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [importingAssetKey, setImportingAssetKey] = useState<string | null>(null);
  const [exportingAssetKey, setExportingAssetKey] = useState<string | null>(null);
  const [exportedKeys, setExportedKeys] = useState<Record<string, boolean>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const isZh = locale === 'zh-CN';
  const cloudMode = isCloud();

  useEffect(() => {
    const uiEvents = useAppStore.getState().uiEvents;
    const onTabRequest = (ev: Event) => {
      const requested = (ev as CustomEvent<{ tab?: AssetDrawerTab }>).detail?.tab;
      if (requested) {
        pendingAssetDrawerTab = null;
        setTab(requested);
      }
    };
    uiEvents.addEventListener('opentv:asset-drawer-tab', onTabRequest);
    return () => {
      uiEvents.removeEventListener('opentv:asset-drawer-tab', onTabRequest);
    };
  }, []);

  useEffect(() => {
    if (scope === 'all') {
      void refreshAllAssets();
    } else if (scope === 'project' && activeProjectId) {
      void refreshProjectAssets(activeProjectId);
    }
  }, [scope, activeProjectId, refreshAllAssets, refreshProjectAssets]);

  const loadWorkspaceAssets = useCallback(
    async (offset: number, append: boolean, signal?: AbortSignal) => {
      if (!cloudMode) return;
      if (append) setWorkspaceLoadingMore(true);
      else setWorkspaceLoading(true);
      setWorkspaceError(null);
      try {
        const res = await api.listWorkspaceLibraryAssets({
          studio: studioSource,
          kind: kindFilter === 'script' ? 'all' : kindFilter,
          query,
          offset,
          limit: WORKSPACE_PAGE_SIZE,
          signal,
        });
        if (signal?.aborted) return;
        setWorkspaceTotal(res.total);
        setWorkspaceNextOffset(res.nextOffset);
        setWorkspaceAssets((prev) => (append ? [...prev, ...res.assets] : res.assets));
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
        setWorkspaceError(
          err instanceof Error
            ? err.message
            : isZh
              ? '加载跨工作室资产失败'
              : 'Failed to load workspace assets',
        );
      } finally {
        if (!signal?.aborted) {
          setWorkspaceLoading(false);
          setWorkspaceLoadingMore(false);
        }
      }
    },
    [cloudMode, studioSource, kindFilter, query, isZh],
  );

  useEffect(() => {
    if (scope !== 'workspace' || !cloudMode) return;
    if (kindFilter === 'script') {
      setWorkspaceAssets([]);
      setWorkspaceTotal(0);
      setWorkspaceNextOffset(null);
      setWorkspaceLoading(false);
      return;
    }
    const controller = new AbortController();
    const delayMs = query.trim() ? 220 : 0;
    const timer = window.setTimeout(() => {
      void loadWorkspaceAssets(0, false, controller.signal);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [scope, cloudMode, studioSource, kindFilter, query, loadWorkspaceAssets]);

  const rawAssets: AssetItem[] = useMemo(() => {
    if (scope === 'workspace') return workspaceAssets;
    if (scope === 'all') return allAssets;
    if (!activeProjectId) return [];
    return projectAssets[activeProjectId] ?? [];
  }, [scope, workspaceAssets, allAssets, activeProjectId, projectAssets]);

  const filtered = useMemo(() => {
    if (scope === 'workspace') {
      return kindFilter === 'script' ? [] : rawAssets;
    }
    const q = query.trim().toLowerCase();
    return rawAssets.filter((a) => {
      if (tab === 'history' && a.source !== 'generated') return false;
      if (tab === 'upload' && a.source !== 'uploaded') return false;
      if (tab === 'team' && a.category !== 'character' && a.category !== 'scene' && a.category !== 'final') {
        return false;
      }
      if (kindFilter !== 'all' && a.kind !== kindFilter) return false;
      if (q && !a.name.toLowerCase().includes(q) && !a.relativePath.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [scope, rawAssets, tab, kindFilter, query]);

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeProjectId) return;
    trackUiClick('asset_drawer', 'upload_asset', {
      file_count: files.length,
      work_id: activeProjectId,
    });
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await uploadAsset(activeProjectId, file);
      }
      pushToast(isZh ? `已上传 ${files.length} 个本地素材` : `Uploaded ${files.length} asset(s)`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleExportToWorkspace = async (asset: AssetItem) => {
    if (!cloudMode || !asset.projectId || isCrossStudioAsset(asset)) return;
    const tileKey = `${asset.projectId}:${asset.relativePath}`;
    if (exportingAssetKey === tileKey) return;
    trackUiClick('asset_drawer', 'export_workspace_asset', {
      asset_kind: asset.kind,
      work_id: asset.projectId,
    });
    setExportingAssetKey(tileKey);
    try {
      await api.exportAssetToWorkspaceLibrary(asset.projectId, asset);
      setExportedKeys((prev) => ({ ...prev, [tileKey]: true }));
      pushToast(
        isZh
          ? `已将「${asset.name}」同步至工作区资产库，设计 / 游戏 / Motion 工作室可直接复用`
          : `Saved "${asset.name}" to Workspace Library for Design, Game & Motion studios`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isZh
            ? '同步至工作区资产库失败'
            : 'Failed to sync asset to Workspace Library',
        'error',
      );
    } finally {
      setExportingAssetKey((curr) => (curr === tileKey ? null : curr));
    }
  };

  const spawnAssetNode = async (source: AssetItem) => {
    if (!activeProjectId) return;
    const tileKey = `${source.projectId}:${source.relativePath}`;
    if (importingAssetKey === tileKey) return;
    trackUiClick('asset_drawer', 'insert_asset', {
      asset_kind: source.kind,
      work_id: activeProjectId,
    });
    let asset = source;
    if (isCrossStudioAsset(source)) {
      const canvasId = useAppStore.getState().activeCanvasId;
      setImportingAssetKey(tileKey);
      try {
        const imported = await api.importWorkspaceAsset(activeProjectId, source);
        asset = mergeCopiedAssetMetadata(source, imported);
      } catch (err) {
        pushToast(
          err instanceof Error
            ? err.message
            : isZh
              ? '跨工作室资产安全导入失败'
              : 'Cross-studio asset import failed',
          'error',
        );
        return;
      } finally {
        setImportingAssetKey((curr) => (curr === tileKey ? null : curr));
      }
      void refreshProjectAssets(activeProjectId);
      const current = useAppStore.getState();
      if (current.activeProjectId !== activeProjectId || current.activeCanvasId !== canvasId) return;
    } else if (source.projectId !== activeProjectId && !isExternalAssetUrl(source.url)) {
      const canvasId = useAppStore.getState().activeCanvasId;
      try {
        const copied = await api.copyAsset(activeProjectId, source.projectId, source.relativePath);
        asset = mergeCopiedAssetMetadata(source, copied);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Asset copy failed', 'error');
        return;
      }
      void refreshProjectAssets(activeProjectId);
      const current = useAppStore.getState();
      if (current.activeProjectId !== activeProjectId || current.activeCanvasId !== canvasId) return;
    }
    if (asset.kind === 'model3d') {
      if (!cloudEnabled('Sculta3D')) {
        pushToast(
          isZh ? '云端暂未开放 3D 导演台功能' : '3D Director Stage is not enabled in cloud mode',
          'info',
        );
        return;
      }
      const isLiveGlb = /\.(glb|gltf)$/i.test(asset.name) || /\.(glb|gltf)$/i.test(asset.relativePath);
      if (isLiveGlb) {
        const created = addNode('stage3d', {
          data: {
            label: asset.name,
            status: 'completed',
            outputAssets: [asset],
            stage3d: {
              cameras: [],
              actors: [],
              glbRelativePath: asset.relativePath,
            },
          },
        });
        if (created) {
          openDirector3D(created.id);
        }
        pushToast(
          isZh ? `已将「${asset.name}」添加到 3D 导演台` : `Opened "${asset.name}" in 3D Director Stage`,
          'success',
        );
      } else {
        openModal('sculta-3d', asset.relativePath);
      }
      return;
    }
    if (asset.kind === 'script') {
      let rawText = asset.prompt ?? '';
      try {
        const url = api.getAssetFileUrl(activeProjectId, asset);
        if (url) {
          const resp = await fetch(url);
          if (resp.ok) rawText = await resp.text();
        }
      } catch {
        // Fall back to stored prompt metadata
      }
      const textData = buildTextNodeDataFromContent(rawText, asset.name);
      addNode(textData.nodeType, {
        data: {
          label: textData.label,
          status: 'completed',
          prompt: textData.prompt,
          outputText: textData.outputText,
          outputAssets: [asset],
          ...(textData.scriptShots ? { scriptShots: textData.scriptShots } : {}),
        },
      });
      pushToast(isZh ? `已将「${asset.name}」添加到画布` : `Added "${asset.name}" to canvas`, 'success');
      return;
    }
    if (asset.kind !== 'image' && asset.kind !== 'video' && asset.kind !== 'audio') {
      pushToast(t.app.unsupportedCanvasAsset, 'warning');
      return;
    }
    const nodeType = asset.kind;
    const inferredAr = inferAspectRatioFromDimensions(asset.width, asset.height);
    addNode(nodeType, {
      data: {
        label: asset.name,
        status: 'completed',
        outputAssets: [asset],
        ...(inferredAr ? { aspectRatio: inferredAr } : {}),
        ...(asset.durationSec ? { durationSec: asset.durationSec } : {}),
        prompt: asset.prompt,
        model: asset.model,
      },
    });
    pushToast(
      isCrossStudioAsset(source)
        ? isZh
          ? `已安全引用跨工作室素材「${asset.name}」到画布`
          : `Imported cross-studio asset "${asset.name}" to canvas`
        : isZh
          ? `已将「${asset.name}」添加到画布`
          : `Added "${asset.name}" to canvas`,
      'success',
    );
  };

  const displayCount = scope === 'workspace' ? workspaceTotal : filtered.length;

  return (
    <FloatingDrawerShell
      ariaLabel={isZh ? '资产库' : 'Asset Library'}
      title={isZh ? '资产库' : 'Asset Library'}
      count={displayCount}
      expandable
    >
      {scope === 'workspace' ? (
        <div className="otv-chip-rail" role="group" aria-label={isZh ? '按来源工作室筛选' : 'Filter by source studio'}>
          {(
            [
              { id: 'all', label: isZh ? '全部来源' : 'All Studios' },
              { id: 'design', label: isZh ? '设计 / 生成' : 'Design / AI' },
              { id: 'game', label: isZh ? '游戏工作室' : 'Game' },
              { id: 'motion', label: isZh ? 'Motion 渲染' : 'Motion' },
              { id: 'upload', label: isZh ? '工作区上传' : 'Uploads' },
            ] as const
          ).map((item) => (
            <Button
              key={item.id}
              type="button"
              variant="plain"
              className={cn('otv-chip', studioSource === item.id && 'active')}
              onClick={() => {
                setStudioSource(item.id);
                trackUiClick('asset_drawer', 'switch_studio_source', { option_value: item.id });
              }}
            >
              {item.label}
            </Button>
          ))}
        </div>
      ) : (
        <div className="otv-chip-rail">
          {(
            [
              { id: 'local', label: cloudMode ? (isZh ? '项目资产' : 'Project') : (isZh ? '本地资产' : 'Local') },
              { id: 'history', label: isZh ? '生成历史' : 'Generated' },
              { id: 'team', label: isZh ? '团队保存' : 'Saved' },
              { id: 'upload', label: isZh ? '上传素材' : 'Uploads' },
            ] as const
          ).map((item) => (
            <Button
              key={item.id}
              type="button"
              variant="plain"
              className={cn('otv-chip', tab === item.id && 'active')}
              onClick={() => {
                setTab(item.id);
                trackUiClick('asset_drawer', 'switch_tab', { option_value: item.id });
              }}
            >
              {item.label}
            </Button>
          ))}
        </div>
      )}

      <div className="otv-drawer-row-controls">
        <Tabs
          variant="pill"
          size="sm"
          value={scope}
          onValueChange={(value) => {
            const nextScope = value as AssetDrawerScope;
            setScope(nextScope);
            trackUiClick('asset_drawer', 'switch_scope', { option_value: nextScope });
          }}
          className="otv-asset-scope"
        >
          <TabsList className="w-full" aria-label={isZh ? '素材范围' : 'Asset scope'}>
            <TabsIndicator />
            <TabsTrigger value="project" className="px-2">
              {isZh ? '本项目' : 'Project'}
            </TabsTrigger>
            <TabsTrigger value="all" className="px-2">
              {isZh ? (cloudMode ? 'TV 全部' : '全部项目') : (cloudMode ? 'All TV' : 'All Projects')}
            </TabsTrigger>
            {cloudMode && (
              <TabsTrigger value="workspace" className="px-2">
                {isZh ? '跨工作室' : 'Cross-Studio'}
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ASSET_UPLOAD_ACCEPT}
          className="hidden"
          onChange={(e) => {
            void handleUploadFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <Button
          type="button"
          variant="primary"
          size="sm"
          loading={uploading}
          disabled={!activeProjectId}
          icon={<RiUpload2Line size={13} aria-hidden="true" />}
          onClick={() => fileInputRef.current?.click()}
        >
          <span>{uploading ? (isZh ? '上传中' : 'Uploading') : isZh ? '上传' : 'Upload'}</span>
        </Button>
      </div>

      <Input
        type="text"
        prefix={<RiSearchLine size={14} className="otv-subtle" aria-hidden="true" />}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={
          scope === 'workspace'
            ? isZh
              ? '搜索设计 / 游戏 / Motion 云端资产...'
              : 'Search Design, Game & Motion assets...'
            : cloudMode
              ? isZh
                ? '搜索图片、视频或音频...'
                : 'Filter assets...'
              : isZh
                ? '搜索本地图片、视频或音频...'
                : 'Filter local assets...'
        }
      />

      <div className="otv-chip-rail">
        {(
          [
            { id: 'all', label: isZh ? '全部' : 'All', icon: <RiAppsLine size={12} aria-hidden="true" /> },
            { id: 'image', label: isZh ? '图片' : 'Images', icon: <RiImageLine size={12} aria-hidden="true" /> },
            { id: 'video', label: isZh ? '视频' : 'Videos', icon: <RiFilmLine size={12} aria-hidden="true" /> },
            { id: 'audio', label: isZh ? '音频' : 'Audio', icon: <RiMusic2Line size={12} aria-hidden="true" /> },
            ...(scope === 'workspace'
              ? []
              : [{ id: 'script' as const, label: isZh ? '文本/脚本' : 'Text', icon: <RiFileTextLine size={12} aria-hidden="true" /> }]),
            ...(cloudEnabled('Sculta3D')
              ? [{ id: 'model3d' as const, label: isZh ? '3D 模型' : '3D', icon: <ModelAssetIcon size={12} /> }]
              : []),
          ] as const
        ).map((k) => (
          <Button
            key={k.id}
            type="button"
            variant="plain"
            className={cn('otv-chip', kindFilter === k.id && 'active')}
            onClick={() => setKindFilter(k.id)}
          >
            {k.icon}
            <span>{k.label}</span>
          </Button>
        ))}
      </div>

      {scope === 'workspace' && workspaceLoading && workspaceAssets.length === 0 ? (
        <div className="otv-asset-grid-2">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="otv-asset-skeleton" aria-label={isZh ? '加载跨工作室资产中' : 'Loading workspace assets'}>
              <div className="otv-asset-skeleton-thumb">
                <RiLoader4Line size={18} className="otv-spin" aria-hidden="true" />
              </div>
              <div className="otv-asset-skeleton-label otv-subtle">
                {isZh ? '正在读取跨工作室云端资产…' : 'Loading cross-studio assets…'}
              </div>
            </div>
          ))}
        </div>
      ) : scope === 'workspace' && workspaceError && workspaceAssets.length === 0 ? (
        <div className="otv-muted otv-drawer-empty otv-asset-empty">
          <RiMultiImageLine size={24} className="otv-subtle" aria-hidden="true" />
          <div className="otv-asset-empty-title">{isZh ? '加载跨工作室资产失败' : 'Failed to load workspace assets'}</div>
          <div className="otv-asset-empty-desc">{workspaceError}</div>
          <div className="otv-asset-empty-actions">
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadWorkspaceAssets(0, false)}>
              {isZh ? '重试' : 'Retry'}
            </Button>
          </div>
        </div>
      ) : filtered.length === 0 && !uploading ? (
        <div className="otv-muted otv-drawer-empty otv-asset-empty">
          <RiMultiImageLine size={24} className="otv-subtle" aria-hidden="true" />
          <div className="otv-asset-empty-title">
            {query.trim() || kindFilter !== 'all' || (scope === 'workspace' && studioSource !== 'all')
              ? isZh
                ? '暂无匹配素材'
                : 'No matching assets'
              : scope === 'workspace'
                ? isZh
                  ? '暂无跨工作室云端资产'
                  : 'No cross-studio assets yet'
                : tab === 'history'
                  ? isZh
                    ? '暂无生成历史'
                    : 'No generated assets yet'
                  : tab === 'team'
                    ? isZh
                      ? '暂无团队保存素材'
                      : 'No saved team assets yet'
                    : cloudMode
                      ? isZh
                        ? '暂无项目素材'
                        : 'No project assets yet'
                      : isZh
                        ? '暂无本地素材'
                        : 'No local assets yet'}
          </div>
          <div className="otv-asset-empty-desc">
            {scope === 'workspace'
              ? isZh
                ? '同工作区设计、游戏或 Motion 工作室生成的图片、视频与音频资产会自动出现在这里，可直接拖入 TV 画布安全引用。'
                : 'Images, videos, and audio from Design, Game, and Motion studios in this workspace appear here for safe drag-and-drop reuse.'
              : tab === 'history'
                ? isZh
                  ? '在画布运行图片、视频或音频节点后，生成结果会自动保存在这里。'
                  : 'Generated images, videos, and audio from canvas nodes appear here.'
                : tab === 'team'
                  ? isZh
                    ? '保存到团队库的图片、视频或音频素材会展示在这里。'
                    : 'Images, videos, and audio saved for your team appear here.'
                  : cloudMode
                    ? isZh
                      ? cloudEnabled('Sculta3D')
                        ? '上传图片、视频、音频、脚本或 3D 模型，随时拖拽到画布使用。'
                        : '上传图片、视频、音频或脚本，随时拖拽到画布使用。'
                      : cloudEnabled('Sculta3D')
                        ? 'Upload images, videos, audio, scripts, or 3D models to use on the canvas.'
                        : 'Upload images, videos, audio, or scripts to use on the canvas.'
                    : isZh
                      ? '上传本地图片、视频、音频、脚本或 3D 模型，或连接本地文件夹随时取用。'
                      : 'Upload local images, videos, audio, scripts, or 3D models, or link a local folder.'}
          </div>
          {scope !== 'workspace' && (tab === 'local' || tab === 'upload') && !query.trim() && (
            <div className="otv-asset-empty-actions">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!activeProjectId}
                icon={<RiUpload2Line size={13} aria-hidden="true" />}
                onClick={() => fileInputRef.current?.click()}
              >
                <span>{cloudMode ? (isZh ? '上传素材' : 'Upload Files') : (isZh ? '上传本地文件' : 'Upload Local Files')}</span>
              </Button>
              {!cloudMode && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon={<RiFolderAddLine size={13} aria-hidden="true" />}
                  onClick={() => openModal('link-folder')}
                >
                  <span>{isZh ? '连接本地文件夹' : 'Link Local Folder'}</span>
                </Button>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="otv-asset-grid-2">
            {uploading && (
              <div className="otv-asset-skeleton" aria-label={isZh ? '正在上传素材' : 'Uploading asset'}>
                <div className="otv-asset-skeleton-thumb">
                  <RiLoader4Line size={20} className="otv-spin" aria-hidden="true" />
                </div>
                <div className="otv-asset-skeleton-label otv-subtle">
                  {cloudMode ? (isZh ? '正在上传素材…' : 'Uploading asset…') : (isZh ? '正在导入本地素材…' : 'Uploading asset…')}
                </div>
              </div>
            )}
            {filtered.map((asset) => {
              const crossStudio = isCrossStudioAsset(asset) ? asset.crossStudio : undefined;
              const src = api.getAssetFileUrl(asset.projectId, asset);
              const lightboxUrl = crossStudio ? apiPath(crossStudio.fileUrl) : src;
              const kind = asset.kind;
              const previewable = kind === 'image' || kind === 'video';
              const tileKey = `${asset.projectId}:${asset.relativePath}`;
              const isImporting = importingAssetKey === tileKey;
              const isExporting = exportingAssetKey === tileKey;
              const isExported = Boolean(exportedKeys[tileKey]);
              const canExportToWorkspace =
                cloudMode && !crossStudio && Boolean(asset.projectId) && Boolean(toWorkspaceModalityParam(asset.kind));
              const startDrag = (e: React.DragEvent) => {
                e.dataTransfer.setData(OPENTV_ASSET_MIME, JSON.stringify(asset));
                e.dataTransfer.effectAllowed = 'copy';
                setDraggedInternalAssetKind(asset.kind);
              };
              const endDrag = () => {
                setDraggedInternalAssetKind(null);
              };
              const category = asset.kind === 'model3d' ? asset.kind : (asset.category ?? asset.kind);
              const badgeText = crossStudio
                ? getCrossStudioBadgeLabel(crossStudio, isZh)
                : isZh
                  ? assetCategoryNames[category]
                  : category === 'model3d'
                    ? '3D model'
                    : category;
              return (
                <div
                  key={tileKey}
                  className="otv-asset-tile"
                  draggable={!previewable && asset.kind !== 'other'}
                  onDragStart={previewable || asset.kind === 'other' ? undefined : startDrag}
                  onDragEnd={previewable || asset.kind === 'other' ? undefined : endDrag}
                  title={previewable ? undefined : asset.kind === 'other' ? t.app.unsupportedCanvasAsset : t.app.mediaPreview.insertHint}
                >
                  {previewable && (
                    <Button
                      draggable
                      onDragStart={startDrag}
                      onDragEnd={endDrag}
                      type="button"
                      variant="plain"
                      className="otv-asset-tile-preview"
                      title={
                        crossStudio
                          ? isZh
                            ? `${badgeText} · 拖拽到画布安全引用`
                            : `${badgeText} · Drag onto canvas to import safely`
                          : t.app.mediaPreview.original
                      }
                      aria-label={`${t.app.mediaPreview.original} · ${asset.name}`}
                      onClick={() => openMediaLightbox({ kind, url: lightboxUrl, title: asset.name })}
                    />
                  )}
                  <div className="otv-asset-thumb">
                    {asset.kind === 'image' && <MediaThumbnail src={src} alt={asset.name} />}
                    {asset.kind === 'video' && <MediaThumbnail src={src} kind="video" />}
                    {asset.kind === 'audio' && <RiMusic2Line size={22} className="otv-subtle" aria-hidden="true" />}
                    {asset.kind === 'script' && <RiFileTextLine size={22} className="otv-subtle" aria-hidden="true" />}
                    {asset.kind === 'model3d' && <ModelAssetIcon size={22} className="otv-accent-text" />}
                    {asset.kind !== 'image' &&
                      asset.kind !== 'video' &&
                      asset.kind !== 'audio' &&
                      asset.kind !== 'script' &&
                      asset.kind !== 'model3d' && <RiFileTextLine size={20} className="otv-subtle" aria-hidden="true" />}
                    <span
                      className={cn('otv-badge otv-drawer-badge-abs', crossStudio && 'otv-asset-studio-badge')}
                      title={badgeText}
                    >
                      {asset.kind === 'video' ? (
                        <RiFilmLine size={10} aria-hidden="true" />
                      ) : asset.kind === 'audio' ? (
                        <RiMusic2Line size={10} aria-hidden="true" />
                      ) : asset.kind === 'script' ? (
                        <RiFileTextLine size={10} aria-hidden="true" />
                      ) : asset.kind === 'model3d' ? (
                        <ModelAssetIcon size={10} />
                      ) : asset.kind === 'image' ? (
                        <RiImageLine size={10} aria-hidden="true" />
                      ) : (
                        <RiFileTextLine size={10} aria-hidden="true" />
                      )}
                      <span className="otv-asset-badge-label">{badgeText}</span>
                    </span>
                  </div>
                  <div className="otv-asset-footer">
                    <span className="otv-asset-name" title={asset.name}>{asset.name}</span>
                    <div className="otv-asset-actions">
                      {canExportToWorkspace && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="otv-asset-add"
                          disabled={isExporting}
                          title={
                            isExported
                              ? isZh
                                ? '已同步至工作区资产库'
                                : 'Saved to Workspace Library'
                              : isZh
                                ? '同步至工作区资产库（设计 / 游戏 / Motion 可用）'
                                : 'Save to Workspace Library (Design / Game / Motion)'
                          }
                          aria-label={isZh ? '同步至工作区资产库' : 'Save to Workspace Library'}
                          onClick={() => void handleExportToWorkspace(asset)}
                          icon={
                            isExporting ? (
                              <RiLoader4Line size={13} className="otv-spin" aria-hidden="true" />
                            ) : isExported ? (
                              <RiCheckLine size={13} aria-hidden="true" />
                            ) : (
                              <RiShareForwardLine size={13} aria-hidden="true" />
                            )
                          }
                        />
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        className="otv-asset-add"
                        disabled={!activeProjectId || isImporting || asset.kind === 'other'}
                        title={
                          asset.kind === 'other'
                            ? t.app.unsupportedCanvasAsset
                            : crossStudio
                              ? isZh
                                ? '安全引用到当前 TV 画布'
                                : 'Import safely to TV canvas'
                              : t.app.mediaPreview.add
                        }
                        aria-label={t.app.mediaPreview.add}
                        onClick={() => void spawnAssetNode(asset)}
                        icon={
                          isImporting ? (
                            <RiLoader4Line size={13} className="otv-spin" aria-hidden="true" />
                          ) : (
                            <RiAddLine size={14} aria-hidden="true" />
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {scope === 'workspace' && workspaceNextOffset !== null && (
            <div className="otv-asset-load-more">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={workspaceLoadingMore}
                onClick={() => void loadWorkspaceAssets(workspaceNextOffset, true)}
              >
                {isZh
                  ? `加载更多 (${workspaceAssets.length} / ${workspaceTotal})`
                  : `Load more (${workspaceAssets.length} / ${workspaceTotal})`}
              </Button>
            </div>
          )}
        </>
      )}
    </FloatingDrawerShell>
  );
};
