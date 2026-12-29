/**
 * Deterministic server-side harness writeback for Cloud Pilot OpenAds / Scenario turns.
 *
 * Syncs verified assets, Design projects, Motion projects, and optional extracted brief/social
 * summaries produced during a bound Cloud Pilot turn back into the user's PostgreSQL ScenarioRun
 * without adding LLM-managed workflow tools or modifying L1/L2 system prompts.
 *
 * When asynchronous `shelf_index` jobs are still pending after the foreground wait window, a
 * detached bounded exponential-backoff reconciler continues polling and idempotently syncs late
 * confirmations into the run pool without blocking chat transition to `idle`.
 */
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { DesignProjects } from '../../../design-projects.ts';
import { isUuid } from '../../../shared/project-validation.ts';
import type { PoolItem, PoolRef, ScenarioRun } from '../../../shared/scenario-runs.ts';
import { findScenario, type ScenarioDefinition, type ScenarioStepDefinition } from '../../../shared/scenarios.ts';
import type { SuperAgentArtifact, SuperAgentChat, SuperAgentMessage } from '../../../shared/super-agent.ts';
import { ScenarioError, ScenarioRuns, type ScenarioHost } from '../../scenario-runs.ts';
import type { CloudScenarioAccess } from '../scenario-runs.ts';
import type { LibraryAccess, ShelfIndexReceipt } from '../shelf/library-index.ts';
import { extractBoundWorkflowAttachment, parseWorkflowSummaryBlock } from './workflow-context.ts';
import {
  assignBlackFridayDetailPosterStep,
  inferModalityFromPath,
  isReferenceOnlyAssetToolEvent,
  labelFromPath,
  turnMessagesSinceUser,
  type WorkflowWritebackPoolEntry,
} from './workflow-writeback-helpers.ts';

const DEFAULT_FOREGROUND_DELAYS_MS = [250, 500, 750, 1000, 1500] as const;
const DEFAULT_BACKGROUND_DELAYS_MS = [2000, 4000, 6000, 8000, 10000, 15000, 15000] as const;
const SYNCED_ASSET_RECEIPT_SCOPE = 'pilot-wb-asset';

export type PilotWorkflowWritebackInput = {
  chat: Pick<SuperAgentChat, 'id' | 'messages' | 'artifacts'>;
  directory: string;
  turnStartedAt: number;
  turnUserMessageId?: string;
  turnArtifactIds?: ReadonlySet<string>;
  pilotRequestId?: string;
  outcomeState: 'idle' | 'failed' | 'cancelled' | 'stopped';
  indexedReceipts?: readonly ShelfIndexReceipt[];
  /**
   * Relative `_outputs` paths created or modified during this turn (derived from pre-turn vs
   * post-turn Shelf listings plus in-turn media writes). When provided, immediately-confirmed
   * receipts are strictly limited to paths in this set; when omitted (e.g. resumed turns after a
   * restart), writeback falls back to `version.createdAt >= turnStartedAt` and the durable
   * per-run synced-asset ledger.
   */
  turnChangedOutputPaths?: ReadonlySet<string>;
  outputsProjectId?: string;
  outputsCommittedRevision?: string;
  libraryAccess?: LibraryAccess;
  scenarioAccess: CloudScenarioAccess;
  designProjects?: Pick<DesignProjects, 'get'>;
  motionLookup?: (projectId: string) => Promise<{ title: string } | null>;
  log?: (message: string, detail?: Record<string, unknown>) => void;
  /** Override uniform poll delay in tests (sets both foreground and background step delays when explicit arrays are omitted). */
  pollDelayMs?: number;
  /** Override foreground polling delay schedule in tests. */
  foregroundDelaysMs?: readonly number[];
  /** Override background late-reconciliation delay schedule in tests. */
  backgroundDelaysMs?: readonly number[];
};

export type PilotWorkflowWritebackResult = {
  written: boolean;
  runId?: string;
  briefUpdated?: boolean;
  addedPoolCount?: number;
  linkedDesignProjectId?: string;
  linkedMotionProjectId?: string;
  socialPostsCount?: number;
  pendingReceiptsCount?: number;
  /** Present when detached background reconciliation was scheduled for late-confirming Shelf index receipts. */
  reconcilePromise?: Promise<number>;
};

