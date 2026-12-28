import type { CloudCatalogModelEntry } from './media.ts';
import { hasCloudMediaModels, normalizeCloudMediaModel } from './media.ts';

export type GuardedMediaModality = 'image' | 'video' | 'audio';

export interface AuthoredNodeLike {
  readonly id: string;
  readonly type?: string;
  readonly data?: Record<string, unknown>;
}

export interface CloudAvailableModelsSummary {
  readonly image: readonly string[];
  readonly video: readonly string[];
  readonly audio: {
    readonly tts: readonly string[];
    readonly music: readonly string[];
    readonly sfx: readonly string[];
  };
}

export type AuthoredModelViolationReason =
  | 'capability_not_model'
  | 'unavailable_model'
  | 'modality_mismatch';

export interface AuthoredModelViolation {
  readonly nodeId: string;
  readonly nodeType: GuardedMediaModality;
  readonly model: string;
  readonly normalizedModel: string;
  readonly reason: AuthoredModelViolationReason;
  readonly modalityUnavailable?: boolean;
  readonly message: string;
}

export interface AuthoredModelValidationResult {
  readonly ok: boolean;
  readonly violations: readonly AuthoredModelViolation[];
  readonly issues: ReadonlyArray<{ path: string; message: string }>;
  readonly availableModels?: CloudAvailableModelsSummary;
  readonly unavailableModalities?: readonly GuardedMediaModality[];
  readonly retryable?: boolean;
  readonly message: string;
}

const GUARDED_MEDIA_MODALITIES = new Set<string>(['image', 'video', 'audio']);

/**
 * Capability / mode slugs that LLMs frequently confuse with concrete media model IDs
 * (for example writing `model="sound-effects"` from capability docs instead of a live
 * model from `GET /api/opentv/models`).
 */
const NON_MODEL_CAPABILITY_SLUGS = new Set<string>([
  'sound-effects',
  'sound_effects',
  'sound-effect',
  'sound_effect',
  'text-to-sfx',
  'text-to-sound-effects',
  'sfx',
  'speech',
  'text-to-speech',
  'tts',
  'music',
  'text-to-music',
  'bgm',
  'text-to-image',
  'image-to-image',
  'text-to-video',
  'image-to-video',
  'first-last-frame',
  'first_last_frame',
  'remove-background',
  'relight',
  '3d-asset',
  '3d-world',
  'asr-transcribe',
  'native-audio',
]);

const SFX_HINT_RE = /(?:^|[-_/])(?:sfx|sound[-_]?effects?)(?:[-_/]|$)/i;

function stripCloudPrefix(modelId: string): string {
  return modelId.trim().replace(/^opendesign:/i, '');
}

export function isKnownNonModelCapabilitySlug(rawModel: string): boolean {
  const bare = stripCloudPrefix(rawModel).toLowerCase();
  return bare.length > 0 && NON_MODEL_CAPABILITY_SLUGS.has(bare);
}

function isSfxIntent(node: AuthoredNodeLike, bareLower: string): boolean {
  if (SFX_HINT_RE.test(bareLower)) return true;
  const data = node.data;
  if (!data) return false;
  const mode = typeof data.mode === 'string' ? data.mode.trim().toLowerCase() : '';
  const trackKind = typeof data.audioTrackKind === 'string' ? data.audioTrackKind.trim().toLowerCase() : '';
  return SFX_HINT_RE.test(mode) || trackKind === 'sfx' || mode === 'text-to-sfx' || mode === 'text-to-sound-effects';
}

