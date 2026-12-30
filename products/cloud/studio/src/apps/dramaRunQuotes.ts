import { visualSourceIndices } from '../../../shared/drama-ad-visual';
import type { DramaRetrySplit } from '../../../shared/drama-ad-video';
import type { Model } from '../../../shared/gateway';
import { findDramaAdModelPreset, type WorkflowAppRunRecord as Run, type WorkflowAppShotState as Shot } from '../../../shared/workflow-apps';
import { imageQuoteSpec, runVideoSpecs } from './dramaQuoteSpecs';
import { useDramaQuotes } from './useDramaQuotes';

// An approval always uses the stored model. Only an explicit retry can use the intake picker.
export function savedVideoModel(run: Run, models: readonly Model[]) {
  const id = run.input.videoModel ?? findDramaAdModelPreset(run.input.modelPresetId).modelId;
  return models.find(model => model.id === id || model.modelId === id.replace(/^opendesign:/u, ''));
}

export function approvalOrder(run: Run, models: readonly Model[]) {
  const model = savedVideoModel(run, models);
  const pending = run.state.shots?.filter(s => s.status === 'pending' && !s.mediaJobId && s.stage !== 'recovery_only') ?? [];
  const specs = pending.length ? runVideoSpecs(run, model, pending) : [undefined];
  return { model, pending, specs };
}

export function legacyCastOrder(run: Run, image: Model | undefined, videos: readonly Model[]) {
  const input = run.input;
  const refs = visualSourceIndices(input, 'turnaround').length + Number(Boolean(input.productReference));
  const cast = imageQuoteSpec(image, 'cast', input.aspectRatio ?? '9:16', refs);
  const order = approvalOrder(run, videos);
  // A successful automatic turnaround releases only not-yet-submitted jobs.
  const auto = run.mode === 'auto';
  const unknown = auto && (!run.state.plan || !run.state.shots?.length);
  const pending = auto ? order.pending.length : 0;
  const reroll = [cast, ...(unknown ? [undefined] : pending ? order.specs : [])];
  return { reroll, pending, unknown, video: order.specs };
}

export function useRetryQuotes(run: Run | null, model: Model | undefined, clips: Shot[], splits?: DramaRetrySplit[]) {
  const specs = run && clips.length ? runVideoSpecs(run, model, clips, splits) : [];
  const quotes = useDramaQuotes(specs);
  return {
    specs, loading: quotes.loading,
    total: specs.length ? quotes.total(specs) : undefined,
    single: (shot: Shot) => run && !splits ? quotes.total(runVideoSpecs(run, model, [shot])) : undefined,
  };
}
