import React, { useMemo, useState } from 'react';
import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiInformationLine from 'open-design-ui/icons/information-line';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Slider } from 'open-design-ui/slider';
import { getModelPresentation } from '@shared/model-presentation';
import type { AspectRatio, CanvasNode, ModelDescriptor, NodeTake } from '@shared/types';
import { useI18n } from '@/store/useI18n';
import type { AspectRatioMismatch, AspectRatioSource } from './canvasGuardrails';
import { RatioGlyph } from './RatioGlyph';

const IMAGE_RATIO_ORDER: ReadonlyArray<string> = [
  '1:1',
  '9:16',
  '16:9',
  '3:4',
  '4:3',
  '3:2',
  '2:3',
  '21:9',
  'auto',
];

const VIDEO_RATIO_ORDER: ReadonlyArray<string> = [
  'auto',
  '21:9',
  '16:9',
  '9:16',
  '4:3',
  '1:1',
  '3:4',
];

function buildRatioChoices(allowed: string[], preferredOrder: ReadonlyArray<string>): string[] {
  const unique = Array.from(new Set(allowed));
  const ordered = preferredOrder.filter((r) => unique.includes(r));
  const rest = unique.filter((r) => !preferredOrder.includes(r));
  return [...ordered, ...rest];
}

function durationTicks(allowed: number[]): number[] {
  if (allowed.length <= 5) return allowed;
  const min = allowed[0]!;
  const max = allowed[allowed.length - 1]!;
  const step = max - min > 20 ? 10 : 5;
  const ticks = [min];
  for (const val of allowed) {
    if (val > min && val < max && val % step === 0 && val - ticks[ticks.length - 1]! >= 3 && max - val >= 3) {
      ticks.push(val);
    }
  }
  ticks.push(max);
  return ticks;
}

interface SharedSpecProps {
  isZh: boolean;
  node: CanvasNode;
  effectiveModel?: ModelDescriptor;
  takes: NodeTake[];
  currentTake: number;
  cost?: number;
  isRunning: boolean;
  onSelectTake: (index: number) => void;
  allowedAspectRatios: string[];
  aspectLock?: { reason?: string; hint: string } | null;
  effectiveAspectRatio?: AspectRatio;
  aspectSource?: AspectRatioSource;
  canvasTargetAspect?: AspectRatio;
  aspectMismatch?: AspectRatioMismatch | null;
  allowedResolutions: string[];
  scaleOptions?: number[] | null;
  invalidUpscale: boolean;
  upscaleWarning?: string;
  upscaler?: ModelDescriptor;
  takeSpecsContent?: React.ReactNode;
  onUpdateNode: (patch: Partial<CanvasNode['data']>) => void;
  onSelectAspectRatio: (ar: AspectRatio) => void;
}

export interface VideoSpecPopoverProps extends SharedSpecProps {
  allowedDurations: number[];
}

