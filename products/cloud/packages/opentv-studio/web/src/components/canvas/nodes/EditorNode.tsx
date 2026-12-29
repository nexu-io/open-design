import { connectedSources, timelineSources } from '@shared/stitch-sources';
import { useI18n } from '@/store/useI18n';
import { useInlineVideo } from '@/components/common/InlineVideo';
import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import { animateSpinner } from '@/utils/animateSpinner';
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import RiClosedCaptioningLine from 'open-design-ui/icons/closed-captioning-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMovie2Line from 'open-design-ui/icons/movie-2-line';
import RiPauseLine from 'open-design-ui/icons/pause-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiTimelineView from 'open-design-ui/icons/timeline-view';
import { Button } from 'open-design-ui/button';
import type { CanvasNodeData } from '@shared/types';
import { api } from '@/api/client';
import { checkTimelineSources, missingClipMessage, timelineStitchOptions } from '@/components/workbenches/videoeditor/timelinePreflight';
import { connectedStitchHint } from '@/components/common/StitchNotice';
import {
  applyEditorQuickTemplate,
  buildInitialTimelineFromCanvas,
  type EditorQuickTemplate,
} from '@/components/workbenches/videoeditor/timelineUtils';
import {
  detectAspectRatioMismatch,
  resolveCanvasTargetAspectRatio,
  resolveEffectiveNodeAspectRatio,
} from '@/components/canvas/canvasGuardrails';
import { useAppStore } from '@/store/useAppStore';
import { displayNodeLabel, openMediaLightbox, resolveMediaStageLayout } from '@/utils/nodeVisuals';
import { countReconciledEditorSubtitles, reconcileSavedEditorTimeline } from '@/components/workbenches/videoeditor/timelineUtils';
import { ReviewCaptions } from '../ReviewCaptions';
import { isEditorNodeStitching } from './editorStitchState';
import { NodeFrame } from './NodeFrame';

