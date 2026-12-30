import { useEffect, useState } from 'react';
import type { AssetReference } from '../../../shared/asset-library';
import type { Model } from '../../../shared/gateway';
import { publishedImageProfiles, resolveGenerationParameters, validateGenerationOptions } from '../../../shared/generation-options';
import { readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import { estimateMediaCost, type MediaEstimateInput } from '../api/mediaEstimate';
import { useI18n } from '../i18n/I18n';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import type { CloudAccountSummary } from './cloudAccountTypes';
import { requestParameters, type ParameterDraft } from './GenerationParameters';
import { studioDefaultValues } from './generationDefaults';
import './imageBillingNotice.css';

// The estimate route prices generations. It cannot forward edit operations or quality overrides.
function estimateInput(model: Model, draft: ParameterDraft, batchCount: number, references: AssetReference[]): MediaEstimateInput | undefined {
  try {
    const parsed = requestParameters(draft, model, references, studioDefaultValues(model));
    const params = resolveGenerationParameters(model, parsed, references);
    validateGenerationOptions(model, params, references.length > 0);
    if (model.modality === 'video') {
      // The estimate route aliases Lite to the base model, but generation keeps the Lite ID.
      if (model.modelId === 'happywan-lite') return;
      if (Object.keys(params).some(key => !['duration', 'resolution', 'ratio', 'generate_audio', 'videos', 'seed', 'watermark'].includes(key))) return;
      const { duration, resolution, ratio, generate_audio, videos } = params;
      if (typeof duration !== 'number' || !Number.isSafeInteger(duration) || duration <= 0
        || typeof resolution !== 'string' || !resolution.trim()
        || (ratio !== undefined && typeof ratio !== 'string')
        || (generate_audio !== undefined && typeof generate_audio !== 'boolean')) return;
      // A reference ID alone cannot establish the billable input duration.
      let inputVideoSeconds: number | undefined;
      if (videos !== undefined) {
        if (!Array.isArray(videos)) return;
        for (const video of videos) {
          const seconds = video?.durationSec;
          if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return;
          inputVideoSeconds = (inputVideoSeconds ?? 0) + Math.ceil(seconds);
        }
      }
      return {
        nodeType: 'video', model: model.modelId, resolution, durationSec: duration, aspectRatio: ratio,
        generateAudio: generate_audio, inputImages: references.length, inputVideoSeconds, batchCount,
      };
    }
    if (Object.keys(params).some(key => !['output', 'aspect_ratio', 'resolution', 'size', 'quality'].includes(key))) return;
    // AMR estimates inherit the catalog quality. Studio can select a different default.
    const quality = model.nativeOptions?.quality;
    if (params.quality !== undefined && (!quality || typeof quality !== 'object'
      || !('default' in quality) || quality.default !== params.quality)) return;
    const output = params.output && typeof params.output === 'object'
      ? params.output as Record<string, unknown> : params;
    const profiles = publishedImageProfiles(model);
    const profile = typeof params.size === 'string' ? profiles?.legacyAliases?.[params.size] : profiles?.default;
    let resolution = output.resolution ?? params.size;
    let aspectRatio = output.aspect_ratio;
    if (profile && output.resolution === undefined) {
      resolution = profile.resolution;
      aspectRatio = profile.aspect_ratio;
    } else if (resolution === undefined && !model.nativeOptions?.profiles) {
      // Link normalizes omitted flat image sizes to 1K before pricing and generation.
      // Never substitute the first picker choice if it differs from that wire default.
      const size = model.generationOptions?.fields.find(field => field.key === 'size');
      if (size?.default === '1K' || model.modelId.startsWith('gpt-image-2.6-')) resolution = '1K';
    }
    if (typeof resolution !== 'string' || !resolution.trim()) return;
    // A pixel size cannot be mapped to a TV output profile without guessing its ratio.
    if (params.size !== undefined && !/^\d+(?:\.\d+)?k$/i.test(resolution)) return;
    if (aspectRatio !== undefined && typeof aspectRatio !== 'string') return;
    return { nodeType: 'image', model: model.modelId, resolution, aspectRatio, batchCount };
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
  references?: AssetReference[];
}

export function MediaBillingNotice({ account, model, draft, batchCount, canEstimate, references = [] }: Props) {
  const enabled = useCloudFeatureEnabled('opentvCloud');
  const workspace = account?.activeWorkspace;
  const workspaceId = readValidTvWorkspaceId(workspace?.externalWorkspaceId ?? workspace?.id);
  const input = canEstimate && enabled && workspaceId && account?.state === 'signed-in' && !account.billingUnavailable
    ? estimateInput(model, draft, batchCount, references) : undefined;
  // Remount on scope or parameter changes so even the first render cannot show a stale price.
  return <Estimate key={JSON.stringify([account?.userId, workspaceId, account?.plan, input])}
    workspaceId={workspaceId} input={input} video={model.modality === 'video'} />;
}

function Estimate({ workspaceId, input, video }: { workspaceId?: string; input?: MediaEstimateInput; video: boolean }) {
  const { t, locale } = useI18n();
  const [cost, setCost] = useState<number>();
  // The parent keys this instance by the entire request. Ignore unrelated composer renders.
  const [request] = useState(input);
  useEffect(() => {
    if (!workspaceId || !request?.model || !request.batchCount) return;
    const controller = new AbortController();
    let expiry: number | undefined;
    const timer = window.setTimeout(async () => {
      try {
        const quote = await estimateMediaCost(workspaceId, request, controller.signal);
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
  }, [workspaceId, request]);

  const amount = cost && new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 6,
  }).format(cost);
  return <p className="om-muted om-image-billing-notice" role="status">
    {amount && video ? t('Pay as you go. Estimated total: {amount}.', { amount })
      : amount ? t('Outside your plan. Pay as you go, about {amount} total.', { amount })
      : cost === 0 ? t('No extra charge for this generation.')
      : video ? t('Video settings outside your plan are billed per use.')
      : t('Resolutions outside your plan are billed per use.')}
  </p>;
}
