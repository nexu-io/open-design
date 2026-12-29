import type { GenerationJob } from './gateway.ts';

export function readGenerationJobErrorCode(job: Pick<GenerationJob, 'errorCode' | 'result'>): string | undefined {
  if (typeof job.errorCode === 'string' && job.errorCode.trim()) return job.errorCode.trim().toLowerCase();
  const err = job.result && typeof job.result === 'object' && !Array.isArray(job.result)
    ? (job.result as { error?: unknown }).error
    : undefined;
  if (err && typeof err === 'object' && !Array.isArray(err)) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim()) return code.trim().toLowerCase();
  }
  return undefined;
}
