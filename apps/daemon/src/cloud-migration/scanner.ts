import { mimeFor } from '../projects.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  LocalMigrationItem,
  MigrationApprovalRequest,
  MigrationApprovalResponse,
  MigrationLedgerEntry,
  MigrationLimits,
  MigrationManifestRequest,
  MigrationManifestResponse,
  MigrationReconciliationSummary,
  MigrationScanRequest,
  MigrationScanResponse,
  MigrationSkippedProject,
  MigrationWorkspaceVisibility,
} from '@open-design/contracts';
import {
  buildSkipRemediation,
  check,
  computeManifestDigest,
  DEFAULT_MIGRATION_LIMITS,
  digest,
  inspectRoot,
  MiB,
  strings,
  verifiedBytes,
  type Candidate,
} from './policy.js';
import type { PersistedProject, PersistedSnapshot, ReceiptStore } from './receipts.js';

export interface Source {
  id: string;
  title: string;
  directory: string;
  external: boolean;
  deck?: boolean;
  workspaceId?: string | null;
  workspaceVisibility?: MigrationWorkspaceVisibility;
}

export interface ScannerOptions {
  store?: ReceiptStore;
  snapshotTtlMs?: number;
  limits?: MigrationLimits;
}

const DEFAULT_PERSISTED_SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60_000;

function classify(source: Source, files: Candidate[]) {
  const names = files.map(f => f.name);
  const html = names.filter(n => /\.html$/i.test(n));
  const entry = html.find(n => n === 'index.html') ??
    (!source.external && (html.length === 1 || source.deck) ? html[0] : undefined);
  const projectMode = entry ? 'editable' as const : 'archived' as const;
  const entryPath = entry ?? names.find(n => n === 'README.md') ?? names.find(n => n === 'package.json') ?? names[0]!;
  let formatLabel = 'Design Archive';
  if (entry) formatLabel = source.deck || /deck|slides/i.test(entry) ? 'Web Deck' : 'HTML Prototype';
  else if (names.some(n => /\.[jt]sx$/i.test(n))) formatLabel = 'React Component';
  else if (names.some(n => /\.svg$/i.test(n))) formatLabel = 'SVG Asset Pack';
  return { projectMode, formatLabel, entryPath };
}

