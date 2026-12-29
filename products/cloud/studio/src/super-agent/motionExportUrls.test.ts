import { describe, expect, it } from 'vitest';
import { resolveMotionExportDownloadUrl, resolveMotionExportPlayUrl } from './motionExportUrls';

const LEGACY_JOB_ID = '4fe19daa-cf65-47dd-8e2c-d7ea724b720d';

describe('motionExportUrls (OPEND-6838)', () => {
  it('normalizes legacy persisted /api/exports/:jobId/file cards to /view and /download in cloud mode', () => {
    const legacyCard = {
      kind: 'motion-export' as const,
      jobId: LEGACY_JOB_ID,
      downloadUrl: `/api/exports/${LEGACY_JOB_ID}/file`,
    };
    expect(resolveMotionExportPlayUrl(legacyCard, true)).toBe(`/motion-api/exports/${LEGACY_JOB_ID}/view`);
    expect(resolveMotionExportDownloadUrl(legacyCard, true)).toBe(`/motion-api/exports/${LEGACY_JOB_ID}/download`);
  });

  it('normalizes /motion-api/exports/:jobId/file and new /view + /download cards in cloud mode', () => {
    const codexCard = {
      kind: 'motion-export' as const,
      downloadUrl: `/motion-api/exports/${LEGACY_JOB_ID}/file`,
    };
    expect(resolveMotionExportPlayUrl(codexCard, true)).toBe(`/motion-api/exports/${LEGACY_JOB_ID}/view`);
    expect(resolveMotionExportDownloadUrl(codexCard, true)).toBe(`/motion-api/exports/${LEGACY_JOB_ID}/download`);

    const canonicalCloudCard = {
      kind: 'motion-export' as const,
      jobId: LEGACY_JOB_ID,
      url: `/motion-api/exports/${LEGACY_JOB_ID}/view`,
      downloadUrl: `/motion-api/exports/${LEGACY_JOB_ID}/download`,
    };
    expect(resolveMotionExportPlayUrl(canonicalCloudCard, true)).toBe(`/motion-api/exports/${LEGACY_JOB_ID}/view`);
    expect(resolveMotionExportDownloadUrl(canonicalCloudCard, true)).toBe(`/motion-api/exports/${LEGACY_JOB_ID}/download`);
  });

  it('falls back to jobId in cloud mode when URLs are missing', () => {
    const jobIdOnly = {
      kind: 'motion-export' as const,
      jobId: LEGACY_JOB_ID,
    };
    expect(resolveMotionExportPlayUrl(jobIdOnly, true)).toBe(`/motion-api/exports/${LEGACY_JOB_ID}/view`);
    expect(resolveMotionExportDownloadUrl(jobIdOnly, true)).toBe(`/motion-api/exports/${LEGACY_JOB_ID}/download`);
  });

  it('preserves desktop /api/exports/:jobId/file URLs untouched when cloud=false', () => {
    const desktopCard = {
      kind: 'motion-export' as const,
      jobId: 'first',
      downloadUrl: '/api/exports/first/file',
    };
    expect(resolveMotionExportPlayUrl(desktopCard, false)).toBe('/api/exports/first/file');
    expect(resolveMotionExportDownloadUrl(desktopCard, false)).toBe('/api/exports/first/file');
  });
});
