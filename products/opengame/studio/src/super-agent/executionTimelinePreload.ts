import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { warmModule } from '../utils/chunkLoadRecovery';

let pendingTimelineModule: Promise<typeof import('./ExecutionTimeline')> | null = null;

function importExecutionTimelineChunk(): Promise<typeof import('./ExecutionTimeline')> {
  if (!pendingTimelineModule) {
    pendingTimelineModule = import('./ExecutionTimeline').catch(error => {
      pendingTimelineModule = null;
      throw error;
    });
  }
  return pendingTimelineModule;
}

function loadExecutionTimelineModule(): Promise<typeof import('./ExecutionTimeline')> {
  return Promise.all([
    importExecutionTimelineChunk(),
    ensureActiveLocaleNamespaces(['assets']).catch(() => {
      // fail-open: fall back to bundled English strings if the optional locale chunk fails to load.
    }),
  ]).then(([module]) => module);
}

export function loadExecutionTimelineComponent() {
  return loadExecutionTimelineModule().then(module => ({ default: module.ExecutionTimeline }));
}

export function loadApprovalCardComponent() {
  return loadExecutionTimelineModule().then(module => ({ default: module.ApprovalCard }));
}

export function preloadExecutionTimeline(): void {
  void warmModule(importExecutionTimelineChunk);
  void warmModule(() => ensureActiveLocaleNamespaces(['assets']));
}
