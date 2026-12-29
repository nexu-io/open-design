import { useEffect, useState } from 'react';
import type { Model } from '../../../shared/gateway';
import { resolveGenerationParameters, validateGenerationOptions } from '../../../shared/generation-options';
import { readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import { estimateImageCost, type ImageEstimateInput } from '../api/imageEstimate';
import { useI18n } from '../i18n/I18n';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import type { CloudAccountSummary } from './cloudAccountTypes';
import { requestParameters, type ParameterDraft } from './GenerationParameters';
import { studioDefaultValues } from './generationDefaults';
import './imageBillingNotice.css';

// The estimate route prices generations. It cannot forward edit operations or quality overrides.
function estimateInput(model: Model, draft: ParameterDraft, batchCount: number): ImageEstimateInput | undefined {
  try {
    const parsed = requestParameters(draft, model, false, studioDefaultValues(model));
    const params = resolveGenerationParameters(model, parsed);
    validateGenerationOptions(model, params);
    if (Object.keys(params).some(key => !['output', 'aspect_ratio', 'resolution', 'size'].includes(key))) return;
    const output = params.output && typeof params.output === 'object'
      ? params.output as Record<string, unknown> : params;
    const resolution = output.resolution ?? params.size;
    const aspectRatio = output.aspect_ratio;
    if (typeof resolution !== 'string' || !resolution.trim()) return;
    // A pixel size cannot be mapped to a TV output profile without guessing its ratio.
    if (params.size !== undefined && !/^\d+(?:\.\d+)?k$/i.test(resolution)) return;
    if (aspectRatio !== undefined && typeof aspectRatio !== 'string') return;
    return { model: model.modelId, resolution, aspectRatio, batchCount };
  } catch {
    // fail-open: Submission owns validation feedback for incomplete drafts.
    return;
  }
}

interface Props {
  account: CloudAccountSummary | null;
  model: Model;
  draft: ParameterDraft;
  batchCount: number;
  canEstimate: boolean;
}

export function ImageBillingNotice({ account, model, draft, batchCount, canEstimate }: Props) {
  const enabled = useCloudFeatureEnabled('opentvCloud');
  const workspace = account?.activeWorkspace;
  const workspaceId = readValidTvWorkspaceId(workspace?.externalWorkspaceId ?? workspace?.id);
  const input = canEstimate && enabled && workspaceId && account?.state === 'signed-in' && !account.billingUnavailable
    ? estimateInput(model, draft, batchCount) : undefined;
  // Remount on scope or parameter changes so even the first render cannot show a stale price.
  return <Estimate key={JSON.stringify([account?.userId, workspaceId, account?.plan, input])}
    workspaceId={workspaceId} input={input} />;
}

function Estimate({ workspaceId, input }: { workspaceId?: string; input?: ImageEstimateInput }) {
  const { t, locale } = useI18n();
  const [cost, setCost] = useState<number>();
  const { model, resolution, aspectRatio, batchCount } = input ?? {};
  useEffect(() => {
    if (!workspaceId || !model || !resolution || !batchCount) return;
    const controller = new AbortController();
    let expiry: number | undefined;
    const timer = window.setTimeout(async () => {
      try {
        const quote = await estimateImageCost(workspaceId, { model, resolution, aspectRatio, batchCount }, controller.signal);
        if (!quote || controller.signal.aborted) return;
        setCost(quote.costUsd);
        expiry = window.setTimeout(() => setCost(undefined), quote.ttl);
      } catch {
        // fail-open: Estimates are advisory. Keep the conditional notice if unavailable.
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
      controller.abort();
    };
  }, [workspaceId, model, resolution, aspectRatio, batchCount]);

  const amount = cost && new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 6,
  }).format(cost);
  return <p className="om-muted om-image-billing-notice" role="status">
    {amount ? t('Outside your plan. Pay as you go, about {amount} total.', { amount })
      : cost === 0 ? t('No extra charge for this generation.')
      : t('Resolutions outside your plan are billed per use.')}
  </p>;
}