export const VideoSpecPopoverContent: React.FC<VideoSpecPopoverProps> = ({
  isZh,
  node,
  effectiveModel,
  takes,
  currentTake,
  cost,
  isRunning,
  onSelectTake,
  allowedAspectRatios,
  aspectLock,
  effectiveAspectRatio,
  aspectSource,
  canvasTargetAspect,
  aspectMismatch,
  allowedResolutions,
  scaleOptions,
  invalidUpscale,
  upscaleWarning,
  upscaler,
  takeSpecsContent,
  allowedDurations,
  onUpdateNode,
  onSelectAspectRatio,
}) => {
  const { canvasAudit } = useI18n();
  const [durPreview, setDurPreview] = useState<number | null>(null);
  const selectedAspect = effectiveAspectRatio ?? node.data.aspectRatio ?? 'auto';
  const canMatchCanvasRatio =
    aspectSource === 'node' &&
    selectedAspect !== 'auto' &&
    Boolean(canvasTargetAspect) &&
    canvasTargetAspect !== selectedAspect &&
    allowedAspectRatios.includes(canvasTargetAspect!);
  const ratioChoices = useMemo(
    () => buildRatioChoices(allowedAspectRatios, VIDEO_RATIO_ORDER),
    [allowedAspectRatios],
  );
  const resChoices = (scaleOptions ?? allowedResolutions) as Array<string | number>;
  const currentRes = (node.data.resolution ?? upscaler?.capabilities?.defaultResolution ?? allowedResolutions[0] ?? '720p')
    .trim()
    .toLowerCase();
  const minDur = allowedDurations[0] ?? 5;
  const maxDur = allowedDurations[allowedDurations.length - 1] ?? 10;
  const activeDur = durPreview ?? node.data.durationSec ?? effectiveModel?.capabilities?.defaultDuration ?? minDur;
  const isContiguousRange =
    allowedDurations.length > 8 &&
    allowedDurations.every((val, idx) => idx === 0 || val === allowedDurations[idx - 1]! + 1);
  const ticks = useMemo(() => durationTicks(allowedDurations), [allowedDurations]);

  const audioCap = effectiveModel ? getModelPresentation(effectiveModel).audioCapability : 'toggle';
  const effectiveAudioOn = audioCap === 'always-on' ? true : audioCap === 'unsupported' ? false : Boolean(node.data.generateAudio);
  const batchCount = Math.max(1, Math.min(4, Math.round(node.data.batchCount ?? 1)));

  return (
    <div className="otv-spec-panel">
      {takes.length > 1 && (
        <div className="otv-spec-inline-row">
          <span className="otv-spec-label">{isZh ? '生成版本' : 'Takes'}</span>
          <div className="otv-node-takes">
            {takes.map((take, index) => (
              <Button
                key={take.id}
                type="button"
                variant="plain"
                className={cn('otv-chip', currentTake === index && 'active')}
                aria-pressed={currentTake === index}
                disabled={isRunning}
                onClick={() => onSelectTake(index)}
              >
                v{index + 1}
              </Button>
            ))}
          </div>
        </div>
      )}

      {aspectMismatch && (
        <div
          className="otv-spec-mismatch-notice"
          role="status"
          data-testid="dock-aspect-mismatch-notice"
        >
          <RiAlertLine size={13} aria-hidden="true" />
          <span>
            {canvasAudit.aspectMismatchNotice(
              aspectMismatch.actual,
              aspectMismatch.expected,
              aspectMismatch.width,
              aspectMismatch.height,
            )}
          </span>
        </div>
      )}

      {takeSpecsContent}

      {cost != null && cost > 0 && (
        <div className="otv-spec-inline-row">
          <span className="otv-spec-label">{isZh ? '当前版本费用' : 'Current take cost'}</span>
          <span className="otv-spec-value">${cost.toFixed(4)}</span>
        </div>
      )}

      {!upscaler && (
        <div className="otv-spec-section">
          <div className="otv-spec-label-row">
            <span className="otv-spec-label">{isZh ? '比例' : 'Aspect Ratio'}</span>
            {!aspectLock && aspectSource === 'canvas' && (
              <span className="otv-spec-hint" data-testid="dock-aspect-inherited-hint">
                {canvasAudit.inheritedFromCanvas}
              </span>
            )}
            {!aspectLock && canMatchCanvasRatio && canvasTargetAspect && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="otv-spec-sync-ratio-btn"
                data-testid="dock-match-canvas-ratio-btn"
                onClick={() => onSelectAspectRatio(canvasTargetAspect)}
              >
                {canvasAudit.matchCanvasRatio(canvasTargetAspect)}
              </Button>
            )}
          </div>
          {aspectLock ? (
            <div className="otv-spec-note">{aspectLock.hint}</div>
          ) : (
            <div className="otv-ratio-grid">
              {ratioChoices.map((ar) => {
                const active = selectedAspect === ar;
                return (
                  <Button
                    key={ar}
                    type="button"
                    variant="plain"
                    className={cn('otv-chip otv-ratio-tile', active && 'active')}
                    data-active={active ? 'true' : undefined}
                    onClick={() => onSelectAspectRatio(ar as AspectRatio)}
                  >
                    <RatioGlyph ratio={ar} size={14} />
                    <span>{ar === 'auto' ? (isZh ? '自适应' : 'Auto') : ar}</span>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {invalidUpscale && <div className="otv-spec-note">{upscaleWarning}</div>}
      {resChoices.length > 0 && (
        <div className="otv-spec-section">
          <div className="otv-spec-label">
            {scaleOptions ? (isZh ? '放大倍率' : 'Scale') : isZh ? '清晰度' : 'Resolution'}
          </div>
          <div className="otv-seg-row">
            {resChoices.map((res) => {
              const active =
                typeof res === 'number'
                  ? !invalidUpscale && (node.data.outscale ?? 2) === res
                  : currentRes === res.toLowerCase();
              return (
                <Button
                  key={String(res)}
                  type="button"
                  variant="plain"
                  className={cn('otv-chip otv-seg-btn', active && 'active')}
                  data-active={active ? 'true' : undefined}
                  onClick={() =>
                    onUpdateNode(
                      typeof res === 'number'
                        ? { outscale: res, resolution: undefined }
                        : { resolution: res },
                    )
                  }
                >
                  {typeof res === 'number' ? `${res}×` : res.toUpperCase()}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {!upscaler && (
        <>
          <div className="otv-spec-section">
            <div className="otv-spec-label-row">
              <span className="otv-spec-label">{isZh ? '视频时长' : 'Duration'}</span>
              <span className="otv-spec-readout">{activeDur}s</span>
            </div>
            {isContiguousRange ? (
              <div className="otv-duration-slider-wrap">
                <Slider
                  label={isZh ? '视频时长' : 'Duration'}
                  min={minDur}
                  max={maxDur}
                  step={1}
                  value={Math.min(maxDur, Math.max(minDur, activeDur))}
                  onPreview={setDurPreview}
                  onCommit={(val) => {
                    setDurPreview(null);
                    onUpdateNode({ durationSec: val });
                  }}
                />
                <div className="otv-duration-ticks">
                  {ticks.map((tick) => (
                    <Button
                      key={tick}
                      type="button"
                      variant="plain"
                      className={cn('otv-chip otv-duration-tick-btn', activeDur === tick && 'active')}
                      data-active={activeDur === tick ? 'true' : undefined}
                      onClick={() => {
                        setDurPreview(null);
                        onUpdateNode({ durationSec: tick });
                      }}
                    >
                      {tick}s
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="otv-seg-row">
                {allowedDurations.map((sec) => (
                  <Button
                    key={sec}
                    type="button"
                    variant="plain"
                    className={cn('otv-chip otv-seg-btn', activeDur === sec && 'active')}
                    data-active={activeDur === sec ? 'true' : undefined}
                    onClick={() => onUpdateNode({ durationSec: sec })}
                  >
                    {sec}s
                  </Button>
                ))}
              </div>
            )}
          </div>

          <div className="otv-spec-section">
            <div className="otv-spec-label-row">
              <span className="otv-spec-label otv-spec-label-with-info">
                <span>{isZh ? '生成音频' : 'Generate Audio'}</span>
                <span
                  className="otv-spec-info-icon"
                  title={
                    audioCap === 'always-on'
                      ? isZh
                        ? '当前模型默认生成内置同步音频'
                        : 'This model always generates synchronized native audio'
                      : audioCap === 'unsupported'
                        ? isZh
                          ? '当前模型暂不支持原生音频生成'
                          : 'This model does not support native audio output'
                        : isZh
                          ? '开启后将同步生成与画面匹配的环境声效或对白'
                          : 'Generate synchronized ambient audio & speech with video'
                  }
                >
                  <RiInformationLine size={12} aria-hidden="true" />
                </span>
              </span>
            </div>
            <div className="otv-seg-row">
              <Button
                type="button"
                variant="plain"
                className="otv-seg-btn"
                disabled={audioCap === 'unsupported'}
                data-active={effectiveAudioOn ? 'true' : undefined}
                onClick={() => {
                  if (audioCap === 'toggle') onUpdateNode({ generateAudio: true });
                }}
              >
                {isZh ? '开启' : 'On'}
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-seg-btn"
                disabled={audioCap === 'always-on'}
                data-active={!effectiveAudioOn ? 'true' : undefined}
                onClick={() => {
                  if (audioCap === 'toggle') onUpdateNode({ generateAudio: false });
                }}
              >
                {isZh ? '关闭' : 'Off'}
              </Button>
            </div>
          </div>

          <div className="otv-spec-section">
            <div className="otv-spec-label">{isZh ? '生成数量' : 'Batch Count'}</div>
            <div className="otv-seg-row">
              {[1, 2, 4].map((count) => (
                <Button
                  key={count}
                  type="button"
                  variant="plain"
                  className="otv-seg-btn"
                  data-active={batchCount === count ? 'true' : undefined}
                  onClick={() => onUpdateNode({ batchCount: count })}
                >
                  {isZh ? `${count}个` : `${count}`}
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export const ImageSpecPopoverContent: React.FC<SharedSpecProps> = ({
  isZh,
  node,
  effectiveModel,
  takes,
  currentTake,
  cost,
  isRunning,
  onSelectTake,
  allowedAspectRatios,
  aspectLock,
  effectiveAspectRatio,
  aspectSource,
  canvasTargetAspect,
  aspectMismatch,
  allowedResolutions,
  scaleOptions,
  invalidUpscale,
  upscaleWarning,
  upscaler,
  takeSpecsContent,
  onUpdateNode,
  onSelectAspectRatio,
}) => {
  const { canvasAudit } = useI18n();
  const ratioChoices = useMemo(
    () => buildRatioChoices(allowedAspectRatios, IMAGE_RATIO_ORDER),
    [allowedAspectRatios],
  );
  const selectedAspect = effectiveAspectRatio ?? node.data.aspectRatio ?? '16:9';
  const canMatchCanvasRatio =
    aspectSource === 'node' &&
    selectedAspect !== 'auto' &&
    Boolean(canvasTargetAspect) &&
    canvasTargetAspect !== selectedAspect &&
    allowedAspectRatios.includes(canvasTargetAspect!);
  const resChoices = (scaleOptions ?? allowedResolutions) as Array<string | number>;
  const currentRes = (node.data.resolution ?? upscaler?.capabilities?.defaultResolution ?? allowedResolutions[0] ?? '2K')
    .trim()
    .toLowerCase();
  const bgValue = node.data.imageBackground ?? 'auto';
  const batchCount = Math.max(1, Math.min(4, Math.round(node.data.batchCount ?? 1)));
  const supportsNativeAlpha = effectiveModel
    ? getModelPresentation(effectiveModel).supportsTransparentBg
    : false;

  return (
    <div className="otv-spec-panel">
      {takes.length > 1 && (
        <div className="otv-spec-inline-row">
          <span className="otv-spec-label">{isZh ? '生成版本' : 'Takes'}</span>
          <div className="otv-node-takes">
            {takes.map((take, index) => (
              <Button
                key={take.id}
                type="button"
                variant="plain"
                className={cn('otv-chip', currentTake === index && 'active')}
                aria-pressed={currentTake === index}
                disabled={isRunning}
                onClick={() => onSelectTake(index)}
              >
                v{index + 1}
              </Button>
            ))}
          </div>
        </div>
      )}

      {aspectMismatch && (
        <div
          className="otv-spec-mismatch-notice"
          role="status"
          data-testid="dock-aspect-mismatch-notice"
        >
          <RiAlertLine size={13} aria-hidden="true" />
          <span>
            {canvasAudit.aspectMismatchNotice(
              aspectMismatch.actual,
              aspectMismatch.expected,
              aspectMismatch.width,
              aspectMismatch.height,
            )}
          </span>
        </div>
      )}

      {takeSpecsContent}

      {cost != null && cost > 0 && (
        <div className="otv-spec-inline-row">
          <span className="otv-spec-label">{isZh ? '当前版本费用' : 'Current take cost'}</span>
          <span className="otv-spec-value">${cost.toFixed(4)}</span>
        </div>
      )}

      {invalidUpscale && <div className="otv-spec-note">{upscaleWarning}</div>}
      {resChoices.length > 0 && (
        <div className="otv-spec-section">
          <div className="otv-spec-label">
            {scaleOptions ? (isZh ? '放大倍率' : 'Scale') : isZh ? '分辨率' : 'Resolution'}
          </div>
          <div className="otv-seg-row">
            {resChoices.map((res) => {
              const active =
                typeof res === 'number'
                  ? !invalidUpscale && (node.data.outscale ?? 2) === res
                  : currentRes === res.toLowerCase();
              return (
                <Button
                  key={String(res)}
                  type="button"
                  variant="plain"
                  className={cn('otv-chip otv-seg-btn', active && 'active')}
                  data-active={active ? 'true' : undefined}
                  onClick={() =>
                    onUpdateNode(
                      typeof res === 'number'
                        ? { outscale: res, resolution: undefined }
                        : { resolution: res },
                    )
                  }
                >
                  {typeof res === 'number' ? `${res}×` : res.toUpperCase()}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {!upscaler && (
        <>
          <div className="otv-spec-section">
            <div className="otv-spec-label-row">
              <span className="otv-spec-label">{isZh ? '比例' : 'Aspect Ratio'}</span>
              {!aspectLock && aspectSource === 'canvas' && (
                <span className="otv-spec-hint" data-testid="dock-aspect-inherited-hint">
                  {canvasAudit.inheritedFromCanvas}
                </span>
              )}
              {!aspectLock && canMatchCanvasRatio && canvasTargetAspect && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="otv-spec-sync-ratio-btn"
                  data-testid="dock-match-canvas-ratio-btn"
                  onClick={() => onSelectAspectRatio(canvasTargetAspect)}
                >
                  {canvasAudit.matchCanvasRatio(canvasTargetAspect)}
                </Button>
              )}
            </div>
            {aspectLock ? (
              <div className="otv-spec-note">{aspectLock.hint}</div>
            ) : (
              <div className="otv-ratio-grid">
                {ratioChoices.map((ar) => {
                  const active = selectedAspect === ar;
                  return (
                    <Button
                      key={ar}
                      type="button"
                      variant="plain"
                      className={cn('otv-chip otv-ratio-tile', active && 'active')}
                      data-active={active ? 'true' : undefined}
                      onClick={() => onSelectAspectRatio(ar as AspectRatio)}
                    >
                      <RatioGlyph ratio={ar} size={14} />
                      <span>{ar === 'auto' ? (isZh ? '自适应' : 'Auto') : ar}</span>
                    </Button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="otv-spec-section">
            <div className="otv-spec-label-row">
              <span className="otv-spec-label">{isZh ? '背景' : 'Background'}</span>
              {!supportsNativeAlpha && bgValue === 'transparent' && (
                <span className="otv-spec-hint">
                  {isZh ? '将通过提示词约束背景' : 'Applied via prompt'}
                </span>
              )}
            </div>
            <div className="otv-seg-row">
              {(
                [
                  { id: 'auto', zh: '自动', en: 'Auto' },
                  { id: 'opaque', zh: '保留背景', en: 'Keep BG' },
                  { id: 'transparent', zh: '透明背景', en: 'Transparent' },
                ] as const
              ).map((bg) => (
                <Button
                  key={bg.id}
                  type="button"
                  variant="plain"
                  className="otv-seg-btn"
                  data-active={bgValue === bg.id ? 'true' : undefined}
                  onClick={() => onUpdateNode({ imageBackground: bg.id })}
                >
                  {isZh ? bg.zh : bg.en}
                </Button>
              ))}
            </div>
          </div>

          <div className="otv-spec-section">
            <div className="otv-spec-label">{isZh ? '生成数量' : 'Batch Count'}</div>
            <div className="otv-seg-row">
              {[1, 2, 4].map((count) => (
                <Button
                  key={count}
                  type="button"
                  variant="plain"
                  className="otv-seg-btn"
                  data-active={batchCount === count ? 'true' : undefined}
                  onClick={() => onUpdateNode({ batchCount: count })}
                >
                  {isZh ? `${count}张` : `${count}`}
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
