import { useState, useEffect, useRef } from 'react';
import type { Model } from '../../../shared/gateway';
import type { AssetDraft } from './AssetComposer';
import type { useCreationModels } from './useCreationModels';
import type { useAccountSummary } from './AccountSettings';
import type { useI18n } from '../i18n/I18n';
import { markExternalCheckoutPending } from './entitlementModalBus';
import { buildCloudSubscriptionUrl } from './accountOffer';
import { campaignPricingUrl, studioFreeGateSource } from './campaignAttribution';
import { openExternalUrl } from '../utils/platformHost';
import * as tracking from './pageTracking';
import { send } from './reporting';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import type { V2Page, V2PageScene, V2Studio, V2WorkType } from '../../../tracking/v2/enums.ts';
import { signupUsageState, signupGrantImageModel, signupGrantSupportsImage, signupImageParameterAllowed, SIGNUP_GRANT_LOW_BALANCE_USD } from '../../../shared/signup-grant';

export function sameDraftReferences(
  a: AssetDraft['references'] | undefined,
  b: AssetDraft['references'] | undefined,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  return left.every((item, index) => {
    const other = right[index];
    return Boolean(other)
      && item.reference.assetId === other.reference.assetId
      && item.reference.versionId === other.reference.versionId
      && item.reference.role === other.reference.role;
  });
}

export function applySubmittedDraft(
  current: AssetDraft,
  draft: AssetDraft,
  submitted: { model: string; parameters: Record<string, unknown> },
  clearPrompt: boolean,
  clearReferences = false,
): AssetDraft {
  const samePrompt = current.prompt === draft.prompt;
  const sameRefs = sameDraftReferences(current.references, draft.references);
  if (current === draft) {
    return {
      ...current,
      ...(clearPrompt ? { prompt: '' } : {}),
      ...(clearReferences ? { references: [] } : {}),
      model: submitted.model,
      parameters: submitted.parameters,
      source: undefined,
    };
  }
  if (clearReferences) {
    if (samePrompt && sameRefs) {
      return {
        ...current,
        prompt: '',
        references: [],
        model: submitted.model,
        parameters: submitted.parameters,
        source: undefined,
      };
    }
    return current;
  }
  if (clearPrompt && samePrompt) {
    return { ...current, prompt: '' };
  }
  return current;
}

type ComposerGrantOptions = Pick<ReturnType<typeof useCreationModels>, 'grant' | 'activeGrant'> & {
  account: ReturnType<typeof useAccountSummary>['account'];
  model?: Model;
  referenceCount: number;
  available: readonly Model[];
  gatewayReady?: boolean;
  locale: ReturnType<typeof useI18n>['locale'];
  trackingPage: 'creative_studio' | 'assets';
  effectiveStudioId: string;
  onError: (message: string) => void;
  freeGenerateVisible: boolean;
  selectedModelKey?: string;
  v2Page: V2Page;
  v2Scene: V2PageScene;
  v2Studio: V2Studio;
  v2WorkType: V2WorkType;
};

