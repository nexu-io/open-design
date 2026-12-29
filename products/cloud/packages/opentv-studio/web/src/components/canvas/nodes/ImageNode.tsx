import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import { Button } from 'open-design-ui/button';
import { normalizeImageMode } from '@shared/node-validation';
import type { CanvasNodeData } from '@shared/types';
import { GenerationModeIcon } from '../GenerationModeIcon';
import { resolveNodeModeSwitchPatch } from '@/components/canvas/nodeModeSelection';
import {
  detectAspectRatioMismatch,
  resolveCanvasTargetAspectRatio,
  resolveEffectiveNodeAspectRatio,
} from '@/components/canvas/canvasGuardrails';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';
import {
  formatShortModelName,
  getEmptyMediaNodeLayout,
  openMediaLightbox,
  resolveMediaStageLayout,
} from '@/utils/nodeVisuals';
import { useMediaPreviewUrl } from './RecoverableMedia';
import { getCachedImageDimensions, setCachedImageDimensions } from './mediaReadyCache';
import { NodeFrame } from './NodeFrame';
import { activeVisualTake, measuredSpecs } from '@/utils/takeSpecs';

export const ImageNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const nodeData = data as CanvasNodeData;
  const locale = useAppStore((s) => s.locale);
  const { canvasAudit } = useI18n();
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvas = useAppStore((s) => s.getActiveCanvas());
  const projectAspectRatio = useAppStore((s) => s.getActiveProject()?.aspectRatio);
  const models = useAppStore((s) => s.models);
  const providers = useAppStore((s) => s.providers);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const defaultModels = useAppStore((s) => s.userSettings.defaultModels);
  const updateNode = useAppStore((s) => s.updateNode);
  const selectNode = useAppStore((s) => s.selectNode);
  const isZh = locale === 'zh-CN';

  const imgRef = useRef<HTMLImageElement | null>(null);
  const take = activeVisualTake(nodeData);
  const output = nodeData.outputAssets?.[0];
  const { url: imgUrl, retryPreview } = useMediaPreviewUrl(activeProjectId, id, nodeData);
  const [naturalDims, setNaturalDims] = useState<{ url: string; width: number; height: number; scaled: boolean } | null>(
    () => {
      const cached = getCachedImageDimensions(imgUrl);
      return cached ? { url: imgUrl, ...cached } : null;
    },
  );
  const eyebrowRight =
    output?.width && output?.height ? `${output.width} × ${output.height}` : undefined;

  const syncNaturalDimensions = useCallback((el: HTMLImageElement | null, url: string) => {
    if (!el || !url) return;
    if (el.dataset.thumbnail && output?.width && output.height) return;
    const width = el.naturalWidth;
    const height = el.naturalHeight;
    if (width > 0 && height > 0) {
      const scaled = !!el.dataset.thumbnail;
      setCachedImageDimensions(url, { width, height, scaled });
      setNaturalDims((prev) =>
        prev && prev.url === url && prev.width === width && prev.height === height
          ? prev
          : { url, width, height, scaled },
      );
    }
  }, [output?.width, output?.height]);

  useLayoutEffect(() => {
    const el = imgRef.current;
    if (el && imgUrl && el.complete) {
      syncNaturalDimensions(el, imgUrl);
    }
  }, [imgUrl, syncNaturalDimensions]);

  const activeNatural = naturalDims?.url === imgUrl ? naturalDims : getCachedImageDimensions(imgUrl);
  const canvasTargetAspect = resolveCanvasTargetAspectRatio(activeCanvas, projectAspectRatio);
  const effectiveAspect = resolveEffectiveNodeAspectRatio(
    nodeData,
    canvasTargetAspect,
    projectAspectRatio,
  );
  const actualWidth = output?.width ?? activeNatural?.width;
  const actualHeight = output?.height ?? activeNatural?.height;
  const aspectMismatch = imgUrl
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
  const { width, cssAspect, mediaWidth, mediaHeight } = imgUrl
    ? resolveMediaStageLayout({
        aspectRatio: take?.aspectRatio ?? nodeData.aspectRatio,
        asset: output,
        natural: activeNatural,
      })
    : getEmptyMediaNodeLayout('image');
  const previewSubtitle = [
    formatShortModelName(take?.modelId, models),
    activeNatural?.scaled ? measuredSpecs('image', isZh) : measuredSpecs('image', isZh, mediaWidth, mediaHeight),
  ]
    .filter(Boolean)
    .join(' · ');

  const preview = () => {
    openMediaLightbox({ kind: 'image', url: imgUrl, title: nodeData.label, subtitle: previewSubtitle });
  };

  const applyQuickMode = (mode: 'image-to-image' | 'upscale') => {
    const patch = resolveNodeModeSwitchPatch({
      nodeType: 'image',
      nodeData,
      modeId: mode,
      models,
      providers,
      accountStatus,
      defaultModels,
    });
    updateNode(id, patch);
    selectNode(id);
  };

  const quickTryItems: Array<{
    mode: 'image-to-image' | 'upscale';
    label: string;
  }> = [
    {
      mode: 'image-to-image',
      label: isZh ? '图生图' : 'Image-to-Image',
    },
    {
      mode: 'upscale',
      label: isZh ? '图片高清放大' : 'HD Image Upscale',
    },
  ];
  const activeImageMode = nodeData.mode ? normalizeImageMode(nodeData.mode) : '';

  return (
    <NodeFrame
      id={id}
      nodeType="image"
      retryPreview={retryPreview}
      data={nodeData}
      selected={selected}
      onPreview={imgUrl ? preview : undefined}
      mediaFrameless
      widthOverride={width}
      eyebrowRight={aspectMismatch ? undefined : eyebrowRight}
      eyebrowAlert={eyebrowAlert}
      layoutSignature={`${width}:${cssAspect}`}
    >
      {imgUrl ? (
        <div
          className="otv-media-stage"
          style={{ aspectRatio: cssAspect }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            preview();
          }}
        >
          <MediaThumbnail
            key={imgUrl}
            ref={imgRef}
            src={imgUrl}
            alt={nodeData.label}
            loading="eager"
            draggable={false}
            onLoad={(e) => syncNaturalDimensions(e.currentTarget, imgUrl)}
          />
        </div>
      ) : (
        <div className="otv-media-empty otv-media-empty-rich" style={{ aspectRatio: cssAspect }}>
          <div className="otv-empty-stage-center">
            <span className="otv-empty-stage-glyph" aria-hidden="true">
              <RiImageLine size={50} />
            </span>
          </div>

          <div className="otv-empty-try-section nodrag">
            <span className="otv-empty-try-kicker">{isZh ? '尝试：' : 'Try:'}</span>
            <div className="otv-empty-try-list">
              {quickTryItems.map((item) => (
                <Button
                  key={item.mode}
                  type="button"
                  variant="plain"
                  size="xs"
                  className="otv-empty-try-row"
                  data-active={activeImageMode === item.mode ? 'true' : 'false'}
                  onClick={(e) => {
                    e.stopPropagation();
                    applyQuickMode(item.mode);
                  }}
                >
                  <GenerationModeIcon mode={item.mode} />
                  <span className="otv-empty-try-label">{item.label}</span>
                  <RiArrowRightSLine size={12} className="otv-empty-try-arrow" aria-hidden="true" />
                </Button>
              ))}
            </div>
          </div>
        </div>
      )}
    </NodeFrame>
  );
};
