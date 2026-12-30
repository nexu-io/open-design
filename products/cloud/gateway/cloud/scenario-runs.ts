/**
 * Cloud scenario / OpenAds workflow store access as conversation code sees it.
 *
 * Cloud scenario runs live in PostgreSQL (`createPgScenarioStores`), not on local disk. The cloud
 * bridge registers one `CloudScenarioAccess` per workspace store directory so Pilot turns can read
 * an attached workflow run before sending the turn and write verified turn outputs back afterward.
 * Without a registration (local desktop mode) nothing is looked up here.
 */
import type { DesignProjects } from '../../design-projects.ts';
import type { AssetVersion, LibraryAsset } from '../../shared/asset-library.ts';
import { isUuid } from '../../shared/project-validation.ts';
import type { ScenarioRun } from '../../shared/scenario-runs.ts';
import { findScenario, type ScenarioDefinition } from '../../shared/scenarios.ts';
import type { SuperAgentChat, SuperAgentResourceAttachment } from '../../shared/super-agent.ts';
import { isWorkflowChannelPack } from '../../shared/workflow-channel.ts';
import type { ScenarioRecordStore } from '../../src/contracts/scenario-store.ts';
import { ScenarioRuns } from '../scenario-runs.ts';
import { motionProjectLookupFor } from './motion-projects.ts';
import type { PilotDeliveryEvidence } from './pilot/saved-delivery.ts';
import { extractBoundWorkflowAttachment } from './pilot/workflow-context.ts';
import { writeBackPilotWorkflowTurn } from './pilot/workflow-writeback.ts';
import { gameShelf, listShelfFilesAt, type ShelfFileEntry } from './shelf/client.ts';
import { libraryAccessFor, type ShelfIndexReceipt } from './shelf/library-index.ts';
import {
  chatOutputsShelfProject,
  indexChatOutputs,
  OUTPUTS_MOUNT,
  reconcilePilotOutputArtifacts,
} from './shelf/outputs.ts';

export type ResolvedCloudScenarioAsset = {
  asset: LibraryAsset;
  version: AssetVersion;
};

export type CloudScenarioAccess = {
  records: ScenarioRecordStore;
  designStudioEnabled: boolean;
  publicOrigin: string;
  resolveAsset?: (ref: { assetId: string; versionId?: string }) => Promise<ResolvedCloudScenarioAsset | null>;
};

type UnsettledBaselineRecord = {
  projectId?: string;
  revision?: string;
  empty?: boolean;
  requestId?: string;
};

type CapturedTurnBaseline = {
  files: ReadonlyMap<string, string>;
  record: UnsettledBaselineRecord;
};

const registered = new Map<string, CloudScenarioAccess>();
const pendingTurnOutputBaselines = new Map<string, CapturedTurnBaseline>();
const MAX_PENDING_BASELINES = 256;

function baselineKey(chatId: string, pilotRequestId?: string): string | undefined {
  return pilotRequestId ? `${chatId}:${pilotRequestId}` : undefined;
}

function rememberBaseline(key: string, baseline: CapturedTurnBaseline): void {
  if (pendingTurnOutputBaselines.size >= MAX_PENDING_BASELINES) {
    const oldest = pendingTurnOutputBaselines.keys().next().value;
    if (oldest !== undefined) pendingTurnOutputBaselines.delete(oldest);
  }
  pendingTurnOutputBaselines.set(key, baseline);
}

function takeBaseline(chatId: string, pilotRequestId: string | undefined, consume: boolean): CapturedTurnBaseline | undefined {
  const key = baselineKey(chatId, pilotRequestId);
  if (!key) return undefined;
  const found = pendingTurnOutputBaselines.get(key);
  if (consume && found !== undefined) pendingTurnOutputBaselines.delete(key);
  return found;
}

/** Clears in-process turn baseline cache (used by tests to simulate a pod restart before pickup). */
export function clearPendingWorkflowOutputBaselinesForTesting(): void {
  pendingTurnOutputBaselines.clear();
}