export function useComposerGrant({
  grant, activeGrant, account, model, referenceCount, available, gatewayReady = true, locale, trackingPage, effectiveStudioId, onError,
  freeGenerateVisible, selectedModelKey, v2Page, v2Scene, v2Studio, v2WorkType,
}: ComposerGrantOptions) {
  const eligibleGrantModel = (model?: Model) => model?.provider === 'opendesign' && model.source === 'live'
    ? signupGrantImageModel(activeGrant, model.modelId) : undefined;
  const currentGrantModel = eligibleGrantModel(model);
  const hasGrantModel = available.some(model => Boolean(eligibleGrantModel(model)));
  const imageGrantState = grant && signupUsageState(grant);
  // Ineligible workspaces without spendable wallet funds have an empty catalog once
  // the gateway resolves. Wait for gatewayReady and respect positive Free wallet balance
  // so unlocked Free workspaces never flash Upgrade to Plus or fire exhausted telemetry.
  const exhaustedGrant = Boolean(grant?.enabled
    && (imageGrantState === 'exhausted' || imageGrantState === 'expired' || imageGrantState === 'none')
    && account?.plan?.trim().toLowerCase() === 'free'
    && account?.hasWalletBalance !== true
    && gatewayReady
    && available.length === 0);
  const [grantWarningEntryId] = useState(tracking.newTrackingId);
  const [grantExhaustedEntryId] = useState(tracking.newTrackingId);
  const openGrantPricing = (reason: 'insufficient_credits' | 'quota_exhausted' | 'plan_locked') => {
    const entryId = reason === 'insufficient_credits' ? grantWarningEntryId
      : reason === 'quota_exhausted' ? grantExhaustedEntryId : tracking.newTrackingId();
    const hookId = reason === 'insufficient_credits' ? 'signup_grant_low_warning'
      : reason === 'quota_exhausted' ? 'signup_grant_exhausted' : 'studio_free_gate';
    send('ui_click', {
      page_name: trackingPage, area: 'entitlement_gate', element: 'open_pricing',
      hook_id: hookId, entry_id: entryId, studio_id: effectiveStudioId,
      modality: 'image', destination: 'landing_pricing', gate_reason: reason,
    });
    const url = campaignPricingUrl(locale, studioFreeGateSource, entryId, { studioId: effectiveStudioId, modality: 'image' });
    markExternalCheckoutPending(hookId, entryId, {
      studioId: effectiveStudioId, modality: 'image', userPlan: account?.plan, gateReason: reason,
    });
    void openExternalUrl(url).catch(error => onError((error as Error).message));
  };
  const openGrantTopUp = () => {
    const entryId = grantExhaustedEntryId;
    send('ui_click', {
      page_name: trackingPage, area: 'entitlement_gate', element: 'open_pricing',
      hook_id: 'balance_gate_topup', entry_id: entryId, studio_id: effectiveStudioId,
      modality: 'image', destination: 'amr_plans', gate_reason: 'quota_exhausted',
    });
    const url = buildCloudSubscriptionUrl({ hookId: 'balance_gate_topup', entryId }, account, {
      requireAuth: true, billing: 'recharge',
    });
    markExternalCheckoutPending('signup_grant_exhausted', entryId, {
      studioId: effectiveStudioId, modality: 'image', userPlan: account?.plan, gateReason: 'quota_exhausted',
    });
    void openExternalUrl(url).catch(error => onError((error as Error).message));
  };
  const isLockedGrantParameter = (field: string, value: string) => Boolean(
    currentGrantModel && !signupImageParameterAllowed(currentGrantModel, field, value),
  );
  const showGrantWarning = Boolean(currentGrantModel && activeGrant && Number(activeGrant.balanceUsd) > 0 && Number(activeGrant.balanceUsd) < SIGNUP_GRANT_LOW_BALANCE_USD);
  useEffect(() => {
    if (!showGrantWarning && !exhaustedGrant) return;
    send('surface_view', {
      page_name: trackingPage, area: 'entitlement_gate', element: 'gate_card',
      hook_id: showGrantWarning ? 'signup_grant_low_warning' : 'signup_grant_exhausted',
      entry_id: showGrantWarning ? grantWarningEntryId : grantExhaustedEntryId,
      studio_id: effectiveStudioId, modality: 'image',
      gate_reason: showGrantWarning ? 'insufficient_credits' : 'quota_exhausted',
    });
  }, [showGrantWarning, exhaustedGrant, trackingPage, grantWarningEntryId, grantExhaustedEntryId, effectiveStudioId]);

  const freeGenerateEntryIdRef = useRef<string | null>(null);
  const prevFreeGrantViewKeyRef = useRef<string | null>(null);
  const freeGrantSubmit = Boolean(freeGenerateVisible && !exhaustedGrant && currentGrantModel
    && signupGrantSupportsImage(currentGrantModel, referenceCount));
  useEffect(() => {
    if (!freeGrantSubmit) {
      prevFreeGrantViewKeyRef.current = null;
      freeGenerateEntryIdRef.current = null;
      return;
    }
    const viewKey = `free_generate:${selectedModelKey ?? ''}`;
    if (prevFreeGrantViewKeyRef.current === viewKey) return;
    prevFreeGrantViewKeyRef.current = viewKey;
    const candidateEntryId = tracking.newTrackingId();
    const v2Result = trackV2ElementViewedWithEntryId(
      {
        page: v2Page,
        scene: v2Scene,
        area: 'composer',
        element: 'free_generate',
        hook_id: 'free_limit_gate',
        entry_id: candidateEntryId,
      },
      { studio: v2Studio, workType: v2WorkType, viewKey },
    );
    freeGenerateEntryIdRef.current = v2Result?.entryId ?? candidateEntryId;
  }, [freeGrantSubmit, selectedModelKey, v2Page, v2Scene, v2Studio, v2WorkType]);
  const trackFreeGenerateClick = (modelId: string) => {
    const freeGenerateEntryId = freeGenerateEntryIdRef.current ?? tracking.newTrackingId();
    trackV2ElementClicked(
      {
        page: v2Page,
        scene: v2Scene,
        area: 'composer',
        element: 'free_generate',
        option_value: sanitizeSnakeEnum(modelId),
        hook_id: 'free_limit_gate',
        entry_id: freeGenerateEntryId,
      },
      { studio: v2Studio, workType: v2WorkType },
    );
  };

  return {
    currentGrantModel, hasGrantModel, imageGrantState, exhaustedGrant, openGrantPricing, openGrantTopUp, isLockedGrantParameter, showGrantWarning, trackFreeGenerateClick,
  };
}
