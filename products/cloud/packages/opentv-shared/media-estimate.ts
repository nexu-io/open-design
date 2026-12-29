import { z } from 'zod';
import { isLiteModelId } from './model-presets.ts';
import {
  connectedImageAssets,
  getOrderedIncomingEntries,
  normalizeImageMode,
  resolveCanvasVideoMode,
} from './node-validation.ts';
import { confirmedWaiver } from './tv-membership.ts';
import type { AssetRef, CanvasDocument, CanvasNode, ModelDescriptor } from './types.ts';

export const MAX_ESTIMATE_INPUT_IMAGES = 32;
export const MAX_ESTIMATE_INPUT_VIDEO_SECONDS = 3600;

const quoteId = z.string().trim().min(1).max(128);
const quoteTime = z.string().datetime({ offset: true });

export const mediaEstimateRequestSchema = z.strictObject({
  model: z.string().startsWith('opendesign:').max(256),
  resolution: z.string().trim().min(1).max(32),
  aspectRatio: z.string().min(1).max(32).optional(),
  duration: z.number().int().positive().optional(),
  generateAudio: z.boolean().optional(),
  inputImages: z.number().int().min(0).max(MAX_ESTIMATE_INPUT_IMAGES).optional(),
  inputVideoSeconds: z.number().int().min(0).max(MAX_ESTIMATE_INPUT_VIDEO_SECONDS).optional(),
});

export type MediaEstimateRequest = z.infer<typeof mediaEstimateRequestSchema>;

const paidQuoteSchema = z.object({
  exact: z.boolean(),
  credits: z.number().int().positive().safe(),
  range: z.literal(false).optional(),
  workspace_id: quoteId.optional(),
  model: quoteId.optional(),
  quote_expires_at: quoteTime.optional(),
});

export function confirmedPaidQuote(
  raw: unknown,
  workspaceId: string,
  model: string,
  now: number,
  creditsPerUsd: number,
  requireExact = false,
): number | { costUsd: number; expiresAt: string } | undefined {
  const parsed = paidQuoteSchema.safeParse(raw);
  if (!parsed.success) return;
  const q = parsed.data;
  if (requireExact && !q.exact) return;
  if (q.workspace_id !== undefined && q.workspace_id !== workspaceId) return;
  if (q.model !== undefined && q.model !== model) return;
  const costUsd = q.credits / creditsPerUsd;
  if (q.quote_expires_at === undefined) return costUsd;
  if (Date.parse(q.quote_expires_at) <= now) return;
  return { costUsd, expiresAt: q.quote_expires_at };
}

export function confirmedMediaQuote(
  raw: unknown,
  workspaceId: string,
  model: string,
  now: number,
  creditsPerUsd: number,
  requireExact = false,
) {
  if (raw && typeof raw === 'object' && 'credits' in raw && (raw as { credits?: unknown }).credits === 0) {
    return confirmedWaiver(raw, workspaceId, model, now);
  }
  return confirmedPaidQuote(raw, workspaceId, model, now, creditsPerUsd, requireExact);
}

