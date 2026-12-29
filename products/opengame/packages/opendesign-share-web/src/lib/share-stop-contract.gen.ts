// Exact OD share.ts section at 2b802b9f274275bc170b1ea94fd3e049a689ffd4.
export const SHARE_VIEWER_STOP_REASONS = [
  'stopped_by_owner',
  'source_deleted',
  'unspecified',
] as const;
export type ShareViewerStopReason = (typeof SHARE_VIEWER_STOP_REASONS)[number];
