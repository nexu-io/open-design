import { captureChatResponseScope } from '../utils/chatResponseScope';
import { isVerifyingPrivateOwner, subscribePrivateStorageInvalidation } from '../motion/swrCache';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import type { ScenarioDefinition, ScenarioStepDefinition } from '../../../shared/scenarios';
import type { PoolItem, PoolRef, ScenarioBundleReceipt, ScenarioRun, ScenarioRunSummary, StepIteration } from '../../../shared/scenario-runs';
import { buildScenarioRunProgress, type ScenarioLifecycleStatus, type ScenarioStepExecutionState } from '../../../shared/scenario-delivery';
import { FieldInput } from '../components/ui/FormField';
import { Menu, MenuGroup, MenuGroupLabel, MenuItem } from '../components/ui/Menu';
import type { useToast } from '../hooks/useToast';
import { captureChatSubmission } from '../motion/chatOwner';
import { usePoolUpload } from './poolUploadScope';
import { useBriefConflict } from './briefConflict';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useUnsentContent } from '../motion/unsentContent';
import { prepareReferenceImage, ReferenceImageError } from '../motion/compressReferenceImage';
import { assetUploadMessage, recordAssetUploadFailure, type AssetUploadSummary } from '../i18n/assetUploadMessages';
import { mediaEditorDestination, type StudioDestination } from '../motion/creativeStudios';
import type { PoolExportOptions } from './AssetPoolPanel';
import { assetMediaUrl } from '../../../shared/asset-library';
import { scenarioStudio, studioDeliverables } from './scenarioStudios';
import { curatedAdArtwork } from './curatedAdTemplates';
import {
  buildCampaignBoardCards,
  parseQuickProductUrl,
  quickUrlSamples,
  resolveCampaignIdentity,
  sellingAngles,
  type CampaignCreativeCard,
  type CampaignCreativeKind,
} from './studioShowcaseData';
import type { ScenarioRunApi } from './stepContract';
import { briefPresetsFor } from './steps/briefPresets';
import { PoolItemPreviewDialog, PoolThumb } from './PoolItemPreview';
import { SocialPlatformGlyph } from './steps/SocialPlatformGlyph';
import { productBrief, studioUsesProduct, type StudioProduct } from './productLibrary';
import { findStudioProduct, useLibraryProduct } from './productStore';
import { StudioProductPicker } from './StudioProductPicker';
import { consumeAdsStudioSeed, peekAdsStudioSeed, readRunVisualSeed, readSavedOutputsPanelPref, saveRunVisualSeed, writeSavedOutputsPanelPref, type PersistedVisualSeed } from './adsStudioSeed';
import { reportAdsClick, reportAdsReferenceUpload } from './adsTracking';
import { handleAdsMonetizationError, resolveScenarioMonetizationStudioId } from './adsMonetization';
import { parsePastedStoreData } from './scenarioClient';
import { restoredStudioStyle, needsProductDraft } from './studioBriefState';
import { hasPendingVideoDeliverable, hasScenarioLaunchInput, resolvePendingUrlBeforeLaunch } from './scenarioLaunch';
import { isAgentTaskActive, readAgentTask, useScenarioAgentTask, type AgentTask } from './useScenarioAgentTask';
import {
  AdsCinemaLightbox,
  mapPoolGroupToLightboxEntries,
  type CinemaLightboxState,
} from './AdsCinemaLightbox';
import { AdsEditorialBlueprint } from './AdsEditorialBlueprint';
import {
  agentTaskMessages,
  AUTOSAVE_DELAY_MS,
  briefText,
  formatZipBytes,
  groupScenarioRealOutputs,
  HANDOFF_POLL_LIMIT_MS,
  HANDOFF_POLL_MS,
  hiddenStudioPresets,
  resolveAssetChannelSpec,
  resolveSocialDimension,
  resolveSocialSceneLabel,
  restoredStatus,
  stepOutputs,
  STYLE_VISUAL_META,
  studioInputFields,
  type ScenarioStudioExportState,
} from './adsStudioViewHelpers';
import { RiAddLine, RiArrowDownSLine, RiArrowLeftLine, RiArrowRightLine, RiArrowRightSLine, RiArrowRightUpLine, RiCheckLine, RiCheckboxCircleLine, RiCloseLine, RiDownload2Line, RiEditLine, RiExternalLinkLine, RiEyeOffLine, RiFileCopyLine, RiFileTextLine, RiFilmLine, RiFullscreenLine, RiGlobalLine, RiHistoryLine, RiImage2Line, RiImageLine, RiInformationLine, RiLayoutGridLine, RiLink, RiLoader4Line, RiMovieLine, RiMusic2Line, RiPlayFill, RiSparklingLine, RiSubtractLine, RiUpload2Line } from 'open-design-ui/icons';
export { readAgentTask } from './useScenarioAgentTask';
export { deliverableState, restoredStatus, studioInputFields, type ScenarioStudioExportState } from './adsStudioViewHelpers';

export type ScenarioStudioViewProps = {
  scenario: ScenarioDefinition; designEntry?: boolean; run: ScenarioRun | null; api: ScenarioRunApi;
  toast: Pick<ReturnType<typeof useToast>, 'showToast'> & Partial<Pick<ReturnType<typeof useToast>, 'dismissToast'>>;
  poolItems: PoolItem[];
  onAddPoolItems(items: { ref: PoolRef; label?: string; tags?: string[]; stepId?: string | null; source: PoolItem['source'] }[]): Promise<string[]>;
  onRemovePoolItem(poolItemId: string): Promise<void>;
  onRegisterFlush?(flush: (() => Promise<boolean>) | null): void;
  onOpenDesignProject(id: string): void; onOpenMotionProject(id: string): Promise<boolean>;
  onOpenStudioScene?(target: StudioDestination, prompt: string): void;
  onCopyAgentPrompt(customPrompt?: string): Promise<boolean>;
  onRunInSuperAgent?(idea?: string, submission?: ReturnType<typeof captureChatSubmission>): Promise<{ chatId: string; runId: string | null } | null>;
  onOpenAgentChat?(chatId: string): void;
  onExportBundle(options?: PoolExportOptions): Promise<ScenarioBundleReceipt | null>;
  onDownloadBundle?(): Promise<void>; exportState?: ScenarioStudioExportState | null; exportingBundle: boolean;
  agentUnavailableReason?: string | null; onCreateProductDraft?(brief: Record<string, string>): Promise<ScenarioRun>;
  onSwitchToManual?: () => void; onOpenStepInManual?: (stepId: string) => void;
  onRetryStep?(stepId: string, iteration: StepIteration | null): Promise<void>;
  outputsFocusSignal?: number;
  onProgressSync?(next: { runId: string; lifecycle: ScenarioLifecycleStatus; hasActivity: boolean } | null): void;
  runs?: ScenarioRunSummary[]; runsLoading?: boolean; onLoadRuns?(): void; onSelectRun?(runId: string): void;
  onNewRun?(): void; onOpenRunHistory?(): void; onOpenHub?(): void; onOpenMcp(example?: string): void;
};

/** Curated luxury editorial material tones matching OpenDesign's visual system. */
const BRAND_PRESET_PALETTES: readonly { primary: string; en: string; zh: string }[] = [
  { primary: 'var(--motion-strong)', en: 'Editorial Ivory & Obsidian', zh: '极简象牙白与曜石黑' },
  { primary: 'oklch(0.9 0.06 58)', en: 'Warm Silk Cream', zh: '暖米丝绸色调' },
  { primary: 'oklch(0.67 0.09 54)', en: 'Cognac Leather', zh: '焦糖暖棕色调' },
  { primary: 'oklch(0.71 0.03 256)', en: 'Architectural Slate', zh: '冷调建筑灰蓝' },
  { primary: 'oklch(0.68 0.21 37)', en: 'Ember Vermilion Accent', zh: '炽橙高对比促单色调' },
];

const KIND_LABELS: Record<CampaignCreativeKind, { en: string; zh: string; icon: string }> = {
  image: { en: 'Product Shots', zh: '商品主图', icon: 'image-line' },
  page: { en: 'Web Page', zh: '独立站页', icon: 'layout-2-line' },
  video: { en: 'Video Ads', zh: '带货大片', icon: 'movie-line' },
  audio: { en: 'Audio', zh: '配音 / 配乐', icon: 'music-2-line' },
  social: { en: 'Social Posts', zh: '社媒投放帖', icon: 'chat-1-line' },
};

