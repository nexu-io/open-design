/**
 * Contract 2: SuperAgent Internal Design API (opengame-api -> opendesign-api).
 *
 * Prefix: /api/internal/design/*
 * Auth header: x-internal-service-token (OPENDESIGN_SUPERAGENT_SERVICE_TOKEN)
 *
 * Coarse-grained atomic HTTP contracts: transaction locking, membership/freeze checks,
 * Shelf commits, version manifests, and preview token issuance remain encapsulated
 * inside services/opendesign-api.
 *
 * Pure TypeScript types only — zero runtime code or DB definitions.
 */

import type {
  OpenGameWorkspaceRole,
  OpenGameWorkspaceType,
  OpenGameWriteAccess,
} from './session-resolve.js';

export interface SuperAgentDesignActor {
  workspaceId: string;
  userId: string;
  appUserId?: string;
  workspaceMemberId?: string;
  role?: OpenGameWorkspaceRole;
  workspaceType?: OpenGameWorkspaceType;
  effectiveWriteAccess?: OpenGameWriteAccess;
  displayName?: string;
}

export interface InternalDesignProjectDto {
  id: string;
  title: string;
  scenario: string;
  entry: string;
  createdAt: number;
  updatedAt: number;
  templateId?: string | null;
  designSystemId?: string | null;
  trashedAt?: number | null;
  shelfProjectId?: string;
  exportsShelfProjectId?: string;
  headRevision?: string | null;
  currentVersionId?: string | null;
  /** Workspace resource visibility ('team' shared in team workspaces, 'private' owner-only). */
  visibility?: 'private' | 'team';
  /** Whether the requesting actor may edit this project (owner-only in Design Studio SSOT). */
  writable?: boolean;
  /** Creator's canonical appUserId & workspace memberId for owner lookup and UI attribution. */
  ownerAppUserId?: string;
  ownerMemberId?: string;
  /** Whether the requesting actor owns this project. */
  isOwner?: boolean;
}

export interface InternalDesignVersionFileDto {
  path: string;
  sha256: string;
  size: number;
}

export interface InternalDesignVersionDto {
  id: string;
  number: number;
  label: string;
  source: string;
  createdAt: number;
  summary: string | null;
  prompt: string | null;
  restoredFrom: string | null;
  entry?: string;
  revision?: string;
  files: InternalDesignVersionFileDto[];
}

export interface InternalDesignFileDto {
  path: string;
  size: number;
  sha256: string;
  mime: string;
}

export interface InternalDesignFileWriteDto {
  path: string;
  contentBase64: string;
}

export interface InternalDesignCommentDto {
  id: string;
  file: string;
  page?: string;
  slide?: number;
  target: Record<string, unknown>;
  body: string;
  author: 'user' | 'agent';
  status: 'open' | 'resolved';
  createdAt: number;
  updatedAt: number;
  resolvedAt?: number;
  replies?: Array<{ id: string; body: string; author: 'user' | 'agent'; createdAt: number }>;
  resolution?: string;
}

export interface InternalDesignListRequest {
  actor: SuperAgentDesignActor;
}

export interface InternalDesignListResponse {
  projects: InternalDesignProjectDto[];
}

export interface InternalDesignGetRequest {
  /** Resolve commit receipts against the same version snapshot for a writable project. */
  commitRequestKeys?: string[];
  actor: SuperAgentDesignActor;
  projectId: string;
}

export interface InternalDesignCommitReceipt {
  versionId: string;
  /** Explicit null identifies a legacy commit with no input digest. */
  inputHash: string | null;
  importPath: string | null;
}

export interface InternalDesignGetResponse {
  /** A null value confirms no match. Omission means the lookup was unavailable. */
  commitReceipts?: Record<string, InternalDesignCommitReceipt | null>;
  project: InternalDesignProjectDto | null;
  currentVersionId: string | null;
  versions: InternalDesignVersionDto[];
  comments: InternalDesignCommentDto[];
}

export interface InternalDesignCreateRequest {
  actor: SuperAgentDesignActor;
  project: InternalDesignProjectDto;
  files: InternalDesignFileWriteDto[];
  requestId?: string;
  summary?: string;
  source?: string;
}

