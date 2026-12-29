import { apiPath } from '../../../../../../shared/public-base.ts';
import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import { useCallback, useEffect, useState } from 'react';
import { isSubtitlePath } from '@shared/asset-urls';
import type { AssetItem, CrossStudioSource } from '@shared/types';
import {
  getCrossStudioBadgeLabel,
  isCrossStudioAsset,
  toWorkspaceModalityParam,
} from '@shared/workspace-assets';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiShareForwardLine from 'open-design-ui/icons/share-forward-line';
import { ModelAssetIcon } from '@/components/common/ToolIcons';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useNavigate } from 'react-router';
import { isCloud } from '../../api/cloud';
import { api } from '../../api/client';
import { buildWorkspacePath } from '../../router/paths';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { LazyStyle } from '../common/LazyStyle';
import assetsViewCss from './assets-view.css?inline';

const PAGE_SIZE = 24;
const WORKSPACE_PAGE_SIZE = 36;
const WAVE_HEIGHTS = [12, 22, 16, 30, 20, 34, 18, 28, 14, 26, 20, 32, 16, 24, 12];

export function AssetsView() {
  const t = useI18n();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const allAssets = useAppStore((s) => s.allAssets);
  const allAssetsLoading = useAppStore((s) => s.allAssetsLoading);
  const allAssetsLoaded = useAppStore((s) => s.allAssetsLoaded);
  const refreshAllAssets = useAppStore((s) => s.refreshAllAssets);
  const pushToast = useAppStore((s) => s.pushToast);

  const cloudMode = isCloud();
  const isZh = locale === 'zh-CN';

  const [libraryScope, setLibraryScope] = useState<'tv' | 'workspace'>('tv');
  const [studioSource, setStudioSource] = useState<CrossStudioSource>('all');
  const [kindFilter, setKindFilter] = useState<'all' | 'image' | 'video' | 'audio' | 'script'>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [previewAsset, setPreviewAsset] = useState<AssetItem | null>(null);

  const [workspaceAssets, setWorkspaceAssets] = useState<AssetItem[]>([]);
  const [workspaceTotal, setWorkspaceTotal] = useState(0);
  const [workspaceNextOffset, setWorkspaceNextOffset] = useState<number | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceLoadingMore, setWorkspaceLoadingMore] = useState(false);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportedKeys, setExportedKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    void refreshAllAssets();
    const handleFocus = () => {
      void refreshAllAssets();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshAllAssets();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshAllAssets]);

  const loadWorkspaceAssets = useCallback(
    async (offset: number, append: boolean, signal?: AbortSignal) => {
      if (!cloudMode) return;
      if (append) setWorkspaceLoadingMore(true);
      else setWorkspaceLoading(true);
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
        pushToast(
          err instanceof Error
            ? err.message
            : isZh
              ? '加载跨工作室云端资产失败'
              : 'Failed to load cross-studio assets',
          'error',
        );
      } finally {
        if (!signal?.aborted) {
          setWorkspaceLoading(false);
          setWorkspaceLoadingMore(false);
        }
      }
    },
    [cloudMode, studioSource, kindFilter, query, isZh, pushToast],
  );

  useEffect(() => {
    if (!cloudMode || libraryScope !== 'workspace') return;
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
  }, [cloudMode, libraryScope, studioSource, kindFilter, query, loadWorkspaceAssets]);

  const handleExportToWorkspace = async (asset: AssetItem) => {
    if (!cloudMode || !asset.projectId || isCrossStudioAsset(asset)) return;
    const key = `${asset.projectId}:${asset.relativePath}`;
    if (exportingKey === key) return;
    setExportingKey(key);
    try {
      await api.exportAssetToWorkspaceLibrary(asset.projectId, asset);
      setExportedKeys((prev) => ({ ...prev, [key]: true }));
      pushToast(
        isZh
          ? `已将「${asset.name}」同步至工作区资产库，设计 / 游戏 / Motion 工作室可直接复用`
          : `Saved "${asset.name}" to Workspace Library`,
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
      setExportingKey((curr) => (curr === key ? null : curr));
    }
  };

  const visibleAssets = allAssets.filter((a) => {
    if (a.kind === 'script' && a.source === 'local' && /^readme(\.(md|markdown|txt))?$/i.test(a.name)) return false;
    const base = a.name.toLowerCase();
    // Hide intermediate remake pipeline artifacts (raw shot cuts, intermediate keyframes/clips).
    if (
      /^(orig-shot-|orig-clip-|orig-audio-|remake-image-|remake-video-|remake-audio-|role-)/.test(
        base,
      )
    ) {
      return false;
    }
    return true;
  });

  const counts = {
    all: visibleAssets.length,
    image: visibleAssets.filter((a) => a.kind === 'image').length,
    video: visibleAssets.filter((a) => a.kind === 'video').length,
    audio: visibleAssets.filter((a) => a.kind === 'audio').length,
    script: visibleAssets.filter((a) => a.kind === 'script').length,
  };

  const filteredTv = visibleAssets.filter((a) => {
    if (kindFilter !== 'all' && a.kind !== kindFilter) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      a.name.toLowerCase().includes(q) ||
      (a.projectName ?? '').toLowerCase().includes(q) ||
      (a.prompt ?? '').toLowerCase().includes(q)
    );
  });

  const isWorkspaceScope = cloudMode && libraryScope === 'workspace';
  const pages = isWorkspaceScope ? 1 : Math.ceil(filteredTv.length / PAGE_SIZE);
  const current = Math.max(0, Math.min(page, pages - 1));
  const pageItems = isWorkspaceScope
    ? (kindFilter === 'script' ? [] : workspaceAssets)
    : filteredTv.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const badgeLabel = (asset: AssetItem) => {
    if (isCrossStudioAsset(asset)) return getCrossStudioBadgeLabel(asset.crossStudio, isZh);
    const { kind, category, relativePath } = asset;
    if (isSubtitlePath(relativePath)) return t.assets.subtitles;
    if (kind === 'video' && category === 'final') return t.assets.final;
    if (isZh) {
      if (kind === 'image') return '图片';
      if (kind === 'video') return '视频';
      if (kind === 'audio') return '音频';
      if (kind === 'script') return '脚本';
    }
    return category && category !== 'final' ? category : kind;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-18)' }} data-testid="assets-view">
      <LazyStyle id="otv-assets-view" css={assetsViewCss} />
      <div className="otv-page-header">
        <div>
          <h1 className="otv-page-title">{t.app.assets}</h1>
          <div className="otv-page-subtitle">
            {cloudMode
              ? isWorkspaceScope
                ? isZh
                  ? '跨工作室只读浏览同工作区设计、游戏与 Motion 云端资产，可在 TV 画布左侧资产库直接安全拖入复用'
                  : 'Browse Design, Game, and Motion cloud assets across this workspace and drag them safely into any TV canvas'
                : t.cloud.assetsSubtitle
              : isZh
                ? '跨项目浏览所有本地生成的图片、视频片段、配音与成片 MP4'
                : 'Browse all locally generated images, clips, audio stems, and stitched finals'}
          </div>
        </div>
        {cloudMode && (
          <Tabs
            variant="pill"
            size="sm"
            value={libraryScope}
            onValueChange={(value) => {
              setLibraryScope(value as 'tv' | 'workspace');
              setPage(0);
            }}
          >
            <TabsList aria-label={isZh ? '资产库范围' : 'Asset library scope'}>
              <TabsIndicator />
              <TabsTrigger value="tv">
                <span>{isZh ? 'TV 资产' : 'TV Assets'}</span>
                {(allAssetsLoaded || visibleAssets.length > 0) && (
                  <span className="otv-pill-count">{visibleAssets.length}</span>
                )}
              </TabsTrigger>
              <TabsTrigger value="workspace">
                <span>{isZh ? '跨工作室资产库' : 'Cross-Studio Library'}</span>
                {workspaceTotal > 0 && <span className="otv-pill-count">{workspaceTotal}</span>}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>

      {isWorkspaceScope && (
        <div className="otv-filter-bar">
          <Tabs
            variant="pill"
            size="sm"
            value={studioSource}
            onValueChange={(value) => setStudioSource(value as CrossStudioSource)}
            className="otv-od-tabs-scroll"
          >
            <TabsList aria-label={isZh ? '按来源工作室筛选' : 'Filter by source studio'}>
              <TabsIndicator />
              {(
                [
                  { id: 'all', label: isZh ? '全部来源' : 'All Studios' },
                  { id: 'design', label: isZh ? '设计 / 生成' : 'Design / AI' },
                  { id: 'game', label: isZh ? '游戏工作室' : 'Game Studio' },
                  { id: 'motion', label: isZh ? 'Motion 渲染' : 'Motion Renders' },
                  { id: 'upload', label: isZh ? '工作区上传' : 'Uploads' },
                ] as const
              ).map((item) => (
                <TabsTrigger key={item.id} value={item.id}>
                  <span>{item.label}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}

      <div className="otv-filter-bar">
        <Tabs
          variant="pill"
          size="sm"
          value={kindFilter}
          onValueChange={(value) => { setKindFilter(value as typeof kindFilter); setPage(0); }}
          className="otv-od-tabs-scroll"
        >
          <TabsList aria-label={t.app.assets}>
            <TabsIndicator />
            {(
              [
                {
                  id: 'all',
                  label: t.assets.all,
                  count: isWorkspaceScope
                    ? workspaceTotal
                    : allAssetsLoading && !allAssetsLoaded && counts.all === 0
                      ? undefined
                      : counts.all,
                },
                { id: 'image', label: t.assets.images, count: isWorkspaceScope ? undefined : counts.image },
                { id: 'video', label: t.assets.videos, count: isWorkspaceScope ? undefined : counts.video },
                { id: 'audio', label: t.assets.audio, count: isWorkspaceScope ? undefined : counts.audio },
                ...(isWorkspaceScope ? [] : [{ id: 'script' as const, label: t.assets.scripts, count: counts.script }]),
              ] as const
            ).map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id}>
                <span>{tab.label}</span>
                {tab.count !== undefined && <span className="otv-pill-count">{tab.count}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <Input
          type="text"
          className="otv-assets-search"
          prefix={<RiSearchLine size={14} className="otv-subtle" aria-hidden="true" />}
          placeholder={
            isWorkspaceScope
              ? isZh
                ? '搜索设计 / 游戏 / Motion 资产...'
                : 'Search cross-studio assets...'
              : t.app.search
          }
          value={query}
          onChange={(e) => { setQuery(e.target.value); setPage(0); }}
        />
      </div>

      {!isWorkspaceScope && pages > 1 && (
        <div className="otv-form-row">
          <Button size="sm" variant="secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>
            {isZh ? '上一页' : 'Previous'}
          </Button>
          <span aria-live="polite">{current + 1} / {pages}</span>
          <Button size="sm" variant="secondary" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>
            {isZh ? '下一页' : 'Next'}
          </Button>
        </div>
      )}
      {(isWorkspaceScope && workspaceLoading && pageItems.length === 0) || (!isWorkspaceScope && allAssetsLoading && !allAssetsLoaded && pageItems.length === 0) ? (
        <div className="otv-card otv-card-pad" style={{ padding: 'var(--od-space-48)', alignItems: 'center', gap: 'var(--od-space-10)' }}>
          <RiLoader4Line size={24} className="otv-spin otv-subtle" />
          <p className="otv-muted" style={{ margin: 0 }}>
            {isWorkspaceScope
              ? isZh
                ? '正在读取同工作区跨工作室云端资产…'
                : 'Loading workspace cross-studio assets…'
              : isZh
                ? '正在读取 TV 云端资产…'
                : 'Loading TV cloud assets…'}
          </p>
        </div>
      ) : pageItems.length === 0 ? (
        <div className="otv-card otv-card-pad" style={{ padding: 'var(--od-space-48)', alignItems: 'center', gap: 'var(--od-space-10)' }}>
          <RiImageLine size={24} className="otv-subtle" />
          <p className="otv-muted" style={{ margin: 0 }}>
            {query.trim() || kindFilter !== 'all' || (isWorkspaceScope && studioSource !== 'all')
              ? t.assets.noMatches
              : isWorkspaceScope
                ? isZh
                  ? '当前工作区暂无跨工作室资产，在设计 / 游戏 / Motion 工作室生成或上传后会自动同步展示在这里。'
                  : 'No cross-studio assets in this workspace yet.'
                : cloudMode
                  ? isZh
                    ? '暂无媒体资产，在画布中生成或上传后将自动同步到这里。'
                    : 'No media assets yet. Generated or uploaded assets will sync here automatically.'
                  : t.assets.empty}
          </p>
        </div>
      ) : (
        <>
          <div className="otv-grid-4">
            {pageItems.map((asset) => {
              const crossStudio = isCrossStudioAsset(asset) ? asset.crossStudio : undefined;
              const mediaUrl = api.getAssetFileUrl(asset.projectId, asset);
              const FileIcon = asset.kind === 'model3d' ? ModelAssetIcon : RiFileTextLine;
              const itemKey = `${asset.projectId}:${asset.relativePath}`;
              const canExport =
                cloudMode && !crossStudio && Boolean(asset.projectId) && Boolean(toWorkspaceModalityParam(asset.kind));
              const isExporting = exportingKey === itemKey;
              const isExported = Boolean(exportedKeys[itemKey]);
              return (
                <div key={itemKey} className="otv-card otv-asset-card">
                  <div className="otv-media-stage">
                    {(asset.kind === 'image' || asset.kind === 'video') && (
                      <Button
                        type="button"
                        variant="plain"
                        className="otv-asset-preview"
                        aria-label={`${t.assets.preview} ${asset.name}`}
                        onClick={() => setPreviewAsset(asset)}
                      >
                        <MediaThumbnail src={mediaUrl} kind={asset.kind} alt={asset.name} />
                      </Button>
                    )}
                    {asset.kind === 'audio' && (
                      <div className="otv-audio-stage">
                        <div className="otv-audio-waves" aria-hidden="true">
                          {WAVE_HEIGHTS.map((h, idx) => (
                            <span key={idx} style={{ height: h }} />
                          ))}
                        </div>
                        <audio src={crossStudio ? apiPath(crossStudio.fileUrl) : mediaUrl} controls preload="none" />
                      </div>
                    )}
                    {asset.kind !== 'image' && asset.kind !== 'video' && asset.kind !== 'audio' && (
                      <div className="otv-script-stage">
                        <FileIcon size={20} className="otv-muted" />
                        <div className="otv-script-lines" aria-hidden="true">
                          <span style={{ width: '82%' }} />
                          <span style={{ width: '64%' }} />
                          <span style={{ width: '74%' }} />
                        </div>
                      </div>
                    )}

                    <span className="otv-media-badge">
                      {asset.kind === 'image' && <RiImageLine size={11} />}
                      {asset.kind === 'video' && <RiFilmLine size={11} />}
                      {asset.kind === 'audio' && <RiMusic2Line size={11} />}
                      {asset.kind !== 'image' && asset.kind !== 'video' && asset.kind !== 'audio' && (
                        <FileIcon size={11} />
                      )}
                      <span>{badgeLabel(asset)}</span>
                    </span>
                  </div>

                  <div className="otv-asset-body">
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 'var(--od-text-md)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={asset.name}
                    >
                      {asset.name}
                    </div>
                    <div className="otv-form-row" style={{ gap: 'var(--od-space-6)' }}>
                      <span
                        className="otv-subtle"
                        style={{
                          fontSize: 'var(--od-text-xs)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={
                          crossStudio
                            ? getCrossStudioBadgeLabel(crossStudio, isZh)
                            : asset.projectName ?? asset.projectId
                        }
                      >
                        {crossStudio
                          ? getCrossStudioBadgeLabel(crossStudio, isZh)
                          : asset.projectName ?? asset.projectId}
                      </span>
                      {!crossStudio && (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-4)', flexShrink: 0 }}>
                          {canExport && (
                            <Button
                              type="button"
                              variant="plain"
                              className="otv-link-action"
                              disabled={isExporting}
                              onClick={() => void handleExportToWorkspace(asset)}
                              title={isZh ? '同步至工作区资产库供设计/游戏/Motion 复用' : 'Save to Workspace Library'}
                            >
                              {isExporting ? (
                                <RiLoader4Line size={12} className="otv-spin" aria-hidden="true" />
                              ) : isExported ? (
                                <RiCheckLine size={12} aria-hidden="true" />
                              ) : (
                                <RiShareForwardLine size={12} aria-hidden="true" />
                              )}
                              <span>{isExported ? (isZh ? '已同步' : 'Synced') : isZh ? '同步到工作区' : 'Sync'}</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="plain"
                            className="otv-link-action"
                            onClick={() =>
                              void navigate(buildWorkspacePath(asset.projectId, 'canvas', asset.canvasId))
                            }
                          >
                            <span>{isZh ? '打开项目' : 'Open'}</span>
                            <RiArrowRightUpLine size={12} aria-hidden="true" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {isWorkspaceScope && workspaceNextOffset !== null && (
            <div className="otv-form-row" style={{ justifyContent: 'center' }}>
              <Button
                size="sm"
                variant="secondary"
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
      <Modal
        open={Boolean(previewAsset)}
        title={<span title={previewAsset?.name}>{previewAsset?.name ?? ''}</span>}
        labels={{ close: t.app.close }}
        footer={null}
        className="otv-od-modal-flex otv-asset-dialog"
        onOpenChange={(open) => {
          if (!open) setPreviewAsset(null);
        }}
      >
        {previewAsset && (
          previewAsset.kind === 'video'
            ? (
              <video
                src={isCrossStudioAsset(previewAsset) ? apiPath(previewAsset.crossStudio.fileUrl) : api.getAssetFileUrl(previewAsset.projectId, previewAsset)}
                controls
                autoPlay
                playsInline
              />
            )
            : (
              <img
                src={isCrossStudioAsset(previewAsset) ? apiPath(previewAsset.crossStudio.fileUrl) : api.getAssetFileUrl(previewAsset.projectId, previewAsset)}
                alt={previewAsset.name}
              />
            )
        )}
      </Modal>
    </div>
  );
}