export function createScanner(
  getSources: () => Source[],
  allowExternal: boolean,
  dataDir: string,
  options: ScannerOptions = {},
) {
  const memorySnapshots = new Map<string, PersistedSnapshot>();
  const store = options.store;
  const snapshotTtlMs = options.snapshotTtlMs ?? (store ? DEFAULT_PERSISTED_SNAPSHOT_TTL_MS : 30 * 60_000);
  const limits = options.limits ?? DEFAULT_MIGRATION_LIMITS;

  function loadSnapshot(id: string, principalSubject?: string): PersistedSnapshot {
    const snapshot = store ? store.getSnapshot(id) : memorySnapshots.get(id);
    check(snapshot && snapshot.expiresAt > Date.now(), 404, 'Unknown or expired scan', 'SNAPSHOT_EXPIRED');
    if (principalSubject && snapshot.principalSubject && snapshot.principalSubject !== principalSubject) {
      check(false, 403, 'Snapshot belongs to a different AMR principal', 'PRINCIPAL_MISMATCH');
    }
    return snapshot;
  }

  function mutateSnapshot(
    id: string,
    principalSubject: string | undefined,
    mutator: (snapshot: PersistedSnapshot) => PersistedSnapshot,
  ): PersistedSnapshot {
    loadSnapshot(id, principalSubject);
    if (store) {
      return store.updateSnapshot(id, mutator);
    }
    const current = memorySnapshots.get(id)!;
    const next = mutator(current);
    memorySnapshots.set(id, next);
    return next;
  }

  async function scan(
    { externalDirs = [] }: MigrationScanRequest,
    context?: { principalSubject?: string },
  ): Promise<Omit<MigrationScanResponse, 'desktopEmail' | 'desktopUserId' | 'softHidden' | 'softHiddenIds' | 'receipts'>> {
    check(strings(externalDirs) && externalDirs.every(dir => path.isAbsolute(dir)));
    const configured = (process.env.OPEN_DESIGN_MIGRATION_EXTERNAL_DIRS ?? '').split(path.delimiter).filter(Boolean);
    const managedSources = [...getSources()];
    const managedIds = new Set(managedSources.map((s) => s.id));
    const externalSources: Source[] = [];
    for (const directory of new Set([...configured, ...externalDirs])) {
      if (!path.isAbsolute(directory)) continue;
      externalSources.push({
        directory,
        title: path.basename(directory),
        external: true,
        id: 'external-' + digest(path.resolve(directory)),
      });
    }
    const sources = [...managedSources, ...externalSources];
    const counters = { excludedSecretsCount: 0, excludedSecretExamples: [] as string[], oversizedSkippedCount: 0 };
    const projects: Record<string, PersistedProject> = {};
    const items: LocalMigrationItem[] = [];
    const skippedProjects: MigrationSkippedProject[] = [];
    const seenIds = new Set<string>();

    for (const source of sources) {
      if (seenIds.has(source.id)) continue;
      seenIds.add(source.id);
      if (source.external && !allowExternal) {
        if (managedIds.has(source.id)) {
          skippedProjects.push({
            id: source.id,
            title: source.title,
            external: true,
            externalPath: source.directory,
            ...(source.workspaceId !== undefined ? { workspaceId: source.workspaceId } : {}),
            ...(source.workspaceVisibility ? { workspaceVisibility: source.workspaceVisibility } : {}),
            reason: 'excluded_or_protected_path',
            observedBytes: 0,
            observedFileCount: 0,
            limits,
            remediation: buildSkipRemediation('excluded_or_protected_path', {
              projectId: source.id,
              observedBytes: 0,
              observedFileCount: 0,
              limits,
            }),
          });
        }
        continue;
      }

      const inspected = await inspectRoot(
        source.directory,
        counters,
        source.external ? dataDir : undefined,
        { projectId: source.id, limits },
      );

      if (inspected.status === 'skipped') {
        skippedProjects.push({
          id: source.id,
          title: source.title,
          external: source.external,
          ...(source.external ? { externalPath: inspected.root ?? source.directory } : { directory: source.directory }),
          ...(source.workspaceId !== undefined ? { workspaceId: source.workspaceId } : {}),
          ...(source.workspaceVisibility ? { workspaceVisibility: source.workspaceVisibility } : {}),
          reason: inspected.reason,
          observedBytes: inspected.observedBytes,
          observedFileCount: inspected.observedFileCount,
          ...(inspected.statsTruncated ? { statsTruncated: true } : {}),
          limits,
          ...(inspected.oversizedFiles.length ? { oversizedFiles: inspected.oversizedFiles } : {}),
          ...(inspected.skippedSensitiveFiles.length ? { skippedSensitiveFiles: inspected.skippedSensitiveFiles } : {}),
          remediation: inspected.remediation,
        });
        continue;
      }

      const { root, files, total, skippedSensitiveFiles, oversizedFiles } = inspected;
      const details = classify(source, files);
      const manifestDigest = computeManifestDigest(files);
      projects[source.id] = { source: { ...source }, files, manifestDigest };
      items.push({
        id: source.id,
        title: source.title,
        sizeMb: total / MiB,
        skippedSensitiveFiles,
        ...(oversizedFiles.length ? { oversizedFiles } : {}),
        ...(source.workspaceId !== undefined ? { workspaceId: source.workspaceId } : {}),
        ...(source.workspaceVisibility ? { workspaceVisibility: source.workspaceVisibility } : {}),
        manifestDigest,
        ...details,
        bucket: source.external ? 'external_dir' : details.projectMode,
        defaultSelected: !source.external,
        ...(source.external
          ? {
            externalPath: root,
            externalFiles: files.map(f => ({ name: f.name, sizeMb: f.sizeBytes / MiB, included: true })),
          }
          : {}),
      });
    }

    const snapshotId = randomUUID();
    const snapshot: PersistedSnapshot = {
      snapshotId,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + snapshotTtlMs,
      ...(context?.principalSubject ? { principalSubject: context.principalSubject } : {}),
      projects,
      approvals: {},
      blobs: {},
      skippedProjects,
    };

    if (store) {
      store.saveSnapshot(snapshot);
    } else {
      memorySnapshots.set(snapshotId, snapshot);
      setTimeout(() => memorySnapshots.delete(snapshotId), snapshotTtlMs).unref();
    }

    let ledger: MigrationLedgerEntry[] = [];
    let resumableSnapshotId: string | null = null;
    if (store) {
      const reconciled = store.reconcileScanLedger({
        snapshotId,
        ...(context?.principalSubject ? { principalSubject: context.principalSubject } : {}),
        eligible: Object.entries(projects).map(([sourceProjectId, entry]) => ({
          sourceProjectId,
          manifestDigest: entry.manifestDigest,
        })),
        skipped: skippedProjects,
      });
      ledger = reconciled.ledger;
      for (const item of items) {
        const status = reconciled.statuses.get(item.id);
        if (status) {
          item.migrationState = status;
          if (status === 'completed') item.defaultSelected = false;
        }
      }
      resumableSnapshotId = store.latestResumableSnapshotId(context?.principalSubject);
    }

    const eligibleManagedCount = items.filter((item) => managedIds.has(item.id)).length;
    const skippedManagedCount = skippedProjects.filter((item) => managedIds.has(item.id)).length;
    const reconciliation: MigrationReconciliationSummary = {
      indexedProjectCount: managedIds.size,
      externalSourceCount: allowExternal ? externalSources.length : 0,
      eligibleProjectCount: items.length,
      skippedProjectCount: skippedProjects.length,
      accountedManagedProjectCount: eligibleManagedCount + skippedManagedCount,
    };

    return {
      snapshotId,
      items,
      skippedProjects,
      reconciliation,
      ledger,
      resumableSnapshotId,
      ...counters,
    };
  }

  function approveExternalFiles(
    { snapshotId, sourceProjectId, includedPaths }: MigrationApprovalRequest,
    context?: { principalSubject?: string },
  ): MigrationApprovalResponse {
    const snapshot = loadSnapshot(snapshotId, context?.principalSubject);
    const project = snapshot.projects[sourceProjectId];
    check(project?.source.external && strings(includedPaths) && includedPaths.length);
    const included = new Set(includedPaths);
    const files = project.files.filter(file => included.has(file.name));
    check(files.length === included.size);
    const consentId = randomUUID();
    mutateSnapshot(snapshotId, context?.principalSubject, (current) => ({
      ...current,
      approvals: {
        ...current.approvals,
        [consentId]: { sourceId: sourceProjectId, includedPaths: files.map((file) => file.name) },
      },
    }));
    return { consentId, approvedFileCount: files.length };
  }

  async function buildApprovedManifest(
    { snapshotId, sourceProjectId, consentId }: MigrationManifestRequest,
    context?: { principalSubject?: string; targetWorkspaceId?: string },
  ): Promise<MigrationManifestResponse> {
    const snapshot = loadSnapshot(snapshotId, context?.principalSubject);
    const project = snapshot.projects[sourceProjectId];
    check(project, 404, 'Unknown project');

    let approvedFiles: Candidate[];
    if (project.source.external) {
      const approval = snapshot.approvals[consentId ?? ''];
      check(approval && approval.sourceId === sourceProjectId, 403, 'External file approval required');
      const allowed = new Set(approval.includedPaths);
      approvedFiles = project.files.filter((file) => allowed.has(file.name));
      check(approvedFiles.length === allowed.size, 403, 'External file approval required');
    } else {
      approvedFiles = project.files;
    }

    const files: MigrationManifestResponse['files'] = [];
    const pending: Record<string, Candidate> = {};
    for (const file of approvedFiles) {
      const blobSha256 = digest(await verifiedBytes(file));
      const contentType = mimeFor(file.name).split(';')[0]!;
      files.push({ path: file.name, sizeBytes: file.sizeBytes, blobSha256, contentType });
      pending[blobSha256] = file;
    }
    const manifestDigest = computeManifestDigest(approvedFiles);
    mutateSnapshot(snapshotId, context?.principalSubject, (current) => ({
      ...current,
      blobs: { ...current.blobs, ...pending },
    }));
    if (store) {
      store.markLedgerInProgress({
        sourceProjectId,
        snapshotId,
        manifestDigest,
        totalBlobCount: files.length,
        ...(context?.principalSubject ? { principalSubject: context.principalSubject } : {}),
        ...(context?.targetWorkspaceId ? { targetWorkspaceId: context.targetWorkspaceId } : {}),
      });
    }
    return {
      snapshotId,
      sourceProjectId,
      manifestDigest,
      title: project.source.title,
      ...classify(project.source, approvedFiles),
      files,
    };
  }

  async function readApprovedBlob(
    { snapshotId, sha256 }: { snapshotId: string; sha256: string },
    context?: { principalSubject?: string },
  ): Promise<Buffer> {
    const file = loadSnapshot(snapshotId, context?.principalSubject).blobs[sha256];
    check(file, 404, 'Unknown blob');
    const bytes = await verifiedBytes(file);
    check(digest(bytes) === sha256, 409, 'Blob changed. Scan again.', 'PROJECT_CHANGED');
    if (store) {
      store.recordBlobServed(snapshotId, sha256);
    }
    return bytes;
  }

  return { scan, approveExternalFiles, buildApprovedManifest, readApprovedBlob };
}