export function setScenarioAccess(directory: string, access: CloudScenarioAccess | undefined): void {
  if (access) registered.set(directory, access);
  else registered.delete(directory);
}

function scenarioAccessFor(directory: string): CloudScenarioAccess | undefined {
  return registered.get(directory);
}

/** Reports whether cloud Design Studio is enabled for this workspace when scenario access is configured. */
export function cloudScenarioDesignStudioEnabled(directory: string): boolean | undefined {
  const access = scenarioAccessFor(directory);
  return access ? access.designStudioEnabled : undefined;
}

export function validateWorkflowAttachments(attachments: readonly SuperAgentResourceAttachment[] | undefined): void {
  for (const attachment of attachments ?? []) {
    if (attachment.runId !== undefined && (attachment.kind !== 'workflow' || !isUuid(attachment.runId))) {
      throw new Error('Invalid saved workflow run association');
    }
    if (
      attachment.workflowChannel !== undefined
      && (attachment.kind !== 'workflow' || !isWorkflowChannelPack(attachment.workflowChannel))
    ) {
      throw new Error('Invalid workflow channel association');
    }
  }
}

export function createCloudWorkflowRunLookup(
  directory: string,
): ((scenarioId: string, runId: string) => Promise<{
  scenario: ScenarioDefinition;
  run: ScenarioRun;
  designStudioEnabled: boolean;
  locale?: string;
} | null>) | undefined {
  if (!scenarioAccessFor(directory)) return undefined;
  return async (scenarioId: string, runId: string) => {
    const access = scenarioAccessFor(directory);
    const scenario = findScenario(scenarioId);
    if (!access || !scenario) return null;
    const runs = new ScenarioRuns(directory, undefined, undefined, access.records);
    try {
      const { run } = await runs.get(runId);
      if (run.scenarioId !== scenarioId) return null;
      return {
        scenario,
        run,
        designStudioEnabled: access.designStudioEnabled,
        ...(run.locale ? { locale: run.locale } : {}),
      };
    } catch {
      // fail-open: missing or inaccessible run returns null so attachment preparation emits workflowNotFound.
      return null;
    }
  };
}

async function loadBaselineFromRecord(
  record: UnsettledBaselineRecord,
): Promise<ReadonlyMap<string, string> | undefined> {
  if (record.empty) return new Map();
  if (!record.projectId || !record.revision) return undefined;
  const shelf = gameShelf();
  if (!shelf) return undefined;
  try {
    const { files } = await listShelfFilesAt(shelf, record.projectId, undefined, record.revision);
    return new Map(files.map(file => [file.path, file.etag]));
  } catch {
    // fail-open: unreadable or pruned Shelf revision falls back to version timestamps and synced-asset receipts.
    return undefined;
  }
}

/**
 * Captures the conversation `_outputs` path->etag baseline before a workflow-bound Pilot turn and
 * persists it onto `chat.remote.workflowOutputsUnsettledBaseline` under the active turn hold so it
 * survives pod restarts, failures, and cancellations until a settled `idle` turn clears it.
 */