export function summarizeCatalogModels(catalog: readonly CloudCatalogModelEntry[]): CloudAvailableModelsSummary {
  const image: string[] = [];
  const video: string[] = [];
  const tts: string[] = [];
  const music: string[] = [];
  const sfx: string[] = [];
  const seen = new Set<string>();

  for (const entry of catalog) {
    const bare = stripCloudPrefix(entry.id);
    if (!bare) continue;
    const dedupeKey = `${entry.modality}:${entry.audioSubKind ?? ''}:${bare.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    if (entry.modality === 'image') {
      image.push(bare);
    } else if (entry.modality === 'video') {
      video.push(bare);
    } else if (entry.modality === 'audio') {
      if (entry.audioSubKind === 'music') music.push(bare);
      else if (entry.audioSubKind === 'sfx') sfx.push(bare);
      else tts.push(bare);
    }
  }

  return { image, video, audio: { tts, music, sfx } };
}

function formatAudioAvailability(audio: CloudAvailableModelsSummary['audio']): string {
  const parts: string[] = [];
  if (audio.tts.length) parts.push(`tts=[${audio.tts.join(', ')}]`);
  if (audio.music.length) parts.push(`music=[${audio.music.join(', ')}]`);
  parts.push(audio.sfx.length ? `sfx=[${audio.sfx.join(', ')}]` : 'sfx=[] (none available)');
  return parts.join(', ');
}

export function hasAvailableModelsForModality(
  modality: GuardedMediaModality,
  summary: CloudAvailableModelsSummary | undefined,
): boolean {
  if (!summary) return false;
  if (modality === 'image') return summary.image.length > 0;
  if (modality === 'video') return summary.video.length > 0;
  return summary.audio.tts.length > 0 || summary.audio.music.length > 0 || summary.audio.sfx.length > 0;
}

function formatModalityAvailability(
  modality: GuardedMediaModality,
  summary: CloudAvailableModelsSummary | undefined,
): string {
  if (!summary) return '';
  if (modality === 'audio') {
    return ` Available audio models: ${formatAudioAvailability(summary.audio)}.`;
  }
  const list = modality === 'image' ? summary.image : summary.video;
  if (!list.length) return ` No cloud ${modality} models are currently available in this workspace.`;
  const shown = list.slice(0, 12).join(', ');
  const extra = list.length > 12 ? ` (+${list.length - 12} more)` : '';
  return ` Available ${modality} models: [${shown}${extra}].`;
}

/**
 * Validates authored canvas media nodes (`image`, `video`, `audio`) against both:
 * 1. Deterministic non-model capability slug guards (always active, even if catalog lookup failed), and
 * 2. The workspace's live authorized cloud catalog (when available).
 *
 * When `targetNodeIds` is provided (incremental operations), only nodes in that set are checked so
 * edits to unrelated nodes or deletions of broken nodes are never blocked.
 */
export function validateAuthoredNodeModels(
  nodes: readonly AuthoredNodeLike[],
  options: {
    readonly liveCatalog?: readonly CloudCatalogModelEntry[];
    readonly env?: NodeJS.ProcessEnv;
    readonly targetNodeIds?: ReadonlySet<string>;
  } = {},
): AuthoredModelValidationResult {
  const { liveCatalog, env = process.env, targetNodeIds } = options;
  const hasLiveCatalog = Boolean(liveCatalog && liveCatalog.length > 0);
  const liveByBare = new Map<string, CloudCatalogModelEntry>();
  if (liveCatalog) {
    for (const entry of liveCatalog) {
      const bare = stripCloudPrefix(entry.id).toLowerCase();
      if (bare && !liveByBare.has(bare)) liveByBare.set(bare, entry);
    }
  }
  const availableModels = hasLiveCatalog ? summarizeCatalogModels(liveCatalog!) : undefined;
  const violations: AuthoredModelViolation[] = [];

  for (const node of nodes) {
    if (targetNodeIds && !targetNodeIds.has(node.id)) continue;
    const rawType = String(node.type ?? node.data?.nodeType ?? '').trim().toLowerCase();
    if (!GUARDED_MEDIA_MODALITIES.has(rawType)) continue;
    const nodeType = rawType as GuardedMediaModality;
    const rawModel = typeof node.data?.model === 'string' ? node.data.model.trim() : '';
    if (!rawModel) continue;

    const bareRaw = stripCloudPrefix(rawModel);
    const bareLower = bareRaw.toLowerCase();
    const normalizedModel = normalizeCloudMediaModel(rawModel, env);
    const normalizedLower = normalizedModel.toLowerCase();
    const catalogMatch = liveByBare.get(normalizedLower) ?? liveByBare.get(bareLower);
    const modalityUnavailable = Boolean(availableModels && !hasAvailableModelsForModality(nodeType, availableModels));
    const noModalityGuidance =
      `No cloud ${nodeType} models are currently available in this workspace. Do not retry by guessing other ${nodeType} model IDs; inform the user that cloud ${nodeType} generation is unavailable in this workspace (check plan entitlement or workspace credits).`;

    if (!catalogMatch && isKnownNonModelCapabilitySlug(bareRaw)) {
      const sfxRequested = nodeType === 'audio' && isSfxIntent(node, bareLower);
      const noCloudSfx = !availableModels || availableModels.audio.sfx.length === 0;
      const guidance = modalityUnavailable
        ? noModalityGuidance
        : sfxRequested && noCloudSfx
          ? `No cloud sound-effects (sfx) model is currently available in this workspace.${formatModalityAvailability('audio', availableModels)} Omit SFX audio nodes (or use native video audio / BGM) instead of setting model="${rawModel}".`
          : `Use a concrete model ID from GET /api/opentv/models instead of capability/mode slug "${rawModel}".${formatModalityAvailability(nodeType, availableModels)}`;
      violations.push({
        nodeId: node.id,
        nodeType,
        model: rawModel,
        normalizedModel,
        reason: 'capability_not_model',
        ...(modalityUnavailable ? { modalityUnavailable: true } : {}),
        message: `Node "${node.id}" (${nodeType}, model="${rawModel}") is not a valid cloud model ID. ${guidance}`,
      });
      continue;
    }

    if (!hasLiveCatalog) continue;

    if (!catalogMatch) {
      const sfxRequested = nodeType === 'audio' && isSfxIntent(node, bareLower);
      const noCloudSfx = availableModels && availableModels.audio.sfx.length === 0;
      const guidance = modalityUnavailable
        ? noModalityGuidance
        : sfxRequested && noCloudSfx
          ? `No cloud sound-effects (sfx) model is currently available in this workspace.${formatModalityAvailability('audio', availableModels)} Omit SFX audio nodes or switch to an available cloud audio model.`
          : `Switch to an authorized model from GET /api/opentv/models.${formatModalityAvailability(nodeType, availableModels)}`;
      violations.push({
        nodeId: node.id,
        nodeType,
        model: rawModel,
        normalizedModel,
        reason: 'unavailable_model',
        ...(modalityUnavailable ? { modalityUnavailable: true } : {}),
        message: `Node "${node.id}" (${nodeType}, model="${rawModel}") is unavailable in this workspace's cloud model catalog. ${guidance}`,
      });
      continue;
    }

    if (catalogMatch.modality !== nodeType) {
      const guidance = modalityUnavailable
        ? ` ${noModalityGuidance}`
        : formatModalityAvailability(nodeType, availableModels);
      violations.push({
        nodeId: node.id,
        nodeType,
        model: rawModel,
        normalizedModel,
        reason: 'modality_mismatch',
        ...(modalityUnavailable ? { modalityUnavailable: true } : {}),
        message: `Node "${node.id}" (${nodeType}, model="${rawModel}") uses a "${catalogMatch.modality}" model on a "${nodeType}" node.${guidance}`,
      });
    }
  }

  if (violations.length === 0) {
    return { ok: true, violations: [], issues: [], availableModels, message: '' };
  }

  const unavailableModalities = [
    ...new Set(violations.filter((v) => v.modalityUnavailable).map((v) => v.nodeType)),
  ];
  const allModalityUnavailable = violations.every((v) => v.modalityUnavailable === true);
  const issues = violations.map((v) => ({
    path: `nodes.${v.nodeId}.data.model`,
    message: v.message,
  }));
  const summaryLines = violations.slice(0, 6).map((v) => v.message);
  const overflow = violations.length > 6 ? ` (+${violations.length - 6} more invalid node(s))` : '';
  return {
    ok: false,
    violations,
    issues,
    availableModels,
    ...(unavailableModalities.length > 0 ? { unavailableModalities } : {}),
    ...(allModalityUnavailable ? { retryable: false } : {}),
    message: `UNAVAILABLE_CLOUD_MODEL: ${summaryLines.join(' ')}${overflow}`,
  };
}