type DiscoveredAssetRef = {
  assetId: string;
  versionId: string;
  label?: string;
  modalityHint?: 'image' | 'video' | 'audio';
  /** True when discovered via Shelf index receipts (immediate or polled). */
  fromReceipt?: boolean;
  /** True when the asset came only from an immediately-confirmed Shelf receipt (may predate this turn). */
  immediateConfirmed?: boolean;
};

type PendingReceiptItem = { path: string; jobId: string };

function collectTurnAssetRefsFromMessagesAndArtifacts(
  turnMessages: readonly SuperAgentMessage[],
  artifacts: readonly SuperAgentArtifact[],
  turnArtifactIds?: ReadonlySet<string>,
  turnStartedAt?: number,
  turnChangedOutputPaths?: ReadonlySet<string>,
): DiscoveredAssetRef[] {
  const found: DiscoveredAssetRef[] = [];
  const seen = new Set<string>();
  const add = (
    assetId: unknown,
    versionId: unknown,
    label?: unknown,
    modalityHint?: 'image' | 'video' | 'audio',
    fromReceipt?: boolean,
  ) => {
    if (typeof assetId !== 'string' || typeof versionId !== 'string') return;
    if (!isUuid(assetId) || !isUuid(versionId)) return;
    const key = `${assetId}:${versionId}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({
      assetId,
      versionId,
      ...(typeof label === 'string' && label.trim() ? { label: label.trim().slice(0, 120) } : {}),
      ...(modalityHint ? { modalityHint } : {}),
      ...(fromReceipt ? { fromReceipt: true } : {}),
    });
  };

  for (const artifact of artifacts) {
    if (
      turnChangedOutputPaths
      && artifact.id.startsWith('pilot-asset:')
      && artifact.filePath
      && !turnChangedOutputPaths.has(artifact.filePath)
    ) {
      continue;
    }
    const touchedThisTurn = Boolean(
      (turnArtifactIds && turnArtifactIds.has(artifact.id))
      || (typeof turnStartedAt === 'number' && turnStartedAt > 0 && artifact.updatedAt >= turnStartedAt),
    );
    if (!touchedThisTurn) continue;
    if (artifact.assetId && artifact.versionId) {
      const modalityHint = artifact.kind === 'asset-image'
        ? 'image'
        : artifact.kind === 'asset-video'
          ? 'video'
          : artifact.kind === 'asset-audio'
            ? 'audio'
            : undefined;
      add(artifact.assetId, artifact.versionId, artifact.title, modalityHint, artifact.id.startsWith('pilot-asset:'));
    }
  }

  for (const msg of turnMessages) {
    if (msg.role !== 'tool' || !msg.toolEvent || msg.toolEvent.status !== 'completed') continue;
    if (isReferenceOnlyAssetToolEvent(msg.toolEvent)) continue;
    const rawOutput = msg.toolEvent.outputPreview;
    if (typeof rawOutput !== 'string' || (!rawOutput.includes('assetId') && !rawOutput.includes('currentVersionId'))) continue;
    try {
      const parsed = JSON.parse(rawOutput) as Record<string, unknown>;
      const nestedAsset = parsed.asset && typeof parsed.asset === 'object' ? (parsed.asset as Record<string, unknown>) : undefined;
      const nestedVersion = parsed.version && typeof parsed.version === 'object' ? (parsed.version as Record<string, unknown>) : undefined;
      const assetId = parsed.assetId ?? nestedAsset?.id;
      const versionId = parsed.versionId ?? nestedVersion?.id ?? nestedAsset?.currentVersionId;
      const label = parsed.name ?? nestedAsset?.name;
      const rawModality = parsed.modality ?? nestedAsset?.modality;
      const modalityHint = rawModality === 'image' || rawModality === 'video' || rawModality === 'audio'
        ? rawModality
        : undefined;
      add(assetId, versionId, label, modalityHint);
    } catch {
      // fail-open: truncated preview JSON is ignored; indexed Shelf receipts cover generated files authoritatively.
    }
  }

  return found;
}

async function pollPendingReceiptsPass(
  pending: readonly PendingReceiptItem[],
  options: {
    outputsProjectId?: string;
    outputsCommittedRevision?: string;
    libraryAccess?: LibraryAccess;
    delaysMs: readonly number[];
    unrefTimers?: boolean;
    turnChangedOutputPaths?: ReadonlySet<string>;
  },
): Promise<{ confirmed: DiscoveredAssetRef[]; remaining: PendingReceiptItem[] }> {
  const confirmed: DiscoveredAssetRef[] = [];
  const seen = new Set<string>();
  let remaining = options.turnChangedOutputPaths
    ? pending.filter(item => options.turnChangedOutputPaths!.has(item.path))
    : [...pending];

  if (!remaining.length || !options.outputsProjectId || !options.outputsCommittedRevision || !options.libraryAccess) {
    return { confirmed, remaining };
  }

  for (const waitMs of options.delaysMs) {
    if (remaining.length === 0) break;
    if (waitMs > 0) await delay(waitMs, undefined, options.unrefTimers ? { ref: false } : undefined);
    const nextRemaining: PendingReceiptItem[] = [];
    for (const item of remaining) {
      try {
        const res = await options.libraryAccess.index({
          projectId: options.outputsProjectId,
          revision: options.outputsCommittedRevision,
          files: [],
          checkJobId: item.jobId,
          checkPath: item.path,
          source: 'generated',
        }) as { receipts?: ShelfIndexReceipt[] } | undefined;
        const latest = res?.receipts?.[0];
        if (latest?.status === 'confirmed') {
          if (options.turnChangedOutputPaths && !options.turnChangedOutputPaths.has(latest.path)) continue;
          const key = `${latest.assetId}:${latest.versionId}`;
          if (!seen.has(key)) {
            seen.add(key);
            confirmed.push({
              assetId: latest.assetId,
              versionId: latest.versionId,
              label: labelFromPath(latest.path),
              modalityHint: inferModalityFromPath(latest.path),
              fromReceipt: true,
              immediateConfirmed: false,
            });
          }
        } else if (!latest || latest.status === 'pending') {
          nextRemaining.push(item);
        }
      } catch {
        // fail-open: retry transient shelf-index poll errors on the next backoff interval.
        nextRemaining.push(item);
      }
    }
    remaining = nextRemaining;
  }

  return { confirmed, remaining };
}

async function resolveConfirmedReceipts(
  initialReceipts: readonly ShelfIndexReceipt[] | undefined,
  options: {
    outputsProjectId?: string;
    outputsCommittedRevision?: string;
    libraryAccess?: LibraryAccess;
    delaysMs: readonly number[];
    turnChangedOutputPaths?: ReadonlySet<string>;
  },
): Promise<{ confirmed: DiscoveredAssetRef[]; pending: PendingReceiptItem[] }> {
  if (!initialReceipts?.length) return { confirmed: [], pending: [] };
  const confirmed: DiscoveredAssetRef[] = [];
  const seen = new Set<string>();
  const pending: PendingReceiptItem[] = [];

  for (const receipt of initialReceipts) {
    if (options.turnChangedOutputPaths && !options.turnChangedOutputPaths.has(receipt.path)) continue;
    if (receipt.status === 'confirmed') {
      const key = `${receipt.assetId}:${receipt.versionId}`;
      if (!seen.has(key)) {
        seen.add(key);
        confirmed.push({
          assetId: receipt.assetId,
          versionId: receipt.versionId,
          label: labelFromPath(receipt.path),
          modalityHint: inferModalityFromPath(receipt.path),
          fromReceipt: true,
          immediateConfirmed: true,
        });
      }
    } else if (receipt.status === 'pending') {
      pending.push({ path: receipt.path, jobId: receipt.jobId });
    }
  }

  const polled = await pollPendingReceiptsPass(pending, options);
  for (const asset of polled.confirmed) {
    const key = `${asset.assetId}:${asset.versionId}`;
    if (!seen.has(key)) {
      seen.add(key);
      confirmed.push(asset);
    }
  }

  return { confirmed, pending: polled.remaining };
}

function findActiveStepForType(
  scenario: ScenarioDefinition,
  run: ScenarioRun,
  stepType: ScenarioStepDefinition['type'],
): ScenarioStepDefinition | undefined {
  return scenario.steps.find(step => step.type === stepType && run.steps[step.id]?.status !== 'skipped');
}

function wbRequestId(turnKey: string, suffix: string): string {
  return `pilot-wb-${createHash('sha256').update(`${turnKey}:${suffix}`).digest('hex').slice(0, 32)}`;
}

function buildCloudScenarioHost(
  scenarioAccess: CloudScenarioAccess,
  designProjects?: Pick<DesignProjects, 'get'>,
  motionLookup?: (projectId: string) => Promise<{ title: string } | null>,
): ScenarioHost {
  return {
    origin: () => scenarioAccess.publicOrigin,
    assets: async () => { throw new Error('Direct asset generation is handled by Pilot'); },
    createMotionProject: async () => { throw new Error('Motion creation is handled by Pilot'); },
    exportMotionArchive: async () => { throw new Error('Motion export is handled separately'); },
    resolveAsset: async (ref) => {
      if (!scenarioAccess.resolveAsset) {
        throw new Error('ASSET_NOT_FOUND: Cloud asset resolution is unavailable');
      }
      const resolved = await scenarioAccess.resolveAsset(ref);
      if (!resolved) {
        throw new Error(`ASSET_NOT_FOUND: Asset ${ref.assetId} not found`);
      }
      return {
        asset: resolved.asset,
        version: resolved.version,
        filename: resolved.version.filename,
      };
    },
    ...(designProjects ? { design: designProjects as DesignProjects } : {}),
    ...(motionLookup ? { readMotionCatalog: async () => ({ projects: [], sessions: [] }) } : {}),
  };
}

async function withRevisionRetry<T>(
  readRun: () => Promise<ScenarioRun>,
  mutate: (run: ScenarioRun) => Promise<T>,
): Promise<T> {
  const first = await readRun();
  try {
    return await mutate(first);
  } catch (error) {
    if (error instanceof ScenarioError && error.code === 'SCENARIO_CONFLICT') {
      const refreshed = await readRun();
      return mutate(refreshed);
    }
    throw error;
  }
}

function computeMissingBriefPatch(
  summaryBrief: Readonly<Record<string, string | string[]>>,
  currentBrief: Readonly<Record<string, string | string[] | undefined>>,
): Record<string, string | string[]> {
  const patch: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(summaryBrief)) {
    const existing = currentBrief[key];
    const alreadySet = Array.isArray(existing)
      ? existing.length > 0
      : typeof existing === 'string' && existing.trim().length > 0;
    if (!alreadySet) patch[key] = value;
  }
  return patch;
}

function poolAssetKeySet(pool: readonly PoolItem[]): Set<string> {
  return new Set(
    pool
      .filter((item): item is PoolItem & { ref: Extract<PoolRef, { type: 'asset' }> } => item.ref.type === 'asset')
      .map(item => `${item.ref.assetId}:${item.ref.versionId}`),
  );
}

type PoolSyncContext = {
  scenario: ScenarioDefinition;
  runs: ScenarioRuns;
  readRun: () => Promise<ScenarioRun>;
  host: ScenarioHost;
  scenarioAccess: CloudScenarioAccess;
  runId: string;
  chatId: string;
  turnKey: string;
  turnKeyHash: string;
  turnStartedAt: number;
  hasTurnChangedOutputPaths: boolean;
  hasTurnDesignProject: boolean;
  log: (message: string, detail?: Record<string, unknown>) => void;
};

async function syncAssetsToScenarioRun(
  ctx: PoolSyncContext,
  candidates: readonly DiscoveredAssetRef[],
  initialRun: ScenarioRun,
  requestId: string,
): Promise<{ run: ScenarioRun; addedCount: number }> {
  const { scenario, runs, readRun, host, scenarioAccess, runId, chatId, turnKeyHash, turnStartedAt, hasTurnChangedOutputPaths, log } = ctx;
  let currentRun = initialRun;
  if (!candidates.length || !scenarioAccess.resolveAsset) return { run: currentRun, addedCount: 0 };

  const existingAssetKeys = poolAssetKeySet(currentRun.pool);
  const byKey = new Map<string, DiscoveredAssetRef>();
  for (const item of candidates) {
    const key = `${item.assetId}:${item.versionId}`;
    if (existingAssetKeys.has(key)) continue;
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, item);
    else if ((prev.immediateConfirmed && !item.immediateConfirmed) || (prev.fromReceipt && !item.fromReceipt)) {
      byKey.set(key, {
        ...prev,
        ...item,
        label: prev.fromReceipt && item.fromReceipt ? (prev.label ?? item.label) : (item.label ?? prev.label),
        fromReceipt: Boolean(prev.fromReceipt && item.fromReceipt),
        immediateConfirmed: Boolean(prev.immediateConfirmed && item.immediateConfirmed),
      });
    }
  }
  const uniqueCandidates = [...byKey.values()];
  if (!uniqueCandidates.length) return { run: currentRun, addedCount: 0 };

  const poolEntries: WorkflowWritebackPoolEntry[] = [];
  const imageEntries = new Set<WorkflowWritebackPoolEntry>();
  for (const candidate of uniqueCandidates.slice(0, 30)) {
    let modality = candidate.modalityHint;
    let label = candidate.label;
    try {
      const resolved = await scenarioAccess.resolveAsset({ assetId: candidate.assetId, versionId: candidate.versionId });
      if (!resolved) continue;
      if (candidate.immediateConfirmed && !hasTurnChangedOutputPaths && turnStartedAt > 0 && resolved.version.createdAt < turnStartedAt) {
        continue;
      }
      if (candidate.fromReceipt) {
        const priorSync = await scenarioAccess.records
          .readReceipt(SYNCED_ASSET_RECEIPT_SCOPE, `${runId}:${candidate.assetId}:${candidate.versionId}`)
          // fail-open: unreadable sync-ledger receipt falls back to timestamp and pool checks.
          .catch(() => null);
        if (priorSync && priorSync.inputHash !== turnKeyHash) continue;
      }
      if (resolved.asset.modality === 'image' || resolved.asset.modality === 'video' || resolved.asset.modality === 'audio') {
        modality = resolved.asset.modality;
      }
      label = label || resolved.asset.name;
    } catch {
      // fail-open: skip individual unresolved assets while still syncing remaining verified outputs.
      continue;
    }
    if (!modality) continue;
    const targetStep = findActiveStepForType(scenario, currentRun, modality);
    const entry: WorkflowWritebackPoolEntry = {
      ref: { type: 'asset', assetId: candidate.assetId, versionId: candidate.versionId },
      ...(label ? { label } : {}),
      stepId: targetStep?.id ?? null,
      source: 'agent',
    };
    if (modality === 'image') imageEntries.add(entry);
    poolEntries.push(entry);
  }

  if (!poolEntries.length) return { run: currentRun, addedCount: 0 };

  assignBlackFridayDetailPosterStep(scenario, currentRun, poolEntries, ctx.hasTurnDesignProject, imageEntries);

  try {
    const added = await withRevisionRetry(readRun, async latestRun => {
      const latestKeys = poolAssetKeySet(latestRun.pool);
      const freshEntries = poolEntries.filter(entry => !latestKeys.has(`${entry.ref.assetId}:${entry.ref.versionId}`));
      if (!freshEntries.length) return { run: latestRun, poolItemIds: [] as string[], syncedEntries: [] as typeof poolEntries };
      const res = await runs.addPool(
        { runId, expectedRevision: latestRun.revision, requestId, items: freshEntries, recordIteration: true },
        host,
      );
      return { run: res.run, poolItemIds: res.poolItemIds, syncedEntries: freshEntries };
    });
    currentRun = added.run;
    for (const entry of added.syncedEntries) {
      await scenarioAccess.records
        .writeReceipt(SYNCED_ASSET_RECEIPT_SCOPE, `${runId}:${entry.ref.assetId}:${entry.ref.versionId}`, {
          inputHash: turnKeyHash,
          result: { synced: true },
        })
        // fail-open: pool items are already committed; ledger write failure does not roll back writeback.
        .catch(() => {});
    }
    return { run: currentRun, addedCount: added.poolItemIds.length };
  } catch (error) {
    log('Cloud workflow writeback failed to add pool items', { chatId, runId, error: (error as Error)?.message });
    return { run: currentRun, addedCount: 0 };
  }
}

/**
 * Deterministically writes verified deliverables from a completed Cloud Pilot turn back to its
 * bound ScenarioRun. Safe against retries, revision conflicts, slow async media indexing, and
 * failed/cancelled turns.
 */
export async function writeBackPilotWorkflowTurn(
  input: PilotWorkflowWritebackInput,
): Promise<PilotWorkflowWritebackResult> {
  const binding = extractBoundWorkflowAttachment(input.chat.messages, input.turnUserMessageId);
  if (!binding) return { written: false };
  const scenario = findScenario(binding.scenarioId);
  if (!scenario) return { written: false };

  const turnKey = (input.pilotRequestId || input.turnUserMessageId || String(input.turnStartedAt)).slice(0, 96);
  const turnKeyHash = createHash('sha256').update(turnKey).digest('hex');
  const runs = new ScenarioRuns(input.directory, undefined, undefined, input.scenarioAccess.records);
  const log = input.log ?? (() => {});
  const readRun = async (): Promise<ScenarioRun> => (await runs.get(binding.runId)).run;

  let currentRun: ScenarioRun;
  try {
    currentRun = await readRun();
  } catch (error) {
    log('Cloud workflow writeback skipped: bound run could not be read', {
      chatId: input.chat.id,
      runId: binding.runId,
      error: (error as Error)?.message,
    });
    return { written: false, runId: binding.runId };
  }

  if (currentRun.scenarioId !== binding.scenarioId) {
    log('Cloud workflow writeback aborted: scenario mismatch', {
      chatId: input.chat.id,
      runId: binding.runId,
      expected: binding.scenarioId,
      actual: currentRun.scenarioId,
    });
    return { written: false, runId: binding.runId };
  }

  const turnMessages = turnMessagesSinceUser(input.chat.messages, input.turnUserMessageId, input.turnStartedAt);
  const foregroundDelaysMs = input.foregroundDelaysMs
    ?? (input.pollDelayMs !== undefined ? Array.from({ length: 4 }, () => input.pollDelayMs!) : DEFAULT_FOREGROUND_DELAYS_MS);
  const backgroundDelaysMs = input.backgroundDelaysMs
    ?? (input.pollDelayMs !== undefined ? Array.from({ length: 6 }, () => input.pollDelayMs!) : DEFAULT_BACKGROUND_DELAYS_MS);

  let briefUpdated = false;
  let addedPoolCount = 0;
  let linkedDesignProjectId: string | undefined;
  let linkedMotionProjectId: string | undefined;
  let socialPostsCount = 0;

  // 1. Collect verified workspace library assets created or imported during this turn.
  const receiptResult = await resolveConfirmedReceipts(input.indexedReceipts, {
    outputsProjectId: input.outputsProjectId,
    outputsCommittedRevision: input.outputsCommittedRevision,
    libraryAccess: input.libraryAccess,
    delaysMs: foregroundDelaysMs,
    turnChangedOutputPaths: input.turnChangedOutputPaths,
  });
  const artifactAssets = collectTurnAssetRefsFromMessagesAndArtifacts(
    turnMessages,
    input.chat.artifacts,
    input.turnArtifactIds,
    input.turnStartedAt,
    input.turnChangedOutputPaths,
  );

  const hasTurnDesignProject = input.outcomeState === 'idle'
    && Boolean(input.designProjects && input.scenarioAccess.designStudioEnabled)
    && input.chat.artifacts.some(artifact =>
      artifact.kind === 'design-project'
      && typeof artifact.projectId === 'string'
      && artifact.projectId.trim().length > 0
      && ((input.turnArtifactIds && input.turnArtifactIds.has(artifact.id)) || artifact.updatedAt >= input.turnStartedAt),
    );

  const host = buildCloudScenarioHost(input.scenarioAccess, input.designProjects, input.motionLookup);
  const syncCtx: PoolSyncContext = {
    scenario,
    runs,
    readRun,
    host,
    scenarioAccess: input.scenarioAccess,
    runId: binding.runId,
    chatId: input.chat.id,
    turnKey,
    turnKeyHash,
    turnStartedAt: input.turnStartedAt,
    hasTurnChangedOutputPaths: Boolean(input.turnChangedOutputPaths),
    hasTurnDesignProject,
    log,
  };
  const synced = await syncAssetsToScenarioRun(
    syncCtx,
    [...receiptResult.confirmed, ...artifactAssets],
    currentRun,
    wbRequestId(turnKey, 'pool'),
  );
  currentRun = synced.run;
  addedPoolCount = synced.addedCount;

  // Detached bounded reconciliation for slow asynchronous `shelf_index` workers (e.g. video probing).
  let reconcilePromise: Promise<number> | undefined;
  if (
    receiptResult.pending.length > 0
    && input.outputsProjectId
    && input.outputsCommittedRevision
    && input.libraryAccess
    && input.scenarioAccess.resolveAsset
    && backgroundDelaysMs.length > 0
  ) {
    reconcilePromise = (async () => {
      let remaining = receiptResult.pending;
      let totalLateAdded = 0;
      for (let idx = 0; idx < backgroundDelaysMs.length && remaining.length > 0; idx += 1) {
        const pass = await pollPendingReceiptsPass(remaining, {
          outputsProjectId: input.outputsProjectId,
          outputsCommittedRevision: input.outputsCommittedRevision,
          libraryAccess: input.libraryAccess,
          delaysMs: [backgroundDelaysMs[idx]],
          unrefTimers: true,
          turnChangedOutputPaths: input.turnChangedOutputPaths,
        });
        remaining = pass.remaining;
        if (!pass.confirmed.length) continue;
        try {
          const latestRun = await readRun();
          const lateKey = pass.confirmed.map(item => `${item.assetId}:${item.versionId}`).sort().join(',');
          const lateSynced = await syncAssetsToScenarioRun(
            syncCtx,
            pass.confirmed,
            latestRun,
            wbRequestId(turnKey, `pool-late:${lateKey}`),
          );
          totalLateAdded += lateSynced.addedCount;
        } catch (error) {
          log('Cloud workflow late receipt reconciliation failed', { chatId: input.chat.id, runId: binding.runId, error: (error as Error)?.message });
        }
      }
      if (remaining.length > 0) {
        log('Cloud workflow late receipt reconciliation timed out with pending outputs', {
          chatId: input.chat.id,
          runId: binding.runId,
          pendingCount: remaining.length,
        });
      }
      return totalLateAdded;
    })();
    void reconcilePromise.catch((error: unknown) => {
      log('Cloud workflow late receipt reconciliation crashed', {
        chatId: input.chat.id,
        runId: binding.runId,
        error: (error as Error)?.message,
      });
    });
  }

  // Only completed turns can link projects or record extracted brief/social summaries.
  if (input.outcomeState !== 'idle') {
    return {
      written: addedPoolCount > 0,
      runId: binding.runId,
      addedPoolCount,
      ...(receiptResult.pending.length ? { pendingReceiptsCount: receiptResult.pending.length, reconcilePromise } : {}),
    };
  }

  // 2. Link Design project created or updated in this turn to the active web-page step.
  const webPageStep = findActiveStepForType(scenario, currentRun, 'web-page');
  if (webPageStep && input.designProjects && input.scenarioAccess.designStudioEnabled) {
    const designArtifact = [...input.chat.artifacts]
      .reverse()
      .find(artifact =>
        artifact.kind === 'design-project'
        && typeof artifact.projectId === 'string'
        && artifact.projectId.trim().length > 0
        && ((input.turnArtifactIds && input.turnArtifactIds.has(artifact.id)) || artifact.updatedAt >= input.turnStartedAt),
      );
    if (designArtifact?.projectId && currentRun.steps[webPageStep.id]?.links.designProjectId !== designArtifact.projectId) {
      try {
        const linked = await withRevisionRetry(readRun, async latestRun => {
          if (latestRun.steps[webPageStep.id]?.links.designProjectId === designArtifact.projectId) {
            return null;
          }
          return runs.linkDesign(
            {
              runId: binding.runId,
              expectedRevision: latestRun.revision,
              requestId: wbRequestId(turnKey, `design:${designArtifact.projectId}`),
              stepId: webPageStep.id,
              designProjectId: designArtifact.projectId!,
            },
            host,
          );
        });
        if (linked) {
          currentRun = linked.run;
          linkedDesignProjectId = designArtifact.projectId;
        }
      } catch (error) {
        log('Cloud workflow writeback failed to link design project', {
          chatId: input.chat.id,
          runId: binding.runId,
          designProjectId: designArtifact.projectId,
          error: (error as Error)?.message,
        });
      }
    }
  }

  // 3. Link Motion project created or updated in this turn to the active video step.
  const videoStep = findActiveStepForType(scenario, currentRun, 'video');
  if (videoStep && input.motionLookup) {
    const motionArtifact = [...input.chat.artifacts]
      .reverse()
      .find(artifact =>
        artifact.kind === 'motion-project'
        && typeof artifact.projectId === 'string'
        && artifact.projectId.trim().length > 0
        && ((input.turnArtifactIds && input.turnArtifactIds.has(artifact.id)) || artifact.updatedAt >= input.turnStartedAt),
      );
    if (motionArtifact?.projectId && currentRun.steps[videoStep.id]?.links.motionProjectId !== motionArtifact.projectId) {
      try {
        const foundMotion = await input.motionLookup(motionArtifact.projectId);
        if (foundMotion) {
          const motionHost: ScenarioHost = {
            ...host,
            readMotionCatalog: async () => ({
              projects: [{ id: motionArtifact.projectId!, title: foundMotion.title }],
              sessions: [],
            }),
          };
          const linked = await withRevisionRetry(readRun, async latestRun => {
            if (latestRun.steps[videoStep.id]?.links.motionProjectId === motionArtifact.projectId) {
              return null;
            }
            return runs.linkMotion(
              {
                runId: binding.runId,
                expectedRevision: latestRun.revision,
                requestId: wbRequestId(turnKey, `motion:${motionArtifact.projectId}`),
                stepId: videoStep.id,
                projectId: motionArtifact.projectId!,
              },
              motionHost,
            );
          });
          if (linked) {
            currentRun = linked.run;
            linkedMotionProjectId = motionArtifact.projectId;
          }
        }
      } catch (error) {
        log('Cloud workflow writeback failed to link motion project', { chatId: input.chat.id, runId: binding.runId, motionProjectId: motionArtifact.projectId, error: (error as Error)?.message });
      }
    }
  }

  // 4. Parse optional fenced workflow summary from the turn's assistant reply for brief fill + social copy.
  const assistantText = turnMessages
    .filter(msg => msg.role === 'assistant' && typeof msg.text === 'string' && msg.text.trim())
    .map(msg => msg.text)
    .join('\n\n');
  const summary = parseWorkflowSummaryBlock(assistantText, scenario);

  if (summary?.brief) {
    try {
      const updated = await withRevisionRetry(readRun, async latestRun => {
        const missingOnlyPatch = computeMissingBriefPatch(summary.brief!, latestRun.brief);
        if (Object.keys(missingOnlyPatch).length === 0) return null;
        return runs.updateBrief({
          runId: binding.runId,
          expectedRevision: latestRun.revision,
          requestId: wbRequestId(turnKey, 'brief'),
          brief: missingOnlyPatch,
        });
      });
      if (updated) {
        currentRun = updated.run;
        briefUpdated = true;
      }
    } catch (error) {
      log('Cloud workflow writeback failed to update brief', { chatId: input.chat.id, runId: binding.runId, error: (error as Error)?.message });
    }
  }

  const socialStep = findActiveStepForType(scenario, currentRun, 'social-pack');
  if (socialStep && summary?.socialPosts?.length) {
    try {
      const recorded = await withRevisionRetry(readRun, latestRun =>
        runs.addIteration({
          runId: binding.runId,
          expectedRevision: latestRun.revision,
          requestId: wbRequestId(turnKey, 'social'),
          stepId: socialStep.id,
          iteration: {
            source: 'agent',
            outputs: [{ type: 'social', posts: summary.socialPosts! }],
          },
        }),
      );
      currentRun = recorded.run;
      socialPostsCount = summary.socialPosts.length;
    } catch (error) {
      log('Cloud workflow writeback failed to save social posts', { chatId: input.chat.id, runId: binding.runId, error: (error as Error)?.message });
    }
  }

  return {
    written: Boolean(addedPoolCount || linkedDesignProjectId || linkedMotionProjectId || briefUpdated || socialPostsCount),
    runId: binding.runId,
    briefUpdated,
    addedPoolCount,
    linkedDesignProjectId,
    linkedMotionProjectId,
    socialPostsCount,
    ...(receiptResult.pending.length ? { pendingReceiptsCount: receiptResult.pending.length, reconcilePromise } : {}),
  };
}
