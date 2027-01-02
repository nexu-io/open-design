import { useGenerationSubmit, usePrivateDraftReady } from './useStudioDraftBoundary';
import { GenerationAccountRetry } from './GenerationAccountRetry';
import { RemixIcon } from '../icons/RemixIcons';
import { DockableModeComposer } from '../composer/DockableModeComposer';
import { HomeMediaPrompt } from '../composer/HomeMediaPrompt';
import { HomePromptInput, HomeSendButton } from '../composer/HomePromptInput';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { trackedDraftField } from '../utils/desktopDrafts';
import { applySubmittedDraft } from './useComposerGrant';
import { CloudEmptyModelsNotice, isCloudEmptyCatalog, isUnifiedCloudGateway } from './ProviderSetupNotice';
import { upgradePlan } from './AccountSettings';
import { openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import { clearGuestStudioAutoSubmit, savePersistedStudioDraft } from './authRecoveryStore';
import { useStudioGeneration, trackStudioResume, useGuestStudioAutoSubmit, useGuestStudioSignIn } from './useGuestStudioSignIn';
import { StudioFreeGateCard } from './monetization/StudioFreeGateCard';
import { needsUnifiedCloudMediaUpgrade } from './imageMenuModels';
import { getStudioRandomInspirations, pickNextRandomInspiration, resolvePromptStarterStudio } from '../super-agent/studioPromptStarters';
import { Button } from 'open-design-ui/button';
import { useEffect, useId, useRef, useState, type ComponentProps, type Dispatch, type RefObject, type SetStateAction } from 'react';
import {
  buildCapabilityParameters,
  buildCapabilityPrompt,
  capabilitySupportsModel,
  defaultCapabilities,
  defaultCapabilityControlChoice,
  findCapability,
  resolveCapabilityOptions,
} from '../../../shared/capability-registry';
import { hasFreeWalletMediaAccess, type GenerationJob, type Model } from '../../../shared/gateway';
import { generationOptions, resolveGenerationParameters, validateGenerationOptions } from '../../../shared/generation-options';
import { Select } from '../components/ui/Select';
import { Skeleton } from '../components/ui/Skeleton';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { chosenParameterKeys, withCapabilityChoice } from './studioDraftChoices';
import type { AssetDraft } from './AssetComposer';
import type { ChatSubmission } from '../../../shared/chat-submission';
import { captureChatSubmission, generationSubmission } from './chatOwner';
import { requestStudioGeneration } from './studioAssetGeneration';
import type { StudioCreation } from './CreativeWorkspace';
import { GenerationModelPickers, CreationModelPicker } from './GenerationModelPickers';
import { emptyParameters, requestParameters, type ParameterDraft } from './GenerationParameters';
import { setPendingAttribution } from './entitlementAttribution';
import { openBalanceGate, handleMonetizationGateError } from './monetization/monetizationGateBus';
import { openModelPickerPricing } from './ModelPickerMenu';
import * as tracking from './pageTracking';
import { send } from './reporting';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { normalizeHookId, sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { SoundAdvancedParameters, SoundParameters, soundParameterSummary } from './SoundParameters';
import {
  SOUND_MUSIC_TAGS,
  SOUND_SFX_TAGS,
  SOUND_SPEECH_SCRIPTS,
  estimateSpeechSeconds,
  hasPromptTag,
  togglePromptTag,
} from './soundPresets';
import { type SoundLiveTabId, type SoundTabId } from './soundTabs';
import { type VoicePreviewController } from './voicePreviews';
import { useWorkspaceChrome } from './WorkspaceFrame';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { RiLoader4Line, RiSettings3Line, RiSparklingFill } from 'open-design-ui/icons';

import { INPUT_LABEL, INPUT_PLACEHOLDER, SUBMIT_LABEL, resolveSoundModels } from './soundComposerOptions';
import { SoundPromptMeta } from './SoundPromptMeta';
export { resolveSoundModels } from './soundComposerOptions';

export function SoundComposer({
  active,
  tabId,
  capabilityTabId,
  studio,
  draft,
  setDraft,
  parameterDrafts,
  setParameterDrafts,
  promptRef,
  voicePreview,
  onPickReference,
  onUploadReference,
  onCreated,
  onError,
}: {
  active: boolean;
  tabId: SoundLiveTabId;
  capabilityTabId?: SoundTabId;
  studio: StudioCreation;
  draft: AssetDraft;
  setDraft: Dispatch<SetStateAction<AssetDraft>>;
  parameterDrafts: Record<string, ParameterDraft>;
  setParameterDrafts: Dispatch<SetStateAction<Record<string, ParameterDraft>>>;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  voicePreview?: VoicePreviewController;
  onPickReference?: () => void;
  onUploadReference?: () => void;
  onCreated: (job: GenerationJob, submittedDraft?: AssetDraft) => void;
  onError: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const customVoiceIdEnabled = useCloudFeatureEnabled('customVoiceId');
  const { openModelSettings, openProviderSettings, openAccountSettings, openSubscriptionSettings } = useWorkspaceChrome();
  const home = studio.homeMediaControls;
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    if (!active) setSettingsOpen(false);
    return () => setSettingsOpen(false);
  }, [active]);
  const effectiveTab: SoundTabId = capabilityTabId ?? tabId;
  const modelId = studio.destination.model;
  const promptId = useId();
  const { failed, retry } = studio.catalog;
  const { gateway, compatible, available, preferred, selected, selectedProvider, preferredProvider } = resolveSoundModels(studio, tabId, draft.preferredModel);
  const runtimeCapabilities = gateway?.capabilities ?? defaultCapabilities;
  const capabilityLookupId = effectiveTab === 'sfx' ? 'sound-effects' : effectiveTab;
  const rawCapability = findCapability(capabilityLookupId, runtimeCapabilities);
  const activeCapability = rawCapability && (!selected || effectiveTab !== 'sfx' || capabilitySupportsModel(rawCapability, selected))
    ? rawCapability
    : undefined;
  const capabilityControls = activeCapability?.input.controls ?? [];
  const capabilityOptions = draft.capabilityOptions ?? {};
  const minReferences = activeCapability?.input.minReferences ?? 0;
  const maxReferences = activeCapability?.input.maxReferences ?? 0;
  const promptRequired = activeCapability ? activeCapability.input.promptRequired : true;
  const { busy, setBusy, mounted, submitRef, beginGeneration } = useGenerationSubmit(Boolean(home));

  const cloudWeb = useCloudWebMode();
  const draftReady = usePrivateDraftReady(cloudWeb, draft.privateEpoch);
  const knownCloudGuest = useIsKnownCloudGuest();
  const generation = useStudioGeneration(cloudWeb, 'audio');
  const { account } = generation;
  const cloudGuestSubmit = cloudWeb && (knownCloudGuest || studio.guestPreview || generation.account?.state === 'signed-out');
  const unifiedCloudOnly = isUnifiedCloudGateway(gateway?.status.providers);
  const cloudProvider = unifiedCloudOnly ? gateway?.status.providers[0] : undefined;
  const cloudMediaLocked = needsUnifiedCloudMediaUpgrade(gateway?.status.providers);
  const cloudUpgradeNeeded = cloudMediaLocked && !failed && !studio.guestPreview && !cloudGuestSubmit;
  const hostedPlanUpgrade = cloudWeb && !cloudGuestSubmit && !failed && !available.length
    && cloudProvider?.mediaEntitlement === 'not-included' && !hasFreeWalletMediaAccess(cloudProvider)
    ? upgradePlan(account)
    : undefined;
  const entitlementGate = hostedPlanUpgrade
    ? (
      <StudioFreeGateCard
        pageName="creative_studio"
        studioId={studio.destination.studio.id}
        modality="audio"
        planRestricted
      />
    )
    : null;
  const cloudEmptyCatalog = isCloudEmptyCatalog(gateway, compatible.length);
  const openSubscription = () => (openSubscriptionSettings ?? openAccountSettings ?? openModelSettings)();
  const accountProvider = gateway?.status.providers.find(provider => provider.id === 'account');
  const unconfiguredPreferred = Boolean(!cloudMediaLocked && gateway && preferred && !selected && preferredProvider && !preferredProvider.available);
  const accountNotIncluded = cloudUpgradeNeeded || (preferred?.provider === 'account'
    ? Boolean(
        preferredProvider?.available
        && preferredProvider.mediaEntitlement === 'not-included'
        && !preferredProvider.entitledModelIds?.includes(preferred.id),
      )
    : Boolean(!available.length && accountProvider?.available && accountProvider.mediaEntitlement === 'not-included'));
  const accountBalanceLow = !accountNotIncluded && (selected?.provider === 'account' || selected?.provider === 'opendesign') && selectedProvider?.hasBalance === false;
  const studioId = studio.destination.studio.id;
  const v2SoundCtx = { studio: 'motion' as const, workType: 'other' as const };
  const signInGateReportedRef = useRef(false);
  const signInGateEntryIdRef = useRef<string | null>(null);
  useEffect(() => {
    const showingAccountSignIn = Boolean(active && !studio.guestPreview && !cloudGuestSubmit && !hostedPlanUpgrade && unconfiguredPreferred && preferredProvider?.id === 'account');
    if (!showingAccountSignIn) {
      signInGateReportedRef.current = false;
      signInGateEntryIdRef.current = null;
      return;
    }
    if (signInGateReportedRef.current) return;
    signInGateReportedRef.current = true;
    const { entryId } = trackV2ElementViewedWithEntryId(
      {
        page: 'studio',
        scene: 'audio',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: normalizeHookId('studio_generate'),
        entry_id: tracking.newTrackingId(),
      },
      v2SoundCtx,
    );
    signInGateEntryIdRef.current = entryId ?? null;
    tracking.reportEntitlementGateView('creative_studio', 'studio_generate', { ...(studioId ? { studio_id: studioId } : {}), modality: 'audio' });
  }, [active, studio.guestPreview, cloudGuestSubmit, hostedPlanUpgrade, unconfiguredPreferred, preferredProvider?.id, studioId]);
  const guestModelGuideVisible = Boolean(active && cloudGuestSubmit && (failed || cloudEmptyCatalog || cloudMediaLocked));
  const guestModelGuideEntryIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!guestModelGuideVisible) {
      guestModelGuideEntryIdRef.current = null;
      return;
    }
    const { entryId } = trackV2ElementViewedWithEntryId(
      {
        page: 'studio',
        scene: 'audio',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: normalizeHookId('studio_generate'),
        entry_id: guestModelGuideEntryIdRef.current ?? tracking.newTrackingId(),
      },
      { ...v2SoundCtx, viewKey: 'sound_guest_model_guide' },
    );
    guestModelGuideEntryIdRef.current = entryId ?? null;
  }, [guestModelGuideVisible]);
  const previewModel = selected ?? (cloudMediaLocked && !studio.guestPreview ? undefined : preferred);
  const parameters = previewModel ? parameterDrafts[previewModel.id] ?? emptyParameters : emptyParameters;
  const currentSpeed = typeof parameters.values.speed === 'number'
    ? parameters.values.speed
    : typeof previewModel?.defaults?.speed === 'number'
      ? previewModel.defaults.speed
      : 1;
  const estimatedSeconds = effectiveTab === 'speech' ? estimateSpeechSeconds(draft.prompt, currentSpeed) : 0;
  const promptMaxLength = effectiveTab === 'sfx' ? 450 : 20000;
  const promptTooLong = draft.prompt.length > promptMaxLength;
  const promptReady = Boolean(draft.prompt.trim()) || !promptRequired;
  const referencesReady = draft.references.length >= minReferences && (maxReferences === 0 || draft.references.length <= maxReferences);
  const canSubmit = draftReady && !busy && (cloudGuestSubmit || !generation.blocked) && (!home || (promptReady && referencesReady && !promptTooLong)) && (cloudGuestSubmit || Boolean(selected && !accountNotIncluded && promptReady && referencesReady));

  const cjkLocale = locale === 'zh-CN' || locale === 'ja';
  const tags = tabId === 'sfx' ? SOUND_SFX_TAGS : SOUND_MUSIC_TAGS;
  const showStarterChips = effectiveTab === 'music' || effectiveTab === 'sfx' || effectiveTab === 'speech';

  const submit = async (autoRetry?: { submission?: ChatSubmission }, resumed = false): Promise<void> => {
    if (!draftReady || generation.blocked) return;
    if (!selected || accountNotIncluded || !promptReady || promptTooLong || !referencesReady || busy) return;
    const submission = autoRetry ? autoRetry.submission : generation.submission ?? captureChatSubmission();
    const started = beginGeneration(submission, Boolean(autoRetry));
    if (!started) return;
    const { isCurrent, ownerUnknown, waitForOwner, onRecovered, draftEpoch, finish } = started;
    // Keep sources for other audio tools without sending unsupported inputs.
    const references = home && maxReferences === 0 ? [] : draft.references;
    const studioContext = { studio: studio.destination.studio.id, scene: effectiveTab, model: selected.id, ...(activeCapability ? { capabilityId: activeCapability.id } : {}) };
    try {
      const parsed = requestParameters(parameters, selected, references.length > 0);
      const effectiveVoice = selected.mode === 'text-to-speech' && !parsed.voice
        ? resolveGenerationParameters(selected, parsed, references.length > 0).voice
          ?? (selected.generationOptions ?? generationOptions(selected))?.fields.find(f => f.key === 'voice')?.default
        : undefined;
      const baseParams = typeof effectiveVoice === 'string' && effectiveVoice.trim()
        ? { ...parsed, voice: effectiveVoice }
        : parsed;
      const effectiveCapabilityOptions = activeCapability
        ? resolveCapabilityOptions(activeCapability, capabilityOptions)
        : capabilityOptions;
      const submitParams = activeCapability
        ? buildCapabilityParameters(activeCapability, effectiveCapabilityOptions, baseParams)
        : baseParams;
      validateGenerationOptions(selected, resolveGenerationParameters(selected, submitParams, references.length > 0), references.length > 0);
      const submittedPrompt = activeCapability
        ? buildCapabilityPrompt(activeCapability.id, draft.prompt, effectiveCapabilityOptions, runtimeCapabilities) || activeCapability.title
        : draft.prompt;
      const result = await requestStudioGeneration(studio, {
        ...(submission ? { [generationSubmission]: submission } : {}),
        action: 'generate', draftEpoch,
        requestId: crypto.randomUUID(),
        modality: 'audio',
        prompt: submittedPrompt,
        model: selected.id,
        mode: selected.mode,
        parameters: submitParams,
        ...(activeCapability ? { capabilityId: activeCapability.id } : {}),
        ...(Object.keys(effectiveCapabilityOptions).length ? { capabilityOptions: effectiveCapabilityOptions } : {}),
        references: references.map(item => item.reference),
      });
      await waitForOwner();
      if (!isCurrent()) return;
      // Deliver even when hidden inside React <Activity> so mode switching never drops accepted jobs.
      const accepted = result.job.state !== 'failed' && result.job.state !== 'cancelled';
      const clearHomeMedia = Boolean(studio?.homeMediaControls && accepted);
      setDraft(current => applySubmittedDraft(
        current,
        draft,
        { model: selected.id, parameters: submitParams },
        clearHomeMedia,
        clearHomeMedia,
      ));
      if (studio?.homeMediaControls?.onJobs) onCreated(result.job, draft);
      else onCreated(result.job);
      tracking.reportAssetGenerationSubmit('audio', 'success', references.length, false, studioContext);
    } catch (error) {
      if (!isCurrent() && !ownerUnknown()) return;
      tracking.reportAssetGenerationSubmit('audio', 'failure', references.length, false, studioContext);
      if (autoRetry) throw error;
      const gate = handleMonetizationGateError(
        error,
        {
          pageName: 'creative_studio',
          studioId,
          modality: 'audio',
          provider: selected.provider,
          onRecovered: resumed ? undefined : onRecovered,
        },
        { openModal: mounted.current },
      );
      if (!gate && mounted.current) onError((error as Error).message);
    } finally {
      finish();
    }
  };
  submitRef.current = submit;
  const soundDraftKey = studio.draftKey ?? `sound/${effectiveTab}`;
  useGuestStudioAutoSubmit({
    draftKey: soundDraftKey, snapshot: JSON.stringify([draft, effectiveTab, modelId]),
    ready: Boolean(active && !generation.blocked && !cloudGuestSubmit && !cloudUpgradeNeeded && canSubmit && selected),
    modelId: selected?.id,
    onTrack: trackStudioResume('sound', { page: 'studio', scene: 'audio' }, v2SoundCtx),
    onSubmit: () => generation.resume(accountBalanceLow,
      () => openBalanceGate({ reason: 'insufficient_balance', pageName: 'creative_studio', studioId, modality: 'audio' }), resumed => submit(undefined, resumed)),
  });
  const { signInInFlightRef, runGuestSignIn } = useGuestStudioSignIn({
    active, isGuest: cloudGuestSubmit, draftKey: soundDraftKey, cloudWeb, mountedRef: mounted,
    setBusy, onError, errorMessage: t('Could not update account'),
  });

  const draftParametersForModel = (targetModel: Model | undefined, currentDraft: AssetDraft) => {
    if (!targetModel) return { parameters: undefined, chosenParameterKeys: [] as string[] };
    const targetDraft = parameterDrafts[targetModel.id];
    if (!targetDraft) {
      if (currentDraft.model === targetModel.id && currentDraft.parameters) {
        return {
          parameters: currentDraft.parameters,
          chosenParameterKeys: currentDraft.chosenParameterKeys ?? [],
        };
      }
      return { parameters: undefined, chosenParameterKeys: [] as string[] };
    }
    try {
      const parsed = requestParameters(targetDraft, targetModel, false);
      return {
        parameters: Object.keys(parsed).length ? parsed : undefined,
        chosenParameterKeys: chosenParameterKeys(requestParameters(targetDraft), targetModel),
      };
    } catch {
      if (currentDraft.model === targetModel.id && currentDraft.parameters) {
        return {
          parameters: currentDraft.parameters,
          chosenParameterKeys: currentDraft.chosenParameterKeys ?? [],
        };
      }
      return { parameters: undefined, chosenParameterKeys: [] as string[] };
    }
  };
  const chooseSoundModel = (nextModelId: string | null) => {
    const nextModel = compatible.find(item => item.id === nextModelId);
    setDraft(current => {
      const synced = draftParametersForModel(nextModel, current);
      return {
        ...current,
        model: nextModelId ?? undefined,
        chosenModel: nextModelId ?? undefined,
        parameters: synced.parameters,
        chosenParameterKeys: synced.chosenParameterKeys,
      };
    });
    studio.chooseModel(nextModelId);
  };

  const submitOrSignIn = async () => {
    if (!cloudGuestSubmit) return submit();
    if (signInInFlightRef.current || busy) return;
    const effectiveModel = selected ?? preferred;
    const synced = draftParametersForModel(effectiveModel, draft);
    const savedModelId = effectiveModel?.id ?? modelId ?? undefined;
    savePersistedStudioDraft(soundDraftKey, {
      ...draft,
      ...(savedModelId ? { model: savedModelId } : {}),
      parameters: synced.parameters,
      chosenParameterKeys: synced.chosenParameterKeys,
    });
    const hookId = 'studio_generate';
    const entryId = tracking.newTrackingId();
    const modality = 'audio';
    const workType = 'none';
    send('ui_click', { page_name: 'creative_studio', area: 'asset_create', element: 'sign_in', hook_id: hookId, entry_id: entryId, studio_id: studioId, modality });
    trackV2ElementClicked({ page: 'studio', area: 'composer', element: 'sign_in', hook_id: 'onboarding_signin', entry_id: entryId }, { studio: studioId, workType });
    await runGuestSignIn({
      draftKey: soundDraftKey,
      shouldArm: Boolean((modelId || preferred) && draft.prompt.trim() && !promptTooLong && referencesReady),
      armModelId: modelId ?? preferred?.id,
      hookId, entryId, studioId, modality, workType,
    });
  };

  const lastRandomSoundPromptRef = useRef<string | null>(null);
  const soundRandomInspirations = getStudioRandomInspirations(
    resolvePromptStarterStudio(effectiveTab === 'voice-clone' ? 'speech' : effectiveTab) ?? 'music',
    locale,
  );
  const handlePickRandomSoundStarter = () => {
    const picked = pickNextRandomInspiration(soundRandomInspirations, draft.prompt, lastRandomSoundPromptRef.current);
    if (!picked) return;
    lastRandomSoundPromptRef.current = picked;
    trackV2ElementClicked(
      {
        page: 'studio',
        scene: 'audio',
        area: 'prompt_starters',
        element: 'random_inspiration',
        option_value: sanitizeSnakeEnum(effectiveTab),
      },
      v2SoundCtx,
    );
    clearGuestStudioAutoSubmit(soundDraftKey);
    setDraft(current => ({ ...current, prompt: picked }));
    promptRef.current?.focus();
  };
  const handleParamChange = (model: Model, value: ParameterDraft) => {
    clearGuestStudioAutoSubmit(soundDraftKey);
    setParameterDrafts(current => ({ ...current, [model.id]: value }));
    try {
      const parsed = requestParameters(value, model, false);
      setDraft(current => ({ ...current, model: model.id, parameters: parsed, chosenParameterKeys: chosenParameterKeys(requestParameters(value), model) }));
    } catch {
      /* Retain incomplete parameters in the local editor until corrected. */
    }
  };

  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const settingsButton = modelProvidersEnabled ? (
    <Tooltip label={t('Model providers')}>
      <Button
        type="button"
        variant="plain"
        className="om-nav-item om-sound-reset-icon"
        aria-label={t('Model providers')}
        onClick={openModelSettings}
      >
        <RiSettings3Line size={14} />
      </Button>
    </Tooltip>
  ) : null;

  const providerHeading = (
    <div className="om-creation-row">
      <span className="om-eyebrow">{t('Provider')}</span>
      {settingsButton}
    </div>
  );

  const fallbackModelHeading = (
    <div className="om-creation-row">
      <span className="om-eyebrow">{t('Model')}</span>
      {settingsButton}
    </div>
  );

  const sourceControls = <>
    {maxReferences > 0 && (
      <section className="om-sound-block" aria-label={t('Source media')}>
        <span className="om-sound-field-label">{t('Source media')}</span>
        {draft.references.length > 0 && (
          <div className="om-scene-source-files">
            {draft.references.map(item => (
              <Button
                key={`${item.reference.assetId}/${item.reference.versionId}`}
                type="button"
                variant="plain"
                className="om-nav-item"
                aria-label={t('Remove reference: {name}', { name: item.name })}
                onClick={() => setDraft(current => ({
                  ...current,
                  references: current.references.filter(ref => ref !== item),
                }))}
              >
                <RemixIcon name="music-2-line" size={15} />
                <span>{item.name}</span>
                <RemixIcon name="close-line" size={14} />
              </Button>
            ))}
          </div>
        )}
        {draft.references.length < maxReferences && (
          <div className="om-source-actions">
            {onPickReference && (
              <Button size="sm" type="button" variant="ghost" className="om-button h-auto" onClick={onPickReference}>
                <RemixIcon name="folder-open-line" size={16} />
                <span>{t('Choose an asset')}</span>
              </Button>
            )}
            {onUploadReference && (
              <Button type="button" variant="plain" className="om-nav-item" onClick={onUploadReference}>
                <RemixIcon name="upload-2-line" size={15} />
                <span>{t('Upload audio or video')}</span>
              </Button>
            )}
          </div>
        )}
      </section>
    )}

    {capabilityControls.length > 0 && (
      <section className="om-sound-block om-relight-controls" aria-label={t(activeCapability?.title ?? 'Options')}>
        {capabilityControls.map(control => (
          <div className="om-relight-field" key={control.key}>
            <span className="om-sound-field-label">{t(control.label)}</span>
            <Select
              label={t(control.label)}
              value={capabilityOptions[control.key] ?? defaultCapabilityControlChoice(control).value}
              options={control.choices.map(choice => ({ value: choice.value, label: t(choice.label) }))}
              onCommit={value => setDraft(current => withCapabilityChoice(current, control.key, value))}
            />
          </div>
        ))}
      </section>
    )}
  </>;
  const promptMeta = (
    <SoundPromptMeta home={Boolean(home)} effectiveTab={effectiveTab} estimatedSeconds={estimatedSeconds}
      promptLength={draft.prompt.length} promptMaxLength={promptMaxLength} busy={busy}
      onInspire={handlePickRandomSoundStarter} onClear={() => {
        setDraft(current => ({ ...current, prompt: '' }));
        promptRef.current?.focus();
      }} />
  );
  const starters = !home && showStarterChips && (
    <div className="om-sound-prompt-tools">
      {effectiveTab === 'speech' ? (
        <div className="om-sound-tag-rail" role="group" aria-label={t('Script starters')}>
          {SOUND_SPEECH_SCRIPTS.map(item => {
            const localizedScript = t(item.script);
            return (
              <Button
                type="button"
                variant="plain"
                key={item.id}
                className="om-sound-tag"
                disabled={busy}
                onClick={() => {
                  trackV2ElementClicked(
                    {
                      page: 'studio',
                      scene: 'audio',
                      area: 'prompt_starters',
                      element: 'starter_prompt',
                      option_value: sanitizeSnakeEnum(item.id),
                    },
                    v2SoundCtx,
                  );
                  setDraft(current => ({ ...current, prompt: localizedScript }));
                  promptRef.current?.focus();
                }}
              >
                <RemixIcon name="add-line" size={12} />
                <span>{t(item.title)}</span>
              </Button>
            );
          })}
        </div>
      ) : (
        <div className="om-sound-tag-rail" role="group" aria-label={t(tabId === 'sfx' ? 'Sound cue tags' : 'Style & mood tags')}>
          {tags.map(tag => {
            const phrase = t(tag.phrase);
            const pressed = hasPromptTag(draft.prompt, phrase);
            return (
              <Button
                type="button"
                variant="plain"
                key={tag.id}
                className="om-sound-tag"
                aria-pressed={pressed}
                disabled={busy}
                onClick={() => {
                  trackV2ElementClicked(
                    {
                      page: 'studio',
                      scene: 'audio',
                      area: 'prompt_starters',
                      element: 'starter_prompt',
                      option_value: sanitizeSnakeEnum(tag.id),
                    },
                    v2SoundCtx,
                  );
                  setDraft(current => ({ ...current, prompt: togglePromptTag(current.prompt, phrase, cjkLocale) }));
                  promptRef.current?.focus();
                }}
              >
                <RemixIcon name={pressed ? 'check-line' : 'add-line'} size={12} />
                <span>{t(tag.label)}</span>
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );
  const primary = <>
    {previewModel && effectiveTab !== 'stems' && (
      <SoundParameters
        key={`primary:${previewModel.id}`}
        tabId={tabId}
        model={previewModel}
        draft={parameters}
        disabled={busy}
        voicePreview={voicePreview}
        onChange={value => handleParamChange(previewModel, value)}
      />
    )}
  </>;
  const advanced = <>
    {previewModel && (
      <SoundAdvancedParameters
        key={`advanced:${previewModel.id}`}
        model={previewModel}
        draft={parameters}
        disabled={busy}
        onChange={value => handleParamChange(previewModel, value)}
      />
    )}
  </>;
  const hasPicker = (!cloudGuestSubmit || (home && studio.guestPreview)) && gateway && !failed && compatible.length > 0;
  const modelPicker = <>
    {studio.guestPreview && !home ? (
      <GenerationModelPickers
        models={compatible}
        providers={gateway?.status.providers}
        preferred={preferred}
        modelHeading={fallbackModelHeading}
        disabled={!compatible.length}
        guestLocked={cloudGuestSubmit}
        onLockedModelClick={() => {
          const entryId = tracking.newTrackingId();
          trackV2ElementClicked(
            {
              page: 'studio',
              scene: 'audio',
              area: 'entitlement_gate',
              element: cloudGuestSubmit ? 'sign_in' : 'upgrade',
              hook_id: 'model_switcher_gate',
              entry_id: entryId,
            },
            v2SoundCtx,
          );
          openModelPickerPricing({
            locale,
            entryId,
            studioId,
            modality: 'audio',
            account,
          });
        }}
        onChoose={chooseSoundModel}
      />
    ) : hasPicker && (!home || active) ? (
      <CreationModelPicker
        layout={home ? 'dock' : 'default'}
        imageDock={home && {
          compact: true,
          open: settingsOpen,
          onOpenChange: setSettingsOpen,
          preview: studio.guestPreview,
          autoSelected: false,
          summary: previewModel ? soundParameterSummary(previewModel, parameters, customVoiceIdEnabled, t) : [],
          panel: (
            <div className="om-sa-mode-menu" data-home-sound-settings="">
              <div className="om-sa-mode-menu-head"><span className="om-sa-popover-label">{t('Generation parameters')}</span></div>
              {primary}
              {advanced}
            </div>
          ),
        }}
        active={active}
        hideProvider={Boolean(home && unifiedCloudOnly)}
        models={compatible}
        providers={gateway.status.providers}
        selected={preferred}
        account={account}
        providerHeading={providerHeading}
        modelHeading={<span className="om-eyebrow">{t('Model')}</span>}
        suppressCampaign
        disabled={busy}
        onChoose={chooseSoundModel}
        onLockedModelClick={() => {
          const entryId = tracking.newTrackingId();
          trackV2ElementClicked(
            {
              page: 'studio',
              scene: 'audio',
              area: 'entitlement_gate',
              element: 'upgrade',
              hook_id: 'model_switcher_gate',
              entry_id: entryId,
            },
            v2SoundCtx,
          );
          openModelPickerPricing({ locale, entryId, studioId, modality: 'audio', account });
        }}
        onManageProviders={modelProvidersEnabled ? openModelSettings : undefined}
        onConfigureProvider={providerId => providerId === 'account'
          ? (openAccountSettings ?? openModelSettings)()
          : openProviderSettings ? openProviderSettings(providerId) : openModelSettings()}
      />
    ) : (
      <>
        {!home && !hostedPlanUpgrade && fallbackModelHeading}
        {cloudGuestSubmit && (failed || cloudEmptyCatalog || cloudMediaLocked) ? (
          <div className="om-creation-setup" role="status" data-guest-model-guide="true">
            <RemixIcon name="lock-line" size={18} />
            <p className="om-muted">{t('Sign in with OpenDesign to continue.')}</p>
            <Button
              type="button"
              variant="ghost"
              className="om-button h-auto"
              onClick={() => {
                const entryId = guestModelGuideEntryIdRef.current ?? tracking.newTrackingId();
                trackV2ElementClicked(
                  {
                    page: 'studio',
                    scene: 'audio',
                    area: 'entitlement_gate',
                    element: 'sign_in',
                    hook_id: normalizeHookId('studio_generate'),
                    entry_id: entryId,
                  },
                  v2SoundCtx,
                );
                openEntitlementModal({ mode: 'guest', hookId: 'studio_generate', entryId }, { signInClickReported: true });
              }}
            >
              {t('Sign in with OpenDesign')}
            </Button>
          </div>
        ) : failed ? (
          <Button type="button" variant="ghost" className="om-button h-auto" onClick={retry}>
            <RemixIcon name="refresh-line" size={16} />
            {t('Retry loading models')}
          </Button>
        ) : !gateway ? (
          <Skeleton className="om-asset-model-skeleton" />
        ) : hostedPlanUpgrade ? null : cloudEmptyCatalog ? (
          <CloudEmptyModelsNotice
            consoleUrl={gateway.status.consoleUrl}
            onOpenSubscription={openSubscription}
          />
        ) : unifiedCloudOnly ? (
          <div className="om-creation-setup" role="status">
            <RemixIcon name="information-line" size={18} />
            <p className="om-muted">{t('No models available')}</p>
            {modelProvidersEnabled && (
              <Button
                type="button"
                variant="ghost"
                className="om-button h-auto"
                onClick={openModelSettings}
              >
                {t('Model settings')}
              </Button>
            )}
          </div>
        ) : accountNotIncluded ? null : (
          <div className="om-creation-setup">
            <RemixIcon name="plug-line" size={18} />
            <p className="om-muted">
              {t(tabId === 'sfx'
                ? 'Configure a sound-effects provider such as fal.'
                : 'Configure a provider or sign in to use media models.')}
            </p>
            {modelProvidersEnabled && (
              <Button
                type="button"
                variant="ghost"
                className="om-button h-auto"
                onClick={() => tabId === 'sfx' && openProviderSettings ? openProviderSettings('fal') : openModelSettings()}
              >
                {tabId === 'sfx' ? t('Configure {provider}', { provider: 'fal' }) : t('Model providers')}
              </Button>
            )}
          </div>
        )}
      </>
    )}
  </>;
  const notices = <>
    {!studio.guestPreview && !cloudGuestSubmit && !hostedPlanUpgrade && unconfiguredPreferred && (
      <div className="om-creation-setup" role="status">
        <RemixIcon name="plug-line" size={18} />
        <p className="om-muted">
          {t('{provider} needs setup before generating.', { provider: preferredProvider!.label ?? preferredProvider!.id })}
        </p>
        <Button
          type="button"
          variant="ghost"
          className="om-button h-auto"
          onClick={() => {
            if (preferredProvider!.id === 'account') {
              const entryId = signInGateEntryIdRef.current ?? tracking.newTrackingId();
              setPendingAttribution('sign_in', 'studio_generate', entryId, { studioId, modality: 'audio' });
              trackV2ElementClicked(
                {
                  page: 'studio',
                  scene: 'audio',
                  area: 'entitlement_gate',
                  element: 'sign_in',
                  hook_id: normalizeHookId('studio_generate'),
                  entry_id: entryId,
                },
                v2SoundCtx,
              );
              send('ui_click', {
                page_name: 'creative_studio',
                area: 'asset_create',
                element: 'start_sign_in',
                hook_id: 'studio_generate',
                entry_id: entryId,
                studio_id: studioId,
                modality: 'audio',
              });
              (openAccountSettings ?? openModelSettings)();
            } else if (openProviderSettings) {
              trackV2ElementClicked(
                {
                  page: 'studio',
                  scene: 'audio',
                  area: 'media_generator',
                  element: 'connect_provider',
                  option_value: sanitizeSnakeEnum(preferredProvider!.id),
                },
                v2SoundCtx,
              );
              openProviderSettings(preferredProvider!.id);
            } else {
              trackV2ElementClicked(
                {
                  page: 'studio',
                  scene: 'audio',
                  area: 'media_generator',
                  element: 'connect_provider',
                  option_value: sanitizeSnakeEnum(preferredProvider!.id),
                },
                v2SoundCtx,
              );
              openModelSettings();
            }
          }}
        >
          {preferredProvider!.id === 'account'
            ? t('Sign in with OpenDesign')
            : t('Configure {provider}', { provider: preferredProvider!.label ?? preferredProvider!.id })}
        </Button>
      </div>
    )}

    {!studio.guestPreview && !cloudGuestSubmit && !hostedPlanUpgrade && !cloudMediaLocked && gateway && !available.length && compatible.length > 0 && !unconfiguredPreferred && (
      modelProvidersEnabled ? (
        <Button type="button" variant="ghost" className="om-button h-auto" onClick={openModelSettings}>
          {t('Configure a provider or sign in to use media models.')}
        </Button>
      ) : (
        <p className="om-muted" role="status">{t('Configure a provider or sign in to use media models.')}</p>
      )
    )}

    {!studio.guestPreview && accountBalanceLow && (
      <div className="om-creation-setup" role="status" data-balance-warning="true">
        <RemixIcon name="bank-card-line" size={18} />
        <p className="om-muted">{t('Your OpenDesign balance is too low for this request. Top up in OpenDesign Console, then try again.')}</p>
        <Button
          type="button"
          variant="ghost"
          className="om-button h-auto"
          onClick={() => {
            trackV2ElementClicked(
              {
                page: 'studio',
                scene: 'audio',
                area: 'entitlement_gate',
                element: 'recharge',
                hook_id: 'insufficient_balance_gate',
              },
              v2SoundCtx,
            );
            openSubscription();
          }}
        >
          {t('Top up balance')}
        </Button>
      </div>
    )}

    {!studio.guestPreview && !hostedPlanUpgrade && gateway && modelId && !selected && !unconfiguredPreferred && !cloudEmptyCatalog && !cloudMediaLocked && (
      <p className="om-muted" role="status">
        <strong>{gateway.models.find(model => model.id === modelId)?.label ?? modelId} · </strong>
        {t('This task’s model is unavailable. Choose a model to continue.')}
      </p>
    )}
  </>;

  const updatePrompt = (prompt: string) => {
    clearGuestStudioAutoSubmit(soundDraftKey);
    setDraft(current => ({ ...current, prompt }));
  };
  const promptInput = {
    id: promptId,
    maxLength: home ? promptMaxLength : 20000,
    'aria-label': t('Asset prompt'),
    placeholder: t(INPUT_PLACEHOLDER[effectiveTab]),
    value: draft.prompt,
    onChange: event => updatePrompt(event.target.value),
    onKeyDown: event => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && canSubmit) {
        event.preventDefault();
        void submitOrSignIn();
      }
    },
  } satisfies ComponentProps<'textarea'>;

  if (home) {
    return (
      <aside className="om-asset-composer om-image-dock-composer" data-active={active} data-mode="direct"
        data-layout="dock" data-form-surface="subtle" aria-label={t('Audio generator')}>
        {sourceControls}
        {!hasPicker && modelPicker}
        {notices}
        {active && !cloudGuestSubmit && generation.retryAccount && <GenerationAccountRetry refresh={generation.retryAccount} />}
        {entitlementGate}
        <DockableModeComposer home scrollRef={home.scrollRef} templateRevision={0}
          preview={draft.prompt.trim() || promptInput.placeholder}
          focusEditor={() => promptRef.current?.focus({ preventScroll: true })}>
          <HomePromptInput>
            <div className="om-image-dock-card">
              <div className="om-dock-body">
                <div className="om-dock-prompt-row">
                  <HomeMediaPrompt ref={promptRef} {...promptInput} {...trackedDraftField} className="om-media-prompt om-dock-prompt-input" rows={2}
                    active={active} examples={showStarterChips ? soundRandomInspirations : []} onFill={updatePrompt} />
                </div>
                <div className="om-dock-bottom-bar">
                  <div className="om-dock-controls-row">
                    {home.mode}
                    {hasPicker && <div className="om-creation-model om-dock-model-slot">{modelPicker}</div>}
                    {home.feature}
                    {showStarterChips && promptMeta}
                  </div>
                  <div className="om-dock-actions">
                    <HomeSendButton label={t(SUBMIT_LABEL[effectiveTab])} loading={busy}
                      disabled={!canSubmit} onClick={() => void submitOrSignIn()} />
                  </div>
                </div>
              </div>
            </div>
          </HomePromptInput>
        </DockableModeComposer>
      </aside>
    );
  }

  return (
    <aside
      className="om-asset-composer om-creation-surface om-sound-composer"
      data-active={active}
      data-scene={effectiveTab}
      aria-label={t('Audio generator')}
    >
      <div className="om-sound-composer-scroll">
        {sourceControls}
        <section className="om-sound-block om-sound-prompt-block">
          <div className="om-sound-prompt-header">
            <label className="om-sound-field-label" htmlFor={promptId}>
              {t(INPUT_LABEL[effectiveTab])}
            </label>
            {promptMeta}
          </div>
          <textarea ref={promptRef} {...promptInput} {...trackedDraftField} className="om-sound-textarea" />
          {starters}
        </section>
        {primary}
        <section className="om-sound-block om-sound-model-block">
          <div className="om-creation-model">{modelPicker}</div>
          {notices}
        </section>
        {advanced}
      </div>

      <div className="om-creation-submit om-sound-submit">
        {active && !cloudGuestSubmit && generation.retryAccount && <GenerationAccountRetry refresh={generation.retryAccount} />}
        {entitlementGate}
        <Button
          type="button"
          variant="plain"
          className="om-button om-creation-submit-button"
          data-primary
          disabled={!canSubmit}
          onClick={() => void submitOrSignIn()}
        >
          {busy ? <RiLoader4Line size={17} className={busy ? 'om-busy-icon' : undefined} /> : <RiSparklingFill size={17} className={busy ? 'om-busy-icon' : undefined} />}
          <span>{t(SUBMIT_LABEL[effectiveTab])}</span>
          {!busy && <kbd className="om-sound-kbd" aria-hidden="true">⌘↵</kbd>}
        </Button>
      </div>
    </aside>
  );
}
