import { canvasSources } from '@shared/stitch-sources';
import { StitchNotice } from '../common/StitchNotice';
import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import { InlineVideo } from '@/components/common/InlineVideo';
import { activeVisualTake, measuredSpecs } from '@/utils/takeSpecs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatUserError } from '@/utils/errorDisplay';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowLeftLine from 'open-design-ui/icons/arrow-left-line';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiArrowUpDownLine from 'open-design-ui/icons/arrow-up-down-line';
import RiArrowUpSLine from 'open-design-ui/icons/arrow-up-s-line';
import RiChatNewLine from 'open-design-ui/icons/chat-new-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCrosshair2Line from 'open-design-ui/icons/crosshair-2-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMicLine from 'open-design-ui/icons/mic-line';
import RiMoreLine from 'open-design-ui/icons/more-line';
import RiMovie2Line from 'open-design-ui/icons/movie-2-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRhythmLine from 'open-design-ui/icons/rhythm-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiTimeLine from 'open-design-ui/icons/time-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import RiVidiconLine from 'open-design-ui/icons/vidicon-line';
import RiZoomInLine from 'open-design-ui/icons/zoom-in-line';
import { DuplicateIcon } from '@/components/common/ToolIcons';
import { ASSET_UPLOAD_ACCEPT, inferAspectRatioFromDimensions } from '@shared/asset-drop';
import { Button, buttonClasses, buttonSizes } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Divider } from 'open-design-ui/divider';
import { Input } from 'open-design-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { useLocation, useNavigate } from 'react-router';
import { api } from '@/api/client';
import { isCloud } from '@/api/cloud';
import { postSuperAgentHandoff } from '@/components/home/cloudLaunch';
import { MediaLightbox } from '@/components/canvas/MediaLightbox';
import { NodeParamDock } from '@/components/canvas/NodeParamDock';
import { buildWorkspacePath, storyboardAdaptReturnPath } from '@/router/paths';
import { useAppStore } from '@/store/useAppStore';
import { queueCopy } from '@/i18n/video-orders';
import { trackUiClick } from '@/tracking/tracert';
import { formatShortModelName, openMediaLightbox } from '@/utils/nodeVisuals';
import { AudioPreviewStage } from './AudioPreviewStage';
import {
  buildMediaBrowserItems,
  filterAndSortMediaItems,
  formatAudioClock,
  formatVideoDuration,
  type ImageCategoryFilter,
  type MediaBrowserItem,
  type MediaSortMode,
  type VideoCategoryFilter,
} from './storyboardItems';
import { LazyStyle } from '@/components/common/LazyStyle';
import storyboardCss from './storyboard-browser.css?inline';

