import { useCallback, useMemo, useState } from 'react';
import { supportsDramaFrame } from '../../../shared/drama-ad-video';
import { isModelRunnableOnProvider, requiresImageSignupGrant, type Model } from '../../../shared/gateway';
import { usesInputImageRatio } from '../../../shared/generation-options';
import {
  DRAMA_AD_MODEL_PRESETS,
  findDramaAdModelPreset,
  type DramaAdModelPreset,
  type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import type { SelectOption } from '../components/ui/Select';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary, type CloudAccountSummary } from '../motion/AccountSettings';
import { buildCloudSubscriptionUrl, getHostedSubscriptionAccount, type HostedSubscriptionAccount } from '../motion/accountOffer';
import { newCampaignEntryId } from '../motion/campaignAttribution';
import { markExternalCheckoutPending } from '../motion/entitlementModalBus';
import { guestMediaCatalog } from '../motion/guestMediaCatalog';
import {
  generationAccountPrompt,
  isUnifiedCloudGateway,
  openDesignImageModelTier,
} from '../motion/imageMenuModels';
import { reportEntitlementGateClick } from '../motion/pageTracking';
import { getV2ActivePageContext, trackV2ElementClicked } from '../motion/trackingV2';
import { openPlanGate, resolveWorkspaceBillingNotice } from '../motion/monetization/monetizationGateBus';
import { openPlansDialogWith } from '../motion/upgradeRouting';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { openExternalUrl } from '../utils/platformHost';
import { useVerifiedDramaCatalog } from './useVerifiedDramaCatalog';
import {
  buildPricingComparisonRows,
  fmtUsd,
  pickPreferredCatalogModel,
  portraitRatios,
  type DramaAspectRatio,
  PREFERRED_IMAGE_MODEL_IDS,
  PREFERRED_VIDEO_MODEL_IDS,
} from './dramaAdHelpers';

