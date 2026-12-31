import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type RefObject } from 'react';
import {
  findScenario,
  type ScenarioCategory,
  type ScenarioId,
} from '../../../shared/scenarios';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { TechniqueStudio } from '../../../shared/studio-catalog';
import { buildAdsHeroHandoffPayload } from './adsHeroHandoff';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { handleAdsMonetizationError } from './adsMonetization';
import { checkMissedLogout, getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from '../motion/swrCache';
import { preloadSuperAgentHandoffTargets } from '../motion/superAgentHandoff';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useIsKnownCloudGuest, usePrivateCacheEpoch } from '../utils/cloudRuntime';
import { ensureActiveLocaleNamespaces, useI18n } from '../i18n/I18n';
import type { AssetDraft } from '../motion/AssetComposer';
import { uploadLibraryAsset } from '../motion/assetClient';
import {
  creativeStudios,
  mediaEditorDestination,
  type StudioDestination,
} from '../motion/creativeStudios';
import type { SkillParameters } from '../motion/skillCatalog';
import { useAccountSummary } from '../motion/AccountSettings';
import { AdsHeroComposer, type HeroAgentSelection, type HeroPhotoState } from './AdsHeroComposer';
import { AdsHeroKitStage } from './AdsHeroKitStage';
import { AdsHubCampaignMenu } from './AdsHubCampaignMenu';
import {
  FULL_KIT_FALLBACK_NOTICE,
  HERO_CHANNEL_OPTIONS,
  HERO_STYLE_OPTIONS,
  isPaidMarketingPlan,
  resolveDefaultHeroChannelIndex,
  resolveFullKitStyleActionMode,
  resolveHeroSubmitLabelKey,
  resolveSkippedStepsForChannel,
  sanitizePhotoTitle,
} from './adsHubOptions';
import {
  clearAdsHeroGuestDraft,
  consumeAdsHeroGuestDraft,
  hasUsedMarketingStudio,
  markMarketingStudioUsed,
  resolveMarketingStudioAccountKey,
  saveAdsHeroGuestDraft,
  setAdsStudioSeed,
  type UploadedSeedReference,
} from './adsStudioSeed';
import { provisionBoundAdsHeroRun } from './adsHeroRunProvision';
import {
  AdsTemplateCollection,
  type AdsVerticalTrack,
} from './AdsTemplateCollection';
import { AdsTemplateRecreateDialog, type AdsTemplateDraft, type RecreateSinglePayload } from './AdsTemplateRecreateDialog';
import { findCuratedAdTemplateById } from './adsTemplateLayout';
import { reportAdsClick } from './adsTracking';
import { curatedAdArtwork, type CuratedAdTemplate } from './curatedAdTemplates';
import { handleScenarioBriefAccess, initialScenarioHeroUrl } from './scenarioBriefAccess';
import type { StudioSceneId } from './scenarioStudios';
import '../../../packages/design-system/studio/discovery.css';
import '../motion/sceneDiscovery.css';
import '../design/design.css';
import './scenarioStyles';
import { RiAddLine, RiArrowDownSLine, RiArrowUpLine, RiCheckLine, RiCloseLine, RiImageLine, RiLoader4Line } from 'open-design-ui/icons';

const LazySkillsPage = lazy(() =>
  Promise.all([
    import('../motion/SkillsPage'),
    ensureActiveLocaleNamespaces(['skills', 'assets']).catch(() => {}),
  ]).then(([module]) => ({ default: module.SkillsPage })),
);

function uploadedHeroPhoto(uploaded: UploadedSeedReference): HeroPhotoState {
  const { assetId, versionId } = uploaded.reference;
  return { previewUrl: assetMediaUrl(assetId, versionId), uploaded, uploading: false, name: uploaded.name };
}

export type AdsStudioDraft = {
  incomingPhoto?: UploadedSeedReference;
  brief: RefObject<{
    heroUrl: string;
    editedSinceGuestSave?: boolean;
    agentFollowUp: string;
    verticalTrack: AdsVerticalTrack;
    scene: StudioSceneId;
  } | null>;
  template: RefObject<AdsTemplateDraft | null>;
};

