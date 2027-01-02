import type { ChatSubmission } from '../../../shared/chat-submission';
import { captureChatSubmission, generationSubmission } from './chatOwner';
import { useGenerationSubmit, usePrivateDraftReady } from './useStudioDraftBoundary';
import { videoReferenceLimits } from '../../../shared/video-reference';
import { asFramePair } from './homeMediaDraft';
import { DockableModeComposer } from '../composer/DockableModeComposer';
import { HomePromptInput, HomeSendButton } from '../composer/HomePromptInput';
import { MotionMediaTray } from '../composer/MotionMediaTray';
import { HomeMediaPrompt } from '../composer/HomeMediaPrompt';
import { MediaBillingNotice } from './MediaBillingNotice';
import { studioDefaultValues } from './generationDefaults';
import { applySubmittedDraft, useComposerGrant } from './useComposerGrant';
import { useComposerUploads } from './useComposerUploads';
import { VideoReferencePanel } from './VideoReferencePanel';
import './signupGrant.css';
import { trackNb3GiftJob } from './nb3GiftRefresh';
import { trackedDraftField } from '../utils/desktopDrafts';
import { getPrivateSwrIdentity } from './swrCache';
import { NB3_FLAGSHIP_MODEL, NB3_LITE_MODEL, signupGrantImageModel, signupImageParameters } from '../../../shared/signup-grant';
import { useCreationModels } from './useCreationModels';
import { Button } from 'open-design-ui/button';
import * as tracking from './pageTracking';
import { Tooltip } from "../components/ui/Tooltip";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import { assetMediaUrl, type AssetReference, type AssetReferenceRole, type LibraryAsset } from '../../../shared/asset-library';
import { hasFreeWalletMediaAccess, isModelRunnableOnProvider, modelReferenceLimit, type GenerationJob, type Model } from '../../../shared/gateway';
import { modelCapabilities } from '../../../shared/model-capabilities';
import { useI18n } from '../i18n/I18n';
import { CreationModelPicker, GenerationModelPickers } from './GenerationModelPickers';
import { cn } from '../components/ui/cn';
import { Popover } from '../components/ui/Popover';
import { Skeleton } from '../components/ui/Skeleton';
import { RemixIcon } from '../icons/RemixIcons';
import { gatewayRequest, type Modality } from './gatewayClient';
import { requestStudioGeneration } from './studioAssetGeneration';
import { SwapIcon } from '../icons/SwapIcon';
import { AssetTaskHistory } from './AssetTaskHistory';
import type { AssetChatSummary, AssetTaskMode } from './assetTasks';
import { openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import {
  clearGuestStudioAutoSubmit,
  currentReturnToPath,
  savePersistedStudioDraft,
} from './authRecoveryStore';
import { needsJobRecovery, resumedBatches, type BatchDelivery, trackStudioResume, useGuestStudioAutoSubmit, useGuestStudioSignIn, useStudioGeneration, type InterruptedBatch } from './useGuestStudioSignIn';
import { startSignupGrantLogin } from './accountLogin';
import { GenerationAccountRetry } from './GenerationAccountRetry';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { nanoBananaAvailabilityMessage } from './nanoBananaHubNotice';
import { exceedsResolutionCap, imageResolutionCap, imageResolutionCapForModel } from '../../../shared/image-resolution-cap';
import { AssetConversation } from './AssetConversation';
import { AssetGenerationCard, creationKinds } from './AssetCreationVisuals';
import { GenerationWaitUpsellBar } from './monetization/GenerationWaitUpsellBar';
import { GenerationParameters, emptyParameters, parameterDraftFromParams, parameterInputImageRatio, requestParameters, sanitizeParameterDraft, shotParameters, type ParameterDraft } from './GenerationParameters';
import {
  assertOpenDesignMediaRequestParameters,
  formatResolutionLabel,
  generationOptions,
  resolveGenerationParameters,
  validateGenerationOptions,
} from '../../../shared/generation-options';
import { notifyProvidersChanged } from './useProviderDirectory';
import { useWorkspaceChrome } from './WorkspaceFrame';
import { useMediaCatalog } from './useMediaCatalog';
import type { StudioCreation } from './CreativeWorkspace';
import { studioExamples } from './sceneShowcase';
import { buildCapabilityParameters, buildCapabilityPrompt, defaultCapabilities, defaultCapabilityControlChoice, findCapability, resolveCapabilityOptions } from '../../../shared/capability-registry';
import { isFeatureScene, needsImage, sceneFeature, sceneVideoFeature } from './creativeStudios';
import { chosenParameterKeys, withCapabilityChoice } from './studioDraftChoices';
import { imageFeaturePrompt, imageFeatures, relightControls, type RelightChoices } from '../../../shared/image-features';
import { videoFeatureParameters, videoFeaturePrompt, videoFeatures } from '../../../shared/video-features';
import { FieldTextarea } from '../components/ui/FormField';
import { Select } from '../components/ui/Select';
import { attachableReferenceLimit } from './creationModels';
import { isOpenDesignProvider, isUnifiedCloudGateway, modelFamilyLabel, needsUnifiedCloudMediaUpgrade, openDesignImageModelTier, providerDisplayName, scopedImageAccess } from './imageMenuModels';
import { hubIdForModelSpec, isModelHubId, matchesModelHubText, modelHubLatestModel } from './modelHubMeta';
import { registeredProvider } from '../../../shared/provider-registry';
import { ProviderSetupNotice } from './ProviderSetupNotice';
import { setPendingAttribution } from './entitlementAttribution';
import { openBalanceGate, detectMonetizationGateFromError, handleMonetizationGateError, openResolutionGate, requiredPlanForResolution } from './monetization/monetizationGateBus';
import { openModelPickerPricing } from './ModelPickerMenu';
import { newCampaignEntryId } from './campaignAttribution';
import { saveUpgradeIntent } from './upgradeIntent';
import { useV2RouteContext } from '../router/V2RouteContext';
import { StudioFreeGateCard } from './monetization/StudioFreeGateCard';
import { send } from './reporting';
import { generationSource, reportSeedanceRequests, type RemixSource } from './seedanceTracking';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { normalizeHookId, sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import type { V2Page, V2PageScene } from '../../../tracking/v2/enums.ts';
import { getStudioRandomInspirations, pickNextRandomInspiration } from '../super-agent/studioPromptStarters';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { RiAddLine, RiArrowDownSLine, RiArrowRightLine, RiChat1Line, RiCheckLine, RiCloseLine, RiErrorWarningLine, RiFlashlightFill, RiHistoryLine, RiImageLine, RiInformationLine, RiLoader4Line, RiPenNibLine, RiPlugLine, RiRefreshLine, RiSettings3Line, RiSparklingFill, RiSparklingLine, RiStackLine, RiSunLine, RiUploadLine } from "open-design-ui/icons";

export interface AssetGuideExample { title: string; prompt: string; poster: string; clip?: string; posterAspect?: number }
export interface AssetDraftSource { remixSource?: RemixSource; hubId?: string; templateId?: string; promptEdited?: boolean; initialPrompt?: string }
export interface AssetDraft { privateEpoch?: number; submittedContentKey?: number; chosenModel?: string; chosenParameterKeys?: string[]; source?: AssetDraftSource; modality: Modality; prompt: string; capabilityOptions?: Record<string, string>; relight?: RelightChoices; videoChoices?: Record<string, string>; shotPreferences?: { aspect?: string; duration?: number }; preferredModel?: string; model?: string; parameters?: Record<string, unknown>; batchCount?: number; target?: { asset: LibraryAsset; versionId: string }; guideExample?: AssetGuideExample; references: { reference: AssetReference; name: string; isVideo?: boolean }[] }
export function AssetComposer({ active, studio, generationStudio = studio, composerLayout, dockHeader, dockCardRef, dockCollapsed = false, canCollapseDock = false, onDockCollapsedChange, draft, setDraft, promptAppliedToken = 0, agentReferences, setAgentReferences, jobs, showCurrentJob = true, mode, onMode, taskIds, history, selectingTask, onNew, onChatChanged, onChatStarted, onCancel, onView, onRetrySave, onResume, onRetryJob, onReference, onUploadReference, onUploadFiles, uploadingReferences = false, onHomeRecovery, onCreated, onError, onInfo, onClose }: {
  // An asset edit keeps its workbench, but uses the library form and catalog.
  generationStudio?: Pick<StudioCreation, 'destination'>;
  active: boolean; studio?: StudioCreation; composerLayout?: 'sidebar' | 'dock'; dockHeader?: ReactNode; dockCardRef?: RefObject<HTMLDivElement | null>; dockCollapsed?: boolean; canCollapseDock?: boolean; onDockCollapsedChange?: (collapsed: boolean) => void; promptAppliedToken?: number; draft: AssetDraft; setDraft: Dispatch<SetStateAction<AssetDraft>>; jobs: GenerationJob[]; showCurrentJob?: boolean;
  agentReferences: AssetDraft['references']; setAgentReferences: (references: AssetDraft['references']) => void;
  mode: AssetTaskMode; onMode: (mode: AssetTaskMode) => void; taskIds: { direct?: string; agent?: string };
  history: Omit<ComponentProps<typeof AssetTaskHistory>, 'trigger'>; selectingTask: boolean; onNew: () => void;
  onChatChanged: (chat: AssetChatSummary) => void; onChatStarted: (id: string) => void;
  onCancel: (job: GenerationJob) => void; onView: (job: GenerationJob) => void; onRetrySave?: (job: GenerationJob) => Promise<void>; onRetryJob?: (job: GenerationJob) => Promise<void>; onReference: (targetRole?: AssetReferenceRole) => void; onUploadReference?: (role?: AssetReferenceRole) => void;
  onUploadFiles?: (files: File[], source?: 'drop' | 'paste', target?: { mode: 'frames'; supportsEndFrame: boolean }) => void; uploadingReferences?: boolean;
  onHomeRecovery?: (jobs: GenerationJob[]) => void;
  onCreated: (job: GenerationJob, batch?: GenerationJob[], submittedDraft?: AssetDraft, delivery?: BatchDelivery) => void; onResume?: (job: GenerationJob) => Promise<void>; onError: (message: string) => void; onInfo?: (message: string) => void; onClose: () => void;
}) {
  const { t, locale } = useI18n(), { openModelSettings, openProviderSettings, openAccountSettings, openSubscriptionSettings } = useWorkspaceChrome();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const trackingPage = studio ? 'creative_studio' as const : 'assets' as const;
  const studioId = studio?.destination.studio.id;
  const effectiveStudioId = studioId ?? 'assets';
  const cloudWeb = useCloudWebMode();
  const draftReady = usePrivateDraftReady(cloudWeb, draft.privateEpoch);
  const knownCloudGuest = useIsKnownCloudGuest();
  const generation = useStudioGeneration(cloudWeb, draft.modality);
  const { account, refresh: refreshAccount } = generation;
  const hostedGuest = cloudWeb && (knownCloudGuest || studio?.guestPreview || account?.state === 'signed-out');
  const scene = studio?.destination.scene;
  const imageWorkspace = studio?.destination.studio.id === 'design' && scene?.modality === 'image';
  const videoWorkspace = studio?.destination.studio.id === 'cinema' && scene?.modality === 'video';
  const offerWorkspace = imageWorkspace || studio?.destination.studio.id === 'cinema';
  const videoLanding = Boolean(studio?.destination.landing && scene?.modality === 'video');
  const mediaWorkspace = imageWorkspace || videoLanding || videoWorkspace;
  const isDock = composerLayout === 'dock' || (composerLayout === undefined && imageWorkspace);
  const isVideoSidebar = !isDock && videoWorkspace;
  const formAppearance = mediaWorkspace ? 'boxed' : 'standard';
  const formPopupClass = mediaWorkspace ? 'om-media-form-popup' : undefined;
  const showSceneIntro = !mediaWorkspace;
  const feature = scene && sceneFeature(scene);
  const featureRule = feature ? imageFeatures[feature] : undefined;
  const videoFeature = scene && sceneVideoFeature(scene);
  const videoFeatureRule = videoFeature ? videoFeatures[videoFeature] : undefined;
  const activeCapabilityId = feature ?? videoFeature ?? scene?.id;
  const promptId = useId();
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [promptHighlight, setPromptHighlight] = useState<'a' | 'b'>();
  useEffect(() => {
    if (!promptAppliedToken) return;
    const input = promptRef.current;
    if (input) {
      input.scrollIntoView?.({ block: 'nearest' });
      input.focus();
      const end = input.value.length;
      input.setSelectionRange?.(end, end);
    }
    setPromptHighlight(promptAppliedToken % 2 === 1 ? 'a' : 'b');
    const timer = window.setTimeout(() => setPromptHighlight(undefined), 900);
    return () => window.clearTimeout(timer);
  }, [promptAppliedToken]);
  const lastRandomPromptRef = useRef<string | null>(null);
  const mediaRandomInspirations = useMemo(
    () => getStudioRandomInspirations(
      draft.modality === 'video'
        ? 'video'
        : draft.modality === 'audio'
          ? (scene?.id === 'speech' ? 'speech' : scene?.id === 'sfx' ? 'sfx' : 'music')
          : 'image',
      locale,
    ),
    [draft.modality, scene?.id, locale],
  );
  const fallbackV2Page: V2Page = studio ? 'studio' : 'home';
  const fallbackV2Scene: V2PageScene = draft.modality === 'image' ? 'image' : draft.modality === 'video' ? 'video' : 'audio';
  const v2StudioCtx = {
    studio: draft.modality === 'image' ? ('design' as const) : ('motion' as const),
    workType: draft.modality === 'image' ? ('design' as const) : draft.modality === 'video' ? ('motion' as const) : ('other' as const),
  };
  const routeCtx = useV2RouteContext({
    page: fallbackV2Page,
    scene: fallbackV2Scene,
    studio: v2StudioCtx.studio,
    workType: v2StudioCtx.workType,
  });
  const v2Page: V2Page = routeCtx.page;
  const v2Scene: V2PageScene = routeCtx.scene ?? fallbackV2Scene;
  const handlePickRandomMediaStarter = () => {
    const picked = pickNextRandomInspiration(mediaRandomInspirations, draft.prompt, lastRandomPromptRef.current);
    if (!picked) return;
    lastRandomPromptRef.current = picked;
    trackV2ElementClicked(
      {
        page: v2Page,
        scene: v2Scene,
        area: 'prompt_starters',
        element: 'random_inspiration',
        option_value: sanitizeSnakeEnum(scene?.id ?? draft.modality),
      },
      v2StudioCtx,
    );
    if (autoSubmitDraftKey) clearGuestStudioAutoSubmit(autoSubmitDraftKey);
    setDraft(current => ({ ...current, prompt: picked }));
    promptRef.current?.focus();
  };
  const libraryCatalog = useMediaCatalog(active && !studio);
  const { catalog, failed, retry } = studio?.catalog ?? libraryCatalog;
  const { gateway, resolvedModels, grant, activeGrant, guestOffer, guestGrantSignup, previewCatalog } = useCreationModels(
    catalog, draft, studio, account, cloudWeb, hostedGuest,
  );
  const runtimeCapabilities = gateway?.capabilities ?? defaultCapabilities;
  const activeCapability = activeCapabilityId ? findCapability(activeCapabilityId, runtimeCapabilities) : undefined;
  const capabilityControls = activeCapability?.input.controls ?? [];
  const mergedCapabilityOptions: Record<string, string> = {
    ...(draft.relight as Record<string, string> | undefined),
    ...draft.videoChoices,
    ...draft.capabilityOptions,
  };
  // Image and video feature scenes scope to OpenDesign routes; eligibility itself is capability-driven.
  const featureMode = isFeatureScene(scene);
  const modelId = studio?.destination.model ?? draft.model;
  const [agentSending, setAgentSending] = useState(false);
  const autoSubmitDraftKey = studio?.draftKey ?? (cloudWeb ? 'assets/create' : undefined);
  const [failure, setFailure] = useState<{ message?: string; batch?: InterruptedBatch } | null>(() => {
    const batch = autoSubmitDraftKey && resumedBatches.get(autoSubmitDraftKey);
    return batch ? { batch, message: t('Generation stopped') } : null;
  });
  const directScrollRef = useRef<HTMLDivElement>(null);
  const lastScrolledJobIdRef = useRef<string | undefined>(undefined);
  const [parameterDrafts, setParameterDrafts] = useState<Record<string, ParameterDraft>>({});
  const { busy, setBusy, mounted, submitRef, beginGeneration } = useGenerationSubmit(Boolean(studio?.homeMediaControls));
  const [syncing, setSyncing] = useState(false);
  const prevModelSwitchRef = useRef<{ sceneId?: string; refCount: number; modelId?: string; modelLabel?: string; modelLimit: number } | undefined>(undefined);
  const selectedTask = history.tasks.find(task => task.key === history.selectedKey);
  const switching = busy || agentSending || selectingTask;
  const { available, selected, choices, compatible, preferred, accountPrompt, grantOnly, grantLimit } = resolvedModels;
  const unifiedCloudOnly = isUnifiedCloudGateway(gateway?.status.providers);
  const cloudFeatureUnavailable = featureMode && unifiedCloudOnly && !available.length;
  const nb3Hub = draft.preferredModel === 'hub:nano-banana-3';
  const nb3Model = (modelId ?? preferred?.id) === `opendesign:${NB3_LITE_MODEL}`
    || (modelId ?? preferred?.id) === `opendesign:${NB3_FLAGSHIP_MODEL}`;
  const nb3Provider = gateway?.status.providers.find(provider => provider.id === 'opendesign' && provider.credentialSource === 'environment');
  // The catalog can arrive before the account summary. Keep preview rows tied to
  // the same executable set as submission, including live signup grants.
  const lockedPreview = previewCatalog && !selected ? preferred : undefined;
  const nb3FreeContext = Boolean((nb3Model || (nb3Hub && !modelId && !preferred)) && nb3Provider && !hasFreeWalletMediaAccess(nb3Provider) && (nb3Provider.mediaEntitlement !== 'included' || nb3Provider.plan === 'free'));
  const nb3Blocked = nb3FreeContext && !selected && (nb3Model || !modelId);
  const nb3FlagshipLocked = nb3Blocked && nb3Provider?.mediaEntitlement === 'not-included' && (modelId ?? preferred?.id) === `opendesign:${NB3_FLAGSHIP_MODEL}`;
  const grantState = nb3Provider?.signupGrantState === 'active' && Date.parse(nb3Provider.signupGrantExpiresAt ?? '') <= Date.now()
    ? 'expired' : nb3Provider?.signupGrantState;
  const giftDoesNotCoverLite = grantState === 'active' && nb3Provider?.signupGrantCoversLite === false;
  const refreshGift = grantState === 'none' || grantState === 'expired' || grantState === 'exhausted';
  const uncertainGrant = grantState === 'unknown'
    && !(hasFreeWalletMediaAccess(nb3Provider) && selected && scopedImageAccess(selected, gateway?.status.providers ?? []));
  const uncertainFunding = selected?.provider === 'opendesign' && selected.modality === 'image'
    && (account?.billingUnavailable || nb3Provider?.mediaEntitlement === 'unknown' || uncertainGrant);
  const nb3LiteCatalogUnavailable = nb3Blocked && grantState === 'unknown'
    && (modelId ?? preferred?.id) !== `opendesign:${NB3_FLAGSHIP_MODEL}`;
  const nb3GrantMessage = nb3Blocked && !nb3FlagshipLocked
    ? nanoBananaAvailabilityMessage(grantState, nb3LiteCatalogUnavailable, giftDoesNotCoverLite) : undefined;
  const nb3SingleImage = (hostedGuest && nb3Hub) || (nb3FreeContext && selected?.imageAccess !== 'catalog' && grantState === 'active');
  const { currentGrantModel, hasGrantModel, imageGrantState, exhaustedGrant, openGrantPricing, openGrantTopUp, isLockedGrantParameter, showGrantWarning, trackFreeGenerateClick } = useComposerGrant({
    grant, activeGrant, account, model: selected ?? preferred, referenceCount: draft.references.length, available, gatewayReady: Boolean(gateway), locale, trackingPage, effectiveStudioId, onError, selectedModelKey: selected?.id, v2Page, v2Scene,
    freeGenerateVisible: active && !(isDock && dockCollapsed) && !hostedGuest && Boolean(selected) && !draft.references.length && !routeCtx.suppressed, v2Studio: v2StudioCtx.studio, v2WorkType: v2StudioCtx.workType,
  });
  const showStudioBatch = !grantOnly && !currentGrantModel && !nb3SingleImage && !draft.target && (isDock || isVideoSidebar);
  const cloudMediaLocked = !hasGrantModel && !nb3Blocked && !hasFreeWalletMediaAccess(nb3Provider) && (needsUnifiedCloudMediaUpgrade(gateway?.status.providers)
    || (unifiedCloudOnly && !available.length && nb3Provider?.mediaEntitlement === 'not-included'));
  const cloudUpgradeNeeded = cloudMediaLocked && !studio?.guestPreview && !hostedGuest && !exhaustedGrant;
  const cloudModelsUnavailable = cloudFeatureUnavailable || cloudMediaLocked;
  const preferredProvider = preferred && gateway?.status.providers.find(provider => provider.id === preferred.provider);
  const unconfiguredPreferred = Boolean(studio && gateway && preferred && !selected && preferredProvider && !preferredProvider.available && !cloudModelsUnavailable);
  const providerLabel = preferredProvider?.label ?? (preferred && registeredProvider(preferred.provider)?.label) ?? preferred?.provider ?? '';
  const accountProvider = gateway?.status.providers.find(provider => provider.id === 'account');
  const activeAccountModel = selected ?? preferred;
  const activeModelAccountBilled = activeAccountModel?.provider === 'account'
    || (activeAccountModel?.provider === 'opendesign' && preferredProvider?.credentialSource === 'environment' && !nb3Blocked && !cloudMediaLocked);
  const accountNotIncluded = !currentGrantModel && Boolean(
    activeModelAccountBilled && activeAccountModel
      ? preferredProvider?.available
        && preferredProvider.mediaEntitlement === 'not-included'
        && !isModelRunnableOnProvider(activeAccountModel, gateway?.status.providers ?? [])
      : !available.length && accountProvider?.available && accountProvider.mediaEntitlement === 'not-included',
  );
  const accountPlan = selected?.provider === 'account' ? preferredProvider?.plan?.trim().toLowerCase() : undefined;
  const imageCap = currentGrantModel || selected?.modality !== 'image' ? undefined
    : selected.provider === 'account' ? imageResolutionCapForModel(accountProvider?.imageResolutionLimits, selected.modelId)
    : cloudWeb && unifiedCloudOnly && selected.provider === 'opendesign' ? imageResolutionCap(account, selected.modelId) : undefined;
  const videoHighResLocked = Boolean(
    selected?.modality === 'video' && selected.provider === 'account'
      && (accountNotIncluded || (accountPlan && !['pro', 'max', 'ultra', 'team', 'enterprise'].includes(accountPlan))),
  );
  const isLockedHighRes = (value: string) => selected?.modality === 'image'
    ? exceedsResolutionCap(value, imageCap) : videoHighResLocked && /^(2k|4k|8k|2160p|1440p)$/i.test(value.trim());
  const capabilityMaxReferences = scene?.id === 'text-to-video' ? undefined : activeCapability?.input.maxReferences;
  const referenceModel = selected ?? lockedPreview;
  const referenceLimit = Math.min(grantLimit, referenceModel ? modelReferenceLimit(referenceModel) : 0, featureRule?.maxReferences ?? Infinity, capabilityMaxReferences ?? Infinity);
  const maximumReferences = selected ? referenceLimit : 0;
  const attachableReferences = scene ? attachableReferenceLimit(resolvedModels, scene, runtimeCapabilities) : maximumReferences;
  const showReferenceSection = Boolean(scene && (needsImage(scene) || ((scene.modality === 'image' || scene.modality === 'video' || Boolean(videoFeature)) && maximumReferences > 0)));
  const gridReferences = Boolean(isDock || (mediaWorkspace && attachableReferences > 1));
  const hasFrameRoleReferences = draft.references.some(item => item.reference.role === 'first_frame' || item.reference.role === 'last_frame');
  const [videoMediaMode, setVideoMediaMode] = useState<'reference' | 'frames'>(() => {
    if (hasFrameRoleReferences) return 'frames';
    if (studio?.homeMediaControls) return scene?.id === 'image-to-video' ? 'frames' : 'reference';
    if (draft.references.some(item => item.reference.role === 'reference')) return 'reference';
    return scene?.id === 'image-to-video' ? 'frames' : 'reference';
  });
  const clampedBatchCount = (value?: number) => typeof value === 'number' && Number.isFinite(value)
    ? Math.max(1, Math.min(4, Math.round(value)))
    : 1;
  const [mentionOpen, setMentionOpen] = useState(false);
  const [featureSettingsOpen, setFeatureSettingsOpen] = useState(false);
  useEffect(() => {
    if (!active) {
      setMentionOpen(false);
      setFeatureSettingsOpen(false);
    }
    return () => {
      setMentionOpen(false);
      setFeatureSettingsOpen(false);
    };
  }, [active]);
  const [batchCount, setBatchCount] = useState(() => clampedBatchCount(draft.batchCount));
  const prevSceneIdRef = useRef(scene?.id);
  useEffect(() => {
    if (prevSceneIdRef.current === scene?.id) return;
    prevSceneIdRef.current = scene?.id;
    setVideoMediaMode(scene?.id === 'image-to-video' || hasFrameRoleReferences ? 'frames' : 'reference');
    setMentionOpen(false);
    setBatchCount(clampedBatchCount(draft.batchCount));
  }, [scene?.id, draft.batchCount, hasFrameRoleReferences]);
  const prevHasFrameRolesRef = useRef(hasFrameRoleReferences);
  useEffect(() => {
    const hadFrames = prevHasFrameRolesRef.current;
    prevHasFrameRolesRef.current = hasFrameRoleReferences;
    if (hadFrames && !hasFrameRoleReferences && scene?.id !== 'image-to-video') {
      setVideoMediaMode('reference');
    }
  }, [hasFrameRoleReferences, scene?.id]);
  useEffect(() => {
    if (draft.target) setBatchCount(1);
  }, [draft.target]);
  useEffect(() => {
    const currentSceneId = scene?.id;
    const currentRefCount = draft.references.length;
    const currentModelId = selected?.id;
    const currentModelLabel = selected ? modelFamilyLabel(selected) : undefined;
    const currentModelLimit = selected ? modelReferenceLimit(selected) : 0;
    const prev = prevModelSwitchRef.current;
    if (
      featureMode
      && prev
      && prev.sceneId === currentSceneId
      && prev.refCount <= 1
      && currentRefCount >= 2
      && prev.modelId
      && prev.modelLimit === 1
      && currentModelId
      && currentModelId !== prev.modelId
    ) {
      onInfo?.(t('{from} supports 1 reference image. Switched to {to}.', {
        from: prev.modelLabel ?? prev.modelId,
        to: currentModelLabel ?? currentModelId,
      }));
    }
    prevModelSwitchRef.current = {
      sceneId: currentSceneId,
      refCount: currentRefCount,
      modelId: currentModelId,
      modelLabel: currentModelLabel,
      modelLimit: currentModelLimit,
    };
  }, [draft.references.length, featureMode, onInfo, scene?.id, selected, t]);
  const parameterModel = selected ?? lockedPreview ?? (nb3Blocked || studio?.guestPreview || (!gateway?.mode && !cloudMediaLocked) ? preferred : undefined);
  const videoSupportsEndFrame = Boolean(
    videoWorkspace && attachableReferences >= 2 && parameterModel?.modality === 'video' && modelCapabilities(parameterModel).video.lastFrame,
  );
  const videoFirstFrameItem = videoWorkspace && videoMediaMode === 'frames'
    ? (draft.references.find(item => item.reference.role === 'first_frame') ?? draft.references.find(item => item.reference.role !== 'last_frame'))
    : undefined;
  const videoLastFrameItem = videoWorkspace && videoMediaMode === 'frames'
    ? draft.references.find(item => item.reference.role === 'last_frame')
    : undefined;
  const framesUploadTarget = videoWorkspace && videoMediaMode === 'frames'
    ? { mode: 'frames' as const, supportsEndFrame: videoSupportsEndFrame }
    : undefined;
  const dropBlocked = uploadingReferences || (framesUploadTarget
    ? Boolean(videoFirstFrameItem) && (!videoSupportsEndFrame || Boolean(videoLastFrameItem))
    : draft.references.length >= attachableReferences);
  const clipLimits = videoReferenceLimits(studio?.homeMediaControls && scene?.id === 'text-to-video' ? selected ?? preferred : undefined);
  const clipCount = draft.references.filter(item => item.isVideo).length;
  const invalidClips = clipCount > clipLimits.count || draft.references.length > clipLimits.total;
  const uploads = useComposerUploads({ active, mode, allowVideo: clipLimits.count > 0, sceneId: scene?.id, onUploadFiles, framesUploadTarget, showReferenceSection });
  const {
    draggingFiles, hasFileTransfer, handleReferenceDragEnter, handleReferenceDragOver, handleReferenceDragLeave,
    handleReferenceDrop, handleComposerDragOver, handleComposerDrop,
  } = uploads;
  const featureWithoutModels = Boolean(studio && gateway && featureMode && !compatible.length);
  const cloudProvider = unifiedCloudOnly ? gateway?.status.providers[0] : undefined;
  const cloudEmptyCatalog = cloudFeatureUnavailable && cloudProvider?.available === false;
  const unknownReferences = selected?.provider === 'opendesign' && selected.modality === 'image' && selected.supportsImageReference === undefined;
  const cloudModelMissing = !!gateway && !!modelId?.startsWith('opendesign:') && !selected && !unconfiguredPreferred && !cloudModelsUnavailable;
  const openDesignMissing = featureWithoutModels && !unifiedCloudOnly;
  const setupProvider = unconfiguredPreferred ? preferred!.provider : openDesignMissing ? 'opendesign' : undefined;
  const syncModels = async () => {
    const provider = selected?.provider ?? (cloudModelMissing ? 'opendesign' : undefined);
    if ((!provider && !cloudFeatureUnavailable) || syncing) return; setSyncing(true);
    try {
      if (unifiedCloudOnly) await gatewayRequest('models/catalog?refresh=true', 'GET');
      else await gatewayRequest(`settings/providers/${provider}/sync`, 'POST', {});
      notifyProvidersChanged();
    }
    catch (error) { onError((error as Error).message); }
    finally { setSyncing(false); }
  };
  const capabilityBlocked = Boolean(activeCapability && (activeCapability.status !== 'live' || !activeCapability.channels.gui));
  const minimumReferences = Math.max(
    studio?.homeMediaControls && framesUploadTarget ? 1 : 0,
    currentGrantModel?.textToImage === false ? 1 : 0,
    activeCapability?.input.minReferences ?? 0,
    featureRule?.minReferences ?? (scene && needsImage(scene) ? 1 : 0),
  );
  const missingFirstFrameForEnd = Boolean(videoWorkspace && videoMediaMode === 'frames' && videoLastFrameItem && !videoFirstFrameItem);
  const excessFrames = Boolean(framesUploadTarget && studio?.homeMediaControls && (draft.references.length > 2 || clipCount));
  const invalidReferences = invalidClips || excessFrames || draft.references.length < minimumReferences
    || draft.references.length > maximumReferences
    || missingFirstFrameForEnd
    || Boolean(videoLastFrameItem && !videoSupportsEndFrame);
  const missingBlendReferences = feature === 'image-blend' && minimumReferences >= 2 && draft.references.length < minimumReferences;
  const shotPreferences = draft.shotPreferences ?? (studio?.destination.studio.id === 'shorts' ? { aspect: '9:16' } : undefined);
  const parameterModelKey = parameterModel
    ? (isOpenDesignProvider(parameterModel.provider) ? `opendesign:${parameterModel.modelId}` : parameterModel.id)
    : '';
  const parameterKey = parameterModel ? `${scene?.id ?? 'direct'}:${parameterModelKey}` : '';
  const activeDefaultValues = studioDefaultValues(parameterModel, currentGrantModel);
  const restoredParameters = (model: NonNullable<typeof parameterModel>): ParameterDraft => {
    if ((draft.model && draft.model !== model.id) || !draft.parameters) {
      const base = shotParameters(model, shotPreferences);
      if (!videoFeature) return base;
      const seeded = videoFeatureParameters(videoFeature, model);
      return Object.keys(seeded).length ? { ...base, values: { ...base.values, ...seeded } } : base;
    }
    return parameterDraftFromParams(draft.parameters, model, draft.references.length > 0);
  };
  const rawParameters = parameterModel ? parameterDrafts[parameterKey] ?? restoredParameters(parameterModel) : emptyParameters;
  const parameters = parameterModel ? sanitizeParameterDraft(rawParameters, parameterModel, draft.references.length > 0) : emptyParameters;
  const submittedReferences: (AssetReference & { isVideo?: boolean })[] = videoWorkspace
    ? (videoMediaMode === 'frames'
        ? [
            ...(videoFirstFrameItem
              ? [{
                  assetId: videoFirstFrameItem.reference.assetId,
                  versionId: videoFirstFrameItem.reference.versionId,
                  ...(videoLastFrameItem || videoFirstFrameItem.reference.role === 'first_frame' ? { role: 'first_frame' as const } : {}),
                }]
              : []),
            ...(videoLastFrameItem && videoSupportsEndFrame
              ? [{
                  assetId: videoLastFrameItem.reference.assetId,
                  versionId: videoLastFrameItem.reference.versionId,
                  role: 'last_frame' as const,
                }]
              : []),
          ]
        : draft.references.map(r => ({
            assetId: r.reference.assetId,
            versionId: r.reference.versionId,
            ...(r.isVideo ? { isVideo: true } : {}),
            ...(clipCount || referenceLimit > 1 ? { role: 'reference' as const } : {}),
          })))
    : draft.references.map(r => r.reference);
  const inputImageRatio = parameterModel && parameterInputImageRatio(parameterModel, parameters, submittedReferences);
  const kind = creationKinds.find(k => k.id === draft.modality)!;
  const latest = jobs.find(job => job.id === taskIds.direct);
  useEffect(() => {
    // Activity reconnects this effect after verification. Batch retries use the full snapshot below.
    setFailure(current => current?.batch ? current : null);
  }, [draft.prompt, draft.model, draft.target?.asset.id, draft.target?.versionId, scene?.id]);
  useEffect(() => {
    if (!showCurrentJob || !latest?.id) {
      lastScrolledJobIdRef.current = undefined;
      return;
    }
    if (lastScrolledJobIdRef.current === latest.id) return;
    lastScrolledJobIdRef.current = latest.id;
    directScrollRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
  }, [showCurrentJob, latest?.id]);
  const lastGrantRefresh = useRef<string | undefined>(undefined);
  const grantJob = latest?.state === 'completed' && latest.model?.provider === 'opendesign'
    && signupGrantImageModel(grant, latest.model.modelId) ? latest.id : undefined;
  useEffect(() => {
    if (!grantJob || lastGrantRefresh.current === grantJob) return;
    lastGrantRefresh.current = grantJob;
    void refreshAccount(true).then(notifyProvidersChanged);
  }, [grantJob, refreshAccount]);
  const promptOptional = Boolean(featureRule?.promptOptional || (activeCapability && !activeCapability.input.promptRequired));
  const hasFirstFrame = Boolean(videoFirstFrameItem);
  const hasEndFrame = Boolean(videoLastFrameItem);
  const referenceWarning = invalidClips || excessFrames || (studio?.homeMediaControls && attachableReferences > 0 && draft.references.length > attachableReferences)
    ? t('Reference limit reached.')
    : framesUploadTarget && hasEndFrame && !videoSupportsEndFrame
    ? t('First frame only')
    : framesUploadTarget && !hasFirstFrame && (minimumReferences > 0 || hasEndFrame) && !uploadingReferences
    ? t('Please upload the first frame')
    : undefined;
  const promptReady = Boolean(draft.prompt.trim() || promptOptional);
  // The editor's per-model cache is empty on remount. Compare the active request settings
  // in a fixed order, whether they came from the controls or the restored draft.
  const batch = failure?.batch;
  const batchSnapshot = (parsed: Record<string, unknown>) => JSON.stringify([
    draft.modality, draft.prompt, mode, scene?.id, selected?.id, batchCount,
    Object.entries(parsed).sort(), Object.entries(mergedCapabilityOptions).sort(),
    submittedReferences.map(ref => [ref.assetId, ref.versionId, ref.role]),
  ]);
  let retryBatch: InterruptedBatch | undefined;
  if (batch && selected && !draft.target) {
    try {
      const parsed = requestParameters(parameters, selected, submittedReferences, activeDefaultValues);
      if (batch.snapshot === batchSnapshot(parsed)) retryBatch = batch;
    } catch { /* Invalid settings cannot resume an earlier request. */ }
  }
  const deliverJobs = (created: GenerationJob[], pending?: InterruptedBatch) => {
    const previousIds = retryBatch?.deliveredIds;
    if (pending) pending.accepted = [];
    if (!studio?.homeMediaControls?.onJobs) {
      for (const job of created) onCreated(job);
      return;
    }
    // Retry can replay a job already in the turn while its details are still loading.
    const updates = created.filter(job => previousIds?.includes(job.id));
    if (updates.length) {
      studio.homeMediaControls.mergeThreadJobs?.(updates);
      created = created.filter(job => !previousIds?.includes(job.id));
      if (!created.length) return;
    }
    if (pending) pending.deliveredIds = [...(previousIds ?? []), ...created.map(job => job.id)];
    onCreated(created[0], created, draft, { previousIds, pending });
  };
  // A billing refusal refreshes the media store. Deliver through the reconnected
  // composer, including jobs accepted while the previous editor was detached.
  useLayoutEffect(() => {
    if (!retryBatch?.accepted.length || !retryBatch.canDispatch() || !autoSubmitDraftKey
      || resumedBatches.get(autoSubmitDraftKey) !== retryBatch) return;
    const { accepted } = retryBatch;
    // Keep the Home controls available for an outstanding response or a local save/check.
    if (onHomeRecovery && !retryBatch.rejected) {
      if (!retryBatch.recoveryJobId && accepted.some(job => !jobs.some(item => item.id === job.id))) onHomeRecovery(accepted);
      return;
    }
    deliverJobs(accepted, retryBatch);
  });
  // Checks and saves can return a queued job. Wait for the card or thread to publish its final state.
  const recoveryJob = batch?.recoveryJobId
    ? studio?.homeMediaControls?.threadJobs?.get(batch.recoveryJobId) ?? jobs.find(job => job.id === batch.recoveryJobId)
    : undefined;
  // A remount can lose the card. Retry then looks up the same request ID.
  const waitingForRecovery = Boolean(retryBatch && recoveryJob);
  useLayoutEffect(() => {
    if (!batch || !recoveryJob || needsJobRecovery(recoveryJob) || !batch.canDispatch()) return;
    if (recoveryJob.state !== 'completed' && recoveryJob.state !== 'failed' && recoveryJob.state !== 'cancelled') return;
    const ids = batch.ids.slice(1);
    if (recoveryJob.state !== 'completed') ids.unshift(crypto.randomUUID());
    const accepted = onHomeRecovery && recoveryJob.state === 'completed' ? [...batch.accepted, recoveryJob] : batch.accepted;
    const remaining = ids.length ? { ...batch, ids, recoveryJobId: undefined, accepted } : undefined;
    if (autoSubmitDraftKey && resumedBatches.get(autoSubmitDraftKey) === batch) {
      if (remaining) resumedBatches.set(autoSubmitDraftKey, remaining);
      else resumedBatches.delete(autoSubmitDraftKey);
    }
    setFailure(current => current?.batch !== batch ? current : remaining ? { ...current, batch: remaining } : null);
    if (!ids.length && retryBatch) {
      setDraft(current => current === draft ? { ...current, prompt: '', ...(studio?.homeMediaControls ? { references: [] } : {}) } : current);
      if (accepted.length) deliverJobs(accepted);
    }
  }, [batch, recoveryJob, retryBatch, autoSubmitDraftKey, draft, setDraft, studio?.homeMediaControls, onHomeRecovery, onCreated]);
  const submitError = batch && !retryBatch?.canDispatch() ? undefined : failure?.message;
  const submit = async (autoRetry?: { submission?: ChatSubmission }, resumed = Boolean(retryBatch)) => {
    if (!draftReady || generation.blocked || waitingForRecovery || (resumed && !generation.submission) || (retryBatch && !retryBatch.canDispatch())) return;
    if (exhaustedGrant) { openGrantPricing('quota_exhausted'); return; }
    if (!selected || accountNotIncluded || !promptReady || busy || uploadingReferences || invalidReferences || capabilityBlocked) return;
    // Recheck the absolute expiry at click time even when an idle tab hasn't rerendered.
    if ((nb3FreeContext || selected.imageAccess === 'grant') && !isModelRunnableOnProvider(selected, gateway?.status.providers ?? [])) {
      void refreshAccount(true).then(() => notifyProvidersChanged());
      return;
    }
    const nativeCountField = ((draft.references.length > 0 ? generationOptions(selected, true) : undefined) ?? selected.generationOptions)?.fields.find(field => field.presentation === 'count');
    const runCount = showStudioBatch && !nativeCountField
      ? Math.max(1, Math.min(4, batchCount))
      : 1;
    const submission = autoRetry ? autoRetry.submission : generation.submission ?? captureChatSubmission();
    const started = beginGeneration(submission, Boolean(autoRetry), resumed && runCount > 1);
    if (!started) return;
    const { isCurrent, ownerUnknown, waitForOwner, onRecovered, draftEpoch, finish } = started;
    const jobScope = cloudWeb && selected.provider === 'opendesign' && selected.modelId === NB3_LITE_MODEL ? getPrivateSwrIdentity() : null;
    const studioContext = studio
      ? { studio: studio.destination.studio.id, scene: studio.destination.scene.id, model: selected.id, ...(activeCapability ? { capabilityId: activeCapability.id } : {}) }
      : undefined;
    const sourceContext = generationSource(draft.source, draft.prompt);
    let interrupted = retryBatch;
    try {
      const parsed = requestParameters(parameters, selected, submittedReferences, studioDefaultValues(selected, currentGrantModel));
      const outputRecord = parsed.output && typeof parsed.output === 'object' && !Array.isArray(parsed.output)
        ? parsed.output as { resolution?: unknown }
        : undefined;
      const effectiveResolution = [parsed.resolution, outputRecord?.resolution, selected.modality === 'image' ? parsed.size : undefined]
        .find((value): value is string => typeof value === 'string' && isLockedHighRes(value));
      if (effectiveResolution) {
        const resField = ((draft.references.length > 0 ? generationOptions(selected, true) : undefined) ?? selected.generationOptions)?.fields.find(field => field.key === 'resolution' || field.key === 'size');
        const resLabel = formatResolutionLabel(resField?.choices?.find(choice => choice.value === effectiveResolution)?.label ?? effectiveResolution);
        openResolutionGate({ resolutionLabel: resLabel, pageName: trackingPage, studioId: effectiveStudioId, modality: draft.modality });
        return;
      }
      const prompt = activeCapability
        ? buildCapabilityPrompt(activeCapability.id, draft.prompt, mergedCapabilityOptions, runtimeCapabilities)
        : feature ? imageFeaturePrompt(feature, draft.prompt, draft.relight)
        : videoFeature ? videoFeaturePrompt(videoFeature, draft.prompt, draft.videoChoices)
        : draft.prompt;
      const effectiveCapabilityOptions = activeCapability
        ? resolveCapabilityOptions(activeCapability, mergedCapabilityOptions)
        : mergedCapabilityOptions;
      const submittedParameters = activeCapability
        ? buildCapabilityParameters(activeCapability, effectiveCapabilityOptions, { ...parsed, ...featureRule?.parameters })
        : { ...parsed, ...featureRule?.parameters };
      const submittedCapabilityId = clipCount ? undefined : activeCapability?.id === 'text-to-video' && draft.references.length > 0
        ? 'image-to-video'
        : activeCapability?.id;
      if (submittedReferences.some(ref => !ref.assetId?.trim() || !ref.versionId?.trim())) {
        throw new Error(t('One or more attached reference images are unavailable. Please re-attach and try again.'));
      }
      // Match MCP funding on the final request, including restored drafts and nested output resolution.
      const coveredByGrant = !draft.target && (currentGrantModel
        ? Boolean(signupImageParameters(currentGrantModel, submittedParameters, false, submittedReferences.length))
        : grantOnly && !submittedReferences.length);
      if ((grantOnly || currentGrantModel) && !coveredByGrant) {
        openGrantPricing('plan_locked');
        return;
      }
      const resolvedSubmitParams = resolveGenerationParameters(selected, submittedParameters, submittedReferences);
      validateGenerationOptions(selected, resolvedSubmitParams, submittedReferences.length > 0);
      assertOpenDesignMediaRequestParameters(selected, resolvedSubmitParams, prompt);
      const submittedMode = draft.modality === 'video' && submittedReferences.length > 0 && selected.mode === 'text-to-video'
        ? 'image-to-video'
        : selected.mode;
      const baseRequest = {
        action: 'generate' as const,
        ...(coveredByGrant ? { requireSignupGrant: true } : {}),
        modality: draft.modality,
        prompt,
        model: selected.id,
        mode: submittedMode,
        parameters: submittedParameters,
        ...(submittedCapabilityId ? { capabilityId: submittedCapabilityId } : {}),
        ...(Object.keys(effectiveCapabilityOptions).length ? { capabilityOptions: effectiveCapabilityOptions } : {}),
        ...(draft.target ? { assetId: draft.target.asset.id, parentVersionId: draft.target.versionId } : {}),
        references: clipCount ? submittedReferences.map(({ isVideo: _clip, ...pin }) => pin) : submittedReferences,
      };
      setFailure(null);
      const requestIds = retryBatch?.ids ?? Array.from({ length: runCount }, () => crypto.randomUUID());
      if (!autoRetry && draft.modality === 'video') reportSeedanceRequests(requestIds, selected.modelId, sourceContext, v2Page, v2Scene, v2StudioCtx);
      if (!autoRetry && coveredByGrant && !submittedReferences.length) trackFreeGenerateClick(selected.modelId);
      // Capture the accepted prefix before a late response can advance the previous attempt.
      const prefix = retryBatch?.accepted ?? [];
      const running: InterruptedBatch | undefined = runCount > 1 && resumed && generation.submission ? {
        ids: requestIds, snapshot: batchSnapshot(parsed), canDispatch: generation.submission.canDispatch,
        accepted: prefix, deliveredIds: retryBatch?.deliveredIds,
      } : undefined;
      if (autoSubmitDraftKey) {
        if (running) resumedBatches.set(autoSubmitDraftKey, running);
        else if (batch && resumedBatches.get(autoSubmitDraftKey) === batch) resumedBatches.delete(autoSubmitDraftKey);
      }
      const superseded = () => running && autoSubmitDraftKey && resumedBatches.get(autoSubmitDraftKey) !== running;
      const createJob = async (requestId: string) => {
        if (!isCurrent()) {
          await waitForOwner();
          if (!isCurrent()) throw new DOMException('The active workspace changed.', 'AbortError');
        }
        if (superseded()) throw new DOMException('Generation stopped', 'AbortError');
        return requestStudioGeneration(generationStudio, {
          ...baseRequest, requestId, draftEpoch, ...(submission ? { [generationSubmission]: submission } : {}),
        });
      };
      if (runCount <= 1) {
        const result = await createJob(requestIds[0]);
        await waitForOwner();
        if (!isCurrent()) return;
        trackNb3GiftJob(result.job.id, jobScope);
        // Keep the text-to-video ratio in the editor while the submitted video follows its first frame.
        // Never wipe the prompt when the backend immediately rejects or cancels the submission.
        // Deliver even when hidden inside React <Activity> so mode switching never drops accepted jobs.
        const accepted = result.job.state !== 'failed' && result.job.state !== 'cancelled';
        const clearHomeMedia = Boolean(studio?.homeMediaControls && accepted);
        setDraft(current => applySubmittedDraft(
          current,
          draft,
          { model: selected.id, parameters: { ...parameters.values, ...parsed } },
          (imageWorkspace && !draft.target && accepted) || clearHomeMedia,
          clearHomeMedia,
        ));
        if (studio?.homeMediaControls?.onJobs) onCreated(result.job, undefined, draft);
        else onCreated(result.job);
        tracking.reportAssetGenerationSubmit(draft.modality, 'success', draft.references.length, Boolean(draft.target), studioContext, sourceContext);
      } else {
        const { createdJobs, rejectedReasons, pending } = await generation.batch(requestIds, createJob, running);
        await waitForOwner();
        if (superseded() || (!isCurrent() && !ownerUnknown())) return;
        if (autoSubmitDraftKey && running && !pending) resumedBatches.delete(autoSubmitDraftKey);
        interrupted = pending;
        const undelivered = prefix.concat(createdJobs);
        const primaryFailure = rejectedReasons.find(reason => Boolean(detectMonetizationGateFromError(reason, { provider: selected.provider }))) ?? rejectedReasons[0];
        if (undelivered.length > 0) {
          for (const job of createdJobs) trackNb3GiftJob(job.id, jobScope);
          const anyAccepted = createdJobs.some(job => job.state !== 'failed' && job.state !== 'cancelled');
          const clearHomeMedia = Boolean(studio?.homeMediaControls && rejectedReasons.length === 0 && anyAccepted);
          if (!pending) setDraft(current => applySubmittedDraft(
            current,
            draft,
            { model: selected.id, parameters: { ...parameters.values, ...parsed } },
            (imageWorkspace && !draft.target && rejectedReasons.length === 0 && anyAccepted) || clearHomeMedia,
            clearHomeMedia,
          ));
          if (pending && onHomeRecovery) {
            if (pending.recoveryJobId) onHomeRecovery(undelivered);
          } else if (!pending?.rejected) deliverJobs(undelivered, pending);
          if (primaryFailure && !resumed && mounted.current) {
            const gate = handleMonetizationGateError(
              primaryFailure,
              { pageName: trackingPage, studioId: effectiveStudioId, modality: draft.modality, provider: selected.provider },
            );
            if (!gate) onError((primaryFailure as Error).message);
          }
        }
        if (primaryFailure && (resumed || !createdJobs.length)) throw primaryFailure;
        if (pending) {
          throw new Error(createdJobs.at(-1)?.state === 'cancelled' ? t('Generation stopped') : t('Generation failed'));
        }
        tracking.reportAssetGenerationSubmit(draft.modality, 'success', draft.references.length, Boolean(draft.target), studioContext, sourceContext);
      }
    } catch (error) {
      if (!isCurrent() && !ownerUnknown()) return;
      tracking.reportAssetGenerationSubmit(draft.modality, 'failure', draft.references.length, Boolean(draft.target), studioContext, sourceContext);
      if (autoRetry) throw error;
      const gate = handleMonetizationGateError(
        error,
        {
          pageName: trackingPage,
          studioId: effectiveStudioId,
          modality: draft.modality,
          provider: selected.provider,
          onRecovered: resumed ? undefined : onRecovered,
        },
        { openModal: mounted.current },
      );
      if (interrupted || (!gate && mounted.current)) {
        const message = gate ? undefined : (error as Error).message;
        setFailure({ message: message ?? (interrupted ? t('Generation stopped') : undefined), batch: interrupted });
        if (message && mounted.current) onError(message);
      }
    } finally { finish(); }
  };
  submitRef.current = submit;
  const { signInInFlightRef, runGuestSignIn } = useGuestStudioSignIn({
    active, isGuest: hostedGuest, draftKey: autoSubmitDraftKey, cloudWeb, mountedRef: mounted,
    setBusy, onError, errorMessage: t('Could not update account'),
  });
  const signInToGenerate = async () => {
    if (signInInFlightRef.current || busy) return;
    const draftKey = !draft.target ? autoSubmitDraftKey : undefined;
    if (draftKey) {
      savePersistedStudioDraft(draftKey, {
        ...draft,
        batchCount: showStudioBatch && batchCount > 1 ? batchCount : undefined,
      });
    }
    const hookId = 'studio_generate';
    const entryId = signInGateEntryIdRef.current ?? tracking.newTrackingId();
    const workType = draft.modality === 'video' ? 'motion' : draft.modality === 'image' ? 'design' : 'none';
    send('ui_click', { page_name: trackingPage, area: 'asset_create', element: 'sign_in', hook_id: hookId, entry_id: entryId, studio_id: effectiveStudioId, modality: draft.modality });
    await runGuestSignIn({
      onStart: opensModal => trackV2ElementClicked({ page: v2Page, scene: v2Scene, area: 'composer', element: opensModal ? 'open_sign_in_modal' : 'sign_in', hook_id: 'onboarding_signin', entry_id: entryId }, { studio: effectiveStudioId, workType }),
      draftKey, shouldArm: promptReady && draft.references.length >= minimumReferences,
      armModelId: modelId || parameterModel?.id, hookId, entryId,
      studioId: effectiveStudioId, modality: draft.modality, workType,
    });
  };
  useEffect(() => {
    const missingModel = !hostedGuest && modelId && gateway && !gateway.models.some(model => model.id === modelId);
    if (autoSubmitDraftKey && active && (uncertainFunding || missingModel || (!hostedGuest && failed))) {
      clearGuestStudioAutoSubmit(autoSubmitDraftKey);
      return;
    }
    if (autoSubmitDraftKey && active && account?.state === 'signed-in' && !hostedGuest && nb3Blocked
        && (nb3FlagshipLocked || giftDoesNotCoverLite || grantState === 'none' || grantState === 'expired' || grantState === 'exhausted')) {
      clearGuestStudioAutoSubmit(autoSubmitDraftKey);
    }
  }, [gateway, failed, modelId, active, hostedGuest, autoSubmitDraftKey, nb3Blocked, nb3FlagshipLocked, giftDoesNotCoverLite, grantState, uncertainFunding, account?.state]);
  const assetAutoSubmitReady = Boolean(
    active && draftReady && !hostedGuest && !busy && !uploadingReferences && selected && !accountNotIncluded
    && promptReady && !invalidReferences && !capabilityBlocked && !uncertainFunding && !failed
    && !(modelId && gateway && !gateway.models.some(model => model.id === modelId)),
  );
  useGuestStudioAutoSubmit({
    draftKey: autoSubmitDraftKey,
    snapshot: JSON.stringify([draft.target ? null : { ...draft, submittedContentKey: undefined }, mode, scene?.id, modelId, batchCount, parameterDrafts, videoMediaMode]),
    ready: !generation.blocked && assetAutoSubmitReady,
    modelId: selected?.id,
    onTrack: trackStudioResume('studio', routeCtx.suppressed ? undefined : { page: v2Page, scene: v2Scene }, v2StudioCtx),
    onSubmit: () => generation.resume(gateway?.status.providers.find(provider => provider.id === selected?.provider)?.hasBalance === false,
      () => openBalanceGate({ reason: 'insufficient_balance', pageName: trackingPage, studioId: effectiveStudioId, modality: draft.modality }), resumed => submit(undefined, resumed)),
  });
  const referenceControls = (items: AssetDraft['references'], update: (references: AssetDraft['references']) => void, maximum = Infinity) => <div className="om-asset-references"><Button variant="plain" className="om-nav-item om-creation-reference" onClick={() => onReference()} disabled={items.length >= maximum}><RiAddLine size={16} />{t('Reference asset')}</Button>{items.map(item => <Button variant="plain" key={`${item.reference.assetId}/${item.reference.versionId}/${item.reference.role ?? ''}`} className="om-badge om-nav-item" onClick={() => update(items.filter(r => r !== item))} aria-label={t('Remove reference: {name}', { name: item.name })}><RiImageLine size={14} /><span>{item.name}</span><RiCloseLine size={14} /></Button>)}</div>;
  const references = referenceControls(draft.references, references => setDraft({ ...draft, references }), maximumReferences);

  const providerSettingsButton = modelProvidersEnabled
    ? <Button variant="plain" className="om-nav-item" aria-label={t('Model providers')} onClick={openModelSettings}><RiSettings3Line size={15} /></Button>
    : null;
  const providerHeading = <div className="om-creation-row"><span className="om-eyebrow">{t('Provider')}</span>{providerSettingsButton}</div>;
  const modelHeading = <div className="om-creation-row"><span className="om-eyebrow">{t('Generation model')}</span>{providerSettingsButton}</div>;
  const studioModelHeading = <span className="om-eyebrow">{t('Generation model')}</span>;
  const speechPrompt = scene?.id === 'speech' || selected?.mode === 'text-to-speech';
  const insertReferenceMention = (name: string) => {
    const token = `@${name} `;
    setDraft(current => {
      const textarea = promptRef.current;
      const cursor = textarea ? (textarea.selectionStart ?? current.prompt.length) : current.prompt.length;
      const before = current.prompt.slice(0, cursor);
      const after = current.prompt.slice(textarea ? (textarea.selectionEnd ?? cursor) : cursor);
      const trimmedBefore = before.endsWith('@') ? before.slice(0, -1) : before;
      const separator = trimmedBefore.length > 0 && !/\s$/.test(trimmedBefore) ? ' ' : '';
      return { ...current, prompt: `${trimmedBefore}${separator}${token}${after}` };
    });
    setMentionOpen(false);
    promptRef.current?.focus();
  };
  const promptPlaceholder = () => {
    if (studio?.homeMediaControls && feature === 'remove-background') {
      return t('Upload an image to remove its background. Additional instructions are optional.');
    }
    if (promptOptional) return t('Optional: add anything the model should know.');
    if (studio?.homeMediaControls && scene?.id === 'image-to-video' && framesUploadTarget) {
      if (videoSupportsEndFrame && hasEndFrame) return t('Describe the transition from the first frame to the end frame.');
      if (hasFirstFrame) return t('Describe how the camera or subject moves.');
      if (videoSupportsEndFrame) return t('Add a first frame and an optional end frame, then describe how the scene changes.');
    }
    if (isVideoSidebar && (scene?.id === 'text-to-video' || scene?.id === 'image-to-video')) {
      return t('Describe subject motion, camera movement, and mood. Type @ to reference media…');
    }
    return t(scene?.hint ?? (speechPrompt ? 'Write the words you want spoken.' : kind.hint));
  };
  // Auto-grow the floating Image dock prompt upward as the user types multi-line descriptions.
  useLayoutEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    if (!isDock) {
      el.style.height = '';
      return;
    }
    const scrollTop = el.scrollTop;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    el.scrollTop = scrollTop;
  }, [draft.prompt, isDock, dockCollapsed]);
  const promptInput: ComponentProps<'textarea'> = {
    id: promptId,
    maxLength: 20000,
    'aria-label': mediaWorkspace ? undefined : t('Asset prompt'),
    placeholder: promptPlaceholder(),
    value: draft.prompt,
    onChange: event => {
      if (autoSubmitDraftKey) clearGuestStudioAutoSubmit(autoSubmitDraftKey);
      const nextValue = event.target.value;
      setDraft({ ...draft, prompt: nextValue });
      const cursor = event.target.selectionStart ?? nextValue.length;
      const shouldMention = (isVideoSidebar || isDock) && draft.references.length > 0 && /(?:^|[^A-Za-z0-9._%+-])@$/.test(nextValue.slice(0, cursor));
      if (shouldMention) {
        setMentionOpen(true);
      } else if (isDock && mentionOpen) {
        setMentionOpen(false);
      }
    },
    onKeyDown: event => {
      if (isDock && mentionOpen && event.key === 'Escape') {
        event.preventDefault();
        setMentionOpen(false);
      }
    },
  };
  const mentionTrigger = isVideoSidebar && draft.references.length > 0 && active && (
    <Popover
      side="right"
      align="start"
      open={mentionOpen}
      onOpenChange={setMentionOpen}
      aria-label={t('Reference asset')}
      className={cn('om-vertical-popover om-video-mention-popover', formPopupClass)}
      trigger={<Button variant="plain" className="om-mention-trigger" aria-label={t('Mention asset')}>
        <span aria-hidden="true">@</span><span>{t('Mention asset')}</span>
      </Button>}
    >
      <div className="om-vertical-popover-head">
        <strong>{t('Reference asset')}</strong>
      </div>
      <div className="om-vertical-menu" role="group" aria-label={t('Reference asset')}>
        {draft.references.map(item => (
          <Button
            variant="plain"
            key={`${item.reference.assetId}/${item.reference.versionId}`}
            className="om-vertical-option"
            title={item.name}
            onClick={() => insertReferenceMention(item.name)}
          >
            <img className="om-mention-thumb" src={assetMediaUrl(item.reference.assetId, item.reference.versionId)} alt="" />
            <span className="om-vertical-option-label">@{item.name}</span>
          </Button>
        ))}
      </div>
    </Popover>
  );
  const promptField = mediaWorkspace ? <div className={isVideoSidebar ? 'om-label om-video-prompt-card' : 'om-label'}>
    <div className={isVideoSidebar ? 'om-video-prompt-header' : 'om-creation-row'}>
      <label className="om-eyebrow" htmlFor={promptId}>{t(isVideoSidebar ? 'Prompt' : 'Detailed description')}</label>
      {isVideoSidebar ? mentionTrigger : (
        <Button type="button" variant="plain" className="om-nav-item" onClick={handlePickRandomMediaStarter}><RiSparklingLine size={14} /><span>{t('Random inspiration')}</span></Button>
      )}
    </div>
    <div className="om-field" data-form-field="intrinsic" data-prompt-applied={promptHighlight}>
      <FieldTextarea ref={promptRef} {...promptInput} {...trackedDraftField} appearance="embedded" className="om-media-prompt" />
    </div>
  </div> : <div className="om-creation-prompt" data-prompt-applied={promptHighlight}>
    <div className="om-creation-row">
      <label className="om-eyebrow" htmlFor={promptId}><RiPenNibLine size={14} />{t(speechPrompt ? 'Speech text' : 'Your idea')}</label>
      <Button type="button" variant="plain" className="om-nav-item" onClick={handlePickRandomMediaStarter}><RiSparklingLine size={14} /><span>{t('Random inspiration')}</span></Button>
    </div>
    <textarea ref={promptRef} {...promptInput} {...trackedDraftField} />
    {!scene && (maximumReferences > 0 || draft.references.length > 0) && references}
    {!mediaWorkspace && <div className="om-creation-prompt-footer">
      <span className="om-eyebrow">{t(draft.references.length ? 'References stay linked to their versions' : 'Start with a few words. Make it your own.')}</span>
      <span className="om-eyebrow">{draft.prompt.length.toLocaleString()} / 20k</span>
    </div>}
  </div>;

  // Keep the fallback notice when there is no compatible catalog to browse.
  const videoPlanRestricted = isVideoSidebar && cloudUpgradeNeeded && !failed && account?.state === 'signed-in'
    && !account.billingUnavailable && cloudProvider?.mediaEntitlement === 'not-included' && !available.length;
  const showInlineSubscriptionNotice = !mediaWorkspace || videoPlanRestricted || (isVideoSidebar && cloudUpgradeNeeded && !(previewCatalog && compatible.length));
  const hasNb3Notice = Boolean((nb3FlagshipLocked && showInlineSubscriptionNotice) || nb3GrantMessage);
  const openDesignSignInVisible = Boolean(
    !studio?.guestPreview && !failed && gateway && !hasNb3Notice && !cloudUpgradeNeeded && !cloudFeatureUnavailable && openDesignMissing,
  );
  const accountSignInVisible = Boolean(
    !hasNb3Notice && unconfiguredPreferred && preferred?.provider === 'account',
  );
  const signInGateVisible = Boolean(
    active
    && !(isDock && dockCollapsed)
    && !hostedGuest
    && (openDesignSignInVisible || accountSignInVisible),
  );
  const prevSignInGate = useRef(false);
  const signInGateEntryIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (signInGateVisible && !routeCtx.suppressed && !prevSignInGate.current) {
      const { entryId } = trackV2ElementViewedWithEntryId(
        {
          page: v2Page,
          scene: v2Scene,
          area: 'entitlement_gate',
          element: 'gate',
          hook_id: normalizeHookId('studio_generate'),
          entry_id: tracking.newTrackingId(),
        },
        { ...v2StudioCtx, viewKey: `asset_composer_signin_gate:${effectiveStudioId}` },
      );
      signInGateEntryIdRef.current = entryId ?? null;
      tracking.reportEntitlementGateView(trackingPage, 'studio_generate', { studio_id: effectiveStudioId, modality: draft.modality });
    } else if (!signInGateVisible || routeCtx.suppressed) {
      signInGateEntryIdRef.current = null;
    }
    prevSignInGate.current = signInGateVisible && !routeCtx.suppressed;
  }, [signInGateVisible, routeCtx.suppressed, trackingPage, effectiveStudioId, draft.modality, v2Page, v2Scene]);

  const configureProvider = (providerId: string) => {
    if (providerId === 'account') {
      const entryId = signInGateEntryIdRef.current ?? tracking.newTrackingId();
      setPendingAttribution('sign_in', 'studio_generate', entryId, { studioId: effectiveStudioId, modality: draft.modality });
      trackV2ElementClicked(
        {
          page: v2Page,
          scene: v2Scene,
          area: 'entitlement_gate',
          element: 'sign_in',
          hook_id: normalizeHookId('studio_generate'),
          entry_id: entryId,
        },
        v2StudioCtx,
      );
      send('ui_click', { page_name: trackingPage, area: 'asset_create', element: 'sign_in', hook_id: 'studio_generate', entry_id: entryId, studio_id: effectiveStudioId, modality: draft.modality });
      (openAccountSettings ?? openModelSettings)();
      return;
    }
    trackV2ElementClicked(
      {
        page: v2Page,
        scene: v2Scene,
        area: 'media_generator',
        element: 'connect_provider',
        option_value: sanitizeSnakeEnum(providerId),
      },
      v2StudioCtx,
    );
    (openProviderSettings ? () => openProviderSettings(providerId) : openModelSettings)();
  };
  const providerSetupMessage = t('Configure a provider or sign in to use media models.');
  const openDesignSetupMessage = t('This feature uses OpenDesign models. Add an OpenDesign Cloud API key or sign in to continue.');
  // Provider settings are hidden in Cloud Phase 1, so every setup notice omits the entry instead of
  // routing a gated cloud user into a settings page the deployment does not expose.
  const manageProviders = modelProvidersEnabled
    ? <Button size="sm" variant="ghost" className="om-button h-auto" onClick={openModelSettings}>{t('Model providers')}</Button>
    : null;
  const configureOpenDesign = <>
    <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => configureProvider('opendesign')}>{t('Configure {provider}', { provider: providerDisplayName('opendesign', gateway?.status.providers) })}</Button>
    <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => configureProvider('account')}>{t('Sign in with OpenDesign')}</Button>
  </>;
  const manageProvidersNotice = imageWorkspace
    ? <ProviderSetupNotice message={providerSetupMessage}>{manageProviders}</ProviderSetupNotice>
    : <div className="om-creation-setup"><RiPlugLine size={20} /><p className="om-muted">{providerSetupMessage}</p>{manageProviders}</div>;
  const openDesignSetup = imageWorkspace
    ? <ProviderSetupNotice message={openDesignSetupMessage}>{configureOpenDesign}</ProviderSetupNotice>
    : <div className="om-creation-setup" role="status"><RiPlugLine size={20} /><p className="om-muted">{openDesignSetupMessage}</p><div className="om-control-row">{configureOpenDesign}</div></div>;
  const rememberAccountModel = () => {
    if (preferred && modelId !== preferred.id) setDraft(current => ({ ...current, model: preferred.id }));
  };
  const subscriptionNotice = showInlineSubscriptionNotice ? <StudioFreeGateCard
    pageName={trackingPage}
    studioId={effectiveStudioId}
    modality={draft.modality}
    cloudCheckout={cloudWeb ? { modality: draft.modality, userPlan: cloudProvider?.plan } : undefined}
    planRestricted={videoPlanRestricted}
    onUpgrade={rememberAccountModel}
    onManageSubscription={() => (openSubscriptionSettings ?? openAccountSettings ?? openModelSettings)()}
  /> : null;
  const cloudFeatureNotice = <ProviderSetupNotice message={t(cloudEmptyCatalog
    ? 'No media models available yet. Check your OpenDesign plan or sync models in Settings.'
    : 'No compatible OpenDesign models are currently available for this feature. Check Model settings or sync models.')}>
    {modelProvidersEnabled && <Button size="sm" variant="ghost" onClick={openModelSettings}>{t('Model settings')}</Button>}
    <Button size="sm" variant="ghost" disabled={syncing} onClick={() => void syncModels()}>{t(syncing ? 'Working…' : 'Sync models')}</Button>
  </ProviderSetupNotice>;
  const chooseModel = (model: string) => {
    if (autoSubmitDraftKey) clearGuestStudioAutoSubmit(autoSubmitDraftKey);
    const next = isDock && model === 'auto' ? undefined : model;
    setDraft(current => ({ ...current, model: next, chosenModel: next, parameters: undefined, chosenParameterKeys: undefined }));
    studio?.chooseModel(next ?? null);
  };
  const nb3Notice = nb3FlagshipLocked ? subscriptionNotice : nb3GrantMessage
    ? <div role="status">
      <p className="om-muted">{t(nb3GrantMessage)}</p>
      {!nb3LiteCatalogUnavailable && <div className="om-control-row">
        {!giftDoesNotCoverLite && <Button variant="plain" className="om-nav-item" disabled={syncing} onClick={() => {
          setSyncing(true);
          void refreshAccount(true).then(() => notifyProvidersChanged()).finally(() => { setSyncing(false); });
        }}>{t(syncing ? 'Working…' : refreshGift ? 'Refresh account' : 'Sync models')}</Button>}
        {(nb3Provider?.plan === 'free' && (grantState === 'none' || grantState === 'expired' || grantState === 'exhausted' || giftDoesNotCoverLite)) && <>
          <Button variant="plain" className="om-nav-item" onClick={openSubscriptionSettings ?? openAccountSettings ?? openModelSettings}>{t('View plans')}</Button>
          <Button variant="plain" className="om-nav-item" data-testid="grant-exhausted-topup" onClick={openGrantTopUp}>{t('Go to top up')}</Button>
        </>}
      </div>}
    </div> : undefined;
  const requestedHubId = isModelHubId(draft.source?.hubId)
    ? draft.source.hubId
    : hubIdForModelSpec(draft.preferredModel);
  const requestedHubLabel = requestedHubId ? modelHubLatestModel(requestedHubId) : undefined;
  const hubFallbackNotice = Boolean(
    studio
      && gateway
      && !modelId
      && selected
      && requestedHubId
      && requestedHubLabel
      && !nb3Blocked
      && !unconfiguredPreferred
      && !accountNotIncluded
      && !cloudModelsUnavailable
      && !matchesModelHubText(requestedHubId, [selected.id, selected.modelId, selected.label]),
  );
  const setup = nb3Notice ?? <>
      {hubFallbackNotice && (
        <p className="om-muted" role="status">
          {t('{requested} is not currently available for this workspace. Using {fallback} instead.', {
            requested: requestedHubLabel!,
            fallback: modelFamilyLabel(selected!),
          })}
        </p>
      )}
      {unconfiguredPreferred && (mediaWorkspace
        ? <ProviderSetupNotice message={t('{provider} needs setup before generating.', { provider: providerLabel })}>
          <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => configureProvider(preferred!.provider)}>
            {preferred!.provider === 'account' ? t('Sign in with OpenDesign') : t('Configure {provider}', { provider: providerLabel })}
          </Button>
        </ProviderSetupNotice>
        : <p className="om-muted" role="status">{t('{provider} needs setup before generating.', { provider: providerLabel })}</p>)}
      {studio && gateway && !available.length && compatible.length > 0 && !unconfiguredPreferred && !accountNotIncluded && !cloudModelsUnavailable && (imageWorkspace
        ? manageProvidersNotice
        : modelProvidersEnabled
          ? <Button size="sm" variant="ghost" className="om-button h-auto" onClick={openModelSettings}>{providerSetupMessage}</Button>
          : <p className="om-muted" role="status">{providerSetupMessage}</p>)}
      {showInlineSubscriptionNotice && accountNotIncluded && subscriptionNotice}
      {gateway && modelId && !selected && !unconfiguredPreferred && !featureWithoutModels && !accountNotIncluded && !cloudModelsUnavailable && <p className="om-muted" role="status">{scene && <strong>{gateway.models.find(model => model.id === modelId)?.label ?? modelId} · </strong>}{t('This task’s model is unavailable. Choose a model to continue.')}</p>}
  </>;
  const pickerLayout = isVideoSidebar ? 'video-hero' : isDock ? 'dock' : 'default';
  const openLockedModel = (lockedModel: Model) => {
    if (activeGrant) { openGrantPricing('plan_locked'); return; }
    const entryId = newCampaignEntryId();
    trackV2ElementClicked(
      {
        page: v2Page,
        scene: v2Scene,
        area: 'entitlement_gate',
        element: hostedGuest ? 'sign_in' : 'upgrade',
        hook_id: 'model_switcher_gate',
        entry_id: entryId,
      },
      v2StudioCtx,
    );
    if (hostedGuest) {
      const savedDraft = Boolean(autoSubmitDraftKey && !draft.target);
      if (savedDraft && autoSubmitDraftKey) {
        savePersistedStudioDraft(autoSubmitDraftKey, { ...draft, model: lockedModel.id });
      }
      saveUpgradeIntent(
        { hookId: 'model_picker_upgrade', entryId, studioId: effectiveStudioId, modality: draft.modality },
        'upgrade_sign_in_retry',
      );
      openEntitlementModal({
        mode: 'guest',
        hookId: 'model_picker_upgrade',
        entryId,
        preferPopup: true,
        draftPreserved: savedDraft && Boolean(draft.prompt.trim()),
        returnTo: currentReturnToPath(),
        attribution: { studioId: effectiveStudioId, modality: draft.modality },
      }, { signInClickReported: true });
      return;
    }
    openModelPickerPricing({
      locale,
      entryId,
      studioId: effectiveStudioId,
      modality: draft.modality,
      recommendedPlan: openDesignImageModelTier(lockedModel) === 'pro' ? 'pro' : 'plus',
      account,
    });
  };
  const renderModelPicker = (imageDock?: ComponentProps<typeof CreationModelPicker>['imageDock']) => studio?.guestPreview && !imageDock
    ? <GenerationModelPickers signupOffer={guestOffer} models={compatible} providers={gateway?.status.providers} preferred={preferred} modelHeading={studioModelHeading} disabled={!compatible.length} guestLocked={hostedGuest} onLockedModelClick={openLockedModel} onChoose={chooseModel} />
    : hostedGuest && cloudMediaLocked && !studio?.guestPreview ? null
    : gateway && !failed && (!cloudModelsUnavailable || previewCatalog || studio?.guestPreview) && (studio ? compatible.length > 0 : choices.length > 0) ? (studio
    ? <CreationModelPicker signupOffer={guestOffer ?? activeGrant} imageDock={imageDock} models={compatible} providers={gateway.status.providers} selected={preferred} appearance={formAppearance} layout={pickerLayout} active={active}
      hideProvider={unifiedCloudOnly} suppressCampaign={mediaWorkspace}
      accountPrompt={hostedGuest && draft.modality === 'image' ? 'sign-in' : accountPrompt} providerHeading={providerHeading} modelHeading={studioModelHeading} disabled={busy} onChoose={chooseModel}
      runnableModels={previewCatalog || (unifiedCloudOnly && !hostedGuest && draft.modality === 'image') ? available : undefined}
      onLockedModelClick={openLockedModel}
      popupClassName={formPopupClass} onManageProviders={modelProvidersEnabled ? openModelSettings : undefined} onConfigureProvider={configureProvider} />
    : <GenerationModelPickers models={choices} preferred={preferred} modelHeading={modelHeading} disabled={busy} onChoose={chooseModel} />) : <>
    {!isDock && modelHeading}
    {failed
      ? <Button size="sm" variant="ghost" className="om-button h-auto" onClick={retry}><RiRefreshLine size={16} />{t('Retry loading models')}</Button>
      : !gateway ? <Skeleton className="om-asset-model-skeleton" />
        : exhaustedGrant ? <div role="status">
          <p className="om-muted">
            {imageGrantState === 'expired' ? t('Your signup gift has expired.') : t('No active signup gift remains.')}
          </p>
          <div className="om-control-row">
            <Button variant="plain" className="om-nav-item" onClick={() => openGrantPricing('quota_exhausted')}>{t('View plans')}</Button>
            <Button variant="plain" className="om-nav-item" data-testid="grant-exhausted-topup" onClick={openGrantTopUp}>{t('Go to top up')}</Button>
          </div>
        </div>
        : nb3Notice ? null : cloudUpgradeNeeded ? subscriptionNotice
          : cloudFeatureUnavailable ? cloudFeatureNotice
            : openDesignMissing ? openDesignSetup
              : accountNotIncluded ? null : manageProvidersNotice}
  </>;
  const modelNotice = !nb3Blocked && (unknownReferences || cloudModelMissing) ? <p className="om-muted" role="status">{unknownReferences && t('Image editing capability is unknown. Sync models to check reference support.')} <Button size="sm" variant="ghost" className="om-button h-auto" disabled={syncing} onClick={() => void syncModels()}>{t(syncing ? 'Working…' : 'Sync models')}</Button></p> : selected && draft.references.length > 0 && <p className="om-muted">{t(maximumReferences ? draft.modality === 'video' ? (maximumReferences > 1 ? 'Supports first & end frames or up to {count} reference images.' : 'This video model uses one image as its first frame.') : 'This model edits up to {count} image references.' : 'This model cannot use asset references. Choose an image model that supports editing, or remove the references.', { count: maximumReferences })}</p>;
  const modelPicker = renderModelPicker();
  const parametersLayout = isVideoSidebar ? 'video-strip' : isDock ? 'image-dock' : 'default';
  const generationSettings = parameterModel && <GenerationParameters key={isDock ? scene?.id : parameterKey} model={parameterModel} draft={parameters}
    defaultValues={activeDefaultValues} appearance={formAppearance} layout={parametersLayout} compact={Boolean(studio?.homeMediaControls)} popupClassName={formPopupClass}
    references={submittedReferences} hidden={Object.keys(featureRule?.parameters ?? {})}
    batchCount={showStudioBatch ? batchCount : undefined}
    onBatchCountChange={showStudioBatch ? next => {
      setBatchCount(next);
      setDraft(current => current.batchCount === next ? current : { ...current, batchCount: next });
    } : undefined}
    modelLocked={Boolean(lockedPreview)}
    isLockedParameter={isLockedGrantParameter}
    onLockedParameterClick={() => lockedPreview ? openLockedModel(lockedPreview) : openGrantPricing('plan_locked')}
    isLockedResolution={isLockedHighRes}
    suppressCampaign={mediaWorkspace}
    parametersTitle={studio?.homeMediaControls ? t('Generation parameters') : undefined}
    renderImagePicker={isDock && studio ? settings => renderModelPicker({
      ...settings,
      open: active && settings.open,
      anchor: dockCardRef,
      automatic: resolvedModels.automatic,
      autoSelected: !modelId,
      preview: studio.guestPreview,
    }) : undefined}
    onLockedResolutionClick={(val, labelText, entryId) => {
      const requiredPlan = requiredPlanForResolution([val, labelText].filter(Boolean).join(' / '));
      openResolutionGate({ resolutionLabel: labelText, requiredPlan, pageName: trackingPage, studioId: effectiveStudioId, modality: draft.modality, ...(entryId ? { entryId } : {}) });
    }}
    onChange={value => {
      setParameterDrafts(current => ({ ...current, [parameterKey]: value }));
      try {
        const changes = {
          parameters: { ...value.values, ...requestParameters(value, parameterModel, submittedReferences, activeDefaultValues) },
          chosenParameterKeys: chosenParameterKeys(value.values, parameterModel, activeDefaultValues),
        };
        setDraft(current => {
          if (selected && !hostedGuest) return { ...current, model: isDock && !modelId ? undefined : selected.id, ...changes };
          // In preview mode, keep current.model unpinned and avoid overwriting parameters belonging to a different pinned model.
          if (current.model && current.model !== parameterModel.id) return current;
          return { ...current, ...changes };
        });
      }
      catch { /* Keep invalid JSON or conflicting parameters in the local editor until corrected. */ }
    }} />;
  const billingPlan = nb3Provider?.plan?.trim();
  const billingNotice = ((imageWorkspace && selected?.modality === 'image') || (videoWorkspace && selected?.modality === 'video'))
    && !hostedGuest
    && (selected.provider === 'account' || (cloudWeb && unifiedCloudOnly && selected.provider === 'opendesign'))
    && !grantOnly && !currentGrantModel && !exhaustedGrant && !accountNotIncluded
    && <MediaBillingNotice account={account} model={selected} draft={parameters} batchCount={showStudioBatch ? batchCount : 1}
      references={submittedReferences}
      canEstimate={active && cloudWeb && selected.provider === 'opendesign' && selected.source === 'live'
        && (!uncertainGrant || (nb3Provider?.mediaEntitlement === 'unknown' && Boolean(billingPlan) && billingPlan !== 'unknown'))
        && !draft.target && clipCount === 0 && ((scene?.id === 'text-to-image' && !submittedReferences.length)
          || scene?.id === 'text-to-video' || scene?.id === 'image-to-video')} />;
  const generateAction = guestGrantSignup && hostedGuest
    ? { disabled: busy || uploadingReferences, onClick: () => {
        studio?.remember(draft, { persist: true });
        void startSignupGrantLogin('studio_generate', trackingPage);
      } }
    : exhaustedGrant ? { disabled: busy, onClick: () => openGrantPricing('quota_exhausted') }
    : hostedGuest
    ? { disabled: busy || uploadingReferences, onClick: () => void signInToGenerate() }
    : { disabled: !draftReady || generation.blocked || waitingForRecovery || busy || uploadingReferences || !selected || accountNotIncluded || !promptReady || invalidReferences || capabilityBlocked, onClick: () => void submit() };
  const generateLabel = t(guestGrantSignup && hostedGuest ? 'Sign in for free images'
    : hostedGuest ? 'Sign in to generate'
    : exhaustedGrant ? 'Upgrade to Plus'
    : !hostedGuest && busy ? 'Submitting your idea…' : (!hostedGuest && currentGrantModel && !draft.references.length) ? 'Free Generate' : featureRule?.actionLabel ?? kind.action);
  const generateButton = studio?.homeMediaControls ? (
    <HomeSendButton label={generateLabel} loading={busy || uploadingReferences} {...generateAction}
      disabledHint={referenceWarning}
      disabled={generateAction.disabled || Boolean(referenceWarning) || (hostedGuest && (videoWorkspace
        ? !promptReady || (minimumReferences > 0 && !videoFirstFrameItem)
        : !draft.prompt.trim() && !draft.references.length))} />
  ) : guestGrantSignup && hostedGuest ? <Button variant="plain" type="button"
    className="om-button om-creation-submit-button om-creation-login-cta" data-primary {...generateAction}>
    <RiSparklingFill size={16} />{generateLabel}
  </Button> : !exhaustedGrant && !hostedGuest && !mediaWorkspace && setupProvider ? <Button variant="plain" className="om-button om-creation-submit-button" data-primary onClick={() => configureProvider(setupProvider)}>
    <RiPlugLine size={19} />{t('Set up to generate')}<RiArrowRightLine size={18} />
  </Button> : isVideoSidebar || isDock ? <Button
    variant="primary"
    size={isDock ? 'md' : 'sm'}
    className="om-creation-submit-button"
    icon={<RiSparklingFill size={16} />}
    {...generateAction}
  >
    {generateLabel}
  </Button> : <Button variant="plain" className="om-button om-creation-submit-button" data-primary {...generateAction}>
    <RiSparklingFill size={19} />{generateLabel}
    <RiArrowRightLine size={18} />
  </Button>;

  const generate = <>{showGrantWarning && <Button variant="plain" className="om-trial-low-upgrade" data-testid="trial-low-upgrade-bar" onClick={() => openGrantPricing('insufficient_credits')}>
        <span className="om-trial-low-lead"><RiFlashlightFill size={14} className="om-trial-low-icon" /><span className="om-trial-low-copy">{t('Free trial credits running low')}</span></span>
        <span className="om-trial-low-action">{t('Upgrade to Plus')}<RiArrowRightLine size={14} className="om-trial-low-arrow" /></span></Button>}{generateButton}</>;

  const renderReferenceThumbnails = () => draft.references.length > 0 && (
    <div className="om-scene-source-files" data-layout={gridReferences ? 'grid' : undefined}>
      {draft.references.map((item, index) => {
        const { assetId, versionId } = item.reference;
        const key = assetId + '/' + versionId;
        const preview = <><img src={assetMediaUrl(assetId, versionId)} alt="" /><span>{item.name}</span></>;
        const removeLabel = t('Remove reference: {name}', { name: item.name });
        const removeIcon = <RiCloseLine size={gridReferences ? 13 : 16} />;
        const remove = () => setDraft(current => ({
          ...current, references: current.references.filter(reference => reference !== item),
        }));
        return mediaWorkspace ? (gridReferences ? <div key={key} className="om-scene-source-file" data-layout="grid" title={item.name}>
          <img src={assetMediaUrl(assetId, versionId)} alt="" />
          {feature === 'image-blend' ? (
            <span className={isDock ? 'sr-only' : 'om-scene-source-index'}>{t('Image {index}', { index: index + 1 })}</span>
          ) : null}
          <span className="om-sr-only">{item.name}</span>
          <Button variant="plain" className="om-scene-source-remove" aria-label={removeLabel} onClick={remove}>{removeIcon}</Button>
        </div> : <div key={key} className="om-scene-source-file">
          {preview}
          <Button variant="plain" aria-label={removeLabel} onClick={remove}>{removeIcon}</Button>
        </div>) : <Button variant="plain" key={key} className="om-nav-item" aria-label={removeLabel} onClick={remove}>
          {preview}{removeIcon}
        </Button>;
      })}
    </div>
  );

  const switchVideoMediaMode = (nextMode: 'reference' | 'frames') => {
    if (nextMode === videoMediaMode) return;
    setVideoMediaMode(nextMode);
    setDraft(current => {
      if (!current.references.length) return current;
      if (nextMode === 'frames') {
        const first = current.references.find(item => item.reference.role === 'first_frame') ?? current.references[0];
        const second = videoSupportsEndFrame
          ? (current.references.find(item => item.reference.role === 'last_frame') ?? current.references.find(item => item !== first))
          : undefined;
        const nextRefs: AssetDraft['references'] = [
          { ...first, reference: { assetId: first.reference.assetId, versionId: first.reference.versionId, role: 'first_frame' } },
          ...(second ? [{ ...second, reference: { assetId: second.reference.assetId, versionId: second.reference.versionId, role: 'last_frame' as const } }] : []),
        ];
        return { ...current, references: nextRefs };
      }
      const seen = new Set<string>();
      const nextRefs: AssetDraft['references'] = [];
      for (const item of current.references) {
        const key = `${item.reference.assetId}/${item.reference.versionId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        nextRefs.push({
          ...item,
          reference: {
            assetId: item.reference.assetId,
            versionId: item.reference.versionId,
            ...(attachableReferences > 1 ? { role: 'reference' as const } : {}),
          },
        });
      }
      return { ...current, references: nextRefs };
    });
  };

  const swapVideoFrames = () => {
    setDraft(current => {
      const first = current.references.find(item => item.reference.role !== 'last_frame');
      const last = current.references.find(item => item.reference.role === 'last_frame');
      if (!first && !last) return current;
      const next: AssetDraft['references'] = [];
      if (last) next.push({ ...last, reference: { ...last.reference, role: 'first_frame' } });
      if (first) next.push({ ...first, reference: { ...first.reference, role: 'last_frame' } });
      return { ...current, references: next };
    });
  };

  const renderHomeMedia = () => {
    if (!studio?.homeMediaControls || !onUploadReference) return null;
    if (videoWorkspace && !hostedGuest && !attachableReferences && !draft.references.length) return null;
    const renderTray = (items: AssetDraft['references'], role?: 'first_frame' | 'last_frame') => {
      const limit = role ? 1 : Math.max(1, attachableReferences);
      return <MotionMediaTray key={role ?? scene?.id}
        slotLabel={role && t(role === 'first_frame' ? 'First frame' : 'End frame')}
        items={items.map(({ reference, name, isVideo }) => ({
          kind: 'asset', id: reference.assetId, versionId: reference.versionId, title: name,
          modality: isVideo ? 'video' : 'image', previewUrl: assetMediaUrl(reference.assetId, reference.versionId),
        }))}
        canAdd={!excessFrames && items.length < limit}
        disabled={uploadingReferences || (!hostedGuest && attachableReferences === 0)} uploading={uploadingReferences}
        onUpload={() => onUploadReference(role)} onLibrary={() => onReference(role)}
        onRemove={item => setDraft(current => {
          const references = current.references.filter(({ reference }) => role ? reference !== items[0].reference
            : reference.assetId !== item.id || reference.versionId !== item.versionId);
          return { ...current, references: excessFrames ? asFramePair(references) : references };
        })} />;
    };
    if (!framesUploadTarget || excessFrames) return renderTray(draft.references);
    const showEnd = videoSupportsEndFrame || hasEndFrame;
    return <div className="om-home-video-frames">
      {renderTray(videoFirstFrameItem ? [videoFirstFrameItem] : [], 'first_frame')}
      {!showEnd && <span className="om-home-frame-limit">{t('First frame only')}</span>}
      {showEnd && <>
        <Tooltip label={t('Swap first and end frames')} wrap>
          <Button type="button" variant="plain" className="om-home-frame-swap"
            aria-label={t('Swap first and end frames')} icon={<SwapIcon />}
            disabled={uploadingReferences || !videoSupportsEndFrame || !(hasFirstFrame || hasEndFrame)}
            onClick={swapVideoFrames} />
        </Tooltip>
        {renderTray(videoLastFrameItem ? [videoLastFrameItem] : [], 'last_frame')}
      </>}
    </div>;
  };

  const renderReferenceSection = () => {
    if ((!showReferenceSection && !studio?.homeMediaControls) || !scene) return null;
    const blendHint = missingBlendReferences && (
      <p className={cn('om-muted om-scene-source-status', isDock && draft.references.length > 0 && 'sr-only')} role="status">
        <RiInformationLine size={14} />
        {t('Add at least {min} images to blend ({count}/{min}).', { min: minimumReferences, count: draft.references.length })}
      </p>
    );
    if (isDock) {
      return (
        <section className="om-scene-source om-dock-source" aria-label={t('Reference media')}
          data-dragging={draggingFiles || undefined} data-drop-blocked={draggingFiles && dropBlocked ? 'true' : undefined}
          onDragEnter={handleReferenceDragEnter} onDragOver={handleReferenceDragOver} onDragLeave={handleReferenceDragLeave} onDrop={handleReferenceDrop}>
          {renderReferenceThumbnails()}
          {draft.references.length > 0 && attachableReferences > 1 && (
            <div className="om-dock-ref-actions">
              <span className="om-scene-source-count">{draft.references.length} / {attachableReferences}</span>
              {draft.references.length > 1 && (
                <Button variant="plain" className="om-video-card-reset" onClick={() => setDraft(current => ({ ...current, references: [] }))}>
                  {t('Reset')}
                </Button>
              )}
            </div>
          )}
          {blendHint}
        </section>
      );
    }
    if (isVideoSidebar) {
      return <VideoReferencePanel draft={draft} setDraft={setDraft} onReference={onReference}
        onUploadFiles={onUploadFiles} uploadingReferences={uploadingReferences} uploads={uploads}
        dropBlocked={Boolean(dropBlocked)} attachableReferences={attachableReferences}
        videoMediaMode={videoMediaMode} videoSupportsEndFrame={videoSupportsEndFrame}
        videoFirstFrameItem={videoFirstFrameItem} videoLastFrameItem={videoLastFrameItem}
        missingFirstFrameForEnd={missingFirstFrameForEnd}
        switchVideoMediaMode={switchVideoMediaMode} swapVideoFrames={swapVideoFrames} />;
    }

    return (
      <section className="om-scene-source" data-dragging={draggingFiles || undefined} data-drop-blocked={draggingFiles && dropBlocked ? 'true' : undefined}
        onDragEnter={handleReferenceDragEnter} onDragOver={handleReferenceDragOver} onDragLeave={handleReferenceDragLeave} onDrop={handleReferenceDrop}>
        <div className="om-scene-source-header">
          <h3 className="om-eyebrow">{t(imageWorkspace ? 'Reference media' : scene.modality === 'video' ? 'First frame' : needsImage(scene) ? 'Reference asset' : 'Reference image')}</h3>
          <div className="om-video-card-actions">
            {attachableReferences > 1 && <span className="om-eyebrow om-scene-source-count">{draft.references.length} / {attachableReferences}</span>}
          </div>
        </div>
        <div>
          {renderReferenceThumbnails()}
          {draft.references.length < attachableReferences && (
            <div className="om-source-actions" role={onUploadFiles ? 'group' : undefined} tabIndex={onUploadFiles ? 0 : undefined} aria-label={onUploadFiles ? t('Drop or paste images here') : undefined}>
              {!mediaWorkspace && onUploadReference && <Button size="sm" variant="ghost" className="om-button h-auto" disabled={uploadingReferences} aria-busy={uploadingReferences || undefined} onClick={() => onUploadReference()}>
                {uploadingReferences ? <RiLoader4Line size={18} className={uploadingReferences ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiUploadLine size={18} className={uploadingReferences ? 'animate-spin motion-reduce:animate-none' : undefined} />}
                {t(uploadingReferences ? 'Uploading…' : 'Upload image')}
              </Button>}
              <Button size="sm" variant={mediaWorkspace ? 'plain' : 'ghost'} className={mediaWorkspace ? 'om-unified-add-btn' : 'om-button h-auto'} disabled={uploadingReferences} aria-busy={uploadingReferences || undefined} onClick={() => onReference()}>
                {uploadingReferences ? <RiLoader4Line size={16} className={uploadingReferences ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiAddLine size={16} className={uploadingReferences ? 'animate-spin motion-reduce:animate-none' : undefined} />}
                <span>{t(uploadingReferences ? 'Uploading…' : 'Choose an asset')}</span>
              </Button>
              {onUploadFiles && <p className="om-muted om-source-hint">{t('Drop or paste images here')}</p>}
            </div>
          )}
        </div>
        {blendHint}
      </section>
    );
  };

  const commitCapabilityChoice = (key: string, value: string, field?: 'relight' | 'videoChoices') => {
    if (lockedPreview) return openLockedModel(lockedPreview);
    setDraft(current => withCapabilityChoice(current, key, value, field));
  };

  const renderFeatureFields = () => (capabilityControls.length ? capabilityControls : videoFeatureRule?.controls ?? relightControls).map(control => {
    const label = t(control.label);
    const selectedChoice = control.choices.find(choice => choice.value === mergedCapabilityOptions[control.key])
      ?? defaultCapabilityControlChoice(control);
    const selectChoice = (value: string) => commitCapabilityChoice(control.key, value, videoFeatureRule ? 'videoChoices' : 'relight');
    if (studio?.homeMediaControls) {
      return <div key={control.key} className="om-sa-mode-field">
        <div className="om-sa-param-field-head"><span className="om-sa-popover-label">{label}</span></div>
        <div className="om-sa-popover-pills om-parameter-choices" role="group" aria-label={label}>
          {control.choices.map(choice => (
            <Button key={choice.value} type="button" variant="plain" className="om-sa-popover-pill"
              aria-pressed={selectedChoice.value === choice.value} data-active={selectedChoice.value === choice.value || undefined}
              onClick={() => selectChoice(choice.value)}>
              <span>{t(choice.label)}</span>
            </Button>
          ))}
        </div>
      </div>;
    }
    if (isDock) {
      return <div className="om-image-setting" key={control.key}>
        <div className="om-image-setting-head"><strong>{label}</strong></div>
        <div className="om-option-pills" role="group" aria-label={label}>
          {control.choices.map(choice => (
            <Button key={choice.value} variant="plain" className="om-option-pill"
              aria-pressed={selectedChoice.value === choice.value} onClick={() => selectChoice(choice.value)}>
              {t(choice.label)}
            </Button>
          ))}
        </div>
      </div>;
    }
    return <div className="om-relight-field" key={control.key}>
      <span className="om-eyebrow">{label}</span>
      <Select appearance="boxed" popupClassName={formPopupClass} label={label} value={selectedChoice.value}
        options={control.choices.map(choice => ({ value: choice.value, label: t(choice.label) }))} onCommit={selectChoice} />
    </div>;
  });

  const renderCapabilityControls = () => <>
    {feature === 'relight' && <section className="om-relight-controls" aria-label={t('Lighting')}>{renderFeatureFields()}</section>}
    {videoFeatureRule && <section className={cn('om-relight-controls', isVideoSidebar && 'om-video-feature-card')} aria-label={t(scene!.label)}>
      {(capabilityControls.length ? capabilityControls : videoFeatureRule.controls).map(control => <div className="om-relight-field" key={control.key}>
        <span className="om-eyebrow">{t(control.label)}</span>
        <Select appearance={formAppearance} popupClassName={formPopupClass} label={t(control.label)} value={mergedCapabilityOptions[control.key] ?? defaultCapabilityControlChoice(control).value}
          options={control.choices.map(choice => ({ value: choice.value, label: t(choice.label) }))}
          onCommit={value => commitCapabilityChoice(control.key, value, 'videoChoices')} />
      </div>)}
    </section>}
    {!feature && !videoFeatureRule && capabilityControls.length > 0 && <section className="om-relight-controls" aria-label={t(activeCapability?.title ?? scene?.label ?? 'Options')}>
      {capabilityControls.map(control => <div className="om-relight-field" key={control.key}>
        <span className="om-eyebrow">{t(control.label)}</span>
        <Select appearance={formAppearance} popupClassName={formPopupClass} label={t(control.label)} value={mergedCapabilityOptions[control.key] ?? defaultCapabilityControlChoice(control).value}
          options={control.choices.map(choice => ({ value: choice.value, label: t(choice.label) }))}
          onCommit={value => commitCapabilityChoice(control.key, value)} />
      </div>)}
    </section>}
  </>;

  const accountRetry = active && !hostedGuest && generation.retryAccount && <GenerationAccountRetry refresh={generation.retryAccount} />;
  const submitErrorNotice = submitError && (
    <div className="om-composer-submit-error" role="alert">
      <div className="om-composer-submit-error-head">
        <RiErrorWarningLine size={16} />
        <p>{submitError}</p>
      </div>
      <div className="om-composer-submit-error-actions">
        <Button variant="plain" className="om-nav-item" disabled={busy || waitingForRecovery} onClick={() => void submit()}>{t('Retry')}</Button>
        <Button variant="plain" className="om-nav-item" onClick={() => setFailure(batch ? { batch } : null)}>{t('Dismiss')}</Button>
      </div>
    </div>
  );

  if (isDock) {
    if (dockCollapsed) {
      const pillPreview = draft.prompt.trim() || t(scene?.label ?? 'Create image');
      const pillModel = parameterModel ? modelFamilyLabel(parameterModel) : undefined;
      return <aside className="om-asset-composer om-creation-surface om-image-dock-composer" data-active={active} data-mode={mode} data-layout="dock"
        data-collapsed="true" data-form-surface="subtle" aria-label={t('Create asset')}
        onDragEnter={event => {
          if (hasFileTransfer(event.dataTransfer)) onDockCollapsedChange?.(false);
        }}
        onDragOver={handleComposerDragOver} onDrop={handleComposerDrop}>
        <Button
          variant="plain"
          className="om-image-dock-pill"
          aria-label={t('Expand composer')}
          onClick={() => {
            onDockCollapsedChange?.(false);
            window.requestAnimationFrame(() => promptRef.current?.focus());
          }}
        >
          <RiSparklingLine size={15} className="om-dock-pill-spark" />
          <span className="om-dock-pill-text">{pillPreview}</span>
          {draft.references.length > 0 && (
            <span className="om-dock-pill-refs" aria-hidden="true">@{draft.references.length}</span>
          )}
          {pillModel && <span className="om-dock-pill-model">{pillModel}</span>}
          <span className="om-dock-pill-expand" aria-hidden="true">
            <RiArrowDownSLine size={16} />
          </span>
        </Button>
      </aside>;
    }
    const home = studio?.homeMediaControls;
    const settingsLabel = videoFeature === 'camera-control' ? t('Camera settings')
      : videoFeature === 'multi-shot' ? t('Shot settings')
      : t('Lighting settings');
    const featureTrigger = <Button variant="plain" className="om-dock-pill om-relight-trigger">
      {videoFeatureRule ? <RiSettings3Line size={15} /> : <RiSunLine size={15} />}
      {settingsLabel}<RiArrowDownSLine size={14} />
    </Button>;
    const featureControl = (feature === 'relight' || (home && videoFeatureRule)) && (home ? (active ? (
      <Popover open={featureSettingsOpen} onOpenChange={setFeatureSettingsOpen} trigger={featureTrigger} side="top" align="start" initialFocus={false} aria-label={settingsLabel}
        className="om-sa-mode-popover om-sa-params-popover om-parameter-popover om-sa-motion-settings om-home-lighting">
        <div className="om-sa-mode-menu" data-video-feature={videoFeature}>
          <div className="om-sa-mode-menu-head"><span className="om-sa-popover-label">{videoFeatureRule ? t(scene!.label) : t('Parameters')}</span></div>
          {videoFeatureRule && (videoSupportsEndFrame || framesUploadTarget) && (
            <div className="om-sa-popover-pills om-parameter-choices om-home-video-inputs" role="group" aria-label={t('Reference media')}>
              {(['reference', 'frames'] as const).map(inputMode => (
                <Button key={inputMode} variant="plain" type="button" className="om-sa-popover-pill"
                  disabled={uploadingReferences || (inputMode === 'frames' && draft.references.length > 2)}
                  aria-pressed={videoMediaMode === inputMode} data-active={videoMediaMode === inputMode || undefined}
                  onClick={() => switchVideoMediaMode(inputMode)}>
                  {t(inputMode === 'reference' ? 'Reference media' : 'First & end frames')}
                </Button>
              ))}
            </div>
          )}
          {renderFeatureFields()}
        </div>
      </Popover>
    ) : featureTrigger) : (
      <Popover trigger={featureTrigger} side="top" align="start" initialFocus={false} aria-label={t('Lighting settings')}
        className={cn('om-image-settings-popover om-relight-popover', formPopupClass)}>
        {renderFeatureFields()}
      </Popover>
    ));
    const showDockReferenceStrip = !home && showReferenceSection && scene && (draft.references.length > 0 || feature === 'image-blend');
    const showDockAddButton = Boolean(showReferenceSection && attachableReferences > 0);
    const hasDockCapabilityControls = !feature && !videoFeatureRule && capabilityControls.length > 0;
    const hasSetupContent = Boolean(
      nb3Notice
      || hubFallbackNotice
      || unconfiguredPreferred
      || (studio && gateway && !available.length && compatible.length > 0 && !unconfiguredPreferred && !accountNotIncluded && !cloudModelsUnavailable)
      || (showInlineSubscriptionNotice && accountNotIncluded)
      || (gateway && modelId && !selected && !unconfiguredPreferred && !featureWithoutModels && !accountNotIncluded && !cloudModelsUnavailable),
    );
    const hasDockNotices = !hostedGuest && Boolean(hasSetupContent || unknownReferences || cloudModelMissing || submitError || accountRetry);
    const showCollapseHandle = Boolean(canCollapseDock && onDockCollapsedChange);
    const card = (
      <div ref={dockCardRef} className="om-image-dock-card" data-dragging={draggingFiles || undefined}>
        <div className="om-dock-body">
          {(dockHeader || showCollapseHandle) && (
            <div className="om-image-dock-scenes">
              {dockHeader}
              {showCollapseHandle && (
                <Tooltip label={t('Collapse composer')} wrap>
                  <Button size="xs"
                    variant="ghost"
                    aria-label={t('Collapse composer')}
                    icon={<RiArrowDownSLine size={16} />}
                    onClick={() => onDockCollapsedChange?.(true)}
                  />
                </Tooltip>
              )}
            </div>
          )}
          <div className="om-dock-prompt-row">
            {renderHomeMedia()}
            {showDockReferenceStrip && renderReferenceSection()}
            <label className="sr-only" htmlFor={promptId}>{t('Prompt')}</label>
            {home ? (
              <HomeMediaPrompt ref={promptRef} {...promptInput} {...trackedDraftField} className="om-media-prompt om-dock-prompt-input" rows={2}
                active={active} examples={scene?.id === 'text-to-image' || scene?.id === 'text-to-video' ? mediaRandomInspirations : []}
                onFill={prompt => {
                  if (autoSubmitDraftKey) clearGuestStudioAutoSubmit(autoSubmitDraftKey);
                  setDraft(current => ({ ...current, prompt }));
                }} />
            ) : <FieldTextarea ref={promptRef} {...promptInput} {...trackedDraftField} appearance="embedded" className="om-media-prompt om-dock-prompt-input" rows={2} />}
            {mentionOpen && draft.references.length > 0 && (
              <div className={cn('om-vertical-popover om-dock-mention-popover', formPopupClass)} role="listbox" aria-label={t('Reference asset')}>
                <div className="om-vertical-popover-head">
                  <strong>{t('Reference asset')}</strong>
                </div>
                <div className="om-vertical-menu" role="group" aria-label={t('Reference asset')}>
                  {draft.references.map((item, index) => (
                    <Button
                      variant="plain"
                      key={`${item.reference.assetId}/${item.reference.versionId}`}
                      className="om-vertical-option"
                      onClick={() => insertReferenceMention(String(index + 1))}
                    >
                      <img className="om-mention-thumb" src={assetMediaUrl(item.reference.assetId, item.reference.versionId)} alt="" />
                      <span className="om-vertical-option-label">@{index + 1} · {item.name}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="om-dock-bottom-bar">
            <div className="om-dock-controls-row">
              {home?.mode}
              {!home && showDockAddButton && (
                <Tooltip label={t('Choose an asset')} wrap>
                  <Button size="xs"
                    variant="ghost"
                    className="om-dock-add-btn"
                    aria-label={t(uploadingReferences ? 'Uploading…' : 'Choose an asset')}
                    aria-busy={uploadingReferences || undefined}
                    disabled={uploadingReferences || draft.references.length >= attachableReferences}
                    onClick={() => onReference()}
                    icon={(uploadingReferences ? <RiLoader4Line size={17} className={uploadingReferences ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiAddLine size={17} className={uploadingReferences ? 'animate-spin motion-reduce:animate-none' : undefined} />)}
                  />
                </Tooltip>
              )}
              {!home && featureControl}
              <div className="om-creation-model om-dock-model-slot">
                {studio && generationSettings ? generationSettings : <>{modelPicker}{generationSettings}</>}
              </div>
              {home?.feature}
              {home && featureControl}
            </div>
            <div className="om-dock-actions">
              {generate}
            </div>
          </div>
          {billingNotice}
        </div>
      </div>
    );
    return <aside className="om-asset-composer om-image-dock-composer" data-active={active} data-mode={mode} data-layout="dock"
      data-form-surface="subtle" aria-label={t('Create asset')}
      onDragOver={handleComposerDragOver} onDrop={handleComposerDrop}>
      {(hasDockNotices || hasDockCapabilityControls) && (
        <div className="om-dock-above-tray">
          {hasDockCapabilityControls && <div className="om-dock-capability-bar">{renderCapabilityControls()}</div>}
          {!hostedGuest && hasSetupContent && setup}
          {!hostedGuest && (unknownReferences || cloudModelMissing) && modelNotice}
          {accountRetry}
          {!hostedGuest && submitErrorNotice}
        </div>
      )}
      {home ? (
        <DockableModeComposer home scrollRef={home.scrollRef} templateRevision={0}
          preview={draft.prompt.trim() || promptInput.placeholder || generateLabel}
          focusEditor={() => promptRef.current?.focus({ preventScroll: true })}>
          <HomePromptInput>{card}</HomePromptInput>
        </DockableModeComposer>
      ) : card}
    </aside>;
  }

  return <aside className={isVideoSidebar ? 'om-asset-composer om-creation-surface om-video-sidebar-composer' : 'om-asset-composer om-creation-surface'} data-active={active} data-mode={mode}
    data-layout={isVideoSidebar ? 'video-sidebar' : undefined}
    data-form-surface={mediaWorkspace ? 'subtle' : undefined} aria-label={t('Create asset')}
    onDragOver={handleComposerDragOver} onDrop={handleComposerDrop}>
    {scene ? showSceneIntro && <header className="om-studio-form-heading" data-landing={studio?.destination.landing}>
      {scene.modality === 'image' && <img src={studioExamples(studio!.destination)[0].poster} alt="" />}
      {!studio?.destination.landing && <h2 className="om-title">{t(scene.label)}</h2>}
      <p className="om-muted">{t(scene.hint)}</p>
    </header> : <header className="om-task-toolbar">
      <h2 className="om-sr-only">{t(draft.target ? 'Create a new version' : 'Creative studio')}</h2>
      <div className="om-choice-tabs om-task-modes" role="group" aria-label={t('Task type')}>{(cloudWeb ? ['direct'] as const : ['direct', 'agent'] as const).map(value => <Tooltip label={t(value === 'direct' ? 'Direct generation' : 'Agent conversation')} wrap key={value}><Button variant="plain" className="om-nav-item" aria-pressed={mode === value} aria-label={t(value === 'direct' ? 'Direct generation' : 'Agent conversation')} disabled={switching} onClick={() => onMode(value)}>{value === 'direct' ? <RiSparklingLine size={15} /> : <RiChat1Line size={15} />}<span>{t(value === 'direct' ? 'Generate' : 'Agent')}</span></Button></Tooltip>)}</div>
      <AssetTaskHistory tooltip={selectedTask?.title ?? t('New task')} {...history} trigger={<Button variant="plain" className="om-nav-item om-task-picker" aria-label={t('Select task')} disabled={switching}><span>{selectingTask ? t('Loading tasks…') : selectedTask?.title ?? t('New task')}</span><RiArrowDownSLine size={14} /></Button>} />
      <Tooltip label={t('New task')} wrap><Button variant="ghost" size="xs" aria-label={t('New task')} icon={<RiAddLine size={17} />} disabled={switching} onClick={onNew} /></Tooltip>
      <Tooltip label={t('Close creator')} wrap><Button variant="ghost" size="xs" aria-label={t('Close creator')} icon={<RiCloseLine size={17} />} onClick={onClose} /></Tooltip>
    </header>}
    {!scene && !cloudWeb && <div className="om-asset-chat-panel" hidden={mode !== 'agent'}><AssetConversation conversationId={taskIds.agent} onChanged={onChatChanged} onStarted={onChatStarted} onSending={setAgentSending} active={active && mode === 'agent'} references={agentReferences.map(r => r.reference)} referenceControls={referenceControls(agentReferences, setAgentReferences)} jobs={jobs} onCancel={onCancel} onView={onView} onRetrySave={onRetrySave} onResume={onResume} onRetryJob={onRetryJob} onError={onError} /></div>}{mode === 'direct' && <>
      {isVideoSidebar ? (
        <>
          <div ref={directScrollRef} className="om-asset-direct-scroll">
            {showCurrentJob && latest && <div className="om-asset-current-job"><AssetGenerationCard job={latest} pageName={trackingPage} studioId={effectiveStudioId} onCancel={onCancel} onView={onView} onRetrySave={onRetrySave} onResume={onResume} onRetryJob={onRetryJob} /><GenerationWaitUpsellBar jobs={jobs} job={latest} pageName={trackingPage} studioId={effectiveStudioId} /></div>}
            {accountRetry}
            {submitErrorNotice}
            <div className="om-asset-direct om-video-sidebar-stack">
              <div className="om-creation-model">{modelPicker}</div>
              {videoPlanRestricted && previewCatalog && compatible.length > 0 && subscriptionNotice}
              {renderReferenceSection()}
              {renderCapabilityControls()}
              {promptField}
              {generationSettings}
              {!hostedGuest && setup}
              {modelNotice}
              {inputImageRatio && <p className="om-muted" role="status">{t('Aspect ratio follows the first frame.')} {t('Fixed ratio choices are unavailable while a first frame is attached. Remove it to restore your text-to-video ratio.')}</p>}
            </div>
          </div>
          <div className="om-media-submit om-video-sidebar-submit">{generate}{billingNotice}</div>
        </>
      ) : (
        <div ref={directScrollRef} className="om-asset-direct-scroll">
          {showCurrentJob && latest && <div className="om-asset-current-job"><AssetGenerationCard job={latest} pageName={trackingPage} studioId={effectiveStudioId} onCancel={onCancel} onView={onView} onRetrySave={onRetrySave} onResume={onResume} onRetryJob={onRetryJob} /><GenerationWaitUpsellBar jobs={jobs} job={latest} pageName={trackingPage} studioId={effectiveStudioId} /></div>}
          {accountRetry}
          {submitErrorNotice}
          <div className="om-asset-direct">
            {draft.target && <div className="om-card om-asset-edit-target"><span><RiHistoryLine size={16} />{draft.target.asset.name} · V{draft.target.asset.versions.findIndex(v => v.id === draft.target!.versionId) + 1}</span><Button variant="plain" className="om-nav-item" onClick={() => setDraft({ ...draft, target: undefined })}>{t('Create separately')}</Button></div>}
            {!scene && <div className="om-creation-types" role="group" aria-label={t('Media type')}>{creationKinds.map(item => <Button variant="plain" key={item.id} className="om-creation-type" data-tone={item.id} aria-pressed={draft.modality === item.id} disabled={Boolean(draft.target) && item.id !== draft.modality} onClick={() => setDraft({ ...draft, modality: item.id, model: undefined, parameters: undefined, chosenParameterKeys: undefined, ...(item.id === 'audio' ? { references: [] } : {}) })}><span className="om-creation-icon" data-tone={item.id}><RemixIcon name={item.icon} size={20} /></span><span>{t(item.label)}</span>{draft.modality === item.id && <RiCheckLine size={13} />}</Button>)}</div>}
            {renderReferenceSection()}
            {renderCapabilityControls()}
            {!scene && <div className="om-creation-scene"><span className="om-badge"><RemixIcon name={selected?.mode === 'text-to-speech' ? 'voiceprint-line' : kind.icon} size={14} />{t(selected?.mode === 'text-to-speech' ? 'Text to speech' : draft.modality === 'audio' ? 'Music & sound' : draft.modality === 'video' ? draft.references.length ? 'Image to video' : 'Create video' : draft.references.length && selected?.supportsImageReference ? 'Edit image' : 'Create image')}</span><span className="om-eyebrow">{t('Settings follow your model')}</span></div>}
            {promptField}
            {!mediaWorkspace && <><div className="om-creation-model">{modelPicker}</div>{!hostedGuest && setup}{!hostedGuest && modelNotice}</>}
            {inputImageRatio && <p className="om-muted" role="status">{t('Aspect ratio follows the first frame.')} {t('Fixed ratio choices are unavailable while a first frame is attached. Remove it to restore your text-to-video ratio.')}</p>}
            {!mediaWorkspace && generationSettings}
          </div>
          {mediaWorkspace && <>
            <div className="om-creation-submit om-media-parameters">
              {generationSettings}
              <div className="om-creation-model">{modelPicker}</div>
              {!hostedGuest && setup}
              {modelNotice}
            </div>
            <div className="om-media-submit">{generate}{billingNotice}</div>
          </>}
        </div>
      )}
    {!mediaWorkspace && <div className="om-creation-submit" data-video={scene?.modality === 'video' || undefined}>
      {generate}
      {!offerWorkspace && <>
        <p className="om-creation-save-note"><RiStackLine size={13} />{t('Saved automatically to your library')}</p>
        <p className="om-eyebrow om-creation-billing">{t('Model usage is billed to your configured account.')}</p>
      </>}
    </div>}
    </>}
  </aside>;
}
