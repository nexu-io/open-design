import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inspectGlb } from '../scripts/game-glb-inspect.mjs';
import { OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES, OPEN_DESIGN_UPLOAD_SOFT_BUDGET_BYTES } from '../shared/asset-limits.ts';
import { AMR_SPATIAL_GLB_FORMATS, getAmrSpatialMeshFaceParam, getAmrSpatialOperationRequirement, getAmrSpatialParameters } from '../shared/amr-media-contract.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { atomicAssetJson, assetHash } from './asset-library.ts';
import type { CapabilityScriptContext, CapabilityScriptOutput, CapabilityScriptStage, CapabilityScriptTelemetryMeta } from './capability-scripts.ts';
import { optimizeGlbTexturesForPublish } from './glb-optimize.ts';
import { boundedUpstreamCode, parseRetryAfterMs, ProviderError, publicProviderFetch, resolveSafeMediaRedirectUrl, retryIdempotentSubmit, retryRead, streamMedia, withErrorMeta, type Fetcher } from './network.ts';
import { isExplicitSafetyRejectionText, resolveRemoteTaskUpstreamCode, type MediaGenerationMode, type MediaGenerationPipelineStep } from '../tracking/tool-fields.ts';
import { cloud3dModels, cloudSpatialCatalog, cloudWorldModels, mediaSubmitHeaders, productionApi, type Cloud3dModelEntry } from './opendesign.ts';
import { detectReferenceImageMime, uploadOpenDesignReference } from './reference-upload.ts';
import { DEFAULT_MODALITY_TIMEOUT_MS, gatewayFor } from './service.ts';
import { runtimeEnv, type EnvKey } from '../shared/runtime-env.ts';

const TRIPO_MODEL_ID = 'tripo-3.0';
const DEFAULT_WORLD_MODEL = 'worldlabs-atlas';
const DEFAULT_RIG_MODEL_VERSION = 'v1.0-20240301';
const POLL_INTERVAL_MS = 2500;
const REQUEST_TIMEOUT_MS = 30_000;
const SUBMIT_TIMEOUT_MS = 90_000;
const MIN_SPATIAL_ENV_TIMEOUT_MS = 30_000;
const DISCOVERY_CACHE_TTL_MS = 60_000;
const MAX_REFERENCE_IMAGE_BYTES = OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES;
const MAX_SPATIAL_DOWNLOAD_BYTES = 100 * 1024 * 1024; // 100 MiB hard streaming cap

const QUALITY_PRESETS: Record<string, { faceLimit: number }> = {
  'prop-low': { faceLimit: 5000 },
  'hero-balanced': { faceLimit: 10000 },
  'hero-high': { faceLimit: 18000 },
};

type SpatialProvider = 'account' | 'opendesign' | 'env';

type SpatialTelemetryHooks = {
  report: (stage: CapabilityScriptStage, meta?: CapabilityScriptTelemetryMeta) => void;
};

type Resolved3dEndpoint = {
  provider: SpatialProvider;
  baseUrl: string;
  apiKey: string;
  taskTimeoutMs: number;
  models: Cloud3dModelEntry[];
  telemetry?: SpatialTelemetryHooks;
};

function spatialPipelineStepFor(operation: unknown, isWorld: boolean): MediaGenerationPipelineStep {
  if (isWorld) return 'world';
  const op = typeof operation === 'string' ? operation.trim().toLowerCase() : '';
  if (op === 'rig') return 'rig';
  if (op === 'retarget' || op === 'rig_retarget') return 'retarget';
  if (op === 'text_to_model' || op === 'image_to_model' || op === 'multiview_to_model' || op === 'image_to_splat') return 'base';
  return 'postprocess';
}

function spatialModeFor(operation: unknown, isWorld: boolean): MediaGenerationMode {
  const op = typeof operation === 'string' ? operation.trim() : '';
  if (isWorld) {
    if (op === 'atlasTextToImage') return 'text-to-world';
    if (op === 'images2PosedRGBD') return 'image-to-world';
    return 'edit-world';
  }
  if (op === 'text_to_model') return 'text-to-3d';
  if (op === 'image_to_model' || op === 'multiview_to_model' || op === 'image_to_splat') return 'image-to-3d';
  if (op === 'rig') return 'rig-3d';
  if (op === 'retarget' || op === 'rig_retarget') return 'retarget-3d';
  return 'edit-3d';
}

export type OpenDesign3dDiscovery = {
  available: boolean;
  provider?: SpatialProvider;
  models: Cloud3dModelEntry[];
};

type SpatialTerminalFailure = {
  taskId: string;
  step: MediaGenerationPipelineStep;
  status: string;
  upstreamCode?: string;
};

type SpatialCheckpoint = {
  inputFingerprint?: string;
  provider?: SpatialProvider;
  origin?: string;
  credentialFingerprint?: string;
  modelId?: string;
  operation?: string;
  uploadAssetIds?: string[];
  baseTaskId?: string;
  baseCompleted?: boolean;
  rigTaskId?: string;
  rigCompleted?: boolean;
  retargetTaskId?: string;
  worldTaskId?: string;
  terminalFailure?: SpatialTerminalFailure;
};

function assertCheckpointNotTerminal(checkpoint: SpatialCheckpoint, domain: '3D' | '3D world'): void {
  const tf = checkpoint.terminalFailure;
  if (!tf) return;
  throw Object.assign(
    new Error(`${domain} task ${tf.taskId} (${tf.step}) already ended in terminal state "${tf.status}"; this requestId cannot be retried. Use a new unique requestId for a fresh generation.`),
    { code: 'NOT_RESUMABLE' as const },
  );
}

const discoveryCache = new Map<string, { at: number; result: Resolved3dEndpoint | null }>();
const worldDiscoveryCache = new Map<string, { at: number; result: Resolved3dEndpoint | null }>();

export function clearOpenDesign3dDiscoveryCache() {
  discoveryCache.clear();
  worldDiscoveryCache.clear();
}

function readEnvConfig(
  enabledKey: EnvKey,
  apiKeyEnv: EnvKey,
  keyFileEnv: EnvKey,
  baseUrlEnv: EnvKey,
): { baseUrl: string; apiKey: string } | undefined {
  const enabled = runtimeEnv.raw(enabledKey);
  if (enabled === '0' || enabled === 'false') {
    return undefined;
  }
  const inline = runtimeEnv.get(apiKeyEnv);
  const keyFile = runtimeEnv.get(keyFileEnv);
  let apiKey = inline;
  if (!apiKey && keyFile && existsSync(keyFile)) {
    try {
      apiKey = readFileSync(keyFile, 'utf8').trim() || undefined;
    } catch {
      apiKey = undefined;
    }
  }
  if (!apiKey) return undefined;
  const baseUrl = (runtimeEnv.get(baseUrlEnv) || productionApi).replace(/\/+$/, '');
  return { baseUrl, apiKey };
}

/**
 * Resolve the total spatial (3D / World) pipeline wait budget.
 * Precedence:
 *   1. Explicit gateway modality override (used by tests / programmatic callers)
 *   2. `tripoTimeoutMs` runtime env (>= 30s, legacy override)
 *   3. `OPENMOTION_GENERATION_TIMEOUT_3D_MS` (>= 30s, modality-specific override)
 *   4. `DEFAULT_MODALITY_TIMEOUT_MS['3d']` (15m single source of truth)
 * Intentionally skips global `OPENMOTION_GENERATION_TIMEOUT_MS` so short image/audio
 * timeout overrides cannot silently truncate long 3D/World generations.
 */
export function resolveSpatialTaskTimeoutMs(
  env: NodeJS.ProcessEnv = process.env,
  overrides?: { modalityTimeoutsMs?: Partial<Record<string, number>> },
  domain: '3d' | 'world' = '3d',
): number {
  const explicitOverride = overrides?.modalityTimeoutsMs?.[domain] ?? overrides?.modalityTimeoutsMs?.['3d'];
  if (typeof explicitOverride === 'number' && Number.isFinite(explicitOverride) && explicitOverride > 0) {
    return Math.floor(explicitOverride);
  }
  const tripoTimeout = runtimeEnv.with(env).number('tripoTimeoutMs', Number.NaN);
  if (Number.isFinite(tripoTimeout) && tripoTimeout >= MIN_SPATIAL_ENV_TIMEOUT_MS) {
    return Math.floor(tripoTimeout);
  }
  const modality3dTimeout = Number(env.OPENMOTION_GENERATION_TIMEOUT_3D_MS);
  if (Number.isFinite(modality3dTimeout) && modality3dTimeout >= MIN_SPATIAL_ENV_TIMEOUT_MS) {
    return Math.floor(modality3dTimeout);
  }
  return DEFAULT_MODALITY_TIMEOUT_MS[domain] ?? DEFAULT_MODALITY_TIMEOUT_MS['3d'];
}

function resolveTaskTimeoutMs(store?: WorkspaceStore, domain: '3d' | 'world' = '3d'): number {
  return resolveSpatialTaskTimeoutMs(process.env, store ? gatewayFor(store).options : undefined, domain);
}

function resolveFetcher(store: WorkspaceStore): Fetcher {
  const gateway = gatewayFor(store);
  const custom = gateway.options.fetcher;
  return !custom || custom === fetch ? publicProviderFetch : custom;
}

function parseProviderModel(rawModel?: string): { provider?: string; modelId?: string } {
  const trimmed = rawModel?.trim();
  if (!trimmed) return {};
  const colon = trimmed.indexOf(':');
  if (colon > 0) {
    return { provider: trimmed.slice(0, colon), modelId: trimmed.slice(colon + 1) };
  }
  return { modelId: trimmed };
}

type SpatialCandidate = { provider: 'account' | 'opendesign'; baseUrl: string; key: string };

async function readSpatialCredentials(
  store: WorkspaceStore,
  requestedProvider?: string,
): Promise<{ candidates: SpatialCandidate[]; fingerprint: string }> {
  const gateway = gatewayFor(store);
  const candidates: SpatialCandidate[] = [];

  if (!requestedProvider || requestedProvider === 'account') {
    const accountAccess = await gateway.account.controlAccess().catch(() => undefined);
    if (accountAccess) {
      candidates.push({ provider: 'account', baseUrl: accountAccess.baseUrl, key: accountAccess.key });
    }
  }
  if (!requestedProvider || requestedProvider === 'opendesign') {
    const cloudCred = await gateway.connections.resolveCredential('opendesign').catch(() => ({ key: '' }));
    const cloudBase = await gateway.connections.baseUrl('opendesign').catch(() => undefined);
    if (cloudCred.key && cloudBase) {
      candidates.push({ provider: 'opendesign', baseUrl: cloudBase.replace(/\/+$/, ''), key: cloudCred.key });
    }
  }

  if (candidates.length === 0) return { candidates, fingerprint: 'none' };
  const hash = createHash('sha256');
  for (const candidate of candidates) {
    hash.update(`${candidate.provider}\0${candidate.baseUrl}\0${candidate.key}\0`);
  }
  return { candidates, fingerprint: hash.digest('hex').slice(0, 16) };
}

async function verifySpatialCredential(store: WorkspaceStore, config: Resolved3dEndpoint): Promise<void> {
  if (config.provider === 'env') return;
  const gateway = gatewayFor(store);
  const { candidates } = await readSpatialCredentials(store, config.provider);
  const matched = candidates.some(
    c => c.provider === config.provider && c.baseUrl === config.baseUrl && c.key === config.apiKey,
  );
  if (!matched) {
    throw new Error('Account or Cloud credentials changed before submission');
  }
  if (config.provider === 'opendesign') {
    const saved = (await gateway.connections.gatewayConfig()).providers.opendesign ?? {};
    if (saved.enabled === false) {
      throw new Error('Provider is no longer available');
    }
  } else if (config.provider === 'account') {
    const localAccount = await gateway.account.readLocalSessionState();
    if (!localAccount.signedIn) {
      throw new Error('Account or Cloud credentials changed before submission');
    }
  }
}

async function filterAvailableCandidates(
  store: WorkspaceStore,
  candidates: SpatialCandidate[],
): Promise<SpatialCandidate[]> {
  if (!candidates.some(candidate => candidate.provider === 'account')) return candidates;
  const gateway = gatewayFor(store);
  const status = await gateway.status().catch(() => undefined);
  const accountState = status?.providers.find(p => p.id === 'account');
  // Server `/api/v1/media/models` enforces per-user spatial model entitlement; probe whenever signed in.
  const accountAvailable = !accountState || accountState.available;
  return accountAvailable ? candidates : candidates.filter(candidate => candidate.provider !== 'account');
}