export const StoryboardView: React.FC = () => {
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const project = useAppStore((s) => s.getActiveProject());
  const { search } = useLocation();
  const adaptPath = storyboardAdaptReturnPath(search, activeCanvasId, project?.adaptationMeta);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const projectAssets = useAppStore((s) => s.projectAssets);
  const models = useAppStore((s) => s.models);

  const setViewMode = useAppStore((s) => s.setViewMode);
  const refreshProjectAssets = useAppStore((s) => s.refreshProjectAssets);
  const uploadAsset = useAppStore((s) => s.uploadAsset);
  const addNode = useAppStore((s) => s.addNode);
  const updateNode = useAppStore((s) => s.updateNode);
  const deleteNode = useAppStore((s) => s.deleteNode);
  const duplicateNode = useAppStore((s) => s.duplicateNode);
  const branchNode = useAppStore((s) => s.branchNode);
  const selectNode = useAppStore((s) => s.selectNode);
  const selectNodeTake = useAppStore((s) => s.selectNodeTake);
  const stitchCanvas = useAppStore((s) => s.stitchCanvas);
  const queueAgentMention = useAppStore((s) => s.queueAgentMention);
  const pushToast = useAppStore((s) => s.pushToast);

  const { storyboard: copy, isZh } = getInteractiveStudioCopy(locale);
  const qCopy = queueCopy[locale];
  const assets = activeProjectId ? projectAssets[activeProjectId] ?? [] : [];
  const nodes = canvas?.nodes ?? [];
  const entities = project?.entities ?? [];

  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<string | null>>([null]);
  const [historyIdx, setHistoryIdx] = useState(0);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<MediaSortMode>('order');
  const [imageFilter, setImageFilter] = useState<ImageCategoryFilter>('all');
  const [videoFilter, setVideoFilter] = useState<VideoCategoryFilter>('all');

  const [audioExpanded, setAudioExpanded] = useState(true);
  const [imagesExpanded, setImagesExpanded] = useState(true);
  const [videosExpanded, setVideosExpanded] = useState(true);

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [stitching, setStitching] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [titleDraft, setTitleDraft] = useState('');
  const [takesOverflow, setTakesOverflow] = useState({ left: false, right: false });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const takesRowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeProjectId) {
      void refreshProjectAssets(activeProjectId);
    }
  }, [activeProjectId, refreshProjectAssets]);

  useEffect(() => {
    setSelectedItemId(null);
    setHistory([null]);
    setHistoryIdx(0);
    setMoreMenuOpen(false);
  }, [activeProjectId, activeCanvasId]);

  const allItems = useMemo(
    () => buildMediaBrowserItems({ nodes, assets, entities }),
    [nodes, assets, entities],
  );

  const { audio, images, videos, totalAudio, totalImages, totalVideos } = useMemo(
    () =>
      filterAndSortMediaItems(allItems, {
        query: searchQuery,
        sortBy,
        imageFilter,
        videoFilter,
      }),
    [allItems, searchQuery, sortBy, imageFilter, videoFilter],
  );

  const selectedItem = useMemo(
    () => (selectedItemId ? allItems.find((item) => item.id === selectedItemId) ?? null : null),
    [allItems, selectedItemId],
  );

  useEffect(() => {
    setTitleDraft(selectedItem?.title ?? '');
    setMoreMenuOpen(false);
  }, [selectedItem?.id, selectedItem?.title]);

  useEffect(() => {
    if (!selectedItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('.otv-lightbox-backdrop, .otv-modal-backdrop, [data-slot="modal-backdrop"], [data-slot="modal-panel"][data-odui-component="modal"], .otv-od-positioner')) {
        return;
      }
      e.preventDefault();
      closeDetail();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const navigateSelection = (nextId: string | null) => {
    if (nextId === selectedItemId) return;
    const nextHistory = history.slice(0, historyIdx + 1);
    nextHistory.push(nextId);
    setHistory(nextHistory);
    setHistoryIdx(nextHistory.length - 1);
    setSelectedItemId(nextId);
  };

  const closeDetail = () => {
    navigateSelection(null);
  };

  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx < history.length - 1;

  const goBack = () => {
    if (!canGoBack) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setSelectedItemId(history[nextIdx] ?? null);
  };

  const goForward = () => {
    if (!canGoForward) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setSelectedItemId(history[nextIdx] ?? null);
  };

  const switchView = (mode: 'canvas' | 'interactive') => {
    setViewMode(mode);
    if (activeProjectId) void navigate(buildWorkspacePath(activeProjectId, mode, activeCanvasId));
  };

  const locateNodeOnCanvas = (nodeId: string) => {
    selectNode(nodeId);
    switchView('canvas');
    if (activeProjectId) {
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('opentv:focus-node', { detail: { nodeId } }));
      }, 120);
    }
  };

  const resolveUrl = (item: MediaBrowserItem): string => {
    if (!item.asset) return '';
    return api.getAssetFileUrl(activeProjectId, item.asset);
  };

  const handleQuoteItem = (item: MediaBrowserItem) => {
    if (isCloud() && activeProjectId && activeCanvasId) {
      const promptSnippet = (item.node?.data?.prompt ?? '').trim().slice(0, 140);
      const handoffPrompt = isZh
        ? `请基于分镜「${item.title}」继续调整优化${promptSnippet ? `（当前提示词：${promptSnippet}）` : ''}。`
        : `Please help refine storyboard item "${item.title}"${promptSnippet ? ` (current prompt: ${promptSnippet})` : ''}.`;
      if (postSuperAgentHandoff({
        prompt: handoffPrompt,
        projectId: activeProjectId,
        canvasId: activeCanvasId,
      })) {
        return;
      }
    }
    if (item.node) {
      queueAgentMention({
        kind: 'node',
        id: item.node.id,
        label: item.title,
        sublabel: item.node.type,
        value: `@node:${item.node.id}`,
        nodeType: item.node.type,
      });
      return;
    }
    if (item.asset) {
      queueAgentMention({
        kind: 'file',
        id: item.asset.relativePath || item.asset.id,
        label: item.asset.name || item.title,
        sublabel: item.asset.relativePath,
        value: item.asset.relativePath || item.title,
        relativePath: item.asset.relativePath,
      });
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeProjectId) return;
    setUploading(true);
    try {
      let lastAsset = null;
      for (const file of Array.from(files)) {
        lastAsset = await uploadAsset(activeProjectId, file);
      }
      pushToast(copy.uploaded(files.length), 'success');
      if (lastAsset && (lastAsset.kind === 'audio' || lastAsset.kind === 'image' || lastAsset.kind === 'video')) {
        navigateSelection(`asset:${lastAsset.relativePath || lastAsset.id}`);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateMediaNode = (kind: 'image' | 'video' | 'audio') => {
    setAddMenuOpen(false);
    const created = addNode(kind, {
      data: {
        label: copy.newNode[kind],
      },
    });
    if (created) {
      selectNode(created.id);
      navigateSelection(`node:${created.id}`);
    }
  };

  const handleConvertAssetToNode = (item: MediaBrowserItem, asVideoFirstFrame = false) => {
    if (!item.asset) return;
    const asset = item.asset;
    const inferredAr = inferAspectRatioFromDimensions(asset.width, asset.height);
    if (asVideoFirstFrame && item.kind === 'image') {
      const created = addNode('video', {
        data: {
          label: `${item.title} · ${copy.video}`,
          mode: 'image-to-video',
          inputAssets: [{ ...asset, role: 'first_frame' }],
          ...(inferredAr ? { aspectRatio: inferredAr } : {}),
        },
      });
      if (created) {
        selectNode(created.id);
        navigateSelection(`node:${created.id}`);
      }
      return;
    }

    const nodeType = item.kind;
    const created = addNode(nodeType, {
      data: {
        label: item.title,
        status: 'completed',
        outputAssets: [asset],
        ...(inferredAr ? { aspectRatio: inferredAr } : {}),
        ...(asset.durationSec ? { durationSec: asset.durationSec } : {}),
        ...(item.prompt ? { prompt: item.prompt } : {}),
      },
    });
    if (created) {
      selectNode(created.id);
      navigateSelection(`node:${created.id}`);
      pushToast(copy.converted(created.data.label), 'success');
    }
  };

  const handleDeleteSelected = async () => {
    if (!selectedItem || !activeProjectId) return;
    setMoreMenuOpen(false);
    if (selectedItem.node) {
      deleteNode(selectedItem.node.id);
      closeDetail();
      pushToast(copy.deletedNode(selectedItem.title), 'info');
      return;
    }
    if (selectedItem.asset?.relativePath) {
      try {
        await api.deleteAsset(activeProjectId, selectedItem.asset.relativePath);
        await refreshProjectAssets(activeProjectId);
        closeDetail();
        pushToast(copy.deletedAsset(selectedItem.title), 'info');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Delete failed', 'error');
      }
    }
  };

  const stitchPlan = canvasSources(nodes, true);
  const handleStitchAll = async () => {
    if (stitchPlan.blocked) return;
    setAddMenuOpen(false);
    const clipPaths = stitchPlan.sources.map(a => a.relativePath);
    const audioPaths = stitchPlan.audioAssets.map(a => a.relativePath);

    setStitching(true);
    try {
      const stitched = await stitchCanvas({
        clipPaths,
        audioPaths,
        aspectRatio: project?.aspectRatio ?? '9:16',
        generateSrt: true,
      });
      if (stitched) {
        navigateSelection(`asset:${stitched.relativePath || stitched.id}`);
      }
    } finally {
      setStitching(false);
    }
  };

  const commitTitle = () => {
    if (!selectedItem?.node) return;
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== selectedItem.node.data.label) {
      updateNode(selectedItem.node.id, { label: trimmed });
    } else {
      setTitleDraft(selectedItem.node.data.label);
    }
  };

  const renderAudioIcon = (role?: MediaBrowserItem['audioRole']) => {
    if (role === 'bgm') return <RiMusic2Line size={13} className="otv-subtle" aria-hidden="true" />;
    if (role === 'sfx') return <RiRhythmLine size={13} className="otv-subtle" aria-hidden="true" />;
    if (role === 'voiceover') return <RiMicLine size={13} className="otv-subtle" aria-hidden="true" />;
    return <RiMusic2Line size={13} className="otv-subtle" aria-hidden="true" />;
  };

  const renderAudioSection = (compact: boolean) => (
    <section className="otv-sb-section" aria-label={copy.audio}>
      <div className="otv-sb-section-head">
        <div className="otv-sb-section-left">
          <span className="otv-sb-section-title">
            <span>{copy.audio}</span>
            <span className="otv-sb-section-count">{totalAudio}</span>
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={audioExpanded}
          aria-label={audioExpanded ? copy.collapseAudio : copy.expandAudio}
          icon={audioExpanded ? <RiArrowDownSLine size={14} aria-hidden="true" /> : <RiArrowUpSLine size={14} aria-hidden="true" />}
          onClick={() => setAudioExpanded((v) => !v)}
        />
      </div>

      {audioExpanded && (
        audio.length === 0 ? (
          <div className="otv-sb-empty-section">
            {searchQuery.trim()
              ? copy.noMatchingAudio
              : copy.noAudio}
          </div>
        ) : (
          <div className="otv-sb-audio-list">
            {audio.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              const isQueued = item.status === 'queued';
              const isActive = item.status === 'running';
              return (
                <div key={item.id} className={cn('otv-sb-audio-row', !compact && 'has-chat-action', isSelected && 'active')}>
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-sb-audio-row-hit"
                    onClick={() => navigateSelection(item.id)}
                  >
                    <span className="otv-sb-audio-row-main">
                      {isActive ? (
                        <RiLoader4Line size={13} className="otv-spin" aria-hidden="true" />
                      ) : isQueued ? (
                        <RiTimeLine size={13} className="otv-subtle" aria-hidden="true" />
                      ) : (
                        renderAudioIcon(item.audioRole)
                      )}
                      <span className="otv-sb-audio-row-title" title={item.title}>{item.title}</span>
                    </span>
                    <span className="otv-sb-audio-row-dur">{formatAudioClock(item.durationSec)}</span>
                  </Button>
                  {!compact && (
                    <Button
                      type="button"
                      variant="plain"
                      className="otv-sb-row-chat-btn"
                      onClick={() => handleQuoteItem(item)}
                      title={copy.quote}
                    >
                      {copy.chat}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}
    </section>
  );

  const renderImagesSection = (compact: boolean) => (
    <section className="otv-sb-section" aria-label={copy.images}>
      <div className="otv-sb-section-head">
        <div className="otv-sb-section-left">
          <span className="otv-sb-section-title">
            <span>{copy.images}</span>
            <span className="otv-sb-section-count">{totalImages}</span>
          </span>
          <div className="otv-sb-filter-pills" role="group" aria-label={copy.imageFilters}>
            {(
              [
                { id: 'all', label: copy.all },
                { id: 'character', label: copy.character },
                { id: 'scene', label: copy.scene },
                { id: 'item', label: copy.item },
                { id: 'other', label: copy.other },
              ] as const
            ).map((f) => (
              <Button
                key={f.id}
                type="button"
                variant="plain"
                className={cn('otv-sb-filter-pill', imageFilter === f.id && 'active')}
                onClick={() => setImageFilter(f.id)}
              >
                {f.label}
              </Button>
            ))}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={imagesExpanded}
          aria-label={imagesExpanded ? copy.collapseImages : copy.expandImages}
          icon={imagesExpanded ? <RiArrowDownSLine size={14} aria-hidden="true" /> : <RiArrowUpSLine size={14} aria-hidden="true" />}
          onClick={() => setImagesExpanded((v) => !v)}
        />
      </div>

      {imagesExpanded && (
        images.length === 0 ? (
          <div className="otv-sb-empty-section">
            {searchQuery.trim() || imageFilter !== 'all'
              ? copy.noMatchingImages
              : copy.noImages}
          </div>
        ) : (
          <div className={cn('otv-sb-image-grid', compact && 'compact')}>
            {images.map((item) => {
              const url = resolveUrl(item);
              const isSelected = selectedItem?.id === item.id;
              const isQueued = item.status === 'queued';
              const isActive = item.status === 'running';
              const isBusy = isActive || isQueued;
              return (
                <div key={item.id} className={cn('otv-sb-tile', isSelected && 'active')}>
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-sb-tile-hit"
                    onClick={() => navigateSelection(item.id)}
                  >
                    <div className="otv-sb-thumb-box">
                      {url ? (
                        <MediaThumbnail src={url} alt={item.title} />
                      ) : isActive ? (
                        <RiLoader4Line size={18} className="otv-spin" aria-hidden="true" />
                      ) : isQueued ? (
                        <RiTimeLine size={18} className="otv-subtle" aria-hidden="true" />
                      ) : (
                        <RiImageLine size={18} className="otv-subtle" aria-hidden="true" />
                      )}
                      {isBusy && url && (
                        <span className="otv-sb-media-pill-tl">
                          {isQueued ? (
                            <RiTimeLine size={11} aria-hidden="true" />
                          ) : (
                            <RiLoader4Line size={11} className="otv-spin" aria-hidden="true" />
                          )}
                        </span>
                      )}
                    </div>
                    <span className="otv-sb-tile-title" title={item.title}>{item.title}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-sb-card-chat-pill"
                    onClick={() => handleQuoteItem(item)}
                  >
                    {copy.chat}
                  </Button>
                </div>
              );
            })}
          </div>
        )
      )}
    </section>
  );

  const renderVideosSection = (compact: boolean) => (
    <section className="otv-sb-section" aria-label={copy.videos}>
      <div className="otv-sb-section-head">
        <div className="otv-sb-section-left">
          <span className="otv-sb-section-title">
            <span>{copy.videos}</span>
            <span className="otv-sb-section-count">{totalVideos}</span>
          </span>
          <div className="otv-sb-filter-pills" role="group" aria-label={copy.videoFilters}>
            {(
              [
                { id: 'all', label: copy.all },
                { id: 'clip', label: copy.clips },
                { id: 'final', label: copy.final },
              ] as const
            ).map((f) => (
              <Button
                key={f.id}
                type="button"
                variant="plain"
                className={cn('otv-sb-filter-pill', videoFilter === f.id && 'active')}
                onClick={() => setVideoFilter(f.id)}
              >
                {f.label}
              </Button>
            ))}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={videosExpanded}
          aria-label={videosExpanded ? copy.collapseVideos : copy.expandVideos}
          icon={videosExpanded ? <RiArrowDownSLine size={14} aria-hidden="true" /> : <RiArrowUpSLine size={14} aria-hidden="true" />}
          onClick={() => setVideosExpanded((v) => !v)}
        />
      </div>

      {videosExpanded && (
        videos.length === 0 ? (
          <div className="otv-sb-empty-section">
            {searchQuery.trim() || videoFilter !== 'all'
              ? copy.noMatchingVideos
              : copy.noVideos}
          </div>
        ) : (
          <div className={cn('otv-sb-video-grid', compact && 'compact')}>
            {videos.map((item) => {
              const url = resolveUrl(item);
              const isSelected = selectedItem?.id === item.id;
              const isQueued = item.status === 'queued';
              const isActive = item.status === 'running';
              const durLabel = formatVideoDuration(item.durationSec, isZh);
              const resLabel = item.width && item.height ? `${item.width} × ${item.height}` : '';
              return (
                <div key={item.id} className={cn('otv-sb-video-card', isSelected && 'active')}>
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-sb-tile-hit"
                    onClick={() => navigateSelection(item.id)}
                  >
                    <div className="otv-sb-video-thumb-box">
                      {url ? (
                        <>
                          <MediaThumbnail src={url} kind="video" />
                          <span className="otv-sb-play-badge" aria-hidden="true">
                            <RiPlayLine size={14} />
                          </span>
                        </>
                      ) : isActive ? (
                        <RiLoader4Line size={20} className="otv-spin" aria-hidden="true" />
                      ) : isQueued ? (
                        <RiTimeLine size={20} className="otv-subtle" aria-hidden="true" />
                      ) : (
                        <RiFilmLine size={20} className="otv-subtle" aria-hidden="true" />
                      )}
                      {item.videoCategory === 'final' && (
                        <span className="otv-sb-media-pill-tl">{copy.final}</span>
                      )}
                      {durLabel && <span className="otv-sb-media-pill-tr">{durLabel}</span>}
                      {resLabel && !compact && <span className="otv-sb-media-pill-bl">{resLabel}</span>}
                    </div>
                    <span className="otv-sb-tile-title" title={item.title}>{item.title}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-sb-card-chat-pill"
                    onClick={() => handleQuoteItem(item)}
                  >
                    {copy.chat}
                  </Button>
                </div>
              );
            })}
          </div>
        )
      )}
    </section>
  );

  const selectedUrl = selectedItem ? resolveUrl(selectedItem) : '';
  const selectedTakes = selectedItem?.node?.data.takeHistory ?? [];
  const selectedTakeIndex =
    selectedItem?.node?.data.activeTakeIndex ?? Math.max(0, selectedTakes.length - 1);
  const selectedIsQueued = selectedItem?.status === 'queued';
  const selectedIsBusy =
    selectedItem?.status === 'running' || selectedIsQueued;
  const selectedTake = selectedItem?.node && activeVisualTake(selectedItem.node.data);
  const selectedSubtitle = selectedItem && selectedItem.kind !== 'audio' ? [
    formatShortModelName(selectedTake?.modelId, models),
    measuredSpecs(selectedItem.kind, isZh, selectedItem.width, selectedItem.height, selectedItem.durationSec),
  ].filter(Boolean).join(' · ') : '';

  const updateTakesOverflow = () => {
    const el = takesRowRef.current;
    if (!el) {
      setTakesOverflow((prev) => (prev.left || prev.right ? { left: false, right: false } : prev));
      return;
    }
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setTakesOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  };

  useEffect(() => {
    const el = takesRowRef.current;
    if (!el) {
      setTakesOverflow((prev) => (prev.left || prev.right ? { left: false, right: false } : prev));
      return;
    }
    const activePill = el.querySelector<HTMLElement>('.otv-sb-take-pill.active');
    activePill?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    updateTakesOverflow();
    const frame = window.requestAnimationFrame(updateTakesOverflow);
    const ro = new ResizeObserver(updateTakesOverflow);
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        el.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.cancelAnimationFrame(frame);
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, [selectedItem?.id, selectedTakes.length, selectedTakeIndex]);

  const backToCanvasButton = (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="otv-sb-back-pill gap-1"
        icon={<RiArrowLeftLine size={13} aria-hidden="true" />}
        onClick={() => switchView('canvas')}
      >
        <span>{copy.backToCanvas}</span>
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="otv-sb-back-pill gap-1"
        data-testid="storyboard-open-interactive-btn"
        icon={<RiGitBranchLine size={13} aria-hidden="true" />}
        onClick={() => switchView('interactive')}
      >
        <span>{copy.interactive}</span>
      </Button>
    </div>
  );

  return (
    <div ref={setRootEl} className="otv-storyboard" data-testid="storyboard-browser">
      <LazyStyle id="storyboard" css={storyboardCss} />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ASSET_UPLOAD_ACCEPT}
        className="hidden"
        onChange={(e) => {
          void handleUploadFiles(e.target.files);
          e.currentTarget.value = '';
        }}
      />

      {/* Top Bar */}
      <header className="otv-sb-topbar">
        <div className="otv-sb-topbar-left">
          {adaptPath && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="storyboard-back-to-adapt"
              icon={<RiArrowLeftLine size={14} aria-hidden="true" />}
              onClick={() => void navigate(adaptPath)}
            >
              {copy.backToAdaptation}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!canGoBack}
            onClick={goBack}
            title={copy.back}
            aria-label={copy.back}
            icon={<RiArrowLeftSLine size={15} aria-hidden="true" />}
          />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!canGoForward}
            onClick={goForward}
            title={copy.forward}
            aria-label={copy.forward}
            icon={<RiArrowRightSLine size={15} aria-hidden="true" />}
          />
          <h2 className="otv-sb-topbar-title">{copy.media}</h2>
        </div>

        <div className="otv-sb-topbar-right">
          {searchOpen || searchQuery ? (
            <Input
              ref={searchInputRef}
              size="small"
              type="text"
              className="otv-sb-search-box"
              prefix={<RiSearchLine size={13} className="otv-subtle" aria-hidden="true" />}
              suffix={
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={copy.clearSearch}
                  icon={<RiCloseLine size={12} aria-hidden="true" />}
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                />
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchQuery('');
                  setSearchOpen(false);
                }
              }}
              placeholder={copy.searchPlaceholder}
              aria-label={copy.searchProjectMedia}
            />
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              title={copy.searchMedia}
              aria-label={copy.searchMedia}
              icon={<RiSearchLine size={14} aria-hidden="true" />}
              onClick={() => {
                setSearchOpen(true);
                window.setTimeout(() => searchInputRef.current?.focus(), 20);
              }}
            />
          )}

          <Popover open={addMenuOpen} onOpenChange={setAddMenuOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={uploading || stitching}
                  title={copy.createOrUpload}
                  aria-label={copy.createOrUpload}
                  icon={
                    uploading || stitching ? (
                      <RiLoader4Line size={15} className="otv-spin" aria-hidden="true" />
                    ) : (
                      <RiAddLine size={15} aria-hidden="true" />
                    )
                  }
                />
              }
            />
            <PopoverContent
              placement="bottom-end"
              arrow={false}
              sideOffset={6}
              container={rootEl}
              positionerClassName="otv-od-positioner"
              className="otv-popover otv-sb-popover-menu"
            >
              <Button
                type="button"
                variant="plain"
                className="otv-sb-menu-item"
                onClick={() => {
                  setAddMenuOpen(false);
                  fileInputRef.current?.click();
                }}
              >
                <span className="otv-sb-menu-item-main">
                  <RiUpload2Line size={13} aria-hidden="true" />
                  <span>{copy.upload}</span>
                </span>
              </Button>
              <Divider hairline="subtle" className="my-1" />
              <Button
                type="button"
                variant="plain"
                className="otv-sb-menu-item"
                onClick={() => handleCreateMediaNode('image')}
              >
                <span className="otv-sb-menu-item-main">
                  <RiImageLine size={13} aria-hidden="true" />
                  <span>{copy.newImageNode}</span>
                </span>
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-sb-menu-item"
                onClick={() => handleCreateMediaNode('video')}
              >
                <span className="otv-sb-menu-item-main">
                  <RiVidiconLine size={13} aria-hidden="true" />
                  <span>{copy.newVideoNode}</span>
                </span>
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-sb-menu-item"
                onClick={() => handleCreateMediaNode('audio')}
              >
                <span className="otv-sb-menu-item-main">
                  <RiMicLine size={13} aria-hidden="true" />
                  <span>{copy.newAudioNode}</span>
                </span>
              </Button>
              <Divider hairline="subtle" className="my-1" />
              <Button
                type="button"
                variant="plain"
                className="otv-sb-menu-item"
                disabled={stitching || stitchPlan.blocked}
                onClick={() => {
                  const pid = useAppStore.getState().activeProjectId;
                  trackUiClick('storyboard', 'stitch_all', { ...(pid ? { work_id: pid } : {}) });
                  void handleStitchAll();
                }}
              >
                <span className="otv-sb-menu-item-main">
                  <RiMovie2Line size={13} aria-hidden="true" />
                  <span>{copy.stitch}</span>
                </span>
              </Button>
              {stitchPlan.blocked && (
                <StitchNotice nodes={stitchPlan.missingNodes} hint={copy.noClips} onLocate={locateNodeOnCanvas} />
              )}
            </PopoverContent>
          </Popover>

          <Popover open={sortMenuOpen} onOpenChange={setSortMenuOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  title={copy.sort}
                  aria-label={copy.sort}
                  icon={<RiArrowUpDownLine size={14} aria-hidden="true" />}
                />
              }
            />
            <PopoverContent
              placement="bottom-end"
              arrow={false}
              sideOffset={6}
              container={rootEl}
              positionerClassName="otv-od-positioner"
              className="otv-popover otv-sb-popover-menu"
            >
              {(
                [
                  { id: 'order', label: copy.canvasOrder },
                  { id: 'newest', label: copy.newest },
                  { id: 'name', label: copy.byName },
                ] as const
              ).map((opt) => (
                <Button
                  key={opt.id}
                  type="button"
                  variant="plain"
                  className="otv-sb-menu-item"
                  onClick={() => {
                    setSortBy(opt.id);
                    setSortMenuOpen(false);
                  }}
                >
                  <span>{opt.label}</span>
                  {sortBy === opt.id && <RiCheckLine size={13} aria-hidden="true" />}
                </Button>
              ))}
            </PopoverContent>
          </Popover>
        </div>
      </header>

      {/* Main Content: Overview Mode vs Master-Detail Mode */}
      {selectedItem === null ? (
        <div className="otv-sb-overview">
          <aside className="otv-sb-overview-audio">{renderAudioSection(false)}</aside>
          <main className="otv-sb-overview-media">
            {renderImagesSection(false)}
            {renderVideosSection(false)}
          </main>
          <div className="otv-sb-overview-footer">{backToCanvasButton}</div>
        </div>
      ) : (
        <div className="otv-sb-split">
          <aside className="otv-sb-rail">
            <div className="otv-sb-rail-scroll">
              {renderAudioSection(true)}
              {renderImagesSection(true)}
              {renderVideosSection(true)}
            </div>
            <div className="otv-sb-rail-footer">{backToCanvasButton}</div>
          </aside>

          <main className="otv-sb-detail">
            {/* Detail Header */}
            <div className="otv-sb-detail-header">
              <div className="otv-sb-detail-title-wrap">
                {selectedItem.node ? (
                  <Input
                    type="text"
                    className="otv-sb-detail-title-input"
                    inputClassName="otv-sb-detail-title-field"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={commitTitle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                    }}
                    aria-label={copy.nodeTitle}
                  />
                ) : (
                  <span className="otv-sb-detail-title-text" title={selectedItem.title}>{selectedItem.title}</span>
                )}

                {selectedItem.node && selectedTakes.length > 1 && (
                  <div
                    className="otv-sb-takes-scroll-wrap"
                    data-overflow-left={takesOverflow.left ? 'true' : undefined}
                    data-overflow-right={takesOverflow.right ? 'true' : undefined}
                  >
                    <div
                      ref={takesRowRef}
                      className="otv-sb-takes-row"
                      role="group"
                      aria-label={copy.takes}
                      onScroll={updateTakesOverflow}
                    >
                      {selectedTakes.map((tk, idx) => (
                        <Button
                          key={tk.id}
                          type="button"
                          variant="plain"
                          className={cn('otv-sb-take-pill', selectedTakeIndex === idx && 'active')}
                          disabled={selectedIsBusy}
                          onClick={() => void selectNodeTake(selectedItem.node!.id, idx)}
                        >
                          v{idx + 1}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="otv-sb-detail-actions">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  title={copy.quote}
                  aria-label={copy.quote}
                  icon={<RiChatNewLine size={15} aria-hidden="true" />}
                  onClick={() => handleQuoteItem(selectedItem)}
                />

                {selectedUrl && selectedItem.kind !== 'audio' && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    title={copy.expandPreview}
                    aria-label={copy.expandPreview}
                    icon={<RiZoomInLine size={14} aria-hidden="true" />}
                    onClick={() =>
                      openMediaLightbox({
                        kind: selectedItem.kind === 'video' ? 'video' : 'image',
                        url: selectedUrl,
                        title: selectedItem.title,
                        subtitle: selectedSubtitle || undefined,
                      })
                    }
                  />
                )}

                {selectedUrl && (
                  <a
                    href={selectedUrl}
                    download={selectedItem.asset?.name ?? selectedItem.title}
                    data-odui-component="button"
                    className={buttonClasses('ghost', buttonSizes.xs)}
                    title={copy.download}
                    aria-label={copy.download}
                  >
                    <RiDownload2Line size={14} aria-hidden="true" />
                  </a>
                )}

                <Popover open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
                  <PopoverTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        title={copy.moreActions}
                        aria-label={copy.moreActions}
                        icon={<RiMoreLine size={15} aria-hidden="true" />}
                      />
                    }
                  />
                  <PopoverContent
                    placement="bottom-end"
                    arrow={false}
                    sideOffset={6}
                    container={rootEl}
                    positionerClassName="otv-od-positioner"
                    className="otv-popover otv-sb-popover-menu"
                  >
                    {selectedItem.node ? (
                      <>
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-sb-menu-item"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            locateNodeOnCanvas(selectedItem.node!.id);
                          }}
                        >
                          <span className="otv-sb-menu-item-main">
                            <RiCrosshair2Line size={13} aria-hidden="true" />
                            <span>{copy.locate}</span>
                          </span>
                        </Button>
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-sb-menu-item"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            const dup = duplicateNode(selectedItem.node!.id);
                            if (dup) {
                              selectNode(dup.id);
                              navigateSelection(`node:${dup.id}`);
                            }
                          }}
                        >
                          <span className="otv-sb-menu-item-main">
                            <DuplicateIcon size={13} aria-hidden="true" />
                            <span>{copy.duplicate}</span>
                          </span>
                        </Button>
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-sb-menu-item"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            const branched = branchNode(selectedItem.node!.id);
                            if (branched) {
                              selectNode(branched.id);
                              navigateSelection(`node:${branched.id}`);
                            }
                          }}
                        >
                          <span className="otv-sb-menu-item-main">
                            <RiGitBranchLine size={13} aria-hidden="true" />
                            <span>{copy.compare}</span>
                          </span>
                        </Button>
                        <Divider hairline="subtle" className="my-1" />
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-sb-menu-item danger"
                          onClick={() => void handleDeleteSelected()}
                        >
                          <span className="otv-sb-menu-item-main">
                            <RiDeleteBinLine size={13} aria-hidden="true" />
                            <span>{copy.deleteNode}</span>
                          </span>
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-sb-menu-item"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            handleConvertAssetToNode(selectedItem, false);
                          }}
                        >
                          <span className="otv-sb-menu-item-main">
                            <RiSparkling2Line size={13} aria-hidden="true" />
                            <span>{copy.convert}</span>
                          </span>
                        </Button>
                        <Divider hairline="subtle" className="my-1" />
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-sb-menu-item danger"
                          onClick={() => void handleDeleteSelected()}
                        >
                          <span className="otv-sb-menu-item-main">
                            <RiDeleteBinLine size={13} aria-hidden="true" />
                            <span>{copy.deleteAsset}</span>
                          </span>
                        </Button>
                      </>
                    )}
                  </PopoverContent>
                </Popover>

                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  title={copy.closePreview}
                  aria-label={copy.closePreview}
                  icon={<RiCloseLine size={15} aria-hidden="true" />}
                  onClick={closeDetail}
                />
              </div>
            </div>

            {/* Detail Body: Preview Stage + Embedded Single-Node Composer */}
            <div className="otv-sb-detail-body">
              <div className="otv-sb-preview-stage">
                {selectedItem.kind === 'audio' ? (
                  <AudioPreviewStage
                    audioUrl={selectedUrl}
                    title={selectedItem.title}
                    durationHint={selectedItem.durationSec}
                    status={selectedItem.status}
                    audioRole={selectedItem.audioRole}
                    isZh={isZh}
                  />
                ) : (
                  <div className="otv-sb-visual-stage">
                    {selectedItem.kind === 'video' ? (
                      selectedUrl ? (
                        <InlineVideo src={selectedUrl} label={copy.play} className="otv-sb-visual-video" />
                      ) : (
                        <div className="otv-sb-visual-empty">
                          {selectedIsQueued ? (
                            <RiTimeLine size={24} className="otv-subtle" aria-hidden="true" />
                          ) : selectedIsBusy ? (
                            <RiLoader4Line size={24} className="otv-spin" aria-hidden="true" />
                          ) : (
                            <RiFilmLine size={24} className="otv-subtle" aria-hidden="true" />
                          )}
                          <span>
                            {selectedIsQueued
                              ? qCopy.videoQueued
                              : selectedIsBusy
                                ? copy.generatingVideo
                                : copy.emptyVideo}
                          </span>
                        </div>
                      )
                    ) : selectedUrl ? (
                      <img
                        src={selectedUrl}
                        alt={selectedItem.title}
                        className="otv-sb-visual-img"
                        onClick={() =>
                          openMediaLightbox({
                            kind: 'image',
                            url: selectedUrl,
                            title: selectedItem.title,
                            subtitle: selectedSubtitle || undefined,
                          })
                        }
                      />
                    ) : (
                      <div className="otv-sb-visual-empty">
                        {selectedIsQueued ? (
                          <RiTimeLine size={24} className="otv-subtle" aria-hidden="true" />
                        ) : selectedIsBusy ? (
                          <RiLoader4Line size={24} className="otv-spin" aria-hidden="true" />
                        ) : (
                          <RiImageLine size={24} className="otv-subtle" aria-hidden="true" />
                        )}
                        <span>
                          {selectedIsQueued
                            ? qCopy.imageQueued
                            : selectedIsBusy
                              ? copy.generatingImage
                              : copy.emptyImage}
                        </span>
                      </div>
                    )}

                    {selectedIsBusy && selectedUrl && (
                      <div className="otv-sb-generating-overlay" role="status">
                        {selectedIsQueued ? (
                          <>
                            <RiTimeLine size={12} aria-hidden="true" />
                            <span>{qCopy.queuedEllipsis}</span>
                          </>
                        ) : (
                          <>
                            <RiLoader4Line size={12} className="otv-spin" aria-hidden="true" />
                            <span>{copy.generating}</span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {selectedItem.node?.data.status === 'error' && selectedItem.node.data.errorMessage && (
                <div className="otv-sb-status-banner" role="alert">
                  {formatUserError(selectedItem.node.data.errorMessage, locale, {
                    errorCode: selectedItem.node.data.errorCode,
                    context: 'node',
                  })}
                </div>
              )}

              <div className="otv-sb-composer-wrap">
                {selectedItem.node ? (
                  <NodeParamDock key={selectedItem.node.id} node={selectedItem.node} embedded />
                ) : (
                  <div className="otv-sb-asset-convert-card">
                    <div className="otv-sb-asset-convert-copy">
                      <span className="otv-sb-asset-convert-title">
                        {copy.addToCanvas}
                      </span>
                      <span className="otv-sb-asset-convert-desc">
                        {copy.convertHint}
                      </span>
                    </div>
                    <div className="otv-sb-asset-convert-actions">
                      {selectedItem.kind === 'image' && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          icon={<RiVidiconLine size={13} aria-hidden="true" />}
                          onClick={() => handleConvertAssetToNode(selectedItem, true)}
                        >
                          <span>{copy.firstFrame}</span>
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        icon={<RiSparkling2Line size={13} aria-hidden="true" />}
                        onClick={() => handleConvertAssetToNode(selectedItem, false)}
                      >
                        <span>{copy.convertEditable}</span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </main>
        </div>
      )}

      <MediaLightbox />
    </div>
  );
};
