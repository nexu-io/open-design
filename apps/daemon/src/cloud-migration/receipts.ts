import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  MigrationLedgerEntry,
  MigrationLedgerResponse,
  MigrationLedgerUpdateRequest,
  MigrationProjectStatus,
  MigrationReceipt,
  MigrationReceiptsRequest,
  MigrationSkippedProject,
  MigrationSoftHideRequest,
  MigrationSoftHideResponse,
  MigrationWorkspaceVisibility,
} from '@open-design/contracts';
import { check, strings, type Candidate } from './policy.js';

export interface PersistedSource {
  id: string;
  title: string;
  directory: string;
  external: boolean;
  deck?: boolean;
  workspaceId?: string | null;
  workspaceVisibility?: MigrationWorkspaceVisibility;
}

export interface PersistedProject {
  source: PersistedSource;
  files: Candidate[];
  manifestDigest: string;
}

export interface PersistedApproval {
  sourceId: string;
  includedPaths: string[];
}

export interface PersistedSnapshot {
  snapshotId: string;
  createdAt: string;
  expiresAt: number;
  principalSubject?: string;
  projects: Record<string, PersistedProject>;
  approvals: Record<string, PersistedApproval>;
  blobs: Record<string, Candidate>;
  skippedProjects: MigrationSkippedProject[];
}

export interface State extends MigrationSoftHideResponse {
  receipts: MigrationReceipt[];
}

export interface PersistedMigrationState extends State {
  schemaVersion: 2;
  ledger: Record<string, MigrationLedgerEntry>;
  snapshots: Record<string, PersistedSnapshot>;
}

const MAX_RETAINED_SNAPSHOTS = 5;

const VALID_LEDGER_STATUSES = new Set<MigrationProjectStatus>([
  'discovered',
  'in_progress',
  'completed',
  'completed_stale',
  'failed',
  'skipped',
]);

