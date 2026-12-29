export type ExportExpectation = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  audio: 'required' | 'silent' | 'optional';
};

export function validateExportExpectation(value: ExportExpectation): ExportExpectation {
  if (!value || !Number.isSafeInteger(value.width) || value.width < 1 ||
      !Number.isSafeInteger(value.height) || value.height < 1 ||
      !Number.isFinite(value.fps) || value.fps < 1 || value.fps > 240 ||
      !Number.isFinite(value.duration) || value.duration <= 0 ||
      !['required', 'silent', 'optional'].includes(value.audio)) {
    throw new Error('Expected export specification needs positive dimensions/duration, fps from 1 to 240, and audio required, silent or optional.');
  }
  return { width: value.width, height: value.height, fps: value.fps, duration: value.duration, audio: value.audio };
}

export function parseArtifactTimestampMs(value?: number | string | null): number | undefined {
  if (value == null || (typeof value === 'string' && !value.trim())) return undefined;
  const ms = typeof value === 'number' ? value : /^\d+$/.test(value.trim()) ? Number(value) : Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

export function motionExportOrderTimestampMs(artifact: { exportRequestedAt?: number | string; createdAt: number }): number {
  return parseArtifactTimestampMs(artifact.exportRequestedAt) ?? parseArtifactTimestampMs(artifact.createdAt) ?? 0;
}

export type MotionExportArtifactFields = {
  exportRequestedAt?: number | string;
  archiveAssetId?: string;
  archiveVersionId?: string;
  sourceExportJobId?: string;
  exportAvailable?: boolean;
  originTurnMessageId?: string;
};

export function extractExportVerificationDurationSec(verification: unknown): number | undefined {
  const valid = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
  if (!verification || typeof verification !== 'object') return undefined;
  const { checks, status, expected } = verification as { checks?: unknown; status?: unknown; expected?: { duration?: unknown } };
  if (Array.isArray(checks)) {
    for (const check of checks) {
      if (check?.name !== 'duration' || check.status !== 'passed' || typeof check.details !== 'string') continue;
      const seconds = Number(/^actual=(\d+(?:\.\d+)?(?:e[+-]?\d+)?)s(?:;|$)/i.exec(check.details)?.[1]);
      if (valid(seconds)) return seconds;
    }
  }
  return status === 'passed' && valid(expected?.duration) ? expected.duration : undefined;
}
