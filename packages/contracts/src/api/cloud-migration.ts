export type MigrationBucket = 'editable' | 'archived' | 'external_dir';

export type MigrationWorkspaceVisibility = 'unbound' | 'personal' | 'team';

export type MigrationProjectStatus =
  | 'discovered'
  | 'in_progress'
  | 'completed'
  | 'completed_stale'
  | 'failed'
  | 'skipped';

export type MigrationSkipReason =
  | 'project_too_large'
  | 'too_many_files'
  | 'oversized_files_only'
  | 'empty_directory'
  | 'missing_or_unreadable'
  | 'excluded_or_protected_path';

export interface MigrationLimits {
  maxProjectBytes: number;
  maxFileCount: number;
  maxSingleFileBytes: number;
}

export interface MigrationOversizedFile {
  name: string;
  sizeBytes: number;
}

export interface MigrationSkipRemediation {
  code: 'offline_export_or_split' | 'split_project' | 'restore_local_folder' | 'review_excluded_path';
  message: string;
  exportCommand?: string;
}

export interface MigrationSkippedProject {
  id: string;
  title: string;
  external: boolean;
  directory?: string;
  externalPath?: string;
  workspaceId?: string | null;
  workspaceVisibility?: MigrationWorkspaceVisibility;
  reason: MigrationSkipReason;
  observedBytes: number;
  observedFileCount: number;
  statsTruncated?: boolean;
  limits: MigrationLimits;
  oversizedFiles?: MigrationOversizedFile[];
  skippedSensitiveFiles?: string[];
  remediation: MigrationSkipRemediation;
}

export interface MigrationReconciliationSummary {
  indexedProjectCount: number;
  externalSourceCount: number;
  eligibleProjectCount: number;
  skippedProjectCount: number;
  accountedManagedProjectCount: number;
}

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
  oversizedFiles?: MigrationOversizedFile[];
  workspaceId?: string | null;
  workspaceVisibility?: MigrationWorkspaceVisibility;
  migrationState?: MigrationProjectStatus;
  manifestDigest?: string;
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
  manifestDigest?: string;
  principalSubject?: string;
}

export interface MigrationLedgerEntry {
  sourceProjectId: string;
  snapshotId: string;
  status: MigrationProjectStatus;
  skipReason?: MigrationSkipReason;
  manifestDigest?: string;
  uploadedBlobSha256s: string[];
  totalBlobCount?: number;
  targetWorkspaceId?: string;
  cloudProjectId?: string;
  principalSubject?: string;
  attempts: number;
  lastError?: string;
  updatedAt: string;
}

export interface MigrationDesktopPrincipal {
  appUserId: string;
  email: string;
  profile: string;
  issuer: string;
}

export const MIGRATION_TICKET_AUDIENCE = 'open-design:desktop-cloud-migration';
export const MIGRATION_TICKET_HEADER = 'x-od-migration-ticket';

export interface MigrationAccountResponse {
  desktopEmail: string;
  desktopUserId: string | null;
  amrProfile: string | null;
  ticketRequired: boolean;
  principalVerified: boolean;
  localProjectCount: number;
  totalIndexedProjectCount: number;
  teamProjectCount: number;
  personalProjectCount: number;
  unboundProjectCount: number;
}

export interface MigrationScanRequest {
  externalDirs?: string[];
  ticket?: string;
}

export interface MigrationScanResponse extends MigrationSoftHideResponse, MigrationReceiptsResponse {
  snapshotId: string;
  desktopEmail: string;
  desktopUserId: string | null;
  items: LocalMigrationItem[];
  skippedProjects: MigrationSkippedProject[];
  reconciliation: MigrationReconciliationSummary;
  ledger: MigrationLedgerEntry[];
  resumableSnapshotId: string | null;
  excludedSecretsCount: number;
  excludedSecretExamples: string[];
  oversizedSkippedCount: number;
}

export interface MigrationApprovalRequest {
  snapshotId: string;
  sourceProjectId: string;
  includedPaths: string[];
  ticket?: string;
}

export interface MigrationApprovalResponse {
  consentId: string;
  approvedFileCount: number;
}

export interface MigrationManifestRequest {
  snapshotId: string;
  sourceProjectId: string;
  consentId?: string;
  ticket?: string;
}

export interface MigrationManifestResponse extends Pick<LocalMigrationItem, 'title' | 'projectMode' | 'entryPath' | 'formatLabel'> {
  sourceProjectId: string;
  snapshotId: string;
  manifestDigest: string;
  files: Array<{ path: string; blobSha256: string; sizeBytes: number; contentType: string }>;
}

export interface MigrationReceiptsRequest {
  upsert?: MigrationReceipt[];
  removeCloudProjectIds?: string[];
  ticket?: string;
}

export interface MigrationReceiptsResponse {
  receipts: MigrationReceipt[];
}

export interface MigrationSoftHideRequest {
  hidden: boolean;
  sourceProjectIds?: string[];
  ticket?: string;
}

export interface MigrationSoftHideResponse {
  softHidden: boolean;
  softHiddenIds: string[];
}

export interface MigrationLedgerUpdateRequest {
  sourceProjectId: string;
  snapshotId?: string;
  status: 'in_progress' | 'failed' | 'completed';
  uploadedBlobSha256s?: string[];
  totalBlobCount?: number;
  targetWorkspaceId?: string;
  cloudProjectId?: string;
  lastError?: string;
  ticket?: string;
}

export interface MigrationLedgerResponse {
  ledger: MigrationLedgerEntry[];
  activeSnapshotIds: string[];
}
