import { useGenerationSubmit } from './useStudioDraftBoundary';
import { GenerationAccountRetry } from './GenerationAccountRetry';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { CloudEmptyModelsNotice, isCloudEmptyCatalog, isUnifiedCloudGateway } from './ProviderSetupNotice';
import { upgradePlan } from './AccountSettings';
import { openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import { clearGuestStudioAutoSubmit, savePersistedStudioDraft } from './authRecoveryStore';
import { useStudioGeneration, trackStudioResume, useGuestStudioAutoSubmit, useGuestStudioSignIn } from './useGuestStudioSignIn';
import { StudioFreeGateCard } from './monetization/StudioFreeGateCard';
import { needsUnifiedCloudMediaUpgrade } from './imageMenuModels';
import { getStudioRandomInspirations, pickNextRandomInspiration, resolvePromptStarterStudio } from '../super-agent/studioPromptStarters';
import { Button } from 'open-design-ui/button';
import { useEffect, useId, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import {
  buildCapabilityParameters,
  buildCapabilityPrompt,
  capabilitySupportsModel,
  defaultCapabilities,
  defaultCapabilityControlChoice,
  findCapability,
  resolveCapabilityOptions,
} from '../../../shared/capability-registry';
import { hasFreeWalletMediaAccess, isModelRunnableOnProvider, type GenerationJob, type Model } from '../../../shared/gateway';
import { generationOptions, resolveGenerationParameters, validateGenerationOptions } from '../../../shared/generation-options';
import { Select } from '../components/ui/Select';
import { Skeleton } from '../components/ui/Skeleton';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { chosenParameterKeys, withCapabilityChoice } from './studioDraftChoices';
import type { AssetDraft } from './AssetComposer';
import { assetRequest } from './assetClient';
import { findPreferredTemplateModel } from './creationModels';
import { supportsScene } from './creativeStudios';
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
import { SoundAdvancedParameters, SoundParameters } from './SoundParameters';
import {
  SOUND_MUSIC_TAGS,
  SOUND_SFX_TAGS,
  SOUND_SPEECH_SCRIPTS,
  estimateSpeechSeconds,
  hasPromptTag,
  togglePromptTag,
} from './soundPresets';
import { isSfxModel, type SoundLiveTabId, type SoundTabId } from './soundTabs';
import type { VoicePreviewController } from './voicePreviews';
import { useWorkspaceChrome } from './WorkspaceFrame';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { RiAddLine, RiBankCardLine, RiCheckLine, RiCloseLine, RiFolderOpenLine, RiInformationLine, RiLoader4Line, RiLockLine, RiMusic2Line, RiPlugLine, RiRefreshLine, RiSettings3Line, RiSparklingFill, RiSparklingLine, RiUpload2Line } from 'open-design-ui/icons';

export function resolveSoundModels(studio: StudioCreation, tabId: SoundLiveTabId, templateModelId?: string) {
  const gateway = studio.catalog.catalog;
  const scene = studio.destination.scene;
  const modelId = studio.destination.model;
  const allForScene = gateway?.models.filter(model => model.modality === 'audio' && supportsScene(model, scene)) ?? [];

  // Keep dedicated SFX endpoints out of Music and never silently fall back SFX to Music generators.
  const compatible = tabId === 'sfx'
    ? allForScene.filter(model => isSfxModel(model) || model.id === modelId)
    : tabId === 'music'
      ? allForScene.filter(model => !isSfxModel(model) || model.id === modelId)
      : allForScene;

  const providers = gateway?.status.providers ?? [];
  const available = compatible.filter(model => isModelRunnableOnProvider(model, providers));
  const preferred = modelId
    ? compatible.find(model => model.id === modelId)
    : findPreferredTemplateModel(available, templateModelId, scene, providers)
      ?? available.find(model => model.id === gateway?.status.routes.audio) ?? available[0]
      ?? findPreferredTemplateModel(compatible, templateModelId, scene, providers) ?? compatible[0];
  const selected = available.find(model => model.id === preferred?.id);
  const selectedProvider = selected ? gateway?.status.providers.find(provider => provider.id === selected.provider) : undefined;
  const preferredProvider = preferred ? gateway?.status.providers.find(provider => provider.id === preferred.provider) : undefined;
  return { gateway, compatible, available, preferred, selected, selectedProvider, preferredProvider };
}

const INPUT_LABEL: Record<SoundTabId, string> = {
  music: 'Prompt',
  sfx: 'Sound cue',
  speech: 'Script',
  'voice-clone': 'Script',
  'voice-changer': 'Notes (optional)',
  dubbing: 'Notes (optional)',
  stems: 'Notes (optional)',
};

const INPUT_PLACEHOLDER: Record<SoundTabId, string> = {
  music: 'Mood, instruments, tempo, or scene…',
  sfx: 'Whoosh, UI click, impact, or ambience…',
  speech: 'Write or paste narration…',
  'voice-clone': 'Write or paste the lines to speak in the cloned voice…',
  'voice-changer': 'Optional style or pacing notes…',
  dubbing: 'Optional glossary, speaker notes, or translation hints…',
  stems: 'Optional stem or denoise notes…',
};

const SUBMIT_LABEL: Record<SoundTabId, string> = {
  music: 'Generate music',
  sfx: 'Generate sound effect',
  speech: 'Generate speech',
  'voice-clone': 'Generate cloned speech',
  'voice-changer': 'Convert voice',
  dubbing: 'Generate dubbed track',
  stems: 'Separate stems',
};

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
  onCreated: (job: GenerationJob) => void;
  onError: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const customVoiceIdEnabled = useCloudFeatureEnabled('customVoiceId');
  const { openModelSettings, openProviderSettings, openAccountSettings, openSubscriptionSettings } = useWorkspaceChrome();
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
  const { busy, setBusy, mounted, submitRef, beginGeneration } = useGenerationSubmit();

  const cloudWeb = useCloudWebMode();
  const knownCloudGuest = useIsKnownCloudGuest();
  const generation = useStudioGeneration(cloudWeb, 'audio');
  const { account } = generation;
  const cloudGuestSubmit = cloudWeb && (knownCloudGuest || studio.guestPreview || generation.account?.state === 'signed-out');
  const unifiedCloudOnly = isUnifiedCloudGateway(gateway?.status.providers);
  const cloudProvider = unifiedCloudOnly ? gateway?.status.providers[0] : undefined;
  const cloudMediaLocked = needsUnifiedCloudMediaUpgrade(gateway?.status.providers);
  const cloudUpgradeNeeded = cloudMediaLocked && !failed && !studio.guestPreview && !cloudGuestSubmit;
  const hostedPlanUpgrade = cloudWeb && cloudProvider && !selected && !cloudMediaLocked && !hasFreeWalletMediaAccess(cloudProvider) && cloudProvider.mediaEntitlement !== 'included'
    ? upgradePlan(account)
    : undefined;
  const entitlementGate = hostedPlanUpgrade
    ? (
      <StudioFreeGateCard
        pageName="creative_studio"
        studioId={studio.destination.studio.id}
        modality="audio"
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
  const canSubmit = !busy && (cloudGuestSubmit || Boolean(selected && !accountNotIncluded && promptReady && referencesReady));

  const cjkLocale = locale === 'zh-CN' || locale === 'ja';
  const tags = tabId === 'sfx' ? SOUND_SFX_TAGS : SOUND_MUSIC_TAGS;
  const showStarterChips = effectiveTab === 'music' || effectiveTab === 'sfx' || effectiveTab === 'speech';

  const submit = async (autoRetry = false, resumed = false) => {
    if (generation.blocked) return;
    if (!selected || accountNotIncluded || !promptReady || promptTooLong || !referencesReady || busy) return;
    const { isCurrent, onRecovered, draftEpoch } = beginGeneration();
    const studioContext = { studio: studio.destination.studio.id, scene: effectiveTab, model: selected.id, ...(activeCapability ? { capabilityId: activeCapability.id } : {}) };
    try {
      const parsed = requestParameters(parameters, selected, draft.references.length > 0);
      const effectiveVoice = selected.mode === 'text-to-speech' && !parsed.voice
        ? resolveGenerationParameters(selected, parsed, draft.references.length > 0).voice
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
      validateGenerationOptions(selected, resolveGenerationParameters(selected, submitParams, draft.references.length > 0), draft.references.length > 0);
      const submittedPrompt = activeCapability
        ? buildCapabilityPrompt(activeCapability.id, draft.prompt, effectiveCapabilityOptions, runtimeCapabilities) || activeCapability.title
        : draft.prompt;
      const result = await assetRequest<{ job: GenerationJob }>({
        action: 'generate', draftEpoch,
        requestId: crypto.randomUUID(),
        modality: 'audio',
        prompt: submittedPrompt,
        model: selected.id,
        mode: selected.mode,
        parameters: submitParams,
        ...(activeCapability ? { capabilityId: activeCapability.id } : {}),
        ...(Object.keys(effectiveCapabilityOptions).length ? { capabilityOptions: effectiveCapabilityOptions } : {}),
        references: draft.references.map(item => item.reference),
      }, ...generation.args);
      if (!isCurrent()) return;
      setDraft(current => current === draft ? { ...current, model: selected.id, parameters: submitParams } : current);
      onCreated(result.job);
      tracking.reportAssetGenerationSubmit('audio', 'success', draft.references.length, false, studioContext);
    } catch (error) {
      if (!isCurrent()) return;
      tracking.reportAssetGenerationSubmit('audio', 'failure', draft.references.length, false, studioContext);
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
      );
      if (!gate) onError((error as Error).message);
    } finally {
      if (isCurrent()) setBusy(false);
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
      () => openBalanceGate({ reason: 'insufficient_balance', pageName: 'creative_studio', studioId, modality: 'audio' }), submit),
  });
  const { signInInFlightRef, runGuestSignIn } = useGuestStudioSignIn({
    active, isGuest: cloudGuestSubmit, draftKey: soundDraftKey, cloudWeb, mountedRef: mounted,
    setBusy, onError, errorMessage: t('Could not update account'),
  });

  const submitOrSignIn = async () => {
    if (!cloudGuestSubmit) return submit();
    if (signInInFlightRef.current || busy) return;
    savePersistedStudioDraft(soundDraftKey, draft);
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

  return (
    <aside
      className="om-asset-composer om-creation-surface om-sound-composer"
      data-active={active}
      data-scene={effectiveTab}
      aria-label={t('Audio generator')}
    >
      <div className="om-sound-composer-scroll">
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
                    <RiMusic2Line size={15} />
                    <span>{item.name}</span>
                    <RiCloseLine size={14} />
                  </Button>
                ))}
              </div>
            )}
            {draft.references.length < maxReferences && (
              <div className="om-source-actions">
                {onPickReference && (
                  <Button size="sm" type="button" variant="ghost" className="om-button h-auto" onClick={onPickReference}>
                    <RiFolderOpenLine size={16} />
                    <span>{t('Choose an asset')}</span>
                  </Button>
                )}
                {onUploadReference && (
                  <Button type="button" variant="plain" className="om-nav-item" onClick={onUploadReference}>
                    <RiUpload2Line size={15} />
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

        <section className="om-sound-block om-sound-prompt-block">
          <div className="om-sound-prompt-header">
            <label className="om-sound-field-label" htmlFor={promptId}>
              {t(INPUT_LABEL[effectiveTab])}
            </label>
            <div className="om-sound-prompt-meta">
              <Button
                type="button"
                variant="plain"
                className="om-nav-item"
                onClick={handlePickRandomSoundStarter}
              >
                <RiSparklingLine size={14} />
                <span>{t('Random inspiration')}</span>
              </Button>
              {effectiveTab === 'speech' && estimatedSeconds > 0 && (
                <span className="om-badge om-sound-estimate" title={t('Estimated speaking duration')}>
                  ~{estimatedSeconds}s
                </span>
              )}
              {(effectiveTab === 'sfx' ? draft.prompt.length >= 300 : draft.prompt.length >= 1000) && (
                <span className="om-eyebrow om-sound-char-count">{draft.prompt.length.toLocaleString()} / {effectiveTab === 'sfx' ? '450' : '20k'}</span>
              )}
              {draft.prompt.length > 0 && (
                <Button
                  type="button"
                  variant="plain"
                  className="om-nav-item om-sound-clear-btn"
                  disabled={busy}
                  onClick={() => {
                    setDraft(current => ({ ...current, prompt: '' }));
                    promptRef.current?.focus();
                  }}
                >
                  {t('Clear')}
                </Button>
              )}
            </div>
          </div>

          <textarea
            ref={promptRef}
            id={promptId}
            className="om-sound-textarea"
            maxLength={20000}
            aria-label={t('Asset prompt')}
            placeholder={t(INPUT_PLACEHOLDER[effectiveTab])}
            value={draft.prompt}
            onChange={event => {
              clearGuestStudioAutoSubmit(soundDraftKey);
              setDraft(current => ({ ...current, prompt: event.target.value }));
            }}
            onKeyDown={event => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && canSubmit) {
                event.preventDefault();
                void submitOrSignIn();
              }
            }}
          />

          {showStarterChips && (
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
                      <RiAddLine size={12} />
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
                      {pressed ? <RiCheckLine size={12} /> : <RiAddLine size={12} />}
                      <span>{t(tag.label)}</span>
                    </Button>
                  );
                })}
              </div>
            )}
          </div>
          )}
        </section>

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

        <section className="om-sound-block om-sound-model-block">
          <div className="om-creation-model">
            {studio.guestPreview ? (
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
                onChoose={studio.chooseModel}
              />
            ) : !cloudGuestSubmit && gateway && !failed && compatible.length > 0 ? (
              <CreationModelPicker
                models={compatible}
                providers={gateway.status.providers}
                selected={preferred}
                account={generation.account}
                providerHeading={providerHeading}
                modelHeading={<span className="om-eyebrow">{t('Model')}</span>}
                disabled={busy}
                onChoose={model => {
                  setDraft(current => ({ ...current, chosenModel: model, chosenParameterKeys: [] }));
                  studio.chooseModel(model);
                }}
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
                  openModelPickerPricing({
                    locale,
                    entryId,
                    studioId,
                    modality: 'audio',
                    account,
                  });
                }}
                onManageProviders={modelProvidersEnabled ? openModelSettings : undefined}
                onConfigureProvider={providerId => providerId === 'account'
                  ? (openAccountSettings ?? openModelSettings)()
                  : openProviderSettings ? openProviderSettings(providerId) : openModelSettings()}
              />
            ) : (
              <>
                {!(cloudEmptyCatalog && hostedPlanUpgrade) && fallbackModelHeading}
                {cloudGuestSubmit && (failed || cloudEmptyCatalog || cloudMediaLocked) ? (
                  <div className="om-creation-setup" role="status" data-guest-model-guide="true">
                    <RiLockLine size={18} />
                    <p className="om-muted">{t('Sign in with OpenDesign to continue.')}</p>
                    <Button size="sm"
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
                  <Button size="sm" type="button" variant="ghost" className="om-button h-auto" onClick={retry}>
                    <RiRefreshLine size={16} />
                    {t('Retry loading models')}
                  </Button>
                ) : !gateway ? (
                  <Skeleton className="om-asset-model-skeleton" />
                ) : cloudEmptyCatalog ? (
                  hostedPlanUpgrade ? null : (
                    <CloudEmptyModelsNotice
                      consoleUrl={gateway.status.consoleUrl}
                      onOpenSubscription={openSubscription}
                    />
                  )
                ) : unifiedCloudOnly ? (
                  <div className="om-creation-setup" role="status">
                    <RiInformationLine size={18} />
                    <p className="om-muted">{t('No models available')}</p>
                    {modelProvidersEnabled && (
                      <Button size="sm"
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
                    <RiPlugLine size={18} />
                    <p className="om-muted">
                      {t(tabId === 'sfx'
                        ? 'Configure a sound-effects provider such as fal.'
                        : 'Configure a provider or sign in to use media models.')}
                    </p>
                    {modelProvidersEnabled && (
                      <Button size="sm"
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
          </div>

          {!studio.guestPreview && !cloudGuestSubmit && !hostedPlanUpgrade && unconfiguredPreferred && (
            <div className="om-creation-setup" role="status">
              <RiPlugLine size={18} />
              <p className="om-muted">
                {t('{provider} needs setup before generating.', { provider: preferredProvider!.label ?? preferredProvider!.id })}
              </p>
              <Button size="sm"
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
              <Button size="sm" type="button" variant="ghost" className="om-button h-auto" onClick={openModelSettings}>
                {t('Configure a provider or sign in to use media models.')}
              </Button>
            ) : (
              <p className="om-muted" role="status">{t('Configure a provider or sign in to use media models.')}</p>
            )
          )}

          {!studio.guestPreview && accountBalanceLow && (
            <div className="om-creation-setup" role="status" data-balance-warning="true">
              <RiBankCardLine size={18} />
              <p className="om-muted">{t('Your OpenDesign balance is too low for this request. Top up in OpenDesign Console, then try again.')}</p>
              <Button size="sm"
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

          {!studio.guestPreview && gateway && modelId && !selected && !unconfiguredPreferred && !cloudEmptyCatalog && !cloudMediaLocked && (
            <p className="om-muted" role="status">
              <strong>{gateway.models.find(model => model.id === modelId)?.label ?? modelId} · </strong>
              {t('This task’s model is unavailable. Choose a model to continue.')}
            </p>
          )}
        </section>

        {previewModel && (
          <SoundAdvancedParameters
            key={`advanced:${previewModel.id}`}
            model={previewModel}
            draft={parameters}
            disabled={busy}
            onChange={value => handleParamChange(previewModel, value)}
          />
        )}
      </div>

      <div className="om-creation-submit om-sound-submit">
        {active && !cloudGuestSubmit && generation.retryAccount && <GenerationAccountRetry refresh={generation.retryAccount} />}
        {!accountNotIncluded && entitlementGate}
        <Button
          type="button"
          variant="plain"
          className="om-button om-creation-submit-button"
          data-primary
          disabled={!canSubmit || (!cloudGuestSubmit && generation.blocked)}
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