export async function snapshotWorkflowOutputsBeforeTurn(
  directory: string,
  chat: Pick<SuperAgentChat, 'id' | 'messages' | 'remote'>,
  turnUserMessageId?: string,
  pilotRequestId?: string,
  persistChat?: () => Promise<unknown>,
): Promise<ReadonlyMap<string, string> | undefined> {
  if (!scenarioAccessFor(directory)) return undefined;
  if (!extractBoundWorkflowAttachment(chat.messages, turnUserMessageId)) return undefined;
  const unsettled = chat.remote?.workflowOutputsUnsettledBaseline;
  const projectId = chatOutputsShelfProject(chat);
  let baseline: ReadonlyMap<string, string> | undefined;
  let record: UnsettledBaselineRecord | undefined;

  if (unsettled) {
    baseline = await loadBaselineFromRecord(unsettled);
    if (baseline) record = unsettled;
  } else if (!projectId) {
    baseline = new Map();
    record = { empty: true, ...(pilotRequestId ? { requestId: pilotRequestId } : {}) };
  } else {
    const shelf = gameShelf();
    if (!shelf) return undefined;
    try {
      const { revision, files } = await listShelfFilesAt(shelf, projectId);
      baseline = new Map(files.map(file => [file.path, file.etag]));
      record = { projectId, revision, ...(pilotRequestId ? { requestId: pilotRequestId } : {}) };
    } catch {
      // fail-open: turn-end writeback falls back to version timestamps and synced-asset receipts.
      return undefined;
    }
  }

  if (!baseline || !record) return undefined;
  if (!unsettled) {
    chat.remote = { ...chat.remote, workflowOutputsUnsettledBaseline: record };
  }
  const key = baselineKey(chat.id, pilotRequestId);
  if (key) rememberBaseline(key, { files: baseline, record });
  if (!unsettled && persistChat) {
    await persistChat().catch(error => {
      console.warn('[super-agent] Could not persist workflow output baseline before turn', {
        chatId: chat.id,
        error: (error as Error)?.message,
      });
    });
  }
  return baseline;
}

/** Ensures an interrupted workflow turn carries its pre-turn `_outputs` baseline before `stop()` saves and releases the turn hold. */
export function preserveUnsettledWorkflowOutputsBaseline(
  directory: string,
  chat: Pick<SuperAgentChat, 'id' | 'messages' | 'remote'>,
  turnUserMessageId?: string,
  pilotRequestId?: string,
): boolean {
  if (chat.remote?.workflowOutputsUnsettledBaseline) return false;
  if (!scenarioAccessFor(directory) || !extractBoundWorkflowAttachment(chat.messages, turnUserMessageId)) return false;
  const captured = takeBaseline(chat.id, pilotRequestId, false);
  const projectId = chatOutputsShelfProject(chat);
  const recordToKeep: UnsettledBaselineRecord | undefined = captured?.record
    ?? (!projectId ? { empty: true, ...(pilotRequestId ? { requestId: pilotRequestId } : {}) } : undefined);
  if (!recordToKeep) return false;
  chat.remote = { ...chat.remote, workflowOutputsUnsettledBaseline: recordToKeep };
  return true;
}