export function useDramaAdModels(
  signedIn: boolean,
  bootstrapPresets: readonly DramaAdModelPreset[] | undefined,
  clips: readonly { readonly durationSec: number }[],
  ratios: readonly DramaAspectRatio[] = portraitRatios,
  retryRatio?: DramaAspectRatio,
) {
  const { t } = useI18n();
  const { account } = useAccountSummary({ eager: false });
  const [modelPresetId, setModelPresetId] = useState<string>(DRAMA_AD_MODEL_PRESETS[0].id);
  const [selectedImageModelId, setSelectedImageModelId] = useState<string | null>(null);
  const [selectedVideoModelId, setSelectedVideoModelId] = useState<string | null>(null);

  const { catalog, checking, unavailable } = useVerifiedDramaCatalog(selectedVideoModelId, clips, ratios);
  const catalogProviders = useMemo(() => catalog?.status.providers ?? [], [catalog]);
  const unifiedCloudOnly = useMemo(() => isUnifiedCloudGateway(catalogProviders), [catalogProviders]);
  const accountPrompt = useMemo(() => generationAccountPrompt(catalogProviders), [catalogProviders]);
  const previewCatalogNeeded = useMemo(() => {
    const primaryProvider = catalogProviders[0];
    return Boolean(
      catalog?.mode === 'opendesign' &&
        unifiedCloudOnly &&
        primaryProvider?.mediaEntitlement === 'not-included' &&
        !primaryProvider.hasBalance,
    );
  }, [catalog?.mode, catalogProviders, unifiedCloudOnly]);

  const catalogImages = useMemo(
    () => (catalog?.models ?? []).filter((m) => m.modality === 'image'),
    [catalog?.models],
  );
  // Web workflow jobs do not request signup funding. Keep grant-only rows
  // visible, but never select them over a runnable ordinary catalog route.
  const liveImageModels = useMemo(() => catalogImages.filter(model => {
    const provider = catalogProviders.find(item => item.id === model.provider);
    if (!provider || !isModelRunnableOnProvider(model, catalogProviders)) return false;
    return !unifiedCloudOnly || !requiresImageSignupGrant(model, provider);
  }), [catalogImages, catalogProviders, unifiedCloudOnly]);
  const liveVideoModels = useMemo(
    () => (catalog?.models ?? []).filter((m) => m.modality === 'video'),
    [catalog?.models],
  );
  const pickerImageModels = useMemo(() => {
    if (!previewCatalogNeeded) return catalogImages;
    const liveIds = new Set(catalogImages.map((m) => m.id));
    const previews = guestMediaCatalog.models.filter((m) => m.modality === 'image' && !liveIds.has(m.id));
    return [...catalogImages, ...previews];
  }, [catalogImages, previewCatalogNeeded]);
  const catalogVideoModels = useMemo(() => {
    const plan = catalogProviders[0]?.plan;
    if (!previewCatalogNeeded || (plan !== 'free' && plan !== 'go')) return liveVideoModels;
    const liveIds = new Set(liveVideoModels.map((m) => m.id));
    const previews = guestMediaCatalog.models.filter((m) => m.modality === 'video' && !liveIds.has(m.id));
    return [...liveVideoModels, ...previews];
  }, [liveVideoModels, previewCatalogNeeded, catalogProviders]);
  const draftVideoModels = useMemo(
    () => catalogVideoModels.filter(model => ratios.every(ratio => supportsDramaFrame(model, ratio))),
    [catalogVideoModels, ratios],
  );
  const pickerVideoModels = useMemo(() => {
    // An empty picker falls back to static presets. Keep an incompatible-only
    // catalogue visible so the existing model warning blocks paid generation.
    if (!draftVideoModels.length) return catalogVideoModels;
    // The same picker serves a reopened clip and unfinished drafts. Keep a manual
    // choice visible across orientation changes so any incompatibility is explicit.
    return catalogVideoModels.filter(model => draftVideoModels.includes(model) ||
      model.id === selectedVideoModelId || model.modelId === selectedVideoModelId ||
      (retryRatio && supportsDramaFrame(model, retryRatio)));
  }, [catalogVideoModels, draftVideoModels, retryRatio, selectedVideoModelId]);

  const selectedImageModel = useMemo(
    () => pickPreferredCatalogModel(
      !selectedImageModelId && liveImageModels.length ? liveImageModels : pickerImageModels,
      catalogProviders, PREFERRED_IMAGE_MODEL_IDS, selectedImageModelId,
    ),
    [liveImageModels, pickerImageModels, catalogProviders, selectedImageModelId],
  );
  const selectedVideoModel = useMemo(
    () => selectedVideoModelId
      ? pickerVideoModels.find(m => m.id === selectedVideoModelId || m.modelId === selectedVideoModelId)
      : pickPreferredCatalogModel(draftVideoModels.length ? draftVideoModels : pickerVideoModels,
        catalogProviders, PREFERRED_VIDEO_MODEL_IDS, null, clips, ratios),
    [draftVideoModels, pickerVideoModels, catalogProviders, selectedVideoModelId, clips, ratios],
  );

  // A restored account can briefly receive the public catalogue before its live session is ready.
  const unverifiedAccount = signedIn && !previewCatalogNeeded &&
    (!selectedVideoModel || (selectedVideoModel.provider === 'opendesign' && selectedVideoModel.source === 'builtin'));
  const modelCheckWarning = checking
    ? t('Checking video model capabilities...')
    : unavailable || unverifiedAccount || (selectedVideoModelId && !selectedVideoModel)
      ? t('Video model unavailable. Refresh or choose another model.')
      : undefined;
  const alternativeVideoModels = useMemo(() => liveVideoModels.filter(model =>
    model.source !== 'builtin' && isModelRunnableOnProvider(model, catalogProviders)), [liveVideoModels, catalogProviders]);

  const openLockedModelGate = useCallback((lockedModel: Model, modality: 'image' | 'video') => {
    const entryId = newCampaignEntryId();
    const recommendedPlan: 'plus' | 'pro' = openDesignImageModelTier(lockedModel) === 'pro' ? 'pro' : 'plus';
    if (resolveWorkspaceBillingNotice(account as CloudAccountSummary | null).isTeamNonOwner) {
      openPlanGate({
        requiredPlan: recommendedPlan,
        recommendedPlan,
        pageName: 'creative_studio',
        studioId: 'motion',
        modality,
        hookId: 'model_picker_upgrade',
        entryId,
      });
      return;
    }
    const attribution = {
      hookId: 'model_picker_upgrade' as const,
      entryId,
      studioId: 'motion',
      modality,
      billing: 'plan' as const,
      recommendedPlan,
    };
    const v2PageCtx = getV2ActivePageContext();
    trackV2ElementClicked(
      {
        page: v2PageCtx?.page ?? 'studio',
        ...(v2PageCtx?.scene && { scene: v2PageCtx.scene }),
        area: 'entitlement_gate',
        element: 'upgrade',
        nav_target: 'pricing',
        hook_id: 'model_switcher_gate',
        entry_id: entryId,
      },
      { studio: 'motion' },
    );
    reportEntitlementGateClick('creative_studio', 'open_pricing', 'model_picker_upgrade', {
      studio_id: 'motion',
      modality,
      entry_id: entryId,
    });
    if (getCachedCloudDisklessMode()) {
      markExternalCheckoutPending('model_picker_upgrade', entryId, { studioId: 'motion', modality });
    }
    const cloudAccount = (account ?? getHostedSubscriptionAccount() ?? null) as HostedSubscriptionAccount | null;
    const fallbackHref = buildCloudSubscriptionUrl(attribution, cloudAccount, {
      requireAuth: true,
      billing: 'plan',
      recommendedPlan,
      persistAuthContext: true,
    });
    void openPlansDialogWith(attribution)
      .catch(() => openExternalUrl(fallbackHref))
      .catch(() => {
        // fail-open: external pricing navigation fallback is best-effort if popup/tab open fails
      });
  }, [account]);

  const pickerPresets = useMemo(() => {
    const presets = bootstrapPresets?.length ? bootstrapPresets : DRAMA_AD_MODEL_PRESETS;
    if (pickerVideoModels.length) return presets;
    return presets.filter(({ modelId }) => !usesInputImageRatio(
      { provider: 'opendesign', modality: 'video', modelId }, [{ role: 'reference' }],
    ));
  }, [bootstrapPresets, pickerVideoModels]);

  const modelSelectOptions = useMemo<SelectOption[]>(
    () =>
      pickerPresets.map((preset) => ({
        value: preset.id,
        label: `${t(preset.label)} (${t('Est. per clip: {usd}', { usd: fmtUsd(preset.shotUsd) })})`,
        description: `${t(preset.discountBadge)} · ${t(preset.useCase)}`,
      })),
    [pickerPresets, t],
  );

  const pricingRows = useMemo(
    () =>
      buildPricingComparisonRows(
        pickerVideoModels,
        pickerPresets,
        selectedVideoModel?.modelId,
        modelPresetId,
      ),
    [pickerVideoModels, pickerPresets, selectedVideoModel?.modelId, modelPresetId],
  );

  const runVideoModelLabel = useCallback(
    (run: WorkflowAppRunRecord): string => {
      const explicitModelId = run.input.videoModel;
      if (explicitModelId) {
        const matched = catalogVideoModels.find((m) => m.modelId === explicitModelId || m.id === explicitModelId);
        if (matched) return matched.label;
        return explicitModelId;
      }
      return t(findDramaAdModelPreset(run.input.modelPresetId).label);
    },
    [catalogVideoModels, t],
  );

  return {
    catalogLoading: !catalog && checking,
    modelPresetId,
    setModelPresetId,
    setSelectedImageModelId,
    setSelectedVideoModelId,
    modelCheckWarning,
    alternativeVideoModels,
    catalogProviders,
    unifiedCloudOnly,
    accountPrompt,
    previewCatalogNeeded,
    liveImageModels,
    liveVideoModels,
    pickerImageModels,
    pickerVideoModels,
    selectedImageModel,
    selectedVideoModel,
    modelSelectOptions,
    pricingRows,
    openLockedModelGate,
    runVideoModelLabel,
  };
}
