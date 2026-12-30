import { cloudNodeBusy, isCloud } from '@/api/cloud';
import { FrameInput, FrameConflict, useRunInput } from './RunInput';
import { connectedSources, timelineSources } from '@shared/stitch-sources';
import { countReconciledEditorSubtitles, reconcileSavedEditorTimeline } from '../workbenches/videoeditor/timelineUtils';
import { timelineStitchOptions } from '../workbenches/videoeditor/timelinePreflight';
import { connectedStitchHint, StitchNotice } from '../common/StitchNotice';
import { MediaThumbnail } from '@/components/common/MediaThumbnail';
import { use } from 'react';
import { PortalContainer } from '../../productRoot';
import { isArkVideoModel } from '@shared/compatible-provider';
import { useNodeRunAvailability } from './useMissingAccountModel';
import {
  resolveMappedOpenDesignModel,
  shouldShowCatalogErrorNotice,
} from './nodeModelAvailability';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { animateSpinner } from '@/utils/animateSpinner';
import {
  formatTextNodeTakeButtonLabel,
  resolveNodeDockControlVisibility,
} from '@/utils/nodeParamVisibility';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiAiGenerate3dLine from 'open-design-ui/icons/ai-generate-3d-line';
import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiAtLine from 'open-design-ui/icons/at-line';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCodeSSlashLine from 'open-design-ui/icons/code-s-slash-line';
import RiCollapseDiagonalLine from 'open-design-ui/icons/collapse-diagonal-line';
import RiCrosshair2Line from 'open-design-ui/icons/crosshair-2-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiExpandDiagonalLine from 'open-design-ui/icons/expand-diagonal-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFlashlightLine from 'open-design-ui/icons/flashlight-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLandscapeLine from 'open-design-ui/icons/landscape-line';
import RiLink from 'open-design-ui/icons/link';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiLockLine from 'open-design-ui/icons/lock-line';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiMagicLine from 'open-design-ui/icons/magic-line';
import RiMoreLine from 'open-design-ui/icons/more-line';
import RiMovie2Line from 'open-design-ui/icons/movie-2-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiPulseLine from 'open-design-ui/icons/pulse-line';
import RiPushpinLine from 'open-design-ui/icons/pushpin-line';
import RiResetLeftLine from 'open-design-ui/icons/reset-left-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiSunLine from 'open-design-ui/icons/sun-line';
import RiTextSnippet from 'open-design-ui/icons/text-snippet';
import RiTimelineView from 'open-design-ui/icons/timeline-view';
import RiTimeLine from 'open-design-ui/icons/time-line';
import RiTranslate2 from 'open-design-ui/icons/translate-2';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import RiUserAddLine from 'open-design-ui/icons/user-add-line';
import RiVidicon2Line from 'open-design-ui/icons/vidicon-2-line';
import RiVolumeMuteLine from 'open-design-ui/icons/volume-mute-line';
import RiVolumeUpLine from 'open-design-ui/icons/volume-up-line';
import { DirectorChairIcon } from '@/components/common/ToolIcons';
import { GenerationModeIcon, type GenerationMode } from './GenerationModeIcon';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { cn } from 'open-design-ui/cn';
import { Input } from 'open-design-ui/input';
import { InputNumber } from 'open-design-ui/input-number';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import {
  getMaterialPresetAllSnippets,
  getMaterialPresetPromptSnippet,
  MATERIAL_CATEGORY_TABS,
  OFFICIAL_MATERIAL_PRESETS,
} from '@shared/material-presets';
import { findImageScenario, type ImageScenarioPreset } from '@shared/image-scenarios';
import { getModelPresentation } from '@shared/model-presentation';
import {
  appendPresetPromptSnippet,
  clearNodeStylePresets,
  countSelectedPresets,
  getAllSelectedPresetIds,
  getCategoryPresetCounts,
  getCategoryPresetIds,
  isPresetSelectedInNode,
  removePresetPromptSnippet,
  toggleNodeStylePreset,
} from '@shared/node-presets';
import {
  atlasUpscalerForNode,
  getCostSavingsBadge,
  validUpscaleSpec,
} from '@shared/model-presets';
import {
  audioEditorPrompt,
  audioGenerationPrompt,
  connectedImageAssets,
  normalizeAudioMode,
  normalizeImageMode,
  normalizeVideoMode,
  resolveCanvasVideoMode,
  validateCanvasNodeInputs,
  validateCanvasNodeMediaHealth,
} from '@shared/node-validation';
import {
  canonicalizeVideoMode,
  findSpeechVoiceMetadata,
  getAllowedAspectRatios,
  getAllowedDurations,
  getAllowedResolutions,
  isModelAvailable,
  modelMatchesMediaMode,
  reconcileNodeParamsForModel,
  speechVoiceState,
  speechVoiceLabel,
} from '@shared/model-capabilities';
import {
  computeVisiblePromptLength,
  formatFallbackMentionLabel,
  formatSlotLabel,
  type PromptMentionKind,
  type PromptMentionRef,
} from '@shared/prompt-mentions';
import type {
  AspectRatio,
  AssetItem,
  AssetRef,
  CanvasNode,
  MaterialCategory,
  MaterialPreset,
  ModelDescriptor,
  ModelModality,
  Stage3DState,
} from '@shared/types';
import { buildLocalCodingAgentModels } from '@shared/local-agent-models';
import { api } from '@/api/client';
import { modelKey, nodeModelId } from '../../platform/models';
import { useAgentTextModels } from '../../store/useAgentTextModels';
import { canvasKey, planLabel, selectAudioNodeModel, showPricing, useAppStore } from '@/store/useAppStore';
import {
  buildModeSwitchAutoModelToast,
  countNodeMediaInputs,
  findCurrentModelForNode,
  getGenerationModeLabel,
  isModelReadyForCurrentAccount,
  isStrictVideoTaskMode,
  modelSupportsMode,
  resolveNodeModeSwitchPatch,
  resolveVideoModelSelectionPlan,
} from './nodeModeSelection';
import { useI18n } from '@/store/useI18n';
import { createStageActor, resolveStageActors, STAGE_ACTOR_LIMIT } from '@/utils/stage3dActors';
import { queueCopy } from '@/i18n/video-orders';
import { hasConfiguredByokProvider, isPaidMultimodalPlan } from '@/utils/monetization';
import { buildWorkspacePath } from '@/router/paths';
import { isHostChromeMode } from '@/utils/hostChrome';
import { formatShortModelName } from '@/utils/nodeVisuals';
import { activeVisualTake, measuredSpecs, outputDuration, requestSpecs } from '@/utils/takeSpecs';
import { normalizeTrackingModelId, resolveTrackingBillingRoute } from '@shared/tracking-config';
import { createTrackingEntryId, trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';
import { ModelAvatar } from '../common/BrandIcons';
import { MaterialVisualPreview } from '../common/MaterialVisualPreview';
import { DockPresetsPopoverContent } from './DockPresetsPopover';
import { LazyStyle } from '../common/LazyStyle';
import dockSemanticsCss from './dock-semantics.css?inline';
import { DockImageScenarioPopover } from './DockImageScenarioPopover';
import {
  DockModelPickerContent,
  type IncompatibleModelEntry,
} from './DockModelPickerContent';
import { ImageSpecPopoverContent, VideoSpecPopoverContent } from './DockSpecControls';
import {
  detectAspectRatioMismatch,
  resolveCanvasTargetAspectRatio,
  resolveEffectiveNodeAspectRatio,
} from './canvasGuardrails';
import { DockPortraitHint } from './DockPortraitHint';
import { RatioGlyph } from './RatioGlyph';
import { useDockCostLabel } from './useDockCostLabel';
import {
  computeDockPopoverLayout,
  type DockPopoverAlign,
  type DockPopoverLayoutResult,
} from './dockPopoverPosition';
import { isEditorNodeStitching } from './nodes/editorStitchState';
import {
  PromptMentionEditor,
  type PromptMentionEditorHandle,
} from './PromptMentionEditor';

type PresetShortcut = 'strip' | 'pinned' | 'more';

type DockPopover =
  | null
  | { kind: 'add-ref' }
  | { kind: 'presets'; source: 'library'; tab: MaterialCategory | 'quick' }
  | { kind: 'presets'; source: PresetShortcut; tab: MaterialCategory }
  | { kind: 'top-more' }
  | { kind: 'more' }
  | { kind: 'models' }
  | { kind: 'modes' }
  | { kind: 'params' }
  | { kind: 'image-scenarios' }
  | { kind: 'at-ref' };

type DockPopoverKind = NonNullable<DockPopover>['kind'];

const POPOVER_ALIGN: Record<DockPopoverKind, DockPopoverAlign> = {
  'add-ref': 'start',
  presets: 'start',
  'top-more': 'start',
  'at-ref': 'end',
  more: 'end',
  models: 'start',
  modes: 'start',
  params: 'start',
  'image-scenarios': 'start',
};

const TOP_ROW_POPOVERS = new Set<DockPopoverKind>(['add-ref', 'presets', 'top-more', 'at-ref', 'more']);

function getCanvasElements(dock: HTMLElement | null) {
  const stage = dock?.closest('.otv-flow-wrap');
  const bottomBar = stage?.querySelector('.otv-canvas-bottom-bar');
  const actions = dock?.dataset.nodeId
    ? stage?.querySelector(`.otv-node-actions[data-id="${CSS.escape(dock.dataset.nodeId)}"]`)
    : null;
  return { stage, bottomBar, actions };
}

interface DockPopoverPortalProps {
  kind: DockPopoverKind;
  triggerRefs: React.RefObject<Partial<Record<DockPopoverKind, HTMLElement | null>>>;
  dockRef: React.RefObject<HTMLDivElement | null>;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  anchorStyle?: React.CSSProperties;
  repositionKey?: string;
  className?: string;
  dataTestId: string;
  children: React.ReactNode;
}

const DockPopoverPortal: React.FC<DockPopoverPortalProps> = ({
  kind,
  triggerRefs,
  dockRef,
  popoverRef,
  anchorStyle,
  repositionKey,
  className,
  dataTestId,
  children,
}) => {
  const localRef = useRef<HTMLDivElement | null>(null);
  const placementRef = useRef<'top' | 'bottom' | undefined>(undefined);
  const [layout, setLayout] = useState<DockPopoverLayoutResult | null>(null);

  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      const prev = localRef.current;
      localRef.current = el;
      if (el) {
        popoverRef.current = el;
      } else if (popoverRef.current === prev) {
        popoverRef.current = null;
      }
    },
    [popoverRef],
  );

  const updateLayout = useCallback(() => {
    const triggerEl = triggerRefs.current[kind] ?? null;
    const popEl = localRef.current;
    if (!triggerEl || !popEl) return;

    const rawTriggerRect = triggerEl.getBoundingClientRect();
    const dockRect = dockRef.current?.getBoundingClientRect();
    // Top-row triggers sit directly above the prompt editor; when a top-row popover
    // flips downward, anchor it below the dock frame so it never covers the prompt editor.
    const triggerRect =
      TOP_ROW_POPOVERS.has(kind) && dockRect && dockRect.bottom > rawTriggerRect.bottom
        ? {
            top: rawTriggerRect.top,
            bottom: dockRect.bottom,
            left: rawTriggerRect.left,
            right: rawTriggerRect.right,
            width: rawTriggerRect.width,
            height: dockRect.bottom - rawTriggerRect.top,
          }
        : rawTriggerRect;
    const borderY = Math.max(0, popEl.offsetHeight - popEl.clientHeight);
    const naturalWidth = Math.max(popEl.offsetWidth, 160);
    const naturalHeight = Math.max(popEl.scrollHeight + borderY, popEl.offsetHeight, 48);
    const { stage, bottomBar, actions } = getCanvasElements(dockRef.current);
    const canvas = stage?.getBoundingClientRect();
    const bar = bottomBar?.getBoundingClientRect();

    const next = computeDockPopoverLayout({
      triggerRect,
      popoverSize: { width: naturalWidth, height: naturalHeight },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      bounds: canvas && {
        left: canvas.left,
        right: canvas.right,
        top: canvas.top,
        bottom: bar?.height ? Math.min(canvas.bottom, bar.top) : canvas.bottom,
      },
      nodeActions: actions?.getBoundingClientRect(),
      align: POPOVER_ALIGN[kind],
      preferredPlacement: placementRef.current,
    });
    placementRef.current = next.placement;

    setLayout((prev) => {
      if (
        prev &&
        prev.placement === next.placement &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.bottom === next.bottom &&
        prev.maxWidth === next.maxWidth &&
        prev.maxHeight === next.maxHeight
      ) {
        return prev;
      }
      return next;
    });
  }, [triggerRefs, dockRef, kind]);

  useLayoutEffect(() => {
    const onResize = () => updateLayout();
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && localRef.current?.contains(e.target)) return;
      updateLayout();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);

    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateLayout());
      if (localRef.current) ro.observe(localRef.current);
      if (dockRef.current) ro.observe(dockRef.current);
      for (const element of Object.values(getCanvasElements(dockRef.current))) {
        if (element) ro.observe(element);
      }
    }

    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      ro?.disconnect();
    };
  }, [dockRef, updateLayout]);

  useLayoutEffect(() => {
    updateLayout();
  }, [anchorStyle, repositionKey, updateLayout]);

  if (typeof document === 'undefined') return null;

  const portalStyle: React.CSSProperties & { '--otv-popover-max-width'?: string } = layout
    ? {
        left: layout.left,
        top: layout.top,
        bottom: layout.bottom,
        '--otv-popover-max-width': `${layout.maxWidth}px`,
        maxHeight: layout.maxHeight,
      }
    : {
        left: 0,
        top: 0,
        visibility: 'hidden',
      };

  return createPortal(
    <div
      ref={setRef}
      className={cn('otv-popover otv-dock-popover nowheel', className)}
      style={portalStyle}
      data-popover-kind={kind}
      data-popover-placement={layout?.placement}
      data-testid={dataTestId}
      onMouseDown={(e) => {
        if (kind === 'at-ref' && !(e.target as HTMLElement).closest('button, input')) {
          e.preventDefault();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    use(PortalContainer) ?? document.body,
  );
};

interface NodeParamDockProps {
  node: CanvasNode;
  anchorStyle?: React.CSSProperties;
  placement?: 'bottom' | 'top';
  popoverDirection?: 'up' | 'down';
  embedded?: boolean;
}

const TTS_EMOTION_OPTIONS = [
  { value: 'neutral', zh: '自然', en: 'Neutral' },
  { value: 'warm', zh: '温暖', en: 'Warm' },
  { value: 'solemn', zh: '沉稳', en: 'Solemn' },
  { value: 'tense', zh: '紧张', en: 'Tense' },
  { value: 'sad', zh: '悲伤', en: 'Sad' },
  { value: 'angry', zh: '愤怒', en: 'Angry' },
  { value: 'excited', zh: '激昂', en: 'Excited' },
] as const;

const TTS_SPEED_OPTIONS = [
  { value: 0.8, label: '0.8x' },
  { value: 1.0, label: '1.0x' },
  { value: 1.15, label: '1.15x' },
  { value: 1.3, label: '1.3x' },
] as const;

function SpeechVoicePicker({ state, model, data, isZh, apply, cancel }: {
  state: ReturnType<typeof speechVoiceState>;
  model?: ModelDescriptor;
  data: CanvasNode['data'];
  isZh: boolean;
  apply: (patch: Partial<CanvasNode['data']>) => void;
  cancel: () => void;
}) {
  const [draft, setDraft] = useState<string>();
  const [emotionDraft, setEmotionDraft] = useState<string>(
    typeof data.emotion === 'string' && data.emotion.trim() ? data.emotion.trim() : 'neutral',
  );
  const [speedDraft, setSpeedDraft] = useState<number>(
    typeof data.speed === 'number' && Number.isFinite(data.speed) ? data.speed : 1.0,
  );
  const [refreshing, setRefreshing] = useState(false);
  const { voice, voices, requested, blocked, source } = state;
  const selected = draft ?? voice;
  const previous = data.previousVoice;
  const projectId = useAppStore(s => s.activeProjectId);
  const sample = selected && data.takeHistory?.findLast(take =>
    take.voiceId === selected && take.modelId === data.model && take.providerId === data.providerId,
  )?.outputAssets?.find(asset => asset.kind === 'audio' && asset.role === 'voiceover');
  const currentEmotion = typeof data.emotion === 'string' && data.emotion.trim() ? data.emotion.trim() : 'neutral';
  const currentSpeed = typeof data.speed === 'number' && Number.isFinite(data.speed) ? data.speed : 1.0;
  const prosodyChanged = emotionDraft !== currentEmotion || Math.abs(speedDraft - currentSpeed) > 0.001;
  const canConfirm = Boolean(
    (draft?.trim() && (state.acceptsVoiceId || voices.includes(draft)))
    || (prosodyChanged && (Boolean(selected) || !blocked)),
  );
  return (
    <div className="otv-form-stack" style={{ gap: 'var(--od-space-8)', overflowWrap: 'anywhere' }}>
      <strong>{isZh ? '本镜音色' : 'Voice for this shot'}</strong>
      <span className="otv-subtle" role="status">
        {blocked && requested
          ? isZh ? `原音色 ${requested} 暂不可用，台词和旧配音已保留。` : `${requested} is unavailable. Your dialogue and audio are saved.`
          : state.pendingVerification && !voice ? (isZh ? '生成前将核验模型是否提供默认音色。' : 'The model’s default voice will be checked before generation.')
          : state.pendingVerification ? (isZh ? `生成前核验音色 · ${voice}` : `Verify before generation · ${voice}`)
          : voice ? (source === 'default' ? (isZh ? '模型默认 · ' : 'Model default · ') : (isZh ? '已选 · ' : 'Selected · ')) + voice
          : blocked ? (isZh ? '请先确认音色，再生成配音。' : 'Confirm a voice before generating speech.')
          : (isZh ? '此模型使用内置音色。' : 'This model uses its built-in voice.')}
      </span>
      {voices.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--od-space-4)', maxHeight: '25vh', overflowY: 'auto' }}>
          {voices.map(id => {
            const meta = findSpeechVoiceMetadata(model, id);
            const tooltip = meta
              ? [meta.name, meta.gender, meta.language, meta.style, id].filter(Boolean).join(' · ')
              : id;
            return (
              <Button key={id} type="button" variant="plain" title={tooltip} aria-pressed={selected === id}
                className={cn('otv-chip', selected === id && 'active')} onClick={() => setDraft(id)}>
                {speechVoiceLabel(id, isZh, model)}
              </Button>
            );
          })}
        </div>
      )}
      <div className="otv-form-stack" style={{ gap: 'var(--od-space-4)' }}>
        <span className="otv-subtle">{isZh ? '情绪表达 (emotion)' : 'Emotion'}</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--od-space-4)' }}>
          {TTS_EMOTION_OPTIONS.map(opt => (
            <Button
              key={opt.value}
              type="button"
              variant="plain"
              aria-pressed={emotionDraft === opt.value}
              className={cn('otv-chip', emotionDraft === opt.value && 'active')}
              onClick={() => setEmotionDraft(opt.value)}
            >
              {isZh ? opt.zh : opt.en}
            </Button>
          ))}
        </div>
      </div>
      <div className="otv-form-stack" style={{ gap: 'var(--od-space-4)' }}>
        <span className="otv-subtle">{isZh ? '语速 (speed)' : 'Speed'}</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--od-space-4)' }}>
          {TTS_SPEED_OPTIONS.map(opt => (
            <Button
              key={opt.value}
              type="button"
              variant="plain"
              aria-pressed={Math.abs(speedDraft - opt.value) < 0.01}
              className={cn('otv-chip', Math.abs(speedDraft - opt.value) < 0.01 && 'active')}
              onClick={() => setSpeedDraft(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>
      {blocked && state.canUseBuiltIn && (
        <Button type="button" size="xs" variant="primary"
          onClick={() => apply({ voiceId: '', speakerVoice: '', voiceSource: 'built-in', emotion: emotionDraft, speed: speedDraft })}>
          {isZh ? '本镜使用内置音色' : 'Use built-in voice for this shot'}
        </Button>
      )}
      {state.acceptsVoiceId && (
        <label className="otv-form-stack">
          {isZh ? '音色 ID' : 'Voice ID'}
          <Input
            type="text"
            size="small"
            value={draft ?? ''}
            placeholder={isZh ? '输入模型支持的音色 ID' : 'Enter a supported voice ID'}
            onChange={event => setDraft(event.target.value)}
          />
        </label>
      )}
      {(state.pendingVerification || (blocked && !voices.length && !state.canUseBuiltIn && !state.acceptsVoiceId)) && (
        <Button type="button" variant="secondary" size="xs" loading={refreshing}
          onClick={async () => {
            setRefreshing(true);
            try { await useAppStore.getState().refreshModels({ refresh: true, manual: true }); }
            finally { setRefreshing(false); }
          }}>
          {isZh ? '重新加载音色' : 'Reload voices'}
        </Button>
      )}
      {sample && (
        <audio controls preload="none" style={{ width: '100%' }} src={api.getAssetFileUrl(projectId, sample)}
          aria-label={isZh ? '试听已有配音' : 'Play existing take'} />
      )}
      {blocked && previous && (
        <Button type="button" size="xs" variant="secondary" title={previous.model}
          onClick={() => apply({ model: previous.model, providerId: previous.providerId, mode: 'text-to-speech', audioTrackKind: 'voiceover' })}>
          {isZh ? '恢复原模型' : 'Restore model'} · {speechVoiceLabel(previous.voiceId, isZh)}
        </Button>
      )}
      {(voices.length > 0 || state.acceptsVoiceId || prosodyChanged) && (
        <>
          <span className="otv-subtle">{isZh ? '只改本镜，确认后不会自动生成。' : 'Only this shot changes. Generating is a separate step.'}</span>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--od-space-4)' }}>
            <Button type="button" size="xs" variant="plain" onClick={cancel}>{isZh ? '取消' : 'Cancel'}</Button>
            <Button type="button" size="xs" variant="primary" disabled={!canConfirm}
              onClick={() => apply({
                ...(draft?.trim() ? { voiceId: draft.trim(), speakerVoice: draft.trim() } : {}),
                emotion: emotionDraft,
                speed: speedDraft,
              })}>
              {isZh ? '确认音色' : 'Confirm voice'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function getModalityForNode(type: CanvasNode['type']): ModelModality {
  if (type === 'image') return 'image';
  if (type === 'video') return 'video';
  if (type === 'audio') return 'audio';
  return 'text';
}

const STAGE3D_LIGHTING_ORDER = ['studio', 'cyber', 'golden'] as const;
const STAGE3D_LIGHTING_LABELS: Record<(typeof STAGE3D_LIGHTING_ORDER)[number], { zh: string; en: string }> = {
  studio: { zh: '棚拍光', en: 'Studio' },
  cyber: { zh: '赛博光', en: 'Cyber' },
  golden: { zh: '落日光', en: 'Golden' },
};
const stage3dPromptDrafts = new Map<string, string>();
const stage3dDraftListeners = new Set<() => void>();

function subscribeStage3dDrafts(listener: () => void): () => void {
  stage3dDraftListeners.add(listener);
  return () => {
    stage3dDraftListeners.delete(listener);
  };
}

function setStage3dDraft(key: string, value: string | undefined): void {
  // An explicit empty draft hides the legacy prompt until acceptance.
  if (value !== undefined) stage3dPromptDrafts.set(key, value);
  else stage3dPromptDrafts.delete(key);
  for (const listener of stage3dDraftListeners) listener();
}

const Stage3DParamDock: React.FC<NodeParamDockProps> = ({
  node,
  anchorStyle,
  placement = 'bottom',
  popoverDirection,
}) => {
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const updateNode = useAppStore((s) => s.updateNode);
  const openModal = useAppStore((s) => s.openModal);
  const pushToast = useAppStore((s) => s.pushToast);
  const refreshProjectAssets = useAppStore((s) => s.refreshProjectAssets);
  const setAgentDock = useAppStore((s) => s.setAgentDock);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sendAgentMessage = useAppStore((s) => s.sendAgentMessage);

  const [dispatching, setDispatching] = useState(false);
  const [uploadingGlb, setUploadingGlb] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const consumeStagePrompt = useAppStore((s) => s.consumeStagePrompt);
  const draftKey = `${activeProjectId ?? ''}:${activeCanvasId ?? ''}:${node.id}`;
  // A queued acceptance can precede the canvas write. Hide only its original
  // seed, including after a reload, without masking a newer local draft.
  const queuedSeed = useAppStore(s => !!node.data.prompt && !!activeProjectId &&
    s.sessions[activeProjectId]?.some(session => session.queuedMessages?.some(item =>
      item.canvasId === activeCanvasId && item.selectedNodeIds?.[0] === node.id && item.stagePrompt === node.data.prompt)));
  const promptText = useSyncExternalStore(
    subscribeStage3dDrafts,
    () => stage3dPromptDrafts.get(draftKey) ?? (queuedSeed ? '' : node.data.prompt ?? ''),
    () => node.data.prompt ?? '',
  );
  const glbInputRef = useRef<HTMLInputElement>(null);

  const setDraft = (next: string) => {
    setStage3dDraft(draftKey, next || node.data.prompt ? next : undefined);
  };

  const stage: Stage3DState = node.data.stage3d ?? { cameras: [], actors: [] };
  const lighting = (stage.lightingPreset ?? 'studio') as (typeof STAGE3D_LIGHTING_ORDER)[number];
  const copy = useI18n().stageActors;
  const actors = resolveStageActors(stage.actors, copy.actor);
  const resolvedPopoverDirection = popoverDirection ?? (placement === 'top' ? 'down' : 'up');

  useEffect(() => {
    if (!promptExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      if (
        useAppStore.getState().modal !== null ||
        Boolean(document.querySelector('.otv-modal-backdrop, [data-slot="modal-backdrop"], [data-slot="modal-panel"][data-odui-component="modal"], .otv-lightbox-backdrop, .otv-od-positioner'))
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setPromptExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [promptExpanded]);

  const patchStage = (patch: Partial<Stage3DState>) => {
    updateNode(node.id, {
      stage3d: {
        ...stage,
        ...patch,
      },
    });
  };

  const handleCycleLighting = () => {
    const idx = STAGE3D_LIGHTING_ORDER.indexOf(lighting);
    const next = STAGE3D_LIGHTING_ORDER[(idx + 1) % STAGE3D_LIGHTING_ORDER.length];
    patchStage({ lightingPreset: next });
  };

  const handleAddReferenceFigure = () => {
    const figure = createStageActor(actors, copy.figure, 0);
    if (!figure) {
      pushToast(copy.limit(STAGE_ACTOR_LIMIT), 'info');
      return;
    }
    patchStage({ actors: [...actors, figure] });
    pushToast(copy.added, 'info');
  };

  const handleUploadGlb = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !activeProjectId) return;
    setUploadingGlb(true);
    try {
      const uploaded = await api.uploadAsset(activeProjectId, file, {
        category: 'model3d',
      });
      patchStage({ glbRelativePath: uploaded.relativePath });
      updateNode(node.id, { status: 'completed' });
      await refreshProjectAssets(activeProjectId);
      pushToast(
        isZh ? `已加载 3D 模型：${file.name}` : `Loaded 3D model: ${file.name}`,
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setUploadingGlb(false);
      if (glbInputRef.current) glbInputRef.current.value = '';
    }
  };

  const handleAskAgentBuild3D = async () => {
    const brief = promptText.trim();
    if (!brief || !activeProjectId || !activeCanvasId || dispatching) return;
    const fullPrompt = isZh
      ? `请为选中的 3D 场景生成白模「${brief}」，居中放置并保持比例自然。设置全景和推近两个机位，方便我录制运镜。`
      : `Build a centered, proportionate 3D model for the selected scene: "${brief}". Add an establishing shot and a push-in camera so I can record the movement.`;

    const submittedPrompt = promptText;
    let cleared = false;
    const clearDraft = () => {
      if (cleared) return;
      cleared = true;
      if (stage3dPromptDrafts.get(draftKey) === submittedPrompt) {
        setStage3dDraft(draftKey, undefined);
      }
    };

    setDispatching(true);
    try {
      if (isHostChromeMode() && typeof window !== 'undefined' && window.parent && window.parent !== window) {
        // The embedded chat accepts plain Markdown only. Keep the exact target in the canvas link.
        const path = buildWorkspacePath(activeProjectId, 'canvas', activeCanvasId);
        const target = `${window.location.origin}${path}#node=${encodeURIComponent(node.id)}`;
        window.parent.postMessage(
          {
            source: 'opentv-studio',
            type: 'opentv:agent-prompt',
            prompt: `${fullPrompt} [${isZh ? '查看画布' : 'View canvas'}](${target})`,
            projectId: activeProjectId,
            canvasId: activeCanvasId,
            nodeId: node.id,
          },
          '*',
        );
        if (node.data.prompt) consumeStagePrompt(activeProjectId, activeCanvasId, node.id, node.data.prompt);
        clearDraft();
        pushToast(
          isZh ? '已发送给左侧 Agent 开始生成 3D 模型…' : 'Sent 3D brief to host Agent…',
          'success',
        );
        return;
      }

      setAgentDock('sidebar');
      const sessionId = activeSessionId[canvasKey(activeProjectId, activeCanvasId)];
      if (await sendAgentMessage(activeProjectId, sessionId, {
        content: fullPrompt, canvasId: activeCanvasId, selectedNodeIds: [node.id],
        stagePrompt: node.data.prompt || undefined,
      }, clearDraft)) {
        // The sidecar normally consumes the seed before its 202. Keep the
        // completion fallback for older servers and concurrent canvas edits.
        if (node.data.prompt) consumeStagePrompt(activeProjectId, activeCanvasId, node.id, node.data.prompt);
        clearDraft();
        pushToast(
          isZh ? '已交给右侧 Agent 生成 3D 模型…' : 'Sent 3D brief to Agent…',
          'success',
        );
      }
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : isZh ? '发送给 Agent 失败' : 'Failed to dispatch to Agent',
        'error',
      );
    } finally {
      setDispatching(false);
    }
  };

  const stage3dDockNode = (
    <div
      className="otv-param-dock-wrap nowheel"
      data-placement={placement}
      data-popover-direction={resolvedPopoverDirection}
      data-expanded={promptExpanded ? 'true' : undefined}
      style={promptExpanded ? undefined : anchorStyle}
      onClick={(e) => e.stopPropagation()}
      data-testid="stage3d-param-dock"
    >
      <div className="otv-param-dock otv-param-dock-slim">
        <input
          ref={glbInputRef}
          type="file"
          accept=".glb,.gltf,model/gltf-binary,model/gltf+json"
          style={{ display: 'none' }}
          onChange={(e) => void handleUploadGlb(e.target.files)}
        />

        <div className="otv-dock-body">
          <textarea
            className="otv-dock-textarea"
            data-expanded={promptExpanded ? 'true' : undefined}
            rows={promptExpanded ? 10 : 2}
            value={promptText}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleAskAgentBuild3D();
              }
            }}
            placeholder={
              isZh
                ? '描述场景或物体，按回车让 Agent 生成模型并添加到场景…'
                : 'Describe any 3D scene or object for Agent to generate & load (or upload a .glb)…'
            }
            disabled={dispatching}
            data-testid="stage3d-ai-prompt-input"
            style={{
              width: '100%',
              resize: 'none',
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--otv-text-1)',
              fontSize: 'var(--od-text-sm)',
              lineHeight: 1.5,
              fontFamily: 'inherit',
            }}
          />
        </div>

        <div className="otv-dock-footer-bar">
          <div className="otv-dock-footer-controls">
            <Button
              type="button"
              variant="plain"
              className="otv-dock-inline-btn"
              disabled={uploadingGlb || !activeProjectId}
              onClick={() => glbInputRef.current?.click()}
              title={isZh ? '导入本地 .glb / .gltf 3D 模型文件' : 'Upload local .glb / .gltf model'}
            >
              {uploadingGlb ? <RiLoader4Line size={12} className="otv-spin" aria-hidden="true" /> : <RiUpload2Line size={12} aria-hidden="true" />}
              <span>{isZh ? '上传模型' : 'Upload model'}</span>
            </Button>

            <span className="otv-dock-sep" aria-hidden="true" />

            <Button
              type="button"
              variant="plain"
              className="otv-dock-inline-btn"
              onClick={handleCycleLighting}
              title={isZh ? '切换 3D 视口布光风格' : 'Cycle 3D viewport lighting'}
            >
              <RiSunLine size={12} aria-hidden="true" />
              <span>{isZh ? STAGE3D_LIGHTING_LABELS[lighting].zh : STAGE3D_LIGHTING_LABELS[lighting].en}</span>
            </Button>

            <span className="otv-dock-sep" aria-hidden="true" />

            <Button
              type="button"
              variant="plain"
              className="otv-dock-inline-btn"
              onClick={handleAddReferenceFigure}
              title={copy.hint}
            >
              <RiUserAddLine size={12} aria-hidden="true" />
              <span>+ {copy.figure} ({actors.length})</span>
            </Button>

            <span className="otv-dock-sep" aria-hidden="true" />

            <Button
              type="button"
              variant="plain"
              className="otv-dock-inline-btn"
              onClick={() => {
                const pid = useAppStore.getState().activeProjectId;
                trackUiClick('stage3d', 'open_sculta', {
                  trigger: 'stage3d_dock',
                  ...(pid ? { work_id: pid } : {}),
                });
                openModal('sculta-3d', stage.glbRelativePath);
              }}
              title={isZh ? '查看或编辑建模代码' : 'View or edit modeling code'}
            >
              <RiCodeSSlashLine size={12} aria-hidden="true" />
              <span>{isZh ? '建模代码' : 'Code'}</span>
            </Button>

            <span className="otv-dock-sep" aria-hidden="true" />

            <Button
              type="button"
              variant="plain"
              className={cn('otv-dock-ghost-pill', promptExpanded && 'active')}
              data-testid="dock-expand-prompt-btn"
              aria-label={promptExpanded ? (isZh ? '收起输入框' : 'Collapse editor') : (isZh ? '展开输入框' : 'Expand editor')}
              title={promptExpanded ? (isZh ? '收起输入框' : 'Collapse editor') : (isZh ? '展开输入框' : 'Expand editor')}
              onClick={() => setPromptExpanded((v) => !v)}
            >
              {promptExpanded ? <RiCollapseDiagonalLine size={12} aria-hidden="true" /> : <RiExpandDiagonalLine size={12} aria-hidden="true" />}
            </Button>
          </div>

          <div className="otv-dock-footer-right">
            <Button
              type="button"
              variant="primary"
              size="xs"
              disabled={dispatching || !promptText.trim() || !activeProjectId}
              icon={
                dispatching ? (
                  <RiLoader4Line size={12} className="otv-spin" aria-hidden="true" />
                ) : (
                  <RiAiGenerate3dLine size={12} aria-hidden="true" />
                )
              }
              onClick={() => void handleAskAgentBuild3D()}
              data-testid="stage3d-ai-build-btn"
            >
              <span>{dispatching ? (isZh ? '发送中…' : 'Sending…') : isZh ? 'AI 建模' : 'AI Build 3D'}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  if (promptExpanded) {
    return <ExpandedPrompt onDismiss={() => setPromptExpanded(false)}>{stage3dDockNode}</ExpandedPrompt>;
  }
  return stage3dDockNode;
};

export const NodeParamDock: React.FC<NodeParamDockProps> = (props) => {
  if (props.node.type === 'stage3d') {
    return <Stage3DParamDock {...props} />;
  }
  return <StandardNodeParamDock {...props} />;
};

const StandardNodeParamDock: React.FC<NodeParamDockProps> = ({
  node,
  anchorStyle,
  placement = 'bottom',
  popoverDirection,
  embedded = false,
}) => {
  const locale = useAppStore((s) => s.locale);
  const translations = useI18n();
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const models = useAppStore((s) => s.models);
  const defaultModels = useAppStore((s) => s.userSettings.defaultModels);
  const modelsStatus = useAppStore((s) => s.modelsStatus);
  const refreshModels = useAppStore((s) => s.refreshModels);
  const refreshAccount = useAppStore((s) => s.refreshAccount);
  const providers = useAppStore((s) => s.providers);
  const localAgents = useAppStore((s) => s.localAgents);
  const allLocalAgents = useAppStore((s) => s.allLocalAgents);
  const discoveredLocalAgents = allLocalAgents.length > 0 ? allLocalAgents : localAgents;
  const localAgentTextModels = useMemo(
    () => buildLocalCodingAgentModels(discoveredLocalAgents),
    [discoveredLocalAgents],
  );
  const allLocalAgentTextModels = useMemo(
    () => buildLocalCodingAgentModels(discoveredLocalAgents, { includeUnavailable: true }),
    [discoveredLocalAgents],
  );
  const plan = useAppStore(planLabel);
  const pricing = useAppStore(showPricing);
  const canLogin = useAppStore(s => s.canLogin);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const loginOpenDesign = useAppStore((s) => s.loginOpenDesign);
  const openSettings = useAppStore((s) => s.openSettings);
  const userPresets = useAppStore((s) => s.userPresets);
  const projectAssets = useAppStore((s) => s.projectAssets);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const activeProjectAspectRatio = useAppStore((s) => s.getActiveProject()?.aspectRatio);
  const activeProjectEntities = useAppStore((s) => s.getActiveProject()?.entities);
  const canvasMediaHealth = useAppStore((s) =>
    activeProjectId && activeCanvasId
      ? s.canvasMediaHealth[`${activeProjectId}:${activeCanvasId}`]
      : undefined,
  );
  const refreshCanvasMediaHealth = useAppStore((s) => s.refreshCanvasMediaHealth);
  const selectNodeTake = useAppStore((s) => s.selectNodeTake);
  const takes = node.data.takeHistory ?? [];
  const currentTake = node.data.activeTakeIndex ?? takes.length - 1;
  const visualTake = node.type === 'video' || node.type === 'image' ? activeVisualTake(node.data) : undefined;
  const output = visualTake?.outputAssets?.[0];
  const cost = takes[currentTake]?.costUsd ?? node.data.lastCostUsd;
  const updateNode = useAppStore((s) => s.updateNode);
  const connectNodes = useAppStore((s) => s.connectNodes);
  const deleteEdges = useAppStore((s) => s.deleteEdges);
  const runNode = useAppStore((s) => s.runNode);
  const jobs = useAppStore((s) => s.jobs);
  const cancelJob = useAppStore((s) => s.cancelJob);
  const stitchCanvas = useAppStore((s) => s.stitchCanvas);
  const openDirector3D = useAppStore((s) => s.openDirector3D);
  const openVideoEditor = useAppStore((s) => s.openVideoEditor);
  const uploadAsset = useAppStore((s) => s.uploadAsset);
  const pushToast = useAppStore((s) => s.pushToast);
  const pushHistorySnapshot = useAppStore((s) => s.pushHistorySnapshot);
  const requestFocusNode = useAppStore((s) => s.requestFocusNode);
  const portalContainer = use(PortalContainer);

  const [openPop, setOpenPop] = useState<DockPopover>(null);
  const [hoveredRef, setHoveredRef] = useState<{ id: string; rect: DOMRect } | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const [showNegative, setShowNegative] = useState(Boolean(node.data.negativePrompt));
  const [modelTab, setModelTab] = useState<ModelModality>(() => getModalityForNode(node.type));
  const [modelSearch, setModelSearch] = useState('');
  const [atQuery, setAtQuery] = useState('');
  const [recheckingMedia, setRecheckingMedia] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [pinnedVideoTools, setPinnedVideoTools] = useState<{
    character: boolean;
    camera: boolean;
    rhythm: boolean;
  }>({ character: true, camera: false, rhythm: false });
  const [preOptimizePrompt, setPreOptimizePrompt] = useState<string | null>(null);

  const uploadRef = useRef<HTMLInputElement>(null);
  const promptEditorRef = useRef<PromptMentionEditorHandle>(null);
  const atTriggerActiveRef = useRef(false);
  const dockRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Partial<Record<DockPopoverKind, HTMLElement | null>>>({});
  const runInFlightRef = useRef(false);
  const [stitching, setStitching] = useState(false);

  const triggerRefHandlers = useMemo<Record<DockPopoverKind, (el: HTMLElement | null) => void>>(
    () => ({
      'add-ref': (el) => {
        triggerRefs.current['add-ref'] = el;
      },
      presets: (el) => {
        triggerRefs.current.presets = el;
      },
      'at-ref': (el) => {
        triggerRefs.current['at-ref'] = el;
      },
      'top-more': (el) => {
        triggerRefs.current['top-more'] = el;
      },
      more: (el) => {
        triggerRefs.current.more = el;
      },
      models: (el) => {
        triggerRefs.current.models = el;
      },
      modes: (el) => {
        triggerRefs.current.modes = el;
      },
      params: (el) => {
        triggerRefs.current.params = el;
      },
      'image-scenarios': (el) => {
        triggerRefs.current['image-scenarios'] = el;
      },
    }),
    [],
  );

  const openPopKind = openPop?.kind ?? null;

  useEffect(() => {
    if (openPopKind !== 'models') {
      setModelSearch('');
    } else if (modelTab === 'text' && discoveredLocalAgents.length === 0) {
      void useAppStore.getState().refreshAgents();
    }
  }, [openPopKind, modelTab, discoveredLocalAgents.length]);

  useEffect(() => {
    if (!promptExpanded || openPopKind) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      if (
        useAppStore.getState().modal !== null ||
        Boolean(document.querySelector('.otv-modal-backdrop, [data-slot="modal-backdrop"], [data-slot="modal-panel"][data-odui-component="modal"], .otv-lightbox-backdrop, .otv-od-positioner'))
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setPromptExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [promptExpanded, openPopKind]);

  useEffect(() => {
    if (!openPopKind) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.isComposing || e.keyCode === 229) return;
      if (
        useAppStore.getState().modal !== null ||
        Boolean(document.querySelector('.otv-modal-backdrop, [data-slot="modal-backdrop"], [data-slot="modal-panel"][data-odui-component="modal"], .otv-lightbox-backdrop, .otv-od-positioner'))
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      atTriggerActiveRef.current = false;
      setOpenPop(null);
    };
    const onOutsidePointer = (e: Event) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target)) return;
      const targetEl = target instanceof Element ? target : target.parentElement;
      if (targetEl?.closest('.otv-od-positioner')) return;
      if (openPopKind === 'at-ref' && targetEl?.closest('.otv-dock-prompt-rich')) return;
      if (openPopKind === 'presets' && targetEl?.closest('[data-dock-presets-trigger]')) return;
      const activeTrigger = triggerRefs.current[openPopKind];
      if (activeTrigger?.contains(target)) return;
      atTriggerActiveRef.current = false;
      setOpenPop(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onOutsidePointer, true);
    window.addEventListener('mousedown', onOutsidePointer, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onOutsidePointer, true);
      window.removeEventListener('mousedown', onOutsidePointer, true);
    };
  }, [openPopKind]);

  const isZh = locale === 'zh-CN';
  const qCopy = queueCopy[locale];
  const allPresets = useMemo(() => [...userPresets, ...OFFICIAL_MATERIAL_PRESETS], [userPresets]);
  const isActive = node.data.status === 'running' || cloudNodeBusy(jobs, activeProjectId, activeCanvasId, node.id);
  const isQueued = node.data.status === 'queued';
  const isRunning = isActive || isQueued;
  const queuedJob = useMemo(
    () =>
      isQueued
        ? jobs.find(
            (j) =>
              j.nodeId === node.id &&
              (!activeProjectId || j.projectId === activeProjectId) &&
              (!activeCanvasId || j.canvasId === activeCanvasId) &&
              j.status === 'queued' &&
              j.cancellable !== false,
          )
        : undefined,
    [isQueued, jobs, node.id, activeProjectId, activeCanvasId],
  );

  const { textModels, selectedModelId } = useAgentTextModels('opentv-native', node.data.model);
  const nodeModality = getModalityForNode(node.type);
  const modelId = nodeModelId(nodeModality, node.data.model, selectedModelId);
  const currentModel = useMemo(() => {
    if (nodeModality === 'audio') {
      return selectAudioNodeModel({ models, providers, accountStatus }, modelId, node.data.providerId);
    }
    if (nodeModality === 'text') {
      const localMatch = allLocalAgentTextModels.find(
        (m) =>
          (!node.data.providerId || m.providerId === node.data.providerId) &&
          m.id === modelId,
      );
      if (localMatch) return localMatch;
    }
    const candidates = models.filter(model => model.modality === nodeModality &&
      (!node.data.providerId || model.providerId === node.data.providerId));
    return candidates.find(model => model.id === modelId) ??
      candidates.find(model => model.aliases?.some(alias => alias.toLowerCase() === modelId?.toLowerCase()));
  }, [models, allLocalAgentTextModels, modelId, nodeModality, node.data.providerId, providers, accountStatus]);
  const atlasHasApiKey = useMemo(
    () => providers.some((p) => p.kind === 'atlascloud' && p.enabled && p.hasApiKey),
    [providers],
  );
  const odModelsForModality = useMemo(
    () =>
      models.filter(
        (m) => m.providerKind === 'opendesign-account' && m.modality === nodeModality && isModelAvailable(m),
      ),
    [models, nodeModality],
  );
  const mappedOpenDesignModel = useMemo(
    () =>
      resolveMappedOpenDesignModel({
        node,
        nodeModality,
        modelId,
        currentModel,
        odModelsForModality,
        providers,
        accountStatus,
      }),
    [node, nodeModality, modelId, currentModel, odModelsForModality, providers, accountStatus],
  );

  const upscaler = atlasUpscalerForNode(node.type, node.data, models);
  const effectiveModel = upscaler ?? mappedOpenDesignModel ?? currentModel;
  const scaleOptions = upscaler?.capabilities?.outscales;
  const invalidSpec = upscaler && !validUpscaleSpec(upscaler, node.data.resolution, node.data.outscale);
  const invalidUpscale = invalidSpec || Boolean(upscaler && mappedOpenDesignModel);
  const upscaleWarning = !invalidSpec && mappedOpenDesignModel
    ? (isZh ? '请配置 AtlasCloud 密钥或选择其他渠道的高清放大模型。' : 'Configure AtlasCloud or select another upscaler.')
    : scaleOptions
    ? (isZh ? '当前规格不支持，请重新选择放大倍率。' : 'Unsupported setting. Select a new scale.')
    : (isZh ? '当前规格不支持，请重新选择输出分辨率。' : 'Unsupported setting. Select a new output resolution.');
  const allowedAspectRatios = useMemo(
    () => getAllowedAspectRatios(node.type, effectiveModel, node.data.mode),
    [node.type, effectiveModel, node.data.mode],
  );
  const allowedResolutions = useMemo(
    () => getAllowedResolutions(node.type, effectiveModel, node.data.aspectRatio, node.data.mode),
    [node.type, effectiveModel, node.data.aspectRatio, node.data.mode],
  );
  const allowedDurations = useMemo(
    () => getAllowedDurations(effectiveModel),
    [effectiveModel],
  );

  const [openedForPreflight] = useState(() => {
    const state = useAppStore.getState();
    return state.workflowErrors?.numbers.has(node.id) || state.runInputFocus?.nodeId === node.id;
  });

  function reconcileDockParams(data: CanvasNode['data'], model?: ModelDescriptor) {
    const patch = reconcileNodeParamsForModel(node.type, data, model);
    // Keep saved settings visible until the user switches models, chooses replacements or confirms a run.
    if (node.type === 'video' && model?.providerKind === 'opendesign-account' && model.id === effectiveModel?.id) {
      if (data.durationSec !== undefined) delete patch.durationSec;
      if (data.resolution !== undefined) delete patch.resolution;
    }
    return patch;
  }

  useEffect(() => {
    if (openedForPreflight) return;
    if (node.type !== 'image' && node.type !== 'video') return;
    if (!effectiveModel && (node.type === 'image' || modelId)) return;
    const patch = reconcileDockParams(node.data, effectiveModel);
    // Selecting a Director recording or its restyle node must preserve the cinema
    // frame. Explicit model/ratio changes still use the model's supported ratios.
    if (node.type === 'video' && node.data.aspectRatio === '2.39:1') {
      delete patch.aspectRatio;
    }
    if (Object.keys(patch).length > 0) {
      updateNode(node.id, patch);
    }
  }, [
    openedForPreflight,
    node.id,
    node.type,
    modelId,
    node.data.mode,
    node.data.aspectRatio,
    node.data.resolution,
    node.data.durationSec,
    effectiveModel,
    updateNode,
  ]);

  const nodeModelCheck = useNodeRunAvailability(node);
  const catalogPending = !nodeModelCheck.ready && nodeModelCheck.kind === 'catalog_pending';
  const catalogLabel = nodeModelCheck.catalogState === 'loading'
    ? (isZh ? '正在检查模型' : 'Checking model')
    : (isZh ? '目录加载失败' : 'Catalog error');
  const validationIssue = useMemo(() => node.type === 'editor' ? null : validateCanvasNodeInputs(canvas, node, {
    locale, entities: activeProjectEntities, models, mediaHealth: canvasMediaHealth,
  }), [canvas, node, locale, activeProjectEntities, models, canvasMediaHealth]);
  const input = useRunInput(node.id, validationIssue?.code, promptEditorRef);
  const conflict = input.workflowConflict ?? (
    validationIssue?.code === 'video_frame_reference_conflict' || validationIssue?.code === 'video_lipsync_model_conflict' ||
    validationIssue?.code === 'video_lipsync_input_conflict' ? validationIssue : null
  );
  const conflictAction = conflict?.code === 'video_lipsync_model_conflict'
    ? (isZh ? '请选择模型' : 'Choose model')
    : (isZh ? '请选择输入' : 'Choose inputs');
  const mediaIssue = useMemo(
    () =>
      validateCanvasNodeMediaHealth(canvas, node, {
        locale,
        entities: activeProjectEntities,
        mediaHealth: canvasMediaHealth,
      }),
    [canvas, node, locale, activeProjectEntities, canvasMediaHealth],
  );
  const isAudioNode = node.type === 'audio';
  const dockControlVisibility = resolveNodeDockControlVisibility(
    node.type,
    (node.data.takeHistory ?? []).length,
  );
  const isTextOnlyNode = dockControlVisibility.isTextOnly;
  const textEmptyBlocked = node.type === 'text' && validationIssue?.code === 'text_missing_input';
  const audioMode =
    node.data.mode === 'text-to-sfx' || node.data.mode === 'text-to-music'
      ? node.data.mode
      : 'text-to-speech';
  const supportsTtsVoice =
    isAudioNode &&
    audioMode === 'text-to-speech' &&
    (!effectiveModel?.supportedModes?.length ||
      effectiveModel.supportedModes.includes('text-to-speech'));
  const voiceState = speechVoiceState(effectiveModel, node.data);
  const voiceBlocked = supportsTtsVoice && nodeModelCheck.catalogState === 'ready' && voiceState.blocked;
  const displayedVoice = voiceState.voice ?? (!voiceBlocked ? voiceState.requested : undefined);
  const voiceLabel = displayedVoice ? speechVoiceLabel(displayedVoice, isZh, effectiveModel)
    : voiceState.canUseBuiltIn && node.data.voiceSource === 'built-in' ? (isZh ? '内置音色' : 'Built-in voice')
    : voiceState.pendingVerification ? (isZh ? '音色待核验' : 'Voice pending')
    : voiceBlocked ? (isZh ? '选择音色' : 'Choose voice') : (isZh ? '模型默认' : 'Model default');
  const isRunBlocked = voiceBlocked || !nodeModelCheck.ready || Boolean(conflict) || Boolean(invalidUpscale) || Boolean(mediaIssue);
  const showCatalogErrorNotice = shouldShowCatalogErrorNotice({
    node,
    availability: nodeModelCheck,
    accountStatus,
    providers,
    modelId,
    currentModel,
    modelsStatus,
  });

  const shortModelLabel = formatShortModelName(modelId, currentModel ? [currentModel] : []) || (isZh ? '选择模型' : 'Model');

  const filteredLocalAgentModels = useMemo(() => {
    if (modelTab !== 'text') return [];
    const q = modelSearch.trim().toLowerCase();
    if (!q) return localAgentTextModels;
    return localAgentTextModels.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        (m.description ?? '').toLowerCase().includes(q),
    );
  }, [localAgentTextModels, modelTab, modelSearch]);

  const videoMediaInputs = useMemo(
    () => (node.type === 'video' ? countNodeMediaInputs(canvas, node) : { imageCount: 0, videoCount: 0, audioCount: 0 }),
    [canvas, node],
  );
  const activeVideoMode = useMemo(() => {
    if (node.type !== 'video') return undefined;
    const explicit = canonicalizeVideoMode(node.data.mode);
    if (explicit) return explicit;
    const provider = providers.find((p) => p.id === (node.data.providerId || currentModel?.providerId));
    if (
      provider?.kind === 'openai-compatible' &&
      modelId &&
      isArkVideoModel(provider.id, provider.baseUrl ?? '', currentModel?.id ?? modelId)
    ) {
      return resolveCanvasVideoMode(canvas, node);
    }
    return 'text-to-video';
  }, [node, providers, currentModel?.providerId, currentModel?.id, modelId, canvas]);
  const strictVideoMode =
    node.type === 'video' && isStrictVideoTaskMode(activeVideoMode)
      ? activeVideoMode
      : undefined;
  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const list = (modelTab === 'text' ? textModels : models).filter((m) => {
      if (m.modality !== modelTab) return false;
      if (strictVideoMode && m.modality === 'video' && !modelSupportsMode(m, 'video', strictVideoMode)) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        (m.description ?? '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const availDiff = Number(!isModelAvailable(a)) - Number(!isModelAvailable(b));
      if (availDiff !== 0) return availDiff;
      if (accountStatus?.signedIn && !atlasHasApiKey) {
        const aOd = a.providerKind === 'opendesign-account' ? 0 : 1;
        const bOd = b.providerKind === 'opendesign-account' ? 0 : 1;
        return aOd - bOd;
      }
      return 0;
    });
  }, [models, textModels, modelTab, modelSearch, accountStatus?.signedIn, atlasHasApiKey, strictVideoMode]);
  const { compatibleModels, incompatibleModels } = useMemo(() => {
    if (node.type !== 'video' || modelTab !== 'video' || !activeVideoMode || strictVideoMode) {
      return {
        compatibleModels: filteredModels,
        incompatibleModels: [] as IncompatibleModelEntry[],
      };
    }
    const compatible: ModelDescriptor[] = [];
    const incompatible: IncompatibleModelEntry[] = [];
    for (const m of filteredModels) {
      const plan = resolveVideoModelSelectionPlan({
        model: m,
        currentMode: activeVideoMode,
        media: videoMediaInputs,
        isZh,
      });
      if (plan.compatible) {
        compatible.push(m);
      } else {
        incompatible.push({ model: m, plan });
      }
    }
    return { compatibleModels: compatible, incompatibleModels: incompatible };
  }, [node.type, modelTab, activeVideoMode, strictVideoMode, filteredModels, videoMediaInputs, isZh]);

  const modeOptions = useMemo<Array<{ id: GenerationMode; label: string }>>(() => {
    if (node.type === 'video') {
      return [
        { id: 'text-to-video', label: isZh ? '文生视频' : 'Text to Video' },
        { id: 'image-to-video', label: isZh ? '首帧生视频' : 'First Frame' },
        { id: 'first-last-frame', label: isZh ? '首尾帧' : 'First & Last' },
        { id: 'reference-to-video', label: isZh ? '全能参考' : 'Reference' },
        { id: 'video-to-video', label: isZh ? '视频编辑' : 'Video Edit' },
        { id: 'video-extend', label: isZh ? '视频续写' : 'Extend' },
        { id: 'lipsync', label: isZh ? '唇形同步' : 'Lip-Sync' },
        { id: 'upscale', label: isZh ? '高清放大' : 'Upscale' },
      ];
    }
    if (node.type === 'image') {
      return [
        { id: 'text-to-image', label: isZh ? '文生图' : 'Text to Image' },
        { id: 'image-to-image', label: isZh ? '参考编辑' : 'Image Edit' },
        { id: 'upscale', label: isZh ? '高清放大' : 'Upscale' },
      ];
    }
    if (node.type === 'audio') {
      return [
        { id: 'text-to-speech', label: isZh ? '语音配音' : 'Voiceover' },
        { id: 'text-to-sfx', label: isZh ? '场景音效' : 'SFX' },
        { id: 'text-to-music', label: isZh ? '背景音乐' : 'BGM' },
      ];
    }
    return [
      { id: 'chat', label: isZh ? '文本生成' : 'Text Gen' },
      { id: 'director', label: isZh ? '分镜导演' : 'Director' },
    ];
  }, [node.type, isZh]);

  const audioModesFor = (model: ModelDescriptor) => model.supportedModes?.length
    ? model.supportedModes.map(mode => normalizeAudioMode(mode))
    : modeOptions.filter(mode => modelMatchesMediaMode(model, 'audio', mode.id)).map(mode => mode.id);

  const selectModel = (m: ModelDescriptor, patch: Partial<CanvasNode['data']>) => {
    const route = resolveTrackingBillingRoute(m.providerId);
    const safeModel = normalizeTrackingModelId(m.id, route, m.providerId);
    trackUiClick('node_dock', 'select_model', {
      ...(safeModel ? { option_value: safeModel } : {}),
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
    });
    updateNode(node.id, patch);
    setOpenPop(null);
  };

  const modePatch = (modeId: string) => resolveNodeModeSwitchPatch({
    nodeType: node.type, nodeData: node.data, modeId, models, providers, accountStatus, defaultModels,
  });
  const referencePatch = conflict?.code === 'video_frame_reference_conflict' ? modePatch('reference-to-video') : undefined;
  const nextId = referencePatch?.model;
  const nextModel = nextId ? findCurrentModelForNode('video', { model: nextId, providerId: referencePatch?.providerId }, models) : undefined;
  const nextLabel = nextId && nextId !== (currentModel?.id ?? modelId)
    ? formatShortModelName(nextId, nextModel ? [nextModel] : models)
    : undefined;
  const handleSelectMode = (modeId: string) => {
    if (upscaler && modeId === 'upscale') {
      updateNode(node.id, { mode: modeId });
      setOpenPop(null);
      return;
    }
    if (
      node.type === 'audio' &&
      modeId === normalizeAudioMode(node.data.mode, node.data.audioTrackKind, node.data.model)
    ) {
      setOpenPop(null);
      return;
    }
    const previousModel =
      node.type === 'image' || node.type === 'video' || node.type === 'audio'
        ? findCurrentModelForNode(node.type, node.data, models)
        : undefined;
    const patch = modeId === 'reference-to-video' && referencePatch ? referencePatch : modePatch(modeId);
    updateNode(node.id, patch);
    const autoSwitchToast = buildModeSwitchAutoModelToast({
      nodeType: node.type,
      modeId: patch.mode ?? modeId,
      previousModelId: node.data.model, previousModel,
      nextModelId: patch.model, nextProviderId: patch.providerId,
      models,
      isZh,
    });
    if (autoSwitchToast) {
      pushToast(autoSwitchToast, 'info');
    }
    setOpenPop(null);
  };

  const categoryPresetCounts = useMemo(
    () => getCategoryPresetCounts(node.data.presets),
    [node.data.presets],
  );

  const activePresetCount = useMemo(
    () => countSelectedPresets(node.data.presets),
    [node.data.presets],
  );

  const isPresetSelected = (preset: MaterialPreset): boolean =>
    isPresetSelectedInNode(node.data.presets, preset.category, preset.id);

  const applyMaterialPreset = (preset: MaterialPreset) => {
    const { presets: nextPresets, selected } = toggleNodeStylePreset(
      node.data.presets,
      preset.category,
      preset.id,
    );
    const presetById = new Map(allPresets.map((p) => [p.id, p]));
    const targetSnippet = getMaterialPresetPromptSnippet(preset, locale);
    const targetVariants = getMaterialPresetAllSnippets(preset);
    const targetVariantSet = new Set(targetVariants);
    const selectedSnippets = (presets: typeof node.data.presets) =>
      getAllSelectedPresetIds(presets)
        .flatMap((id) => {
          const item = presetById.get(id);
          return item ? getMaterialPresetAllSnippets(item) : [];
        })
        .filter((s) => s.length > 0 && !targetVariantSet.has(s));
    let nextPrompt = node.data.prompt ?? '';
    if (selected) {
      nextPrompt = appendPresetPromptSnippet(nextPrompt, targetSnippet, selectedSnippets(node.data.presets));
    } else {
      const stillReferenced = getAllSelectedPresetIds(nextPresets).some((id) => {
        const item = presetById.get(id);
        return item ? getMaterialPresetAllSnippets(item).some((s) => targetVariantSet.has(s)) : false;
      });
      if (!stillReferenced) {
        for (const variant of targetVariants) {
          nextPrompt = removePresetPromptSnippet(nextPrompt, variant, selectedSnippets(nextPresets));
        }
      }
    }

    updateNode(
      node.id,
      {
        presets: nextPresets,
        prompt: nextPrompt,
        ...(selected && preset.aspectHint ? { aspectRatio: preset.aspectHint } : {}),
      },
      true,
      true,
    );
    setOpenPop(null);
  };

  const clearMaterialPresets = (category?: MaterialCategory) => {
    const removedIds = category
      ? getCategoryPresetIds(node.data.presets, category)
      : getAllSelectedPresetIds(node.data.presets);
    if (removedIds.length === 0) return;

    const nextPresets = clearNodeStylePresets(node.data.presets, category);
    const presetById = new Map(allPresets.map((p) => [p.id, p]));
    const remainingSnippets = new Set(
      getAllSelectedPresetIds(nextPresets)
        .flatMap((id) => {
          const item = presetById.get(id);
          return item ? getMaterialPresetAllSnippets(item) : [];
        })
        .filter(Boolean),
    );
    const snippetsToRemove = Array.from(
      new Set(
        removedIds
          .flatMap((id) => {
            const item = presetById.get(id);
            return item ? getMaterialPresetAllSnippets(item) : [];
          })
          .filter((s) => s.length > 0 && !remainingSnippets.has(s)),
      ),
    ).sort((a, b) => b.length - a.length);

    const protectedSnippets = Array.from(remainingSnippets);
    let nextPrompt = node.data.prompt ?? '';
    for (const snippet of snippetsToRemove) nextPrompt = removePresetPromptSnippet(nextPrompt, snippet, protectedSnippets);

    updateNode(
      node.id,
      {
        presets: nextPresets,
        prompt: nextPrompt,
      },
      true,
      true,
    );
  };

  const handleUploadToNode = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeProjectId) return;
    try {
      const uploaded = [];
      for (const f of Array.from(files)) {
        const asset = await uploadAsset(activeProjectId, f, { role: 'reference' });
        uploaded.push(asset);
      }
      const prevInputs = node.data.inputAssets ?? [];
      updateNode(node.id, { inputAssets: [...prevInputs, ...uploaded] });
      pushToast(isZh ? `已添加 ${uploaded.length} 个参考素材` : `Attached ${uploaded.length} asset(s)`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Upload failed', 'error');
    }
  };

  const insertReference = (
    token: string,
    opts?: { connectNodeId?: string; attachAsset?: AssetItem },
  ) => {
    if (opts?.connectNodeId && opts.connectNodeId !== node.id) {
      if (!connectNodes(opts.connectNodeId, node.id)) {
        return;
      }
    }
    if (
      opts?.attachAsset &&
      (opts.attachAsset.kind === 'image' ||
        opts.attachAsset.kind === 'video' ||
        opts.attachAsset.kind === 'audio')
    ) {
      const a = opts.attachAsset;
      const alreadyAttached =
        (node.data.inputAssets ?? []).some(
          (item) => item.id === a.id || item.relativePath === a.relativePath,
        ) ||
        upstreamThumbs.some(
          (item) => item.relativePath === a.relativePath || item.assetId === a.id,
        );
      if (!alreadyAttached) {
        const assetRef: AssetRef = {
          id: a.id,
          relativePath: a.relativePath,
          url: a.url,
          kind: a.kind,
          category: a.category,
          role: a.role ?? 'reference',
          mimeType: a.mimeType,
          name: a.name,
          width: a.width,
          height: a.height,
          durationSec: a.durationSec,
          sizeBytes: a.sizeBytes,
          createdAt: a.createdAt,
        };
        updateNode(node.id, { inputAssets: [...(node.data.inputAssets ?? []), assetRef] });
      }
    }

    const replaceTriggerQuery = atTriggerActiveRef.current ? atQuery : null;
    if (promptEditorRef.current) {
      promptEditorRef.current.insertMention(token, { replaceTriggerQuery });
    } else {
      const prev = promptValue;
      const cleaned =
        replaceTriggerQuery !== null && prev.endsWith(`@${replaceTriggerQuery}`)
          ? prev.slice(0, prev.length - (`@${replaceTriggerQuery}`).length)
          : prev;
      const spacer = cleaned && !cleaned.endsWith(' ') ? ' ' : '';
      updateNode(
        node.id,
        node.type === 'audio'
          ? { prompt: `${cleaned}${spacer}@[${token}] `, dialogueText: `${cleaned}${spacer}@[${token}] ` }
          : { prompt: `${cleaned}${spacer}@[${token}] ` },
      );
    }

    atTriggerActiveRef.current = false;
    setOpenPop(null);
    setAtQuery('');
  };

  const handlePromptChange = (val: string) => {
    updateNode(node.id, node.type === 'audio' ? { prompt: val, dialogueText: val } : { prompt: val });
  };

  const handleAtTrigger = (query: string | null) => {
    if (query !== null) {
      atTriggerActiveRef.current = true;
      setAtQuery(query);
      setOpenPop({ kind: 'at-ref' });
    } else if (atTriggerActiveRef.current) {
      atTriggerActiveRef.current = false;
      setAtQuery('');
      setOpenPop((prev) => (prev?.kind === 'at-ref' ? null : prev));
    }
  };

  const editorTimeline =
    node.type === 'editor' && node.data.editorTimeline
      ? reconcileSavedEditorTimeline(node.data.editorTimeline, node, canvas)
      : undefined;
  const editorPlan = node.type !== 'editor' ? undefined
    : editorTimeline ? timelineSources(editorTimeline) : connectedSources(canvas, node.id);
  const handleRun = () => {
    setOpenPop(null);
    if (isRunning || runInFlightRef.current || editorPlan?.blocked) return;
    if (mediaIssue && !editorTimeline) return pushToast(mediaIssue.message, 'warning');
    if (!nodeModelCheck.ready) return pushToast(nodeModelCheck.reason, 'warning');
    if (isRunBlocked && !editorTimeline) return;
    const pid = useAppStore.getState().activeProjectId;
    trackUiClick('canvas_run', 'run_node', {
      option_value: node.type,
      trigger: 'node_dock',
      ...(pid ? { work_id: pid } : {}),
    });
    if (node.type !== 'editor') {
      if (validationIssue && validationIssue.code !== 'image_reference_model_conflict') {
        trackUiClick('canvas_run', 'run_blocked', {
          option_value: validationIssue.code || 'validation',
          trigger: 'run_node',
          ...(pid ? { work_id: pid } : {}),
        });
        pushToast(validationIssue.message, 'warning');
        input.request(validationIssue.code);
        return;
      }
    }
    runInFlightRef.current = true;
    if (node.type === 'editor') setStitching(true);
    const task = node.type === 'editor' ? stitchCanvas(timelineStitchOptions(node.id, editorTimeline)) : runNode(node.id);
    void Promise.resolve(task).finally(() => {
      runInFlightRef.current = false;
      if (node.type === 'editor') setStitching(false);
    });
  };

  const handleSelectTake = (index: number) => {
    trackUiClick('node_dock', 'select_take', {
      option_value: node.type,
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
    });
    void selectNodeTake(node.id, index);
  };

  const [pickerUpgradeEntryId, setPickerUpgradeEntryId] = useState<string>(() => createTrackingEntryId());
  const showModelPickerUpgrade = !isCloud() && openPop?.kind === 'models' &&
    !hasConfiguredByokProvider(providers) &&
    Boolean(accountStatus?.signedIn) &&
    modelTab !== 'text' &&
    pricing &&
    !isPaidMultimodalPlan(plan);
  useElementViewed(
    showModelPickerUpgrade,
    showModelPickerUpgrade ? `model_picker_upgrade:${node.id}:${modelTab}` : null,
    'model_picker',
    'upgrade_cta',
    {
      hook_id: 'model_picker_upgrade',
      entry_id: pickerUpgradeEntryId,
      option_value: modelTab,
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
    },
  );
  const audioTrackRoleLabel =
    (node.data.audioTrackKind ?? (audioMode === 'text-to-music' ? 'bgm' : audioMode === 'text-to-sfx' ? 'sfx' : 'voiceover')) ===
    'bgm'
      ? isZh
        ? '背景音乐轨'
        : 'BGM Track'
      : (node.data.audioTrackKind ?? (audioMode === 'text-to-sfx' ? 'sfx' : 'voiceover')) === 'sfx'
        ? isZh
          ? '音效轨'
          : 'SFX Track'
        : isZh
          ? '人声对白轨'
          : 'Voiceover Track';

  const otherNodes = useMemo(
    () => (canvas?.nodes ?? []).filter((n) => n.id !== node.id),
    [canvas?.nodes, node.id],
  );
  const incomingNodeIds = useMemo(
    () =>
      new Set((canvas?.edges ?? []).filter((e) => e.target === node.id).map((e) => e.source)),
    [canvas?.edges, node.id],
  );
  const videoProvider = node.type === 'video'
    ? providers.find((provider) => provider.id === (node.data.providerId || currentModel?.providerId))
    : undefined;
  const arkMode = videoProvider?.kind === 'openai-compatible' && modelId &&
    isArkVideoModel(videoProvider.id, videoProvider.baseUrl ?? '', currentModel?.id ?? modelId)
    ? resolveCanvasVideoMode(canvas, node)
    : undefined;
  const selectedMode = arkMode ?? node.data.mode;
  const displayedMode = modeOptions.find((mode) => mode.id === selectedMode) ?? modeOptions[0];
  const followsFirstFrame = arkMode === 'image-to-video' || arkMode === 'first-last-frame';
  const followsSourceVideo = node.type === 'video' && effectiveModel?.capabilities?.supportsOmniReferenceExtend &&
    canonicalizeVideoMode(selectedMode) === 'video-extend';
  const aspectLock = followsSourceVideo
    ? { label: translations.workspace.matchSourceVideo, hint: translations.workspace.sourceVideoRatioHint }
    : followsFirstFrame
      ? { label: translations.workspace.matchFirstFrame, hint: translations.workspace.firstFrameRatioHint }
      : undefined;
  const canvasTargetAspect = resolveCanvasTargetAspectRatio(canvas, activeProjectAspectRatio);
  const effectiveAspect = resolveEffectiveNodeAspectRatio(
    node.data,
    canvasTargetAspect,
    activeProjectAspectRatio,
  );
  const nodeOutputAsset = node.data.outputAssets?.[0] ?? output;
  const aspectMismatch =
    (node.type === 'image' || node.type === 'video') && !aspectLock
      ? detectAspectRatioMismatch({
          targetRatio: effectiveAspect.targetRatio,
          width: nodeOutputAsset?.width,
          height: nodeOutputAsset?.height,
        })
      : null;
  const aspectLabel = aspectLock?.label ?? effectiveAspect.targetRatio;
  const assets = activeProjectId ? projectAssets[activeProjectId] ?? [] : [];
  const filteredRefAssets = useMemo(
    () =>
      assets
        .filter((a) => !atQuery || a.name.toLowerCase().includes(atQuery.toLowerCase()))
        .slice(0, 6),
    [assets, atQuery],
  );

  // Unified unique-token & upstream reference model shared across top reference strip,
  // @ mention picker, + link-node menu, and PromptMentionEditor resolution.
  const {
    upstreamThumbs,
    nodeMentionMeta,
    attachedThumbNodeIds,
    attachedAssetPaths,
    promptMentionRefs,
  } = useMemo(() => {
    const rawItems: Array<{
      id: string;
      label: string;
      slotIndex: number;
      slotLabel: string;
      altSlotLabel: string;
      url?: string;
      kind: PromptMentionKind;
      nodeId?: string;
      relativePath?: string;
      assetId?: string;
      removableIndex?: number;
      sourceKind: 'node' | 'upload';
      nodeType?: string;
      width?: number;
      height?: number;
      durationSec?: number;
      promptSnippet?: string;
    }> = [];

    for (const n of canvas?.nodes ?? []) {
      if (!incomingNodeIds.has(n.id)) continue;
      const out = node.type === 'image' && n.type === 'stage3d'
        ? connectedImageAssets(n, node.type)?.[0] : n.data.outputAssets?.[0];
      const url = out ? api.getAssetFileUrl(activeProjectId, out) : undefined;
      const kind: PromptMentionKind = out
        ? out.kind === 'image' || out.kind === 'video' || out.kind === 'audio'
          ? out.kind
          : 'other'
        : n.type === 'image' || n.type === 'stage3d'
          ? 'image'
          : n.type === 'video' || n.type === 'editor'
            ? 'video'
            : n.type === 'audio'
              ? 'audio'
              : n.type === 'script'
                ? 'script'
                : n.type === 'director'
                  ? 'director'
                  : 'text';
      const slotIndex = rawItems.length + 1;
      const rawPrompt = (n.data.outputText || n.data.prompt || '').trim();
      rawItems.push({
        id: `up-${n.id}`,
        label: n.data.label,
        slotIndex,
        slotLabel: formatSlotLabel(kind, slotIndex, isZh),
        altSlotLabel: formatSlotLabel(kind, slotIndex, !isZh),
        url,
        kind,
        nodeId: n.id,
        relativePath: out?.relativePath,
        assetId: out?.id,
        sourceKind: 'node',
        nodeType: n.type,
        width: out?.width,
        height: out?.height,
        durationSec: out?.durationSec,
        promptSnippet: rawPrompt ? (rawPrompt.length > 140 ? `${rawPrompt.slice(0, 140)}…` : rawPrompt) : undefined,
      });
    }

    (node.data.inputAssets ?? []).forEach((a, idx) => {
      const url = api.getAssetFileUrl(activeProjectId, a);
      const kind: PromptMentionKind =
        a.kind === 'image' || a.kind === 'video' || a.kind === 'audio' ? a.kind : 'other';
      const slotIndex = rawItems.length + 1;
      rawItems.push({
        id: `in-${a.id}-${idx}`,
        label: a.name,
        slotIndex,
        slotLabel: formatSlotLabel(kind, slotIndex, isZh),
        altSlotLabel: formatSlotLabel(kind, slotIndex, !isZh),
        url,
        kind,
        relativePath: a.relativePath,
        assetId: a.id,
        removableIndex: idx,
        sourceKind: 'upload',
        width: a.width,
        height: a.height,
        durationSec: a.durationSec,
      });
    });

    // Count raw labels across ALL canvas nodes + attached inputAssets so duplicates never collide
    const rawLabelCounts = new Map<string, number>();
    for (const n of otherNodes) {
      const label = typeof n.data?.label === 'string' ? n.data.label : '';
      const key = label.trim().toLowerCase();
      if (key) rawLabelCounts.set(key, (rawLabelCounts.get(key) ?? 0) + 1);
    }
    for (const a of node.data.inputAssets ?? []) {
      const key = (a.name ?? '').trim().toLowerCase();
      if (key) rawLabelCounts.set(key, (rawLabelCounts.get(key) ?? 0) + 1);
    }

    const reservedSlotLabels = new Set<string>();
    for (const item of rawItems) {
      reservedSlotLabels.add((item.slotLabel ?? '').trim().toLowerCase());
      reservedSlotLabels.add((item.altSlotLabel ?? '').trim().toLowerCase());
    }

    // Reserve all slot labels and non-colliding raw labels before allocating disambiguated tokens
    const usedTokensLower = new Set<string>(reservedSlotLabels);
    for (const [labelKey, count] of rawLabelCounts.entries()) {
      if (count === 1 && !reservedSlotLabels.has(labelKey)) {
        usedTokensLower.add(labelKey);
      }
    }

    const metaMap = new Map<
      string,
      { token: string; displayLabel: string; hasDuplicateLabel: boolean }
    >();
    const dupSeq = new Map<string, number>();
    for (const n of otherNodes) {
      const rawLabel = (typeof n.data?.label === 'string' && n.data.label.trim()) ? n.data.label : n.id;
      const norm = rawLabel.trim().toLowerCase();
      const isDup = (rawLabelCounts.get(norm) ?? 0) > 1 || reservedSlotLabels.has(norm);
      if (!isDup) {
        metaMap.set(n.id, {
          token: rawLabel,
          displayLabel: rawLabel,
          hasDuplicateLabel: false,
        });
      } else {
        let seq = (dupSeq.get(norm) ?? 0) + 1;
        let candidate = `${rawLabel} #${seq}`;
        while (usedTokensLower.has(candidate.trim().toLowerCase())) {
          seq += 1;
          candidate = `${rawLabel} #${seq}`;
        }
        dupSeq.set(norm, seq);
        usedTokensLower.add(candidate.trim().toLowerCase());
        metaMap.set(n.id, {
          token: candidate,
          displayLabel: candidate,
          hasDuplicateLabel: true,
        });
      }
    }

    const thumbs = rawItems.map((item) => {
      const itemLabel = item.label ?? '';
      const norm = itemLabel.trim().toLowerCase();
      const nodeMeta = item.nodeId ? metaMap.get(item.nodeId) : undefined;
      const isDup =
        nodeMeta?.hasDuplicateLabel ??
        ((rawLabelCounts.get(norm) ?? 0) > 1 || reservedSlotLabels.has(norm));
      return {
        ...item,
        token: isDup ? item.slotLabel : item.label,
        hasDuplicateLabel: isDup,
        nodeUniqueToken: nodeMeta?.token,
      };
    });

    const thumbNodeIds = new Set(
      thumbs.map((item) => item.nodeId).filter((id): id is string => Boolean(id)),
    );
    const assetPathSet = new Set(
      thumbs.map((item) => item.relativePath).filter((p): p is string => Boolean(p)),
    );

    const refs: PromptMentionRef[] = [];
    const seenTokens = new Set<string>();

    for (const item of thumbs) {
      const aliases = [
        item.slotLabel,
        item.altSlotLabel,
        item.hasDuplicateLabel ? item.nodeUniqueToken : item.label,
        item.nodeId,
        item.relativePath,
        item.assetId,
      ].filter((v): v is string => Boolean(v));
      refs.push({
        token: item.token,
        aliases,
        displayLabel: item.slotLabel,
        fullTitle: `${item.slotLabel} · ${item.label}`,
        kind: item.kind,
        thumbUrl: item.kind === 'image' ? item.url : undefined,
        mediaUrl: item.url,
        slotIndex: item.slotIndex,
        nodeId: item.nodeId,
        nodeType: item.nodeType,
        width: item.width,
        height: item.height,
        durationSec: item.durationSec,
        promptSnippet: item.promptSnippet,
      });
      seenTokens.add((item.token ?? '').trim().toLowerCase());
      if (item.nodeUniqueToken) {
        seenTokens.add(item.nodeUniqueToken.trim().toLowerCase());
      }
      if (!item.hasDuplicateLabel) {
        seenTokens.add((item.label ?? '').trim().toLowerCase());
      }
    }

    for (const n of otherNodes) {
      if (thumbNodeIds.has(n.id)) continue;
      const meta = metaMap.get(n.id);
      if (!meta) continue;
      const tokenKey = (meta.token ?? '').trim().toLowerCase();
      if (seenTokens.has(tokenKey)) continue;
      const out = n.data.outputAssets?.[0];
      const mediaUrl = out ? api.getAssetFileUrl(activeProjectId, out) : undefined;
      const thumbUrl = out?.kind === 'image' ? mediaUrl : undefined;
      const rawPrompt = n.data.prompt?.trim();
      refs.push({
        token: meta.token,
        aliases: [n.id],
        displayLabel: meta.displayLabel,
        fullTitle: meta.displayLabel,
        kind: n.type,
        thumbUrl,
        mediaUrl,
        nodeId: n.id,
        nodeType: n.type,
        width: out?.width,
        height: out?.height,
        durationSec: out?.durationSec,
        promptSnippet: rawPrompt ? (rawPrompt.length > 140 ? `${rawPrompt.slice(0, 140)}…` : rawPrompt) : undefined,
      });
      seenTokens.add(tokenKey);
    }

    for (const a of assets) {
      if (assetPathSet.has(a.relativePath)) continue;
      const nameKey = a.name.trim().toLowerCase();
      if (seenTokens.has(nameKey) || (rawLabelCounts.get(nameKey) ?? 0) > 1) continue;
      const kind: PromptMentionKind =
        a.kind === 'image' || a.kind === 'video' || a.kind === 'audio' ? a.kind : 'other';
      refs.push({
        token: a.name,
        aliases: [a.relativePath, a.id],
        displayLabel: formatFallbackMentionLabel(a.name, kind, isZh),
        fullTitle: a.name,
        kind,
        thumbUrl: a.kind === 'image' ? api.getAssetFileUrl(activeProjectId, a) : undefined,
      });
      seenTokens.add(nameKey);
    }

    return {
      upstreamThumbs: thumbs,
      nodeMentionMeta: metaMap,
      attachedThumbNodeIds: thumbNodeIds,
      attachedAssetPaths: assetPathSet,
      promptMentionRefs: refs,
    };
  }, [canvas?.nodes, incomingNodeIds, node.type, node.data.inputAssets, otherNodes, assets, activeProjectId, isZh]);

  const linkableRefNodes = useMemo(
    () => otherNodes.filter((n) => !incomingNodeIds.has(n.id)),
    [otherNodes, incomingNodeIds],
  );

  const filteredRefNodes = useMemo(() => {
    const q = atQuery.trim().toLowerCase();
    return otherNodes.filter((n) => {
      if (attachedThumbNodeIds.has(n.id)) return false;
      if (!q) return true;
      const meta = nodeMentionMeta.get(n.id);
      return (
        n.data.label.toLowerCase().includes(q) ||
        Boolean(meta?.displayLabel.toLowerCase().includes(q))
      );
    });
  }, [otherNodes, attachedThumbNodeIds, nodeMentionMeta, atQuery]);

  const filteredAttachedThumbs = useMemo(() => {
    const q = atQuery.trim().toLowerCase();
    if (!q) return upstreamThumbs;
    return upstreamThumbs.filter(
      (item) =>
        item.slotLabel.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        String(item.slotIndex).includes(q),
    );
  }, [upstreamThumbs, atQuery]);

  const filteredUnattachedAssets = useMemo(
    () => filteredRefAssets.filter((a) => !attachedAssetPaths.has(a.relativePath)),
    [filteredRefAssets, attachedAssetPaths],
  );

  const mentionGroupCount = [filteredAttachedThumbs, filteredRefNodes, filteredUnattachedAssets]
    .filter(group => group.length > 0).length;

  const promptValue = isAudioNode ? audioEditorPrompt(node.data) : (node.data.prompt ?? '');

  const cancelHoverClose = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const scheduleHoverClose = useCallback(() => {
    cancelHoverClose();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      setHoveredRef(null);
    }, 150);
  }, [cancelHoverClose]);

  const openRefHoverCard = useCallback(
    (id: string, el: HTMLElement) => {
      cancelHoverClose();
      setHoveredRef({ id, rect: el.getBoundingClientRect() });
    },
    [cancelHoverClose],
  );

  useEffect(() => {
    setHoveredRef(null);
    return () => {
      if (hoverCloseTimerRef.current !== null) {
        window.clearTimeout(hoverCloseTimerRef.current);
        hoverCloseTimerRef.current = null;
      }
    };
  }, [node.id]);

  const activeHoveredRefItem = useMemo(
    () => (hoveredRef ? upstreamThumbs.find((item) => item.id === hoveredRef.id) ?? null : null),
    [hoveredRef, upstreamThumbs],
  );

  const handleLocateNode = useCallback(
    (targetNodeId: string) => {
      setHoveredRef(null);
      setOpenPop(null);
      setPromptExpanded(false);
      requestFocusNode(targetNodeId);
    },
    [requestFocusNode],
  );

  const handleRemoveReference = useCallback(
    (refItem: (typeof upstreamThumbs)[number]) => {
      setHoveredRef(null);

      const candidateTokens = new Set(
        [
          refItem.token,
          refItem.slotLabel,
          refItem.altSlotLabel,
          refItem.label,
          refItem.nodeUniqueToken,
        ]
          .map((t) => t?.trim().toLowerCase())
          .filter((t): t is string => Boolean(t)),
      );
      const rawPrompt = isAudioNode
        ? (node.data.dialogueText ?? node.data.prompt ?? '')
        : (node.data.prompt ?? '');
      const strippedPrompt = rawPrompt
        .replace(/@\[([^\]\r\n]+)\]/g, (full, inner: string) =>
          candidateTokens.has(inner.trim().toLowerCase()) ? '' : full,
        )
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
      const promptChanged = strippedPrompt !== rawPrompt.trim();

      if (typeof refItem.removableIndex === 'number') {
        const nextAssets = (node.data.inputAssets ?? []).filter((_, i) => i !== refItem.removableIndex);
        updateNode(node.id, {
          inputAssets: nextAssets,
          ...(promptChanged
            ? isAudioNode
              ? { prompt: strippedPrompt, dialogueText: strippedPrompt }
              : { prompt: strippedPrompt }
            : {}),
        });
        return;
      }

      if (refItem.sourceKind === 'node' && refItem.nodeId) {
        const edgeIds = (canvas?.edges ?? [])
          .filter((e) => e.source === refItem.nodeId && e.target === node.id)
          .map((e) => e.id);
        if (edgeIds.length > 0) {
          deleteEdges(edgeIds);
        }
        if (promptChanged) {
          updateNode(
            node.id,
            isAudioNode
              ? { prompt: strippedPrompt, dialogueText: strippedPrompt }
              : { prompt: strippedPrompt },
          );
        }
      }
    },
    [canvas?.edges, deleteEdges, isAudioNode, node.data.dialogueText, node.data.inputAssets, node.data.prompt, node.id, updateNode],
  );
  const promptLength = useMemo(
    () => computeVisiblePromptLength(promptValue, promptMentionRefs, isZh),
    [promptValue, promptMentionRefs, isZh],
  );
  const maxTextLength = effectiveModel?.capabilities?.maxTextLength;
  const hasPromptLimit = maxTextLength !== undefined && Number.isSafeInteger(maxTextLength) && maxTextLength > 0;
  // The audio quote also includes upstream text that isn't in this editor.
  const billableLength = useMemo(
    () => isAudioNode ? Array.from(audioGenerationPrompt(node, canvas)).length : promptLength,
    [isAudioNode, node, canvas, promptLength],
  );
  const costId = React.useId();
  const costLabel = useDockCostLabel({
    node, canvas, models, modelId, model: effectiveModel, promptLength: billableLength, atlasHasApiKey,
    blocked: isRunBlocked, catalogReady: nodeModelCheck.catalogState === 'ready',
  });
  const resolvedPopoverDirection = popoverDirection ?? (placement === 'top' ? 'down' : 'up');

  const isVisualNode = node.type === 'image' || node.type === 'video';
  const quickPresets = useMemo(() => {
    const third = node.type === 'video' ? 'camera' : 'composition';
    const categories = MATERIAL_CATEGORY_TABS.filter(({ id }) => id === 'style' || id === 'palette' || id === third);
    return categories.map(({ id: category, label: zh, labelEn }) => {
      const label = isZh ? zh : labelEn;
      const selected = getCategoryPresetIds(node.data.presets, category)
        .map(id => allPresets.find(p => p.category === category && p.id === id))
        .filter((p): p is MaterialPreset => Boolean(p));
      const preset = selected.at(-1);
      const name = preset && (isZh ? preset.name : preset.nameEn);
      const extra = selected.length > 1 ? ` +${selected.length - 1}` : '';
      return { category, label, preset, value: name ? name + extra : label };
    });
  }, [allPresets, isZh, node.data.presets, node.type]);
  const hasSelectedCameraPreset = getCategoryPresetIds(node.data.presets, 'camera').length > 0;
  const hasSelectedRhythmPreset = getCategoryPresetIds(node.data.presets, 'rhythm').length > 0;
  const activeImageScenario = useMemo(
    () => (node.type === 'image' ? findImageScenario(node.data.imageScenarioId) : undefined),
    [node.type, node.data.imageScenarioId],
  );
  const effectiveModelPresentation = useMemo(
    () => (effectiveModel ? getModelPresentation(effectiveModel) : undefined),
    [effectiveModel],
  );
  const presetPanel = openPop?.kind === 'presets' ? openPop : null;
  const libraryOpen = presetPanel?.source === 'library';
  const shortcutOpen = (source: PresetShortcut, tab: MaterialCategory) =>
    presetPanel?.source === source && presetPanel.tab === tab;
  const toggleShortcut = (source: PresetShortcut, tab: MaterialCategory, trigger: HTMLElement) => {
    triggerRefs.current.presets = trigger;
    setOpenPop(shortcutOpen(source, tab) ? null : { kind: 'presets', source, tab });
  };

  const handleSelectImageScenario = (preset: ImageScenarioPreset | null) => {
    if (!preset) {
      updateNode(node.id, { imageScenarioId: undefined });
      setOpenPop(null);
      return;
    }
    const patch: Partial<CanvasNode['data']> = {
      imageScenarioId: preset.id,
    };
    if (!node.data.mode && preset.recommendedMode) {
      patch.mode = preset.recommendedMode;
    }
    if (preset.recommendedAspectRatio && !aspectLock && allowedAspectRatios.includes(preset.recommendedAspectRatio)) {
      patch.aspectRatio = preset.recommendedAspectRatio;
      Object.assign(
        patch,
        reconcileNodeParamsForModel(node.type, { ...node.data, ...patch }, effectiveModel),
      );
    }
    updateNode(node.id, patch);
    setOpenPop(null);
  };

  const handleTranslatePrompt = async () => {
    const rawPrompt =
      node.type === 'stage3d'
        ? (node.data.stage3d?.scenePrompt ?? node.data.prompt ?? '').trim()
        : promptValue.trim();
    if (!rawPrompt) {
      pushToast(
        isZh ? '请先输入提示词，再进行翻译' : 'Enter a prompt first to translate it',
        'info',
      );
      return;
    }
    if (translating) return;
    setTranslating(true);
    try {
      const res = await api.translatePrompt({
        prompt: rawPrompt,
        nodeType: node.type,
      });
      if (res.source === 'unavailable') {
        pushToast(
          isZh
            ? '当前未配置可用文本翻译模型，请先在设置中连接文本模型'
            : 'No text model available for translation — connect one in Settings',
          'info',
        );
        return;
      }
      const next = res.translatedPrompt?.trim();
      if (!next) return;
      pushHistorySnapshot();
      setPreOptimizePrompt(rawPrompt);
      if (isAudioNode) {
        updateNode(node.id, { prompt: next, dialogueText: next });
      } else {
        updateNode(node.id, { prompt: next });
      }
      pushToast(
        isZh
          ? res.targetLang === 'en'
            ? '已翻译为英文提示词'
            : '已翻译为中文提示词'
          : res.targetLang === 'en'
            ? 'Translated prompt to English'
            : 'Translated prompt to Chinese',
        'success',
      );
    } catch {
      pushToast(isZh ? '提示词翻译失败，请稍后重试' : 'Prompt translation failed. Try again.', 'error');
    } finally {
      setTranslating(false);
    }
  };

  const handleOptimizePrompt = async () => {
    const rawPrompt =
      node.type === 'stage3d'
        ? (node.data.stage3d?.scenePrompt ?? node.data.prompt ?? '').trim()
        : promptValue.trim();
    if (!rawPrompt) {
      pushToast(
        isZh ? '请先输入一段想法或提示词，再进行优化' : 'Enter a draft prompt first to optimize it',
        'info',
      );
      return;
    }
    if (optimizing) return;
    setOptimizing(true);
    try {
      const presetById = new Map(allPresets.map((p) => [p.id, p]));
      const styleHints = getAllSelectedPresetIds(node.data.presets)
        .map((id) => presetById.get(id))
        .filter((p): p is MaterialPreset => Boolean(p))
        .map((p) => (isZh ? p.name : p.nameEn));
      const res = await api.optimizePrompt({
        prompt: rawPrompt,
        nodeType: node.type,
        mode: node.data.mode,
        aspectRatio: node.data.aspectRatio,
        locale,
        styleHints,
      });
      const next = res.optimizedPrompt?.trim();
      if (!next) return;
      pushHistorySnapshot();
      setPreOptimizePrompt(rawPrompt);
      if (node.type === 'stage3d') {
        const s3d = node.data.stage3d;
        updateNode(node.id, {
          prompt: next,
          stage3d: {
            cameras: s3d?.cameras ?? [],
            actors: s3d?.actors ?? [],
            ...s3d,
            scenePrompt: next,
          },
        });
      } else if (isAudioNode) {
        updateNode(node.id, { prompt: next, dialogueText: next });
      } else {
        updateNode(node.id, { prompt: next });
      }
      pushToast(
        isZh
          ? res.source === 'llm'
            ? '已按当前节点场景优化提示词'
            : '已按当前节点场景润色提示词'
          : 'Prompt refined for this node',
        'success',
      );
    } catch {
      pushToast(isZh ? '提示词优化失败，请稍后重试' : 'Prompt optimization failed. Try again.', 'error');
    } finally {
      setOptimizing(false);
    }
  };

  const handleRevertOptimize = () => {
    if (preOptimizePrompt === null) return;
    const prev = preOptimizePrompt;
    setPreOptimizePrompt(null);
    if (node.type === 'stage3d') {
      const s3d = node.data.stage3d;
      updateNode(node.id, {
        prompt: prev,
        stage3d: {
          cameras: s3d?.cameras ?? [],
          actors: s3d?.actors ?? [],
          ...s3d,
          scenePrompt: prev,
        },
      });
    } else if (isAudioNode) {
      updateNode(node.id, { prompt: prev, dialogueText: prev });
    } else {
      updateNode(node.id, { prompt: prev });
    }
  };

  if (node.type === 'stage3d') {
    const s3d = node.data.stage3d;
    const actorCount = s3d?.actors?.length ?? 0;
    const camCount = s3d?.cameras?.length ?? 0;
    const propCount = s3d?.props?.length ?? 0;
    const scenePromptValue = s3d?.scenePrompt ?? node.data.prompt ?? '';

    return (
      <div
        ref={dockRef}
        className="otv-param-dock-wrap nowheel"
        data-placement={placement}
        data-popover-direction={resolvedPopoverDirection}
        data-embedded={embedded ? 'true' : undefined}
        style={anchorStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {embedded && <LazyStyle id="dock-semantics" css={dockSemanticsCss} />}
        <div className="otv-param-dock otv-param-dock-slim">
          <div className="otv-dock-workbench-header">
            <div className="otv-dock-workbench-badges">
              <span className="otv-badge otv-badge-cyan">
                <RiBox3Line size={11} aria-hidden="true" />
                <span>{isZh ? '3D 虚拟片场' : '3D Stage'}</span>
              </span>
              <span className="otv-badge">
                {isZh ? `${actorCount} 角色` : `${actorCount} actors`}
              </span>
              <span className="otv-badge">
                {isZh ? `${camCount} 机位` : `${camCount} cams`}
              </span>
              <span className="otv-badge">
                {isZh ? `${propCount} 道具` : `${propCount} props`}
              </span>
            </div>

            <div className="otv-dock-workbench-actions">
              <Button
                type="button"
                variant="plain"
                size="xs"
                className="otv-dock-optimize-btn"
                data-loading={optimizing ? 'true' : 'false'}
                data-testid="dock-optimize-prompt-btn"
                disabled={optimizing}
                onClick={() => void handleOptimizePrompt()}
                title={isZh ? '按 3D 片场场景优化提示词' : 'Optimize prompt for 3D stage'}
              >
                {optimizing ? (
                  <RiLoader4Line ref={animateSpinner} size={12} className="otv-spin" aria-hidden="true" />
                ) : (
                  <RiMagicLine size={12} aria-hidden="true" />
                )}
                <span>{isZh ? '优化提示词' : 'Optimize'}</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="xs"
                data-testid="dock-open-director-3d-btn"
                icon={<DirectorChairIcon size={13} />}
                onClick={() => openDirector3D(node.id)}
              >
                <span>{isZh ? '打开 3D 导演台' : 'Open 3D Director'}</span>
              </Button>
            </div>
          </div>

          <Input
            type="text"
            size="default"
            value={scenePromptValue}
            onChange={(e) => {
              const val = e.target.value;
              updateNode(node.id, {
                prompt: val,
                stage3d: {
                  cameras: s3d?.cameras ?? [],
                  actors: s3d?.actors ?? [],
                  ...s3d,
                  scenePrompt: val,
                },
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                openDirector3D(node.id);
              }
            }}
            placeholder={isZh ? '描述想要搭建的 3D 场景…' : 'Describe the 3D scene to build…'}
            aria-label={isZh ? '3D 场景描述' : '3D scene prompt'}
          />
        </div>
      </div>
    );
  }

  if (editorPlan) {
    const ar = editorTimeline?.aspectRatio ?? node.data.aspectRatio ?? '9:16';
    const res = (editorTimeline?.resolution ?? node.data.resolution ?? '720p').toUpperCase();
    const subCount = countReconciledEditorSubtitles(node, canvas);
    const editorStitchBusy =
      isRunning ||
      stitching ||
      isEditorNodeStitching(node.data.status, jobs, activeProjectId, canvas?.id, node.id);
    const clipCount = 'clips' in editorPlan ? editorPlan.clips.length : editorPlan.sources.length;
    const missing = 'missingNodes' in editorPlan ? editorPlan.missingNodes
      : editorPlan.blocked ? connectedSources(canvas, node.id).missingNodes : [];
    const copy = translations.exportTask;
    const hint = editorTimeline ? copy.timeline : connectedStitchHint(copy, clipCount, missing.length);

    return (
      <div
        ref={dockRef}
        className="otv-param-dock-wrap nowheel"
        data-placement={placement}
        data-popover-direction={resolvedPopoverDirection}
        data-embedded={embedded ? 'true' : undefined}
        style={anchorStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {embedded && <LazyStyle id="dock-semantics" css={dockSemanticsCss} />}
        <div className="otv-param-dock otv-param-dock-slim">
          <div className="otv-dock-workbench-header">
            <div className="otv-dock-workbench-badges">
              <span className="otv-badge otv-badge-accent">
                <RiTimelineView size={11} aria-hidden="true" />
                <span>{ar} · {res}</span>
              </span>
              <span className="otv-badge">
                {isZh ? `${clipCount} 片段` : `${clipCount} clips`}
              </span>
              <span className="otv-badge">
                {isZh ? `${subCount} 条字幕` : `${subCount} subtitles`}
              </span>
            </div>

            <div className="otv-dock-workbench-actions">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                data-testid="dock-run-btn"
                disabled={editorStitchBusy || editorPlan.blocked || (!editorTimeline && isRunBlocked)}
                title={
                  editorStitchBusy
                    ? isZh
                      ? '正在合成成片…'
                      : 'Stitching video…'
                    : editorPlan.blocked
                      ? hint
                      : editorTimeline
                        ? undefined
                        : mediaIssue?.message ?? (!nodeModelCheck.ready ? nodeModelCheck.reason : undefined)
                }
                loading={editorStitchBusy}
                icon={editorStitchBusy ? undefined : <RiMovie2Line size={12} aria-hidden="true" />}
                onClick={handleRun}
              >
                <span>
                  {editorStitchBusy
                    ? isZh
                      ? '合成中…'
                      : 'Stitching…'
                    : isZh
                      ? '直接合成'
                      : 'Quick Stitch'}
                </span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="xs"
                data-testid="dock-open-video-editor-btn"
                icon={<RiTimelineView size={13} aria-hidden="true" />}
                onClick={() => openVideoEditor(node.id)}
              >
                <span>{isZh ? '打开剪辑工作台' : 'Open Video Editor'}</span>
              </Button>
            </div>
          </div>
          {editorPlan.blocked && <StitchNotice nodes={missing} hint={hint} />}
        </div>
      </div>
    );
  }

  const dockNode = (
    <div
      ref={dockRef}
      className="otv-param-dock-wrap nowheel"
      data-node-id={node.id}
      data-placement={placement}
      data-popover-direction={resolvedPopoverDirection}
      data-embedded={embedded ? 'true' : undefined}
      data-expanded={promptExpanded ? 'true' : undefined}
      style={promptExpanded ? undefined : anchorStyle}
      onClick={(e) => e.stopPropagation()}
    >
      {embedded && <LazyStyle id="dock-semantics" css={dockSemanticsCss} />}
      <div className={cn('otv-param-dock otv-param-dock-slim', isVisualNode && 'otv-visual-dock')} data-catalog-state={nodeModelCheck.catalogState}>
        <input
          ref={uploadRef}
          type="file"
          multiple
          accept="image/*,video/*,audio/*"
          style={{ display: 'none' }}
          onChange={(e) => void handleUploadToNode(e.target.files)}
        />

        {isVisualNode && (
          <div className="otv-dock-visual-strip" data-testid="dock-visual-quick-strip">
            {quickPresets.map(({ category, label, preset, value }) => {
              const expanded = shortcutOpen('strip', category);
              const title = preset ? `${label} · ${value}` : label;
              return (
                <Button
                  key={category}
                  type="button"
                  variant="plain"
                  className="otv-dock-visual-card"
                  aria-label={title}
                  title={title}
                  aria-expanded={expanded}
                  data-dock-presets-trigger="true"
                  data-active={expanded || categoryPresetCounts[category] > 0 ? 'true' : 'false'}
                  onClick={(event) => toggleShortcut('strip', category, event.currentTarget)}
                >
                  {preset && <MaterialVisualPreview preset={preset} category={category} size="dock" />}
                  <span className="otv-dock-visual-card-value">{value}</span>
                  <RiArrowDownSLine size={11} className="otv-subtle" aria-hidden="true" />
                </Button>
              );
            })}
          </div>
        )}

        {/* Semantic Mode Tabs for Audio Nodes */}
        {isAudioNode && (
          <div className="otv-dock-audio-tabs" data-testid="dock-audio-mode-tabs">
            <Tabs
              variant="pill"
              size="mini"
              value={audioMode}
              onValueChange={(val) => handleSelectMode(String(val))}
              style={{ flex: '1 1 auto' }}
            >
              <TabsList className="w-full" aria-label={isZh ? '音频模式' : 'Audio Mode'}>
                <TabsIndicator />
                <TabsTrigger value="text-to-speech" className="flex-1">
                  <span className="otv-dock-audio-tab-inner">
                    <GenerationModeIcon mode="text-to-speech" size={12} />
                    <span>{isZh ? '配音旁白' : 'Voiceover'}</span>
                    <Badge size="sm" variant="info" className="otv-dock-audio-tag">
                      TTS
                    </Badge>
                  </span>
                </TabsTrigger>
                <TabsTrigger value="text-to-music" className="flex-1">
                  <span className="otv-dock-audio-tab-inner">
                    <GenerationModeIcon mode="text-to-music" size={12} />
                    <span>{isZh ? '音乐配乐' : 'Music'}</span>
                    <Badge size="sm" variant="warning" className="otv-dock-audio-tag">
                      BGM
                    </Badge>
                  </span>
                </TabsTrigger>
                <TabsTrigger value="text-to-sfx" className="flex-1">
                  <span className="otv-dock-audio-tab-inner">
                    <GenerationModeIcon mode="text-to-sfx" size={12} />
                    <span>{isZh ? '音效' : 'SFX'}</span>
                    <Badge size="sm" variant="neutral" className="otv-dock-audio-tag">
                      SFX
                    </Badge>
                  </span>
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        )}

        {/* Reference actions and prompt editor */}
        <div className="otv-dock-body">
        <div className="otv-dock-composer-box">
          <div className="otv-dock-top-strip">
          <div className="otv-dock-ref-slots">
            {(input.active === 'first_frame' || input.active === 'end_frame') && (
              <FrameInput nodeId={node.id} role={input.active} action={input.action} request={input.request} />
            )}
            {upstreamThumbs.slice(0, 12).map((refItem) => (
              <div
                key={refItem.id}
                className="otv-dock-ref-thumb otv-dock-ref-thumb-clickable"
                data-ref-kind={refItem.kind}
                onMouseEnter={(e) => openRefHoverCard(refItem.id, e.currentTarget)}
                onMouseLeave={scheduleHoverClose}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertReference(refItem.token)}
              >
                {refItem.kind === 'image' && refItem.url ? (
                  <MediaThumbnail src={refItem.url} alt={refItem.slotLabel} />
                ) : refItem.kind === 'image' ? (
                  <span className="otv-dock-ref-fallback otv-dock-ref-fallback-icon">
                    <RiImageLine size={14} aria-hidden="true" />
                  </span>
                ) : refItem.kind === 'video' && refItem.url ? (
                  <MediaThumbnail src={refItem.url} kind="video" className="otv-dock-ref-video" />
                ) : refItem.kind === 'video' ? (
                  <span className="otv-dock-ref-fallback otv-dock-ref-fallback-icon">
                    <RiFilmLine size={14} aria-hidden="true" />
                  </span>
                ) : refItem.kind === 'audio' ? (
                  <span className="otv-dock-ref-fallback otv-dock-ref-fallback-icon">
                    <RiMusic2Line size={14} aria-hidden="true" />
                  </span>
                ) : (
                  <span className="otv-dock-ref-fallback otv-dock-ref-fallback-icon">
                    <RiFileTextLine size={14} aria-hidden="true" />
                  </span>
                )}
                <span className="otv-dock-ref-index">{refItem.slotIndex}</span>
                {(typeof refItem.removableIndex === 'number' ||
                  (refItem.sourceKind === 'node' && Boolean(refItem.nodeId))) && (
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-dock-ref-remove"
                    data-testid="dock-ref-remove-btn"
                    aria-label={
                      refItem.sourceKind === 'node'
                        ? isZh
                          ? '擦除引用并断开连线'
                          : 'Remove reference & disconnect'
                        : isZh
                          ? '移除参考素材'
                          : 'Remove reference'
                    }
                    title={
                      refItem.sourceKind === 'node'
                        ? isZh
                          ? '擦除引用并断开连线'
                          : 'Remove reference & disconnect'
                        : isZh
                          ? '移除参考素材'
                          : 'Remove reference'
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveReference(refItem);
                    }}
                  >
                    <RiCloseLine size={9} aria-hidden="true" />
                  </Button>
                )}
              </div>
            ))}

            {hoveredRef && activeHoveredRefItem && createPortal(
              (() => {
                const cardWidth = 248;
                const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
                const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
                const rawLeft = hoveredRef.rect.left + hoveredRef.rect.width / 2 - cardWidth / 2;
                const left = Math.max(12, Math.min(vw - cardWidth - 12, rawLeft));
                const bottom = Math.max(12, vh - hoveredRef.rect.top + 8);
                const specParts: string[] = [];
                if (activeHoveredRefItem.width && activeHoveredRefItem.height) {
                  specParts.push(`${activeHoveredRefItem.width} × ${activeHoveredRefItem.height}`);
                }
                if (typeof activeHoveredRefItem.durationSec === 'number' && activeHoveredRefItem.durationSec > 0) {
                  specParts.push(`${activeHoveredRefItem.durationSec.toFixed(1)}s`);
                }
                return (
                  <div
                    className="otv-ref-hovercard nodrag nowheel"
                    data-testid="dock-ref-hovercard"
                    style={{ left, bottom, width: cardWidth }}
                    onMouseEnter={cancelHoverClose}
                    onMouseLeave={scheduleHoverClose}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    {activeHoveredRefItem.url && activeHoveredRefItem.kind === 'image' ? (
                      <div className="otv-ref-hovercard-stage">
                        <img
                          src={activeHoveredRefItem.url}
                          alt={activeHoveredRefItem.label}
                          className="otv-ref-hovercard-media"
                        />
                      </div>
                    ) : activeHoveredRefItem.url && activeHoveredRefItem.kind === 'video' ? (
                      <div className="otv-ref-hovercard-stage">
                        <video
                          src={activeHoveredRefItem.url}
                          muted
                          playsInline
                          autoPlay
                          loop
                          preload="metadata"
                          className="otv-ref-hovercard-media"
                        />
                      </div>
                    ) : null}

                    <div className="otv-ref-hovercard-body">
                      <div className="otv-ref-hovercard-meta-row">
                        <Badge size="sm" variant="neutral">
                          {activeHoveredRefItem.slotLabel}
                        </Badge>
                        <span className="otv-ref-hovercard-source">
                          {activeHoveredRefItem.sourceKind === 'node'
                            ? isZh ? '上游节点' : 'Upstream Node'
                            : isZh ? '本地素材' : 'Local Asset'}
                        </span>
                      </div>
                      <div className="otv-ref-hovercard-title" title={activeHoveredRefItem.label}>
                        {activeHoveredRefItem.label}
                      </div>
                      {specParts.length > 0 && (
                        <div className="otv-ref-hovercard-specs">
                          {specParts.join(' · ')}
                        </div>
                      )}
                      {activeHoveredRefItem.promptSnippet && (
                        <div className="otv-ref-hovercard-prompt">
                          {activeHoveredRefItem.promptSnippet}
                        </div>
                      )}
                      <div className="otv-ref-hovercard-actions">
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          className="otv-ref-hovercard-btn"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => {
                            e.stopPropagation();
                            insertReference(activeHoveredRefItem.token);
                            setHoveredRef(null);
                          }}
                        >
                          <RiAtLine size={12} aria-hidden="true" />
                          <span>{isZh ? '插入引用' : 'Insert @'}</span>
                        </Button>
                        {activeHoveredRefItem.nodeId && (
                          <Button
                            type="button"
                            variant="plain"
                            size="xs"
                            className="otv-ref-hovercard-btn otv-ref-hovercard-locate"
                            data-testid="dock-ref-hovercard-locate"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleLocateNode(activeHoveredRefItem.nodeId!);
                            }}
                          >
                            <RiCrosshair2Line size={12} aria-hidden="true" />
                            <span>{isZh ? '定位节点' : 'Locate'}</span>
                          </Button>
                        )}
                        {(typeof activeHoveredRefItem.removableIndex === 'number' ||
                          (activeHoveredRefItem.sourceKind === 'node' &&
                            Boolean(activeHoveredRefItem.nodeId))) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="otv-ref-hovercard-remove"
                            data-testid="dock-ref-hovercard-remove"
                            aria-label={
                              activeHoveredRefItem.sourceKind === 'node'
                                ? isZh
                                  ? '擦除引用并断开连线'
                                  : 'Remove reference & disconnect'
                                : isZh
                                  ? '移除参考素材'
                                  : 'Remove reference'
                            }
                            title={
                              activeHoveredRefItem.sourceKind === 'node'
                                ? isZh
                                  ? '擦除引用并断开连线'
                                  : 'Remove reference & disconnect'
                                : isZh
                                  ? '移除参考素材'
                                  : 'Remove reference'
                            }
                            icon={<RiCloseLine size={12} aria-hidden="true" />}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveReference(activeHoveredRefItem);
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })(),
              portalContainer ?? document.body,
            )}

            {/* Explicit + 上传 & 画布参考 & 预设提示词 & Video pinnable pills */}
            <Button
              type="button"
              variant="plain"
              className="otv-dock-add-ref-btn"
              data-testid="dock-upload-ref-btn"
              onClick={() => uploadRef.current?.click()}
            >
              <RiAddLine size={13} aria-hidden="true" />
              <span>{isZh ? '上传' : 'Upload'}</span>
            </Button>

            <div className="otv-popover-anchor">
              <Button
                ref={triggerRefHandlers['add-ref']}
                type="button"
                variant="plain"
                className={cn('otv-dock-add-ref-btn', openPop?.kind === 'add-ref' && 'active')}
                aria-expanded={openPop?.kind === 'add-ref'}
                data-testid="dock-add-ref-btn"
                aria-label={isZh ? '添加参考素材，上传文件或连接画布节点' : 'Add reference by uploading a file or linking a canvas node'}
                onClick={() =>
                  setOpenPop((prev) => (prev?.kind === 'add-ref' ? null : { kind: 'add-ref' }))
                }
              >
                <RiLink size={12} aria-hidden="true" />
                <span>{isZh ? '画布参考' : 'Canvas Reference'}</span>
              </Button>

              {openPop?.kind === 'add-ref' && (
                <DockPopoverPortal
                  kind="add-ref"
                  triggerRefs={triggerRefs}
                  dockRef={dockRef}
                  popoverRef={popoverRef}
                  anchorStyle={anchorStyle}
                  className="otv-dock-popover-add-ref"
                  dataTestId="dock-add-ref-popover"
                >
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-mention-item"
                    onClick={() => {
                      setOpenPop(null);
                      uploadRef.current?.click();
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                      <RiUpload2Line size={13} aria-hidden="true" />
                      <span>{isZh ? '上传本地图片 / 音视频' : 'Upload local file'}</span>
                    </span>
                  </Button>
                  <div className="otv-divider" style={{ margin: 'var(--od-space-4) 0' }} />
                  <div className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)', padding: 'var(--od-space-2) var(--od-space-6)' }}>
                    {isZh ? '连接画布节点' : 'Link Canvas Node'}
                  </div>
                  {linkableRefNodes.length > 0 ? (
                    linkableRefNodes.slice(0, 8).map((n) => {
                      const meta = nodeMentionMeta.get(n.id);
                      const mentionToken = meta?.token ?? n.data.label;
                      const displayLabel = meta?.displayLabel ?? n.data.label;
                      return (
                        <Button
                          key={n.id}
                          type="button"
                          variant="plain"
                          className="otv-mention-item"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => insertReference(mentionToken, { connectNodeId: n.id })}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)', minWidth: 0 }}>
                            <RiLink size={12} className="otv-subtle" aria-hidden="true" />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayLabel}</span>
                          </span>
                          <span className="otv-badge">{n.type}</span>
                        </Button>
                      );
                    })
                  ) : (
                    <div className="otv-dock-popover-empty">
                      {isZh ? '画布暂无其他可连接节点' : 'No other canvas nodes to link'}
                    </div>
                  )}
                </DockPopoverPortal>
              )}
            </div>

            {node.type === 'video' && pinnedVideoTools.character && (
              <Button
                type="button"
                variant="plain"
                className={cn('otv-dock-add-ref-btn', (node.data.presets?.characterIds?.length ?? 0) > 0 && 'active')}
                data-dock-presets-trigger="true"
                aria-expanded={shortcutOpen('pinned', 'character')}
                onClick={(event) => toggleShortcut('pinned', 'character', event.currentTarget)}
              >
                <RiUserAddLine size={12} aria-hidden="true" />
                <span>{isZh ? '角色库' : 'Characters'}</span>
                {(node.data.presets?.characterIds?.length ?? 0) > 0 && (
                  <span className="otv-dock-count-dot">{node.data.presets?.characterIds?.length}</span>
                )}
              </Button>
            )}

            {node.type === 'video' && pinnedVideoTools.camera && (
              <Button
                type="button"
                variant="plain"
                className={cn('otv-dock-add-ref-btn', hasSelectedCameraPreset && 'active')}
                data-dock-presets-trigger="true"
                aria-expanded={shortcutOpen('pinned', 'camera')}
                onClick={(event) => toggleShortcut('pinned', 'camera', event.currentTarget)}
              >
                <RiVidicon2Line size={12} aria-hidden="true" />
                <span>{isZh ? '运镜' : 'Camera'}</span>
              </Button>
            )}

            {node.type === 'video' && pinnedVideoTools.rhythm && (
              <Button
                type="button"
                variant="plain"
                className={cn('otv-dock-add-ref-btn', hasSelectedRhythmPreset && 'active')}
                data-dock-presets-trigger="true"
                aria-expanded={shortcutOpen('pinned', 'rhythm')}
                onClick={(event) => toggleShortcut('pinned', 'rhythm', event.currentTarget)}
              >
                <RiPulseLine size={12} aria-hidden="true" />
                <span>{isZh ? '节奏' : 'Rhythm'}</span>
              </Button>
            )}

            {!isAudioNode && (
              <div className="otv-popover-anchor">
                <Button
                  ref={triggerRefHandlers.presets}
                  type="button"
                  variant="plain"
                  className={cn('otv-dock-add-ref-btn', (activePresetCount > 0 || libraryOpen) && 'active')}
                  aria-expanded={libraryOpen}
                  data-testid="dock-presets-btn"
                  data-dock-presets-trigger="true"
                  onClick={(event) => {
                    triggerRefs.current.presets = event.currentTarget;
                    setOpenPop(libraryOpen ? null : { kind: 'presets', source: 'library', tab: presetPanel?.tab ?? 'style' });
                  }}
                >
                  <RiTextSnippet size={12} aria-hidden="true" />
                  <span>{isZh ? '预设提示词' : 'Presets'}</span>
                  {activePresetCount > 0 && <span className="otv-dock-count-dot">{activePresetCount}</span>}
                </Button>

                {presetPanel && (
                  <DockPopoverPortal
                    key={presetPanel.source}
                    kind="presets"
                    triggerRefs={triggerRefs}
                    dockRef={dockRef}
                    popoverRef={popoverRef}
                    anchorStyle={anchorStyle}
                    repositionKey={`${presetPanel.tab}:${activePresetCount}`}
                    className="otv-dock-popover-presets"
                    dataTestId="dock-presets-popover"
                  >
                    <DockPresetsPopoverContent
                      activeTab={presetPanel.tab}
                      locale={locale}
                      allPresets={allPresets}
                      categoryCounts={categoryPresetCounts}
                      activePresetCount={activePresetCount}
                      promptValue={promptValue}
                      isPresetSelected={isPresetSelected}
                      onSelectTab={libraryOpen ? (tab) => setOpenPop({ kind: 'presets', source: 'library', tab }) : undefined}
                      onSelectPreset={applyMaterialPreset}
                      onSelectQuickPrompt={(prompt) => {
                        updateNode(node.id, { prompt }, true, true);
                        setOpenPop(null);
                      }}
                      onClearPresets={clearMaterialPresets}
                    />
                  </DockPopoverPortal>
                )}
              </div>
            )}

            {node.type === 'image' && activeImageScenario && (
              <span className="otv-dock-scenario-active-pill" data-testid="dock-active-scenario-pill">
                <RiLandscapeLine size={11} aria-hidden="true" />
                <span>{isZh ? activeImageScenario.labelZh : activeImageScenario.labelEn}</span>
                <Button
                  type="button"
                  variant="plain"
                  className="otv-dock-scenario-active-close"
                  aria-label={isZh ? '取消当前图片模式' : 'Clear image scenario'}
                  onClick={() => handleSelectImageScenario(null)}
                >
                  <RiCloseLine size={10} aria-hidden="true" />
                </Button>
              </span>
            )}

            {node.type === 'video' && (
              <div className="otv-popover-anchor">
                <Button
                  ref={triggerRefHandlers['top-more']}
                  type="button"
                  variant="plain"
                  className={cn('otv-dock-add-ref-btn', openPop?.kind === 'top-more' && 'active')}
                  aria-expanded={openPop?.kind === 'top-more'}
                  data-testid="dock-top-more-btn"
                  onClick={() =>
                    setOpenPop((prev) => (prev?.kind === 'top-more' ? null : { kind: 'top-more' }))
                  }
                >
                  <RiMoreLine size={12} aria-hidden="true" />
                  <span>{isZh ? '更多' : 'More'}</span>
                </Button>

                {openPop?.kind === 'top-more' && (
                  <DockPopoverPortal
                    kind="top-more"
                    triggerRefs={triggerRefs}
                    dockRef={dockRef}
                    popoverRef={popoverRef}
                    anchorStyle={anchorStyle}
                    className="otv-dock-popover-top-more"
                    dataTestId="dock-top-more-popover"
                  >
                    <div className="otv-top-more-list">
                      {(
                        [
                          { key: 'character', label: isZh ? '角色库' : 'Characters', icon: <RiUserAddLine size={13} aria-hidden="true" />, tab: 'character' as const },
                          { key: 'camera', label: isZh ? '运镜' : 'Camera', icon: <RiVidicon2Line size={13} aria-hidden="true" />, tab: 'camera' as const },
                          { key: 'rhythm', label: isZh ? '节奏' : 'Rhythm', icon: <RiPulseLine size={13} aria-hidden="true" />, tab: 'rhythm' as const },
                        ] as const
                      ).map((entry) => {
                        const pinned = pinnedVideoTools[entry.key];
                        return (
                          <div key={entry.key} className="otv-top-more-row">
                            <Button
                              type="button"
                              variant="plain"
                              className="otv-mention-item otv-top-more-action"
                              data-dock-presets-trigger="true"
                              onClick={() => {
                                const trigger = triggerRefs.current['top-more'];
                                if (trigger) toggleShortcut('more', entry.tab, trigger);
                              }}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                                {entry.icon}
                                <span>{entry.label}</span>
                              </span>
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className={cn('otv-top-more-pin', pinned && 'is-pinned')}
                              aria-label={pinned ? (isZh ? '取消固定到快捷栏' : 'Unpin') : (isZh ? '固定到快捷栏' : 'Pin to bar')}
                              title={pinned ? (isZh ? '已固定到快捷栏' : 'Pinned') : (isZh ? '固定到快捷栏' : 'Pin to bar')}
                              icon={<RiPushpinLine size={12} aria-hidden="true" />}
                              onClick={() =>
                                setPinnedVideoTools((prev) => ({ ...prev, [entry.key]: !prev[entry.key] }))
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  </DockPopoverPortal>
                )}
              </div>
            )}
          </div>

          <div className="otv-dock-mini-tools">
            <div className="otv-popover-anchor">
              <Button
                ref={triggerRefHandlers['at-ref']}
                type="button"
                variant="plain"
                className={cn('otv-dock-ghost-pill', openPop?.kind === 'at-ref' && 'active')}
                aria-expanded={openPop?.kind === 'at-ref'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  atTriggerActiveRef.current = false;
                  setAtQuery('');
                  setOpenPop((prev) => (prev?.kind === 'at-ref' ? null : { kind: 'at-ref' }));
                }}
                aria-label={isZh ? '插入 @ 引用' : 'Insert @ reference'}
                title={isZh ? '引用画布节点或素材 (@)' : 'Mention canvas node or asset (@)'}
                data-testid="dock-at-ref-btn"
              >
                <RiAtLine size={12} aria-hidden="true" />
              </Button>
              {openPop?.kind === 'at-ref' && (
                <DockPopoverPortal
                  kind="at-ref"
                  triggerRefs={triggerRefs}
                  dockRef={dockRef}
                  popoverRef={popoverRef}
                  anchorStyle={anchorStyle}
                  repositionKey={atQuery}
                  className="otv-dock-popover-at-ref"
                  dataTestId="dock-at-ref-popover"
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 'var(--od-space-6)',
                      padding: 'var(--od-space-2) var(--od-space-4)',
                      marginBottom: 'var(--od-space-4)',
                    }}
                  >
                    <span className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)', fontWeight: 600 }}>
                      {isZh ? '画布节点 & 本地资产引用' : 'Canvas Nodes & Assets'}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-label={isZh ? '关闭引用浮层' : 'Close reference menu'}
                      icon={<RiCloseLine size={12} aria-hidden="true" />}
                      onClick={() => {
                        atTriggerActiveRef.current = false;
                        setOpenPop(null);
                      }}
                    />
                  </div>
                  {mentionGroupCount === 0 ? (
                    <div className="otv-dock-popover-empty">
                      {isZh ? '暂无可引用的节点或资产' : 'No nodes or assets available to reference'}
                    </div>
                  ) : (
                    <div className="otv-dock-popover-scroll-tight">
                      {filteredAttachedThumbs.length > 0 && (
                        <>
                          {mentionGroupCount > 1 && (
                            <div className="otv-mention-section-label">
                              {isZh ? '当前参考素材' : 'Attached References'}
                            </div>
                          )}
                          {filteredAttachedThumbs.map((item) => (
                            <Button
                              key={item.id}
                              type="button"
                              variant="plain"
                              className="otv-mention-item"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => insertReference(item.token)}
                            >
                              <span className="otv-mention-option-main">
                                {item.kind === 'image' && item.url ? (
                                  <MediaThumbnail
                                    src={item.url}
                                    alt={item.slotLabel}
                                    className="otv-mention-option-thumb"
                                  />
                                ) : null}
                                <span className="otv-mention-option-text">
                                  <span className="otv-mention-option-title">{item.slotLabel}</span>
                                  <span className="otv-mention-option-sub">{item.label}</span>
                                </span>
                              </span>
                              <span className="otv-badge otv-badge-accent">#{item.slotIndex}</span>
                            </Button>
                          ))}
                        </>
                      )}
                      {filteredRefNodes.length > 0 && (
                        <>
                          {mentionGroupCount > 1 && (
                            <div className="otv-mention-section-label">
                              {isZh ? '画布节点' : 'Canvas Nodes'}
                            </div>
                          )}
                          {filteredRefNodes.map((n) => {
                            const out = n.data.outputAssets?.[0];
                            const thumbUrl =
                              out?.kind === 'image'
                                ? api.getAssetFileUrl(activeProjectId, out)
                                : undefined;
                            const meta = nodeMentionMeta.get(n.id);
                            const mentionToken = meta?.token ?? n.data.label;
                            const displayLabel = meta?.displayLabel ?? n.data.label;
                            return (
                              <Button
                                key={n.id}
                                type="button"
                                variant="plain"
                                className="otv-mention-item"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => insertReference(mentionToken, { connectNodeId: n.id })}
                              >
                                <span className="otv-mention-option-main">
                                  {thumbUrl ? (
                                    <MediaThumbnail
                                      src={thumbUrl}
                                      alt={displayLabel}
                                      className="otv-mention-option-thumb"
                                    />
                                  ) : null}
                                  <span className="otv-mention-option-title">{displayLabel}</span>
                                </span>
                                <span className="otv-badge">{n.type}</span>
                              </Button>
                            );
                          })}
                        </>
                      )}
                      {filteredUnattachedAssets.length > 0 && (
                        <>
                          {mentionGroupCount > 1 && (
                            <div className="otv-mention-section-label">
                              {isZh ? '项目素材库' : 'Project Assets'}
                            </div>
                          )}
                          {filteredUnattachedAssets.map((a) => {
                            const thumbUrl =
                              a.kind === 'image'
                                ? api.getAssetFileUrl(activeProjectId, a)
                                : undefined;
                            const kind: PromptMentionKind =
                              a.kind === 'image' || a.kind === 'video' || a.kind === 'audio'
                                ? a.kind
                                : 'other';
                            const cleanTitle = formatFallbackMentionLabel(a.name, kind, isZh);
                            return (
                              <Button
                                key={a.relativePath}
                                type="button"
                                variant="plain"
                                className="otv-mention-item"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => insertReference(a.name, { attachAsset: a })}
                              >
                                <span className="otv-mention-option-main">
                                  {thumbUrl ? (
                                    <MediaThumbnail
                                      src={thumbUrl}
                                      alt={cleanTitle}
                                      className="otv-mention-option-thumb"
                                    />
                                  ) : null}
                                  <span className="otv-mention-option-text">
                                    <span className="otv-mention-option-title">{cleanTitle}</span>
                                    {cleanTitle !== a.name && (
                                      <span className="otv-mention-option-sub">{a.name}</span>
                                    )}
                                  </span>
                                </span>
                                <span className="otv-badge otv-badge-cyan">{a.kind}</span>
                              </Button>
                            );
                          })}
                        </>
                      )}
                    </div>
                  )}
                </DockPopoverPortal>
              )}
            </div>

            <Button
              type="button"
              variant="plain"
              className={cn('otv-dock-ghost-pill', promptExpanded && 'active')}
              data-testid="dock-expand-prompt-btn"
              aria-label={promptExpanded ? (isZh ? '收起输入框' : 'Collapse editor') : (isZh ? '展开输入框' : 'Expand editor')}
              title={promptExpanded ? (isZh ? '收起输入框' : 'Collapse editor') : (isZh ? '展开输入框' : 'Expand editor')}
              onClick={() => {
                setOpenPop(null);
                setPromptExpanded((v) => !v);
              }}
            >
              {promptExpanded ? <RiCollapseDiagonalLine size={12} aria-hidden="true" /> : <RiExpandDiagonalLine size={12} aria-hidden="true" />}
            </Button>
          </div>
        </div>

        {/* Inline Mention Prompt Area inside the composer box */}
        <div
          data-run-input={input.active === 'prompt' ? 'prompt' : undefined}
          className={cn('otv-dock-prompt-area otv-dock-prompt-stage', promptExpanded && 'is-expanded')}
          style={{ position: 'relative' }}
        >
          <PromptMentionEditor
            ref={promptEditorRef}
            value={promptValue}
            refs={promptMentionRefs}
            isZh={isZh}
            expanded={promptExpanded}
            ariaLabel={isAudioNode ? (isZh ? '音频脚本与描述' : 'Audio prompt') : isZh ? '节点提示词' : 'Node prompt'}
            onChange={handlePromptChange}
            onAtTrigger={handleAtTrigger}
            onSubmit={handleRun}
            onLocateNode={handleLocateNode}
            onEditorMouseDown={() => {
              if (openPop && openPop.kind !== 'at-ref') {
                setOpenPop(null);
              } else if (openPop?.kind === 'at-ref' && !atTriggerActiveRef.current) {
                setOpenPop(null);
              }
            }}
            placeholder={
              node.type === 'text'
                ? isZh
                  ? '描述你想要的故事、场景或角色设定。例如：一个来自未来的机器人，在城市屋顶看日落…'
                  : 'Describe your story, scene, or character. e.g. A futuristic robot watching the sunset on a rooftop…'
                : node.type === 'script'
                  ? isZh
                    ? '描述剧情片段、故事，为你生成分镜脚本（输入 @ 引用素材）'
                    : 'Describe a story beat or plot to generate a storyboard script (type @ to reference)'
                  : node.type === 'director'
                    ? isZh
                      ? '输入故事创意或剧本大纲，自动拆解分镜工作流（输入 @ 引用素材）'
                      : 'Describe your story premise to auto-build a storyboard workflow (type @ to reference)'
                    : node.type === 'image'
                      ? isZh
                        ? '描述你想要生成的画面，@ 引用素材'
                        : 'Describe the image you want to generate, type @ to reference assets'
                      : node.type === 'video'
                        ? isZh
                          ? '描述你想要生成的画面，@ 引用素材'
                          : 'Describe the video scene and motion, type @ to reference assets'
                        : isAudioNode
                          ? isZh
                            ? '描述你想要的音频效果，可用 @ 引用音频'
                            : 'Describe the audio, dialogue, or music you want, type @ to reference audio'
                          : isZh
                            ? '描述你想生成的画面、运镜或对白，输入 @ 引用画布节点或参考素材（Cmd/Ctrl+Enter 运行）…'
                            : 'Describe frame, motion, or dialogue, type @ to reference nodes or assets (Cmd/Ctrl+Enter to run)…'
            }
          />
          <div className="otv-dock-prompt-meta">
            {isAudioNode && !isRunBlocked && (
              <span>{isZh ? '预估费用，实扣以结算为准' : 'Estimate only. Final charge may vary.'}</span>
            )}
            <span
              className="otv-dock-char-count"
              title={hasPromptLimit
                ? (isZh ? '已输入字数 / 字数上限' : 'Characters entered / limit')
                : (isZh ? '已输入字数' : 'Characters entered')}
            >
              {hasPromptLimit ? `${promptLength}/${maxTextLength}` : promptLength}
            </span>
          </div>
        </div>

        {dockControlVisibility.showNegativeAndSeed && showNegative && (
          <Input
            type="text"
            size="small"
            value={node.data.negativePrompt ?? ''}
            onChange={(e) => updateNode(node.id, { negativePrompt: e.target.value })}
            placeholder={isZh ? '负向提示词（例如：低画质、畸形手指、水印）…' : 'Negative prompt (e.g. blurry, watermark)…'}
            aria-label={isZh ? '负向提示词' : 'Negative prompt'}
          />
        )}
        </div>

        {referencePatch ? (
          <FrameConflict action={input.action} active={input.active === 'reference'} nextLabel={nextLabel}
            onSwitch={() => handleSelectMode('reference-to-video')} />
        ) : conflict && (
          <div role="alert" className="otv-dock-status-banner" data-testid="dock-lipsync-conflict">
            {conflict.message}
          </div>
        )}
        {mediaIssue && (
          <div role="alert" className="otv-dock-status-banner" data-testid="dock-invalid-media-banner">
            <div className="otv-muted">{mediaIssue.message}</div>
            {activeProjectId && activeCanvasId && (
              <div className="otv-dock-status-banner-actions">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-testid="dock-recheck-media-btn"
                  loading={recheckingMedia}
                  onClick={() => {
                    if (recheckingMedia) return;
                    setRecheckingMedia(true);
                    void refreshCanvasMediaHealth(activeProjectId, activeCanvasId)
                      .then((nextHealth) => {
                        const stillInvalid = validateCanvasNodeMediaHealth(canvas, node, {
                          locale,
                          entities: activeProjectEntities,
                          mediaHealth: nextHealth,
                        });
                        if (stillInvalid) {
                          pushToast(stillInvalid.message, 'warning');
                        }
                      })
                      .finally(() => setRecheckingMedia(false));
                  }}
                >
                  {translations.workspace.recheckMedia}
                </Button>
              </div>
            )}
          </div>
        )}
        {invalidUpscale && (
          <div role="alert" className="otv-muted">{upscaleWarning}</div>
        )}
        {!nodeModelCheck.ready && !catalogPending && (
          <div
            data-testid="dock-model-unavailable-banner"
            className="otv-dock-status-banner"
          >
            <div className="otv-muted">{nodeModelCheck.reason}</div>
            <div className="otv-dock-status-banner-actions">
              {nodeModelCheck.requiresSignIn && canLogin ? (
                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  icon={<RiLoginBoxLine size={11} aria-hidden="true" />}
                  onClick={() => void loginOpenDesign({ hookId: 'model_manager_signin' })}
                >
                  {isZh ? '登录 OpenDesign' : 'Sign in'}
                </Button>
              ) : nodeModelCheck.suggestedModel ? (
                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  onClick={() => {
                    const target = nodeModelCheck.suggestedModel!;
                    // An automatic model suggestion never confirms a carried speech ID.
                    const reconciled = node.type === 'audio' ? {} : reconcileNodeParamsForModel(node.type, node.data, target);
                    updateNode(node.id, {
                      model: target.id,
                      providerId: target.providerId,
                      ...reconciled,
                    });
                  }}
                >
                  {isZh
                    ? `切换为 ${nodeModelCheck.suggestedModel.displayName}`
                    : `Switch to ${nodeModelCheck.suggestedModel.displayName}`}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  onClick={() => {
                    setModelTab(nodeModality);
                    setOpenPop({ kind: 'models' });
                  }}
                >
                  {isZh ? '换一个可用模型' : 'Switch to an available model'}
                </Button>
              )}
              {!isCloud() && <>{nodeModelCheck.canSwitchWorkspace && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-testid="dock-switch-workspace-btn"
                  onClick={() => openSettings('account')}
                >
                  {isZh ? '切换工作区' : 'Switch workspace'}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => openSettings('providers')}
              >
                {isZh ? '配置自带 Key' : 'Configure your own API key'}
              </Button></>}
            </div>
          </div>
        )}

        {showCatalogErrorNotice && (
          <div
            data-testid="dock-catalog-error-notice"
            className="otv-dock-status-banner"
          >
            <div className="otv-muted">
              {isZh
                ? '工作区模型目录加载失败，请重新加载目录后再运行。'
                : 'Could not load the workspace model catalog. Reload the catalog before running.'}
            </div>
            <div className="otv-dock-status-banner-actions">
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="dock-catalog-retry-btn"
                onClick={() => {
                  if (accountStatus?.error) void refreshAccount(true);
                  else void refreshModels({ refresh: true, manual: true });
                }}
              >
                {isZh ? '重新加载目录' : 'Retry catalog'}
              </Button>
            </div>
          </div>
        )}

        </div>
        <div className="otv-dock-footer-bar">
          <div className="otv-dock-footer-controls">
            {/* Model Picker */}
            <div className="otv-popover-anchor">
              <Button
                ref={triggerRefHandlers.models}
                type="button"
                variant="plain"
                className="otv-dock-inline-btn"
                aria-expanded={openPop?.kind === 'models'}
                data-testid="dock-models-btn"
                onClick={() => {
                  setModelTab(getModalityForNode(node.type));
                  setOpenPop((prev) => (prev?.kind === 'models' ? null : { kind: 'models' }));
                }}
              >
                <ModelAvatar
                  modelId={modelId ?? ''}
                  providerId={currentModel?.providerId}
                  size="xs"
                  preferMark
                />
                <span className="otv-dock-inline-label">{shortModelLabel}</span>
                {effectiveModelPresentation?.tags[0] && (
                  <span
                    className="otv-dock-model-dot"
                    data-tone={effectiveModelPresentation.tags[0].tone}
                    aria-hidden="true"
                  />
                )}
                <RiArrowDownSLine size={11} className="otv-subtle" aria-hidden="true" />
              </Button>

              {!isRunning && !isRunBlocked && canvas && effectiveModel && activeVideoMode && (
                <DockPortraitHint canvasId={canvas.id} nodeId={node.id} model={effectiveModel} mode={activeVideoMode} />
              )}
              {openPop?.kind === 'models' && (
                <DockPopoverPortal
                  kind="models"
                  triggerRefs={triggerRefs}
                  dockRef={dockRef}
                  popoverRef={popoverRef}
                  anchorStyle={anchorStyle}
                  repositionKey={`${modelTab}:${modelSearch}:${activeVideoMode ?? ''}`}
                  className="otv-dock-popover-models"
                  dataTestId="dock-models-popover"
                >
                  <DockModelPickerContent
                    isZh={isZh}
                    modelTab={modelTab}
                    onModelTabChange={(tab) => {
                      setModelTab(tab);
                      trackUiClick('node_dock', 'switch_model_tab', {
                        option_value: tab,
                        node_type: node.type,
                      });
                    }}
                    modelSearch={modelSearch}
                    onModelSearchChange={setModelSearch}
                    filteredModels={compatibleModels}
                    incompatibleModels={incompatibleModels}
                    activeModeLabel={
                      node.type === 'video' && modelTab === 'video' && activeVideoMode
                        ? getGenerationModeLabel(activeVideoMode, isZh)
                        : undefined
                    }
                    localAgentModels={filteredLocalAgentModels}
                    currentModel={currentModel}
                    canLogin={canLogin}
                    providers={providers}
                    accountStatus={accountStatus}
                    pricing={pricing}
                    plan={plan}
                    upgradeEntryId={pickerUpgradeEntryId}
                    onUpgradeEntryIdRotated={setPickerUpgradeEntryId}
                    onSignIn={() => {
                      setOpenPop(null);
                      void loginOpenDesign({ hookId: 'model_manager_signin' });
                    }}
                    onOpenLocalH3Settings={() => {
                      setOpenPop(null);
                      useAppStore.getState().openSettings('local-h3');
                    }}
                    onOpenLocalAgentsSettings={() => {
                      setOpenPop(null);
                      useAppStore.getState().openSettings('local');
                    }}
                    onSelectModel={(m, selectionPlan) => {
                      const nextPatch: Partial<CanvasNode['data']> = { model: m.id, providerId: m.providerId };
                      let crossModeToast: string | undefined;
                      if (node.type === 'audio') {
                        const normalizedModes = audioModesFor(m);
                        const currentAudioMode = node.data.mode
                          ? normalizeAudioMode(node.data.mode, node.data.audioTrackKind)
                          : undefined;
                        if (normalizedModes.length && (!currentAudioMode || !normalizedModes.includes(currentAudioMode))) {
                          const nextMode = normalizedModes[0];
                          nextPatch.mode = nextMode;
                          if (nextMode === 'text-to-speech') nextPatch.audioTrackKind = 'voiceover';
                          else if (nextMode === 'text-to-sfx') nextPatch.audioTrackKind = 'sfx';
                          else if (nextMode === 'text-to-music') nextPatch.audioTrackKind = 'bgm';
                        }
                      } else if (node.type === 'image' && m.supportedModes?.length) {
                        const normalizedModes = m.supportedModes.map((sm) => normalizeImageMode(sm));
                        const currentImageMode = node.data.mode ? normalizeImageMode(node.data.mode) : undefined;
                        if (normalizedModes.length === 1 || !currentImageMode || !normalizedModes.includes(currentImageMode)) {
                          nextPatch.mode = normalizedModes[0];
                        }
                      } else if (node.type === 'video' && m.modality === 'video') {
                        const effectivePlan = selectionPlan ?? resolveVideoModelSelectionPlan({
                          model: m, currentMode: activeVideoMode ?? 'text-to-video', media: videoMediaInputs, isZh,
                        });
                        if (effectivePlan.modeChanged) {
                          nextPatch.mode = effectivePlan.targetMode;
                          crossModeToast = effectivePlan.toastMessage;
                        }
                      }
                      if (node.type === 'image' || node.type === 'video') {
                        Object.assign(nextPatch, reconcileDockParams({ ...node.data, ...nextPatch }, m));
                      }
                      selectModel(m, nextPatch);
                      if (crossModeToast) pushToast(crossModeToast, 'info');
                    }}
                  />
                </DockPopoverPortal>
              )}
            </div>

            <span className="otv-dock-sep" aria-hidden="true" />

            {/* Mode Picker */}
            <div className="otv-popover-anchor">
              <Button
                ref={triggerRefHandlers.modes}
                type="button"
                variant="plain"
                className="otv-dock-inline-btn"
                aria-expanded={openPop?.kind === 'modes'}
                data-testid="dock-modes-btn"
                onClick={() =>
                  setOpenPop((prev) => (prev?.kind === 'modes' ? null : { kind: 'modes' }))
                }
              >
                {displayedMode && <GenerationModeIcon mode={displayedMode.id} />}
                <span>{displayedMode?.label}</span>
                <RiArrowDownSLine size={11} className="otv-subtle" aria-hidden="true" />
              </Button>
              {openPop?.kind === 'modes' && (
                <DockPopoverPortal
                  kind="modes"
                  triggerRefs={triggerRefs}
                  dockRef={dockRef}
                  popoverRef={popoverRef}
                  anchorStyle={anchorStyle}
                  className="otv-dock-popover-modes"
                  dataTestId="dock-modes-popover"
                >
                  {(node.type === 'video' || node.type === 'image') && (
                    <div className="otv-dock-popover-header">
                      {node.type === 'video'
                        ? isZh ? '视频生成模式' : 'Video Generation Mode'
                        : isZh ? '图片生成模式' : 'Image Generation Mode'}
                    </div>
                  )}
                  {modeOptions.length > 0 ? (
                    modeOptions.map((m) => (
                      <Button
                        key={m.id}
                        type="button"
                        variant="plain"
                        className={cn('otv-mention-item', displayedMode?.id === m.id && 'active')}
                        onClick={() => handleSelectMode(m.id)}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                          <GenerationModeIcon mode={m.id} />
                          <span>{m.label}</span>
                        </span>
                        {displayedMode?.id === m.id && <RiCheckLine size={13} aria-hidden="true" />}
                      </Button>
                    ))
                  ) : (
                    <div className="otv-dock-popover-empty">
                      {isZh ? '暂无可用模式' : 'No modes available'}
                    </div>
                  )}
                </DockPopoverPortal>
              )}
            </div>

            {dockControlVisibility.showParamsButton && (
              <>
            <span className="otv-dock-sep" aria-hidden="true" />

            {/* Aspect / Resolution / Duration / Audio / Batch / Multi-take Popover */}
            <div className="otv-popover-anchor">
              <Button
                ref={triggerRefHandlers.params}
                type="button"
                variant="plain"
                className={`otv-dock-inline-btn${aspectMismatch ? ' has-aspect-warning' : ''}`}
                aria-expanded={openPop?.kind === 'params'}
                title={
                  aspectMismatch
                    ? translations.canvasAudit.aspectMismatchTooltip(
                        aspectMismatch.actual,
                        aspectMismatch.expected,
                        aspectMismatch.width,
                        aspectMismatch.height,
                      )
                    : undefined
                }
                onClick={() =>
                  setOpenPop((prev) => (prev?.kind === 'params' ? null : { kind: 'params' }))
                }
                data-testid="dock-params-btn"
              >
                {aspectMismatch && (
                  <RiAlertLine
                    size={12}
                    className="otv-dock-aspect-warn-icon"
                    aria-hidden="true"
                  />
                )}
                {node.type === 'image' || node.type === 'video' ? (
                  <RatioGlyph ratio={String(aspectLabel)} size={12} />
                ) : isTextOnlyNode ? (
                  <RiStackLine size={12} aria-hidden="true" />
                ) : (
                  <RiEqualizerLine size={12} aria-hidden="true" />
                )}
                <span>
                  {(() => {
                    if (isTextOnlyNode) {
                      return formatTextNodeTakeButtonLabel(currentTake, takes.length, isZh);
                    }
                    const countVal = Math.max(1, Math.min(4, Math.round(node.data.batchCount ?? 1)));
                    if (upscaler) {
                      return node.data.resolution?.toUpperCase() ?? (scaleOptions ? `${node.data.outscale ?? 2}×` : '1080P');
                    }
                    if (isAudioNode) {
                      return supportsTtsVoice
                        ? `${voiceLabel} · ${audioTrackRoleLabel}`
                        : `${audioTrackRoleLabel}${node.data.durationSec ? ` · ${node.data.durationSec}s` : ''}`;
                    }
                    const resText = (node.data.resolution ?? allowedResolutions[0] ?? (node.type === 'image' ? '2K' : '720p')).toUpperCase();
                    const arText = aspectLabel === 'auto' ? (isZh ? '自适应' : 'Auto') : aspectLabel;
                    if (node.type === 'video') {
                      const durText = `${node.data.durationSec ?? allowedDurations[0] ?? 5}s`;
                      return `${arText} · ${resText} · ${durText} · ${isZh ? `${countVal}个` : `${countVal}×`}`;
                    }
                    return `${arText} · ${resText} · ${isZh ? `${countVal}张` : `${countVal}×`}`;
                  })()}
                </span>
                {node.type === 'video' && !upscaler && (
                  effectiveModelPresentation?.audioCapability === 'always-on' ||
                  (effectiveModelPresentation?.audioCapability !== 'unsupported' && node.data.generateAudio) ? (
                    <RiVolumeUpLine size={12} aria-hidden="true" className="otv-subtle" />
                  ) : (
                    <RiVolumeMuteLine size={12} aria-hidden="true" className="otv-subtle" />
                  )
                )}
                <RiArrowDownSLine size={11} className="otv-subtle" aria-hidden="true" />
              </Button>

              {openPop?.kind === 'params' && (
                <DockPopoverPortal
                  kind="params"
                  triggerRefs={triggerRefs}
                  dockRef={dockRef}
                  popoverRef={popoverRef}
                  anchorStyle={anchorStyle}
                  className="otv-dock-popover-params"
                  dataTestId="dock-params-popover"
                >
                  {(() => {
                    const takeSpecsNode =
                      (node.type === 'video' || node.type === 'image') && visualTake ? (
                        <>
                          {output && (
                            <div className="otv-form-stack" data-testid="take-specs">
                              <div className="otv-form-row">
                                <span>v{currentTake + 1} {isZh ? '实测' : 'File'}</span>
                                <span>{measuredSpecs(node.type, isZh, output.width, output.height, outputDuration(node.data))}</span>
                              </div>
                              <div className="otv-form-row">
                                <span>{isZh ? '提交规格' : 'Submitted'}</span>
                                <span>{requestSpecs(visualTake, node.type === 'video') || (isZh ? '未知' : 'Unknown')}</span>
                              </div>
                              <div className="otv-subtle" style={{ overflowWrap: 'anywhere' }}>
                                {[
                                  formatShortModelName(visualTake.modelId, models),
                                  modeOptions.find((option) => option.id === visualTake.mode)?.label ?? visualTake.mode,
                                ].filter(Boolean).join(' · ')}
                              </div>
                            </div>
                          )}
                          <div className="otv-form-row">
                            <span>{isZh ? '下次生成' : 'Next run'}</span>
                            <span>{requestSpecs(node.data, node.type === 'video') || (isZh ? '默认' : 'Default')}</span>
                          </div>
                        </>
                      ) : null;

                    if (node.type === 'video') {
                      return (
                        <VideoSpecPopoverContent
                          isZh={isZh}
                          node={node}
                          effectiveModel={effectiveModel}
                          takes={takes}
                          currentTake={currentTake}
                          cost={cost}
                          isRunning={isRunning}
                          onSelectTake={handleSelectTake}
                          allowedAspectRatios={allowedAspectRatios}
                          aspectLock={aspectLock}
                          effectiveAspectRatio={effectiveAspect.targetRatio}
                          aspectSource={effectiveAspect.source}
                          canvasTargetAspect={canvasTargetAspect}
                          aspectMismatch={aspectMismatch}
                          allowedResolutions={allowedResolutions}
                          scaleOptions={scaleOptions}
                          invalidUpscale={Boolean(invalidUpscale)}
                          upscaleWarning={upscaleWarning}
                          upscaler={upscaler}
                          takeSpecsContent={takeSpecsNode}
                          allowedDurations={allowedDurations}
                          onUpdateNode={(patch) => updateNode(node.id, patch)}
                          onSelectAspectRatio={(nextAspect) => {
                            const reconciled = reconcileDockParams(
                              { ...node.data, aspectRatio: nextAspect },
                              effectiveModel,
                            );
                            updateNode(node.id, { aspectRatio: nextAspect, ...reconciled });
                          }}
                        />
                      );
                    }
                    if (node.type === 'image') {
                      return (
                        <ImageSpecPopoverContent
                          isZh={isZh}
                          node={node}
                          effectiveModel={effectiveModel}
                          takes={takes}
                          currentTake={currentTake}
                          cost={cost}
                          isRunning={isRunning}
                          onSelectTake={handleSelectTake}
                          allowedAspectRatios={allowedAspectRatios}
                          aspectLock={aspectLock}
                          effectiveAspectRatio={effectiveAspect.targetRatio}
                          aspectSource={effectiveAspect.source}
                          canvasTargetAspect={canvasTargetAspect}
                          aspectMismatch={aspectMismatch}
                          allowedResolutions={allowedResolutions}
                          scaleOptions={scaleOptions}
                          invalidUpscale={Boolean(invalidUpscale)}
                          upscaleWarning={upscaleWarning}
                          upscaler={upscaler}
                          takeSpecsContent={takeSpecsNode}
                          onUpdateNode={(patch) => updateNode(node.id, patch)}
                          onSelectAspectRatio={(nextAspect) => {
                            const reconciled = reconcileDockParams(
                              { ...node.data, aspectRatio: nextAspect },
                              effectiveModel,
                            );
                            updateNode(node.id, { aspectRatio: nextAspect, ...reconciled });
                          }}
                        />
                      );
                    }
                    return (
                      <div className="otv-form-stack" style={{ gap: 'var(--od-space-10)' }}>
                        {takes.length > 1 && (
                          <div className="otv-form-row">
                            <span>{isZh ? '生成版本' : 'Takes'}</span>
                            <div className="otv-node-takes">
                              {takes.map((take, index) => (
                                <Button
                                  key={take.id}
                                  type="button"
                                  variant="plain"
                                  className={cn('otv-chip', currentTake === index && 'active')}
                                  aria-pressed={currentTake === index}
                                  disabled={isRunning}
                                  onClick={() => handleSelectTake(index)}
                                >
                                  v{index + 1}
                                </Button>
                              ))}
                            </div>
                          </div>
                        )}
                        {cost != null && cost > 0 && (
                          <div className="otv-form-row">
                            <span>{isZh ? '当前版本费用' : 'Current take cost'}</span>
                            <span>${cost.toFixed(4)}</span>
                          </div>
                        )}

                        {node.type === 'audio' && (
                          <>
                            {supportsTtsVoice ? (
                              <SpeechVoicePicker
                                key={[node.id, node.data.providerId, node.data.model, node.data.activeTakeIndex, voiceState.requested].join('/')}
                                state={voiceState}
                                model={effectiveModel}
                                isZh={isZh}
                                data={node.data}
                                apply={(patch) => {
                                  updateNode(node.id, patch, true, true);
                                  setOpenPop(null);
                                }}
                                cancel={() => setOpenPop(null)}
                              />
                            ) : (
                              <div>
                                <div className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)', marginBottom: 'var(--od-space-4)' }}>
                                  {isZh ? '音频时长' : 'Audio Duration'}
                                </div>
                                <div style={{ display: 'flex', gap: 'var(--od-space-4)', flexWrap: 'wrap' }}>
                                  {[3, 5, 10, 15].map((sec) => (
                                    <Button
                                      key={sec}
                                      type="button"
                                      variant="plain"
                                      className={cn('otv-chip', (node.data.durationSec ?? 5) === sec && 'active')}
                                      onClick={() => updateNode(node.id, { durationSec: sec })}
                                    >
                                      {sec}s
                                    </Button>
                                  ))}
                                </div>
                              </div>
                            )}

                            <div>
                              <div className="otv-subtle" style={{ fontSize: 'var(--od-text-xs)', marginBottom: 'var(--od-space-2)' }}>
                                {isZh ? '剪辑音轨用途' : 'Timeline Track Role'}
                              </div>
                              <div className="otv-muted" style={{ fontSize: 'var(--od-text-xs)', marginBottom: 'var(--od-space-6)' }}>
                                {isZh
                                  ? '仅用于成片剪辑混音归类，切换生成能力请使用上方模式菜单'
                                  : 'Controls stitch track mixing only; use Mode above to switch TTS/SFX/BGM'}
                              </div>
                              <div style={{ display: 'flex', gap: 'var(--od-space-4)', flexWrap: 'wrap' }}>
                                {(
                                  [
                                    { id: 'voiceover', label: isZh ? '人声对白轨' : 'Voiceover' },
                                    { id: 'bgm', label: isZh ? '背景音乐轨' : 'BGM' },
                                    { id: 'sfx', label: isZh ? '场景音效轨' : 'SFX' },
                                  ] as const
                                ).map((tk) => (
                                  <Button
                                    key={tk.id}
                                    type="button"
                                    variant="plain"
                                    className={cn('otv-chip', (node.data.audioTrackKind ?? 'voiceover') === tk.id && 'active')}
                                    onClick={() => updateNode(node.id, { audioTrackKind: tk.id })}
                                  >
                                    {tk.label}
                                  </Button>
                                ))}
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })()}
                </DockPopoverPortal>
              )}
            </div>
              </>
            )}

            {node.type === 'image' && (
              <div className="otv-popover-anchor" style={{ flexShrink: 0 }}>
                <Button
                  ref={triggerRefHandlers['image-scenarios']}
                  type="button"
                  variant="plain"
                  className={cn(
                    'otv-dock-icon-btn',
                    (openPop?.kind === 'image-scenarios' || Boolean(activeImageScenario)) && 'active',
                  )}
                  aria-expanded={openPop?.kind === 'image-scenarios'}
                  data-testid="dock-image-scenarios-btn"
                  title={
                    activeImageScenario
                      ? isZh
                        ? `图片场景模式：${activeImageScenario.labelZh}`
                        : `Image Scenario: ${activeImageScenario.labelEn}`
                      : isZh
                        ? '图片场景模式（分镜叙事 / 质感 / 机位 / 设定图）'
                        : 'Image Scenarios (Storyboard / Lighting / Angles / Sheets)'
                  }
                  aria-label={isZh ? '图片场景模式' : 'Image scenario modes'}
                  onClick={() =>
                    setOpenPop((prev) => (prev?.kind === 'image-scenarios' ? null : { kind: 'image-scenarios' }))
                  }
                >
                  <RiLandscapeLine size={13} aria-hidden="true" />
                </Button>

                {openPop?.kind === 'image-scenarios' && (
                  <DockPopoverPortal
                    kind="image-scenarios"
                    triggerRefs={triggerRefs}
                    dockRef={dockRef}
                    popoverRef={popoverRef}
                    anchorStyle={anchorStyle}
                    className="otv-dock-popover-scenarios"
                    dataTestId="dock-image-scenarios-popover"
                  >
                    <DockImageScenarioPopover
                      isZh={isZh}
                      selectedScenarioId={node.data.imageScenarioId}
                      onSelectScenario={handleSelectImageScenario}
                    />
                  </DockPopoverPortal>
                )}
              </div>
            )}
          </div>

          <div className="otv-dock-footer-actions">
            {preOptimizePrompt !== null && (
              <Button
                type="button"
                variant="plain"
                className="otv-dock-icon-btn"
                data-testid="dock-revert-optimize-btn"
                onClick={handleRevertOptimize}
                title={isZh ? '撤回提示词修改' : 'Revert prompt change'}
                aria-label={isZh ? '撤销提示词优化' : 'Revert prompt optimization'}
              >
                <RiResetLeftLine size={13} aria-hidden="true" />
              </Button>
            )}

            <Button
              type="button"
              variant="plain"
              className="otv-dock-icon-btn"
              data-loading={optimizing ? 'true' : undefined}
              data-testid="dock-optimize-prompt-btn"
              disabled={optimizing}
              onClick={() => void handleOptimizePrompt()}
              title={isZh ? '提示词优化' : 'Optimize prompt'}
              aria-label={isZh ? '提示词优化' : 'Optimize prompt'}
            >
              {optimizing ? (
                <RiLoader4Line ref={animateSpinner} size={13} className="otv-spin" aria-hidden="true" />
              ) : (
                <RiMagicLine size={13} aria-hidden="true" />
              )}
            </Button>

            <Button
              type="button"
              variant="plain"
              className="otv-dock-icon-btn"
              data-loading={translating ? 'true' : undefined}
              data-testid="dock-translate-prompt-btn"
              disabled={translating}
              onClick={() => void handleTranslatePrompt()}
              title={isZh ? '翻译提示词 (中 ⇄ 英)' : 'Translate prompt (ZH ⇄ EN)'}
              aria-label={isZh ? '翻译提示词' : 'Translate prompt'}
            >
              {translating ? (
                <RiLoader4Line ref={animateSpinner} size={13} className="otv-spin" aria-hidden="true" />
              ) : (
                <RiTranslate2 size={13} aria-hidden="true" />
              )}
            </Button>

            {dockControlVisibility.showNegativeAndSeed && (
            <div className="otv-popover-anchor">
              <Button
                ref={triggerRefHandlers.more}
                type="button"
                variant="plain"
                className={cn('otv-dock-icon-btn', (openPop?.kind === 'more' || showNegative || node.data.seed !== undefined) && 'active')}
                aria-expanded={openPop?.kind === 'more'}
                data-testid="dock-more-btn"
                onClick={() =>
                  setOpenPop((prev) => (prev?.kind === 'more' ? null : { kind: 'more' }))
                }
                title={isZh ? '负向词与随机种子' : 'Negative prompt & seed'}
                aria-label={isZh ? '负向词与随机种子' : 'Negative prompt & seed'}
              >
                <RiEqualizerLine size={13} aria-hidden="true" />
              </Button>
              {openPop?.kind === 'more' && (
                <DockPopoverPortal
                  kind="more"
                  triggerRefs={triggerRefs}
                  dockRef={dockRef}
                  popoverRef={popoverRef}
                  anchorStyle={anchorStyle}
                  className="otv-dock-popover-more"
                  dataTestId="dock-more-popover"
                >
                  <div className="otv-form-stack" style={{ gap: 'var(--od-space-8)' }}>
                    <Checkbox
                      className="otv-dock-more-check"
                      checked={showNegative}
                      onChange={(e) => setShowNegative(e.target.checked)}
                    >
                      <span>{isZh ? '显示负向提示词' : 'Show Negative Prompt'}</span>
                    </Checkbox>
                    <div className="otv-form-row">
                      <span className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>{isZh ? '随机种子' : 'Seed'}</span>
                      <InputNumber
                        size="small"
                        controls={false}
                        className="otv-dock-seed-input"
                        placeholder="Auto"
                        aria-label={isZh ? '随机种子' : 'Seed'}
                        precision={0}
                        value={typeof node.data.seed === 'number' && Number.isFinite(node.data.seed) ? node.data.seed : null}
                        onValueChange={(next) =>
                          updateNode(node.id, { seed: next !== null && Number.isFinite(next) ? Math.trunc(next) : undefined })
                        }
                      />
                    </div>
                  </div>
                </DockPopoverPortal>
              )}
            </div>
            )}

            <span
              className={cn(
                'otv-dock-run-wrap',
                isActive && 'is-running',
                ((isQueued && !queuedJob) || (!isQueued && (isRunBlocked || textEmptyBlocked))) && 'is-disabled',
              )}
              title={
                isQueued
                  ? queuedJob
                    ? qCopy.cancelQueueNoCharge
                    : qCopy.queuedWaiting
                  : conflict?.message ??
                    mediaIssue?.message ??
                    (textEmptyBlocked ? validationIssue?.message : undefined) ??
                    (voiceBlocked ? voiceLabel : undefined) ??
                    (invalidUpscale
                      ? upscaleWarning
                      : !nodeModelCheck.ready
                        ? nodeModelCheck.reason
                        : effectiveModelPresentation
                          ? isZh
                            ? `预计生成约 ${effectiveModelPresentation.etaLabel}`
                            : `Est. ~${effectiveModelPresentation.etaLabel}`
                          : undefined)
              }
            >
              {!isRunning && costLabel && <span id={costId} className="otv-dock-cost">{costLabel}</span>}
              {isQueued ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  className="otv-dock-run-btn"
                  data-testid="dock-run-btn"
                  disabled={!queuedJob}
                  title={queuedJob ? qCopy.cancelQueueNoCharge : qCopy.queuedWaiting}
                  icon={
                    queuedJob ? (
                      <RiCloseLine size={12} aria-hidden="true" />
                    ) : (
                      <RiTimeLine size={12} aria-hidden="true" />
                    )
                  }
                  onClick={() => {
                    if (!queuedJob) return;
                    trackUiClick('canvas_run', 'cancel_job', {
                      option_value: queuedJob.kind,
                      ...(activeProjectId ? { work_id: activeProjectId } : {}),
                    });
                    void cancelJob(queuedJob.id);
                  }}
                >
                  <span>{queuedJob ? qCopy.cancelQueueShort : qCopy.queued}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  aria-describedby={!isRunning && costLabel ? costId : undefined}
                  variant={isRunBlocked ? 'secondary' : 'primary'}
                  size="xs"
                  className="otv-dock-run-btn"
                  data-testid="dock-run-btn"
                  data-unavailable={isRunBlocked ? 'true' : undefined}
                  disabled={isRunBlocked || isActive || textEmptyBlocked}
                  loading={isActive}
                  icon={
                    isActive
                      ? undefined
                      : isRunBlocked
                        ? <RiLockLine size={12} aria-hidden="true" />
                        : <RiFlashlightLine size={13} aria-hidden="true" />
                  }
                  onClick={handleRun}
                >
                  <span>
                    {isActive
                      ? qCopy.generatingShort
                      : conflict
                        ? conflictAction
                        : mediaIssue
                          ? translations.workspace.replaceMedia
                          : catalogPending
                            ? catalogLabel
                            : voiceBlocked && nodeModelCheck.ready
                              ? voiceLabel
                              : isRunBlocked
                                ? !nodeModelCheck.ready && nodeModelCheck.requiresSignIn
                                  ? isZh
                                    ? '请先登录'
                                    : 'Sign in required'
                                  : isZh
                                    ? '当前不可用'
                                    : 'Unavailable'
                                : embedded && (node.data.outputAssets?.length ?? 0) > 0
                                  ? isZh
                                    ? '更新生成'
                                    : 'Update'
                                  : isZh
                                    ? '生成'
                                    : 'Generate'}
                  </span>
                </Button>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  if (promptExpanded && !embedded) {
    return (
      <ExpandedPrompt onDismiss={() => {
        setOpenPop(null);
        setPromptExpanded(false);
      }}>
        {dockNode}
      </ExpandedPrompt>
    );
  }
  return dockNode;
};

function ExpandedPrompt({ children, onDismiss }: { children: React.ReactNode; onDismiss: () => void }) {
  const backdrop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    backdrop.current?.querySelector<HTMLElement>('.otv-dock-prompt-input, .otv-dock-textarea')?.focus();
  }, []);
  return createPortal(
    <div
      ref={backdrop}
      role="dialog"
      aria-modal="true"
      className="otv-dock-expanded-backdrop nowheel"
      data-testid="dock-expanded-backdrop"
      onMouseDown={e => { if (e.target === e.currentTarget) onDismiss(); }}
      onClick={e => e.stopPropagation()}
    >
      {children}
    </div>,
    use(PortalContainer) ?? document.body,
  );
}