export function ScenarioStudioView({
  scenario,
  designEntry = false,
  run,
  api,
  toast,
  poolItems,
  onAddPoolItems,
  onRemovePoolItem,
  onRegisterFlush,
  onOpenDesignProject,
  onOpenMotionProject,
  onOpenStudioScene,
  onCopyAgentPrompt,
  onRunInSuperAgent,
  onOpenAgentChat,
  onExportBundle,
  onDownloadBundle,
  exportState = null,
  exportingBundle,
  onOpenMcp,
  onCreateProductDraft,
  agentUnavailableReason,
  onSwitchToManual,
  onOpenStepInManual,
  onRetryStep,
  outputsFocusSignal = 0,
  onProgressSync,
  runs = [],
  runsLoading = false,
  onLoadRuns,
  onSelectRun,
  onNewRun,
  onOpenRunHistory: _onOpenRunHistory,
  onOpenHub,
}: ScenarioStudioViewProps) {
  const { t, locale, formatDate } = useI18n();
  const isZh = locale.toLowerCase().startsWith('zh');
  const studio = scenarioStudio(scenario.id);
  const inputFields = useMemo(() => studioInputFields(scenario), [scenario]);
  const deliverables = useMemo(() => studioDeliverables(scenario), [scenario]);
  const presets = useMemo(() => briefPresetsFor(scenario.id, locale).filter(preset => !hiddenStudioPresets.has(preset.id)), [scenario.id, locale]);
  const poolById = useMemo(() => new Map(poolItems.map(item => [item.id, item])), [poolItems]);
  const references = useMemo(() => poolItems.filter(item => item.stepId === null && !item.tags.includes('product') && (item.source === 'upload' || item.source === 'workspace')), [poolItems]);
  const briefFieldIds = useMemo(() => new Set(scenario.briefFields.map(field => field.id)), [scenario]);
  const usesProduct = studioUsesProduct(briefFieldIds);
  const urlSamples = quickUrlSamples[scenario.id] ?? [];

  const { capture, sameWorkspace } = usePoolUpload();
  const productFor = (brief: Record<string, string | string[]> | undefined) => sameWorkspace ? findStudioProduct(briefText(brief, 'productName')) : null;
  const [product, setProduct] = useState<StudioProduct | null>(() => usesProduct ? productFor(run?.brief) : null);
  useEffect(() => subscribePrivateStorageInvalidation(() => setProduct(null)), []);
  useLibraryProduct(usesProduct && sameWorkspace ? briefText(run?.brief, 'productName') : '', match => setProduct(current => current ?? match));

  const fieldIds = useMemo(() => scenario.briefFields.map(field => field.id), [scenario]);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fieldIds.map(id => [id, briefText(run?.brief, id)])));
  const selectedStyleOption = restoredStudioStyle(studio.styleOptions, values);
  const selectedStyleId = selectedStyleOption?.id;
  const [quickUrl, setQuickUrl] = useState(() => briefText(run?.brief, 'pageUrl'));

  // Ads Studio State: Brand accent, Format Filter & Real Output Preview
  const brandAccent = BRAND_PRESET_PALETTES.find(palette => palette.en === values.brandTone)?.primary ?? BRAND_PRESET_PALETTES[0].primary;
  const [activeKindFilter, setActiveKindFilter] = useState<'all' | CampaignCreativeKind>('all');
  const [openRailStep, setOpenRailStep] = useState<1 | 2 | 3>(1);
  const [sourceMode, setSourceMode] = useState<'upload' | 'url'>('url');
  const [showReviewFields, setShowReviewFields] = useState(false);
  const [importTab, setImportTab] = useState<'url' | 'upload' | 'paste'>('url');
  const [showReferenceBoard, setShowReferenceBoard] = useState(false);
  const [lightboxCard, setLightboxCard] = useState<CampaignCreativeCard | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<CinemaLightboxState | null>(null);
  const [previewPoolItem, setPreviewPoolItem] = useState<PoolItem | null>(null);
  const [seedNotice, setSeedNotice] = useState<{ title: string; poster?: string } | null>(null);
  const [visualSeed, setVisualSeed] = useState<PersistedVisualSeed | null>(() =>
    run?.id ? readRunVisualSeed(run.id) : null,
  );

  const [pendingSource, setPendingSource] = useState<Record<string, string> | null>(null);
  const [changingSource, setChangingSource] = useState(false);
  const [showPasteHelper, setShowPasteHelper] = useState(false);
  const [pastedStoreRaw, setPastedStoreRaw] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [urlError, setUrlError] = useState('');
  const urlEdited = useRef(false);
  const rawUrlRef = useRef(quickUrl);
  rawUrlRef.current = quickUrl;
  const pendingProduct = useRef<StudioProduct | null>(null);
  const dirty = useRef(new Set<string>());
  const latest = useRef(values);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [making, setMaking] = useState(false);
  const [handedOffAt, setHandedOffAt] = useState<number | null>(null);
  const agent = useScenarioAgentTask(run?.id ?? null, api.refresh, { tailRefresh: hasPendingVideoDeliverable(deliverables, run, poolItems) });
  const agentTask = agent.task;
  const [uploading, setUploading] = useState(false);
  useUnsentContent(() => uploading || (pendingSource !== null && pendingSource.productSource !== 'sample') || Boolean(pastedStoreRaw.trim())
    || (urlEdited.current && quickUrl.trim() !== (values.pageUrl ?? ''))
    || [...dirty.current].some(id => latest.current[id]?.trim() !== briefText(run?.brief, id).trim()));

  const fileInput = useRef<HTMLInputElement>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [outputsPanelOpen, setOutputsPanelOpen] = useState<boolean>(() => readSavedOutputsPanelPref(run?.id));
  const [setupDrawerOpen, setSetupDrawerOpen] = useState<boolean>(false);
  const [outputFilterTab, setOutputFilterTab] = useState<'all' | 'video' | 'social' | 'image' | 'page'>('all');
  const [retryingStepId, setRetryingStepId] = useState<string | null>(null);
  const deliverablesSectionRef = useRef<HTMLElement>(null);
  const prevAgentStateRef = useRef<AgentTask['state'] | null>(null);

  useEffect(() => {
    setOutputsPanelOpen(readSavedOutputsPanelPref(run?.id));
    setSetupDrawerOpen(false);
    setOutputFilterTab('all');
  }, [run?.id]);

  useEffect(() => {
    if (outputsFocusSignal <= 0) return;
    setShowReferenceBoard(false);
    setOutputsPanelOpen(true);
    writeSavedOutputsPanelPref(run?.id, true);
    deliverablesSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [outputsFocusSignal, run?.id]);

  const handleOpenOutputsPanel = useCallback(() => {
    setShowReferenceBoard(false);
    setOutputsPanelOpen(true);
    writeSavedOutputsPanelPref(run?.id, true);
    deliverablesSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [run?.id]);

  const selectRailStep = (next: 1 | 2 | 3) => {
    setOpenRailStep(next);
    reportAdsClick('ads_workbench', 'select_chapter', {
      sceneId: scenario.id,
      chapterIndex: next,
    });
  };

  useEffect(() => {
    setOpenRailStep(1);
    setActiveKindFilter('all');

    // Legacy game handoffs remain intact until opened by a compatible workflow.
    if (peekAdsStudioSeed(scenario.id)?.isGameSeed) {
      setSeedNotice({ title: isZh
        ? '此游戏宣发交接不适用于当前电商工作流；交接资料与原草稿已保留，未自动迁移。'
        : 'This game handoff is not supported by the commerce workflow. The handoff and existing draft are retained; no automatic migration was performed.' });
      return;
    }
    const seed = consumeAdsStudioSeed(scenario.id);
    if (!seed) {
      setSeedNotice(null);
      setVisualSeed(run?.id ? readRunVisualSeed(run.id) : null);
      return;
    }
    if (seed.startBlank) {
      setQuickUrl('');
      setSourceMode(usesProduct ? 'upload' : 'url');
      setSeedNotice(null);
      setVisualSeed(null);
      return;
    }

    const patch: Record<string, string> = {};
    if (seed.url) {
      setQuickUrl(seed.url);
      setSourceMode('url');
      const parsed = parseQuickProductUrl(seed.url, scenario.id, isZh);
      if (parsed) Object.assign(patch, parsed.patch, { productSource: parsed.isSample ? 'sample' : 'link-only' });
    } else {
      setSourceMode(usesProduct ? 'upload' : 'url');
    }
    if (seed.brand) {
      if (briefFieldIds.has('productName')) patch.productName = seed.brand;
      if (briefFieldIds.has('brandName')) patch.brandName = seed.brand;
      if (briefFieldIds.has('personaName')) patch.personaName = seed.brand;
    }
    if (seed.idea || (seed.channelPack && seed.channelPack !== 'all-channel' && seed.channelLabel)) {
      const channelHint = seed.channelPack && seed.channelPack !== 'all-channel' && seed.channelLabel
        ? t('Marketing Studio · {channel}', { channel: seed.channelLabel })
        : '';
      const combinedIdea = [seed.idea?.trim(), channelHint].filter(Boolean).join(' · ');
      if (combinedIdea) {
        if (briefFieldIds.has('idea')) patch.idea = combinedIdea;
        else if (briefFieldIds.has('productDescription')) patch.productDescription = combinedIdea;
      }
    }
    if (seed.stylePresetId) {
      const matchedStyle = studio.styleOptions.find(opt => opt.id === seed.stylePresetId);
      if (matchedStyle) {
        for (const [k, v] of Object.entries(matchedStyle.patch)) {
          if (briefFieldIds.has(k)) patch[k] = v;
        }
      }
    }
    if (seed.commerceGoal && briefFieldIds.has('commerceGoal')) {
      patch.commerceGoal = seed.commerceGoal;
      setSourceMode('url');
      setShowReferenceBoard(false);
    }
    if (seed.aspect && briefFieldIds.has('aspect')) patch.aspect = seed.aspect;
    if (seed.salePrice && briefFieldIds.has('salePrice')) patch.salePrice = seed.salePrice;
    if (seed.originalPrice && briefFieldIds.has('originalPrice')) patch.originalPrice = seed.originalPrice;
    if (seed.promoCode && briefFieldIds.has('promoCode')) patch.promoCode = seed.promoCode;

    if (Object.keys(patch).length > 0) {
      update(patch);
    }
    const seedUploads = seed.uploadedReferences?.length
      ? seed.uploadedReferences
      : (seed.uploadedReference ? [seed.uploadedReference] : []);
    if (seed.preferredSourceMode === 'upload' || (seedUploads.length > 0 && !seed.url)) {
      setSourceMode('upload');
      setImportTab('upload');
      setShowPasteHelper(false);
    }
    if (seedUploads.length > 0) {
      void (async () => {
        try {
          const ensured = await api.ensureRun();
          const newItems = seedUploads
            .filter(({ reference }) => !ensured.pool.some(
              item => item.ref.type === 'asset' && item.ref.assetId === reference.assetId && item.ref.versionId === reference.versionId,
            ))
            .map(({ reference, name }) => ({
              ref: { type: 'asset' as const, assetId: reference.assetId, versionId: reference.versionId },
              label: name,
              tags: ['product'],
              stepId: null,
              source: 'upload' as const,
            }));
          if (newItems.length > 0) {
            await onAddPoolItems(newItems);
          }
        } catch {
          // Ignore if run creation fails on mount; user can still upload manually
        }
      })();
    }
    const nextVisual: PersistedVisualSeed | null =
      seed.sourceTemplatePoster || seed.sourceTemplateId || seed.customProductPreview
        ? {
            sourceTemplateId: seed.sourceTemplateId,
            sourceTemplateTitle: seed.sourceTemplateTitle,
            sourceTemplatePoster: seed.sourceTemplatePoster,
            customProductPreview: seed.customProductPreview,
            brand: seed.brand,
          }
        : null;
    setVisualSeed(nextVisual);
    if (nextVisual) {
      if (run?.id) saveRunVisualSeed(run.id, nextVisual);
      else void api.ensureRun().then(saved => saveRunVisualSeed(saved.id, nextVisual)).catch(() => {});
    }
    setSeedNotice({
      title: seed.sourceTemplateTitle
        ? (isZh
          ? `已带入「${seed.sourceTemplateTitle}」`
          : `From "${seed.sourceTemplateTitle}"`)
        : (isZh
          ? '已带入你的商品信息'
          : 'Brief pre-filled'),
      poster: seed.sourceTemplatePoster,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario.id]);

  const runIdRef = useRef(run?.id ?? null);
  useEffect(() => {
    const previous = runIdRef.current;
    runIdRef.current = run?.id ?? null;
    if (!run || previous === run.id) return;
    if (!previous && dirty.current.size) return;
    setShowReferenceBoard(false);
    setLightboxCard(null);
    setQuickUrl(briefText(run.brief, 'pageUrl'));
    urlEdited.current = false;
    if (previous) {
      setSourceMode('url');
      setImportTab('url');
    }
    setPendingSource(null);
    setShowPasteHelper(false);
    setPastedStoreRaw('');
    setUrlError('');
    setSaveState('saved');
    if (!peekAdsStudioSeed(scenario.id)?.isGameSeed) setSeedNotice(null);
    setVisualSeed(readRunVisualSeed(run.id));
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    dirty.current.clear();
    const reset = Object.fromEntries(fieldIds.map(id => [id, briefText(run.brief, id)]));
    latest.current = reset;
    setValues(reset);
    setHandedOffAt(null);
    if (usesProduct) setProduct(productFor(run.brief));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldIds, run]);

  useEffect(() => {
    setValues(previous => {
      const next = { ...previous };
      for (const id of fieldIds) if (!dirty.current.has(id)) next[id] = briefText(run?.brief, id);
      latest.current = next;
      return next;
    });
  }, [fieldIds, run?.brief]);

  const runBrief = run?.brief;
  useEffect(() => {
    if (!urlEdited.current && !dirty.current.has('pageUrl')) setQuickUrl(briefText(runBrief, 'pageUrl'));
    if ((runBrief?.pageUrl || runBrief?.commerceGoal) && runBrief.productSource !== 'sample') setShowReferenceBoard(false);
  }, [runBrief]);

  const pendingSave = useRef<Promise<boolean> | null>(null);
  const conflict = useBriefConflict(run, dirty);
  // An explicit action reports a conflict once. Repeating the action then keeps the local text.
  const flush = useCallback((explicit = false): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (pendingSave.current) return pendingSave.current.then(ok => (ok && dirty.current.size ? flushRef.current() : ok));
    if (!dirty.current.size) return Promise.resolve(true);
    const save = async () => {
      let patch: Record<string, string> = {};
      try {
        while (dirty.current.size) {
          const { ids, request } = conflict.next(latest.current, explicit);
          if (!ids.length) break;
          patch = Object.fromEntries(ids.map(id => [id, latest.current[id] ?? '']));
          if (!request) conflict.sending(patch);
          const result = await api.mutate('studio-brief', 'update_brief', { brief: patch, ...request });
          for (const id of ids) if (latest.current[id] === patch[id]) dirty.current.delete(id);
          conflict.saved(patch, result?.run);
        }
        setSaveState('saved');
        return true;
      } catch (error) {
        conflict.failed(patch, error);
        setSaveState('error');
        return false;
      }
    };
    pendingSave.current = save().finally(() => { pendingSave.current = null; });
    return pendingSave.current;
  }, [api, conflict]);

  const flushRef = useRef(flush);
  flushRef.current = flush;
  const autosave = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (!conflict.waiting) void flushRef.current();
  }, [conflict]);
  useEffect(() => {
    onRegisterFlush?.(async () => {
      if (urlEdited.current && rawUrlRef.current.trim() !== (latest.current.pageUrl ?? '')) {
        toast.showToast(t('Apply or discard the URL edit before switching drafts or modes.'), 'error', 'feedback');
        return false;
      }
      const synced = await productSyncRef.current();
      return synced && flushRef.current();
    });
    return () => onRegisterFlush?.(null);
  }, [onRegisterFlush, t, toast]);
  useEffect(() => {
    if (dirty.current.size) {
      timer.current = setTimeout(autosave, AUTOSAVE_DELAY_MS);
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (!isVerifyingPrivateOwner()) autosave();
    };
  }, [autosave]);
  // After a conflict, the refreshed run shows which edits can still be saved.
  const revision = run?.revision;
  useEffect(() => {
    if (dirty.current.size && !timer.current && !conflict.waiting) timer.current = setTimeout(autosave, AUTOSAVE_DELAY_MS);
  }, [autosave, conflict, revision]);

  const update = (patch: Record<string, string>) => {
    setSaveState('saving');
    for (const id of Object.keys(patch)) {
      if (briefFieldIds.has(id)) dirty.current.add(id);
    }
    conflict.edited(Object.keys(patch).filter(id => briefFieldIds.has(id)));
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setValues(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(autosave, AUTOSAVE_DELAY_MS);
  };

  useEffect(() => {
    if (handedOffAt === null) return;
    const id = setInterval(() => {
      if (Date.now() - handedOffAt > HANDOFF_POLL_LIMIT_MS) { clearInterval(id); return; }
      void api.refresh().catch(() => {});
    }, HANDOFF_POLL_MS);
    return () => clearInterval(id);
  }, [api, handedOffAt]);

  const agentWorking = agent.working;

  const chosen = deliverables.filter(step => run?.steps[step.id]?.status !== 'skipped');
  const chosenStepIds = useMemo(() => new Set(chosen.map(step => step.id)), [chosen]);

  const toggleDeliverable = async (stepId: string, include: boolean) => {
    if (toggling) return;
    if (!include && chosen.length <= 1) {
      toast.showToast(t('Keep at least one output'), 'error', 'feedback');
      return;
    }
    setToggling(stepId);
    try {
      await api.ensureRun();
      await api.mutate(`studio-output:${stepId}:${include ? 'on' : 'off'}`, 'update_step', {
        stepId,
        status: include ? restoredStatus(run?.steps[stepId]) : 'skipped',
      });
    } catch {
      // handled
    } finally {
      setToggling(null);
    }
  };

  const poolRef = useRef(poolItems);
  poolRef.current = poolItems;
  const productSync = useRef<Promise<boolean>>(Promise.resolve(true));
  const productSyncRef = useRef(async () => true);

  const selectProduct = async (next: StudioProduct) => {
    pendingProduct.current = next;
    const patch = { ...productBrief(next, briefFieldIds), productSource: 'manual' };
    if (product?.id !== next.id && needsProductDraft(run, latest.current, '__different_product__', Boolean(visualSeed))) {
      setPendingSource(patch);
      return false;
    }
    setProduct(next);
    update(patch);
    productSync.current = productSync.current.then(() => syncProductPhotos(next));
    return productSync.current;
  };
  productSyncRef.current = async () => {
    if (await productSync.current) return true;
    if (!product) return true;
    productSync.current = syncProductPhotos(product);
    return productSync.current;
  };
  const syncProductPhotos = async (next: StudioProduct) => {
    let poolItems = poolRef.current;
    try { poolItems = (await api.ensureRun()).pool; } catch { /* fallback */ }
    const known = new Set(poolItems.flatMap(item => item.ref.type === 'asset' ? [item.ref.assetId + '/' + item.ref.versionId] : []));
    const keep = new Set(next.images.map(image => image.assetId + '/' + image.versionId));
    const latestRun = await api.ensureRun().catch(() => run);
    const usedAsOutput = new Set(Object.values(latestRun?.steps ?? {}).flatMap(state =>
      state.iterations.flatMap(iteration => [
        ...iteration.outputs.flatMap(output => output.type === 'pool' ? [output.poolItemId] : output.type === 'social' ? output.posts.flatMap(post => post.mediaPoolItemIds) : []),
        ...iteration.inputs,
      ])));
    const stale = poolItems.filter(item => item.tags.includes('product') && !item.tags.includes('manual-upload') && item.stepId === null && !usedAsOutput.has(item.id)
      && !(item.ref.type === 'asset' && keep.has(item.ref.assetId + '/' + item.ref.versionId)));
    const items = next.images
      .filter(image => !known.has(image.assetId + '/' + image.versionId))
      .map(image => ({ ref: { type: 'asset' as const, assetId: image.assetId, versionId: image.versionId }, label: `${next.name} · ${image.name}`, tags: ['product'], stepId: null, source: 'upload' as const }));
    if (!items.length && !stale.length) return true;
    try {
      await api.ensureRun();
      for (const item of stale) await onRemovePoolItem(item.id);
      if (items.length) await onAddPoolItems(items);
      return true;
    } catch {
      toast.showToast(t('Could not add the product photos'), 'error', 'feedback');
      return false;
    }
  };

  const applyFirstPreset = () => {
    const preset = presets[0];
    if (!preset) return;
    pendingProduct.current = null;
    void applySource({ ...Object.fromEntries(Object.entries(preset.values).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && briefFieldIds.has(entry[0]))), productSource: 'sample' });
  };

  const handleApplyPastedStoreData = () => {
    const patch = parsePastedStoreData(pastedStoreRaw);
    if (!Object.keys(patch).length) {
      toast.showToast(t('No recognizable product fields found. Paste product name, benefits, or product JSON.'), 'error', 'feedback');
      return;
    }
    pendingProduct.current = null;
    setShowPasteHelper(false);
    setPastedStoreRaw('');
    void applySource({ ...patch, productSource: 'manual' }, false);
  };

  const applySource = async (patch: Record<string, string>, confirmed = false) => {
    const replacesFacts = ['productName', 'idea', 'salePrice'].some(key => Boolean(patch[key]))
      && ['productName', 'idea', 'salePrice', 'originalPrice'].some(key => Boolean(latest.current[key]));
    const nextUrlForGuard = patch.pageUrl?.trim() ? patch.pageUrl : '__different_product__';
    if (!confirmed && (replacesFacts || needsProductDraft(run, latest.current, nextUrlForGuard, Boolean(visualSeed)))) {
      setPendingSource(patch);
      return;
    }
    if (confirmed) {
      if (!onCreateProductDraft) return;
      setChangingSource(true);
      try {
        if (!(await productSyncRef.current()) || !(await flush())) return;
        await onCreateProductDraft(patch);
        const nextProduct = pendingProduct.current;
        setProduct(nextProduct);
        if (nextProduct) {
          productSync.current = syncProductPhotos(nextProduct);
          await productSync.current;
        }
        setVisualSeed(null);
        setSeedNotice(null);
        setPendingSource(null);
        toast.showToast(t('New product draft created. Previous brief and assets remain in run history.'), 'info', 'feedback');
      } catch (error) {
        const detail = error instanceof Error ? error.message : '';
        toast.showToast(isZh ? `无法新建商品草稿，原草稿保留：${detail || '请重试'}` : `Could not create product draft; previous draft retained: ${detail || 'retry'}`, 'error', 'feedback');
      } finally { setChangingSource(false); }
      return;
    }
    if (patch.productSource !== 'manual' || 'pageUrl' in patch) {
      setQuickUrl(patch.pageUrl ?? '');
      urlEdited.current = false;
    }
    update(patch);
    const saved = await flush();
    if (saved) {
      toast.showToast(t('Source saved.'), 'info', 'feedback');
    }
  };

  const handleImportUrl = (overrideUrl?: string) => {
    const targetUrl = (overrideUrl ?? quickUrl).trim();
    const parsed = parseQuickProductUrl(targetUrl, scenario.id, isZh);
    if (!parsed) {
      setUrlError(t('Enter a valid HTTP(S) product URL'));
      return;
    }
    setUrlError('');
    pendingProduct.current = null;
    const sameSource = !overrideUrl && latest.current.pageUrl === parsed.patch.pageUrl;
    void applySource(
      sameSource
        ? { pageUrl: parsed.patch.pageUrl, productSource: latest.current.productSource || (parsed.isSample ? 'sample' : 'link-only') }
        : { ...parsed.patch, productSource: parsed.isSample ? 'sample' : 'link-only' },
      false,
    );
  };

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.showToast(t('Copied {label} copy', { label }), 'info', 'feedback');
      } catch {
        toast.showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
      }
    },
    [isZh, t, toast],
  );

  // Build live Ads Studio Campaign Board cards
  const customBrandLabel = values.productName?.trim() || values.brandName?.trim() || values.personaName?.trim() || visualSeed?.brand || '';
  const directUploadedThumb = useMemo(() => {
    const item = poolItems.find(
      entry => entry.stepId === null
        && entry.source === 'upload'
        && (entry.tags.includes('product') || entry.tags.includes('persona'))
        && entry.ref.type === 'asset',
    );
    return item && item.ref.type === 'asset' ? assetMediaUrl(item.ref.assetId, item.ref.versionId) : null;
  }, [poolItems]);
  const uploadedProductPhoto = product?.images[0]
    ? assetMediaUrl(product.images[0].assetId, product.images[0].versionId)
    : directUploadedThumb;
  const uploadedProductPhotosCount = poolItems.filter(
    item => item.kind === 'image' && (item.source === 'upload' || item.tags.includes('product')),
  ).length || (product?.images.length ?? 0);
  const liveContext = useMemo(() => ({
    brand: customBrandLabel || undefined,
    idea: values.idea?.trim() || undefined,
    salePrice: values.salePrice?.trim() || undefined,
    originalPrice: values.originalPrice?.trim() || undefined,
    promoCode: values.promoCode?.trim() || undefined,
    cta: values.cta?.trim() || undefined,
    styleLabel: selectedStyleOption ? (isZh ? selectedStyleOption.zhLabel : selectedStyleOption.label) : undefined,
    sourceTemplateId: visualSeed?.sourceTemplateId,
    sourceTemplatePoster: visualSeed?.sourceTemplatePoster,
    sourceTemplateTitle: visualSeed?.sourceTemplateTitle,
    customProductPreview: uploadedProductPhoto ?? visualSeed?.customProductPreview ?? null,
  }), [
    customBrandLabel,
    isZh,
    selectedStyleOption,
    uploadedProductPhoto,
    values.cta,
    values.idea,
    values.originalPrice,
    values.promoCode,
    values.salePrice,
    visualSeed?.customProductPreview,
    visualSeed?.sourceTemplateId,
    visualSeed?.sourceTemplatePoster,
    visualSeed?.sourceTemplateTitle,
  ]);

  const rawCards = useMemo(
    () => buildCampaignBoardCards(scenario.id, isZh, liveContext),
    [isZh, liveContext, scenario.id],
  );

  const campaignIdentity = useMemo(
    () => resolveCampaignIdentity(scenario.id, isZh, liveContext, brandAccent),
    [brandAccent, isZh, liveContext, scenario.id],
  );

  // Filter board preview cards by chosen deliverable steps
  const boardCards = useMemo(() => {
    return rawCards.filter(card => chosenStepIds.has(card.stepId));
  }, [chosenStepIds, rawCards]);

  const visibleCards = useMemo(() => {
    return boardCards.filter(card => {
      if (activeKindFilter !== 'all' && card.kind !== activeKindFilter) return false;
      return true;
    });
  }, [activeKindFilter, boardCards]);

  const availableKinds = useMemo(() => {
    const set = new Set<CampaignCreativeKind>(boardCards.map(c => c.kind));
    return (['image', 'page', 'video', 'audio', 'social'] as const).filter(k => set.has(k));
  }, [boardCards]);

  // Real generated outputs from backend (surfaced cleanly inside the top Draft popover)
  const realOutputsByStep = useMemo(() => {
    return deliverables.flatMap(step => {
      const out = stepOutputs(step, run?.steps[step.id], run, poolById);
      if (!out.items.length && !out.posts.length && !out.scripts.length) return [];
      return [{ step, ...out }];
    });
  }, [deliverables, poolById, run]);
  const runProgress = useMemo(
    () => buildScenarioRunProgress(run, scenario, { agentState: agentTask?.state ?? null, agentSync: agent.sync }),
    [agent.sync, agentTask?.state, run, scenario],
  );
  useEffect(() => {
    if (!onProgressSync) return;
    if (!run) {
      onProgressSync(null);
      return;
    }
    onProgressSync({
      runId: run.id,
      lifecycle: runProgress.lifecycle,
      hasActivity: runProgress.hasActivity,
    });
  }, [onProgressSync, run, runProgress.hasActivity, runProgress.lifecycle]);
  const hasRealOutputs = realOutputsByStep.length > 0;
  const hasActiveRunBoard = hasRealOutputs || agentWorking || runProgress.hasActivity || outputsPanelOpen || Boolean(exportState && exportState.status !== 'idle');

  // Auto-land directly on the Deliverables Showcase when Super Agent finishes generating
  useEffect(() => {
    const prev = prevAgentStateRef.current;
    const curr = agentTask?.state ?? null;
    prevAgentStateRef.current = curr;
    if (
      (prev === 'running' || prev === 'waiting') &&
      curr === 'idle' &&
      agent.sync === 'verified' &&
      run?.id &&
      runProgress.counts.deliverableCount > 0
    ) {
      setShowReferenceBoard(false);
      setOutputsPanelOpen(true);
      writeSavedOutputsPanelPref(run.id, true);
      if (runProgress.lifecycle === 'completed') {
        setSetupDrawerOpen(false);
      }
      deliverablesSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [agent.sync, agentTask?.state, run?.id, runProgress.counts.deliverableCount, runProgress.lifecycle]);

  const groupedOutputs = useMemo(
    () => groupScenarioRealOutputs(realOutputsByStep, run, poolById),
    [poolById, realOutputsByStep, run],
  );

  const isCompletedShowcase =
    !showReferenceBoard &&
    !agentWorking &&
    hasRealOutputs &&
    runProgress.lifecycle === 'completed';
  const isDeliverablesShowcase =
    isCompletedShowcase ||
    (!showReferenceBoard && outputsPanelOpen && Boolean(run));
  const showRightInspector = !isDeliverablesShowcase || setupDrawerOpen;
  const showPipelineStrip =
    agentWorking ||
    runProgress.lifecycle === 'queued' ||
    runProgress.lifecycle === 'running' ||
    runProgress.lifecycle === 'failed' ||
    (runProgress.lifecycle === 'partial' && runProgress.counts.failedSteps > 0);
  const displayDeliveryTitle =
    values.productName?.trim() ||
    (run?.title && !run.title.startsWith('E-commerce Promo Kit') ? run.title : t(studio.title));
  const rawDeliverySub = values.idea?.trim() || '';
  const distinctDeliverySub =
    rawDeliverySub && rawDeliverySub.toLowerCase() !== displayDeliveryTitle.trim().toLowerCase()
      ? rawDeliverySub
      : '';
  const isZeroOutputInterrupted =
    !agentWorking &&
    runProgress.counts.succeededSteps === 0 &&
    runProgress.lifecycle === 'failed' &&
    !runProgress.steps.some(step => Boolean(step.error));
  const showInlineStepPills = showPipelineStrip && !isZeroOutputInterrupted;

  const lifecycleLabel = (status: ScenarioLifecycleStatus) => t({
    draft: 'Draft (Unsaved)',
    saved: 'Saved',
    queued: 'Queued',
    running: 'Running',
    completed: 'Completed',
    partial: 'Partial failure / missing',
    failed: 'Failed',
  }[status]);

  const stepStateLabel = (state: ScenarioStepExecutionState) => t({
    queued: 'Queued',
    running: 'Running',
    succeeded: 'Succeeded',
    partial: 'Needs check',
    failed: 'Failed',
    cancelled: 'Cancelled',
    missing: 'Missing',
    skipped: 'Skipped',
    idle: 'Idle',
  }[state]);

  const handleRetryStepClick = async (stepId: string, iteration: StepIteration | null) => {
    if (retryingStepId) return;
    setRetryingStepId(stepId);
    try {
      if (onRetryStep) await onRetryStep(stepId, iteration);
      else if (onOpenStepInManual) onOpenStepInManual(stepId);
      else onSwitchToManual?.();
    } finally {
      setRetryingStepId(null);
    }
  };

  const makeKit = async () => {
    if (making || agentWorking || agent.pending || changingSource || pendingSource || agentUnavailableReason) return;
    const freshValues: Record<string, string> = { ...latest.current };
    const pendingUrl = resolvePendingUrlBeforeLaunch({ urlEdited: urlEdited.current, quickUrl, savedUrl: values.pageUrl, run, freshValues, hasVisual: Boolean(visualSeed), scenarioId: scenario.id, isZh, update });
    if (pendingUrl === 'blocked') { toast.showToast(t('Save or discard the URL edit first'), 'error', 'feedback'); return; }
    if (pendingUrl === 'applied') urlEdited.current = false;
    if (!selectedStyleOption) {
      toast.showToast(t('Custom style detected. Confirm a style in step 2.'), 'error', 'feedback');
      return;
    }
    if (values.commerceGoal === 'review-shorts' && !values.buyerReviews?.trim() && !(freshValues.pageUrl ?? '').trim()) {
      toast.showToast(t('Supply real buyer reviews in step 1 before making review Shorts.'), 'error', 'feedback');
      selectRailStep(1);
      return;
    }
    update(selectedStyleOption.patch);
    if (!hasScenarioLaunchInput({ values: freshValues, inputFields, productImageCount: product?.images?.length ?? 0, referenceCount: references.length, poolItems })) {
      toast.showToast(t('Fill in {field} first', { field: t('Product or source URL') }), 'error', 'feedback');
      return;
    }
    const submission = onRunInSuperAgent && captureChatSubmission();
    setMaking(true);
    try {
      if (!(await productSyncRef.current())) return;
      if (!(await flush(true))) {
        toast.showToast(t('Could not save brief revision.'), 'error', 'feedback');
        return;
      }
      if (onRunInSuperAgent) {
        const scope = captureChatResponseScope(submission);
        const started = await onRunInSuperAgent(latest.current.idea, submission);
        if (started && scope.current()) {
          reportAdsClick('ads_workbench', 'create_asset', { sceneId: scenario.id });
          const task: AgentTask = { chatId: started.chatId, runId: started.runId, state: 'running' };
          if (!runIdRef.current || !task.runId || runIdRef.current === task.runId) {
            agent.start(task);
            setHandedOffAt(null);
          }
        }
        return;
      }
      if (await onCopyAgentPrompt(latest.current.idea)) {
        reportAdsClick('ads_workbench', 'create_asset', { sceneId: scenario.id });
        setHandedOffAt(Date.now());
      }
    } finally {
      setMaking(false);
    }
  };

  const realOutputCount = useMemo(
    () => realOutputsByStep.reduce((sum, entry) => sum + entry.items.length + entry.posts.length + entry.scripts.length, 0),
    [realOutputsByStep],
  );

  const openRealOutputItem = (item: PoolItem) => {
    setPreviewPoolItem(null);
    reportAdsClick('ads_workbench', 'open_editor', { sceneId: scenario.id });
    if (item.ref.type === 'design') onOpenDesignProject(item.ref.projectId);
    else if (item.ref.type === 'motion') void onOpenMotionProject(item.ref.projectId);
    else if (item.ref.type === 'asset') {
      window.open(`/assets/${encodeURIComponent(item.ref.assetId)}?version=${encodeURIComponent(item.ref.versionId)}`, '_blank', 'noopener,noreferrer');
    }
  };

  const uploadFiles = async (files: File[]) => {
    if (!files.length) return;
    const scope = capture();
    setUploading(true);
    try {
      await api.ensureRun();
      const uploadRoleTag = scenario.briefFields.some(field => field.id === 'personaName') ? 'persona' : 'product';
      const items: { ref: PoolRef; label: string; tags: string[]; stepId: null; source: 'upload' }[] = [];
      const uploadSummary: AssetUploadSummary = { uploaded: 0, failed: 0, unknown: 0, reasons: new Set() };
      const failedNames: string[] = [];
      for (const file of files) {
        let ready = file;
        if (file.type.startsWith('image/') || /\.(?:png|jpe?g|webp|gif|avif|heic|heif|bmp|tiff?)$/i.test(file.name)) {
          try {
            ({ file: ready } = await prepareReferenceImage(file));
          } catch (error) {
            uploadSummary.failed += 1;
            if (error instanceof ReferenceImageError && error.code === 'too-large') {
              uploadSummary.reasons.add('size');
            } else {
              uploadSummary.reasons.add('unsupported');
              uploadSummary.imageFormatHelp = true;
            }
            failedNames.push(file.name);
            continue;
          }
        }
        try {
          const asset = await scope.upload(ready);
          if (!asset) return;
          uploadSummary.uploaded += 1;
          items.push({
            ref: { type: 'asset', assetId: asset.id, versionId: asset.currentVersionId },
            label: asset.name || file.name,
            tags: [uploadRoleTag, 'manual-upload'],
            stepId: null,
            source: 'upload',
          });
        } catch (error) {
          if (!handleAdsMonetizationError(error, { sceneId: scenario.id, studioId: resolveScenarioMonetizationStudioId(scenario.id, designEntry), modality: 'image' })) {
            recordAssetUploadFailure(uploadSummary, ready, error);
            failedNames.push(file.name);
          }
        }
      }
      if (!scope.isCurrent()) return;
      if (failedNames.length > 0) {
        const detail = uploadSummary.reasons.size > 0 || uploadSummary.unknown > 0
          ? assetUploadMessage(uploadSummary, t)
          : '';
        const headline = failedNames.length === 1
          ? t('Could not upload {name}', { name: failedNames[0] })
          : '';
        toast.showToast([headline, detail].filter(Boolean).join(' '), 'error', 'feedback');
      }
      reportAdsReferenceUpload(files.length, items.length);
      if (items.length) await onAddPoolItems(items);
    } catch (error) {
      if (!scope.isCurrent() || error instanceof DOMException && error.name === 'AbortError') return;
      toast.showToast(t('Could not add uploaded files'), 'error', 'feedback');
    } finally {
      setUploading(false);
    }
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    await uploadFiles(files);
  };

  const isFocusSetup = !hasActiveRunBoard && !showReferenceBoard;
  const workspaceLayout = isFocusSetup ? 'focus' : !showRightInspector ? 'showcase' : 'split';

  const productPreviewThumb = useMemo(() => {
    const firstRef = references.find(item => item.ref.type === 'asset');
    if (firstRef && firstRef.ref.type === 'asset') {
      return assetMediaUrl(firstRef.ref.assetId, firstRef.ref.versionId);
    }
    if (directUploadedThumb) return directUploadedThumb;
    const firstProductImg = product?.images?.[0];
    if (firstProductImg) {
      return assetMediaUrl(firstProductImg.assetId, firstProductImg.versionId);
    }
    return null;
  }, [references, directUploadedThumb, product]);
  const previewPhotoCount = Math.max(references.length, uploadedProductPhotosCount);

  const formatCampaignLabel = (summary: ScenarioRunSummary): string => {
    if (run && summary.id === run.id && values.productName?.trim()) {
      return values.productName.trim();
    }
    if (summary.productName?.trim()) {
      return summary.productName.trim();
    }
    const cleaned = summary.title
      .replace(/^((?:Draft|草稿|E-commerce Promo Kit|Black Friday|电商大促带货套件|电商卖货全案)\s*[·—-]\s*)/i, '')
      .trim();
    const isGeneric =
      !cleaned
      || /^(Draft|草稿|E-commerce Promo Kit|Black Friday|电商大促带货套件|电商卖货全案)$/i.test(cleaned)
      || /^\d{4}-\d{2}-\d{2}$/.test(cleaned);
    if (!isGeneric) return cleaned;
    const shortDate = formatDate(summary.updatedAt, { month: 'numeric', day: 'numeric' });
    return shortDate
      ? t('Campaign kit · {date}', { date: shortDate })
      : t('Campaign kit');
  };

  const quickCampaignRuns = useMemo(() => {
    const limit = 8;
    const meaningful = runs.filter(
      item =>
        item.doneSteps > 0
        || item.poolCount > 0
        || item.pendingJobs > 0
        || Boolean(readAgentTask(item.id))
        || item.id === run?.id,
    );
    const sorted = [...meaningful].sort((a, b) => {
      const aHasWork = (a.doneSteps > 0 || a.poolCount > 0 || a.pendingJobs > 0 || Boolean(readAgentTask(a.id))) ? 1 : 0;
      const bHasWork = (b.doneSteps > 0 || b.poolCount > 0 || b.pendingJobs > 0 || Boolean(readAgentTask(b.id))) ? 1 : 0;
      if (aHasWork !== bHasWork) return bHasWork - aHasWork;
      return b.updatedAt - a.updatedAt;
    });
    const top = sorted.slice(0, limit);
    if (!run || top.some(item => item.id === run.id)) return top;
    const activeSummary = sorted.find(item => item.id === run.id);
    if (!activeSummary) return top;
    return [activeSummary, ...top.slice(0, limit - 1)];
  }, [runs, run]);

  const campaignSwitcherNode = onSelectRun ? (
    <Menu
      presentation="panel"
      align="end"
      className="om-ads-campaign-menu om-ads-campaign-menu--sume"
      aria-label={t('Recent campaign kits')}
      onOpenChange={open => {
        if (open) onLoadRuns?.();
      }}
      trigger={
        <Button
          variant="plain"
          type="button"
          className="om-ads-campaign-trigger om-sume-history-trigger"
          data-campaign-switcher=""
        >
          <RiHistoryLine size={14} className="om-sume-history-icon" aria-hidden="true" />
          <span>{t('Campaign history')}</span>
          {quickCampaignRuns.length > 0 && <small className="om-sume-history-count">{quickCampaignRuns.length}</small>}
          <RiArrowDownSLine size={13} className="om-sume-history-caret" aria-hidden="true" />
        </Button>
      }
    >
      <MenuGroup className="om-sume-campaign-group">
        <MenuGroupLabel className="om-ads-campaign-menu-head om-sume-campaign-head">
          <span>{t('Recent campaign kits')}</span>
          {quickCampaignRuns.length > 0 && (
            <span className="om-sume-campaign-head-count">{quickCampaignRuns.length}</span>
          )}
        </MenuGroupLabel>
        {runsLoading && quickCampaignRuns.length === 0 ? (
          <div className="om-ads-campaign-menu-empty">{t('Loading…')}</div>
        ) : quickCampaignRuns.length === 0 ? (
          <div className="om-ads-campaign-menu-empty">{t('No saved campaigns yet')}</div>
        ) : (
          <div className="om-sume-campaign-scroll">
            {quickCampaignRuns.map(summary => {
              const isActive = summary.id === run?.id;
              const linkedTask = isActive ? agentTask : readAgentTask(summary.id);
              const isRunning = summary.pendingJobs > 0 || isAgentTaskActive(linkedTask);
              const shortDate = formatDate(summary.updatedAt, { month: 'numeric', day: 'numeric' });
              return (
                <MenuItem
                  key={summary.id}
                  className="om-ads-campaign-item om-sume-campaign-item"
                  data-active={isActive ? 'true' : undefined}
                  onClick={() => {
                    if (!isActive) onSelectRun?.(summary.id);
                  }}
                >
                  <span className="om-ads-campaign-item-row om-sume-campaign-row">
                    <span className="om-ads-campaign-item-copy om-sume-campaign-copy">
                      <strong className="om-ads-campaign-item-title om-sume-campaign-title">
                        {isRunning && (
                          <RiLoader4Line size={12} className="om-sume-campaign-running-icon" aria-hidden="true" />
                        )}
                        <span>{formatCampaignLabel(summary)}</span>
                      </strong>
                      {isRunning && (
                        <span className="om-ads-campaign-item-meta om-sume-campaign-meta">{t('Running')}</span>
                      )}
                    </span>
                    <span className="om-sume-campaign-trail">
                      {isActive ? (
                        <RiCheckLine size={14} className="om-ads-campaign-item-check" />
                      ) : (
                        <>
                          {shortDate && <span className="om-sume-campaign-date">{shortDate}</span>}
                          <RiArrowRightSLine size={14} className="om-sume-campaign-arrow" aria-hidden="true" />
                        </>
                      )}
                    </span>
                  </span>
                </MenuItem>
              );
            })}
          </div>
        )}
      </MenuGroup>
    </Menu>
  ) : null;

  return (
    <div
      className="om-ads-shell om-ads-shell--clean"
      data-studio-view={scenario.id}
      data-stage={isFocusSetup ? 'focus' : 'board'}
      style={{ '--om-ads-brand': brandAccent } as CSSProperties}
    >
      {/* Progressive Studio Workbench: Centered 01→03 Setup -> Split Active Workspace -> Full-Width Delivery Showcase */}
      <div className="om-ads-workspace" data-layout={workspaceLayout}>
        {/* Frosted Ads Studio Backdrop Layer behind Focus Setup Sheet (eliminates blank side voids) */}
        {isFocusSetup && (
          <div
            className="om-ads-focus-backdrop"
            aria-hidden="true"
            onClick={() => onOpenHub?.()}
          >
            <div className="om-ads-focus-backdrop-scene">
              <div className="om-ads-focus-backdrop-head">
                <strong>{t('Explore, generate, and refine')}</strong>
                <strong>{t('full-stack ad campaigns')}</strong>
              </div>
              <div className="om-ads-focus-backdrop-strip">
                {[
                  curatedAdArtwork.northlineBagImg,
                  curatedAdArtwork.atelierGiftImg,
                  curatedAdArtwork.ambrePerfumeImg,
                  curatedAdArtwork.kineticSneakerImg,
                  curatedAdArtwork.kazeTeaImg,
                ].map((src, idx) => (
                  <div key={idx} className="om-ads-focus-backdrop-card">
                    <img src={src} alt="" draggable={false} />
                  </div>
                ))}
              </div>
            </div>
            <div className="om-ads-focus-backdrop-scrim" />
          </div>
        )}
        {/* LEFT / CENTER STAGE: Only shown when generating, viewing real outputs, or browsing samples */}
        {!isFocusSetup && <section className="om-ads-canvas" aria-label={isZh ? 'Campaign 物料墙' : 'Campaign Board'}>
          {showReferenceBoard && (
            <div className="om-ads-canvas-toolbar">
              <div className="om-ads-filter-row" role="tablist" aria-label={isZh ? '按物料类型筛选' : 'Filter by deliverable'}>
                <Button
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={activeKindFilter === 'all'}
                  className="om-ads-filter-pill"
                  onClick={() => setActiveKindFilter('all')}
                >
                  <span>{isZh ? '全部' : 'All'}</span>
                  <small>{boardCards.length}</small>
                </Button>
                {availableKinds.map(kind => {
                  const count = boardCards.filter(c => c.kind === kind).length;
                  return (
                    <Button
                      key={kind}
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={activeKindFilter === kind}
                      className="om-ads-filter-pill"
                      onClick={() => setActiveKindFilter(kind)}
                    >
                      <span>{isZh ? KIND_LABELS[kind].zh : KIND_LABELS[kind].en}</span>
                      <small>{count}</small>
                    </Button>
                  );
                })}
              </div>

              <div className="om-ads-toolbar-right">
                <Button
                  variant="secondary"
                  size="xs"
                  type="button"
                  className="om-ads-sample-toggle-btn"
                  icon={<RiEyeOffLine size={13} />}
                  onClick={() => setShowReferenceBoard(false)}
                >
                  {isZh ? (hasRealOutputs || agentWorking ? '返回产物墙' : '返回专注配置') : (hasRealOutputs || agentWorking ? 'Back to outputs' : 'Back to setup')}
                </Button>
              </div>
            </div>
          )}

          {!showReferenceBoard && !hasRealOutputs && !agentWorking && !runProgress.hasActivity && !outputsPanelOpen && (
            <section className="om-ads-product-empty-board" aria-label={isZh ? '当前商品待生成画板' : 'Product canvas ready state'}>
              <div className="om-ads-empty-hero">
                <div className="om-ads-empty-badge">
                  <RiSparklingLine size={13} />
                  <span>{isZh ? '独立商品草稿 · 准备就绪' : 'Product draft · Ready to create'}</span>
                </div>
                <h2 className="om-ads-empty-title">
                  {values.productName?.trim()
                    ? values.productName.trim()
                    : values.pageUrl
                      ? (isZh ? '已关联你的商品链接，补充信息即可开始制作' : 'Product URL linked — confirm details to start')
                      : (isZh ? '在右侧填入商品信息，一键生成整套带货物料' : 'Add your product on the right to generate your campaign kit')}
                </h2>
                <p className="om-ads-empty-desc">
                  {isZh
                    ? '右侧确认商品名称、核心卖点与参考图后，点击生成即可在此实时查看每项成品，支持单张预览、精修与一键导出。'
                    : 'Confirm your product details and references on the right, then start generation to preview, refine, and export each deliverable here.'}
                </p>
                {values.pageUrl && (
                  <a
                    className="om-ads-empty-url-pill"
                    href={values.pageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={values.pageUrl}
                  >
                    <RiLink size={13} />
                    <span>{values.pageUrl}</span>
                    <RiExternalLinkLine size={12} />
                  </a>
                )}
              </div>

              <div className="om-ads-empty-slots" aria-label={isZh ? '预计生成的物料清单' : 'Planned deliverables'}>
                {deliverables.map(step => {
                  const skipped = run?.steps[step.id]?.status === 'skipped';
                  const meta = studio.deliverableMeta[step.id];
                  return (
                    <div key={step.id} className="om-ads-empty-slot" data-skipped={skipped ? 'true' : undefined}>
                      <div className="om-ads-empty-slot-head">
                        <span className="om-ads-empty-slot-icon">
                          <RemixIcon name={step.icon} size={15} />
                        </span>
                        <span className="om-ads-empty-slot-badge">
                          {skipped
                            ? (isZh ? '已跳过' : 'Skipped')
                            : meta
                              ? (isZh ? meta.zhQuantity : meta.quantity)
                              : (isZh ? '待生成' : 'Pending')}
                        </span>
                      </div>
                      <strong className="om-ads-empty-slot-title">{t(step.title)}</strong>
                      <p className="om-ads-empty-slot-hint">{t(step.hint)}</p>
                    </div>
                  );
                })}
              </div>

              <div className="om-ads-empty-actions">
                <Button
                  variant="secondary"
                  size="xs"
                  type="button"
                  icon={<RiUpload2Line size={14} />}
                  onClick={() => fileInput.current?.click()}
                >
                  {isZh ? '上传商品图 / 参考图' : 'Upload product photos'}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  icon={<RiImage2Line size={14} />}
                  onClick={() => setShowReferenceBoard(true)}
                >
                  {isZh ? '先看看排版示例' : 'Browse sample layouts'}
                </Button>
              </div>
            </section>
          )}
          {/* Minimal Cohesive Brand DNA Strip (Links Right-Rail Style & Color to Entire Board) */}
          {showReferenceBoard && <div className="om-ads-dna-strip" aria-label={isZh ? '统一视觉体系' : 'Unified visual DNA'}>
            <div className="om-ads-dna-left">
              <img src={campaignIdentity.thumb} alt="" className="om-ads-dna-thumb" />
              <strong className="om-ads-dna-brand">{campaignIdentity.brandTitle}</strong>
              <span className="om-ads-dna-dot" aria-hidden="true">·</span>
              <span className="om-ads-dna-palette" aria-label={isZh ? '套组主色' : 'Campaign palette'}>
                {campaignIdentity.palette.map((hex, i) => (
                  <i key={`${hex}-${i}`} style={{ backgroundColor: hex }} />
                ))}
              </span>
              {selectedStyleOption && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-ads-dna-style"
                  onClick={() => selectRailStep(2)}
                >
                  {isZh ? selectedStyleOption.zhLabel : selectedStyleOption.label}
                </Button>
              )}
            </div>
            <span className="om-ads-dna-meta">
              {campaignIdentity.isDerivedAnchor
                ? (isZh ? `以主视觉为锚点 · 同系列延展 ${availableKinds.length} 类载体` : `Anchored to hero · ${availableKinds.length} carrier formats`)
                : (isZh ? `同系列商业物料 · 1 商品 → ${availableKinds.length} 类载体` : `Unified campaign · 1 SKU → ${availableKinds.length} formats`)}
            </span>
          </div>}

          {/* Top Utility Bar Aligned with OpenAds Home (Back Left · History Switcher Right) */}
          {!showReferenceBoard && (runProgress.hasActivity || outputsPanelOpen || hasRealOutputs || Boolean(exportState && exportState.status !== 'idle')) && (onOpenHub || campaignSwitcherNode) && (
            <nav className="om-ads-showcase-crumb om-ads-showcase-crumb--sume" aria-label={t('Marketing Studio')}>
              {onOpenHub ? (
                <Button
                  variant="plain"
                  type="button"
                  className="om-ads-crumb-link om-ads-crumb-back-pill"
                  onClick={onOpenHub}
                >
                  <RiArrowLeftLine size={14} />
                  <span>{t('Marketing Studio')}</span>
                </Button>
              ) : <span />}
              <div className="om-ads-showcase-crumb-right">
                {campaignSwitcherNode}
              </div>
            </nav>
          )}

          {/* Unified run_id Delivery Header & Compact Inline Step Strip */}
          {!showReferenceBoard && (runProgress.hasActivity || outputsPanelOpen || hasRealOutputs || Boolean(exportState && exportState.status !== 'idle')) && (
            <section
              ref={deliverablesSectionRef}
              className={`om-ads-run-loop-panel om-ads-delivery-hero${isDeliverablesShowcase || isZeroOutputInterrupted || showInlineStepPills ? ' om-ads-delivery-hero--editorial' : ''}`}
              data-run-loop-panel={run?.id ?? 'draft'}
              data-lifecycle={runProgress.lifecycle}
              aria-label={isZh ? '任务状态与真实产物清单' : 'Run execution status and deliverable manifest'}
            >
              <div className="om-ads-delivery-hero-row">
                <div className="om-ads-delivery-hero-identity">
                  {productPreviewThumb && (
                    <div className="om-ads-delivery-hero-thumb">
                      <img src={productPreviewThumb} alt={displayDeliveryTitle} />
                    </div>
                  )}
                  <div className="om-ads-delivery-hero-main">
                    <div className="om-ads-delivery-title-line">
                      <h2 className="om-ads-delivery-title">{displayDeliveryTitle}</h2>
                      {(agentWorking || showPipelineStrip) && (
                        <span
                          className="om-ads-step-summary-toggle"
                          data-lifecycle={runProgress.lifecycle}
                          title={run ? `run_id: ${run.id} · v${run.revision}` : undefined}
                        >
                          <i className="om-ads-lifecycle-dot" aria-hidden="true" />
                          <span>
                            {`${
                              runProgress.lifecycle === 'failed' && runProgress.counts.succeededSteps === 0
                                ? t('Interrupted')
                                : runProgress.lifecycle === 'partial'
                                  ? t('Incomplete')
                                  : lifecycleLabel(runProgress.lifecycle)
                            } · ${runProgress.counts.succeededSteps}/${runProgress.counts.totalSteps}`}
                          </span>
                        </span>
                      )}
                    </div>
                    {isZeroOutputInterrupted ? (
                      <p className="om-ads-delivery-sub">
                        {distinctDeliverySub || t('Generation interrupted — no deliverables saved yet')}
                      </p>
                    ) : (
                      distinctDeliverySub && (!isDeliverablesShowcase || showPipelineStrip) && (
                        <p className="om-ads-delivery-sub">{distinctDeliverySub}</p>
                      )
                    )}
                  </div>
                </div>

                <div className="om-ads-run-loop-actions">
                  {agentTask && onOpenAgentChat && (
                    <Button
                      variant={!hasRealOutputs && !agentWorking ? 'primary' : 'plain'}
                      size="xs"
                      type="button"
                      className={!hasRealOutputs && !agentWorking ? 'om-ads-sume-primary-cta' : 'om-ads-sume-ghost-cta'}
                      onClick={() => onOpenAgentChat(agentTask.chatId)}
                    >
                      {agentWorking ? (
                        <RiLoader4Line size={13} className="om-sume-campaign-running-icon" aria-hidden="true" />
                      ) : (
                        <RiArrowRightUpLine size={14} aria-hidden="true" />
                      )}
                      <span>
                        {agentWorking
                          ? t('View progress in chat')
                          : t('Continue in chat')}
                      </span>
                    </Button>
                  )}
                  {run && hasRealOutputs && (
                    <Button
                      variant="primary"
                      size="xs"
                      type="button"
                      className="om-scenario-export-cta om-ads-sume-primary-cta"
                      loading={exportingBundle}
                      disabled={exportingBundle}
                      icon={<RiDownload2Line size={14} />}
                      onClick={() => void onExportBundle()}
                    >
                      {exportingBundle ? t('Packing…') : t('Export all')}
                    </Button>
                  )}
                </div>
              </div>

              {/* Compact Single-Row Inline Step Pills (shown while running or partially failed; hidden on 0/4 interrupted runs) */}
              {showInlineStepPills && (
                <div className="om-ads-pipeline-strip" data-run-progress-list="">
                  {runProgress.steps.map(step => {
                    const targetTab: 'video' | 'social' | 'image' | 'page' | null =
                      step.type === 'video' ? 'video'
                        : step.type === 'social-pack' ? 'social'
                          : step.type === 'image' ? 'image'
                            : step.type === 'web-page' ? 'page'
                              : null;
                    const canJump = step.state === 'succeeded' && targetTab !== null;
                    const isActiveTab = canJump && outputFilterTab === targetTab;
                    return (
                      <div
                        key={step.stepId}
                        className="om-ads-pipeline-pill"
                        data-step-id={step.stepId}
                        data-step-state={step.state}
                        data-clickable={canJump ? 'true' : undefined}
                        data-active-filter={isActiveTab ? 'true' : undefined}
                        role={canJump ? 'button' : undefined}
                        tabIndex={canJump ? 0 : undefined}
                        title={step.error || stepStateLabel(step.state)}
                        onClick={() => {
                          if (!canJump || !targetTab) return;
                          setOutputFilterTab(prev => (prev === targetTab ? 'all' : targetTab));
                        }}
                        onKeyDown={event => {
                          if (!canJump || !targetTab) return;
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setOutputFilterTab(prev => (prev === targetTab ? 'all' : targetTab));
                          }
                        }}
                      >
                        <span className="om-ads-pipeline-pill-dot" data-step-state={step.state} aria-hidden="true">
                          {step.state === 'succeeded' ? (
                            <RiCheckLine size={12} />
                          ) : step.state === 'running' || step.state === 'queued' ? (
                            <RiLoader4Line size={11} className="om-scenario-spin" />
                          ) : null}
                        </span>
                        <span className="om-ads-pipeline-pill-title">{t(step.title)}</span>
                        {step.error && (
                          <span className="om-ads-pipeline-pill-err" title={step.error}>
                            {step.error}
                          </span>
                        )}
                        {step.retryable && (
                          <Button
                            type="button"
                            variant="plain"
                            size="sm"
                            className="om-ads-pipeline-pill-retry"
                            disabled={retryingStepId === step.stepId}
                            data-retry-step={step.stepId}
                            onClick={event => {
                              event.stopPropagation();
                              void handleRetryStepClick(step.stepId, step.retryIteration);
                            }}
                          >
                            {retryingStepId === step.stepId ? t('Retrying…') : t('Retry')}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Compact ZIP Packaging, Missing Items & Short-Lived Signed Download Bar */}
              {exportState && exportState.status !== 'idle' && (
                <div className="om-ads-zip-card" data-zip-export-card={exportState.status} role="status" aria-live="polite">
                  <div className="om-ads-zip-head">
                    <div className="om-ads-zip-status">
                      <RemixIcon
                        name={
                          exportState.status === 'packing' || exportState.status === 'downloading'
                            ? 'loader-4-line'
                            : exportState.status === 'error' || exportState.status === 'expired'
                              ? 'error-warning-line'
                              : 'checkbox-circle-line'
                        }
                        size={15}
                        className={exportState.status === 'packing' || exportState.status === 'downloading' ? 'om-scenario-spin' : undefined}
                      />
                      <strong>
                        {exportState.status === 'packing'
                          ? t('Packaging real artifact files and manifest…')
                          : exportState.status === 'downloading'
                            ? t('Short-lived download link ready, downloading ZIP…')
                            : exportState.status === 'expired'
                              ? t('Short-lived download link expired — refresh to download')
                              : exportState.status === 'error'
                                ? t('ZIP packaging or download failed')
                                : exportState.bundle?.partial
                                  ? t('Partial kit exported — review missing items')
                                  : t('Export finished')}
                      </strong>
                    </div>
                    <div className="om-ads-zip-actions">
                      {(exportState.status === 'ready' || exportState.status === 'expired') && onDownloadBundle && (
                        <Button
                          variant="secondary"
                          size="xs"
                          type="button"
                          onClick={() => void onDownloadBundle()}
                        >
                          {exportState.status === 'expired'
                            ? t('Refresh signed link')
                            : t('Download ZIP again')}
                        </Button>
                      )}
                      {exportState.status === 'error' && (
                        <Button
                          variant="secondary"
                          size="xs"
                          type="button"
                          onClick={() => void onExportBundle()}
                        >
                          {t('Retry export')}
                        </Button>
                      )}
                    </div>
                  </div>
                  {exportState.error && (
                    <p className="om-ads-zip-error">{exportState.error}</p>
                  )}
                  {exportState.bundle && (
                    <div className="om-ads-zip-meta">
                      <span>{exportState.bundle.filename}</span>
                      <span>{formatZipBytes(exportState.bundle.bytes)}</span>
                      <span>{t('{count} entries (incl. manifest.json)', { count: exportState.bundle.entries })}</span>
                      {exportState.expiresAt && (
                        <span>
                          {t('Link valid until {time}', {
                            time: new Date(exportState.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
                          })}
                        </span>
                      )}
                    </div>
                  )}
                  {exportState.bundle?.issues && exportState.bundle.issues.length > 0 && (
                    <div className="om-ads-zip-missing" data-zip-missing-list="">
                      <strong>{isZh ? `缺失与异常项（${exportState.bundle.issues.length}，已写入 manifest.json 与 DELIVERY-STATUS.md）：` : `Missing / failed items (${exportState.bundle.issues.length}, recorded in manifest.json & DELIVERY-STATUS.md):`}</strong>
                      <ul>
                        {exportState.bundle.issues.map(issue => (
                          <li key={`${issue.stepId}:${issue.state}`}>
                            <span>{t(issue.title)} · {issue.state}{issue.message ? ` · ${issue.message}` : ''}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Carrier Filter Tabs */}
              {hasRealOutputs && (
                <div className="om-ads-delivery-tabs" role="tablist" aria-label={isZh ? '按载体筛选产物' : 'Filter deliverables by format'}>
                  <Button
                    variant="plain"
                    type="button"
                    role="tab"
                    aria-selected={outputFilterTab === 'all'}
                    className="om-ads-delivery-tab"
                    onClick={() => setOutputFilterTab('all')}
                  >
                    <span>{t('All')}</span>
                    <small>{groupedOutputs.totalVisible}</small>
                  </Button>
                  {groupedOutputs.videos.length > 0 && (
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={outputFilterTab === 'video'}
                      className="om-ads-delivery-tab"
                      onClick={() => setOutputFilterTab('video')}
                    >
                      <span>{t('Shorts')}</span>
                      <small>{groupedOutputs.videos.length}</small>
                    </Button>
                  )}
                  {groupedOutputs.socialPosts.length > 0 && (
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={outputFilterTab === 'social'}
                      className="om-ads-delivery-tab"
                      onClick={() => setOutputFilterTab('social')}
                    >
                      <span>{t('Social')}</span>
                      <small>{groupedOutputs.socialPosts.length}</small>
                    </Button>
                  )}
                  {groupedOutputs.images.length > 0 && (
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={outputFilterTab === 'image'}
                      className="om-ads-delivery-tab"
                      onClick={() => setOutputFilterTab('image')}
                    >
                      <span>{t('Photos')}</span>
                      <small>{groupedOutputs.images.length}</small>
                    </Button>
                  )}
                  {groupedOutputs.pages.length > 0 && (
                    <Button
                      variant="plain"
                      type="button"
                      role="tab"
                      aria-selected={outputFilterTab === 'page'}
                      className="om-ads-delivery-tab"
                      onClick={() => setOutputFilterTab('page')}
                    >
                      <span>{t('Landing page')}</span>
                      <small>{groupedOutputs.pages.length}</small>
                    </Button>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Action-Required Banner: Only shown when Super Agent explicitly pauses for user confirmation (normal progress already lives in the Hero Card above) */}
          {agentWorking && agentTask?.state === 'waiting' && (
            <div className="om-ads-batch-banner" role="status">
              <RiInformationLine size={15} />
              <div className="om-ads-batch-banner-copy">
                <strong>
                  {t('Super Agent is waiting for approval. Open the task to continue.')}
                </strong>
              </div>
              {onOpenAgentChat && (
                <Button
                  variant="secondary"
                  size="xs"
                  type="button"
                  onClick={() => onOpenAgentChat(agentTask.chatId)}
                >
                  {t('Review task')}
                </Button>
              )}
            </div>
          )}

          {/* Unified Bento Wall ("All") + Focused Category Views */}
          {hasRealOutputs && !showReferenceBoard && (() => {
            const assetChannelSpec = (item: PoolItem, step: ScenarioStepDefinition) =>
              resolveAssetChannelSpec(item, step, t);

            const realLightboxEntries = [
              ...mapPoolGroupToLightboxEntries(groupedOutputs.videos, true, assetChannelSpec),
              ...mapPoolGroupToLightboxEntries(groupedOutputs.images, false, assetChannelSpec),
              ...mapPoolGroupToLightboxEntries(groupedOutputs.pages, false, assetChannelSpec),
            ];

            const openRealMediaPreview = (item: PoolItem) => {
              const idx = realLightboxEntries.findIndex(entry => entry.itemId === item.id);
              if (idx >= 0) {
                setLightboxMedia({
                  items: realLightboxEntries.map(({ src, title, channel, size, isVideo }) => ({
                    src,
                    title,
                    channel,
                    size,
                    isVideo,
                  })),
                  index: idx,
                });
                return;
              }
              setPreviewPoolItem(item);
            };

            const openRealRefine = (kind: 'image' | 'video', channel: string, size: string) => {
              if (!onOpenStudioScene) return;
              const productLabel = values.productName?.trim() || run?.title || t(studio.title);
              const prompt = t('Refine {channel} ({size}) for {product}', {
                channel,
                size,
                product: productLabel,
              });
              onOpenStudioScene(mediaEditorDestination(kind === 'video' ? 'text-to-video' : 'text-to-image'), prompt);
            };

            const renderVideoCard = (
              { item, step, motionProjectId, isPrimary }: (typeof groupedOutputs.videos)[number],
            ) => {
              const spec = assetChannelSpec(item, step);
              return (
              <article
                key={item.id}
                className="om-ads-video-card om-ads-editorial-output-card om-ads-kit-card"
                data-primary={isPrimary ? 'true' : undefined}
                role="button"
                tabIndex={0}
                onClick={() => openRealMediaPreview(item)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openRealMediaPreview(item);
                  }
                }}
              >
                <div className="om-ads-video-stage">
                  <PoolThumb item={item} run={run} size="lg" hoverPreview />
                  <div className="om-ads-card-hover-pills">
                    {motionProjectId ? (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-ed-refine-pill"
                        onClick={event => {
                          event.stopPropagation();
                          void onOpenMotionProject(motionProjectId);
                        }}
                      >
                        <RiMovieLine size={12} />
                        <span>{t('Edit clip')}</span>
                      </Button>
                    ) : onOpenStudioScene ? (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-ed-refine-pill"
                        data-refine-in-studio="video"
                        onClick={event => {
                          event.stopPropagation();
                          openRealRefine('video', spec.channel, spec.size);
                        }}
                      >
                        <RiMovieLine size={12} />
                        <span>{t('Edit video')}</span>
                      </Button>
                    ) : null}
                    <Button
                      variant="plain"
                      type="button"
                      className="om-ads-ed-refine-pill"
                      onClick={event => {
                        event.stopPropagation();
                        openRealMediaPreview(item);
                      }}
                    >
                      <RiFullscreenLine size={12} />
                      <span>{t('Preview')}</span>
                    </Button>
                  </div>
                  <span className="om-ads-video-play-dot" aria-hidden="true">
                    <RiPlayFill size={15} />
                  </span>
                </div>
                <div className="om-ads-video-foot om-ads-kit-card-foot">
                  <div className="om-ads-editorial-spec-row">
                    <strong className="om-ads-channel-badge" title={item.label}>{spec.channel}</strong>
                    <span className="om-ads-size-badge" lang="en">{spec.size}</span>
                  </div>
                </div>
              </article>
            );
            };

            const renderSocialCard = (
              { post, mediaItems, key }: (typeof groupedOutputs.socialPosts)[number],
              showSceneBadge: boolean,
            ) => {
              const copyBody = [post.title, post.text, post.hashtags?.join(' ')].filter(Boolean).join('\n\n');
              const firstMedia = mediaItems[0] ?? null;
              const sceneLabel = resolveSocialSceneLabel(post.platform, t, post.aspect);
              const sizeLabel = resolveSocialDimension(post.platform, post.aspect);
              const platformDisplay =
                ({
                  instagram: 'Instagram',
                  tiktok: 'TikTok',
                  xiaohongshu: t('Xiaohongshu'),
                  youtube: 'YouTube',
                  x: 'X',
                } as Record<string, string>)[post.platform.toLowerCase()] ?? post.platform;
              return (
                <article key={key} className="om-ads-social-card om-ads-editorial-output-card om-ads-kit-card" data-platform={post.platform}>
                  <div className="om-ads-social-card-top om-ads-kit-social-head">
                    <div className="om-ads-social-platform">
                      <SocialPlatformGlyph platform={post.platform} size="sm" />
                      <span>{platformDisplay}</span>
                    </div>
                    <Button
                      variant="plain"
                      size="sm"
                      type="button"
                      className="om-ads-social-copy-ghost"
                      onClick={event => {
                        event.stopPropagation();
                        void copyText(copyBody, post.platform);
                      }}
                    >
                      <RiFileCopyLine size={12} />
                      <span>{t('Copy caption')}</span>
                    </Button>
                  </div>

                  {mediaItems.length > 0 && (
                    <div
                      className="om-ads-social-media"
                      data-count={mediaItems.length >= 2 ? 'multi' : 'single'}
                      role="button"
                      tabIndex={0}
                      onClick={() => firstMedia && openRealMediaPreview(firstMedia)}
                      onKeyDown={event => {
                        if ((event.key === 'Enter' || event.key === ' ') && firstMedia) {
                          event.preventDefault();
                          openRealMediaPreview(firstMedia);
                        }
                      }}
                    >
                      {mediaItems.slice(0, 2).map(media => (
                        <div key={media.id} className="om-ads-social-media-cell">
                          <PoolThumb item={media} run={run} size="lg" hoverPreview />
                          {media.kind === 'video' && (
                            <span className="om-ads-social-video-tag" aria-hidden="true">
                              <RiPlayFill size={11} />
                            </span>
                          )}
                        </div>
                      ))}
                      {firstMedia && (
                        <div className="om-ads-card-hover-pills">
                          <Button
                            variant="plain"
                            type="button"
                            className="om-ads-ed-refine-pill"
                            onClick={event => {
                              event.stopPropagation();
                              openRealMediaPreview(firstMedia);
                            }}
                          >
                            <RiFullscreenLine size={12} />
                            <span>{t('Preview')}</span>
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="om-ads-social-body">
                    {post.title && <strong className="om-ads-social-title">{post.title}</strong>}
                    <p className="om-ads-social-text">{post.text}</p>
                    {post.hashtags && post.hashtags.length > 0 && (
                      <div className="om-ads-social-tags">
                        {post.hashtags.slice(0, 3).map((tag, i) => (
                          <span key={`${tag}-${i}`}>{tag.startsWith('#') ? tag : `#${tag}`}</span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="om-ads-kit-card-foot">
                    <div className="om-ads-editorial-spec-row">
                      <strong className="om-ads-channel-badge">{showSceneBadge ? sceneLabel : platformDisplay}</strong>
                      <span className="om-ads-size-badge" lang="en">{sizeLabel}</span>
                    </div>
                  </div>
                </article>
              );
            };

            const renderPhotoCard = (
              { item, step }: (typeof groupedOutputs.images)[number],
              _showTypeBadge: boolean,
            ) => {
              const spec = assetChannelSpec(item, step);
              return (
                <article
                  key={item.id}
                  className="om-ads-photo-card om-ads-editorial-output-card om-ads-kit-card"
                  data-item-kind={item.kind}
                  role="button"
                  tabIndex={0}
                  onClick={() => openRealMediaPreview(item)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openRealMediaPreview(item);
                    }
                  }}
                >
                  <div className="om-ads-photo-stage" data-item-kind={item.kind}>
                    <PoolThumb item={item} run={run} size="lg" hoverPreview />
                    <div className="om-ads-card-hover-pills">
                      {onOpenStudioScene && (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-ads-ed-refine-pill"
                          data-refine-in-studio="image"
                          onClick={event => {
                            event.stopPropagation();
                            openRealRefine('image', spec.channel, spec.size);
                          }}
                        >
                          <RiEditLine size={12} />
                          <span>{t('Edit image')}</span>
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="om-ads-photo-foot om-ads-kit-card-foot om-ads-editorial-spec-row">
                    <strong className="om-ads-channel-badge" title={item.label}>{spec.channel}</strong>
                    <span className="om-ads-size-badge" lang="en">{spec.size}</span>
                  </div>
                </article>
              );
            };

            const renderPageCard = (
              { item, step }: (typeof groupedOutputs.pages)[number],
              _showTypeBadge: boolean,
            ) => {
              const spec = assetChannelSpec(item, step);
              return (
              <article
                key={item.id}
                className="om-ads-page-card om-ads-editorial-output-card om-ads-kit-card"
                role="button"
                tabIndex={0}
                onClick={() => openRealMediaPreview(item)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openRealMediaPreview(item);
                  }
                }}
              >
                <div className="om-ads-page-chrome om-ads-kit-page-chrome" aria-hidden="true">
                  <span className="om-ads-page-dots"><i /><i /><i /></span>
                  <span className="om-ads-page-url">{values.productName?.trim() || item.label}</span>
                </div>
                <div className="om-ads-page-stage">
                  <PoolThumb item={item} run={run} size="lg" hoverPreview />
                  <div className="om-ads-card-hover-pills">
                    {item.ref.type === 'design' ? (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-ed-refine-pill"
                        onClick={event => {
                          event.stopPropagation();
                          if (item.ref.type === 'design') onOpenDesignProject(item.ref.projectId);
                        }}
                      >
                        <RiArrowRightUpLine size={12} aria-hidden="true" />
                        <span>{t('Edit layout')}</span>
                      </Button>
                    ) : onOpenStudioScene ? (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-ed-refine-pill"
                        data-refine-in-studio="image"
                        onClick={event => {
                          event.stopPropagation();
                          openRealRefine('image', spec.channel, spec.size);
                        }}
                      >
                        <RiEditLine size={12} aria-hidden="true" />
                        <span>{t('Edit image')}</span>
                      </Button>
                    ) : null}
                  </div>
                </div>
                <div className="om-ads-page-foot om-ads-kit-card-foot">
                  <div className="om-ads-editorial-spec-row">
                    <strong className="om-ads-channel-badge" title={item.label}>{spec.channel}</strong>
                    <span className="om-ads-size-badge" lang="en">{spec.size}</span>
                  </div>
                </div>
              </article>
            );
            };

            const renderAudioStripCard = ({ item, step }: (typeof groupedOutputs.audios)[number]) => {
              const spec = assetChannelSpec(item, step);
              const audioUrl = item.ref.type === 'asset' ? assetMediaUrl(item.ref.assetId, item.ref.versionId) : null;
              return (
                <article key={item.id} className="om-ads-audio-strip-card">
                  <div className="om-ads-audio-strip-meta">
                    <span className="om-ads-audio-strip-icon" aria-hidden="true">
                      <RiMusic2Line size={15} />
                    </span>
                    <div className="om-ads-audio-strip-copy">
                      <strong title={item.label}>{item.label || spec.channel}</strong>
                      <span>{spec.channel}</span>
                    </div>
                  </div>
                  {audioUrl ? (
                    <audio
                      className="om-ads-audio-strip-player"
                      controls
                      preload="metadata"
                      src={audioUrl}
                    />
                  ) : null}
                </article>
              );
            };

            const primaryVideo = groupedOutputs.videos[0] ?? null;
            const extraVideos = groupedOutputs.videos.slice(1);
            const primaryPage = groupedOutputs.pages[0] ?? null;
            const extraPages = groupedOutputs.pages.slice(1);
            const leadSocial = groupedOutputs.socialPosts[0] ?? null;
            const remainingSocials = groupedOutputs.socialPosts.slice(1);
            const heroCount = Number(Boolean(primaryVideo)) + Number(Boolean(primaryPage)) + Number(Boolean(leadSocial));
            const heroLayoutKey =
              primaryVideo && primaryPage && leadSocial
                ? 'trio'
                : primaryPage && (primaryVideo || leadSocial)
                  ? 'duo-wide'
                  : heroCount === 2
                    ? 'duo'
                    : 'single';

            return (
              <div className="om-ads-delivery-sections" data-delivery-showcase="">
                {outputFilterTab === 'all' ? (
                  <div className="om-ads-editorial-board-stack" data-all-bento="">
                    {heroCount > 0 && (
                      <section className="om-ads-board-section" aria-label={t('Featured campaign kit')}>
                        <header className="om-ads-board-section-head">
                          <h3>{t('Featured campaign kit')}</h3>
                          <span className="om-ads-board-section-count">{heroCount}</span>
                        </header>
                        <div className="om-ads-editorial-hero-trio" data-hero-layout={heroLayoutKey}>
                          {primaryVideo && renderVideoCard(primaryVideo)}
                          {primaryPage && renderPageCard(primaryPage, true)}
                          {leadSocial && renderSocialCard(leadSocial, true)}
                        </div>
                      </section>
                    )}

                    {groupedOutputs.images.length > 0 && (
                      <section className="om-ads-board-section" aria-label={t('Product Visuals')}>
                        <header className="om-ads-board-section-head">
                          <h3>{t('Product Visuals')}</h3>
                          <span className="om-ads-board-section-count">{groupedOutputs.images.length}</span>
                        </header>
                        <div
                          className="om-ads-editorial-photo-strip"
                          data-cols={groupedOutputs.images.length <= 4 ? String(groupedOutputs.images.length) : '5'}
                        >
                          {groupedOutputs.images.map(entry => renderPhotoCard(entry, true))}
                        </div>
                      </section>
                    )}

                    {groupedOutputs.audios.length > 0 && (
                      <section className="om-ads-board-section" aria-label={t('Audio')}>
                        <header className="om-ads-board-section-head">
                          <h3>{t('Audio')}</h3>
                          <span className="om-ads-board-section-count">{groupedOutputs.audios.length}</span>
                        </header>
                        <div className="om-ads-audio-strip-list">
                          {groupedOutputs.audios.map(entry => renderAudioStripCard(entry))}
                        </div>
                      </section>
                    )}

                    {(extraVideos.length > 0 || remainingSocials.length > 0 || extraPages.length > 0) && (
                      <section className="om-ads-board-section" aria-label={t('More deliverables')}>
                        <header className="om-ads-board-section-head">
                          <h3>{t('More deliverables')}</h3>
                          <span className="om-ads-board-section-count">
                            {extraVideos.length + remainingSocials.length + extraPages.length}
                          </span>
                        </header>
                        <div className="om-ads-all-bento">
                          {extraVideos.map(entry => renderVideoCard(entry))}
                          {remainingSocials.map(entry => renderSocialCard(entry, true))}
                          {extraPages.map(entry => renderPageCard(entry, true))}
                        </div>
                      </section>
                    )}
                  </div>
                ) : (
                  <>
                    {/* 1. Shorts & Video Deliverables */}
                    {outputFilterTab === 'video' && groupedOutputs.videos.length > 0 && (
                      <section className="om-ads-delivery-section" aria-label={t('Promo Shorts & Videos')}>
                        <header className="om-ads-delivery-section-head">
                          <div className="om-ads-delivery-section-title">
                            <RiFilmLine size={15} />
                            <h3>{t('Promo Shorts & Videos')}</h3>
                            <span className="om-ads-delivery-section-count">{groupedOutputs.videos.length}</span>
                          </div>
                        </header>
                        <div className="om-ads-video-grid">
                          {groupedOutputs.videos.map(entry => renderVideoCard(entry))}
                        </div>
                      </section>
                    )}

                    {/* 2. Social Publishing Pack */}
                    {outputFilterTab === 'social' && groupedOutputs.socialPosts.length > 0 && (
                      <section className="om-ads-delivery-section" aria-label={t('Social Publishing Pack')}>
                        <header className="om-ads-delivery-section-head">
                          <div className="om-ads-delivery-section-title">
                            <RiSparklingLine size={15} />
                            <h3>{t('Social Publishing Pack')}</h3>
                            <span className="om-ads-delivery-section-count">{groupedOutputs.socialPosts.length}</span>
                          </div>
                        </header>
                        <div className="om-ads-social-grid">
                          {groupedOutputs.socialPosts.map(entry => renderSocialCard(entry, true))}
                        </div>
                      </section>
                    )}

                    {/* 3. Studio Product Photography Gallery */}
                    {outputFilterTab === 'image' && groupedOutputs.images.length > 0 && (
                      <section className="om-ads-delivery-section" aria-label={t('Product Visuals')}>
                        <header className="om-ads-delivery-section-head">
                          <div className="om-ads-delivery-section-title">
                            <RiImageLine size={15} />
                            <h3>{t('Product Visuals')}</h3>
                            <span className="om-ads-delivery-section-count">{groupedOutputs.images.length}</span>
                          </div>
                        </header>
                        <div className="om-ads-photo-grid">
                          {groupedOutputs.images.map(entry => renderPhotoCard(entry, true))}
                        </div>
                      </section>
                    )}

                    {/* 4. Wide Landing / Detail Page Cards */}
                    {outputFilterTab === 'page' && groupedOutputs.pages.length > 0 && (
                      <section className="om-ads-delivery-section" aria-label={t('Product Detail Page')}>
                        <header className="om-ads-delivery-section-head">
                          <div className="om-ads-delivery-section-title">
                            <RiGlobalLine size={15} />
                            <h3>{t('Product Detail Page')}</h3>
                            <span className="om-ads-delivery-section-count">{groupedOutputs.pages.length}</span>
                          </div>
                        </header>
                        <div className="om-ads-page-grid">
                          {groupedOutputs.pages.map(entry => renderPageCard(entry, true))}
                        </div>
                      </section>
                    )}
                  </>
                )}

                {/* 5. Scripts (only when present and All tab is selected) */}
                {outputFilterTab === 'all' && groupedOutputs.scripts.length > 0 && (
                  <section className="om-ads-delivery-section" aria-label={t('Scripts')}>
                    <header className="om-ads-delivery-section-head">
                      <div className="om-ads-delivery-section-title">
                        <RiFileTextLine size={15} />
                        <h3>{t('Scripts')}</h3>
                      </div>
                    </header>
                    <div className="om-ads-script-list">
                      {groupedOutputs.scripts.map(({ text, step, key }) => (
                        <article key={key} className="om-ads-real-copy-card">
                          <div className="om-ads-real-copy-head">
                            <RiFileTextLine size={14} />
                            <strong>{t(step.title)}</strong>
                            <Button
                              variant="plain"
                              type="button"
                              className="om-ads-real-copy-btn"
                              onClick={() => void copyText(text, t(step.title))}
                            >
                              <RiFileCopyLine size={12} />
                              <span>{isZh ? '复制脚本' : 'Copy'}</span>
                            </Button>
                          </div>
                          <p>{text}</p>
                        </article>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            );
          })()}

          {!hasRealOutputs && !showReferenceBoard && outputsPanelOpen && (
            <AdsEditorialBlueprint
              scenarioId={scenario.id}
              outputFilterTab={outputFilterTab}
              onSelectFilterTab={setOutputFilterTab}
              productPreviewThumb={productPreviewThumb}
              productLabel={values.productName?.trim() || run?.title || t(studio.title)}
              agentWorking={agentWorking}
              agentTask={agentTask}
              onOpenAgentChat={onOpenAgentChat}
              onOpenStudioScene={onOpenStudioScene}
              onOpenLightbox={setLightboxMedia}
            />
          )}

          {showReferenceBoard && (
            <div className="om-ads-sample-banner" role="note">
              <RiInformationLine size={14} />
              <span>
                {isZh
                  ? '以下为参考排版示例（非当前商品实产）：右侧选择风格与参数后，点击生成将产出你的真实物料。'
                  : 'Static layout samples for reference (not generated for this product). Generate from the right panel to create real outputs.'}
              </span>
            </div>
          )}
          {/* MAIN CAMPAIGN BOARD GRID — Cohesive Carrier-Differentiated Moodboard */}
          {showReferenceBoard && <div className="om-ads-grid om-ads-grid--clean">
            {visibleCards.map(card => {
              const angleMeta = sellingAngles.find(a => a.id === card.angle);
              const fullCopy = [card.headline, card.subcopy, card.hashtags?.join(' ')].filter(Boolean).join('\n\n');
              const shortTitle = card.headline.includes('·')
                ? card.headline.split('·').slice(-1)[0].trim()
                : card.headline;
              const isWidePage = Boolean(card.isHeroWide && activeKindFilter === 'all');
              const isDerivedPage = card.kind === 'page' && card.visualMode === 'derived';
              const isSocialFeedCard = card.kind === 'social';
              const isDerivedImage = card.kind === 'image' && card.visualMode === 'derived';

              return (
                <article
                  key={card.id}
                  className="om-ads-card om-ads-card--clean"
                  data-kind={card.kind}
                  data-wide={isWidePage ? 'true' : undefined}
                  data-visual-mode={card.visualMode}
                  data-crop={card.cropVariant}
                  style={{ '--om-card-accent': brandAccent } as CSSProperties}
                >
                  {/* Carrier-Native Stage */}
                  <div
                    className="om-ads-card-stage"
                    onClick={() => setLightboxCard(card)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={event => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setLightboxCard(card);
                      }
                    }}
                  >
                    {isDerivedPage ? (
                      <div className="om-ads-derived-page">
                        <div className="om-ads-derived-browser-bar" aria-hidden="true">
                          <span className="om-ads-derived-dots"><i /><i /><i /></span>
                          <span className="om-ads-derived-url">{card.domain || 'shop.yourbrand.com'}</span>
                        </div>
                        <div className="om-ads-derived-page-body">
                          <div className="om-ads-derived-page-copy">
                            <span className="om-ads-derived-eyebrow">{campaignIdentity.brandTitle}</span>
                            <h4>{shortTitle}</h4>
                            <p>{card.subcopy}</p>
                            <div className="om-ads-derived-page-actions">
                              <span className="om-ads-derived-cta">{card.ctaText}</span>
                              {card.priceTag && (
                                <span className="om-ads-derived-price">
                                  {card.priceTag.split('·')[0].trim()}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="om-ads-derived-page-art">
                            <img src={card.poster} alt={card.headline} loading="lazy" />
                          </div>
                        </div>
                      </div>
                    ) : isSocialFeedCard ? (
                      <div className="om-ads-derived-social">
                        <div className="om-ads-derived-social-art">
                          <img src={card.poster} alt={card.headline} loading="lazy" />
                        </div>
                        <div className="om-ads-derived-social-foot">
                          <div className="om-ads-derived-social-head">
                            {card.platform && <SocialPlatformGlyph platform={card.platform} size="sm" />}
                            <strong>{campaignIdentity.brandTitle}</strong>
                            <span>{card.ratio}</span>
                          </div>
                          <p>{card.subcopy}</p>
                        </div>
                      </div>
                    ) : (
                      <img src={card.poster} alt={card.headline} loading="lazy" />
                    )}

                    {/* Subtle Cohesive Blueprint Cue for Derived Image Variants */}
                    {isDerivedImage && (
                      <span className="om-ads-derived-cue">
                        {card.cropVariant === 'detail'
                          ? (isZh ? '同系列细节延展' : 'Detail variant')
                          : card.cropVariant === 'scene'
                            ? (isZh ? '同系列场景延展' : 'Scene variant')
                            : (isZh ? '同系列转化延展' : 'Offer variant')}
                      </span>
                    )}

                    {card.kind === 'video' && (
                      <>
                        <span className="om-ads-video-play-badge" aria-hidden="true">
                          <RiPlayFill size={18} />
                        </span>
                        <div className="om-ads-video-timeline" aria-hidden="true">
                          <span className="om-ads-video-time">{card.duration || '00:30'}</span>
                          <span className="om-ads-video-track">
                            <span className="om-ads-video-fill" />
                          </span>
                          <span className="om-ads-video-beats">
                            {isZh ? '钩子 · 卖点 · 促单' : 'Hook · Proof · CTA'}
                          </span>
                        </div>
                      </>
                    )}

                    {/* Hover-Only Quick Actions Dock (Real Actions Only) */}
                    <div className="om-ads-hover-dock" onClick={event => event.stopPropagation()}>
                      <Button variant="plain" type="button" onClick={() => setLightboxCard(card)} title={isZh ? '放大预览' : 'Preview'}>
                        <RiFullscreenLine size={13} />
                        <span>{isZh ? '预览' : 'Preview'}</span>
                      </Button>
                      {(card.kind === 'social' || card.kind === 'page') && (
                        <Button variant="plain" type="button" onClick={() => void copyText(fullCopy, card.channelLabel)} title={t('Copy caption')}>
                          <RiFileCopyLine size={13} />
                          <span>{isZh ? '复制' : 'Copy'}</span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Clean Merchant-Focused Caption */}
                  <div className="om-ads-card-caption-line">
                    <strong title={card.headline}>
                      {card.platform ? <SocialPlatformGlyph platform={card.platform} size="sm" /> : null}
                      <span>{shortTitle}</span>
                    </strong>
                    {card.visualMode === 'anchor' ? (
                      <span className="om-ads-angle-mini">{isZh ? '主视觉锚点' : 'Hero Anchor'}</span>
                    ) : angleMeta ? (
                      <span className="om-ads-angle-mini">{isZh ? angleMeta.zhLabel : angleMeta.label}</span>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>}
        </section>}

        {/* RIGHT INSPECTOR PANEL (Centered Focus Card before generation; Animated Slide Drawer when Showcase Completed) */}
        <div
          className={isFocusSetup ? 'om-ads-focus-slot' : 'om-ads-drawer-slot'}
          data-open={isFocusSetup || showRightInspector ? 'true' : 'false'}
          aria-hidden={!isFocusSetup && !showRightInspector ? true : undefined}
        >
        <aside className="om-ads-inspector om-ads-inspector--clean" data-layout={isFocusSetup ? 'focus' : 'split'} data-post-gen={hasRealOutputs ? 'true' : undefined} aria-label={isZh ? '控制面板' : 'Inspector'}>
          <div className="om-ads-inspector-body om-ads-inspector-body--compact">
              {!isFocusSetup && (hasRealOutputs || isDeliverablesShowcase) && (
                <div className="om-ads-drawer-header">
                  <div className="om-ads-drawer-header-copy">
                    <strong>{t('Edit & regenerate')}</strong>
                    <span>{t('Tweak product, style, or deliverables to run a new pass')}</span>
                  </div>
                  {isDeliverablesShowcase && (
                    <Button
                      variant="ghost"
                      size="xs"
                      type="button"
                      className="om-ads-drawer-close"
                      aria-label={t('Close panel')}
                      icon={<RiCloseLine size={14} />}
                      onClick={() => setSetupDrawerOpen(false)}
                    />
                  )}
                </div>
              )}
              {isFocusSetup && (
                <>
                  <div className="om-ads-focus-util-row">
                    <div className="om-ads-focus-util-left">
                      {campaignSwitcherNode}
                    </div>
                    {onOpenHub && (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-focus-close-btn"
                        aria-label={t('Marketing Studio')}
                        title={t('Marketing Studio')}
                        onClick={onOpenHub}
                      >
                        <RiCloseLine size={16} />
                      </Button>
                    )}
                  </div>
                  <div className="om-ads-focus-header">
                    <div className="om-ads-focus-header-copy">
                      <h1 className="om-ads-focus-title">{t(studio.title)}</h1>
                      <p className="om-ads-focus-sub">
                        {t('Paste a link or upload a photo — ship stills, page, shorts & social posts in 3 steps')}
                      </p>
                    </div>
                  </div>
                </>
              )}
              {/* Clean Inline 3-Step Flow Trail (No Stacked Horizontal Bars) */}
              <nav className="om-ads-flow-stepper" aria-label={t('Creation steps')}>
                {([
                  { num: 1 as const, key: 'Product' },
                  { num: 2 as const, key: 'Style' },
                  { num: 3 as const, key: 'Output' },
                ]).map((step, idx) => {
                  const isCurrent = openRailStep === step.num;
                  const isDone = openRailStep > step.num;
                  return (
                    <Fragment key={step.num}>
                      {idx > 0 && (
                        <span className="om-ads-flow-sep" aria-hidden="true">
                          <RiArrowRightSLine size={13} />
                        </span>
                      )}
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-flow-step"
                        data-active={isCurrent || undefined}
                        data-done={isDone || undefined}
                        aria-current={isCurrent ? 'step' : undefined}
                        onClick={() => selectRailStep(step.num)}
                      >
                        <i className="om-ads-flow-num" lang="en">
                          {isDone ? <RiCheckLine size={10} /> : step.num}
                        </i>
                        <span className="om-ads-flow-label">{t(step.key)}</span>
                      </Button>
                    </Fragment>
                  );
                })}
              </nav>

              {seedNotice && (
                <div className="om-onb-seed-banner om-onb-seed-banner--rail" role="status">
                  {seedNotice.poster && (
                    <img src={seedNotice.poster} alt="" className="om-onb-seed-thumb" />
                  )}
                  <div className="om-onb-seed-copy">
                    <span>{seedNotice.title}</span>
                  </div>
                  <Button
                    variant="plain"
                    type="button"
                    className="om-onb-seed-close"
                    aria-label={isZh ? '关闭提示' : 'Dismiss'}
                    onClick={() => setSeedNotice(null)}
                  >
                    <RiCloseLine size={14} />
                  </Button>
                </div>
              )}

              {saveState === 'error' && (
                <div className="om-ads-save-pill om-ads-save-pill--rail" role="status" aria-live="polite" data-brief-save="error">
                  <i className="om-ads-save-dot" aria-hidden="true" />
                  <span>{isZh ? '草稿保存失败，尚未保存的修改仍保留在此页' : 'Draft save failed. Unsaved edits remain on this page.'}</span>
                  <Button variant="plain" size="sm" onClick={() => void flush(true)}>{t('Retry')}</Button>
                </div>
              )}
              {pendingSource && (
                <section className="om-ads-rail-block" aria-label={t('Confirm product change')}>
                  <strong>{t('Create a separate product draft?')}</strong>
                  <p>{t('Current benefits, prices, uploaded assets and results stay in the old draft. The new draft starts with only the selected source. Reopen the old draft from run history.')}</p>
                  <p>{pendingSource.pageUrl || pendingSource.productName || t('Sample product')}</p>
                  <Button variant="plain" disabled={changingSource || !onCreateProductDraft} onClick={() => void applySource(pendingSource, true)}>{t('Keep old draft & create new')}</Button>
                  <Button variant="plain" disabled={changingSource} onClick={() => { setPendingSource(null); pendingProduct.current = null; setQuickUrl(values.pageUrl ?? ''); urlEdited.current = false; }}>{t('Cancel')}</Button>
                  {!onCreateProductDraft && <p>{isZh ? '当前入口无法新建草稿，请从工作流新建后再保存链接。' : 'Create a new workflow draft before saving this link.'}</p>}
                </section>
              )}

              {/* STEP 1: PRODUCT & BRIEF (Desktop 2-Col Core + Compact Import + Inline Optional Chips) */}
              {openRailStep === 1 && (
                <div className="om-ads-flow-pane">
                  {usesProduct && (
                    <StudioProductPicker selected={product} onSelect={next => void selectProduct(next)} toast={toast} />
                  )}
                  {/* Zone 1: Left-Aligned Compact Import Row */}
                  <div className="om-ads-rail-block">
                    <div className="om-ads-import-head">
                      <div className="om-ads-source-switch" role="tablist" aria-label={t('Import mode')}>
                        <Button
                          variant="plain"
                          type="button"
                          role="tab"
                          data-source-tab="url"
                          aria-selected={importTab === 'url'}
                          onClick={() => { setSourceMode('url'); setImportTab('url'); setShowPasteHelper(false); }}
                        >
                          <RiLink size={12} />
                          <span>{t('Product link')}</span>
                        </Button>
                        <Button
                          variant="plain"
                          type="button"
                          role="tab"
                          data-source-tab="upload"
                          aria-selected={importTab === 'upload'}
                          onClick={() => { setSourceMode('upload'); setImportTab('upload'); setShowPasteHelper(false); }}
                        >
                          <RiUpload2Line size={12} />
                          <span>{t('Upload photos')}</span>
                        </Button>
                      </div>
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-rail-link"
                        aria-expanded={importTab === 'paste' || showPasteHelper}
                        onClick={() => {
                          const nextOpen = !(importTab === 'paste' || showPasteHelper);
                          setSourceMode('url');
                          setImportTab(nextOpen ? 'paste' : 'url');
                          setShowPasteHelper(nextOpen);
                        }}
                      >
                        <RiFileTextLine size={12} />
                        <span>{t('Paste copy')}</span>
                      </Button>
                      {(urlSamples[0] || presets.length > 0) && (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-ads-rail-link om-ads-rail-link--sample"
                          onClick={() => {
                            setSourceMode('url');
                            setImportTab('url');
                            setShowPasteHelper(false);
                            if (urlSamples[0]) handleImportUrl(urlSamples[0].url);
                            else applyFirstPreset();
                          }}
                        >
                          <RiSparklingLine size={12} />
                          <span>{t('Try sample')}</span>
                        </Button>
                      )}
                    </div>

                    {importTab === 'upload' ? (
                      <div
                        className="om-ads-upload-entry-card"
                        data-has-photos={uploadedProductPhotosCount > 0 ? 'true' : undefined}
                        onDragOver={event => { event.preventDefault(); }}
                        onDrop={event => {
                          event.preventDefault();
                          const files = Array.from(event.dataTransfer.files).filter(file => file.type.startsWith('image/'));
                          if (files.length) void uploadFiles(files);
                        }}
                      >
                        <div className="om-ads-upload-entry-copy">
                          <strong>
                            {uploadedProductPhotosCount > 0
                              ? t('{count} product photos ready', { count: uploadedProductPhotosCount })
                              : t('Upload product photos to generate your full kit')}
                          </strong>
                          <span>
                            {t('Skip URL scraping — drag & drop or select product angles (JPG / PNG / WebP)')}
                          </span>
                        </div>
                        <Button
                          variant="secondary"
                          size="xs"
                          type="button"
                          className="om-ads-upload-entry-btn"
                          disabled={uploading}
                          icon={(uploading ? <RiLoader4Line size={14} className={uploading ? 'om-scenario-spin' : undefined} /> : <RiUpload2Line size={14} className={uploading ? 'om-scenario-spin' : undefined} />)}
                          onClick={() => fileInput.current?.click()}
                        >
                          {uploading
                            ? t('Uploading…')
                            : uploadedProductPhotosCount > 0
                              ? t('Add more')
                              : t('Choose photos')}
                        </Button>
                      </div>
                    ) : importTab === 'paste' || showPasteHelper ? (
                      <div className="om-ads-paste-box">
                        <textarea
                          className="om-ads-clean-textarea om-ads-clean-textarea--compact"
                          rows={2}
                          aria-label={t('Paste product text or JSON')}
                          placeholder={t('Paste product copy, buyer reviews, or product JSON to auto-fill…')}
                          value={pastedStoreRaw}
                          onChange={event => setPastedStoreRaw(event.target.value)}
                        />
                        <div className="om-ads-paste-actions">
                          <Button
                            variant="secondary"
                            size="xs"
                            type="button"
                            disabled={!pastedStoreRaw.trim()}
                            onClick={() => {
                              handleApplyPastedStoreData();
                              setImportTab('url');
                            }}
                          >
                            {t('Parse & fill')}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="om-ads-compact-url">
                        <RiLink size={13} />
                        <Input
                          type="text"
                          className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                          inputClassName="px-0"
                          value={quickUrl}
                          placeholder={t('Paste product or store URL…')}
                          aria-label={t('Product URL')}
                          onChange={event => { urlEdited.current = true; setQuickUrl(event.target.value); setUrlError(''); }}
                          onKeyDown={event => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              handleImportUrl();
                            }
                          }}
                        />
                        <Button
                          variant="plain"
                          type="button"
                          className="om-ads-compact-url-btn"
                          disabled={!quickUrl.trim()}
                          onClick={() => handleImportUrl()}
                        >
                          {t('Apply')}
                        </Button>
                      </div>
                    )}
                  </div>

                  {sourceMode === 'url' && (urlError || values.pageUrl || urlEdited.current) && (
                    <section className="om-ads-url-status-card" aria-label={isZh ? '链接来源状态' : 'Link source status'}>
                      {urlError ? <p className="om-ads-url-status-error" role="alert">{urlError}</p> : null}
                      {(values.pageUrl || urlEdited.current) && (
                        <div className="om-ads-url-saved-row">
                          {values.pageUrl ? (
                            <a
                              className="om-ads-url-saved-link"
                              href={values.pageUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={values.pageUrl}
                            >
                              <RiLink size={12} />
                              <span>{values.pageUrl}</span>
                              <RiExternalLinkLine size={11} />
                            </a>
                          ) : <span className="om-ads-url-pending-tag">{t('Unsaved URL')}</span>}
                          <div className="om-ads-url-row-actions">
                            {urlEdited.current && (
                              <Button
                                variant="plain"
                                size="sm"
                                className="om-ads-url-discard-btn"
                                onClick={() => { setQuickUrl(values.pageUrl ?? ''); urlEdited.current = false; setUrlError(''); }}
                              >
                                {t('Discard URL edit')}
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                      <p className="om-ads-url-status-note">
                        {urlEdited.current && quickUrl.trim() !== values.pageUrl
                          ? t('URL edit not saved yet — click Apply or Discard.')
                          : values.productSource === 'sample'
                            ? t('Using built-in sample data — edit any field for your real product.')
                            : t('Link saved — automatic scraping is not connected yet. Add product photos, name & selling points below.')}
                      </p>
                    </section>
                  )}

                  {/* Zone 2: Balanced 2-Column Product Core (Left Visual Photo Slot + Right Title & Selling Points) */}
                  <div className="om-ads-product-core-grid">
                    <div className="om-ads-photo-col">
                      <span className="om-ads-field-label">
                        {t('Product photo')}
                      </span>
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-photo-slot"
                        data-filled={Boolean(productPreviewThumb) || undefined}
                        onClick={() => fileInput.current?.click()}
                        onDragOver={event => {
                          event.preventDefault();
                        }}
                        onDrop={event => {
                          event.preventDefault();
                          const dropped = Array.from(event.dataTransfer.files ?? []).filter(file => file.type.startsWith('image/'));
                          if (dropped.length) void uploadFiles(dropped);
                        }}
                      >
                        {productPreviewThumb ? (
                          isFocusSetup ? (
                            <>
                              <img src={productPreviewThumb} alt="" className="om-ads-photo-slot-img" />
                              <span className="om-ads-photo-slot-chip">
                                <RiUpload2Line size={12} />
                                <span>
                                  {uploading
                                    ? t('Uploading…')
                                    : previewPhotoCount > 1
                                      ? t('{count} photos', { count: previewPhotoCount })
                                      : t('Replace')}
                                </span>
                              </span>
                            </>
                          ) : (
                            <span className="om-ads-photo-row">
                              <img src={productPreviewThumb} alt="" className="om-ads-photo-row-thumb" />
                              <span className="om-ads-photo-row-copy">
                                <strong>
                                  {previewPhotoCount > 1
                                    ? t('{count} product photos', { count: previewPhotoCount })
                                    : t('Product photo added')}
                                </strong>
                                <small>{t('Click or drop to replace or add')}</small>
                              </span>
                              <span className="om-ads-photo-row-action">
                                <RiUpload2Line size={12} />
                                <span>{uploading ? t('Uploading…') : t('Change')}</span>
                              </span>
                            </span>
                          )
                        ) : (
                          <span className="om-ads-photo-slot-empty">
                            <span className="om-ads-photo-slot-ico">
                              <RiUpload2Line size={18} />
                            </span>
                            <strong>{uploading ? t('Uploading…') : t('Upload photo')}</strong>
                            <small>{t('Click or drop image')}</small>
                          </span>
                        )}
                      </Button>
                      <input ref={fileInput} type="file" accept="image/*,video/*,audio/*" multiple hidden onChange={event => void upload(event)} />
                    </div>

                    <div className="om-ads-fields-col">
                      {inputFields.length > 0 && (
                        <div className="om-ads-field-group">
                          <span className="om-ads-field-label">{t('Product name')}</span>
                          <div className="om-studio-fields">
                            {inputFields.map(field => (
                              <FieldInput
                                key={field.id}
                                density="compact"
                                aria-label={t(field.label)}
                                value={values[field.id] ?? ''}
                                placeholder={t('Enter brand & product name (e.g. Bioderma Lip Balm 4g×2)')}
                                maxLength={field.maxLength}
                                onChange={event => update({ [field.id]: event.target.value })}
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="om-ads-field-group om-ads-field-group--grow">
                        <span className="om-ads-field-label">{t('Key selling points')}</span>
                        <textarea
                          className="om-ads-clean-textarea om-ads-clean-textarea--core"
                          rows={3}
                          aria-label={t('Core idea')}
                          value={values.idea ?? ''}
                          placeholder={t('Key benefits, specs, or bundle offer…')}
                          onChange={event => update({ idea: event.target.value })}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Zone 3: Optional Buyer Review Evidence (shown only for review-shorts goal) */}
                  {values.commerceGoal === 'review-shorts' && (
                    <div className="om-ads-optional-zone">
                      <div className="om-ads-optional-chips">
                        <Button
                          variant="plain"
                          type="button"
                          className="om-ads-optional-chip"
                          data-active={showReviewFields || Boolean(values.buyerReviews?.trim()) ? 'true' : undefined}
                          aria-expanded={showReviewFields}
                          onClick={() => setShowReviewFields(v => !v)}
                        >
                          {showReviewFields ? <RiSubtractLine size={13} /> : <RiAddLine size={13} />}
                          <span>
                            {values.buyerReviews?.trim()
                              ? t('Buyer reviews · Added')
                              : t('Real buyer reviews')}
                          </span>
                        </Button>
                      </div>

                      {showReviewFields && (
                        <div className="om-ads-review-block om-ads-optional-drawer">
                          <textarea
                            className="om-ads-clean-textarea om-ads-clean-textarea--compact"
                            rows={2}
                            aria-label="Buyer review evidence"
                            placeholder={t('Paste real buyer review quotes to ground the script…')}
                            value={values.buyerReviews ?? ''}
                            onChange={event => update({ buyerReviews: event.target.value })}
                          />
                          <FieldInput
                            density="compact"
                            aria-label="Review source URL"
                            placeholder={t('Review source URL (optional)')}
                            value={values.reviewSourceUrl ?? ''}
                            onChange={event => update({ reviewSourceUrl: event.target.value })}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 2: VISUAL STYLE & BRAND COLOR */}
              {openRailStep === 2 && (
                <div className="om-ads-flow-pane">
                  <div className="om-ads-rail-block">
                    <div className="om-ads-rail-subhead">
                      <span>{t('Visual direction')}</span>
                    </div>
                    <div className="om-ads-flow-style-list">
                      {studio.styleOptions.map(opt => {
                        const activeStyle = selectedStyleId === opt.id;
                        const visualMeta = STYLE_VISUAL_META[opt.id];
                        return (
                          <Button
                            key={opt.id}
                            variant="plain"
                            type="button"
                            className={`om-ads-flow-style-item om-choice-row${visualMeta ? ' om-ads-style-card--visual' : ''}`}
                            aria-pressed={activeStyle}
                            data-selected={activeStyle ? 'true' : undefined}
                            onClick={() => {
                              update(opt.patch);
                            }}
                          >
                            {visualMeta && (
                              <span className="om-ads-style-thumb" aria-hidden="true">
                                <img src={visualMeta.thumb} alt="" draggable={false} />
                              </span>
                            )}
                            <span className="om-ads-flow-style-copy">
                              <strong>{t(opt.label)}</strong>
                              <small>{t(opt.hint)}</small>
                            </span>
                            {activeStyle && <RiCheckLine size={14} className="om-ads-style-check" />}
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  {briefFieldIds.has('visualStyle') && (
                    <div className="om-ads-flow-color-row">
                      <span>{t('Brand tone')}</span>
                      <div className="om-ads-swatches" role="group" aria-label={isZh ? '品牌色' : 'Brand color'}>
                        {BRAND_PRESET_PALETTES.map(palette => (
                          <Button
                            key={palette.primary}
                            variant="plain"
                            type="button"
                            className="om-ads-swatch"
                            title={isZh ? palette.zh : palette.en}
                            style={{ backgroundColor: palette.primary }}
                            aria-pressed={brandAccent === palette.primary}
                            onClick={() => {
                              update({ brandTone: palette.en });
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 3: DELIVERABLE KIT & CONFIRM */}
              {openRailStep === 3 && (
                <div className="om-ads-flow-pane om-ads-step3-pane">
                  {scenario.id === 'black-friday' && (
                    <div className="om-ads-rail-block" role="group" aria-label={t('Commerce deliverable goal')}>
                      <div className="om-ads-step3-section-head">
                        <strong>{t('Primary ad format')}</strong>
                        <span>{values.commerceGoal === 'carousel' ? t('Single · 3:4 carousel') : t('Single · 9:16 vertical')}</span>
                      </div>
                      <div className="om-ads-flow-style-list om-ads-goal-grid">
                        {([
                          ['usage-shorts', 'Usage demonstration Shorts', '9:16', '9:16 usage & demo clip'],
                          ['review-shorts', 'Buyer review Shorts', '9:16', 'Real review-backed clip'],
                          ['carousel', 'Product explainer carousel', '3:4', '4-6 slide explainer set'],
                        ] as const).map(([id, titleKey, ratio, hintKey]) => {
                          const selected = values.commerceGoal === id;
                          return (
                            <Button
                              key={id}
                              type="button"
                              variant="plain"
                              className="om-ads-flow-style-item om-ads-goal-item om-choice-row"
                              aria-pressed={selected}
                              data-selected={selected ? 'true' : undefined}
                              onClick={() => update({ commerceGoal: id, aspect: ratio })}
                            >
                              <span className="om-ads-goal-left">
                                <span className="om-ads-goal-radio" aria-hidden="true" />
                                <span className="om-ads-flow-style-copy">
                                  <strong>{t(titleKey)}</strong>
                                  <small>{t(hintKey)}</small>
                                </span>
                              </span>
                              <span className="om-ads-goal-ratio">{ratio}</span>
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="om-ads-rail-block om-ads-deliv-section" role="group" aria-label={t('Deliverable outputs')}>
                    <div className="om-ads-step3-section-head">
                      <strong>{t('Deliverable outputs')}</strong>
                      <span>{t('Multi · {count} selected', { count: chosen.length })}</span>
                    </div>
                    <div className="om-ads-flow-deliv-list">
                      {deliverables.map(step => {
                        const included = run?.steps[step.id]?.status !== 'skipped';
                        const meta = studio.deliverableMeta[step.id];
                        return (
                          <Button
                            key={step.id}
                            variant="plain"
                            type="button"
                            role="checkbox"
                            aria-checked={included}
                            disabled={toggling !== null}
                            className="om-ads-flow-deliv-item"
                            data-studio-choose={step.id}
                            data-included={included ? 'true' : 'false'}
                            onClick={() => void toggleDeliverable(step.id, !included)}
                          >
                            <span className="om-ads-flow-deliv-left">
                              <span className="om-ads-flow-deliv-check" aria-hidden="true">
                                {included ? <RiCheckLine size={11} aria-hidden="true" /> : null}
                              </span>
                              <strong>{t(step.title)}</strong>
                            </span>
                            {meta && (
                              <small>{t(meta.quantity)}</small>
                            )}
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="om-ads-flow-recap">
                    <div>
                      <span>{t('Product')}</span>
                      <strong>{values.productName?.trim() || values.brandName?.trim() || visualSeed?.brand || t('Product name needed')}</strong>
                    </div>
                    <div>
                      <span>{t('Style')}</span>
                      <strong>{selectedStyleOption ? t(selectedStyleOption.label) : '—'}</strong>
                    </div>
                  </div>
                </div>
              )}

              {agentUnavailableReason && (
                <div className="om-ads-url-status-card" role="status" data-agent-blocked="true">
                  <p className="om-ads-url-status-note">
                    {agentUnavailableReason}
                  </p>
                  {onSwitchToManual && (
                    <Button variant="plain" size="sm" type="button" onClick={onSwitchToManual}>
                      {t('Open step-by-step workflow')}
                    </Button>
                  )}
                </div>
              )}
              {/* Context-Aware Single Primary CTA Footer */}
              <div className="om-ads-inspector-footer om-ads-inspector-footer--sticky" data-split-footer={isFocusSetup ? 'true' : undefined}>
                <div className="om-ads-flow-cta-bar">
                  {isFocusSetup && openRailStep < 3 && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-ads-demo-link om-ads-demo-link--inline"
                      disabled={making || agentWorking || agent.pending || changingSource || Boolean(pendingSource) || Boolean(agentUnavailableReason) || toggling !== null}
                      onClick={() => void makeKit()}
                    >
                      <span>
                        {hasRealOutputs
                          ? t('Regenerate ({count} types)', { count: chosen.length })
                          : t('Skip & make with Agent')}
                      </span>
                    </Button>
                  )}
                  <div className="om-ads-flow-cta-row">
                    {openRailStep > 1 && (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-flow-back-btn"
                        aria-label={t('Back')}
                        onClick={() => selectRailStep(openRailStep === 3 ? 2 : 1)}
                      >
                        <RiArrowLeftLine size={15} />
                      </Button>
                    )}

                    {openRailStep < 3 ? (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-flow-primary-btn"
                        onClick={() => selectRailStep(openRailStep === 1 ? 2 : 3)}
                      >
                        <span>
                          {openRailStep === 1
                            ? t('Next: Style')
                            : t('Next: Output')}
                        </span>
                        <RiArrowRightLine size={14} />
                      </Button>
                    ) : (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-ads-flow-primary-btn"
                        disabled={making || agentWorking || agent.pending || changingSource || Boolean(pendingSource) || Boolean(agentUnavailableReason) || toggling !== null}
                        onClick={() => void makeKit()}
                      >
                        <span>
                          {hasRealOutputs
                            ? t('Regenerate kit · {count} output types', { count: chosen.length })
                            : t('Make with Agent · {count} output types', { count: chosen.length })}
                        </span>
                        <RiArrowRightLine size={14} />
                      </Button>
                    )}
                  </div>
                </div>

                {!isFocusSetup && openRailStep < 3 && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-ads-demo-link"
                    disabled={making || agentWorking || agent.pending || changingSource || Boolean(pendingSource) || Boolean(agentUnavailableReason) || toggling !== null}
                    onClick={() => void makeKit()}
                  >
                    <span>
                      {hasRealOutputs
                        ? t('Regenerate now with current settings ({count} types)', { count: chosen.length })
                        : t('Skip choices & make with Agent')}
                    </span>
                  </Button>
                )}

                {agentTask && (isFocusSetup || showReferenceBoard || agent.sync === 'error' || agentTask.state === 'waiting' || agentTask.state === 'failed') && (
                  <div className="om-studio-handoff" role="status" data-agent-task={agentTask.state}>
                    {agent.sync === 'checking' || agentWorking ? <RiLoader4Line size={14} className="om-studio-handoff-spin" /> : <RiInformationLine size={14} />}
                    <span>{agent.sync === 'checking'
                      ? t('Checking task and workflow status…')
                      : agent.sync === 'error'
                        ? t('Could not verify task or read workflow results. Retry or open the task.')
                        : t(agentTaskMessages[agentTask.state])}</span>
                    {agent.sync === 'error' && <Button variant="plain" size="sm" onClick={agent.retry}>{t('Retry')}</Button>}
                    {run && (
                      <Button variant="plain" size="sm" data-view-outputs-btn="" onClick={handleOpenOutputsPanel}>
                        {t('View outputs')}
                      </Button>
                    )}
                    {onOpenAgentChat && <Button variant="plain" size="sm" onClick={() => onOpenAgentChat(agentTask.chatId)}>{t('See the process')}</Button>}
                  </div>
                )}
                {!agentTask && run && (hasRealOutputs || runProgress.hasActivity) && (!isDeliverablesShowcase || showReferenceBoard) && (
                  <div className="om-studio-handoff" role="status" data-lifecycle={runProgress.lifecycle}>
                    {runProgress.lifecycle === 'completed' ? <RiCheckboxCircleLine size={14} /> : <RiLayoutGridLine size={14} />}
                    <span>
                      {isZh
                        ? `${lifecycleLabel(runProgress.lifecycle)} · 已保存 ${runProgress.counts.deliverableCount} 项产物（#${run.id.slice(0, 8)}）`
                        : `${lifecycleLabel(runProgress.lifecycle)} · ${runProgress.counts.deliverableCount} saved artifacts (#${run.id.slice(0, 8)})`}
                    </span>
                    <Button variant="plain" size="sm" data-view-outputs-btn="" onClick={handleOpenOutputsPanel}>
                      {t('View outputs')}
                    </Button>
                  </div>
                )}
                {handedOffAt !== null && (
                  <div className="om-studio-handoff" role="status">
                    <RiCheckboxCircleLine size={14} />
                    <span>{t('Workflow instructions copied. Your connected Agent must verify workflow read/write before generating.')}</span>
                    <Button variant="plain" size="sm" onClick={() => onOpenMcp()}>{t('Connect an Agent')}</Button>
                  </div>
                )}
              </div>
            </div>
        </aside>
        </div>
      </div>

      <AdsCinemaLightbox
        state={lightboxMedia}
        scenarioId={scenario.id}
        productLabel={values.productName?.trim() || run?.title || t(studio.title)}
        onChange={setLightboxMedia}
        onOpenStudioScene={onOpenStudioScene}
      />

      {/* Lightbox for zooming any reference card */}
      {lightboxCard && (
        <div className="om-showcase-lightbox" role="dialog" aria-modal="true" onClick={() => setLightboxCard(null)}>
          <div className="om-showcase-lightbox-inner" onClick={event => event.stopPropagation()}>
            <header>
              <strong>{isZh ? '静态示例 · ' : 'Static sample · '}{lightboxCard.headline} · {lightboxCard.channelLabel}</strong>
              <Button variant="ghost" size="xs" icon={<RiCloseLine size={16} />} onClick={() => setLightboxCard(null)}>
                {t('Close')}
              </Button>
            </header>
            <img src={lightboxCard.poster} alt={lightboxCard.headline} />
            <div className="om-ads-lightbox-foot">
              <p>{lightboxCard.subcopy}</p>
              <Button
                variant="secondary"
                size="xs"
                icon={<RiFileCopyLine size={14} />}
                onClick={() => {
                  const full = [lightboxCard.headline, lightboxCard.subcopy, lightboxCard.hashtags?.join(' ')].filter(Boolean).join('\n\n');
                  void copyText(full, lightboxCard.channelLabel);
                }}
              >
                {isZh ? '复制参考文案' : 'Copy reference copy'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Real Generated Deliverable Preview Dialog */}
      <PoolItemPreviewDialog
        item={previewPoolItem}
        run={run}
        canUseInCurrentStep={false}
        onClose={() => setPreviewPoolItem(null)}
        onOpen={openRealOutputItem}
      />
    </div>
  );
}
