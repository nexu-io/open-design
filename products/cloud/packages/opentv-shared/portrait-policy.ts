import { isModelAvailable, reconcileNodeParamsForModel } from './model-capabilities.ts';
import { getVideoAudioCapability } from './model-presentation.ts';
import { connectedImageAssets, resolveCanvasVideoMode } from './node-validation.ts';
import type { AssetRef, CanvasDocument, CanvasNode, CanvasNodeData, ModelDescriptor } from './types.ts';

type Model = ModelDescriptor | string;

// Scope to the documented family. Similar display names and user-supplied aliases
// do not prove a new model has the same restrictions.
// https://docs.byteplus.com/en/docs/modelark/seedance-portrait-asset-guide
const seedancePortraitPolicy = {
  family: 'seedance', input: 'realistic-face', trustedTextToImage: 'seedream-5.0', maxAgeDays: 30,
} as const;

export function portraitModelPolicy(model: Model) {
  if (typeof model !== 'string' && model.modality !== 'video') return;
  const id = typeof model === 'string' ? model : model.id;
  if (/(?:^|[/:])(?:doubao-|dreamina-)?seedance(?:$|[-.]v?2[.-][05](?:$|[-/]))/i.test(id)) {
    return seedancePortraitPolicy;
  }
}

export function isPortraitRestricted(model: Model): boolean {
  return !!portraitModelPolicy(model);
}

// The Agent planner must preserve the requested settings. In the executor
// an unset generateAudio flag means silent video.
export function preservesVideoSettings(
  model: ModelDescriptor, current: ModelDescriptor,
  input: Pick<CanvasNodeData, 'mode' | 'generateAudio' | 'durationSec' | 'resolution' | 'aspectRatio'>,
  imageCount: number,
): boolean {
  if (model.modality !== 'video' || model.providerId !== current.providerId || model.id === current.id ||
      !isModelAvailable(model) || isPortraitRestricted(model)) return false;
  const caps = model.capabilities;
  if (imageCount > (caps?.maxInputImages ?? 1)) return false;
  if (input.generateAudio ? !model.supportsAudioOutput : getVideoAudioCapability(model) === 'always-on') return false;
  if (input.durationSec != null && !caps?.durations?.includes(input.durationSec)) return false;
  if (input.resolution && !caps?.resolutions?.some(r => r.toLowerCase() === input.resolution?.toLowerCase())) return false;
  return !reconcileNodeParamsForModel('video', input, model).aspectRatio;
}

export type PortraitAssessment =
  | { level: 'info'; reason: 'candidate' }
  | { level: 'caution'; reason: 'edited' | 'expired' | 'unverified' };

// Facts about the specific output, never the editable model picker or its prompt.
// Even matching bytes, provider and age do NOT establish upstream account identity
// or approval. Only the gateway can verify that. Never use this as authorization.
function assessAsset(ref: AssetRef, source?: CanvasNode): PortraitAssessment['reason'] {
  const origin = ref.imageOrigin;
  if (!origin) {
    const mode = source?.data.takeHistory?.find(t =>
      t.outputAssets?.some(a => a.id === ref.id && a.relativePath === ref.relativePath))?.mode;
    return mode === 'image-to-image' || mode === 'upscale' ? 'edited' : 'unverified';
  }
  if (origin.mode === 'image-to-image' || origin.mode === 'upscale') return 'edited';
  if (origin.mode !== 'text-to-image' || origin.providerId !== 'opendesign-account' ||
      !/^opendesign:seedream-5\.0(?:-(?:lite|pro|flash))?$/i.test(origin.model) ||
      ref.sourceProjectId || ref.kind !== 'image') return 'unverified';
  const age = Date.now() - Date.parse(ref.createdAt);
  if (!Number.isFinite(age) || age < 0) return 'unverified';
  return age >= seedancePortraitPolicy.maxAgeDays * 86_400_000 ? 'expired' : 'candidate';
}

export function assessPortraitInput(
  canvas: CanvasDocument, node: CanvasNode, model: Model = node.data.model ?? '',
): PortraitAssessment | undefined {
  if (node.type !== 'video' || !isPortraitRestricted(model)) return;
  const reasons = new Set<PortraitAssessment['reason']>();
  let hasImage = false;
  const add = (ref: AssetRef, source?: CanvasNode) => {
    if (ref.kind === 'image') {
      hasImage = true;
      reasons.add(assessAsset(ref, source));
    } else if (ref.kind === 'video') reasons.add('unverified');
  };
  for (const ref of node.data.inputAssets ?? []) add(ref);
  const sources = new Map(canvas.nodes.map(n => [n.id, n]));
  for (const edge of canvas.edges) {
    if (edge.target !== node.id) continue;
    const source = sources.get(edge.source);
    if (!source) continue;
    const refs = connectedImageAssets(source, 'video', edge.targetHandle ?? undefined);
    if (refs) {
      for (const ref of refs) add(ref, source);
      // Before rendering, flag a planned edit too. We can't predict the actual
      // route of an unrendered image or grant it candidate status.
      if (source.type === 'image' && !source.data.outputAssets?.length) {
        hasImage = true;
        const edit = source.data.mode === 'image-to-image' ||
          canvas.edges.some(e => e.target === source.id && sources.get(e.source)?.type === 'image');
        reasons.add(edit ? 'edited' : 'unverified');
      }
    } else if (source.type === 'video' || source.type === 'editor') reasons.add('unverified');
  }
  const mode = resolveCanvasVideoMode(canvas, node, hasImage);
  if (mode === 'text-to-video' || mode === 'upscale' || mode === 'lipsync') return;
  if (canvas.consistencyLock?.locked && canvas.consistencyLock.characterIds?.length) reasons.add('unverified');
  for (const reason of ['edited', 'expired', 'unverified'] as const) {
    if (reasons.has(reason)) return { level: 'caution', reason };
  }
  if (reasons.has('candidate')) return { level: 'info', reason: 'candidate' };
}
