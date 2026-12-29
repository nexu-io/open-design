import type { ValidationReport } from './interactive-types.ts';

export type InteractiveShareMode = 'publish' | 'resume' | 'new_link';
export type InteractiveShareStatus = 'published' | 'stopped';
export type InteractiveShareFreshness = 'fresh' | 'outdated' | 'unknown';

export interface InteractiveShareStats {
  plays: number;
  uniquePlayers: number;
  last7dPlays: number;
  last7dUniquePlayers: number;
  avgDurationSec: number | null;
  mobileRatio: number | null;
  errorCount: number;
  lastPlayedAt: number | null;
  updatedAt: number | null;
}

export interface InteractiveShareRecord {
  schemaVersion: 1;
  projectId: string;
  storyId: string;
  cloudProjectId: string;
  filePath: string;
  name: string;
  workspaceId: string;
  workspaceName?: string;
  ownerMemberId: string;
  resourceId: string;
  sourceFileId: string;
  sourceKey: string;
  slug: string;
  version: number;
  versionId: string;
  status: InteractiveShareStatus;
  url: string | null;
  publishedAt: number;
  updatedAt: number;
  fileCount: number;
  totalBytes: number;
  contentFingerprint: string;
  storyRevision: string;
  stats?: InteractiveShareStats;
  statsFetchedAt?: number;
}

export interface InteractiveShareSummary {
  status: InteractiveShareStatus;
  url: string | null;
  version: number;
  updatedAt: number;
  plays?: number;
}

export interface InteractiveShareStatusResponse {
  projectId: string;
  storyId: string;
  title: string;
  accountSignedIn: boolean;
  accountEmail?: string;
  connectorInstalled: boolean;
  freshness: InteractiveShareFreshness;
  active: InteractiveShareRecord | null;
  refreshFailed?: boolean;
  refreshError?: string;
}

export interface InteractiveSharePublishRequest {
  mode?: InteractiveShareMode;
  allowPlaceholders?: boolean;
  title?: string;
}

export interface InteractiveSharePublishResponse {
  publication: InteractiveShareRecord;
  url: string | null;
  updated: boolean;
  bundleBytes: number;
  fileCount: number;
  optimizedVideos: number;
  validation: ValidationReport;
}

export interface InteractiveShareUnpublishResponse {
  publication: InteractiveShareRecord;
}