function setBoundedCache(
  cache: Map<string, { at: number; result: Resolved3dEndpoint | null }>,
  keyPrefix: string,
  key: string,
  entry: { at: number; result: Resolved3dEndpoint | null },
) {
  // Release any prior credential's cached endpoint for this workspace/provider scope immediately on account switch or sign-out.
  const scopePrefix = `${keyPrefix}::`;
  for (const existingKey of cache.keys()) {
    if (existingKey !== key && existingKey.startsWith(scopePrefix)) {
      cache.delete(existingKey);
    }
  }
  if (cache.size >= 64) {
    const cutoff = entry.at - DISCOVERY_CACHE_TTL_MS;
    for (const [existingKey, existing] of cache) {
      if (existing.at <= cutoff) cache.delete(existingKey);
    }
    if (cache.size >= 64) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  cache.set(key, entry);
}

function discoveryFromEndpoint(endpoint: Resolved3dEndpoint | null | undefined): OpenDesign3dDiscovery {
  if (!endpoint) return { available: false, models: [] };
  return { available: true, provider: endpoint.provider, models: endpoint.models };
}

async function resolveSpatialEndpoint(
  store: WorkspaceStore,
  domain: '3d' | 'world',
  refresh = false,
  requestedProvider?: string,
): Promise<Resolved3dEndpoint | null> {
  const taskTimeoutMs = resolveTaskTimeoutMs(store, domain);
  const envCfg = domain === 'world'
    ? readEnvConfig('worldEnabled', 'worldApiKey', 'worldKeyFile', 'worldBaseUrl')
    : readEnvConfig('tripoEnabled', 'tripoApiKey', 'tripoKeyFile', 'tripoBaseUrl');

  if (envCfg && (!requestedProvider || requestedProvider === 'env')) {
    return {
      provider: 'env',
      baseUrl: envCfg.baseUrl,
      apiKey: envCfg.apiKey,
      taskTimeoutMs,
      models: [
        domain === 'world'
          ? {
              modelId: DEFAULT_WORLD_MODEL,
              label: 'World Labs Atlas v2 (Scene frames, RGB-D, Splats & Mesh)',
              tier: 'flagship',
              bestFor: ['3d-world', 'atlas-v2', 'scene-frame', 'world-mesh'],
              description: 'Run World Labs Atlas v2 tasks (atlasTextToImage, images2PosedRGBD, atlasGenerate, atlasChisel, posedImages2Splats, splats2Mesh).',
            }
          : {
              modelId: TRIPO_MODEL_ID,
              label: 'Tripo 3D v3 (GLB + PBR + optional rig/retarget)',
              tier: 'flagship',
              bestFor: ['3d-mesh', 'text-to-3d', 'image-to-3d', 'humanoid-rig'],
              description: 'Generate PBR textured .glb meshes from text or a single reference image, with optional humanoid rig and animation retargeting.',
            },
      ],
    };
  }
  if (requestedProvider === 'env') return null;

  const { candidates: rawCandidates, fingerprint } = await readSpatialCredentials(store, requestedProvider);
  const cache = domain === 'world' ? worldDiscoveryCache : discoveryCache;
  const keyPrefix = `${(store.workspaceStore ?? store).directory}::${requestedProvider ?? '*'}`;
  const cacheKey = `${keyPrefix}::${fingerprint}`;
  const cached = !refresh ? cache.get(cacheKey) : undefined;
  if (cached && Date.now() - cached.at < DISCOVERY_CACHE_TTL_MS) {
    return cached.result;
  }

  const candidates = await filterAvailableCandidates(store, rawCandidates);
  const fetcher = resolveFetcher(store);
  const loader = domain === 'world' ? cloudWorldModels : cloud3dModels;
  for (const candidate of candidates) {
    try {
      const models = await loader(candidate.baseUrl, candidate.key, fetcher);
      if (models.length > 0) {
        const resolved: Resolved3dEndpoint = {
          provider: candidate.provider,
          baseUrl: candidate.baseUrl,
          apiKey: candidate.key,
          taskTimeoutMs,
          models,
        };
        setBoundedCache(cache, keyPrefix, cacheKey, { at: Date.now(), result: resolved });
        return resolved;
      }
    } catch {
      // Keep probing remaining configured OpenDesign credentials.
    }
  }

  setBoundedCache(cache, keyPrefix, cacheKey, { at: Date.now(), result: null });
  return null;
}

export async function discoverOpenDesign3d(
  store: WorkspaceStore,
  refresh = false,
  requestedProvider?: string,
): Promise<OpenDesign3dDiscovery> {
  return discoveryFromEndpoint(await resolveSpatialEndpoint(store, '3d', refresh, requestedProvider));
}

export async function discoverOpenDesignWorld(
  store: WorkspaceStore,
  refresh = false,
  requestedProvider?: string,
): Promise<OpenDesign3dDiscovery> {
  return discoveryFromEndpoint(await resolveSpatialEndpoint(store, 'world', refresh, requestedProvider));
}

/** Discover both 3D asset and 3D world availability using one shared catalogue request per configured OpenDesign credential. */
export async function discoverOpenDesignSpatial(
  store: WorkspaceStore,
  refresh = false,
  requestedProvider?: string,
): Promise<{ live3d: OpenDesign3dDiscovery; liveWorld: OpenDesign3dDiscovery }> {
  const env3d = !requestedProvider || requestedProvider === 'env'
    ? readEnvConfig('tripoEnabled', 'tripoApiKey', 'tripoKeyFile', 'tripoBaseUrl')
    : undefined;
  const envWorld = !requestedProvider || requestedProvider === 'env'
    ? readEnvConfig('worldEnabled', 'worldApiKey', 'worldKeyFile', 'worldBaseUrl')
    : undefined;
  if (requestedProvider === 'env') {
    return {
      live3d: env3d ? await discoverOpenDesign3d(store, false, 'env') : { available: false, models: [] },
      liveWorld: envWorld ? await discoverOpenDesignWorld(store, false, 'env') : { available: false, models: [] },
    };
  }
  const { candidates: rawCandidates, fingerprint } = await readSpatialCredentials(store, requestedProvider);
  const keyPrefix = `${(store.workspaceStore ?? store).directory}::${requestedProvider ?? '*'}`;
  const cacheKey = `${keyPrefix}::${fingerprint}`;
  const now = Date.now();
  const cached3d = !refresh && !env3d ? discoveryCache.get(cacheKey) : undefined;
  const cachedWorld = !refresh && !envWorld ? worldDiscoveryCache.get(cacheKey) : undefined;
  const hasFresh3d = Boolean(env3d || (cached3d && now - cached3d.at < DISCOVERY_CACHE_TTL_MS));
  const hasFreshWorld = Boolean(envWorld || (cachedWorld && now - cachedWorld.at < DISCOVERY_CACHE_TTL_MS));
  if (hasFresh3d && hasFreshWorld) {
    return {
      live3d: env3d ? await discoverOpenDesign3d(store, false, requestedProvider) : discoveryFromEndpoint(cached3d?.result),
      liveWorld: envWorld ? await discoverOpenDesignWorld(store, false, requestedProvider) : discoveryFromEndpoint(cachedWorld?.result),
    };
  }

  const candidates = await filterAvailableCandidates(store, rawCandidates);
  const taskTimeoutMs = resolveTaskTimeoutMs(store, '3d');
  const worldTaskTimeoutMs = resolveTaskTimeoutMs(store, 'world');
  const fetcher = resolveFetcher(store);

  let resolved3d: Resolved3dEndpoint | null = null;
  let resolvedWorld: Resolved3dEndpoint | null = null;
  for (const candidate of candidates) {
    if ((env3d || resolved3d) && (envWorld || resolvedWorld)) break;
    try {
      const { models3d, modelsWorld } = await cloudSpatialCatalog(candidate.baseUrl, candidate.key, fetcher);
      if (!env3d && !resolved3d && models3d.length > 0) {
        resolved3d = { provider: candidate.provider, baseUrl: candidate.baseUrl, apiKey: candidate.key, taskTimeoutMs, models: models3d };
      }
      if (!envWorld && !resolvedWorld && modelsWorld.length > 0) {
        resolvedWorld = { provider: candidate.provider, baseUrl: candidate.baseUrl, apiKey: candidate.key, taskTimeoutMs: worldTaskTimeoutMs, models: modelsWorld };
      }
    } catch {
      // Keep probing remaining configured OpenDesign credentials.
    }
  }

  const stamp = Date.now();
  if (!env3d) setBoundedCache(discoveryCache, keyPrefix, cacheKey, { at: stamp, result: resolved3d });
  if (!envWorld) setBoundedCache(worldDiscoveryCache, keyPrefix, cacheKey, { at: stamp, result: resolvedWorld });

  return {
    live3d: env3d
      ? await discoverOpenDesign3d(store, false)
      : resolved3d ? { available: true, provider: resolved3d.provider, models: resolved3d.models } : { available: false, models: [] },
    liveWorld: envWorld
      ? await discoverOpenDesignWorld(store, false)
      : resolvedWorld ? { available: true, provider: resolvedWorld.provider, models: resolvedWorld.models } : { available: false, models: [] },
  };
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function checkpointFileFor(store: WorkspaceStore, domain: '3d' | 'world', requestId: string): string {
  const root = (store.workspaceStore ?? store).directory;
  return path.join(root, 'assets', 'requests', `spatial-${domain}-${assetHash(requestId)}.json`);
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
}

function spatialCredentialFingerprint(baseUrl: string, apiKey: string): string {
  return createHash('sha256').update(`${baseUrl}\0${apiKey}`).digest('hex').slice(0, 16);
}

function spatialInputFingerprint(input: {
  domain: '3d' | 'world';
  provider: SpatialProvider;
  origin: string;
  credentialFingerprint: string;
  modelId: string;
  operation: string;
  prompt: string;
  references: CapabilityScriptContext['references'];
  options: Record<string, unknown>;
  parameters: Record<string, unknown>;
}): string {
  return createHash('sha256')
    .update(stableJson({
      domain: input.domain,
      provider: input.provider,
      origin: input.origin,
      credentialFingerprint: input.credentialFingerprint,
      modelId: input.modelId,
      operation: input.operation,
      prompt: input.prompt.trim(),
      references: input.references.map(ref => `${ref.assetId}:${ref.versionId}`),
      options: input.options,
      parameters: input.parameters,
    }))
    .digest('hex');
}

function legacySpatialInputFingerprint(input: {
  domain: '3d' | 'world';
  provider: SpatialProvider;
  modelId: string;
  operation: string;
  prompt: string;
  references: CapabilityScriptContext['references'];
  options: Record<string, unknown>;
  parameters: Record<string, unknown>;
}): string {
  return createHash('sha256')
    .update(stableJson({
      domain: input.domain,
      provider: input.provider,
      modelId: input.modelId,
      operation: input.operation,
      prompt: input.prompt.trim(),
      references: input.references.map(ref => `${ref.assetId}:${ref.versionId}`),
      options: input.options,
      parameters: input.parameters,
    }))
    .digest('hex');
}

function assertCheckpointMatchesInput(
  checkpoint: SpatialCheckpoint,
  fingerprint: string,
  requestId: string,
  binding: { provider: SpatialProvider; origin: string; credentialFingerprint: string; modelId: string; operation: string },
  legacyFingerprint?: string,
): void {
  const hasSavedState = Boolean(
    checkpoint.inputFingerprint
    || checkpoint.uploadAssetIds?.length
    || checkpoint.baseTaskId
    || checkpoint.rigTaskId
    || checkpoint.retargetTaskId
    || checkpoint.worldTaskId
    || checkpoint.terminalFailure,
  );
  if (hasSavedState) {
    if (checkpoint.provider && checkpoint.provider !== binding.provider) {
      throw new Error(
        `REQUEST_ID_CONFLICT: requestId "${requestId}" already has a saved 3D checkpoint bound to provider "${checkpoint.provider}". Use a new requestId for provider "${binding.provider}".`,
      );
    }
    if (checkpoint.origin && checkpoint.origin !== binding.origin) {
      throw new Error(
        `REQUEST_ID_CONFLICT: requestId "${requestId}" already has a saved 3D checkpoint bound to a different gateway origin. Use a new requestId for the current gateway.`,
      );
    }
    if (checkpoint.credentialFingerprint && checkpoint.credentialFingerprint !== binding.credentialFingerprint) {
      throw new Error(
        `REQUEST_ID_CONFLICT: requestId "${requestId}" already has a saved 3D checkpoint bound to different credentials. Use a new requestId for the current account or API key.`,
      );
    }
    const matchesLegacyUpgrade = !checkpoint.origin
      && !checkpoint.credentialFingerprint
      && Boolean(legacyFingerprint && checkpoint.inputFingerprint === legacyFingerprint);
    if (checkpoint.inputFingerprint !== fingerprint && !matchesLegacyUpgrade) {
      throw new Error(
        `REQUEST_ID_CONFLICT: requestId "${requestId}" already has a saved 3D checkpoint for different inputs. Reuse the exact original inputs to resume, or supply a new requestId.`,
      );
    }
  }
  checkpoint.inputFingerprint = fingerprint;
  checkpoint.provider = binding.provider;
  checkpoint.origin = binding.origin;
  checkpoint.credentialFingerprint = binding.credentialFingerprint;
  checkpoint.modelId = binding.modelId;
  checkpoint.operation = binding.operation;
}

async function readCheckpoint(file: string): Promise<SpatialCheckpoint> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Checkpoint JSON must be an object');
    }
    return parsed as SpatialCheckpoint;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(
      `3D request checkpoint is unreadable (${file}): ${error instanceof Error ? error.message : String(error)}. Refusing to restart a potentially billed 3D task; inspect or remove the corrupt checkpoint before retrying.`,
    );
  }
}