export interface AuthorModelTouchInput {
  readonly graph?: { readonly nodes?: readonly AuthoredNodeLike[] };
  readonly operations?: ReadonlyArray<{
    readonly op: string;
    readonly node?: AuthoredNodeLike;
    readonly nodeId?: string;
    readonly data?: Record<string, unknown>;
  }>;
}

/**
 * Computes which node IDs had their media model introduced or changed by an author request.
 * Returns `undefined` when the full graph was replaced (meaning all nodes should be validated),
 * or a concrete `Set<string>` (possibly empty) for incremental operations.
 */
export function collectTouchedModelNodeIds(input: AuthorModelTouchInput): Set<string> | undefined {
  if (input.graph) return undefined;
  const ops = input.operations ?? [];
  if (ops.some((op) => op.op === 'replace_graph')) return undefined;
  const touched = new Set<string>();
  for (const op of ops) {
    if (op.op === 'add_node' && op.node?.id) {
      touched.add(op.node.id);
    } else if (op.op === 'update_node' && op.nodeId && op.data) {
      if (
        'model' in op.data
        || 'modelId' in op.data
        || 'nodeType' in op.data
        || 'mode' in op.data
        || 'audioTrackKind' in op.data
      ) {
        touched.add(op.nodeId);
      }
    }
  }
  return touched;
}