export type ScenarioHubProps = {
  draft?: AdsStudioDraft;
  category: ScenarioCategory | null;
  active: boolean;
  onCategory(category: ScenarioCategory | null): void;
  onOpenScenario(id: ScenarioId, runId?: string): void;
  onExplore?: () => void;
  isMarketingRoute?: boolean;
  skillId?: string | null;
  onSkillChange?: (id: string | null) => void;
  onCreate?: (destination: StudioDestination, draft?: AssetDraft) => void;
  skillBriefs?: Map<string, SkillParameters>;
  hasProject?: boolean;
};

export function ScenarioHub({
  draft,
  category,
  active,
  onCategory: _onCategory,
  onOpenScenario,
  onExplore: _onExplore,
  isMarketingRoute = false,
  skillId = null,
  onSkillChange,
  onCreate,
  skillBriefs,
  hasProject = false,
}: ScenarioHubProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const chrome = useOptionalWorkspaceChrome();
  const accountEpoch = usePrivateCacheEpoch();
  const cloudGuest = useIsKnownCloudGuest();
  const { account } = useAccountSummary({ eager: false });
  const isPaidPlan = useMemo(
    () => !cloudGuest && isPaidMarketingPlan(account?.plan ?? null),
    [account?.plan, cloudGuest],
  );
  const workflowsEnabled = useCloudFeatureEnabled('workflows');
  const hubScrollRef = useRef<HTMLElement>(null);
  const templatesSectionRef = useRef<HTMLElement>(null);

  const [localSkillId, setLocalSkillId] = useState<string | null>(skillId);
  useEffect(() => {
    setLocalSkillId(skillId);
  }, [skillId]);
  const activeSkillId = isMarketingRoute ? skillId : localSkillId;
  const handleSkillSelect = useCallback(
    (nextId: string | null) => {
      setLocalSkillId(nextId);
      if (isMarketingRoute && onSkillChange) {
        onSkillChange(nextId);
      }
    },
    [isMarketingRoute, onSkillChange],
  );

  const marketingStudio = useMemo(
    () =>
      creativeStudios.find(
        (entry): entry is TechniqueStudio =>
          entry.surface === 'techniques' && entry.id === 'marketing',
      ),
    [],
  );
  const activeSkillStudio = useMemo(() => {
    if (!activeSkillId) return marketingStudio;
    return (
      creativeStudios.find(
        (entry): entry is TechniqueStudio =>
          entry.surface === 'techniques' && entry.techniques.some(id => id === activeSkillId),
      ) ?? undefined
    );
  }, [activeSkillId, marketingStudio]);

  const verticalTrack: AdsVerticalTrack = 'commerce';
  const [scene, setScene] = useState<StudioSceneId>(() => {
    if (category === 'campaign') return 'ecommerce';
    if (category === 'role') return 'social';
    return draft?.brief.current?.scene ?? 'all';
  });
  // A retained empty value can be an explicit edit after cancelling sign-in.
  const [heroUrl, setHeroUrl] = useState(() => draft?.brief.current?.heroUrl ?? initialScenarioHeroUrl());
  const [editedSinceGuestSave, setEditedSinceGuestSave] = useState(draft?.brief.current?.editedSinceGuestSave ?? false);
  useLayoutEffect(() => {
    if (draft) draft.brief.current = { heroUrl, editedSinceGuestSave, agentFollowUp: '', verticalTrack, scene };
  }, [draft, heroUrl, editedSinceGuestSave, verticalTrack, scene]);

  const marketingAccountKey = useMemo(
    () => resolveMarketingStudioAccountKey(account, cloudGuest),
    [account, cloudGuest],
  );
  const canMarkUsed = !cloudGuest && Boolean(account) && (!account?.state || account.state === 'signed-in');
  const [heroRecreateTarget, setHeroRecreateTarget] = useState<CuratedAdTemplate | null>(null);
  const [activeHeroCaseId, setActiveHeroCaseId] = useState<string>('white-musk');
  const [hasUsedBefore, setHasUsedBefore] = useState(() => hasUsedMarketingStudio(marketingAccountKey));
  const markAuthenticatedStudioUse = useCallback(() => {
    if (!canMarkUsed) return;
    markMarketingStudioUsed(marketingAccountKey);
    setHasUsedBefore(true);
  }, [canMarkUsed, marketingAccountKey]);
  const handleHistoryDetected = useCallback((hasHistory: boolean) => {
    if (!hasHistory) return;
    markAuthenticatedStudioUse();
  }, [markAuthenticatedStudioUse]);
  const [heroChannelIdx, setHeroChannelIdx] = useState(() =>
    resolveDefaultHeroChannelIndex(account?.plan ?? null, account?.hasBalance ?? null, hasUsedBefore),
  );
  const channelTouchedRef = useRef(false);
  const heroAgentSelectionRef = useRef<HeroAgentSelection | null>(null);
  const prevAccountEpochRef = useRef(accountEpoch);
  const handleHeroAgentSelectionChange = useCallback((next: HeroAgentSelection | null) => {
    heroAgentSelectionRef.current = next;
  }, []);
  const [heroStyleIdx, setHeroStyleIdx] = useState(0);
  const [heroStyleTemplate, setHeroStyleTemplate] = useState<CuratedAdTemplate | null>(null);
  const [styleAppliedSeq, setStyleAppliedSeq] = useState(0);
  const [styleJustApplied, setStyleJustApplied] = useState(false);
  const stylePulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (prevAccountEpochRef.current !== accountEpoch) {
      prevAccountEpochRef.current = accountEpoch;
      channelTouchedRef.current = false;
      heroAgentSelectionRef.current = null;
    }
    setHasUsedBefore(hasUsedMarketingStudio(marketingAccountKey));
  }, [accountEpoch, marketingAccountKey]);

  useEffect(() => {
    if (channelTouchedRef.current) return;
    setHeroChannelIdx(
      resolveDefaultHeroChannelIndex(
        cloudGuest ? null : (account?.plan ?? null),
        cloudGuest ? null : (account?.hasBalance ?? null),
        hasUsedBefore,
      ),
    );
  }, [account?.plan, account?.hasBalance, accountEpoch, cloudGuest, hasUsedBefore]);

  useEffect(() => () => {
    if (stylePulseTimerRef.current !== null) {
      window.clearTimeout(stylePulseTimerRef.current);
    }
  }, []);
  const [heroSubmitting, setHeroSubmitting] = useState(false);
  const [heroDragOver, setHeroDragOver] = useState(false);
  const [heroPhoto, setHeroPhoto] = useState<HeroPhotoState | null>(null);
  useLayoutEffect(() => {
    if (!active || !isMarketingRoute || !draft?.incomingPhoto) return;
    setHeroPhoto(uploadedHeroPhoto(draft.incomingPhoto));
    delete draft.incomingPhoto;
    hubScrollRef.current?.scrollTo?.({ top: 0 });
  }, [active, isMarketingRoute, draft]);

  const heroPhotoInputRef = useRef<HTMLInputElement>(null);
  const heroInputRef = useRef<HTMLTextAreaElement>(null);

  const activeHeroChannel = HERO_CHANNEL_OPTIONS[heroChannelIdx] ?? HERO_CHANNEL_OPTIONS[0];
  const activeHeroStyle = HERO_STYLE_OPTIONS[heroStyleIdx] ?? HERO_STYLE_OPTIONS[0];

  const latestHeroDraftRef = useRef({
    heroUrl,
    channelId: activeHeroChannel.id,
    styleId: activeHeroStyle.id,
    styleTemplateId: heroStyleTemplate?.id,
  });
  latestHeroDraftRef.current = {
    heroUrl,
    channelId: activeHeroChannel.id,
    styleId: activeHeroStyle.id,
    styleTemplateId: heroStyleTemplate?.id,
  };

  const persistGuestHeroDraft = useCallback((override?: { heroUrl?: string; styleTemplateId?: string }) => {
    setEditedSinceGuestSave(false);
    const current = latestHeroDraftRef.current;
    const resolvedStyleTemplateId = override?.styleTemplateId ?? current.styleTemplateId;
    saveAdsHeroGuestDraft({
      heroUrl: (override?.heroUrl ?? current.heroUrl).trim(),
      channelId: current.channelId,
      styleId: current.styleId,
      ...(resolvedStyleTemplateId ? { styleTemplateId: resolvedStyleTemplateId } : {}),
    });
  }, []);

  const triggerComposerPulse = useCallback(() => {
    setStyleAppliedSeq(prev => prev + 1);
    setStyleJustApplied(true);
    if (stylePulseTimerRef.current !== null) {
      window.clearTimeout(stylePulseTimerRef.current);
    }
    stylePulseTimerRef.current = window.setTimeout(() => {
      setStyleJustApplied(false);
      stylePulseTimerRef.current = null;
    }, 1600);
  }, []);

  useEffect(() => {
    if (!active || cloudGuest) return;
    const restored = consumeAdsHeroGuestDraft();
    if (!restored || editedSinceGuestSave) return;
    if (restored.heroUrl) setHeroUrl(restored.heroUrl);
    const chIdx = HERO_CHANNEL_OPTIONS.findIndex(opt => opt.id === restored.channelId);
    if (chIdx >= 0) {
      channelTouchedRef.current = true;
      setHeroChannelIdx(chIdx);
    }
    const stIdx = HERO_STYLE_OPTIONS.findIndex(opt => opt.id === restored.styleId);
    if (stIdx >= 0) setHeroStyleIdx(stIdx);
    if (restored.styleTemplateId) {
      const matchedTemplate = findCuratedAdTemplateById(restored.styleTemplateId);
      if (matchedTemplate) setHeroStyleTemplate(matchedTemplate);
    }
    triggerComposerPulse();
    toast.showToast(
      t('Restored your product brief — click send to start generating'),
      'info',
      'feedback',
    );
  }, [active, cloudGuest, editedSinceGuestSave, t, toast, triggerComposerPulse]);

  useEffect(() => {
    return () => {
      if (heroPhoto?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(heroPhoto.previewUrl);
      }
    };
  }, [heroPhoto?.previewUrl]);

  useEffect(() => {
    if (category === 'campaign') setScene('ecommerce');
    else if (category === 'role') setScene('social');
    else if (category === null && !draft) setScene('all');
  }, [category, draft]);

  const uploadHeroPhotoFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.showToast(
        t('Please drop or paste an image file (JPG, PNG, WebP)'),
        'error',
        'feedback',
      );
      return;
    }
    if (heroPhoto?.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(heroPhoto.previewUrl);
    }
    const displayName = file.name?.trim() || t('pasted-product.png');
    const previewUrl = URL.createObjectURL(file);
    setHeroPhoto({ previewUrl, uploaded: null, uploading: true, name: displayName });
    try {
      const asset = await uploadLibraryAsset(file);
      setHeroPhoto(prev =>
        prev && prev.previewUrl === previewUrl
          ? {
              ...prev,
              uploading: false,
              uploaded: {
                reference: { type: 'asset', assetId: asset.id, versionId: asset.currentVersionId },
                name: asset.name || displayName,
              },
            }
          : prev,
      );
    } catch (err) {
      setHeroPhoto(prev => (prev && prev.previewUrl === previewUrl ? null : prev));
      if (handleAdsMonetizationError(err, { modality: 'image', onRetry: () => uploadHeroPhotoFile(file) })) {
        return;
      }
      toast.showToast(t('Could not upload {name}', { name: displayName }), 'error', 'feedback');
    }
  };

  const handleHeroPhotoChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await uploadHeroPhotoFile(file);
  };

  const handleHeroPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imageItem = items.find(item => item.kind === 'file' && item.type.startsWith('image/'));
    const pastedFile = imageItem?.getAsFile()
      ?? Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith('image/'));
    if (!pastedFile) return;
    event.preventDefault();
    void uploadHeroPhotoFile(pastedFile);
  };

  const handleHeroDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!heroDragOver) setHeroDragOver(true);
  };

  const handleHeroDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setHeroDragOver(false);
    }
  };

  const handleHeroDrop = (event: DragEvent<HTMLDivElement>) => {
    setHeroDragOver(false);
    const file = Array.from(event.dataTransfer?.files ?? []).find(item => item.type.startsWith('image/'))
      ?? event.dataTransfer?.files?.[0];
    if (!file) return;
    event.preventDefault();
    void uploadHeroPhotoFile(file);
  };

  const handleHeroStart = async (overrideBrief?: string, options?: { isRetry?: boolean }) => {
    if (heroSubmitting) return;
    if (heroPhoto?.uploading) {
      toast.showToast(t('Uploading product image, please wait a moment'), 'info', 'feedback');
      return;
    }
    if (heroPhoto && !heroPhoto.uploaded) {
      toast.showToast(t('Could not upload {name}', { name: heroPhoto.name }), 'error', 'feedback');
      return;
    }
    const raw = overrideBrief ?? heroUrl;
    const hasPhoto = Boolean(heroPhoto?.uploaded);
    if (overrideBrief === undefined && raw.trim().length === 0 && !hasPhoto) {
      toast.showToast(t('Please enter a product link or brief first'), 'error', 'feedback');
      heroInputRef.current?.focus();
      return;
    }
    const trimmed = raw.trim();
    if (cloudGuest) {
      persistGuestHeroDraft({ heroUrl: trimmed });
    } else {
      clearAdsHeroGuestDraft();
    }
    const targetId: ScenarioId =
      activeHeroChannel.id === 'launch-x' ? 'design-full-chain' : 'black-friday';

    const urlMatch = trimmed.match(/https?:\/\/\S+|www\.\S+/i);
    const urlPart = urlMatch ? urlMatch[0] : undefined;
    const ideaPart = urlPart ? trimmed.replace(urlPart, '').replace(/^[\s·—-]+/, '').trim() : trimmed;
    const activeChannelLabel = t(activeHeroChannel.labelKey);
    const activeChannelTrigger = t(activeHeroChannel.triggerKey);
    const activeChannelSub = t(activeHeroChannel.subKey);
    const activeStyleLabel = t(activeHeroStyle.labelKey);
    const activeStyleSub = t(activeHeroStyle.subKey);

    if (!options?.isRetry) {
      reportAdsClick('ads_hero', 'try_prompt', {
        sceneId: targetId,
        filterValue: activeHeroChannel.id,
        promptEdited: Boolean(trimmed || hasPhoto),
      });
    }
    if (handleScenarioBriefAccess({ cloudGuest, chrome, instruction: trimmed })) return;

    if (chrome?.openInSuperAgent) {
      // Also stops when another tab signs out and the same account signs back in.
      const ownerEpoch = getPrivateStorageEpoch();
      const isCurrentOwner = () => {
        checkMissedLogout();
        return isCurrentPrivateStorageEpoch(ownerEpoch);
      };
      setHeroSubmitting(true);
      chrome.preloadSurface?.('agent');
      preloadSuperAgentHandoffTargets();
      try {
        const scenarioDef = findScenario(targetId);
        const visiblePrompt = trimmed || t('Create a "{channel}" marketing kit based on this product photo', { channel: activeChannelLabel });
        const cleanPhotoLabel = sanitizePhotoTitle(heroPhoto?.name);
        const chatTitleSource = ideaPart || (urlPart ? urlPart.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] : '') || cleanPhotoLabel || activeChannelLabel;
        const chatTitle = chatTitleSource.slice(0, 60);
        const requestToken = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        const skippedSteps = resolveSkippedStepsForChannel(activeHeroChannel.id, targetId);

        let ensuredRun: ScenarioRun | null = null;
        if (workflowsEnabled && !cloudGuest && scenarioDef) {
          const provisioned = await provisionBoundAdsHeroRun({
            isCurrentOwner,
            requestToken,
            targetId,
            chatTitle,
            idea: ideaPart || visiblePrompt,
            aspect: activeHeroChannel.aspect,
            locale,
            urlPart,
            visualStyle: activeHeroStyle.id !== 'auto' ? `${activeStyleLabel} — ${activeStyleSub}` : undefined,
            uploadedPhoto: heroPhoto?.uploaded ?? null,
            skippedSteps,
            onCreateError: err =>
              handleAdsMonetizationError(err, {
                sceneId: targetId,
                modality: 'all',
                onRetry: () => isCurrentOwner() ? handleHeroStart(overrideBrief, { isRetry: true }) : undefined,
              }),
          });
          if (provisioned.aborted || !isCurrentOwner()) return;
          ensuredRun = provisioned.run;
        }

        const isQuickHero = activeHeroChannel.id === 'quick-hero';
        const payload = buildAdsHeroHandoffPayload({
          scenarioDef,
          ensuredRun,
          visiblePrompt,
          chatTitle,
          requestToken,
          locale,
          urlPart,
          uploadedPhoto: heroPhoto?.uploaded ?? null,
          heroStyleTemplate,
          channelAspect: activeHeroChannel.aspect,
          workflowChannel: activeHeroChannel.id,
          activeChannelLabel,
          activeChannelTrigger,
          activeChannelSub,
          activeStyleId: activeHeroStyle.id,
          activeStyleLabel,
          activeStyleSub,
          isQuickHero,
          signupGrantUsage: !cloudGuest && (!isPaidPlan || account?.hasBalance === false)
            ? account?.signupGrantUsage
            : undefined,
          agentSelection: heroAgentSelectionRef.current ?? undefined,
          t,
        });

        if (!isCurrentOwner()) return;
        markAuthenticatedStudioUse();
        chrome.openInSuperAgent(payload);
        if (overrideBrief === undefined) {
          setHeroUrl('');
          setHeroPhoto(null);
          setHeroStyleTemplate(null);
        }
        return;
      } finally {
        setHeroSubmitting(false);
      }
    }

    setAdsStudioSeed({
      targetScenarioId: targetId,
      url: urlPart,
      idea: ideaPart || undefined,
      aspect: activeHeroChannel.aspect,
      sizePack: activeHeroChannel.sizePack,
      channelPack: activeHeroChannel.id,
      channelLabel: activeChannelLabel,
      stylePresetId: activeHeroStyle.id === 'auto' ? undefined : activeHeroStyle.id,
      batchCount: activeHeroChannel.batchCount,
      commerceGoal: activeHeroChannel.commerceGoal,
      preferredSourceMode: hasPhoto && !urlPart ? 'upload' : 'url',
      customProductPreview: heroPhoto?.uploaded
        ? assetMediaUrl(heroPhoto.uploaded.reference.assetId, heroPhoto.uploaded.reference.versionId)
        : null,
      uploadedReference: heroPhoto?.uploaded ?? null,
      sourceTemplateTitle: t('Marketing Studio Quick Start'),
      sourceTemplatePoster: heroPhoto?.uploaded
        ? assetMediaUrl(heroPhoto.uploaded.reference.assetId, heroPhoto.uploaded.reference.versionId)
        : curatedAdArtwork.ambrePerfumeImg,
    });
    markAuthenticatedStudioUse();
    onOpenScenario(targetId);
  };

  const handleHeroCreateSingle = (payload: RecreateSinglePayload) => {
    const resolvedPrompt = locale === 'zh-CN'
      ? (payload.template.promptZh || payload.template.promptEn)
      : (payload.template.promptEn || payload.template.promptZh);
    const customLines = [
      t('Brand / Product: {brand}', { brand: payload.brand }),
      payload.sellingPoint ? t('Selling point: {text}', { text: payload.sellingPoint }) : '',
      payload.priceTag ? t('Offer badge: {text}', { text: payload.priceTag }) : '',
      t('Aspect ratio: {aspect}', { aspect: payload.aspect }),
      resolvedPrompt,
    ].filter(Boolean).join('\n');
    setHeroRecreateTarget(null);
    if (onCreate) {
      const modality = payload.template.createModality === 'video' ? 'video' : 'image';
      const references = payload.uploadedReference ? [payload.uploadedReference] : [];
      onCreate(
        mediaEditorDestination(modality === 'video' ? 'text-to-video' : 'text-to-image'),
        {
          modality,
          prompt: customLines,
          shotPreferences: { aspect: payload.aspect },
          references,
        },
      );
      return;
    }
    if (payload.template.skillId) {
      handleSkillSelect(payload.template.skillId);
    }
  };

  const applyTemplateStyleToComposer = useCallback((
    template: CuratedAdTemplate,
    uploadedRef?: UploadedSeedReference | null,
    _customPreview?: string | null,
  ) => {
    setHeroRecreateTarget(null);
    setHeroStyleTemplate(template);
    if (uploadedRef) {
      setHeroPhoto(uploadedHeroPhoto(uploadedRef));
    }
    const kitActionMode = resolveFullKitStyleActionMode({
      cloudGuest,
      plan: account?.plan ?? null,
      hasBalance: account?.hasBalance ?? null,
    });
    if (kitActionMode === 'all-channel') {
      const allChannelIdx = HERO_CHANNEL_OPTIONS.findIndex(opt => opt.id === 'all-channel');
      if (allChannelIdx >= 0) {
        channelTouchedRef.current = true;
        setHeroChannelIdx(allChannelIdx);
      }
    } else {
      setHeroChannelIdx(0);
      const notice = FULL_KIT_FALLBACK_NOTICE[kitActionMode];
      const onAction = notice.actionKind === 'guest-signin'
        ? (chrome?.startGuestSignIn
            ? () => {
                persistGuestHeroDraft({ styleTemplateId: template.id });
                chrome.startGuestSignIn?.({ action: 'use_template', templateId: template.id });
              }
            : undefined)
        : (chrome?.openSubscriptionSettings ? () => chrome.openSubscriptionSettings?.() : undefined);
      toast.showToast(
        t(notice.messageKey),
        'info',
        'feedback',
        onAction ? { key: `ads-kit-${notice.actionKey}`, label: t(notice.actionLabelKey), onClick: onAction } : undefined,
      );
    }
    triggerComposerPulse();
    hubScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    window.setTimeout(() => {
      heroInputRef.current?.focus();
    }, 220);
  }, [account?.hasBalance, account?.plan, chrome, cloudGuest, persistGuestHeroDraft, t, toast, triggerComposerPulse]);

  const handleHeroUpgradeToKit = (_scenarioId: ScenarioId, payload: RecreateSinglePayload) => {
    applyTemplateStyleToComposer(payload.template, payload.uploadedReference, payload.customProductPreview);
  };

  const submitLabel = heroPhoto?.uploading || heroSubmitting
    ? t('Uploading…')
    : t(resolveHeroSubmitLabelKey(activeHeroChannel.id));

  return (
    <div className="om-ads-hub-shell" data-skill-detail-open={Boolean(activeSkillId) || undefined}>
      <main
        ref={hubScrollRef}
        className="om-explore om-ads-framer-hub"
        data-scenario-hub=""
        data-category={category ?? 'all'}
        data-active={active ? 'true' : 'false'}
        aria-label={t('Marketing Studio')}
      >
        <header className="om-fr-hero om-fr-hero--sume" data-track={verticalTrack} data-hero-case={activeHeroCaseId}>
          <div className="om-sume-ambient-stage" aria-hidden="true">
            <span className="om-sume-ambient-wash om-sume-ambient-wash--aqua" data-active={activeHeroCaseId === 'white-musk' ? 'true' : undefined} />
            <span className="om-sume-ambient-wash om-sume-ambient-wash--gold" data-active={activeHeroCaseId === 'bo-h100' ? 'true' : undefined} />
            <span className="om-sume-ambient-wash om-sume-ambient-wash--linen" data-active={activeHeroCaseId === 'atelier-nom-jacket' ? 'true' : undefined} />
          </div>
          {workflowsEnabled && !cloudGuest && (
            <div className="om-sume-topbar-float">
              <AdsHubCampaignMenu
                key={`hub-kits-${accountEpoch}`}
                active={active}
                onOpenScenario={onOpenScenario}
                onHistoryDetected={handleHistoryDetected}
              />
            </div>
          )}
          <div className="om-fr-container om-sume-hero-inner">
            <AdsHeroKitStage active={active} onActiveCaseChange={setActiveHeroCaseId} />

            <div className="om-sume-headline om-sume-headline--kit">
              <h1 className="om-fr-hero-title">
                {t('Drop a product photo, get a full-channel marketing kit')}
              </h1>
            </div>

            <AdsHeroComposer
              active={active}
              heroUrl={heroUrl}
              onHeroUrlChange={value => {
                setEditedSinceGuestSave(true);
                setHeroUrl(value);
              }}
              heroPhoto={heroPhoto}
              onRemoveHeroPhoto={() => setHeroPhoto(null)}
              heroStyleTemplate={heroStyleTemplate}
              styleAppliedSeq={styleAppliedSeq}
              styleJustApplied={styleJustApplied}
              onRemoveStyleTemplate={() => {
                setHeroStyleTemplate(null);
                setStyleJustApplied(false);
              }}
              heroDragOver={heroDragOver}
              onDragOver={handleHeroDragOver}
              onDragLeave={handleHeroDragLeave}
              onDrop={handleHeroDrop}
              onPaste={handleHeroPaste}
              onPhotoInputChange={event => void handleHeroPhotoChange(event)}
              heroInputRef={heroInputRef}
              heroPhotoInputRef={heroPhotoInputRef}
              heroChannelIdx={heroChannelIdx}
              activeHeroChannel={activeHeroChannel}
              onSelectChannelIdx={index => {
                channelTouchedRef.current = true;
                setHeroChannelIdx(index);
              }}
              heroStyleIdx={heroStyleIdx}
              activeHeroStyle={activeHeroStyle}
              onSelectStyleIdx={setHeroStyleIdx}
              onAgentSelectionChange={handleHeroAgentSelectionChange}
              onGuestModelPick={entryId => {
                persistGuestHeroDraft();
                chrome?.startGuestSignIn?.({
                  action: 'create_brief',
                  hookId: 'model_picker_upgrade',
                  entryId,
                  signInClickTracked: true,
                });
              }}
              heroSubmitting={heroSubmitting}
              submitLabel={submitLabel}
              onSubmit={() => void handleHeroStart()}
            />
          </div>
        </header>

        <div className="om-fr-container om-fr-sections om-sume-sections">
          <section
            ref={templatesSectionRef}
            className="om-fr-section om-sume-templates-section"
            aria-labelledby="om-ads-templates-heading"
          >
            <div className="om-sume-templates-head sr-only">
              <div className="om-sume-templates-head-copy">
                <h2 id="om-ads-templates-heading" className="om-sume-templates-title">
                  {t('Marketing templates')}
                </h2>
                <p className="om-sume-templates-sub">
                  {t('Pick an image or short-video template to recreate in the same style')}
                </p>
              </div>
            </div>

            <AdsTemplateCollection
              templateDraft={draft?.template}
              root={hubScrollRef}
              active={active && !activeSkillId}
              activeSkillId={activeSkillId}
              onSelectSkill={id => handleSkillSelect(activeSkillId === id ? null : id)}
              onOpenScenario={id => onOpenScenario(id)}
              onApplyStyleTemplate={(template, _scenarioId, uploadedRef, customPreview) =>
                applyTemplateStyleToComposer(template, uploadedRef, customPreview)
              }
              onCreate={onCreate}
            />
          </section>
        </div>
      </main>

      {heroRecreateTarget && (
        <AdsTemplateRecreateDialog
          draft={draft?.template}
          template={heroRecreateTarget}
          onClose={() => setHeroRecreateTarget(null)}
          onCreateSingle={handleHeroCreateSingle}
          onUpgradeToKit={handleHeroUpgradeToKit}
          onOpenSkill={handleSkillSelect}
        />
      )}

      {activeSkillId && (
        <Suspense fallback={null}>
          <LazySkillsPage
            detailOnly
            studio={activeSkillStudio}
            skillId={activeSkillId}
            onSkillChange={handleSkillSelect}
            onCreate={onCreate}
            briefs={skillBriefs}
            hasProject={hasProject}
          />
        </Suspense>
      )}
      <StudioToastViewport {...toast} />
    </div>
  );
}