export async function indexAndWriteBackPilotTurnOutputs(params: {
  directory: string;
  chat: SuperAgentChat;
  deleted?: boolean;
  hasPilotStop?: boolean;
  cancelledOutputs?: Promise<void>;
  setCancelledOutputs: (next: Promise<void> | undefined) => void;
  turnStartedAt: number;
  turnUserMessageId?: string;
  turnArtifactIds?: ReadonlySet<string>;
  presentedArtifactIds?: Set<string>;
  pilotRequestId?: string;
  outputsBeforeTurn?: ReadonlyMap<string, string>;
  pilotDelivery?: Pick<PilotDeliveryEvidence, 'media'>;
  outcome: { state: 'idle' | 'failed' | 'cancelled' | 'stopped'; revisions?: Record<string, string> };
  designProjects?: Pick<DesignProjects, 'get'>;
  skipWriteback?: boolean;
}): Promise<{ chatMutated: boolean }> {
  const projectId = chatOutputsShelfProject(params.chat);
  const library = libraryAccessFor(params.directory);
  const shelf = gameShelf();
  const captured = takeBaseline(params.chat.id, params.pilotRequestId, !params.skipWriteback);
  const unsettled = params.chat.remote?.workflowOutputsUnsettledBaseline;
  const outputsBeforeTurn = params.outputsBeforeTurn
    ?? captured?.files
    ?? (unsettled ? await loadBaselineFromRecord(unsettled) : undefined);
  let receipts: ShelfIndexReceipt[] = [];
  let turnChangedOutputPaths: ReadonlySet<string> | undefined;
  let listedRevision: string | undefined;
  let chatMutated = false;

  if (projectId && library && shelf) {
    const committed = params.outcome.state === 'idle' ? params.outcome.revisions?.[projectId] : undefined;
    const carriedFromPriorTurn = Boolean(
      unsettled && (!unsettled.requestId || unsettled.requestId !== params.pilotRequestId),
    );
    const writable = params.chat.remote?.session?.mounts?.some(mount =>
      mount.projectId === OUTPUTS_MOUNT && mount.shelfProjectId === projectId && mount.access === 'rw');
    const canIndex = params.outcome.state === 'idle' ? Boolean(committed || carriedFromPriorTurn) : Boolean(writable);
    if (canIndex) {
      const cancelled = params.outcome.state === 'cancelled' || (params.outcome.state === 'stopped' && Boolean(params.hasPilotStop));
      let listedFiles: readonly ShelfFileEntry[] | undefined;
      try {
        if (cancelled) {
          if (!params.deleted) {
            const pending = params.cancelledOutputs ?? library.queueCancelledOutputs(projectId);
            params.setCancelledOutputs(pending);
            await pending;
          }
        } else {
          receipts = await indexChatOutputs(shelf, projectId, library.index, committed, (files, revision) => {
            listedFiles = files;
            listedRevision = revision;
          }, params.chat);
        }
      } catch (error) {
        if (cancelled) params.setCancelledOutputs(undefined);
        console.warn('[super-agent] Could not add the conversation outputs to the library', {
          chatId: params.chat.id,
          error: (error as Error)?.message,
        });
      }
      if (!cancelled && listedFiles !== undefined) {
        if (params.outcome.state === 'idle') {
          const reconciled = reconcilePilotOutputArtifacts({
            chat: params.chat,
            listedFiles,
            receipts,
            committedRevision: committed ?? listedRevision,
            outputsBeforeTurn,
            turnArtifactIds: params.turnArtifactIds,
            presentedArtifactIds: params.presentedArtifactIds,
          });
          if (reconciled.changed) chatMutated = true;
        }
        if (outputsBeforeTurn !== undefined) {
          const changed = new Set<string>();
          for (const entry of params.pilotDelivery?.media.values() ?? []) {
            if (entry.file && !entry.file.gameId && entry.file.path) changed.add(entry.file.path);
          }
          for (const file of listedFiles) {
            if (outputsBeforeTurn.get(file.path) !== file.etag) changed.add(file.path);
          }
          turnChangedOutputPaths = changed;
        }
      }
      // Backfill confirmed library assetId/versionId onto pilot-asset: media artifacts so
      // viewer "+ Attach" and tab deduplication resolve to the persisted asset (OPEND-8466, OPEND-8473).
      if (!cancelled && receipts.length > 0 && Array.isArray(params.chat.artifacts) && params.chat.artifacts.length > 0) {
        const normalizePath = (p?: string) => (p ?? '').trim().replace(/^\/+/, '').replace(/^\.\//, '');
        const byPath = new Map<string, { assetId: string; versionId: string }>();
        const byBase = new Map<string, { assetId: string; versionId: string } | null>();
        for (const r of receipts) {
          if (r.status !== 'confirmed') continue;
          const norm = normalizePath(r.path);
          if (!norm) continue;
          const entry = { assetId: r.assetId, versionId: r.versionId };
          byPath.set(norm, entry);
          const base = norm.split('/').pop() ?? norm;
          byBase.set(base, byBase.has(base) ? null : entry);
        }
        if (byPath.size > 0) {
          const now = Date.now();
          for (const artifact of params.chat.artifacts) {
            if (!artifact.id.startsWith('pilot-asset:') || artifact.assetId || !artifact.filePath) continue;
            const norm = normalizePath(artifact.filePath);
            const base = norm.split('/').pop() ?? norm;
            const matched = byPath.get(norm) ?? byBase.get(base) ?? null;
            if (matched) {
              artifact.assetId = matched.assetId;
              artifact.versionId = matched.versionId;
              if (!artifact.updatedAt) artifact.updatedAt = now;
              chatMutated = true;
            }
          }
        }
      }
    }
  }

  if (!params.skipWriteback) {
    const isBoundWorkflow = Boolean(
      scenarioAccessFor(params.directory)
      && extractBoundWorkflowAttachment(params.chat.messages, params.turnUserMessageId),
    );
    if (params.outcome.state === 'idle') {
      if (params.chat.remote?.workflowOutputsUnsettledBaseline) {
        delete params.chat.remote.workflowOutputsUnsettledBaseline;
        chatMutated = true;
      }
    } else if (isBoundWorkflow && !params.chat.remote?.workflowOutputsUnsettledBaseline) {
      const recordToKeep: UnsettledBaselineRecord | undefined = captured?.record
        ?? (!projectId ? { empty: true, ...(params.pilotRequestId ? { requestId: params.pilotRequestId } : {}) } : undefined);
      if (recordToKeep) {
        params.chat.remote = { ...params.chat.remote, workflowOutputsUnsettledBaseline: recordToKeep };
        chatMutated = true;
      }
    }
    await runCloudPilotWorkflowWriteback({
      directory: params.directory,
      chat: params.chat,
      turnStartedAt: params.turnStartedAt,
      turnUserMessageId: params.turnUserMessageId,
      turnArtifactIds: params.turnArtifactIds,
      pilotRequestId: params.pilotRequestId,
      outcome: params.outcome,
      indexedReceipts: receipts,
      turnChangedOutputPaths,
      outputsCommittedRevision: params.outcome.state === 'idle' && projectId
        ? (params.outcome.revisions?.[projectId] ?? listedRevision)
        : undefined,
      designProjects: params.designProjects,
    });
  }

  return { chatMutated };
}

async function runCloudPilotWorkflowWriteback(params: {
  directory: string;
  chat: SuperAgentChat;
  turnStartedAt: number;
  turnUserMessageId?: string;
  turnArtifactIds?: ReadonlySet<string>;
  pilotRequestId?: string;
  outcome: { state: 'idle' | 'failed' | 'cancelled' | 'stopped'; revisions?: Record<string, string> };
  indexedReceipts: readonly ShelfIndexReceipt[];
  turnChangedOutputPaths?: ReadonlySet<string>;
  outputsCommittedRevision?: string;
  designProjects?: Pick<DesignProjects, 'get'>;
}): Promise<void> {
  const scenarioAccess = scenarioAccessFor(params.directory);
  if (!scenarioAccess) return;
  const outputsProjectId = chatOutputsShelfProject(params.chat);
  const outputsCommittedRevision = params.outputsCommittedRevision ?? (
    params.outcome.state === 'idle' && outputsProjectId
      ? params.outcome.revisions?.[outputsProjectId]
      : undefined
  );
  try {
    await writeBackPilotWorkflowTurn({
      chat: params.chat,
      directory: params.directory,
      turnStartedAt: params.turnStartedAt,
      turnUserMessageId: params.turnUserMessageId,
      turnArtifactIds: params.turnArtifactIds,
      pilotRequestId: params.pilotRequestId,
      outcomeState: params.outcome.state,
      indexedReceipts: params.indexedReceipts,
      turnChangedOutputPaths: params.turnChangedOutputPaths,
      outputsProjectId,
      outputsCommittedRevision,
      libraryAccess: libraryAccessFor(params.directory),
      scenarioAccess,
      designProjects: params.designProjects,
      motionLookup: motionProjectLookupFor(params.directory),
      log: (message, detail) => console.warn(`[super-agent] ${message}`, detail ?? {}),
    });
  } catch (error) {
    console.warn('[super-agent] Could not write Pilot outputs back to workflow run', {
      chatId: params.chat.id,
      error: (error as Error)?.message,
    });
  }
}
