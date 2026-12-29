import { workbenchHost } from '../platform/hosted-runtime';
import { createDesignCloudClient, DesignCloudApiError, migrationDirectory, normalizeArchiveProject, type ArchiveManifestFile, type MigrationWorkspace } from './design-cloud-client';

export type MigrationBucket = 'editable' | 'archived' | 'external_dir';
export interface ExternalDirFileItem { name: string; sizeMb: number; included: boolean; }
export interface LocalMigrationItem {
  id: string;
  title: string;
  formatLabel: string;
  sizeMb: number;
  bucket: MigrationBucket;
  defaultSelected: boolean;
  externalPath?: string;
  externalFiles?: ExternalDirFileItem[];
  skippedSensitiveFiles?: string[];
  projectMode?: 'editable' | 'archived';
  entryPath?: string;
}
export interface MigrationWorkspaceOption {
  id: string;
  name: string;
  kind: 'personal' | 'team' | 'enterprise_locked';
  description: string;
  lockedReason?: string;
}
export interface AccountMatchResult {
  desktopEmail: string;
  cloudEmail: string;
  matched: boolean;
  localProjectCount: number;
}
export interface LocalScanResult {
  items: LocalMigrationItem[];
  workspaces: MigrationWorkspaceOption[];
  excludedSecretsCount: number;
  excludedSecretExamples: string[];
  oversizedSkippedCount: number;
}
export interface MigratedCloudItem {
  id: string;
  sourceProjectId?: string;
  title: string;
  formatLabel: string;
  editable: boolean;
  workspaceId?: string;
  workspaceName: string;
  sourceLabel: string;
  migratedAt: string;
  sharedByTeam?: boolean;
}
export interface CloudMigrationAdapter {
  checkAccountMatch(): Promise<AccountMatchResult>;
  scanLocalProjects(): Promise<LocalScanResult>;
  startMigrationUpload(params: {
    targetAccount: string;
    workspaceId: string;
    selectedIds: string[];
    externalFileSelections?: Record<string, string[]>;
    simulateNetworkDrop?: boolean;
    onProgress?: (percent: number, message: string) => void;
  }): Promise<{
    ok: boolean;
    uploadedIds: string[];
    failedIds: string[];
    migratedItems?: MigratedCloudItem[];
    errorMessage?: string;
  }>;
  revokeUploadAuth(): Promise<void>;
  deleteCloudCopies(ids: string[]): Promise<void>;
  setLocalSoftHide(hidden: boolean): Promise<void>;
  getMigratedItems?(): MigratedCloudItem[];
  getSoftHideState?(): boolean;
}

type Receipt = {
  sourceProjectId: string; workspaceId: string; cloudProjectId: string; sourceArchiveKey: string;
  title: string; formatLabel: string; projectMode: 'editable' | 'archived'; migratedAt: string;
};
type Hidden = { softHidden: boolean; softHiddenIds: string[] };
type Scan = Omit<LocalScanResult, 'workspaces'> & Hidden & {
  snapshotId: string; desktopEmail: string; receipts: Receipt[];
};
type Source = { snapshotId: string; sourceProjectId: string };
type Manifest = Source & Pick<Receipt, 'title' | 'formatLabel' | 'projectMode'> & {
  entryPath: string; files: ArchiveManifestFile[];
};

export function createHttpDesktopMigrationBridge(baseOrigin: string) {
  const url = new URL(baseOrigin);
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Choose a local desktop port');
  }
  async function request(path: string, data?: object, signal?: AbortSignal) {
    const response = await fetch(url.origin + '/api/cloud-migration/' + path, {
      signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
      ...(data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    }).catch(() => { throw new Error('Start Open Design Desktop and check the local port'); });
    if (!response.ok) throw new Error('Desktop migration HTTP ' + response.status);
    return response;
  }
  async function json<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
    return (await request(path, data, signal)).json();
  }
  return {
    account: () => json<Pick<AccountMatchResult, 'desktopEmail' | 'localProjectCount'>>('account'),
    scan: () => json<Scan>('scan', {}),
    approveExternal: (input: Source & { includedPaths: string[] }, signal?: AbortSignal) =>
      json<{ consentId: string; approvedFileCount: number }>('approve-external', input, signal),
    manifest: (input: Source & { consentId?: string }, signal?: AbortSignal) => json<Manifest>('manifest', input, signal),
    blob: async (snapshotId: string, sha: string, signal?: AbortSignal) =>
      (await request('blobs/' + encodeURIComponent(snapshotId) + '/' + encodeURIComponent(sha), undefined, signal)).arrayBuffer(),
    receipts: (input: { upsert?: Receipt[]; removeCloudProjectIds?: string[] }) =>
      json<{ receipts: Receipt[] }>('receipts', input),
    softHide: (input: { hidden: boolean; sourceProjectIds: string[] }) => json<Hidden>('soft-hide', input),
  };
}