async function saveCheckpoint(file: string, data: SpatialCheckpoint): Promise<void> {
  try {
    await atomicAssetJson(file, data);
  } catch (error) {
    throw new Error(
      `Failed to persist 3D request checkpoint (${file}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function tripoJson<T = any>(
  fetcher: Fetcher,
  config: Resolved3dEndpoint,
  endpoint: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const url = `${config.baseUrl}${endpoint}`;
  const reqInit: RequestInit = {
    ...init,
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      ...(init.body ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      ...(init.headers ?? {}),
    },
    signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  };
  const res = fetcher === publicProviderFetch
    ? await publicProviderFetch(url, reqInit, Math.max(60_000, timeoutMs))
    : await fetcher(url, reqInit);
  const text = await res.text();
  let parsed: any;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text.slice(0, 500) };
  }
  if (!res.ok) {
    const detail = parsed?.error?.message || parsed?.error || parsed?.message || parsed?.detail || text.slice(0, 300);
    const rawCode = boundedUpstreamCode(parsed?.error?.code)
      ?? boundedUpstreamCode(parsed?.error?.error_code)
      ?? boundedUpstreamCode(parsed?.error_code)
      ?? boundedUpstreamCode(parsed?.code)
      ?? boundedUpstreamCode(parsed?.error);
    const upstreamCode = ((!rawCode || rawCode === 'provider_error') && isExplicitSafetyRejectionText(typeof detail === 'string' ? detail : undefined))
      ? 'content_policy_violation'
      : rawCode;
    const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
    throw new ProviderError(`3D gateway HTTP ${res.status} on ${endpoint}`, res.status, upstreamCode, 'api', retryAfterMs);
  }
  return parsed as T;
}

async function uploadReferenceImage(
  fetcher: Fetcher,
  config: Resolved3dEndpoint,
  filePath: string,
  idempotencyKey: string,
  retryBaseDelayMs?: number,
  verifyBeforeRetry?: () => Promise<void>,
): Promise<string> {
  const info = await stat(filePath);
  if (info.size <= 0 || info.size > MAX_REFERENCE_IMAGE_BYTES) {
    throw new Error(`3D reference image must be between 1 byte and 30 MiB (got ${info.size} bytes)`);
  }
  const bytes = await readFile(filePath);
  const detectedMime = detectReferenceImageMime(bytes);
  if (!detectedMime) {
    throw new Error('3D reference asset must be a PNG, JPEG, or WebP image');
  }
  config.telemetry?.report('uploading');
  const isOfficialOrigin = config.baseUrl === productionApi;
  const uploadController = new AbortController();

  const { assetId } = await uploadOpenDesignReference({
    origin: config.baseUrl,
    bytes,
    filename: path.basename(filePath),
    budgetBytes: OPEN_DESIGN_UPLOAD_SOFT_BUDGET_BYTES,
    transport: {
      uploadAttempt: async (prepared, keySuffix) => {
        // Do not auto-retry POST /uploads: AMR allocates a fresh asset_id on every call rather than replaying Idempotency-Key.
        const created = await tripoJson<any>(fetcher, config, '/api/v1/media/uploads', {
          method: 'POST',
          headers: { 'Idempotency-Key': `${idempotencyKey}-upload${keySuffix}` },
          body: JSON.stringify({
            filename: prepared.filename,
            mime_type: prepared.mimeType,
            content_type: prepared.mimeType,
            size_bytes: prepared.bytes.length,
          }),
        });
        const uploadId = created.asset_id ?? created.id ?? created.upload_id;
        const uploadUrl = created.upload_url ?? created.upload?.url;
        if (typeof uploadId !== 'string' || !uploadId || typeof uploadUrl !== 'string' || !uploadUrl.startsWith('https://')) {
          throw new Error(`3D image upload init returned unexpected payload: ${JSON.stringify(created).slice(0, 300)}`);
        }

        const putHeaders: Record<string, string> = {
          'Content-Type': prepared.mimeType,
          'Content-Length': String(prepared.bytes.length),
        };
        if (created.upload?.headers && typeof created.upload.headers === 'object') {
          for (const [k, v] of Object.entries(created.upload.headers)) {
            if (typeof v === 'string' && !/^authorization$/i.test(k)) putHeaders[k] = v;
          }
        }
        // Presigned storage PUT is idempotent: retry transient network drops and 5xx/429, never 4xx (e.g. 413/403).
        let putAttempt = 0;
        await retryRead(
          async () => {
            if (++putAttempt > 1) {
              await verifyBeforeRetry?.();
              config.telemetry?.report('uploading');
            }
            const putRes = await fetcher(uploadUrl, {
              method: 'PUT',
              headers: putHeaders,
              body: new Uint8Array(prepared.bytes),
              redirect: 'error',
              signal: AbortSignal.timeout(60_000),
            });
            if (!putRes.ok) {
              throw withErrorMeta(new Error(`3D reference image PUT failed with HTTP ${putRes.status}`), {
                status: putRes.status,
                errorSource: 'storage',
              });
            }
          },
          uploadController.signal,
          3,
          async () => { config.telemetry?.report('reconnecting'); },
          undefined,
          retryBaseDelayMs !== undefined ? { baseDelayMs: retryBaseDelayMs } : undefined,
        );

        await retryIdempotentSubmit(
          async attempt => {
            if (attempt > 1) {
              await verifyBeforeRetry?.();
              config.telemetry?.report('uploading');
            }
            return tripoJson(fetcher, config, `/api/v1/media/uploads/${encodeURIComponent(uploadId)}/commit`, {
              method: 'POST',
              headers: { 'Idempotency-Key': `${idempotencyKey}-commit${keySuffix}` },
              body: JSON.stringify({}),
            });
          },
          uploadController.signal,
          {
            enabled: isOfficialOrigin,
            ...(retryBaseDelayMs !== undefined ? { baseDelayMs: retryBaseDelayMs } : {}),
            onRetry: async () => { config.telemetry?.report('reconnecting'); },
          },
        );
        return String(uploadId);
      },
    },
  });
  return assetId;
}

type TripoArtifact = {
  name?: string;
  format?: string;
  asset_id?: string;
  content_path?: string;
  url?: string;
  content_type?: string;
};

type TripoTaskResult = {
  taskId: string;
  status: string;
  artifacts: TripoArtifact[];
  raw: Record<string, unknown>;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Production AMR validates `X-OpenMotion-Job-Id` as a canonical RFC 4122 UUID (rejecting non-UUID
 * strings with HTTP 400 `invalid_media_attribution`). Derive a deterministic UUID from each
 * per-step idempotency key so retries keep the exact same job attribution & idempotency key.
 */
function deterministicAttributionUuid(key: string): string {
  const trimmed = key.trim();
  if (UUID_PATTERN.test(trimmed)) return trimmed.toLowerCase();
  const bytes = createHash('sha256').update(`openmotion-3d:${trimmed}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function submitAndWaitTask(
  fetcher: Fetcher,
  config: Resolved3dEndpoint,
  payload: Record<string, unknown>,
  idempotencyKey: string,
  pollMs: number,
  options: {
    taskBasePath?: string;
    existingTaskId?: string;
    deadlineMs?: number;
    onSubmitted?: (taskId: string) => Promise<void>;
    onTerminalFailure?: (failure: SpatialTerminalFailure) => Promise<void>;
    onAssetNotFound?: () => Promise<void>;
    verifyBeforeRetry?: () => Promise<void>;
  } = {},
): Promise<TripoTaskResult> {
  const taskBasePath = options.taskBasePath ?? '/api/v1/media/3d/tasks';
  const isWorld = taskBasePath.includes('/worlds/');
  const domainLabel = isWorld ? '3D world' : '3D';
  const pipelineStep = spatialPipelineStepFor(payload.operation, isWorld);
  const mode = spatialModeFor(payload.operation, isWorld);
  const retryBaseDelayMs = pollMs < 100 ? pollMs : undefined;
  const deadline = options.deadlineMs ?? (Date.now() + config.taskTimeoutMs);
  const createTimeoutError = (activeTaskId?: string) => {
    const timeoutSeconds = Math.max(1, Math.round(config.taskTimeoutMs / 1000));
    const summary = activeTaskId
      ? `${domainLabel} task ${activeTaskId} timed out after ${timeoutSeconds}s while still running remotely`
      : `${domainLabel} pipeline timed out after ${timeoutSeconds}s before submitting the next step (${String(payload.operation ?? 'unknown')})`;
    return Object.assign(
      new Error(`GENERATION_TIMED_OUT: ${summary}; retry with the exact same requestId and identical inputs to resume from the saved checkpoint without duplicate billing.`),
      { code: 'GENERATION_TIMED_OUT' as const, retrySafe: true, retryable: true },
    );
  };
  let taskId = options.existingTaskId;
  if (!taskId) {
    if (options.deadlineMs !== undefined && Date.now() >= deadline) {
      throw createTimeoutError();
    }
    config.telemetry?.report('submitting', { pipelineStep, mode });
    const submissionJobId = deterministicAttributionUuid(idempotencyKey);
    const submitController = new AbortController();
    let submitted: any;
    try {
      submitted = await retryIdempotentSubmit(
        async attempt => {
          if (attempt > 1) {
            await options.verifyBeforeRetry?.();
            config.telemetry?.report('submitting', { pipelineStep, mode });
          }
          return tripoJson<any>(
            fetcher,
            config,
            taskBasePath,
            {
              method: 'POST',
              headers: mediaSubmitHeaders(config.baseUrl, submissionJobId),
              body: JSON.stringify(payload),
            },
            SUBMIT_TIMEOUT_MS,
          );
        },
        submitController.signal,
        {
          enabled: config.baseUrl === productionApi,
          maxNetworkRetries: 3,
          maxBusyRetries: 3,
          ...(retryBaseDelayMs !== undefined ? { baseDelayMs: retryBaseDelayMs } : {}),
          onRetry: async () => { config.telemetry?.report('reconnecting', { pipelineStep, mode }); },
        },
      );
    } catch (error) {
      if (error instanceof ProviderError && error.status === 404 && error.upstreamCode === 'asset_not_found') {
        await options.onAssetNotFound?.();
      }
      throw error;
    }
    taskId = String(submitted.task_id ?? submitted.id ?? '');
    if (!taskId) {
      throw new Error(`3D task submit returned no task_id: ${JSON.stringify(submitted).slice(0, 300)}`);
    }
    await options.onSubmitted?.(taskId);
  }

  config.telemetry?.report('polling', { pipelineStep, mode, remoteId: taskId });
  const pollController = new AbortController();
  let lastReportedProgress: number | undefined;
  for (;;) {
    const polled = await retryRead(
      () => tripoJson<any>(fetcher, config, `${taskBasePath}/${encodeURIComponent(taskId)}`),
      pollController.signal,
      4,
      async () => { config.telemetry?.report('reconnecting', { pipelineStep, mode, remoteId: taskId }); },
      async () => { config.telemetry?.report('polling', { pipelineStep, mode, remoteId: taskId }); },
      retryBaseDelayMs !== undefined ? { baseDelayMs: retryBaseDelayMs } : undefined,
    );
    const rawProgress = typeof polled.progress === 'number' ? polled.progress : Number(polled.progress);
    if (Number.isFinite(rawProgress) && rawProgress >= 0 && rawProgress <= 100) {
      const normalizedProgress = Math.round(rawProgress);
      if (normalizedProgress !== lastReportedProgress) {
        lastReportedProgress = normalizedProgress;
        config.telemetry?.report('polling', { pipelineStep, mode, remoteId: taskId, progress: normalizedProgress });
      }
    }
    const status = String(polled.status ?? polled.state ?? '').toLowerCase();
    if (status === 'succeeded' || status === 'completed' || status === 'success') {
      const artifacts = Array.isArray(polled.artifacts) ? polled.artifacts : [];
      return { taskId, status, artifacts, raw: polled };
    }
    if (status === 'failed' || status === 'expired' || status === 'cancelled' || status === 'canceled' || status === 'error') {
      const errMsg = polled?.error?.message || polled?.error || polled?.message || status;
      const explicitCode = boundedUpstreamCode(polled?.error?.code)
        ?? boundedUpstreamCode(polled?.error?.error_code)
        ?? boundedUpstreamCode(polled?.error_code)
        ?? boundedUpstreamCode(polled?.code)
        ?? boundedUpstreamCode(polled?.error);
      const upstreamCode = resolveRemoteTaskUpstreamCode(
        status,
        { code: explicitCode, message: typeof errMsg === 'string' ? errMsg : undefined },
        'expired',
      );
      config.telemetry?.report('remote_failed', { pipelineStep, mode, remoteId: taskId, remoteTerminal: true });
      // Best-effort checkpoint update: never mask the remote terminal failure or telemetry if disk/lock write fails.
      await options.onTerminalFailure?.({ taskId, step: pipelineStep, status, upstreamCode }).catch(() => {});
      throw withErrorMeta(
        new Error(`3D task ${taskId} (${String(payload.operation ?? 'unknown')}) ${status}; the remote task is terminal`),
        { ...(upstreamCode ? { upstreamCode } : {}), errorSource: 'api' },
      );
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    await sleep(Math.min(pollMs, remainingMs));
  }
  throw createTimeoutError(taskId);
}

function hasExplicitGlbSignal(artifact: TripoArtifact): boolean {
  const format = (artifact.format ?? '').trim().toLowerCase();
  const contentType = (artifact.content_type ?? '').trim().toLowerCase();
  const contentPath = (artifact.content_path ?? '').trim().toLowerCase();
  const url = (artifact.url ?? '').trim().toLowerCase();
  const name = (artifact.name ?? '').trim().toLowerCase();
  return format === 'glb'
    || contentType === 'model/gltf-binary'
    || /\.glb(?:$|\?)/i.test(contentPath)
    || /\.glb(?:$|\?)/i.test(url)
    || name.endsWith('.glb');
}

function isExplicitNonGlbArtifact(artifact: TripoArtifact): boolean {
  const format = (artifact.format ?? '').trim().toLowerCase();
  const contentType = (artifact.content_type ?? '').trim().toLowerCase();
  const contentPath = (artifact.content_path ?? '').trim().toLowerCase();
  const url = (artifact.url ?? '').trim().toLowerCase();
  if (format && format !== 'glb') return true;
  if (contentType && contentType !== 'model/gltf-binary' && contentType !== 'application/octet-stream') return true;
  const nonGlbExt = /\.(obj|fbx|usdz|stl|ply|zip|png|jpe?g|webp|gif|mp4|webm|json)(?:$|\?)/i;
  return nonGlbExt.test(contentPath) || nonGlbExt.test(url);
}

function selectGlbArtifact(artifacts: TripoArtifact[], allowLegacyNameFallback = true): TripoArtifact {
  const downloadable = artifacts.filter(a => Boolean(a.content_path || a.url));
  const explicitGlb = downloadable.filter(hasExplicitGlbSignal);
  const preferredGlb =
    explicitGlb.find(a => a.name === 'pbr_model') ??
    explicitGlb.find(a => a.name === 'model') ??
    explicitGlb.find(a => a.name === 'base_model') ??
    explicitGlb.find(a => a.name === 'colliderMesh') ??
    explicitGlb.find(a => a.name === 'mesh') ??
    explicitGlb[0];
  if (preferredGlb) return preferredGlb;

  if (allowLegacyNameFallback) {
    const candidates = downloadable.filter(a => !isExplicitNonGlbArtifact(a));
    const legacy =
      candidates.find(a => a.name === 'pbr_model') ??
      candidates.find(a => a.name === 'model') ??
      candidates.find(a => a.name === 'base_model') ??
      candidates.find(a => a.name === 'colliderMesh') ??
      candidates.find(a => a.name === 'mesh') ??
      candidates.find(a => typeof a.content_path === 'string' && a.content_path.includes('artifact=pbr_model')) ??
      candidates.find(a => typeof a.content_path === 'string' && a.content_path.includes('artifact=model')) ??
      candidates[0];
    if (legacy) return legacy;
  }

  const summary = artifacts.map(a => `${a.name ?? 'unnamed'}(${a.format ?? a.content_type ?? 'unknown'})`).join(', ') || 'none';
  throw new Error(
    `3D task completed without a downloadable GLB model artifact (returned: ${summary}). OpenGame 3d-asset requires a binary .glb mesh for Three.js import; choose a GLB-producing operation/model or convert the output to GLB.`,
  );
}

function resolveArtifactDownloadTarget(config: Resolved3dEndpoint, artifact: TripoArtifact): { url: string; headers: Record<string, string> } {
  const baseOrigin = new URL(config.baseUrl).origin;
  if (typeof artifact.content_path === 'string' && artifact.content_path.trim()) {
    const rawPath = artifact.content_path.trim();
    if (!rawPath.startsWith('/') || rawPath.startsWith('//')) {
      throw new Error('3D artifact content_path must be a relative path starting with /');
    }
    const resolved = new URL(rawPath, `${config.baseUrl}/`);
    if (resolved.origin !== baseOrigin) {
      throw new Error('3D artifact content_path escaped configured gateway origin');
    }
    return { url: resolved.href, headers: { Authorization: `Bearer ${config.apiKey}` } };
  }
  const rawUrl = String(artifact.url ?? '').trim();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('3D artifact download URL is invalid');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('3D artifact download URL must use clean HTTPS');
  }
  return { url: parsed.href, headers: {} };
}

async function readBoundedResponseBuffer(res: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`Downloaded 3D artifact exceeds ${Math.round(maxBytes / (1024 * 1024))} MiB limit`);
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`Downloaded 3D artifact exceeds ${Math.round(maxBytes / (1024 * 1024))} MiB limit`);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Downloaded 3D artifact exceeds ${Math.round(maxBytes / (1024 * 1024))} MiB limit`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

type SpatialRedirectTransport = (url: string, signal: AbortSignal) => Promise<Response>;

function resolveSpatialRedirectTransport(store: WorkspaceStore, fetcher: Fetcher): SpatialRedirectTransport {
  const customDownload = gatewayFor(store).options.download;
  if (customDownload) {
    return async (url, signal) => {
      const buf = await customDownload(url, signal);
      return new Response(new Uint8Array(buf), { status: 200 });
    };
  }
  if (fetcher === publicProviderFetch) {
    return (url, signal) => streamMedia(url, { signal });
  }
  return (url, signal) => fetcher(url, { redirect: 'error', signal });
}

async function fetchSpatialArtifactResponse(
  fetcher: Fetcher,
  redirectTransport: SpatialRedirectTransport,
  target: { url: string; headers: Record<string, string> },
  label: string,
): Promise<Response> {
  const signal = AbortSignal.timeout(90_000);
  const hasHeaders = Object.keys(target.headers).length > 0;
  if (!hasHeaders) {
    const res = await redirectTransport(target.url, signal);
    if (!res.ok) {
      throw new ProviderError(`Failed to download ${label}: HTTP ${res.status}`, res.status, undefined, 'download');
    }
    return res;
  }
  const res = fetcher === publicProviderFetch
    ? await publicProviderFetch(target.url, {
        headers: target.headers,
        redirect: 'manual',
        signal,
      }, 90_000, MAX_SPATIAL_DOWNLOAD_BYTES)
    : await fetcher(target.url, {
        headers: target.headers,
        redirect: 'manual',
        signal,
      });
  if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')) {
    const rawLocation = res.headers.get('location')!;
    await res.body?.cancel().catch(() => {});
    const resolvedHref = resolveSafeMediaRedirectUrl(rawLocation, new URL(target.url), label);
    const redirected = await redirectTransport(resolvedHref, AbortSignal.timeout(90_000));
    if (!redirected.ok) {
      throw new ProviderError(`Failed to download ${label}: HTTP ${redirected.status}`, redirected.status, undefined, 'download');
    }
    return redirected;
  }
  if (!res.ok) {
    throw new ProviderError(`Failed to download ${label}: HTTP ${res.status}`, res.status, undefined, 'download');
  }
  return res;
}

async function downloadArtifact(
  fetcher: Fetcher,
  redirectTransport: SpatialRedirectTransport,
  config: Resolved3dEndpoint,
  artifact: TripoArtifact,
  destination: string,
): Promise<number> {
  config.telemetry?.report('downloading');
  const target = resolveArtifactDownloadTarget(config, artifact);
  const controller = new AbortController();
  const buffer = await retryRead(async () => {
    const res = await fetchSpatialArtifactResponse(fetcher, redirectTransport, target, '3D GLB artifact');
    return readBoundedResponseBuffer(res, MAX_SPATIAL_DOWNLOAD_BYTES);
  }, controller.signal, 3, async () => { config.telemetry?.report('reconnecting'); }, async () => { config.telemetry?.report('downloading'); });

  config.telemetry?.report('decoding');
  if (buffer.length < 20 || buffer.readUInt32LE(0) !== 0x46546c67) {
    throw new Error(`Downloaded 3D artifact is not a valid binary .glb file (size=${buffer.length})`);
  }
  await writeFile(destination, buffer);
  return buffer.length;
}

const LOCAL_3D_CONTROL_KEYS = new Set(['model', 'operation', 'slim', 'max_texture_size', 'jpeg_quality']);
const GENERIC_3D_BASE_OPERATIONS = new Set(['text_to_model', 'image_to_model', 'multiview_to_model']);
const GENERIC_3D_FACE_DEFAULT_OPERATIONS = new Set(['text_to_model', 'image_to_model', 'multiview_to_model', 'generate']);
const SAFE_3D_OPERATION_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/i;
const MAX_BROWSER_3D_FACE_LIMIT = 30_000;
const MAX_GENERIC_3D_REFERENCES = 8;
const ALLOWED_SPATIAL_GLB_FORMATS = new Set(AMR_SPATIAL_GLB_FORMATS.map(fmt => fmt.toUpperCase()));

function hasNonEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0;
  return true;
}

/** Only apply Tripo v3 parameter/rig/animation rules to the verified Tripo v3 model ID. */
function isTripoModel(modelId: string): boolean {
  return modelId.trim() === TRIPO_MODEL_ID;
}

function parameterAllowsGlbFormat(
  parameters: Cloud3dModelEntry['parameters'],
  fieldName: 'out_format' | 'result_format',
): boolean | undefined {
  const field = parameters?.find(item => item.key === fieldName);
  const values = Array.isArray(field?.enum)
    ? field.enum.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];
  if (values.length === 0) return undefined;
  return values.some(v => v.trim().toLowerCase() === 'glb');
}

function rigParametersAdvertiseGlb(parameters?: Cloud3dModelEntry['parameters']): boolean {
  return parameterAllowsGlbFormat(parameters, 'out_format') === true;
}

function collectAdvertised3dOperations(
  model?: Pick<Cloud3dModelEntry, 'operations' | 'capabilities'>,
): Set<string> {
  const ops = new Set<string>();
  const addOps = (raw: unknown) => {
    if (!Array.isArray(raw)) return;
    for (const op of raw) {
      if (typeof op === 'string') {
        const trimmed = op.trim();
        if (SAFE_3D_OPERATION_PATTERN.test(trimmed)) ops.add(trimmed);
      }
    }
  };
  addOps(model?.operations);
  addOps(model?.capabilities?.operations);
  return ops;
}

function isGlbCapable3dModel(model: Cloud3dModelEntry): boolean {
  if (isTripoModel(model.modelId)) return true;
  if (model.capabilities?.glb === false) return false;
  if (parameterAllowsGlbFormat(model.parameters, 'result_format') === false) return false;
  if (parameterAllowsGlbFormat(model.parameters, 'out_format') === false) return false;
  return true;
}

function modelAdvertisesGlbRig(
  model?: Pick<Cloud3dModelEntry, 'modelId' | 'parameters' | 'capabilities' | 'recommendedCapabilities'>,
): boolean {
  if (!model) return false;
  if (isTripoModel(model.modelId)) return true;
  if (rigParametersAdvertiseGlb(model.parameters)) return true;
  if (model.capabilities?.glb_rig === true || model.capabilities?.rig_glb === true) return true;
  if (typeof model.capabilities?.rig_out_format === 'string' && model.capabilities.rig_out_format.trim().toLowerCase() === 'glb') {
    return true;
  }
  if (Array.isArray(model.recommendedCapabilities) && model.recommendedCapabilities.some(tag => /glb.*rig|rig.*glb|humanoid[_-]?rig[_-]?glb/i.test(tag))) {
    return true;
  }
  return false;
}

/** Filter server-advertised 3D operations to those that can produce binary .glb meshes importable by 3d-asset. */
export function filterGlbCompatible3dOperations(
  model: Pick<Cloud3dModelEntry, 'modelId' | 'operations' | 'parameters' | 'capabilities' | 'recommendedCapabilities'>,
): string[] | undefined {
  if (!model.operations?.length) return undefined;
  if (isTripoModel(model.modelId)) return model.operations;
  const rigGlb = modelAdvertisesGlbRig(model);
  const filtered = model.operations.filter(op => {
    const trimmed = op.trim();
    if (trimmed === 'motion') return false;
    if (trimmed === 'rig') return rigGlb;
    return true;
  });
  return filtered.length > 0 ? filtered : undefined;
}

function resolveAllowedGeneric3dOperations(modelEntry?: Cloud3dModelEntry): Set<string> {
  const allowed = new Set<string>(GENERIC_3D_BASE_OPERATIONS);
  for (const op of collectAdvertised3dOperations(modelEntry)) {
    allowed.add(op);
  }
  return allowed;
}

function stripLocal3dControlParameters(raw: Record<string, unknown>, stripQuad = false): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (LOCAL_3D_CONTROL_KEYS.has(key)) continue;
    if (stripQuad && key === 'quad') continue;
    out[key] = value;
  }
  return out;
}

function sanitizeMeshParameters(raw: Record<string, unknown>, defaultFaceLimit: number): { params: Record<string, unknown>; faceLimit: number } {
  const faceRaw = Number(raw.face_limit);
  const faceLimit = Number.isFinite(faceRaw) ? Math.max(1000, Math.min(MAX_BROWSER_3D_FACE_LIMIT, Math.round(faceRaw))) : defaultFaceLimit;
  const params: Record<string, unknown> = {
    pbr: raw.pbr !== undefined ? Boolean(raw.pbr) : true,
    texture: raw.texture !== undefined ? Boolean(raw.texture) : true,
    face_limit: faceLimit,
  };
  for (const key of ['texture_quality', 'geometry_quality', 'style', 'negative_prompt', 'auto_size', 'orientation', 'model_seed', 'texture_seed']) {
    if (raw[key] !== undefined) params[key] = raw[key];
  }
  // Never forward quad=true because Tripo returns FBX instead of GLB.
  return { params, faceLimit };
}

function prepareMeshParameters(
  modelId: string,
  raw: Record<string, unknown>,
  defaultFaceLimit: number,
  _modelEntry?: Cloud3dModelEntry,
  effectiveOp?: string,
): { params: Record<string, unknown>; faceLimit?: number } {
  if (isTripoModel(modelId)) {
    return sanitizeMeshParameters(raw, defaultFaceLimit);
  }
  const params = stripLocal3dControlParameters(raw);
  const faceField = getAmrSpatialMeshFaceParam(modelId);

  if (faceField) {
    const isBaseOp = !effectiveOp || GENERIC_3D_FACE_DEFAULT_OPERATIONS.has(effectiveOp);
    const rawVal = params[faceField.key];
    // AMR post-processing sub-models (hy-3d-retopology, uv, texture, component, format) do not accept
    // `face_count` (hy-3d-retopology uses `face_level` / `polygon_type`). Reject explicit `face_count`
    // locally on non-base ops instead of forwarding an unsupported field upstream, and only inject/clamp
    // browser-safe defaults on base generation operations.
    if (!isBaseOp) {
      if (rawVal !== undefined && rawVal !== null) {
        const hint = effectiveOp === 'retopology'
          ? 'use parameters.face_level ("low" | "medium" | "high") for operation=retopology'
          : `not supported on operation=${effectiveOp}`;
        throw new Error(
          `3d-asset parameters.${faceField.key} is only supported for base generation operations (text_to_model, image_to_model, multiview_to_model) on ${modelId}; ${hint}`,
        );
      }
    } else {
      const min = Math.max(1, Math.round(faceField.min));
      const max = Math.round(faceField.max);
      const browserCap = Math.max(min, Math.min(max, MAX_BROWSER_3D_FACE_LIMIT));
      if (rawVal !== undefined && rawVal !== null) {
        const parsed = typeof rawVal === 'number' || (typeof rawVal === 'string' && rawVal.trim())
          ? Number(rawVal)
          : NaN;
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error(`3d-asset parameters.${faceField.key} must be a positive integer (${min}..${browserCap})`);
        }
        const clamped = Math.max(min, Math.min(browserCap, Math.round(parsed)));
        params[faceField.key] = clamped;
        return { params, faceLimit: clamped };
      }
      if (faceField.defaultValue === undefined || faceField.defaultValue > MAX_BROWSER_3D_FACE_LIMIT) {
        const injected = Math.max(min, Math.min(browserCap, defaultFaceLimit));
        params[faceField.key] = injected;
        return { params, faceLimit: injected };
      }
      return { params, faceLimit: Math.round(faceField.defaultValue) };
    }
  }

  const faceRaw = typeof raw.face_limit === 'number' || (typeof raw.face_limit === 'string' && raw.face_limit.trim())
    ? Number(raw.face_limit)
    : NaN;
  const faceLimit = Number.isFinite(faceRaw) && faceRaw > 0 ? Math.round(faceRaw) : undefined;
  return { params, ...(faceLimit !== undefined ? { faceLimit } : {}) };
}

function validateGeneric3dSchemaPreflight(input: {
  modelId: string;
  modelEntry?: Cloud3dModelEntry;
  effectiveOp: string;
  prompt: string;
  referencesCount: number;
  params: Record<string, unknown>;
  allowedGenericOps: Set<string>;
}): void {
  const { modelId, modelEntry, effectiveOp, prompt, referencesCount, params, allowedGenericOps } = input;
  if (referencesCount > MAX_GENERIC_3D_REFERENCES) {
    throw new Error(`3d-asset accepts at most ${MAX_GENERIC_3D_REFERENCES} reference image assets (received ${referencesCount})`);
  }
  if (!allowedGenericOps.has(effectiveOp)) {
    throw new Error(
      `Unsupported 3d-asset operation: ${effectiveOp} (model ${modelId} supports ${[...allowedGenericOps].join(', ')}; choose a model advertising this operation via capabilities.operations)`,
    );
  }

  const trimmedPrompt = prompt.trim();
  const promptChars = [...trimmedPrompt].length;
  const maxPromptLen = modelEntry?.limits?.max_prompt_length;
  if (trimmedPrompt && maxPromptLen && promptChars > maxPromptLen) {
    throw new Error(`3d-asset prompt exceeds maximum length of ${maxPromptLen} characters for ${modelId}`);
  }
  if (effectiveOp === 'motion' && modelEntry?.limits?.motion_max_prompt_length && promptChars > modelEntry.limits.motion_max_prompt_length) {
    throw new Error(
      `3d-asset operation=motion prompt exceeds maximum length of ${modelEntry.limits.motion_max_prompt_length} characters for ${modelId}`,
    );
  }

  // Enforce declarative per-operation preflight requirements from `shared/amr-media-contract.ts`.
  const opReq = getAmrSpatialOperationRequirement(modelId, effectiveOp);
  if (opReq) {
    if (opReq.maxPromptLength && promptChars > opReq.maxPromptLength) {
      throw new Error(
        `3d-asset operation=${effectiveOp} prompt exceeds maximum length of ${Math.round(opReq.maxPromptLength)} characters for ${modelId}`,
      );
    }
    for (const pKey of opReq.requiredParams ?? []) {
      if (!hasNonEmptyValue(params[pKey])) {
        throw new Error(`3d-asset operation=${effectiveOp} on ${modelId} requires parameters.${pKey}`);
      }
    }
    if (opReq.anyOfParams?.length) {
      const ok = opReq.anyOfParams.some(group => group.every(k => hasNonEmptyValue(params[k])));
      if (!ok) {
        const alts = opReq.anyOfParams
          .map(group => group.map(k => `parameters.${k}`).join(' + '))
          .join(' or ');
        throw new Error(`3d-asset operation=${effectiveOp} on ${modelId} requires ${alts}`);
      }
    }
  }

  // Enforce declared contract parameter types and enum bounds (e.g. hy-3d-3.6 tex_res / enable_pbr / face_level)
  // before hitting AMR so hallucinated agent parameters fail locally with actionable enum/type hints.
  const declaredParams = getAmrSpatialParameters(modelId);
  if (declaredParams?.length) {
    for (const spec of declaredParams) {
      if (spec.key === 'face_count' || spec.key === 'face_limit' || spec.key === 'result_format' || spec.key === 'format') {
        continue;
      }
      const value = params[spec.key];
      if (value === undefined) continue;
      if (spec.type === 'boolean') {
        if (typeof value !== 'boolean') {
          throw new Error(
            `3d-asset parameters.${spec.key} on ${modelId} must be a boolean (received ${JSON.stringify(value)})`,
          );
        }
        continue;
      }
      if (spec.type === 'integer' || spec.type === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value) || (spec.type === 'integer' && !Number.isInteger(value))) {
          throw new Error(
            `3d-asset parameters.${spec.key} on ${modelId} must be a ${spec.type} (received ${JSON.stringify(value)})`,
          );
        }
        if ((spec.min !== undefined && value < spec.min) || (spec.max !== undefined && value > spec.max)) {
          throw new Error(
            `3d-asset parameters.${spec.key} on ${modelId} must be within ${spec.min ?? '-Infinity'}..${spec.max ?? 'Infinity'} (received ${value})`,
          );
        }
      } else if (spec.type === 'string') {
        if (typeof value !== 'string' || !value.trim()) {
          throw new Error(
            `3d-asset parameters.${spec.key} on ${modelId} must be a non-empty string (received ${JSON.stringify(value)})`,
          );
        }
      }
      if (spec.enum?.length && !spec.enum.includes(value as string | number | boolean)) {
        throw new Error(
          `3d-asset parameters.${spec.key} on ${modelId} must be one of ${spec.enum.join(', ')} (received ${JSON.stringify(value)})`,
        );
      }
    }
  }

  // Pre-submit GLB output guards: 3d-asset only imports binary .glb meshes into Three.js,
  // sharing `AMR_SPATIAL_GLB_FORMATS` with discovery so advertised and accepted enums stay in lockstep.
  if (params.result_format !== undefined && !ALLOWED_SPATIAL_GLB_FORMATS.has(String(params.result_format).trim().toUpperCase())) {
    throw new Error(
      `3d-asset only imports binary .glb meshes; parameters.result_format="${String(params.result_format)}" does not produce a GLB output`,
    );
  }
  if (params.out_format !== undefined && !ALLOWED_SPATIAL_GLB_FORMATS.has(String(params.out_format).trim().toUpperCase())) {
    throw new Error(
      `3d-asset only imports binary .glb meshes; parameters.out_format="${String(params.out_format)}" does not produce a GLB output`,
    );
  }
  if (effectiveOp === 'format' || effectiveOp === 'convert') {
    const rawTarget = params.format ?? params.out_format;
    const targetFmt = typeof rawTarget === 'string' ? rawTarget.trim().toUpperCase() : '';
    if (!ALLOWED_SPATIAL_GLB_FORMATS.has(targetFmt)) {
      throw new Error(
        `3d-asset operation=${effectiveOp} only imports binary .glb meshes (pass parameters.format="GLB" to convert into GLB; received "${targetFmt || 'none'}")`,
      );
    }
  }
  if (effectiveOp === 'motion') {
    throw new Error(
      `3d-asset operation=motion on ${modelId} produces non-GLB motion/skeleton data rather than a Three.js binary .glb mesh; use a GLB-rigging 3D model with operation="rig_retarget" for animated humanoid .glb assets`,
    );
  }
  if (effectiveOp === 'rig') {
    if (!modelAdvertisesGlbRig(modelEntry)) {
      throw new Error(
        `3d-asset operation=rig on ${modelId} does not advertise binary .glb output (3d-asset imports .glb meshes only); use a GLB-rigging 3D model for humanoid .glb rigging`,
      );
    }
  }

  // Mutually exclusive pinned references vs inline URL/base64/multiview params, and mutually exclusive inline front-image sources.
  if (hasNonEmptyValue(params.image_url) && hasNonEmptyValue(params.image_base64)) {
    throw new Error('3d-asset parameters.image_url and parameters.image_base64 are mutually exclusive');
  }
  if (referencesCount > 0) {
    if (hasNonEmptyValue(params.image_url) || hasNonEmptyValue(params.image_base64)) {
      throw new Error('3d-asset cannot combine pinned references with parameters.image_url or parameters.image_base64');
    }
    if (hasNonEmptyValue(params.multi_view_images)) {
      throw new Error('3d-asset cannot combine pinned references with parameters.multi_view_images');
    }
  }

  // Base operation input sanity checks.
  if (effectiveOp === 'text_to_model') {
    if (referencesCount > 0) {
      throw new Error('3d-asset text_to_model does not accept reference images (use image_to_model for 1 image or multiview_to_model for multiple images)');
    }
    if (!trimmedPrompt) {
      throw new Error('3d-asset text_to_model requires a non-empty prompt');
    }
  } else if (effectiveOp === 'image_to_model') {
    if (referencesCount > 1) {
      throw new Error('3d-asset image_to_model accepts at most 1 reference image asset (use multiview_to_model for multiple images)');
    }
    if (referencesCount === 0 && !hasNonEmptyValue(params.image_url) && !hasNonEmptyValue(params.image_base64)) {
      throw new Error('3d-asset image_to_model requires 1 reference image asset (or parameters.image_url / parameters.image_base64)');
    }
  } else if (effectiveOp === 'multiview_to_model') {
    const hasInlineMultiView = hasNonEmptyValue(params.multi_view_images);
    const hasInlineFront = hasNonEmptyValue(params.image_url) || hasNonEmptyValue(params.image_base64);
    const hasInlineFiles = Array.isArray(params.files) && params.files.length > 0;
    if (hasInlineMultiView && referencesCount === 0 && !hasInlineFront) {
      throw new Error(
        '3d-asset multiview_to_model with parameters.multi_view_images requires a front image (parameters.image_url or parameters.image_base64)',
      );
    }
    if (referencesCount === 1 || (referencesCount === 0 && !hasInlineMultiView && !hasInlineFiles)) {
      throw new Error(
        `3d-asset multiview_to_model requires 2..${MAX_GENERIC_3D_REFERENCES} reference image assets (or a front image plus parameters.multi_view_images)`,
      );
    }
  }
}

const TRIPO_BIPED_ANIMATION_SHORT_NAMES = new Set([
  'idle', 'walk', 'run', 'dive', 'climb', 'jump', 'slash', 'shoot', 'hurt', 'fall', 'turn',
]);
const TRIPO_CREATURE_ANIMATION_SHORT_NAMES = new Set([
  'quadruped:walk', 'hexapod:walk', 'octopod:walk', 'serpentine:march', 'aquatic:march',
]);
const TRIPO_RIG_V3_MODEL_VERSION = 'v3.0-20260909';
const TRIPO_RIG_V3_ONLY_SPECS = new Set(['actorcore', 'unity', 'unreal', 'vrm']);
const TRIPO_TASK_CHAIN_OPERATIONS = new Set([
  'decimate', 'retarget', 'texture', 'convert',
  'segment', 'smartsegment', 'complete', 'uv', 'edit',
]);
const TRIPO_MEDIA_PASSTHROUGH_OPERATIONS = new Set([
  'multiview_to_model',
]);

/** Normalize Tripo v3 animation identifiers to the required `preset:*` format and fail fast on invalid names. */
export function normalizeTripoAnimation(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Tripo retarget animation name must be non-empty (e.g. "preset:idle", "preset:run", "preset:slash")');
  }
  if (/^preset:[a-z0-9_:-]+$/i.test(trimmed)) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  const withoutMixamo = lower.startsWith('mixamo-') ? lower.slice('mixamo-'.length) : lower;
  if (TRIPO_BIPED_ANIMATION_SHORT_NAMES.has(withoutMixamo)) {
    return `preset:${withoutMixamo}`;
  }
  if (TRIPO_CREATURE_ANIMATION_SHORT_NAMES.has(lower)) {
    return `preset:${lower}`;
  }
  throw new Error(
    `Invalid Tripo animation "${trimmed}": Tripo v3 retarget requires "preset:*" identifiers (for example ["preset:idle", "preset:run", "preset:slash"]).`,
  );
}

/** Re-encode embedded PNG/JPEG textures inside a GLB 2 file to EXT_texture_webp via pure-Node glb-optimize.ts (preserving resolution, alpha, geometry, skins, and animations). */
async function maybeOptimizeGlb(rawPath: string, optimizedPath: string): Promise<{ file: string; slimmed: boolean; bytes: number; convertedImages: number; savedBytes: number }> {
  const rawBytes = await readFile(rawPath);
  try {
    const opt = await optimizeGlbTexturesForPublish(rawBytes);
    if (opt.optimized && opt.data.length > 0 && opt.data.length < rawBytes.length) {
      await writeFile(optimizedPath, opt.data);
      return {
        file: optimizedPath,
        slimmed: true,
        bytes: opt.data.length,
        convertedImages: opt.convertedImages,
        savedBytes: opt.savedBytes,
      };
    }
  } catch {
    // Graceful fallback to raw GLB if no WebP encoder is available.
  }
  return { file: rawPath, slimmed: false, bytes: rawBytes.length, convertedImages: 0, savedBytes: 0 };
}

export type Select3dModelIntent = {
  operation?: string;
  rigPreset?: string;
  animation?: string;
  animations?: readonly string[];
  referencesCount?: number;
  originalTaskId?: string;
  options?: Record<string, unknown>;
  parameters?: Record<string, unknown>;
};

function modelSupportsGlbRig(model: Cloud3dModelEntry): boolean {
  if (isTripoModel(model.modelId)) return true;
  const ops = collectAdvertised3dOperations(model);
  return ops.has('rig') && modelAdvertisesGlbRig(model);
}

function modelSupportsGlbRetarget(model: Cloud3dModelEntry): boolean {
  if (isTripoModel(model.modelId)) return true;
  const ops = collectAdvertised3dOperations(model);
  return ops.has('retarget') && isGlbCapable3dModel(model) && (modelAdvertisesGlbRig(model) || parameterAllowsGlbFormat(model.parameters, 'out_format') !== false);
}

function modelSupportsGlbRigRetarget(model: Cloud3dModelEntry): boolean {
  if (isTripoModel(model.modelId)) return true;
  const ops = collectAdvertised3dOperations(model);
  // Multi-step base -> rig -> retarget orchestration only exists in the Tripo branch;
  // non-Tripo models must explicitly advertise single-step `rig_retarget` (plus GLB rig output)
  // so selection never diverges from `validateGeneric3dSchemaPreflight`.
  return ops.has('rig_retarget') && modelAdvertisesGlbRig(model);
}

function modelSupportsExplicitGlbOperation(model: Cloud3dModelEntry, operation: string): boolean {
  if (operation === 'motion') return false;
  if (operation === 'rig') return modelSupportsGlbRig(model);
  if (operation === 'retarget') return modelSupportsGlbRetarget(model);
  if (operation === 'rig_retarget') return modelSupportsGlbRigRetarget(model);
  if (isTripoModel(model.modelId)) {
    return GENERIC_3D_BASE_OPERATIONS.has(operation) || TRIPO_TASK_CHAIN_OPERATIONS.has(operation) || TRIPO_MEDIA_PASSTHROUGH_OPERATIONS.has(operation);
  }
  if (!isGlbCapable3dModel(model)) return false;
  if (GENERIC_3D_BASE_OPERATIONS.has(operation)) return true;
  return collectAdvertised3dOperations(model).has(operation);
}

/**
 * Capability-first dynamic 3D model selection:
 * 1. Filters enabled live AMR 3D models by requested operation & GLB capability requirements
 *    (e.g., rig_retarget/retarget/rig/rigPreset keep only GLB-compatible rigging/retarget models
 *    or verified Tripo rig support; static generation keeps all enabled GLB-capable models).
 * 2. Picks the first compatible model in server-returned order, honoring an optional explicit
 *    numeric `defaultRank` (ascending; lower rank wins) when present.
 */
export function selectCompatible3dModel(
  models: readonly Cloud3dModelEntry[],
  intent: Select3dModelIntent = {},
): Cloud3dModelEntry | undefined {
  const enabled = models.filter(
    m => Boolean(m && typeof m.modelId === 'string' && m.modelId.trim() && (m as { enabled?: unknown }).enabled !== false),
  );
  if (enabled.length === 0) return undefined;

  const params = intent.parameters ?? {};
  const options = intent.options ?? {};
  const rawParamOp = typeof params.operation === 'string' && params.operation.trim() ? params.operation.trim() : undefined;
  const rawOptOp = typeof options.operation === 'string' && options.operation.trim() ? options.operation.trim() : undefined;
  const rawOp = (typeof intent.operation === 'string' && intent.operation.trim() ? intent.operation.trim() : undefined)
    ?? rawParamOp
    ?? rawOptOp
    ?? 'auto';
  const rigPreset = (typeof intent.rigPreset === 'string' && intent.rigPreset.trim() ? intent.rigPreset.trim() : undefined)
    ?? (typeof options.rigPreset === 'string' && options.rigPreset.trim() ? options.rigPreset.trim() : undefined);
  const rigOnlyPreset = rigPreset === 'mixamo-only';
  const hasNonNoneRigPreset = Boolean(rigPreset && rigPreset !== 'none');
  const hasRigPresetAnimation = Boolean(hasNonNoneRigPreset && !rigOnlyPreset);
  const hasAnimation = Boolean(
    (typeof intent.animation === 'string' && intent.animation.trim() && intent.animation.trim() !== 'none')
    || (Array.isArray(intent.animations) && intent.animations.some(v => typeof v === 'string' && v.trim().length > 0))
    || (typeof params.animation === 'string' && params.animation.trim())
    || (Array.isArray(params.animations) && params.animations.some((v: unknown) => typeof v === 'string' && v.trim().length > 0))
    || (typeof options.animation === 'string' && options.animation.trim() && options.animation !== 'none'),
  );
  const hasRetargetAnimation = hasRigPresetAnimation || hasAnimation;
  const hasOriginalTaskId = Boolean(
    (typeof intent.originalTaskId === 'string' && intent.originalTaskId.trim())
    || (typeof params.original_model_task_id === 'string' && params.original_model_task_id.trim()),
  );
  const referencesCount = typeof intent.referencesCount === 'number' && Number.isFinite(intent.referencesCount) && intent.referencesCount >= 0
    ? Math.floor(intent.referencesCount)
    : 0;

  const isUpgradeableBaseOp = rawOp === 'auto' || rawOp === 'text_to_model' || rawOp === 'image_to_model';
  const wantsRigRetarget = rawOp === 'rig_retarget'
    || (rawOp === 'rig' && hasRetargetAnimation)
    || (isUpgradeableBaseOp && hasRetargetAnimation);
  const wantsRetarget = !wantsRigRetarget && rawOp === 'retarget';
  const wantsRig = !wantsRigRetarget && !wantsRetarget && (
    rawOp === 'rig'
    || (isUpgradeableBaseOp && (rigOnlyPreset || (rawOp === 'auto' && hasOriginalTaskId)))
  );
  // `resolve3dOperationPlan` only supports `options.rigPreset`, implicit `auto` + `original_model_task_id`,
  // and implicit base/rig -> `rig_retarget` animation upgrades on verified Tripo models.
  const requiresTripoOnly = hasNonNoneRigPreset
    || (rawOp === 'auto' && hasOriginalTaskId)
    || (wantsRigRetarget && rawOp !== 'rig_retarget');

  let compatible: Cloud3dModelEntry[];
  if (wantsRigRetarget) {
    compatible = enabled.filter(modelSupportsGlbRigRetarget);
  } else if (wantsRetarget) {
    compatible = enabled.filter(modelSupportsGlbRetarget);
  } else if (wantsRig) {
    compatible = enabled.filter(modelSupportsGlbRig);
  } else if (rawOp === 'auto' || GENERIC_3D_BASE_OPERATIONS.has(rawOp)) {
    const effectiveStaticOp = rawOp === 'auto'
      ? (referencesCount >= 2 ? 'multiview_to_model' : referencesCount === 1 ? 'image_to_model' : 'text_to_model')
      : rawOp;
    compatible = enabled.filter(model => {
      if (!isGlbCapable3dModel(model)) return false;
      if (effectiveStaticOp === 'multiview_to_model' && referencesCount > 4 && isTripoModel(model.modelId)) {
        return false;
      }
      return true;
    });
  } else {
    compatible = enabled.filter(model => modelSupportsExplicitGlbOperation(model, rawOp));
  }

  if (requiresTripoOnly) {
    compatible = compatible.filter(model => isTripoModel(model.modelId));
  }

  if (compatible.length === 0) return undefined;

  const ranked = compatible
    .map((model, index) => ({
      model,
      index,
      rank: typeof model.defaultRank === 'number' && Number.isFinite(model.defaultRank)
        ? model.defaultRank
        : Number.POSITIVE_INFINITY,
    }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.index - b.index));
  return ranked[0]?.model;
}

const RIG_PRESET_MAP: Record<string, string | readonly string[]> = {
  'mixamo-idle': 'preset:idle',
  'mixamo-walk': 'preset:walk',
  'mixamo-run': 'preset:run',
  'mixamo-slash': 'preset:slash',
  'mixamo-locomotion': ['preset:idle', 'preset:walk', 'preset:run', 'preset:jump'],
  'mixamo-combat': ['preset:idle', 'preset:run', 'preset:slash', 'preset:hurt', 'preset:fall'],
};

type Resolved3dOperationPlan = {
  preset: { faceLimit: number };
  originalTaskIdParam?: string;
  tripoModel: boolean;
  selectedModelEntry?: Cloud3dModelEntry;
  allowedGenericOps?: Set<string>;
  animationsList: string[];
  animation?: string;
  hasRetargetAnimation: boolean;
  effectiveOp: string;
};

function resolve3dOperationPlan(input: {
  modelId: string;
  models: Cloud3dModelEntry[];
  prompt: string;
  referencesCount: number;
  options: Record<string, unknown>;
  params: Record<string, unknown>;
}): Resolved3dOperationPlan {
  const { modelId, models, prompt, referencesCount, options, params } = input;
  const qualityKey = typeof options.quality === 'string' && options.quality in QUALITY_PRESETS
    ? options.quality
    : 'hero-balanced';
  const preset = QUALITY_PRESETS[qualityKey];

  const explicitParamOp = typeof params.operation === 'string' && params.operation.trim() ? params.operation.trim() : undefined;
  const optionOp = typeof options.operation === 'string' && options.operation.trim() ? options.operation.trim() : 'auto';
  const originalTaskIdParam = typeof params.original_model_task_id === 'string' && params.original_model_task_id.trim()
    ? params.original_model_task_id.trim()
    : undefined;
  const rigPresetOpt = typeof options.rigPreset === 'string' ? options.rigPreset : undefined;
  const rigOnlyPreset = rigPresetOpt === 'mixamo-only';
  const rigPresetSpec = rigPresetOpt ? RIG_PRESET_MAP[rigPresetOpt] : undefined;
  const rigPresetAnimation = typeof rigPresetSpec === 'string' ? rigPresetSpec : undefined;
  const rigPresetAnimations = Array.isArray(rigPresetSpec) ? [...rigPresetSpec] : [];
  const tripoModel = isTripoModel(modelId);
  const selectedModelEntry = models.find(m => m.modelId === modelId);
  const allowedGenericOps = tripoModel ? undefined : resolveAllowedGeneric3dOperations(selectedModelEntry);
  if (!tripoModel && rigPresetOpt && rigPresetOpt !== 'none') {
    throw new Error(`3d-asset options.rigPreset="${rigPresetOpt}" is only supported on Tripo models; pass parameters.operation and model-native parameters for ${modelId}`);
  }
  const normalizeAnimation = (value: string) => tripoModel ? normalizeTripoAnimation(value) : value.trim();
  const rawAnimationsList = Array.isArray(params.animations)
    ? params.animations.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    : [];
  const animationsList = (rawAnimationsList.length > 0 ? rawAnimationsList : rigPresetAnimations).map(normalizeAnimation);
  const rawAnimation = (typeof params.animation === 'string' && params.animation.trim())
    || rigPresetAnimation
    || (typeof options.animation === 'string' && options.animation !== 'none' ? options.animation : undefined);
  const animation = rawAnimation ? normalizeAnimation(rawAnimation) : undefined;
  const hasRetargetAnimation = Boolean(animation || animationsList.length > 0);

  let effectiveOp = explicitParamOp ?? optionOp;
  if (tripoModel) {
    if (effectiveOp === 'auto') {
      if (originalTaskIdParam) {
        effectiveOp = hasRetargetAnimation ? 'rig_retarget' : 'rig';
      } else if (referencesCount >= 2 && !hasRetargetAnimation && !rigOnlyPreset) {
        effectiveOp = 'multiview_to_model';
      } else if (referencesCount === 1) {
        effectiveOp = hasRetargetAnimation ? 'rig_retarget' : rigOnlyPreset ? 'rig' : 'image_to_model';
      } else {
        effectiveOp = hasRetargetAnimation ? 'rig_retarget' : rigOnlyPreset ? 'rig' : 'text_to_model';
      }
    } else if (!explicitParamOp && effectiveOp === 'text_to_model' && referencesCount === 1) {
      // Never silently ignore a pinned reference image when the caller left operation at text_to_model.
      effectiveOp = hasRetargetAnimation ? 'rig_retarget' : rigOnlyPreset ? 'rig' : 'image_to_model';
    } else if ((effectiveOp === 'text_to_model' || effectiveOp === 'image_to_model') && (hasRetargetAnimation || rigOnlyPreset)) {
      if (effectiveOp === 'image_to_model' && referencesCount !== 1) {
        throw new Error('3d-asset image_to_model requires exactly 1 reference image asset');
      }
      if (effectiveOp === 'text_to_model' && referencesCount > 0) {
        throw new Error('3d-asset text_to_model does not accept reference images (use image_to_model for 1 image or multiview_to_model for 2–4 images)');
      }
      if (effectiveOp === 'text_to_model' && !prompt.trim()) {
        throw new Error('3d-asset text_to_model requires a non-empty prompt');
      }
      effectiveOp = hasRetargetAnimation ? 'rig_retarget' : 'rig';
    } else if (effectiveOp === 'rig' && hasRetargetAnimation) {
      effectiveOp = 'rig_retarget';
    }
    if (effectiveOp === 'rig_retarget' && !hasRetargetAnimation) {
      throw new Error(
        '3d-asset operation=rig_retarget requires an animation (pass options.rigPreset such as mixamo-locomotion/mixamo-combat/mixamo-idle/mixamo-walk/mixamo-run/mixamo-slash, or parameters.animation / parameters.animations; use operation="rig" for skeleton-only rigging)',
      );
    }
  } else if (effectiveOp === 'auto') {
    if (originalTaskIdParam) {
      throw new Error(`3d-asset with parameters.original_model_task_id on ${modelId} requires an explicit parameters.operation`);
    }
    effectiveOp = referencesCount >= 2 ? 'multiview_to_model' : referencesCount === 1 ? 'image_to_model' : 'text_to_model';
  } else if (!explicitParamOp && effectiveOp === 'text_to_model' && referencesCount === 1) {
    effectiveOp = 'image_to_model';
  }

  return {
    preset,
    originalTaskIdParam,
    tripoModel,
    selectedModelEntry,
    allowedGenericOps,
    animationsList,
    animation,
    hasRetargetAnimation,
    effectiveOp,
  };
}

function validateTripo3dPreflight(plan: Resolved3dOperationPlan, prompt: string, referencesCount: number, params: Record<string, unknown>): void {
  const { effectiveOp, originalTaskIdParam, hasRetargetAnimation } = plan;
  if (effectiveOp === 'text_to_model') {
    if (referencesCount > 0) {
      throw new Error('3d-asset text_to_model does not accept reference images (use image_to_model for 1 image or multiview_to_model for 2–4 images)');
    }
    if (!prompt.trim()) {
      throw new Error('3d-asset text_to_model requires a non-empty prompt');
    }
  } else if (effectiveOp === 'image_to_model') {
    if (referencesCount !== 1) {
      throw new Error('3d-asset image_to_model requires exactly 1 reference image asset');
    }
  } else if (effectiveOp === 'rig_retarget' || effectiveOp === 'rig') {
    if (referencesCount > 1) {
      throw new Error(`3d-asset operation=${effectiveOp} accepts at most 1 reference image (use multiview_to_model first for 2–4 images, then pass parameters.original_model_task_id)`);
    }
    if (originalTaskIdParam && referencesCount > 0) {
      throw new Error(`3d-asset operation=${effectiveOp} with parameters.original_model_task_id does not accept reference images`);
    }
    if (!originalTaskIdParam && referencesCount === 0 && !prompt.trim()) {
      throw new Error('3d-asset rig_retarget requires parameters.original_model_task_id, a prompt, or 1 reference image');
    }
  } else if (TRIPO_TASK_CHAIN_OPERATIONS.has(effectiveOp)) {
    if (!originalTaskIdParam) {
      throw new Error(`3d-asset operation=${effectiveOp} requires parameters.original_model_task_id`);
    }
    if (referencesCount > 0) {
      throw new Error(`3d-asset operation=${effectiveOp} operates on parameters.original_model_task_id and does not accept reference images`);
    }
    if ((effectiveOp === 'retarget' || effectiveOp === 'convert') && params.out_format !== undefined && String(params.out_format).trim().toLowerCase() !== 'glb') {
      throw new Error(`3d-asset operation=${effectiveOp} only imports GLB outputs (out_format="glb")`);
    }
    if (effectiveOp === 'retarget' && !hasRetargetAnimation) {
      throw new Error(
        '3d-asset operation=retarget requires an animation (pass parameters.animation="preset:idle" or parameters.animations=["preset:idle","preset:run","preset:slash"], or options.rigPreset)',
      );
    }
  } else if (TRIPO_MEDIA_PASSTHROUGH_OPERATIONS.has(effectiveOp)) {
    if (effectiveOp === 'multiview_to_model' && referencesCount < 2 && !Array.isArray(params.files)) {
      throw new Error('3d-asset operation=multiview_to_model requires at least 2 reference image assets (or parameters.files)');
    }
    if (effectiveOp === 'multiview_to_model' && referencesCount > 4) {
      throw new Error('3d-asset operation=multiview_to_model on tripo-3.0 accepts at most 4 reference image assets');
    }
  } else {
    throw new Error(`Unsupported 3d-asset operation: ${effectiveOp} (3d-asset only supports GLB-producing Tripo operations)`);
  }
}

export async function preflightOpenDesign3dRequest(input: {
  store: WorkspaceStore;
  model?: string;
  prompt: string;
  referencesCount: number;
  options: Record<string, unknown>;
  parameters: Record<string, unknown>;
}): Promise<{
  provider: SpatialProvider;
  modelId: string;
  operation: string;
  faceLimit?: number;
  effectiveParameters: Record<string, unknown>;
}> {
  const params = input.parameters ?? {};
  const requestedRaw = input.model || (typeof params.model === 'string' ? params.model : undefined);
  const requested = parseProviderModel(requestedRaw);
  const resolvedConfig = await resolveSpatialEndpoint(input.store, '3d', false, requested.provider);
  if (!resolvedConfig) {
    throw new Error(
      requested.provider
        ? `CAPABILITY_UNAVAILABLE: Provider ${requested.provider} has no active 3D generation model`
        : 'CAPABILITY_UNAVAILABLE: No active 3D generation model is available on the signed-in OpenDesign account or configured OpenDesign Cloud connection.',
    );
  }
  const selectedModel = requested.modelId
    ? resolvedConfig.models.find(m => m.modelId === requested.modelId)
    : selectCompatible3dModel(resolvedConfig.models, {
        referencesCount: input.referencesCount,
        options: input.options,
        parameters: params,
      });
  if (!selectedModel) {
    throw new Error(
      requested.modelId
        ? `CAPABILITY_MODEL_INCOMPATIBLE: Model ${requestedRaw} is not available on provider ${resolvedConfig.provider}`
        : `CAPABILITY_MODEL_INCOMPATIBLE: No active 3D generation model on provider ${resolvedConfig.provider} supports the requested GLB operation`,
    );
  }
  const modelId = selectedModel.modelId;
  const plan = resolve3dOperationPlan({
    modelId,
    models: resolvedConfig.models,
    prompt: input.prompt,
    referencesCount: input.referencesCount,
    options: input.options,
    params,
  });
  const { params: meshParams, faceLimit } = prepareMeshParameters(
    modelId,
    params,
    plan.preset.faceLimit,
    plan.selectedModelEntry,
    plan.effectiveOp,
  );
  if (plan.tripoModel) {
    validateTripo3dPreflight(plan, input.prompt, input.referencesCount, params);
  } else {
    validateGeneric3dSchemaPreflight({
      modelId,
      modelEntry: plan.selectedModelEntry,
      effectiveOp: plan.effectiveOp,
      prompt: input.prompt,
      referencesCount: input.referencesCount,
      params: meshParams,
      allowedGenericOps: plan.allowedGenericOps ?? resolveAllowedGeneric3dOperations(plan.selectedModelEntry),
    });
  }
  return {
    provider: resolvedConfig.provider,
    modelId,
    operation: plan.effectiveOp,
    ...(faceLimit !== undefined ? { faceLimit } : {}),
    effectiveParameters: meshParams,
  };
}

type ResolvedSpatialRunTarget = {
  endpoint: Resolved3dEndpoint;
  legacyMatchedModelId?: string;
};

type LegacySpatialModelMatcher = (
  provider: SpatialProvider,
  liveModels?: Cloud3dModelEntry[],
) => string | undefined;

async function readEligibleSpatialResumeCandidates(
  store: WorkspaceStore,
  domain: '3d' | 'world',
  requestedProvider?: string,
): Promise<Array<{ provider: SpatialProvider; baseUrl: string; key: string }>> {
  const candidates: Array<{ provider: SpatialProvider; baseUrl: string; key: string }> = [];
  const envCfg = domain === 'world'
    ? readEnvConfig('worldEnabled', 'worldApiKey', 'worldKeyFile', 'worldBaseUrl')
    : readEnvConfig('tripoEnabled', 'tripoApiKey', 'tripoKeyFile', 'tripoBaseUrl');
  if (envCfg && (!requestedProvider || requestedProvider === 'env')) {
    candidates.push({ provider: 'env', baseUrl: envCfg.baseUrl, key: envCfg.apiKey });
  }
  if (requestedProvider !== 'env') {
    const gateway = gatewayFor(store);
    const { candidates: raw } = await readSpatialCredentials(store, requestedProvider);
    const savedCloud = (await gateway.connections.gatewayConfig().catch(() => undefined))?.providers?.opendesign;
    const localAccount = await gateway.account.readLocalSessionState().catch(() => ({ signedIn: false }));
    for (const c of raw) {
      if (c.provider === 'opendesign' && savedCloud?.enabled === false) continue;
      if (c.provider === 'account' && !localAccount.signedIn) continue;
      candidates.push(c);
    }
  }
  return candidates;
}

async function resolveEndpointForSpatialRun(
  store: WorkspaceStore,
  domain: '3d' | 'world',
  checkpoint: SpatialCheckpoint,
  hasSubmittedTask: boolean,
  requestedProvider?: string,
  matchLegacyModelForProvider?: LegacySpatialModelMatcher,
): Promise<ResolvedSpatialRunTarget | null> {
  const taskTimeoutMs = resolveTaskTimeoutMs(store, domain);
  let resumeCandidates: Array<{ provider: SpatialProvider; baseUrl: string; key: string }> | undefined;

  if (hasSubmittedTask) {
    resumeCandidates = await readEligibleSpatialResumeCandidates(store, domain, requestedProvider);
    if (resumeCandidates.length > 0) {
      const upgradeIfLiveMatches = async (
        candidate: { provider: SpatialProvider; baseUrl: string; key: string },
        legacyMatchedModelId?: string,
      ): Promise<ResolvedSpatialRunTarget> => {
        const liveForBound = await resolveSpatialEndpoint(store, domain, false, candidate.provider);
        if (
          liveForBound
          && liveForBound.provider === candidate.provider
          && liveForBound.baseUrl === candidate.baseUrl
          && liveForBound.apiKey === candidate.key
        ) {
          return {
            endpoint: liveForBound,
            ...(legacyMatchedModelId ? { legacyMatchedModelId } : {}),
          };
        }
        return {
          endpoint: {
            provider: candidate.provider,
            baseUrl: candidate.baseUrl,
            apiKey: candidate.key,
            taskTimeoutMs,
            models: [],
          },
          ...(legacyMatchedModelId ? { legacyMatchedModelId } : {}),
        };
      };

      if (checkpoint.origin && checkpoint.credentialFingerprint) {
        const exact = resumeCandidates.find(c =>
          (!checkpoint.provider || c.provider === checkpoint.provider)
          && c.baseUrl === checkpoint.origin
          && spatialCredentialFingerprint(c.baseUrl, c.key) === checkpoint.credentialFingerprint);
        if (exact) {
          return upgradeIfLiveMatches(exact);
        }
      } else if (!checkpoint.origin && !checkpoint.credentialFingerprint && checkpoint.inputFingerprint && matchLegacyModelForProvider) {
        // Fast pass: match explicit, checkpoint-saved, or built-in default models without extra catalog fetches.
        for (const candidate of resumeCandidates) {
          const matched = matchLegacyModelForProvider(candidate.provider);
          if (matched) {
            return upgradeIfLiveMatches(candidate, matched);
          }
        }
        // Live-catalog pass: check every eligible provider's live catalog models before falling back to normal routing.
        for (const candidate of resumeCandidates) {
          const liveForCandidate = await resolveSpatialEndpoint(store, domain, false, candidate.provider);
          if (
            !liveForCandidate
            || liveForCandidate.provider !== candidate.provider
            || liveForCandidate.baseUrl !== candidate.baseUrl
            || liveForCandidate.apiKey !== candidate.key
          ) {
            continue;
          }
          const matched = matchLegacyModelForProvider(liveForCandidate.provider, liveForCandidate.models);
          if (matched) {
            return {
              endpoint: liveForCandidate,
              legacyMatchedModelId: matched,
            };
          }
        }
      }
    }
  }

  const liveConfig = await resolveSpatialEndpoint(store, domain, false, requestedProvider);
  if (liveConfig) {
    const legacyMatchedModelId = hasSubmittedTask
      && !checkpoint.origin
      && !checkpoint.credentialFingerprint
      && checkpoint.inputFingerprint
      && matchLegacyModelForProvider
      && resumeCandidates?.some(c =>
        c.provider === liveConfig.provider
        && c.baseUrl === liveConfig.baseUrl
        && c.key === liveConfig.apiKey)
      ? matchLegacyModelForProvider(liveConfig.provider, liveConfig.models)
      : undefined;
    return {
      endpoint: liveConfig,
      ...(legacyMatchedModelId ? { legacyMatchedModelId } : {}),
    };
  }
  if (!hasSubmittedTask) return null;
  const fallback = resumeCandidates?.[0];
  if (!fallback) return null;
  return {
    endpoint: {
      provider: fallback.provider,
      baseUrl: fallback.baseUrl,
      apiKey: fallback.key,
      taskTimeoutMs,
      models: [],
    },
  };
}

export async function runOpenDesign3dScript(ctx: CapabilityScriptContext): Promise<CapabilityScriptOutput> {
  const params = ctx.parameters ?? {};
  const requestedRaw = ctx.model || (typeof params.model === 'string' ? params.model : undefined);
  const requested = parseProviderModel(requestedRaw);
  const checkpointPath = checkpointFileFor(ctx.store, '3d', ctx.requestId);
  const checkpoint = await readCheckpoint(checkpointPath);
  const hasSubmittedCheckpointTask = Boolean(checkpoint.baseTaskId || checkpoint.rigTaskId || checkpoint.retargetTaskId);
  const matchLegacy3dModel: LegacySpatialModelMatcher = (provider, liveModels = []) => {
    if (!checkpoint.inputFingerprint) return undefined;
    const candidateModels = requested.modelId
      ? [requested.modelId]
      : [...new Set([
          ...(checkpoint.modelId ? [checkpoint.modelId] : []),
          TRIPO_MODEL_ID,
          ...liveModels.map(m => m.modelId),
        ])];
    for (const candidateModelId of candidateModels) {
      try {
        const plan = resolve3dOperationPlan({
          modelId: candidateModelId,
          models: liveModels,
          prompt: ctx.prompt,
          referencesCount: ctx.references.length,
          options: ctx.options,
          params,
        });
        const fp = legacySpatialInputFingerprint({
          domain: '3d',
          provider,
          modelId: candidateModelId,
          operation: plan.effectiveOp,
          prompt: ctx.prompt,
          references: ctx.references,
          options: ctx.options,
          parameters: params,
        });
        if (fp === checkpoint.inputFingerprint) return candidateModelId;
      } catch {
        // Continue probing remaining candidate models.
      }
    }
    return undefined;
  };
  const resolvedTarget = await resolveEndpointForSpatialRun(
    ctx.store,
    '3d',
    checkpoint,
    hasSubmittedCheckpointTask,
    requested.provider,
    matchLegacy3dModel,
  );
  const resolvedConfig = resolvedTarget?.endpoint;
  if (!resolvedConfig) {
    throw new Error(
      requested.provider
        ? `CAPABILITY_UNAVAILABLE: Provider ${requested.provider} has no active 3D generation model`
        : 'CAPABILITY_UNAVAILABLE: No active 3D generation model is available on the signed-in OpenDesign account or configured OpenDesign Cloud connection.',
    );
  }
  const credFp = spatialCredentialFingerprint(resolvedConfig.baseUrl, resolvedConfig.apiKey);
  const modelInCatalog = !requested.modelId || resolvedConfig.models.some(m => m.modelId === requested.modelId);
  const canDeferMissingModelToCheckpoint = hasSubmittedCheckpointTask
    && (!checkpoint.modelId || checkpoint.modelId === requested.modelId);
  if (requested.modelId && !modelInCatalog && !canDeferMissingModelToCheckpoint) {
    throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Model ${requestedRaw} is not available on provider ${resolvedConfig.provider}`);
  }
  const gateway = gatewayFor(ctx.store);
  const fetcher = resolveFetcher(ctx.store);
  const redirectTransport = resolveSpatialRedirectTransport(ctx.store, fetcher);
  const pollMs = gateway.options.pollMs ?? POLL_INTERVAL_MS;
  const resumedCheckpointModelId =
    resolvedTarget?.legacyMatchedModelId
    ?? (hasSubmittedCheckpointTask && checkpoint.modelId && (!checkpoint.origin || checkpoint.origin === resolvedConfig.baseUrl) && (!checkpoint.credentialFingerprint || checkpoint.credentialFingerprint === credFp)
      ? checkpoint.modelId
      : undefined);
  const autoSelectedModel = !requested.modelId && !resumedCheckpointModelId
    ? selectCompatible3dModel(resolvedConfig.models, {
        referencesCount: ctx.references.length,
        options: ctx.options,
        parameters: params,
      })
    : undefined;
  if (!requested.modelId && !resumedCheckpointModelId && !autoSelectedModel) {
    throw new Error(
      `CAPABILITY_MODEL_INCOMPATIBLE: No active 3D generation model on provider ${resolvedConfig.provider} supports the requested GLB operation`,
    );
  }
  const modelId = requested.modelId
    ?? resumedCheckpointModelId
    ?? autoSelectedModel!.modelId;
  const accountPlan = resolvedConfig.provider === 'account'
    ? (await gateway.status().catch(() => undefined))?.providers.find(p => p.id === 'account')?.plan
    : undefined;
  const taskTimeoutMs = resolveTaskTimeoutMs(ctx.store, '3d');
  const config: Resolved3dEndpoint = ctx.reportStage
    ? {
        ...resolvedConfig,
        taskTimeoutMs,
        telemetry: {
          report: (stage, meta) => ctx.reportStage?.(stage, {
            provider: resolvedConfig.provider,
            modelId,
            providerOrigin: resolvedConfig.baseUrl,
            spatialKind: 'asset',
            ...(stage === 'uploading' ? { pipelineStep: 'base' as const, mode: 'image-to-3d' as const } : {}),
            ...(accountPlan ? { accountPlan } : {}),
            ...meta,
          }),
        },
      }
    : { ...resolvedConfig, taskTimeoutMs };

  const plan = resolve3dOperationPlan({
    modelId,
    models: resolvedConfig.models,
    prompt: ctx.prompt,
    referencesCount: ctx.references.length,
    options: ctx.options,
    params,
  });
  const {
    preset,
    originalTaskIdParam,
    tripoModel,
    selectedModelEntry,
    allowedGenericOps,
    animationsList,
    animation,
    hasRetargetAnimation,
    effectiveOp,
  } = plan;

  const inputFingerprint = spatialInputFingerprint({
    domain: '3d',
    provider: config.provider,
    origin: config.baseUrl,
    credentialFingerprint: credFp,
    modelId,
    operation: effectiveOp,
    prompt: ctx.prompt,
    references: ctx.references,
    options: ctx.options,
    parameters: params,
  });
  const legacyFingerprint = legacySpatialInputFingerprint({
    domain: '3d',
    provider: config.provider,
    modelId,
    operation: effectiveOp,
    prompt: ctx.prompt,
    references: ctx.references,
    options: ctx.options,
    parameters: params,
  });
  assertCheckpointMatchesInput(
    checkpoint,
    inputFingerprint,
    ctx.requestId,
    { provider: config.provider, origin: config.baseUrl, credentialFingerprint: credFp, modelId, operation: effectiveOp },
    legacyFingerprint,
  );
  assertCheckpointNotTerminal(checkpoint, '3D');
  const retryBaseDelayMs = pollMs < 100 ? pollMs : undefined;
  const verifyCredentialBeforeRetry = () => verifySpatialCredential(ctx.store, config);
  const recordTerminalFailure = async (failure: SpatialTerminalFailure) => {
    checkpoint.terminalFailure = failure;
    await saveCheckpoint(checkpointPath, checkpoint);
  };
  const invalidateUploadedAssets = async () => {
    if (checkpoint.uploadAssetIds) {
      delete checkpoint.uploadAssetIds;
      await saveCheckpoint(checkpointPath, checkpoint);
    }
  };
  const ensureUploadedRef = async (): Promise<string> => {
    if (checkpoint.uploadAssetIds?.[0]) return checkpoint.uploadAssetIds[0];
    const uploadId = await uploadReferenceImage(fetcher, config, ctx.references[0].filename, ctx.requestId, retryBaseDelayMs, verifyCredentialBeforeRetry);
    checkpoint.uploadAssetIds = [uploadId];
    await saveCheckpoint(checkpointPath, checkpoint);
    return uploadId;
  };

  const isResumingGenericTask = !tripoModel && Boolean(checkpoint.baseTaskId);
  const { params: meshParams, faceLimit } = prepareMeshParameters(
    modelId,
    params,
    preset.faceLimit,
    selectedModelEntry,
    effectiveOp,
  );
  if (!tripoModel && !isResumingGenericTask) {
    validateGeneric3dSchemaPreflight({
      modelId,
      modelEntry: selectedModelEntry,
      effectiveOp,
      prompt: ctx.prompt,
      referencesCount: ctx.references.length,
      params: meshParams,
      allowedGenericOps: allowedGenericOps ?? resolveAllowedGeneric3dOperations(selectedModelEntry),
    });
  }
  let baseTaskId = originalTaskIdParam ?? checkpoint.baseTaskId;
  let rigTaskId = checkpoint.rigTaskId;
  let retargetRan = false;
  let finalTask: TripoTaskResult;
  // Share one total deadline across all steps of a single invocation (e.g. base -> rig -> retarget)
  // so multi-step pipelines stay bounded under the local MCP bridge timeout; completed steps are
  // checkpointed so retrying the same requestId cleanly resumes the remaining steps.
  const pipelineDeadlineMs = Date.now() + config.taskTimeoutMs;

  if (effectiveOp === 'text_to_model') {
    if (ctx.references.length > 0) {
      throw new Error(
        tripoModel
          ? '3d-asset text_to_model does not accept reference images (use image_to_model for 1 image or multiview_to_model for 2–4 images)'
          : '3d-asset text_to_model does not accept reference images (use image_to_model for 1 image or multiview_to_model for multiple images)',
      );
    }
    if (!ctx.prompt.trim()) {
      throw new Error('3d-asset text_to_model requires a non-empty prompt');
    }
    finalTask = await submitAndWaitTask(fetcher, config, {
      model: modelId,
      operation: 'text_to_model',
      prompt: ctx.prompt.trim(),
      parameters: meshParams,
    }, `${ctx.requestId}-t2m`, pollMs, {
      existingTaskId: checkpoint.baseTaskId,
      deadlineMs: pipelineDeadlineMs,
      onSubmitted: async id => { checkpoint.baseTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
      onTerminalFailure: recordTerminalFailure,
      verifyBeforeRetry: verifyCredentialBeforeRetry,
    });
    baseTaskId = finalTask.taskId;
  } else if (tripoModel && effectiveOp === 'image_to_model') {
    if (ctx.references.length !== 1) {
      throw new Error('3d-asset image_to_model requires exactly 1 reference image asset');
    }
    const uploadId = checkpoint.baseTaskId ? '' : await ensureUploadedRef();
    finalTask = await submitAndWaitTask(fetcher, config, {
      model: modelId,
      operation: 'image_to_model',
      ...(uploadId ? { image_asset_ids: [uploadId] } : {}),
      ...(ctx.prompt.trim() ? { prompt: ctx.prompt.trim() } : {}),
      parameters: meshParams,
    }, `${ctx.requestId}-i2m`, pollMs, {
      existingTaskId: checkpoint.baseTaskId,
      deadlineMs: pipelineDeadlineMs,
      onSubmitted: async id => { checkpoint.baseTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
      onTerminalFailure: recordTerminalFailure,
      onAssetNotFound: invalidateUploadedAssets,
      verifyBeforeRetry: verifyCredentialBeforeRetry,
    });
    baseTaskId = finalTask.taskId;
  } else if (tripoModel && (effectiveOp === 'rig_retarget' || effectiveOp === 'rig')) {
    if (ctx.references.length > 1) {
      throw new Error(`3d-asset operation=${effectiveOp} accepts at most 1 reference image (use multiview_to_model first for 2–4 images, then pass parameters.original_model_task_id)`);
    }
    if (originalTaskIdParam && ctx.references.length > 0) {
      throw new Error(`3d-asset operation=${effectiveOp} with parameters.original_model_task_id does not accept reference images`);
    }
    // Resume the furthest submitted step on legacy checkpoints that already have rigTaskId/retargetTaskId
    // (their upstream base step already completed before downstream submission, and its pointer may expire first).
    const baseAlreadyDone = Boolean(checkpoint.baseCompleted || checkpoint.rigTaskId || checkpoint.retargetTaskId);
    if (!originalTaskIdParam && !baseAlreadyDone) {
      if (ctx.references.length === 1) {
        const uploadId = checkpoint.baseTaskId ? '' : await ensureUploadedRef();
        const generated = await submitAndWaitTask(fetcher, config, {
          model: modelId,
          operation: 'image_to_model',
          ...(uploadId ? { image_asset_ids: [uploadId] } : {}),
          ...(ctx.prompt.trim() ? { prompt: ctx.prompt.trim() } : {}),
          parameters: meshParams,
        }, `${ctx.requestId}-base`, pollMs, {
          existingTaskId: checkpoint.baseTaskId,
          deadlineMs: pipelineDeadlineMs,
          onSubmitted: async id => { checkpoint.baseTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
          onTerminalFailure: recordTerminalFailure,
          onAssetNotFound: invalidateUploadedAssets,
          verifyBeforeRetry: verifyCredentialBeforeRetry,
        });
        baseTaskId = generated.taskId;
        checkpoint.baseTaskId = baseTaskId;
        checkpoint.baseCompleted = true;
        await saveCheckpoint(checkpointPath, checkpoint);
      } else if (ctx.prompt.trim()) {
        const generated = await submitAndWaitTask(fetcher, config, {
          model: modelId,
          operation: 'text_to_model',
          prompt: ctx.prompt.trim(),
          parameters: meshParams,
        }, `${ctx.requestId}-base`, pollMs, {
          existingTaskId: checkpoint.baseTaskId,
          deadlineMs: pipelineDeadlineMs,
          onSubmitted: async id => { checkpoint.baseTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
          onTerminalFailure: recordTerminalFailure,
          verifyBeforeRetry: verifyCredentialBeforeRetry,
        });
        baseTaskId = generated.taskId;
        checkpoint.baseTaskId = baseTaskId;
        checkpoint.baseCompleted = true;
        await saveCheckpoint(checkpointPath, checkpoint);
      } else {
        throw new Error('3d-asset rig_retarget requires parameters.original_model_task_id, a prompt, or 1 reference image');
      }
    }
    const rigType = typeof params.rig_type === 'string' && params.rig_type.trim() ? params.rig_type.trim() : 'biped';
    const rigSpec = typeof params.spec === 'string' && params.spec.trim() ? params.spec.trim() : 'mixamo';
    const defaultRigVersion = rigType !== 'biped' || TRIPO_RIG_V3_ONLY_SPECS.has(rigSpec)
      ? TRIPO_RIG_V3_MODEL_VERSION
      : DEFAULT_RIG_MODEL_VERSION;
    const willRetarget = effectiveOp === 'rig_retarget' && hasRetargetAnimation;
    const rigAlreadyDone = Boolean(checkpoint.rigCompleted || checkpoint.retargetTaskId);
    let rigTask: TripoTaskResult | undefined;
    if (!(willRetarget && checkpoint.rigTaskId && rigAlreadyDone)) {
      rigTask = await submitAndWaitTask(fetcher, config, {
        model: modelId,
        operation: 'rig',
        parameters: {
          original_model_task_id: baseTaskId,
          model_version: typeof params.model_version === 'string' && params.model_version.trim()
            ? params.model_version.trim()
            : defaultRigVersion,
          rig_type: rigType,
          spec: rigSpec,
          out_format: 'glb',
        },
      }, `${ctx.requestId}-rig`, pollMs, {
        existingTaskId: checkpoint.rigTaskId,
        deadlineMs: pipelineDeadlineMs,
        onSubmitted: async id => { checkpoint.rigTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
        onTerminalFailure: recordTerminalFailure,
        verifyBeforeRetry: verifyCredentialBeforeRetry,
      });
      rigTaskId = rigTask.taskId;
      if (willRetarget) {
        checkpoint.rigTaskId = rigTaskId;
        checkpoint.rigCompleted = true;
        await saveCheckpoint(checkpointPath, checkpoint);
      }
    }
    if (willRetarget) {
      retargetRan = true;
      finalTask = await submitAndWaitTask(fetcher, config, {
        model: modelId,
        operation: 'retarget',
        parameters: {
          original_model_task_id: rigTaskId,
          ...(animationsList.length > 0 ? { animations: animationsList } : { animation }),
          out_format: 'glb',
          animate_in_place: params.animate_in_place !== undefined ? Boolean(params.animate_in_place) : true,
        },
      }, `${ctx.requestId}-retarget`, pollMs, {
        existingTaskId: checkpoint.retargetTaskId,
        deadlineMs: pipelineDeadlineMs,
        onSubmitted: async id => { checkpoint.retargetTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
        onTerminalFailure: recordTerminalFailure,
        verifyBeforeRetry: verifyCredentialBeforeRetry,
      });
    } else {
      finalTask = rigTask!;
    }
  } else if (tripoModel && TRIPO_TASK_CHAIN_OPERATIONS.has(effectiveOp)) {
    if (!originalTaskIdParam) {
      throw new Error(`3d-asset operation=${effectiveOp} requires parameters.original_model_task_id`);
    }
    if (ctx.references.length > 0) {
      throw new Error(`3d-asset operation=${effectiveOp} operates on parameters.original_model_task_id and does not accept reference images`);
    }
    const passthrough: Record<string, unknown> = { ...params };
    delete passthrough.model;
    delete passthrough.operation;
    delete passthrough.slim;
    delete passthrough.max_texture_size;
    delete passthrough.jpeg_quality;
    delete passthrough.quad;
    if (effectiveOp === 'retarget' || effectiveOp === 'convert') {
      if (passthrough.out_format !== undefined && String(passthrough.out_format).trim().toLowerCase() !== 'glb') {
        throw new Error(`3d-asset operation=${effectiveOp} only imports GLB outputs (out_format="glb")`);
      }
      passthrough.out_format = 'glb';
    }
    if (effectiveOp === 'retarget') {
      if (!hasRetargetAnimation) {
        throw new Error(
          '3d-asset operation=retarget requires an animation (pass parameters.animation="preset:idle" or parameters.animations=["preset:idle","preset:run","preset:slash"], or options.rigPreset)',
        );
      }
      retargetRan = true;
      if (passthrough.animate_in_place === undefined) {
        passthrough.animate_in_place = true;
      }
      // Tripo v3 treats `animation` and `animations` as mutually exclusive; normalize and send only one.
      if (animationsList.length > 0) {
        passthrough.animations = animationsList;
        delete passthrough.animation;
      } else if (animation) {
        passthrough.animation = animation;
        delete passthrough.animations;
      }
    }
    finalTask = await submitAndWaitTask(fetcher, config, {
      model: modelId,
      operation: effectiveOp,
      ...(ctx.prompt.trim() ? { prompt: ctx.prompt.trim() } : {}),
      parameters: passthrough,
    }, `${ctx.requestId}-${effectiveOp}`, pollMs, {
      existingTaskId: checkpoint.retargetTaskId,
      deadlineMs: pipelineDeadlineMs,
      onSubmitted: async id => { checkpoint.retargetTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
      onTerminalFailure: recordTerminalFailure,
      verifyBeforeRetry: verifyCredentialBeforeRetry,
    });
  } else if (tripoModel && TRIPO_MEDIA_PASSTHROUGH_OPERATIONS.has(effectiveOp)) {
    if (effectiveOp === 'multiview_to_model' && ctx.references.length < 2 && !Array.isArray(params.files)) {
      throw new Error('3d-asset operation=multiview_to_model requires at least 2 reference image assets (or parameters.files)');
    }
    if (effectiveOp === 'multiview_to_model' && ctx.references.length > 4) {
      throw new Error('3d-asset operation=multiview_to_model on tripo-3.0 accepts at most 4 reference image assets');
    }
    const passthrough = stripLocal3dControlParameters(params, tripoModel);
    let uploadedIds: string[] | undefined = checkpoint.uploadAssetIds?.length === ctx.references.length ? checkpoint.uploadAssetIds : undefined;
    if (!uploadedIds && ctx.references.length > 0 && !checkpoint.baseTaskId) {
      uploadedIds = [];
      for (const [idx, ref] of ctx.references.entries()) {
        const uploadId = await uploadReferenceImage(fetcher, config, ref.filename, `${ctx.requestId}-ref-${idx}`, retryBaseDelayMs, verifyCredentialBeforeRetry);
        uploadedIds.push(uploadId);
      }
      checkpoint.uploadAssetIds = uploadedIds;
      await saveCheckpoint(checkpointPath, checkpoint);
    }
    finalTask = await submitAndWaitTask(fetcher, config, {
      model: modelId,
      operation: effectiveOp,
      ...(ctx.prompt.trim() ? { prompt: ctx.prompt.trim() } : {}),
      ...(uploadedIds?.length ? { image_asset_ids: uploadedIds } : {}),
      ...(Object.keys(passthrough).length ? { parameters: passthrough } : {}),
    }, `${ctx.requestId}-${effectiveOp.replace(/[^a-zA-Z0-9_-]/g, '_')}`, pollMs, {
      existingTaskId: checkpoint.baseTaskId,
      deadlineMs: pipelineDeadlineMs,
      onSubmitted: async id => { checkpoint.baseTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
      onTerminalFailure: recordTerminalFailure,
      onAssetNotFound: invalidateUploadedAssets,
      verifyBeforeRetry: verifyCredentialBeforeRetry,
    });
    baseTaskId = finalTask.taskId;
  } else if (!tripoModel && (isResumingGenericTask || allowedGenericOps?.has(effectiveOp))) {
    const passthrough = meshParams;
    let uploadedIds: string[] | undefined = checkpoint.uploadAssetIds?.length === ctx.references.length ? checkpoint.uploadAssetIds : undefined;
    if (!uploadedIds && ctx.references.length > 0 && !checkpoint.baseTaskId) {
      uploadedIds = [];
      for (const [idx, ref] of ctx.references.entries()) {
        const uploadId = await uploadReferenceImage(fetcher, config, ref.filename, `${ctx.requestId}-ref-${idx}`, retryBaseDelayMs, verifyCredentialBeforeRetry);
        uploadedIds.push(uploadId);
      }
      checkpoint.uploadAssetIds = uploadedIds;
      await saveCheckpoint(checkpointPath, checkpoint);
    }
    finalTask = await submitAndWaitTask(fetcher, config, {
      model: modelId,
      operation: effectiveOp,
      ...(ctx.prompt.trim() ? { prompt: ctx.prompt.trim() } : {}),
      ...(uploadedIds?.length ? { image_asset_ids: uploadedIds } : {}),
      ...(Object.keys(passthrough).length ? { parameters: passthrough } : {}),
    }, `${ctx.requestId}-${effectiveOp.replace(/[^a-zA-Z0-9_-]/g, '_')}`, pollMs, {
      existingTaskId: checkpoint.baseTaskId,
      deadlineMs: pipelineDeadlineMs,
      onSubmitted: async id => { checkpoint.baseTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
      onTerminalFailure: recordTerminalFailure,
      onAssetNotFound: invalidateUploadedAssets,
      verifyBeforeRetry: verifyCredentialBeforeRetry,
    });
    baseTaskId = finalTask.taskId;
  } else {
    throw new Error(
      tripoModel
        ? `Unsupported 3d-asset operation: ${effectiveOp} (3d-asset only supports GLB-producing Tripo operations)`
        : `Unsupported 3d-asset operation: ${effectiveOp} (model ${modelId} supports ${[...(allowedGenericOps ?? GENERIC_3D_BASE_OPERATIONS)].join(', ')}; choose a model advertising this operation via capabilities.operations)`,
    );
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-3d-'));
  const cleanup = async () => {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  };
  const onCommitted = async () => {
    await rm(checkpointPath, { force: true }).catch(() => {});
  };
  try {
    const rawPath = path.join(tempDir, 'raw.glb');
    const slimPath = path.join(tempDir, 'slim.glb');
    config.telemetry?.report('decoding');
    const artifact = selectGlbArtifact(finalTask.artifacts, tripoModel);
    const rawBytes = await downloadArtifact(fetcher, redirectTransport, config, artifact, rawPath);

    const shouldSlim = params.slim !== false;
    const finalGlb = shouldSlim
      ? await maybeOptimizeGlb(rawPath, slimPath)
      : { file: rawPath, slimmed: false, bytes: rawBytes, convertedImages: 0, savedBytes: 0 };

    const glbInfo = inspectGlb(await readFile(finalGlb.file));
    return {
      sourcePath: finalGlb.file,
      name: ctx.prompt.trim() ? ctx.prompt.trim().slice(0, 80) : `3D Asset (${effectiveOp})`,
      cleanup,
      onCommitted,
      result: {
        provider: config.provider,
        model: modelId,
        operation: effectiveOp,
        taskId: finalTask.taskId,
        ...(baseTaskId && baseTaskId !== finalTask.taskId ? { baseTaskId } : {}),
        ...(rigTaskId ? { rigTaskId } : {}),
        ...(retargetRan && animation ? { animation } : {}),
        ...(retargetRan && animationsList.length > 0 ? { requestedAnimations: animationsList } : {}),
        ...(faceLimit !== undefined ? { faceLimit } : {}),
        rawBytes,
        bytes: finalGlb.bytes,
        slimmed: finalGlb.slimmed,
        ...(finalGlb.slimmed ? { convertedImages: finalGlb.convertedImages, savedBytes: finalGlb.savedBytes } : {}),
        triangles: glbInfo.triangleCount,
        meshes: glbInfo.meshes.length,
        skins: glbInfo.skins.length,
        ...(glbInfo.boneNames?.length ? { boneNames: glbInfo.boneNames } : {}),
        animations: glbInfo.animations.length,
        animationNames: glbInfo.animations.map((a: { name: string }) => a.name),
      },
    };
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function isGlbArtifactDescriptor(artifact: TripoArtifact): boolean {
  const name = (artifact.name ?? '').toLowerCase();
  const format = (artifact.format ?? '').toLowerCase();
  const contentType = (artifact.content_type ?? '').toLowerCase();
  const contentPath = (artifact.content_path ?? '').toLowerCase();
  return name === 'model'
    || name === 'collidermesh'
    || name === 'mesh'
    || name.endsWith('.glb')
    || format === 'glb'
    || contentType === 'model/gltf-binary'
    || contentPath.includes('artifact=model')
    || contentPath.includes('artifact=collidermesh')
    || contentPath.includes('artifact=mesh')
    || contentPath.endsWith('.glb');
}

function isMediaArtifactDescriptor(artifact: TripoArtifact): boolean {
  const name = (artifact.name ?? '').toLowerCase();
  const format = (artifact.format ?? '').toLowerCase();
  const contentType = (artifact.content_type ?? '').toLowerCase();
  const contentPath = (artifact.content_path ?? '').toLowerCase();
  return contentType.startsWith('image/')
    || contentType.startsWith('video/')
    || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm'].includes(format)
    || /\.(png|jpe?g|webp|gif|mp4|webm)(?:$|\?)/i.test(contentPath)
    || /\.(png|jpe?g|webp|gif|mp4|webm)$/i.test(name)
    || /(?:^|[_-])(image|frame|preview|render|rgb)(?:$|[_-])/i.test(name)
    || name.includes('_image');
}

function selectWorldArtifact(artifacts: TripoArtifact[], preferredName?: string): TripoArtifact {
  const downloadable = artifacts.filter(a => Boolean(a.content_path || a.url));
  if (downloadable.length === 0) {
    throw new Error(`3D world task completed without a downloadable artifact: ${JSON.stringify(artifacts).slice(0, 300)}`);
  }
  if (preferredName) {
    const exact = downloadable.find(a => a.name === preferredName);
    if (!exact) {
      const availableNames = downloadable.map(a => a.name || a.content_path || 'unnamed').join(', ');
      throw new Error(`3D world artifact "${preferredName}" was not returned by the task (available: ${availableNames})`);
    }
    return exact;
  }
  return downloadable.find(isGlbArtifactDescriptor)
    ?? downloadable.find(isMediaArtifactDescriptor)
    ?? downloadable[0];
}

type DetectedArtifactFormat = {
  kind: 'glb' | 'image' | 'video' | 'unknown';
  extension: string;
  mimeType: string;
};

function detectDownloadedArtifactFormat(
  buffer: Buffer,
  contentTypeHeader: string | null,
  artifact: TripoArtifact,
): DetectedArtifactFormat {
  if (buffer.length >= 20 && buffer.readUInt32LE(0) === 0x46546c67) {
    return { kind: 'glb', extension: 'glb', mimeType: 'model/gltf-binary' };
  }
  if (buffer.length >= 8
    && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    return { kind: 'image', extension: 'png', mimeType: 'image/png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { kind: 'image', extension: 'jpg', mimeType: 'image/jpeg' };
  }
  if (buffer.length >= 12
    && buffer.toString('ascii', 0, 4) === 'RIFF'
    && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { kind: 'image', extension: 'webp', mimeType: 'image/webp' };
  }
  if (buffer.length >= 6 && (buffer.toString('ascii', 0, 6) === 'GIF87a' || buffer.toString('ascii', 0, 6) === 'GIF89a')) {
    return { kind: 'image', extension: 'gif', mimeType: 'image/gif' };
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12).trim();
    if (/^avi[fs]$/.test(brand)) return { kind: 'image', extension: 'avif', mimeType: 'image/avif' };
    return { kind: 'video', extension: 'mp4', mimeType: 'video/mp4' };
  }
  if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { kind: 'video', extension: 'webm', mimeType: 'video/webm' };
  }
  const declaredMime = (contentTypeHeader?.split(';')[0] ?? artifact.content_type ?? '').trim().toLowerCase();
  const declaredExt = (artifact.format ?? '').trim().toLowerCase().replace(/^\./, '');
  return {
    kind: 'unknown',
    extension: declaredExt || 'bin',
    mimeType: declaredMime || 'application/octet-stream',
  };
}

async function downloadRawArtifact(
  fetcher: Fetcher,
  redirectTransport: SpatialRedirectTransport,
  config: Resolved3dEndpoint,
  artifact: TripoArtifact,
): Promise<{ buffer: Buffer; contentType: string | null }> {
  config.telemetry?.report('downloading');
  const target = resolveArtifactDownloadTarget(config, artifact);
  const controller = new AbortController();
  return retryRead(async () => {
    const res = await fetchSpatialArtifactResponse(fetcher, redirectTransport, target, '3D world artifact');
    const buffer = await readBoundedResponseBuffer(res, MAX_SPATIAL_DOWNLOAD_BYTES);
    return { buffer, contentType: res.headers.get('content-type') };
  }, controller.signal, 3, async () => { config.telemetry?.report('reconnecting'); }, async () => { config.telemetry?.report('downloading'); });
}

export async function runOpenDesignWorldScript(ctx: CapabilityScriptContext): Promise<CapabilityScriptOutput> {
  const params = ctx.parameters ?? {};
  const requestedRaw = ctx.model || (typeof params.model === 'string' ? params.model : undefined);
  const requested = parseProviderModel(requestedRaw);
  const checkpointPath = checkpointFileFor(ctx.store, 'world', ctx.requestId);
  const checkpoint = await readCheckpoint(checkpointPath);
  const hasSubmittedWorldTask = Boolean(checkpoint.worldTaskId);
  const rawParamOp = typeof params.operation === 'string' && params.operation.trim() ? params.operation.trim() : undefined;
  const explicitParamOp = rawParamOp && rawParamOp !== 'auto' ? rawParamOp : undefined;
  const rawOptionOp = typeof ctx.options.operation === 'string' && ctx.options.operation.trim() ? ctx.options.operation.trim() : undefined;
  const optionOp = rawOptionOp && rawOptionOp !== 'auto' ? rawOptionOp : undefined;
  const hasAtlasGenerateInputs = Array.isArray(params.contextFrames) && params.contextFrames.length > 0
    && Array.isArray(params.targetCameras) && params.targetCameras.length > 0;

  let operation: string;
  if (explicitParamOp) {
    operation = explicitParamOp;
  } else if (optionOp) {
    operation = optionOp;
  } else if (hasAtlasGenerateInputs) {
    operation = 'atlasGenerate';
  } else if (ctx.references.length > 0 && !ctx.prompt.trim()) {
    operation = 'images2PosedRGBD';
  } else {
    operation = 'atlasTextToImage';
  }

  const matchLegacyWorldModel: LegacySpatialModelMatcher = (provider, liveModels = []) => {
    if (!checkpoint.inputFingerprint) return undefined;
    const candidateModels = requested.modelId
      ? [requested.modelId]
      : [...new Set([
          ...(checkpoint.modelId ? [checkpoint.modelId] : []),
          DEFAULT_WORLD_MODEL,
          ...liveModels.map(m => m.modelId),
        ])];
    for (const candidateModelId of candidateModels) {
      const fp = legacySpatialInputFingerprint({
        domain: 'world',
        provider,
        modelId: candidateModelId,
        operation,
        prompt: ctx.prompt,
        references: ctx.references,
        options: ctx.options,
        parameters: params,
      });
      if (fp === checkpoint.inputFingerprint) return candidateModelId;
    }
    return undefined;
  };
  const resolvedTarget = await resolveEndpointForSpatialRun(
    ctx.store,
    'world',
    checkpoint,
    hasSubmittedWorldTask,
    requested.provider,
    matchLegacyWorldModel,
  );
  const resolvedConfig = resolvedTarget?.endpoint;
  if (!resolvedConfig) {
    throw new Error(
      requested.provider
        ? `CAPABILITY_UNAVAILABLE: Provider ${requested.provider} has no active 3D world model`
        : 'CAPABILITY_UNAVAILABLE: No active 3D world model (e.g. worldlabs-atlas) is exposed on your configured OpenDesign account or Cloud gateway.',
    );
  }
  const credFp = spatialCredentialFingerprint(resolvedConfig.baseUrl, resolvedConfig.apiKey);
  const worldModelInCatalog = !requested.modelId || resolvedConfig.models.some(m => m.modelId === requested.modelId);
  const canDeferMissingWorldModelToCheckpoint = hasSubmittedWorldTask
    && (!checkpoint.modelId || checkpoint.modelId === requested.modelId);
  if (requested.modelId && !worldModelInCatalog && !canDeferMissingWorldModelToCheckpoint) {
    throw new Error(`CAPABILITY_MODEL_INCOMPATIBLE: Model ${requestedRaw} is not available on provider ${resolvedConfig.provider}`);
  }
  const gateway = gatewayFor(ctx.store);
  const fetcher = resolveFetcher(ctx.store);
  const redirectTransport = resolveSpatialRedirectTransport(ctx.store, fetcher);
  const pollMs = gateway.options.pollMs ?? POLL_INTERVAL_MS;
  const modelId = requested.modelId
    ?? resolvedTarget?.legacyMatchedModelId
    ?? (hasSubmittedWorldTask && checkpoint.modelId && (!checkpoint.origin || checkpoint.origin === resolvedConfig.baseUrl) && (!checkpoint.credentialFingerprint || checkpoint.credentialFingerprint === credFp)
      ? checkpoint.modelId
      : undefined)
    ?? resolvedConfig.models.find(m => m.modelId === DEFAULT_WORLD_MODEL)?.modelId
    ?? resolvedConfig.models[0]?.modelId
    ?? DEFAULT_WORLD_MODEL;
  const accountPlan = resolvedConfig.provider === 'account'
    ? (await gateway.status().catch(() => undefined))?.providers.find(p => p.id === 'account')?.plan
    : undefined;
  const taskTimeoutMs = resolveTaskTimeoutMs(ctx.store, 'world');
  const config: Resolved3dEndpoint = ctx.reportStage
    ? {
        ...resolvedConfig,
        taskTimeoutMs,
        telemetry: {
          report: (stage, meta) => ctx.reportStage?.(stage, {
            provider: resolvedConfig.provider,
            modelId,
            providerOrigin: resolvedConfig.baseUrl,
            spatialKind: 'world',
            pipelineStep: 'world',
            ...(stage === 'uploading' ? { mode: 'image-to-world' as const } : {}),
            ...(accountPlan ? { accountPlan } : {}),
            ...meta,
          }),
        },
      }
    : { ...resolvedConfig, taskTimeoutMs };

  const preferredArtifact = typeof params.artifact === 'string' && params.artifact.trim() ? params.artifact.trim() : undefined;
  const passthrough: Record<string, unknown> = { ...params };
  delete passthrough.model;
  delete passthrough.operation;
  delete passthrough.artifact;
  delete passthrough.slim;
  delete passthrough.max_texture_size;
  delete passthrough.jpeg_quality;

  if (operation === 'atlasTextToImage') {
    if (!ctx.prompt.trim()) {
      throw new Error('3d-world operation=atlasTextToImage requires a non-empty prompt');
    }
  } else if (operation === 'atlasGenerate') {
    const contextFrames = Array.isArray(passthrough.contextFrames) ? passthrough.contextFrames : [];
    const targetCameras = Array.isArray(passthrough.targetCameras) ? passthrough.targetCameras : [];
    if (contextFrames.length === 0 || targetCameras.length === 0) {
      throw new Error(
        '3d-world operation=atlasGenerate requires non-empty parameters.contextFrames and parameters.targetCameras (for text-only scene generation use operation="atlasTextToImage")',
      );
    }
    const validFrame = contextFrames.every(frame =>
      Boolean(frame) && typeof frame === 'object' && !Array.isArray(frame)
      && Boolean((frame as Record<string, unknown>).imageAsset) && Boolean((frame as Record<string, unknown>).camera),
    );
    const validCam = targetCameras.every(cam =>
      Boolean(cam) && typeof cam === 'object' && !Array.isArray(cam)
      && Boolean((cam as Record<string, unknown>).extrinsics) && Boolean((cam as Record<string, unknown>).intrinsics),
    );
    if (!validFrame || !validCam) {
      throw new Error(
        '3d-world operation=atlasGenerate expects contextFrames items with { imageAsset, camera, depth? } and targetCameras items with { extrinsics, intrinsics } (from images2PosedRGBD or aligned RGB-D assets).',
      );
    }
  } else if (operation === 'images2PosedRGBD') {
    const hasParamImages = (Array.isArray(passthrough.image_asset_ids) && passthrough.image_asset_ids.length > 0)
      || (Array.isArray(passthrough.images) && passthrough.images.length > 0)
      || (Array.isArray(passthrough.frames) && passthrough.frames.length > 0);
    if (ctx.references.length === 0 && !hasParamImages) {
      throw new Error('3d-world operation=images2PosedRGBD requires at least 1 reference image asset');
    }
  } else if (!ctx.prompt.trim() && ctx.references.length === 0 && Object.keys(passthrough).length === 0) {
    throw new Error(`3d-world operation=${operation} requires a prompt, reference images, or native Atlas v2 parameters`);
  }

  const inputFingerprint = spatialInputFingerprint({
    domain: 'world',
    provider: config.provider,
    origin: config.baseUrl,
    credentialFingerprint: credFp,
    modelId,
    operation,
    prompt: ctx.prompt,
    references: ctx.references,
    options: ctx.options,
    parameters: params,
  });
  const legacyFingerprint = legacySpatialInputFingerprint({
    domain: 'world',
    provider: config.provider,
    modelId,
    operation,
    prompt: ctx.prompt,
    references: ctx.references,
    options: ctx.options,
    parameters: params,
  });
  assertCheckpointMatchesInput(
    checkpoint,
    inputFingerprint,
    ctx.requestId,
    { provider: config.provider, origin: config.baseUrl, credentialFingerprint: credFp, modelId, operation },
    legacyFingerprint,
  );
  assertCheckpointNotTerminal(checkpoint, '3D world');
  const retryBaseDelayMs = pollMs < 100 ? pollMs : undefined;
  const verifyCredentialBeforeRetry = () => verifySpatialCredential(ctx.store, config);
  let imageAssetIds: string[] | undefined = checkpoint.uploadAssetIds?.length === ctx.references.length ? checkpoint.uploadAssetIds : undefined;
  if (!imageAssetIds && ctx.references.length > 0 && !checkpoint.worldTaskId) {
    imageAssetIds = [];
    for (const [idx, ref] of ctx.references.entries()) {
      const uploadId = await uploadReferenceImage(fetcher, config, ref.filename, `${ctx.requestId}-wref-${idx}`, retryBaseDelayMs, verifyCredentialBeforeRetry);
      imageAssetIds.push(uploadId);
    }
    checkpoint.uploadAssetIds = imageAssetIds;
    await saveCheckpoint(checkpointPath, checkpoint);
  }

  const pipelineDeadlineMs = Date.now() + config.taskTimeoutMs;
  const task = await submitAndWaitTask(
    fetcher,
    config,
    {
      model: modelId,
      operation,
      ...(ctx.prompt.trim() ? { prompt: ctx.prompt.trim() } : {}),
      ...(imageAssetIds?.length ? { image_asset_ids: imageAssetIds } : {}),
      ...(Object.keys(passthrough).length ? { parameters: passthrough } : {}),
    },
    `${ctx.requestId}-world`,
    pollMs,
    {
      taskBasePath: '/api/v1/media/worlds/tasks',
      existingTaskId: checkpoint.worldTaskId,
      deadlineMs: pipelineDeadlineMs,
      onSubmitted: async id => { checkpoint.worldTaskId = id; await saveCheckpoint(checkpointPath, checkpoint); },
      onTerminalFailure: async failure => { checkpoint.terminalFailure = failure; await saveCheckpoint(checkpointPath, checkpoint); },
      onAssetNotFound: async () => {
        if (checkpoint.uploadAssetIds) {
          delete checkpoint.uploadAssetIds;
          await saveCheckpoint(checkpointPath, checkpoint);
        }
      },
      verifyBeforeRetry: verifyCredentialBeforeRetry,
    },
  );

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'openmotion-world-'));
  const cleanup = async () => {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  };
  const onCommitted = async () => {
    await rm(checkpointPath, { force: true }).catch(() => {});
  };
  try {
    config.telemetry?.report('decoding');
    const artifact = selectWorldArtifact(task.artifacts, preferredArtifact);
    const { buffer, contentType } = await downloadRawArtifact(fetcher, redirectTransport, config, artifact);
    config.telemetry?.report('decoding');
    const detected = detectDownloadedArtifactFormat(buffer, contentType, artifact);
    const artifactDescriptors = task.artifacts.map(a => ({
      ...(a.name ? { name: a.name } : {}),
      ...(a.format ? { format: a.format } : {}),
      ...(a.asset_id ? { asset_id: a.asset_id } : {}),
      ...(a.content_path ? { content_path: a.content_path } : {}),
    }));

    if (detected.kind === 'glb') {
      const rawPath = path.join(tempDir, 'world.glb');
      const slimPath = path.join(tempDir, 'world-slim.glb');
      await writeFile(rawPath, buffer);
      const rawBytes = buffer.length;
      const shouldSlim = params.slim !== false;
      const finalGlb = shouldSlim
        ? await maybeOptimizeGlb(rawPath, slimPath)
        : { file: rawPath, slimmed: false, bytes: rawBytes, convertedImages: 0, savedBytes: 0 };
      const glbInfo = inspectGlb(await readFile(finalGlb.file));
      return {
        sourcePath: finalGlb.file,
        name: ctx.prompt.trim() ? ctx.prompt.trim().slice(0, 80) : `3D World (${operation})`,
        cleanup,
        onCommitted,
        result: {
          provider: config.provider,
          model: modelId,
          operation,
          taskId: task.taskId,
          selectedArtifact: artifact.name ?? 'colliderMesh',
          artifactFormat: 'glb',
          mimeType: 'model/gltf-binary',
          artifacts: artifactDescriptors,
          rawBytes,
          bytes: finalGlb.bytes,
          slimmed: finalGlb.slimmed,
          ...(finalGlb.slimmed ? { convertedImages: finalGlb.convertedImages, savedBytes: finalGlb.savedBytes } : {}),
          triangles: glbInfo.triangleCount,
          meshes: glbInfo.meshes.length,
          skins: glbInfo.skins.length,
          animations: glbInfo.animations.length,
          animationNames: glbInfo.animations.map((a: { name: string }) => a.name),
        },
      };
    }

    if (detected.kind === 'image' || detected.kind === 'video') {
      const mediaPath = path.join(tempDir, `world.${detected.extension}`);
      await writeFile(mediaPath, buffer);
      return {
        sourcePath: mediaPath,
        name: ctx.prompt.trim() ? ctx.prompt.trim().slice(0, 80) : `3D World (${operation})`,
        cleanup,
        onCommitted,
        result: {
          provider: config.provider,
          model: modelId,
          operation,
          taskId: task.taskId,
          selectedArtifact: artifact.name ?? `world.${detected.extension}`,
          artifactFormat: detected.extension,
          mimeType: detected.mimeType,
          artifacts: artifactDescriptors,
          bytes: buffer.length,
        },
      };
    }

    throw new Error(
      `3D world task ${task.taskId} (${operation}) returned artifact "${artifact.name ?? 'unknown'}" (${detected.mimeType}, .${detected.extension}), which cannot be imported directly into Workspace Assets. Run operation="splats2Mesh" for a polygonal .glb mesh or select an image/mesh artifact via parameters.artifact. Returned artifacts: ${JSON.stringify(artifactDescriptors).slice(0, 300)}`,
    );
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
