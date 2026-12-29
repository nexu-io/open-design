import type { AppEvent, WorkflowJob } from '../../../packages/opentv-shared/types.ts';
import { eventBus, type WorkflowOutcome } from './events.ts';
import { flushCompileCache } from 'node:module';
import type { ProjectStore } from './projects/store.ts';
import type { ProjectWatcher } from './projects/watcher.ts';
import { cleanAbandonedExports } from './workflows/http-jobs.ts';

export function startupMaintenance(store: ProjectStore, watcher: ProjectWatcher | undefined,
  tempRoot: string | undefined, recover: () => Promise<void>) {
  let pending: Promise<void> | undefined;
  let recovery: Promise<void> | undefined;
  const recoverOnce = () => recovery ??= recover().catch(() => console.warn('Agent configuration recovery pending'));
  async function watch() {
    await store.ensureRoot();
    if (!watcher) return;
    watcher.watchProjectsRoot(store);
    await watcher.syncProjects(store).catch(() => undefined);
  }
  return {
    recoverOnce,
    start() {
      return pending ??= Promise.allSettled([watch(), cleanAbandonedExports(tempRoot), recoverOnce()]).then(results => {
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      });
    },
    async drain() {
      await pending?.catch(() => {});
    },
  };
}

// Only activity metadata crosses the child IPC channel. Never forward the
// event payload, which can contain project content or provider errors.
export function desktopActivity(event: AppEvent, outcome?: WorkflowOutcome) {
  if (event.type !== 'job:progress') return;
  const job = event.payload?.job as WorkflowJob | undefined;
  if (!job) return;
  // One user action can upload or copy several attachments and compact
  // context before generation starts. These are not independent tasks.
  if (job.kind === 'asset-upload' || job.kind === 'asset-copy' || job.kind === 'agent-compact') return;
  // The synchronous stitch endpoint emits no terminal event on failure.
  // HttpJobs reports its full lifetime separately, including cancellation.
  if (job.workflowJobId || (job.kind === 'stitch' && job.seq === undefined)) return;
  const progress = job.progress ?? 0;
  // HTTP completion means a result is readable, even when some nodes failed.
  // Keep the counts private and never turn cancellation or a paused job into a failure.
  if (job.kind === 'workflow' && (job.status === 'completed' || job.status === 'error') && outcome?.failedNodes) {
    return {
      type: 'opentv:activity', id: job.id, status: 'error', progress,
      ...(outcome.succeededNodes > 0 && { failedNodes: outcome.failedNodes }),
    };
  }
  if (job.kind === 'workflow' && job.status === 'completed' && outcome?.cancelledNodes && !outcome.succeededNodes) {
    return { type: 'opentv:activity', id: job.id, status: 'cancelled', progress };
  }
  return { type: 'opentv:activity', id: job.id, status: job.status, progress };
}

export function announceDesktopReady(url: string, shutdown: () => void, apiToken?: string) {
  if (!process.send) return;
  if (!process.connected) return shutdown();
  eventBus.onJobProgress = (event, outcome) => {
    const activity = desktopActivity(event, outcome);
    if (!activity || !process.connected) return;
    try {
      process.send?.(activity, error => { if (error) eventBus.onJobProgress = undefined; });
    } catch {
      eventBus.onJobProgress = undefined;
    }
  };
  process.send({ type: 'opentv:ready', url, apiToken }, error => { if (error) shutdown(); });
  setImmediate(() => flushCompileCache());
}

export function announceEmbeddedReady(env: NodeJS.ProcessEnv, origin: string) {
  env.OPENTV_SERVER_URL = origin;
  if (process.connected) process.send?.({ origin });
}