function normalizeReceipt(input: MigrationReceipt): MigrationReceipt {
  check(input && typeof input === 'object');
  const {
    sourceProjectId,
    workspaceId,
    cloudProjectId,
    sourceArchiveKey,
    title,
    formatLabel,
    projectMode,
    migratedAt,
    manifestDigest,
    principalSubject,
  } = input;
  check(strings([sourceProjectId, workspaceId, cloudProjectId, sourceArchiveKey, title, formatLabel, migratedAt]));
  check(projectMode === 'editable' || projectMode === 'archived');
  check(!/https?:\/\/|[?#]/i.test(sourceArchiveKey));
  if (manifestDigest !== undefined) check(typeof manifestDigest === 'string' && manifestDigest.trim().length > 0);
  if (principalSubject !== undefined) check(typeof principalSubject === 'string' && principalSubject.trim().length > 0);
  return {
    sourceProjectId,
    workspaceId,
    cloudProjectId,
    sourceArchiveKey,
    title,
    formatLabel,
    projectMode,
    migratedAt,
    ...(manifestDigest ? { manifestDigest } : {}),
    ...(principalSubject ? { principalSubject } : {}),
  };
}

function normalizeLedgerEntry(entry: MigrationLedgerEntry): MigrationLedgerEntry {
  check(entry && typeof entry === 'object');
  check(strings([entry.sourceProjectId, entry.snapshotId, entry.updatedAt]));
  check(VALID_LEDGER_STATUSES.has(entry.status));
  check(Array.isArray(entry.uploadedBlobSha256s) && entry.uploadedBlobSha256s.every(s => typeof s === 'string'));
  check(typeof entry.attempts === 'number' && Number.isInteger(entry.attempts) && entry.attempts >= 0);
  return {
    sourceProjectId: entry.sourceProjectId,
    snapshotId: entry.snapshotId,
    status: entry.status,
    ...(entry.skipReason ? { skipReason: entry.skipReason } : {}),
    ...(entry.manifestDigest ? { manifestDigest: entry.manifestDigest } : {}),
    uploadedBlobSha256s: [...new Set(entry.uploadedBlobSha256s)],
    ...(typeof entry.totalBlobCount === 'number' ? { totalBlobCount: entry.totalBlobCount } : {}),
    ...(entry.targetWorkspaceId ? { targetWorkspaceId: entry.targetWorkspaceId } : {}),
    ...(entry.cloudProjectId ? { cloudProjectId: entry.cloudProjectId } : {}),
    ...(entry.principalSubject ? { principalSubject: entry.principalSubject } : {}),
    attempts: entry.attempts,
    ...(entry.lastError ? { lastError: entry.lastError } : {}),
    updatedAt: entry.updatedAt,
  };
}

// Resolve existing ancestors before creating a test override's parent directory.
function canonical(file: string): string {
  try {
    return realpathSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || path.dirname(file) === file) throw error;
    return path.join(canonical(path.dirname(file)), path.basename(file));
  }
}

export function createReceiptStore(file: string, projectRoots?: () => string[]) {
  function readFull(): PersistedMigrationState {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<PersistedMigrationState>;
      const rawSoftHiddenIds = raw.softHiddenIds ?? [];
      const rawReceipts = raw.receipts ?? [];
      check(strings(rawSoftHiddenIds) && Array.isArray(rawReceipts));
      const receipts = rawReceipts.map(normalizeReceipt);
      const softHiddenIds = [...new Set(rawSoftHiddenIds)];

      const ledger: Record<string, MigrationLedgerEntry> = {};
      if (raw.ledger && typeof raw.ledger === 'object' && !Array.isArray(raw.ledger)) {
        for (const [key, value] of Object.entries(raw.ledger)) {
          if (value && typeof value === 'object') {
            ledger[key] = normalizeLedgerEntry(value);
          }
        }
      }

      const snapshots: Record<string, PersistedSnapshot> = {};
      if (raw.snapshots && typeof raw.snapshots === 'object' && !Array.isArray(raw.snapshots)) {
        for (const [id, snapshot] of Object.entries(raw.snapshots)) {
          if (snapshot && typeof snapshot === 'object' && typeof snapshot.snapshotId === 'string') {
            snapshots[id] = snapshot;
          }
        }
      }

      return {
        schemaVersion: 2,
        receipts,
        softHiddenIds,
        softHidden: softHiddenIds.length > 0,
        ledger,
        snapshots,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return {
        schemaVersion: 2,
        receipts: [],
        softHidden: false,
        softHiddenIds: [],
        ledger: {},
        snapshots: {},
      };
    }
  }

  function read(): State {
    const full = readFull();
    return {
      receipts: full.receipts,
      softHidden: full.softHidden,
      softHiddenIds: full.softHiddenIds,
    };
  }

  function saveFull(state: PersistedMigrationState) {
    if (projectRoots) {
      const target = canonical(path.resolve(file));
      for (const root of projectRoots()) {
        const relative = path.relative(canonical(path.resolve(root)), target);
        check(
          relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative),
          409,
          'Migration state must stay outside projects',
        );
      }
    }
    mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + '.' + randomUUID();
    const payload = Buffer.from(JSON.stringify(state), 'utf8');
    let fd: number | undefined;
    try {
      fd = openSync(temp, 'wx', 0o600);
      let written = 0;
      while (written < payload.length) {
        written += writeSync(fd, payload, written, payload.length - written);
      }
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      renameSync(temp, file);
    } catch (error) {
      if (fd !== undefined) {
        try { closeSync(fd); } catch { /* ignore */ }
      }
      try { unlinkSync(temp); } catch { /* ignore */ }
      throw error;
    }
  }

  function pruneSnapshots(snapshots: Record<string, PersistedSnapshot>, nowMs: number): Record<string, PersistedSnapshot> {
    const active = Object.values(snapshots)
      .filter((snapshot) => snapshot.expiresAt > nowMs)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .slice(0, MAX_RETAINED_SNAPSHOTS);
    return Object.fromEntries(active.map((snapshot) => [snapshot.snapshotId, snapshot]));
  }

  function updateReceipts(
    { upsert = [], removeCloudProjectIds = [] }: MigrationReceiptsRequest,
    context?: { principalSubject?: string },
  ) {
    check(Array.isArray(upsert) && strings(removeCloudProjectIds));
    const state = readFull();
    const removed = new Set(removeCloudProjectIds);
    let receipts = state.receipts.filter(r => !removed.has(r.cloudProjectId));
    const ledger = { ...state.ledger };
    const nowIso = new Date().toISOString();

    if (removed.size > 0) {
      for (const [sourceProjectId, entry] of Object.entries(ledger)) {
        if (entry.cloudProjectId && removed.has(entry.cloudProjectId)) {
          const { cloudProjectId: _removedCloudId, ...rest } = entry;
          ledger[sourceProjectId] = {
            ...rest,
            status: 'discovered',
            updatedAt: nowIso,
          };
        }
      }
    }

    for (const entry of upsert.map(normalizeReceipt)) {
      const existingLedger = ledger[entry.sourceProjectId];
      const enriched: MigrationReceipt = {
        ...entry,
        ...(entry.manifestDigest
          ? { manifestDigest: entry.manifestDigest }
          : existingLedger?.manifestDigest
            ? { manifestDigest: existingLedger.manifestDigest }
            : {}),
        ...(entry.principalSubject
          ? { principalSubject: entry.principalSubject }
          : context?.principalSubject
            ? { principalSubject: context.principalSubject }
            : {}),
      };
      receipts = receipts.filter(
        r => r.cloudProjectId !== enriched.cloudProjectId &&
          (r.workspaceId !== enriched.workspaceId || r.sourceProjectId !== enriched.sourceProjectId),
      );
      receipts.push(enriched);

      ledger[enriched.sourceProjectId] = {
        sourceProjectId: enriched.sourceProjectId,
        snapshotId: existingLedger?.snapshotId ?? 'receipt',
        status: 'completed',
        ...(enriched.manifestDigest ? { manifestDigest: enriched.manifestDigest } : {}),
        uploadedBlobSha256s: existingLedger?.uploadedBlobSha256s ?? [],
        ...(existingLedger?.totalBlobCount !== undefined ? { totalBlobCount: existingLedger.totalBlobCount } : {}),
        targetWorkspaceId: enriched.workspaceId,
        cloudProjectId: enriched.cloudProjectId,
        ...(enriched.principalSubject ? { principalSubject: enriched.principalSubject } : {}),
        attempts: Math.max(1, existingLedger?.attempts ?? 1),
        updatedAt: nowIso,
      };
    }

    if (upsert.length || removed.size) {
      saveFull({ ...state, receipts, ledger });
    }
    return { receipts };
  }

  function setLocalSoftHide({ hidden, sourceProjectIds }: MigrationSoftHideRequest): MigrationSoftHideResponse {
    check(typeof hidden === 'boolean' && (sourceProjectIds === undefined || strings(sourceProjectIds)));
    const state = readFull();
    const current = new Set(state.softHiddenIds);

    if (hidden) {
      const targets = sourceProjectIds ?? state.receipts.map(r => r.sourceProjectId);
      for (const id of targets) current.add(id);
    } else if (sourceProjectIds === undefined) {
      current.clear();
    } else {
      for (const id of sourceProjectIds) current.delete(id);
    }

    const softHiddenIds = [...current];
    const result: MigrationSoftHideResponse = { softHidden: softHiddenIds.length > 0, softHiddenIds };
    saveFull({ ...state, ...result });
    return result;
  }

  function saveSnapshot(snapshot: PersistedSnapshot): void {
    const state = readFull();
    const snapshots = pruneSnapshots({ ...state.snapshots, [snapshot.snapshotId]: snapshot }, Date.now());
    saveFull({ ...state, snapshots });
  }

  function getSnapshot(snapshotId: string): PersistedSnapshot | undefined {
    const state = readFull();
    return state.snapshots[snapshotId];
  }

  function updateSnapshot(snapshotId: string, mutate: (snapshot: PersistedSnapshot) => PersistedSnapshot): PersistedSnapshot {
    const state = readFull();
    const existing = state.snapshots[snapshotId];
    check(existing && existing.expiresAt > Date.now(), 404, 'Unknown or expired scan', 'SNAPSHOT_EXPIRED');
    const updated = mutate(existing);
    const snapshots = pruneSnapshots({ ...state.snapshots, [snapshotId]: updated }, Date.now());
    saveFull({ ...state, snapshots });
    return updated;
  }

  function reconcileScanLedger(input: {
    snapshotId: string;
    principalSubject?: string;
    eligible: Array<{ sourceProjectId: string; manifestDigest: string }>;
    skipped: MigrationSkippedProject[];
  }): { ledger: MigrationLedgerEntry[]; statuses: Map<string, MigrationProjectStatus> } {
    const state = readFull();
    const receiptsByProject = new Map<string, MigrationReceipt>();
    for (const entry of state.receipts) {
      receiptsByProject.set(entry.sourceProjectId, entry);
    }

    const nowIso = new Date().toISOString();
    const nextLedger: Record<string, MigrationLedgerEntry> = { ...state.ledger };
    const statuses = new Map<string, MigrationProjectStatus>();

    for (const item of input.eligible) {
      const existing = nextLedger[item.sourceProjectId];
      const receiptEntry = receiptsByProject.get(item.sourceProjectId);
      let status: MigrationProjectStatus;

      if (receiptEntry) {
        const previousDigest = receiptEntry.manifestDigest ?? existing?.manifestDigest;
        status = previousDigest && previousDigest !== item.manifestDigest ? 'completed_stale' : 'completed';
      } else if (existing && (existing.status === 'in_progress' || existing.status === 'failed')) {
        // Preserve in-progress or failed progress across kill/restart unless local content changed.
        status = existing.status;
      } else {
        status = 'discovered';
      }

      const contentChanged = Boolean(existing?.manifestDigest && existing.manifestDigest !== item.manifestDigest);
      nextLedger[item.sourceProjectId] = {
        sourceProjectId: item.sourceProjectId,
        snapshotId: status === 'in_progress' && !contentChanged && existing?.snapshotId
          ? existing.snapshotId
          : input.snapshotId,
        status,
        manifestDigest: item.manifestDigest,
        uploadedBlobSha256s: contentChanged ? [] : (existing?.uploadedBlobSha256s ?? []),
        ...(existing?.totalBlobCount !== undefined && !contentChanged ? { totalBlobCount: existing.totalBlobCount } : {}),
        ...(receiptEntry?.workspaceId
          ? { targetWorkspaceId: receiptEntry.workspaceId }
          : existing?.targetWorkspaceId
            ? { targetWorkspaceId: existing.targetWorkspaceId }
            : {}),
        ...(receiptEntry?.cloudProjectId
          ? { cloudProjectId: receiptEntry.cloudProjectId }
          : existing?.cloudProjectId
            ? { cloudProjectId: existing.cloudProjectId }
            : {}),
        ...(input.principalSubject
          ? { principalSubject: input.principalSubject }
          : existing?.principalSubject
            ? { principalSubject: existing.principalSubject }
            : {}),
        attempts: existing?.attempts ?? 0,
        ...(status === 'failed' && existing?.lastError ? { lastError: existing.lastError } : {}),
        updatedAt: nowIso,
      };
      statuses.set(item.sourceProjectId, status);
    }

    for (const skipped of input.skipped) {
      const existing = nextLedger[skipped.id];
      nextLedger[skipped.id] = {
        sourceProjectId: skipped.id,
        snapshotId: input.snapshotId,
        status: 'skipped',
        skipReason: skipped.reason,
        uploadedBlobSha256s: existing?.uploadedBlobSha256s ?? [],
        ...(existing?.targetWorkspaceId ? { targetWorkspaceId: existing.targetWorkspaceId } : {}),
        ...(existing?.cloudProjectId ? { cloudProjectId: existing.cloudProjectId } : {}),
        ...(input.principalSubject
          ? { principalSubject: input.principalSubject }
          : existing?.principalSubject
            ? { principalSubject: existing.principalSubject }
            : {}),
        attempts: existing?.attempts ?? 0,
        updatedAt: nowIso,
      };
      statuses.set(skipped.id, 'skipped');
    }

    saveFull({ ...state, ledger: nextLedger });
    return { ledger: Object.values(nextLedger), statuses };
  }

  function markLedgerInProgress(input: {
    sourceProjectId: string;
    snapshotId: string;
    manifestDigest: string;
    totalBlobCount: number;
    principalSubject?: string;
    targetWorkspaceId?: string;
  }): MigrationLedgerEntry {
    const state = readFull();
    const existing = state.ledger[input.sourceProjectId];
    const sameManifest = existing?.manifestDigest === input.manifestDigest;
    const entry: MigrationLedgerEntry = {
      sourceProjectId: input.sourceProjectId,
      snapshotId: input.snapshotId,
      status: 'in_progress',
      manifestDigest: input.manifestDigest,
      uploadedBlobSha256s: sameManifest ? (existing?.uploadedBlobSha256s ?? []) : [],
      totalBlobCount: input.totalBlobCount,
      ...(input.targetWorkspaceId
        ? { targetWorkspaceId: input.targetWorkspaceId }
        : existing?.targetWorkspaceId
          ? { targetWorkspaceId: existing.targetWorkspaceId }
          : {}),
      ...(existing?.cloudProjectId ? { cloudProjectId: existing.cloudProjectId } : {}),
      ...(input.principalSubject
        ? { principalSubject: input.principalSubject }
        : existing?.principalSubject
          ? { principalSubject: existing.principalSubject }
          : {}),
      attempts: (existing?.attempts ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    saveFull({ ...state, ledger: { ...state.ledger, [input.sourceProjectId]: entry } });
    return entry;
  }

  function recordBlobServed(snapshotId: string, sha256: string): void {
    const state = readFull();
    const snapshot = state.snapshots[snapshotId];
    if (!snapshot) return;
    const file = snapshot.blobs[sha256];
    if (!file) return;
    let changed = false;
    const ledger = { ...state.ledger };
    const nowIso = new Date().toISOString();
    for (const [sourceProjectId, project] of Object.entries(snapshot.projects)) {
      if (project.files.some((candidate) => candidate.root === file.root && candidate.name === file.name)) {
        const existing = ledger[sourceProjectId];
        if (!existing || existing.status === 'completed') continue;
        if (!existing.uploadedBlobSha256s.includes(sha256)) {
          ledger[sourceProjectId] = {
            ...existing,
            uploadedBlobSha256s: [...existing.uploadedBlobSha256s, sha256],
            updatedAt: nowIso,
          };
          changed = true;
        }
      }
    }
    if (changed) saveFull({ ...state, ledger });
  }

  function updateLedger(
    input: MigrationLedgerUpdateRequest,
    context?: { principalSubject?: string },
  ): MigrationLedgerResponse {
    check(input && typeof input === 'object');
    check(typeof input.sourceProjectId === 'string' && input.sourceProjectId.trim().length > 0);
    check(input.status === 'in_progress' || input.status === 'failed' || input.status === 'completed');
    if (input.uploadedBlobSha256s !== undefined) {
      check(Array.isArray(input.uploadedBlobSha256s) && input.uploadedBlobSha256s.every(s => typeof s === 'string'));
    }

    const state = readFull();
    const existing = state.ledger[input.sourceProjectId];
    const nowIso = new Date().toISOString();
    const mergedBlobs = [
      ...new Set([...(existing?.uploadedBlobSha256s ?? []), ...(input.uploadedBlobSha256s ?? [])]),
    ];

    const entry: MigrationLedgerEntry = {
      sourceProjectId: input.sourceProjectId,
      snapshotId: input.snapshotId ?? existing?.snapshotId ?? 'manual',
      status: input.status,
      ...(existing?.manifestDigest ? { manifestDigest: existing.manifestDigest } : {}),
      uploadedBlobSha256s: mergedBlobs,
      ...(input.totalBlobCount !== undefined
        ? { totalBlobCount: input.totalBlobCount }
        : existing?.totalBlobCount !== undefined
          ? { totalBlobCount: existing.totalBlobCount }
          : {}),
      ...(input.targetWorkspaceId
        ? { targetWorkspaceId: input.targetWorkspaceId }
        : existing?.targetWorkspaceId
          ? { targetWorkspaceId: existing.targetWorkspaceId }
          : {}),
      ...(input.cloudProjectId
        ? { cloudProjectId: input.cloudProjectId }
        : existing?.cloudProjectId
          ? { cloudProjectId: existing.cloudProjectId }
          : {}),
      ...(context?.principalSubject
        ? { principalSubject: context.principalSubject }
        : existing?.principalSubject
          ? { principalSubject: existing.principalSubject }
          : {}),
      attempts: existing?.attempts ?? (input.status === 'in_progress' ? 1 : 0),
      ...(input.status === 'failed' && input.lastError ? { lastError: input.lastError } : {}),
      updatedAt: nowIso,
    };

    const nextLedger = { ...state.ledger, [input.sourceProjectId]: entry };
    saveFull({ ...state, ledger: nextLedger });
    return {
      ledger: Object.values(nextLedger),
      activeSnapshotIds: Object.values(state.snapshots)
        .filter((s) => s.expiresAt > Date.now())
        .map((s) => s.snapshotId),
    };
  }

  function getLedger(): MigrationLedgerResponse {
    const state = readFull();
    const nowMs = Date.now();
    return {
      ledger: Object.values(state.ledger),
      activeSnapshotIds: Object.values(state.snapshots)
        .filter((s) => s.expiresAt > nowMs)
        .map((s) => s.snapshotId),
    };
  }

  function latestResumableSnapshotId(principalSubject?: string): string | null {
    const state = readFull();
    const nowMs = Date.now();
    const activeEntries = Object.values(state.ledger)
      .filter((entry) => entry.status === 'in_progress' || entry.status === 'failed')
      .filter((entry) => !principalSubject || !entry.principalSubject || entry.principalSubject === principalSubject)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));

    for (const entry of activeEntries) {
      const snap = state.snapshots[entry.snapshotId];
      if (snap && snap.expiresAt > nowMs) {
        if (!principalSubject || !snap.principalSubject || snap.principalSubject === principalSubject) {
          return snap.snapshotId;
        }
      }
    }
    return null;
  }

  return {
    read,
    updateReceipts,
    setLocalSoftHide,
    saveSnapshot,
    getSnapshot,
    updateSnapshot,
    reconcileScanLedger,
    markLedgerInProgress,
    recordBlobServed,
    updateLedger,
    getLedger,
    latestResumableSnapshotId,
  };
}

export type ReceiptStore = ReturnType<typeof createReceiptStore>;
