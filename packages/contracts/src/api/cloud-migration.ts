export type MigrationBucket = 'editable' | 'archived' | 'external_dir';

export interface ExternalDirFileItem {
  name: string;
  sizeMb: number;
  included: boolean;
}

export interface LocalMigrationItem {
  id: string;
  title: string;
  formatLabel: string;
  sizeMb: number;
  bucket: MigrationBucket;
  projectMode: 'editable' | 'archived';
  entryPath: string;
  defaultSelected: boolean;
  externalPath?: string;
  externalFiles?: ExternalDirFileItem[];
  skippedSensitiveFiles?: string[];
}

export interface MigrationReceipt {
  sourceProjectId: string;
  workspaceId: string;
  cloudProjectId: string;
  sourceArchiveKey: string;
  title: string;
  formatLabel: string;
  projectMode: 'editable' | 'archived';
  migratedAt: string;
}

export interface MigrationAccountResponse {
  desktopEmail: string;
  localProjectCount: number;
}

export interface MigrationScanRequest {
  externalDirs?: string[];
}

export interface MigrationScanResponse extends MigrationSoftHideResponse, MigrationReceiptsResponse {
  snapshotId: string;
  desktopEmail: string;
  items: LocalMigrationItem[];
  excludedSecretsCount: number;
  excludedSecretExamples: string[];
  oversizedSkippedCount: number;
}

export interface MigrationApprovalRequest {
  snapshotId: string;
  sourceProjectId: string;
  includedPaths: string[];
}

export interface MigrationApprovalResponse {
  consentId: string;
  approvedFileCount: number;
}

export interface MigrationManifestRequest {
  snapshotId: string;
  sourceProjectId: string;
  consentId?: string;
}

export interface MigrationManifestResponse extends Pick<LocalMigrationItem, 'title' | 'projectMode' | 'entryPath' | 'formatLabel'> {
  sourceProjectId: string;
  snapshotId: string;
  files: Array<{ path: string; blobSha256: string; sizeBytes: number; contentType: string }>;
}

export interface MigrationReceiptsRequest {
  upsert?: MigrationReceipt[];
  removeCloudProjectIds?: string[];
}

export interface MigrationReceiptsResponse {
  receipts: MigrationReceipt[];
}

export interface MigrationSoftHideRequest {
  hidden: boolean;
  sourceProjectIds?: string[];
}

export interface MigrationSoftHideResponse {
  softHidden: boolean;
  softHiddenIds: string[];
}