export type DesktopMigrationBridge = ReturnType<typeof createHttpDesktopMigrationBridge>;
function discoverBridge() {
  const host = window as unknown as {
    openDesignDesktop?: { cloudMigration?: DesktopMigrationBridge };
    __OPEN_DESIGN_MIGRATION_BRIDGE__?: DesktopMigrationBridge;
    __OPEN_DESIGN_MIGRATION_DAEMON_ORIGIN__?: string;
  };
  return host.openDesignDesktop?.cloudMigration ?? host.__OPEN_DESIGN_MIGRATION_BRIDGE__ ??
    createHttpDesktopMigrationBridge(new URLSearchParams(location.search).get('migrationDaemon') ||
      host.__OPEN_DESIGN_MIGRATION_DAEMON_ORIGIN__ ||
      workbenchHost()?.storage.migrationDaemonOrigin?.() || 'http://127.0.0.1:43110');
}

async function approvedManifest(
  bridge: DesktopMigrationBridge, snapshotId: string, item: LocalMigrationItem,
  selection: string[] | undefined, signal: AbortSignal,
) {
  const source = { snapshotId, sourceProjectId: item.id };
  let consentId: string | undefined;
  let allowed: Set<string> | undefined;
  if (item.bucket === 'external_dir') {
    const includedPaths = selection ?? item.externalFiles?.filter(f => f.included).map(f => f.name);
    if (!includedPaths?.length) throw new Error('Select external files');
    allowed = new Set(includedPaths);
    const approval = await bridge.approveExternal({ ...source, includedPaths }, signal);
    if (!approval.consentId || approval.approvedFileCount !== allowed.size) throw new Error('Invalid consent');
    consentId = approval.consentId;
  }
  const manifest = await bridge.manifest({ ...source, consentId }, signal);
  if (manifest.snapshotId !== snapshotId || manifest.sourceProjectId !== item.id) throw new Error('Stale manifest');
  if (allowed && manifest.files.some(file => !allowed.has(file.path))) throw new Error('Unapproved external file');
  return manifest;
}