export const EditorNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = (data && typeof data === 'object' ? data : {}) as CanvasNodeData;
  const locale = useAppStore((s) => s.locale);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const projectAspectRatio = useAppStore((s) => s.getActiveProject()?.aspectRatio);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const stitchCanvas = useAppStore((s) => s.stitchCanvas);
  const selectNode = useAppStore((s) => s.selectNode);
  const updateNode = useAppStore((s) => s.updateNode);
  const openVideoEditor = useAppStore((s) => s.openVideoEditor);
  const pushToast = useAppStore((s) => s.pushToast);
  const isZh = locale === 'zh-CN';
  const ensureSelected = () => {
    if (!selected) selectNode(id);
  };

  const [playing, setPlaying] = useState(false);
  const [naturalDims, setNaturalDims] = useState<{ url: string; width: number; height: number } | null>(null);

  const isRunning = useAppStore((s) =>
    isEditorNodeStitching(nodeData.status, s.jobs, activeProjectId, canvas?.id, id),
  );

  const { exportTask, canvasAudit, editorGuardrails } = useI18n();
  const plan = connectedSources(canvas, id);
  const { sources: visualAssets, audioAssets } = plan;
  const videoAssets = visualAssets.filter(a => a.kind === 'video');
  const imageAssets = visualAssets.filter(a => a.kind === 'image');
  const savedTimeline = nodeData.editorTimeline
    ? reconcileSavedEditorTimeline(nodeData.editorTimeline, { id, data: nodeData }, canvas)
    : undefined;
  const saved = savedTimeline && timelineSources(savedTimeline);
  const timelineVideoCount = saved?.clips.length ?? 0;
  const timelineAudioCount = savedTimeline?.clips.filter(c => c.track !== 'video').length ?? 0;
  const subtitleCount = countReconciledEditorSubtitles({ id, data: nodeData }, canvas);
  const hasRenderableClips = !(saved ?? plan).blocked;
  const blockedReason = saved ? exportTask.timeline : connectedStitchHint(exportTask, visualAssets.length, plan.missingNodes.length);

  const finalAsset = nodeData.outputAssets?.[0];
  const finalUrl = finalAsset
    ? api.getAssetFileUrl(activeProjectId, finalAsset)
    : '';

  const { videoRef, mounted, togglePlay } = useInlineVideo(finalUrl, selected);
  const selectAndPlay = (e: React.MouseEvent) => {
    ensureSelected();
    togglePlay(e);
  };
  const syncNaturalDimensions = useCallback((el: HTMLVideoElement | null, url: string) => {
    if (!el || !url) return;
    const width = el.videoWidth;
    const height = el.videoHeight;
    if (width > 0 && height > 0) {
      setNaturalDims((prev) =>
        prev && prev.url === url && prev.width === width && prev.height === height
          ? prev
          : { url, width, height },
      );
    }
  }, []);

  useLayoutEffect(() => {
    setPlaying(false);
    const el = videoRef.current;
    if (el && finalUrl && el.readyState >= 1) {
      syncNaturalDimensions(el, finalUrl);
    }
  }, [finalUrl, syncNaturalDimensions, videoRef]);

  const activeNatural = naturalDims?.url === finalUrl ? naturalDims : null;
  const canvasTargetAspect = resolveCanvasTargetAspectRatio(canvas, projectAspectRatio);
  const effectiveAspect = resolveEffectiveNodeAspectRatio(
    savedTimeline ? { aspectRatio: savedTimeline.aspectRatio } : nodeData,
    canvasTargetAspect,
    projectAspectRatio,
  );
  const actualWidth = finalAsset?.width ?? activeNatural?.width;
  const actualHeight = finalAsset?.height ?? activeNatural?.height;
  const aspectMismatch = finalUrl
    ? detectAspectRatioMismatch({
        targetRatio: effectiveAspect.targetRatio,
        width: actualWidth,
        height: actualHeight,
      })
    : null;
  const eyebrowAlert = aspectMismatch
    ? {
        label: canvasAudit.aspectMismatchShort(aspectMismatch.actual, aspectMismatch.expected),
        title: canvasAudit.aspectMismatchTooltip(
          aspectMismatch.actual,
          aspectMismatch.expected,
          aspectMismatch.width,
          aspectMismatch.height,
        ),
        testId: 'node-aspect-mismatch-badge',
      }
    : undefined;
  const { width, cssAspect } = resolveMediaStageLayout({
    aspectRatio: nodeData.aspectRatio,
    asset: finalUrl ? finalAsset : null,
    natural: activeNatural,
    minWidth: 288,
  });
  const trackSummary =
    savedTimeline && timelineVideoCount === 0 && visualAssets.length > 0
      ? editorGuardrails.syncUpstreamHint(visualAssets.length)
      : savedTimeline
        ? isZh
          ? `${timelineVideoCount} 画面 · ${timelineAudioCount} 音轨 · ${subtitleCount} 字幕`
          : `${timelineVideoCount} visual · ${timelineAudioCount} audio · ${subtitleCount} subs`
        : visualAssets.length === 0 && audioAssets.length === 0
          ? isZh
            ? '连接视频、图片或音频节点，或进入工作台编排'
            : 'Connect video/image/audio nodes or open workbench'
          : isZh
            ? `${videoAssets.length} 视频 · ${imageAssets.length} 图片 · ${audioAssets.length} 音轨${subtitleCount > 0 ? ` · ${subtitleCount} 字幕` : ''}`
            : `${videoAssets.length} video · ${imageAssets.length} image · ${audioAssets.length} audio${subtitleCount > 0 ? ` · ${subtitleCount} subs` : ''}`;

  const [checkingSources, setCheckingSources] = useState(false);
  const sourceCheck = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => sourceCheck.current?.abort(), [activeProjectId, canvas?.id, id, savedTimeline]);

  const handleStitch = async (e: React.MouseEvent) => {
    e.stopPropagation();
    ensureSelected();
    if (!hasRenderableClips) return;
    if (savedTimeline) {
      const controller = new AbortController();
      sourceCheck.current = controller;
      setCheckingSources(true);
      try {
        const { affected } = await checkTimelineSources(activeProjectId, savedTimeline, controller.signal);
        if (affected.length) {
          pushToast(missingClipMessage(affected, savedTimeline.fps, isZh), 'error');
          return;
        }
      } catch {
        if (!controller.signal.aborted) {
          pushToast(isZh ? '无法检查素材文件，请重试' : 'Could not check source files. Please retry.', 'error');
        }
        return;
      } finally {
        setCheckingSources(false);
      }
      void stitchCanvas(timelineStitchOptions(id, savedTimeline));
      return;
    }

    void stitchCanvas({
      nodeId: id,
      clipPaths: visualAssets.map((a) => a.relativePath),
      audioPaths: audioAssets.map((a) => a.relativePath),
    });
  };

  const handleOpenWorkbench = (e: React.MouseEvent) => {
    e.stopPropagation();
    ensureSelected();
    openVideoEditor(id);
  };

  const handleApplyTemplate = (e: React.MouseEvent, tpl: EditorQuickTemplate) => {
    e.stopPropagation();
    ensureSelected();
    const base =
      savedTimeline ??
      buildInitialTimelineFromCanvas(id, canvas, activeProjectId, canvasTargetAspect);
    const next = applyEditorQuickTemplate(base, tpl, {
      defaultSubtitleText: editorGuardrails.defaultSubtitleSample,
    });
    const templateLabel =
      tpl === 'montage'
        ? editorGuardrails.templateMontage
        : tpl === 'talking-head'
          ? editorGuardrails.templateTalkingHead
          : editorGuardrails.templateDramaBatch;
    pushToast(editorGuardrails.templateAppliedToast(templateLabel), 'success');

    if (!savedTimeline && timelineSources(next).blocked) {
      openVideoEditor(id, next);
      return;
    }
    updateNode(id, {
      editorTimeline: next,
      aspectRatio: next.aspectRatio,
    });
    openVideoEditor(id);
  };

  const preview = () => {
    videoRef.current?.pause();
    openMediaLightbox({ kind: 'video', url: finalUrl, reviewCaptions: true, title: displayNodeLabel(nodeData), subtitle: trackSummary });
  };

  return (
    <NodeFrame
      id={id}
      nodeType="editor"
      data={nodeData}
      selected={selected}
      onPreview={finalUrl ? preview : undefined}
      mediaFrameless
      widthOverride={finalUrl ? width : Math.max(width, 400)}
      layoutSignature={`${width}:${cssAspect}`}
      eyebrowRight={
        savedTimeline ? `${savedTimeline.aspectRatio} · ${savedTimeline.resolution}` : undefined
      }
      eyebrowAlert={eyebrowAlert}
    >
      {finalUrl ? (
        <div
          className="otv-media-stage otv-video-stage"
          style={{ aspectRatio: cssAspect }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            openVideoEditor(id);
          }}
        >
          {mounted ? (
            <video
              key={finalUrl}
              ref={videoRef}
              src={finalUrl}
              playsInline
              loop
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onLoadedMetadata={(e) => syncNaturalDimensions(e.currentTarget, finalUrl)}
              onClick={selectAndPlay}
            >
              <ReviewCaptions src={finalUrl} inline />
            </video>
          ) : (
            <MediaThumbnail src={finalUrl} kind="video" onClick={selectAndPlay} />
          )}

          <div
            className="otv-video-hud nodrag"
            onClick={(e) => {
              e.stopPropagation();
              ensureSelected();
            }}
          >
            <Button
              type="button"
              variant="plain"
              className="otv-video-hud-btn"
              onClick={selectAndPlay}
              aria-label={playing ? (isZh ? '暂停' : 'Pause') : (isZh ? '播放' : 'Play')}
            >
              {playing ? <RiPauseLine size={12} aria-hidden="true" /> : <RiPlayLine size={12} aria-hidden="true" />}
            </Button>
            <span className="otv-video-hud-time" style={{ flex: 1 }}>
              {isZh ? '成片已就绪' : 'Render Ready'}
            </span>
            <div className="otv-editor-hud-group">
              <Button
                type="button"
                variant="plain"
                className="otv-video-hud-btn"
                disabled={isRunning || checkingSources || !hasRenderableClips}
                title={
                  hasRenderableClips
                    ? isZh
                      ? '快速重新渲染'
                      : 'Quick re-render'
                    : blockedReason
                }
                aria-label={isZh ? '重新渲染' : 'Re-render'}
                onClick={handleStitch}
              >
                {isRunning ? (
                  <RiLoader4Line ref={animateSpinner} size={11} className="otv-spin" aria-hidden="true" />
                ) : (
                  <RiRefreshLine size={11} aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-editor-hud-action"
                data-testid="open-video-editor-btn"
                onClick={handleOpenWorkbench}
              >
                <RiTimelineView size={11} aria-hidden="true" />
                <span>{isZh ? '打开剪辑工作台' : 'Open Editor'}</span>
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div
          className="otv-editor-empty"
          onDoubleClick={(e) => {
            e.stopPropagation();
            ensureSelected();
            openVideoEditor(id);
          }}
        >
          <div className="otv-editor-empty-head">
            <div className="otv-editor-empty-icon">
              <RiTimelineView size={19} aria-hidden="true" />
            </div>
            <div className="otv-editor-empty-summary">{trackSummary}</div>
          </div>

          <div className="otv-editor-templates nodrag">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="otv-editor-tpl-pill"
              icon={<RiFilmLine size={11} aria-hidden="true" />}
              onClick={(e) => handleApplyTemplate(e, 'montage')}
            >
              <span>{editorGuardrails.templateMontage}</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="otv-editor-tpl-pill"
              icon={<RiClosedCaptioningLine size={11} aria-hidden="true" />}
              onClick={(e) => handleApplyTemplate(e, 'talking-head')}
            >
              <span>{editorGuardrails.templateTalkingHead}</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="otv-editor-tpl-pill"
              icon={<RiSparkling2Line size={11} aria-hidden="true" />}
              onClick={(e) => handleApplyTemplate(e, 'drama-batch')}
            >
              <span>{editorGuardrails.templateDramaBatch}</span>
            </Button>
          </div>

          <div className="otv-editor-card-actions nodrag">
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-testid="open-video-editor-btn"
              title={isRunning ? (isZh ? '当前正在合成中，可进入查看进度' : 'Stitching in progress') : undefined}
              icon={<RiTimelineView size={13} aria-hidden="true" />}
              onClick={handleOpenWorkbench}
            >
              <span>{isZh ? '打开剪辑工作台' : 'Open Video Editor'}</span>
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={isRunning || checkingSources}
              disabled={isRunning || checkingSources || !hasRenderableClips}
              aria-busy={isRunning || checkingSources || undefined}
              title={
                isRunning
                  ? isZh
                    ? '正在合成成片…'
                    : 'Stitching video…'
                  : hasRenderableClips
                    ? undefined
                    : blockedReason
              }
              icon={isRunning || checkingSources ? undefined : <RiMovie2Line size={12} aria-hidden="true" />}
              onClick={handleStitch}
            >
              <span>
                {isRunning
                  ? isZh
                    ? '合成中…'
                    : 'Stitching…'
                  : isZh
                    ? '快速合成'
                    : 'Quick Stitch'}
              </span>
            </Button>
          </div>
        </div>
      )}
    </NodeFrame>
  );
};