export interface CatalogActorKey {
  readonly workspaceId: string;
  readonly memberId: string;
  readonly role: string;
  readonly appUserId?: string;
}

/**
 * Short-TTL per-workspace+member catalog cache with in-flight deduplication and fail-open behavior
 * so burst SuperAgent authoring calls do not stampede AMR or fail on transient catalog hiccups.
 * Never caches a catalog snapshot with zero media models (only hardcoded text models).
 */
export function createCachedCatalogLoader(
  fetchCatalog: (actor: CatalogActorKey) => Promise<readonly CloudCatalogModelEntry[]>,
  options: { readonly ttlMs?: number; readonly maxEntries?: number; readonly now?: () => number } = {},
): (actor: CatalogActorKey) => Promise<readonly CloudCatalogModelEntry[] | undefined> {
  const ttlMs = options.ttlMs ?? 30_000;
  const maxEntries = options.maxEntries ?? 256;
  const now = options.now ?? (() => Date.now());
  const cache = new Map<string, { expiresAt: number; models: readonly CloudCatalogModelEntry[] }>();
  const inFlight = new Map<string, Promise<readonly CloudCatalogModelEntry[] | undefined>>();

  return async (actor: CatalogActorKey): Promise<readonly CloudCatalogModelEntry[] | undefined> => {
    const key = `${actor.workspaceId}:${actor.memberId}:${actor.role}:${actor.appUserId ?? ''}`;
    const ts = now();
    const hit = cache.get(key);
    if (hit && hit.expiresAt > ts) {
      return hit.models;
    }
    const existing = inFlight.get(key);
    if (existing) return existing;

    const task = (async (): Promise<readonly CloudCatalogModelEntry[] | undefined> => {
      try {
        const models = await fetchCatalog(actor);
        if (Array.isArray(models) && models.length > 0) {
          if (hasCloudMediaModels(models)) {
            if (cache.size >= maxEntries) {
              const oldestKey = cache.keys().next().value;
              if (oldestKey !== undefined) cache.delete(oldestKey);
            }
            cache.set(key, { expiresAt: now() + ttlMs, models });
          }
          return models;
        }
        return undefined;
      } catch {
        return undefined;
      } finally {
        inFlight.delete(key);
      }
    })();

    inFlight.set(key, task);
    return task;
  };
}