function positiveFinite(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function resolveVideoAssetDurationSec(ref: AssetRef, assets?: readonly AssetRef[]): number | undefined {
  const direct = positiveFinite(ref.durationSec);
  if (direct !== undefined) return direct;
  if (!assets?.length) return undefined;
  const rel = ref.relativePath?.trim();
  const matched = assets.find(
    item => item.kind === 'video' && (item.id === ref.id || (rel && item.relativePath?.trim() === rel)),
  );
  return positiveFinite(matched?.durationSec);
}

export function draftImageCount(node: CanvasNode, canvas?: CanvasDocument): number {
  return collectDirectImageCount(node, getOrderedIncomingEntries(canvas, node.id));
}

function collectDirectImageCount(node: CanvasNode, incoming: ReturnType<typeof getOrderedIncomingEntries>): number {
  const keys = new Set<string>();
  let planned = 0;
  for (const { edge, source } of incoming) {
    const connected = connectedImageAssets(source, node.type, edge.targetHandle?.trim() || undefined);
    if (connected?.length) {
      for (const ref of connected) {
        if (ref.kind === 'image') keys.add(ref.relativePath?.trim() || ref.id);
      }
    } else if (source.type === 'image' || source.type === 'stage3d') {
      planned += 1;
    }
  }
  for (const ref of node.data.inputAssets ?? []) {
    if (ref.kind === 'image') keys.add(ref.relativePath?.trim() || ref.id);
  }
  return keys.size + planned;
}

function resolvePrimaryVideoDurationSec(
  node: CanvasNode,
  incoming: ReturnType<typeof getOrderedIncomingEntries>,
  assets?: readonly AssetRef[],
): { found: boolean; durationSec?: number } {
  // Match executor precedence: prefer ready upstream video assets, then own attached videos.
  // Never substitute an upstream node's editable durationSec for a concrete asset missing duration metadata.
  let plannedUpstream: { found: true; durationSec?: number } | undefined;
  for (const { source } of incoming) {
    if (source.type !== 'video' && source.type !== 'editor') continue;
    const refs = (source.data.outputAssets?.length ? source.data.outputAssets : source.data.inputAssets ?? [])
      .filter(ref => ref.kind === 'video');
    if (refs.length > 0) {
      return { found: true, durationSec: resolveVideoAssetDurationSec(refs[0], assets) };
    }
    if (!plannedUpstream) {
      plannedUpstream = {
        found: true,
        durationSec: source.type === 'video' ? positiveFinite(source.data.durationSec) : undefined,
      };
    }
  }
  const ownVideo = node.data.inputAssets?.find(ref => ref.kind === 'video');
  if (ownVideo) {
    return { found: true, durationSec: resolveVideoAssetDurationSec(ownVideo, assets) };
  }
  return plannedUpstream ?? { found: false };
}

export function isVideoConditionedEstimate(node: CanvasNode, canvas?: CanvasDocument): boolean {
  if (node.type !== 'video') return false;
  const incoming = getOrderedIncomingEntries(canvas, node.id);
  const videoMode = resolveCanvasVideoMode(canvas, node, collectDirectImageCount(node, incoming) > 0);
  return videoMode === 'video-to-video' || videoMode === 'video-extend';
}

export function buildMediaEstimateRequest(
  node: CanvasNode,
  model: ModelDescriptor,
  canvas?: CanvasDocument,
  projectRatio?: string,
  assets?: readonly AssetRef[],
): MediaEstimateRequest | undefined {
  if ((model.priceUnit && node.type !== 'video') || isLiteModelId(model.id)) return;
  const { resolution, durationSec, generateAudio, aspectRatio, mode, inputAssets } = node.data;
  if (!resolution) return;
  const spec = { model: model.id, resolution, aspectRatio: aspectRatio ?? projectRatio ?? '9:16' };

  if (node.type === 'image') {
    const hasMedia = inputAssets?.length || canvas?.edges.some(edge => edge.target === node.id &&
      canvas.nodes.some(source => source.id === edge.source && ['image', 'video', 'stage3d', 'editor'].includes(source.type)));
    if (hasMedia || normalizeImageMode(mode, model.id) !== 'text-to-image') return;
    return spec;
  }

  if (node.type !== 'video' || !durationSec || !Number.isSafeInteger(durationSec) || durationSec <= 0) return;
  const incoming = getOrderedIncomingEntries(canvas, node.id);
  const directImageCount = collectDirectImageCount(node, incoming);
  const videoMode = resolveCanvasVideoMode(canvas, node, directImageCount > 0);
  if (videoMode === 'lipsync' || videoMode === 'upscale') return;

  const base = { ...spec, duration: durationSec, generateAudio: generateAudio ?? false };
  if (videoMode === 'text-to-video') return base;

  const usesVideoInput = videoMode === 'video-to-video' || videoMode === 'video-extend';
  const inputImages = videoMode === 'video-extend' ? 0 : directImageCount;
  if (inputImages > MAX_ESTIMATE_INPUT_IMAGES) return;

  let inputVideoSeconds: number | undefined;
  if (usesVideoInput) {
    const primaryVideo = resolvePrimaryVideoDurationSec(node, incoming, assets);
    // Avoid under-quoting video-conditioned modes when the input video or its duration is unknown.
    if (!primaryVideo.found || primaryVideo.durationSec === undefined) return;
    const rounded = Math.ceil(primaryVideo.durationSec);
    if (rounded <= 0 || rounded > MAX_ESTIMATE_INPUT_VIDEO_SECONDS) return;
    inputVideoSeconds = rounded;
  }

  return {
    ...base,
    ...(inputImages > 0 ? { inputImages } : {}),
    ...(inputVideoSeconds !== undefined ? { inputVideoSeconds } : {}),
  };
}
