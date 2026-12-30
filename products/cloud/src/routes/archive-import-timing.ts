import type { NodeLensClient, NodeSpanHandle } from '@powerformer/lens/node';
import { createMiddleware } from 'hono/factory';
import { isCloudError } from '../contracts/errors.ts';
import type { Logger } from '../infra/logger.ts';
import { observeArchiveImport } from '../infra/archive-import-telemetry.ts';
import { ArchiveValidationError, type ArchiveImportPhase } from '../services/project-archive-service.ts';

// Error text may include paths, request IDs, titles, or storage keys. Emit only fixed descriptions.
function failureMessage(error: Error | undefined, status: number, phase: ArchiveImportPhase): string {
  if (status === 413) return 'Archive exceeds the upload limit.';
  if (error instanceof ArchiveValidationError) {
    switch (error.reason) {
      case 'entry': return 'Missing required index.html.';
      case 'manifest': return 'Invalid archive manifest.';
      case 'projects': return 'Too many projects.';
    }
  }
  if (isCloudError(error)) {
    if (error.code === 'INVALID_PATH') return 'Invalid project path.';
    if (error.code === 'REQUEST_ID_CONFLICT') return 'Conflicting request ID.';
    if (error.code === 'INVALID_ARGUMENT') {
      if (phase === 'receive') return 'Missing ZIP upload.';
      if (phase === 'hash') return 'Invalid request ID.';
      if (phase === 'unzip') return 'Invalid or unsupported ZIP.';
    }
  }
  return 'Archive import failed.';
}

function readClock(): number {
  try {
    return performance.now();
  } catch {
    return NaN;
  }
}

interface ImportProgress {
  phase: (next: ArchiveImportPhase) => void;
  bytes: number;
  files: number;
  expandedBytes: number;
}

export function archiveImportTiming(deps: { lens?: NodeLensClient; logger?: Logger }) {
  return createMiddleware<{ Variables: { archiveProgress?: ImportProgress } }>(async (c, next) => {
    const run = async (span?: NodeSpanHandle) => {
      const started = readClock();
      let last = started;
      let current: ArchiveImportPhase = 'receive';
      const durations = { receive: 0, hash: 0, lookup: 0, unzip: 0, validate: 0, create: 0, storage: 0 };
      const progress: ImportProgress = {
        bytes: Number(c.req.header('content-length')) || 0, files: 0, expandedBytes: 0,
        phase(nextPhase) {
          const now = readClock();
          durations[current] += now - last;
          last = now;
          current = nextPhase;
        },
      };
      c.set('archiveProgress', progress);
      await next();
      progress.phase(current);
      if (!Object.values(durations).every(Number.isFinite)) return;
      const fields = {
        durationMs: last - started, bodyBytes: progress.bytes,
        expandedBytes: progress.expandedBytes, fileCount: progress.files,
        receiveMs: durations.receive, hashMs: durations.hash, lookupMs: durations.lookup,
        unzipMs: durations.unzip, validateMs: durations.validate,
        createMs: durations.create, storageMs: durations.storage,
      };
      observeArchiveImport(() => span?.setAttributes(fields));
      if (c.res.status >= 400) {
        observeArchiveImport(() => span?.setStatus(2));
        observeArchiveImport(() => deps.logger?.warn('Project archive import failed', {
          ...fields, phase: current,
          code: isCloudError(c.error) ? c.error.code : c.res.status === 413 ? 'INVALID_ARGUMENT' : 'INTERNAL_ERROR',
          message: failureMessage(c.error, c.res.status, current),
        }));
      } else {
        observeArchiveImport(() => deps.logger?.info('Project archive import completed', fields));
      }
    };
    if (!deps.lens) return run();
    // Keep the original middleware promise even if the tracer fails after invoking next().
    let execution: Promise<void> | undefined;
    const once = (span?: NodeSpanHandle) => execution ??= run(span);
    try {
      await deps.lens.startSpan('project-archive.import', once);
    } catch {
      // fail-open: Run without tracing only if the tracer never started the request.
    }
    return once();
  });
}