export interface InternalDesignCreateResponse {
  project: InternalDesignProjectDto;
  revision: string;
  versionId: string;
}

export interface InternalDesignSaveRequest {
  actor: SuperAgentDesignActor;
  project: InternalDesignProjectDto;
}

export interface InternalDesignSaveResponse {
  project: InternalDesignProjectDto;
}

export interface InternalDesignUpdateVisibilityRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  visibility: 'private' | 'team';
}

export interface InternalDesignUpdateVisibilityResponse {
  project: InternalDesignProjectDto;
}

export interface InternalDesignDeleteRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
}

export interface InternalDesignCommitRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  basis: string;
  puts: InternalDesignFileWriteDto[];
  deletes: string[];
  requestKey: string;
  inputHash?: string;
  importPath?: string;
  entry?: string;
  title?: string;
  summary?: string | null;
  prompt?: string | null;
  source?: string;
}

export interface InternalDesignCommitResponse {
  inputHash?: string | null;
  importPath?: string | null;
  revision: string;
  files: InternalDesignFileDto[];
  versionId?: string;
}

export interface InternalDesignSnapshotRequest {
  /** Pilot writes directly to the mounted Shelf, ahead of the saved project revision. */
  agentHead?: boolean;
  actor: SuperAgentDesignActor;
  projectId: string;
}

export interface InternalDesignSnapshotResponse {
  revision: string;
  files: InternalDesignFileDto[];
}

export interface InternalDesignReadFileRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  filePath: string;
  revision?: string;
}

export interface InternalDesignReadFileResponse {
  found: boolean;
  contentBase64?: string;
  contentType?: string;
}

export interface InternalDesignAddVersionRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  version: InternalDesignVersionDto;
  /** SHA-256 of the project, chat and Pilot input identity shared by saves in one turn. */
  pilotTurnKey?: string;
  /** Reject a late save instead of recording a historical version. */
  requireCurrent?: boolean;
}

export interface InternalDesignSetCurrentVersionRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  versionId: string;
}

export interface InternalDesignReviewCommentsRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  versionId: string;
  /** Exact annotation text from the submitted turn, never reloaded at completion. */
  comments: { id: string; body: string }[];
}

export interface InternalDesignSyncCommentsRequest {
  change?: { kind: 'create' | 'delete'; id: string }
    | { kind: 'update'; id: string; text?: string; status?: 'open' | 'resolved' };
  actor: SuperAgentDesignActor;
  projectId: string;
  comments: InternalDesignCommentDto[];
}

export interface InternalDesignReceiptGetRequest {
  actor: SuperAgentDesignActor;
  key: string;
}

export interface InternalDesignReceiptGetResponse {
  receipt: { inputHash: string; result: unknown } | null;
}

export interface InternalDesignReceiptPutRequest {
  actor: SuperAgentDesignActor;
  key: string;
  inputHash: string;
  result: unknown;
}

export interface InternalDesignExportRecordDto {
  exportId: string;
  projectId: string;
  format: string;
  filename: string;
  mime: string;
  sizeBytes: number;
  createdAt: number;
  versionId: string | null;
  projectRevision?: string | null;
  filePath: string | null;
}

export interface InternalDesignExportSaveRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  record: InternalDesignExportRecordDto;
  dataBase64: string;
}

export interface InternalDesignExportReadRequest {
  actor: SuperAgentDesignActor;
  exportId: string;
}

export interface InternalDesignExportLatestRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  format: string;
}

export interface InternalDesignExportReadResponse {
  found: boolean;
  record?: InternalDesignExportRecordDto;
  dataBase64?: string;
}

export interface InternalDesignShareSourceRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
}

export interface InternalDesignShareSourceResponse {
  found: boolean;
  forbidden?: boolean;
  project?: {
    projectId: string;
    title: string;
    entryPath: string;
    scenario: string;
    revision: string;
    files: Array<{ path: string; size: number }>;
  };
}

export interface InternalDesignPreviewTokenRequest {
  actor: SuperAgentDesignActor;
  projectId: string;
  versionId?: string;
  path?: string;
}

export interface InternalDesignPreviewTokenResponse {
  url: string;
  expiresAt: string;
}