export function createCloudMigrationAdapter(options: {
  bridge?: DesktopMigrationBridge;
  directory?: typeof migrationDirectory;
  client?: typeof createDesignCloudClient;
  lockedReason?: string;
} = {}): CloudMigrationAdapter {
  const bridge = options.bridge ?? discoverBridge();
  const directory = options.directory ?? migrationDirectory;
  const clientFor = options.client ?? createDesignCloudClient;
  function isLocked(w: MigrationWorkspace) {
    return w.role === 'viewer' || w.lifecycleState !== 'active' ||
      (w.effectiveWriteAccess !== undefined && w.effectiveWriteAccess !== 'writable') ||
      w.permissions?.canWriteSyncedFiles === false;
  }

  let scan: Scan | undefined;
  let spaces: MigrationWorkspaceOption[] = [];
  let email: string | undefined;
  let desktopEmail: string | undefined;
  let receipts: Receipt[] = [];
  let hidden = false;
  let active: AbortController | undefined;
  const tokens = new Map<string, ReturnType<typeof clientFor>>();
  function migrated(r: Receipt): MigratedCloudItem {
    return {
      id: r.cloudProjectId, sourceProjectId: r.sourceProjectId, title: r.title, formatLabel: r.formatLabel,
      editable: r.projectMode === 'editable', workspaceId: r.workspaceId,
      workspaceName: spaces.find(w => w.id === r.workspaceId)?.name ?? r.workspaceId,
      sourceLabel: 'Open Design Desktop', migratedAt: r.migratedAt,
    };
  }
  return {
    async checkAccountMatch() {
      const [account, { cloudEmail }] = await Promise.all([bridge.account(), directory()]);
      desktopEmail = account.desktopEmail;
      email = cloudEmail;
      return { ...account, cloudEmail, matched: !!cloudEmail && account.desktopEmail.trim().toLowerCase() === cloudEmail.trim().toLowerCase() };
    },
    async scanLocalProjects() {
      const [snapshot, cloud] = await Promise.all([bridge.scan(), directory()]);
      if ((!cloud.dev && !cloud.cloudEmail) || (email !== undefined && email !== cloud.cloudEmail) ||
        (desktopEmail !== undefined && desktopEmail !== snapshot.desktopEmail)) throw new Error('Account changed');
      email = cloud.cloudEmail;
      scan = snapshot;
      receipts = snapshot.receipts;
      hidden = snapshot.softHidden;
      spaces = cloud.workspaces.map(w => {
        const locked = isLocked(w);
        return {
          id: w.workspaceId, name: w.workspaceName, description: w.workspaceName,
          kind: locked ? 'enterprise_locked' : w.workspaceType,
          lockedReason: locked ? options.lockedReason ?? 'Read-only workspace' : undefined,
        };
      });
      const { items, excludedSecretsCount, excludedSecretExamples, oversizedSkippedCount } = snapshot;
      return { items, excludedSecretsCount, excludedSecretExamples, oversizedSkippedCount, workspaces: spaces };
    },
    async startMigrationUpload(params) {
      const { workspaceId, selectedIds, onProgress } = params;
      const space = spaces.find(w => w.id === workspaceId);
      if (active || !scan || !space || space.kind === 'enterprise_locked' || params.targetAccount !== email) {
        throw new Error('Check the account and workspace before uploading');
      }
      const { snapshotId, items } = scan;
      const client = clientFor(workspaceId);
      active = new AbortController();
      const { signal } = active;
      const uploadedIds: string[] = [];
      const migratedItems: MigratedCloudItem[] = [];
      let errorMessage: string | undefined;
      try {
        const current = await directory();
        const destination = current.workspaces.find(w => w.workspaceId === workspaceId);
        if (current.cloudEmail !== email || !destination || isLocked(destination)) throw new Error('Account or access changed');
        signal.throwIfAborted();
        let uploadToken: string | undefined;
        try {
          uploadToken = (await client.issueArchiveUploadToken({ signal })).uploadToken;
          if (!uploadToken) throw new Error('Missing upload token');
          if (signal.aborted) {
            await client.revokeArchiveUploadToken(uploadToken);
            signal.throwIfAborted();
          }
          tokens.set(uploadToken, client);
        } catch (error) {
          if (!(error instanceof DesignCloudApiError && error.status === 404)) throw error;
        }
        const auth = { uploadToken, signal };
        for (const [index, sourceProjectId] of selectedIds.entries()) {
          if (signal.aborted) break;
          try {
            const item = items.find(row => row.id === sourceProjectId);
            if (!item) throw new Error('Rescan local projects');
            const manifest = await approvedManifest(bridge, snapshotId, item, params.externalFileSelections?.[sourceProjectId], signal);
            const { files, title, formatLabel, entryPath, projectMode } = manifest;
            const progress = (fraction: number) => onProgress?.(Math.floor(100 * (index + fraction) / selectedIds.length), title);
            progress(0);
            const input = { sourceProjectId, files };
            const negotiation = await client.negotiateArchive(input, auth);
            let result = { project: negotiation.project, sourceArchiveKey: negotiation.sourceArchiveKey };
            if (negotiation.status !== 'already_imported') {
              const drop = params.simulateNetworkDrop && index === selectedIds.length - 1;
              const missing = negotiation.missingBlobSha256s;
              const byDigest = new Map(files.map(file => [file.blobSha256, file]));
              for (const [n, sha] of missing.entries()) {
                const file = byDigest.get(sha);
                if (!file) throw new Error('Unexpected blob');
                const bytes = await bridge.blob(snapshotId, sha, signal);
                await client.uploadArchiveBlob(sha, bytes, {
                  ...auth, presignedUrl: negotiation.uploadUrls?.[sha], contentType: file.contentType,
                });
                progress((n + 1) / (missing.length + 1));
                if (drop) break;
              }
              if (drop) throw new Error('Network interrupted');
              signal.throwIfAborted();
              result = await client.finalizeArchive({ ...input, title, entryPath, projectMode, visibility: 'private' }, auth);
            }
            const project = result.project && normalizeArchiveProject(result.project);
            if (!project?.projectId || project.workspaceId !== workspaceId ||
              !result.sourceArchiveKey || result.sourceArchiveKey !== negotiation.sourceArchiveKey ||
              project.sourceArchiveKey !== result.sourceArchiveKey) throw new Error('Invalid import receipt');
            const receipt: Receipt = {
              sourceProjectId, workspaceId, cloudProjectId: project.projectId, sourceArchiveKey: result.sourceArchiveKey,
              title: project.title ?? title, formatLabel, projectMode: project.projectMode, migratedAt: new Date().toISOString(),
            };
            receipts = (await bridge.receipts({ upsert: [receipt] })).receipts;
            uploadedIds.push(sourceProjectId);
            migratedItems.push(migrated(receipt));
            progress(1);
          } catch (error) { errorMessage = String(error); }
        }
      } catch (error) { errorMessage = String(error); }
      finally { active = undefined; }
      const failedIds = selectedIds.filter(id => !uploadedIds.includes(id));
      return { ok: !failedIds.length, failedIds, uploadedIds, migratedItems, errorMessage };
    },
    async revokeUploadAuth() {
      active?.abort();
      await Promise.all([...tokens].map(async ([token, client]) => {
        await client.revokeArchiveUploadToken(token);
        tokens.delete(token);
      }));
    },
    async deleteCloudCopies(ids) {
      for (const id of ids) {
        const exact = receipts.find(r => r.cloudProjectId === id);
        const matches = receipts.filter(r => r.sourceProjectId === id);
        const receipt = exact ?? (matches.length === 1 ? matches[0] : undefined);
        if (!receipt?.sourceArchiveKey) continue;
        const { workspaceId, cloudProjectId } = receipt;
        await clientFor(workspaceId).deleteImportedCloudProject(cloudProjectId);
        receipts = (await bridge.receipts({ removeCloudProjectIds: [cloudProjectId] })).receipts;
      }
    },
    async setLocalSoftHide(value) {
      const sourceProjectIds = [...new Set(receipts.map(r => r.sourceProjectId))];
      hidden = (await bridge.softHide({ hidden: value, sourceProjectIds })).softHidden;
    },
    getMigratedItems: () => receipts.map(migrated),
    getSoftHideState: () => hidden,
  };
}
