import { createHash, randomUUID } from 'node:crypto';
import type { CloudWorkspaceActor } from '@open-design/cloud-amr-kit';
import type { WorkflowAppArtifactRecord, WorkflowAppRunRecord } from '@open-design/workflow-apps-contracts';
import type { StoredActorSnapshot } from './db/store.ts';
import {
  fireAndForgetStandaloneV2Event,
  type StandaloneV2Actor,
  type StandaloneV2ServerEvent,
} from '../../../tracking/standalone-v2-node.ts';
import type { V2ExportFormat, V2Studio, V2WorkType } from '../../../tracking/v2/enums.ts';

export type WorkflowAppsTrackingSink = (actor: StandaloneV2Actor, event: StandaloneV2ServerEvent) => void;

const defaultSink: WorkflowAppsTrackingSink = (actor, event) => {
  fireAndForgetStandaloneV2Event(actor, event);
};

export function resolveStandaloneWorkflowAppV2Studio(appSlug: string): V2Studio {
  return appSlug === 'drama-ad' ? 'tv' : 'marketing';
}

export function resolveStandaloneWorkflowAppV2WorkType(
  appSlug: string,
  run?: Pick<WorkflowAppRunRecord, 'state'>,
): V2WorkType {
  if (appSlug === 'drama-ad') return 'motion';
  const outputs = run?.state?.outputs ? Object.values(run.state.outputs) : [];
  if (outputs.length > 0 && outputs.every((item) => item.kind === 'image')) {
    return 'other';
  }
  const steps = run?.state?.steps ?? [];
  if (steps.length > 0 && steps.every((step) => step.kind === 'image')) {
    return 'other';
  }
  return 'motion';
}

function hasUsableArtifactBacking(artifact: WorkflowAppArtifactRecord | undefined): boolean {
  if (!artifact) return false;
  return Boolean(
    (typeof artifact.storageKey === 'string' && artifact.storageKey.trim()) ||
      (typeof artifact.url === 'string' && artifact.url.trim()),
  );
}

function stripCacheBustQuery(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  const idx = rawUrl.indexOf('?');
  return idx >= 0 ? rawUrl.slice(0, idx) : rawUrl;
}

export function resolveStandaloneWorkflowRunUsableRevision(run: WorkflowAppRunRecord): string | null {
  const outputs = run.state?.outputs ?? {};
  const isDramaAd = run.appSlug === 'drama-ad';
  const deliverableSlots = isDramaAd
    ? (['final', 'clean', 'rough_cut'] as const).filter((slot) => hasUsableArtifactBacking(outputs[slot]))
    : Object.keys(outputs)
        .filter((slot) => hasUsableArtifactBacking(outputs[slot]))
        .sort();
  if (deliverableSlots.length === 0) return null;

  const deliverableFingerprint = deliverableSlots.map((slot) => {
    const item = outputs[slot]!;
    return {
      slot,
      storageKey: item.storageKey ?? '',
      bytes: item.bytes ?? null,
      url: item.storageKey ? '' : stripCacheBustQuery(item.url),
    };
  });

  const shotFingerprint = isDramaAd
    ? (run.state?.shots ?? []).map((shot) => {
        const shotOutput = outputs[shot.slot];
        return {
          slot: shot.slot,
          version: shot.version ?? 1,
          mediaJobId: shot.mediaJobId ?? '',
          storageKey: shotOutput?.storageKey ?? '',
        };
      })
    : [];

  return createHash('sha256')
    .update(JSON.stringify({ deliverables: deliverableFingerprint, shots: shotFingerprint }))
    .digest('hex')
    .slice(0, 32);
}

function invokeSafe(sink: WorkflowAppsTrackingSink | undefined, actor: StandaloneV2Actor, event: StandaloneV2ServerEvent): void {
  try {
    (sink ?? defaultSink)(actor, event);
  } catch {
    // fail-open: analytics must never disrupt standalone workflow-apps responses or worker progress
  }
}

export function trackStandaloneWorkflowRunsCreated(
  sink: WorkflowAppsTrackingSink | undefined,
  actor: CloudWorkspaceActor,
  slug: string,
  batchId: string,
  runs: readonly WorkflowAppRunRecord[],
  createMode: 'brief' | 'remix',
  sourceWorkId?: string,
): void {
  const studio = resolveStandaloneWorkflowAppV2Studio(slug);
  const accountId = actor.appUserId || actor.userId;
  for (const run of runs) {
    const workType = resolveStandaloneWorkflowAppV2WorkType(slug, run);
    invokeSafe(
      sink,
      {
        accountId,
        workspaceId: actor.workspaceId,
        workspaceType: actor.workspaceType,
        email: actor.email ?? null,
        surface: 'cloud_web',
        traceId: batchId,
        studio,
        workType,
      },
      {
        eventName: 'work_created',
        props: {
          work_id: run.runId,
          create_mode: createMode,
          ...(createMode === 'remix' && sourceWorkId ? { source_work_id: sourceWorkId } : {}),
          caller: 'user',
        },
        occurredAt: run.createdAt,
      },
    );
  }
}

export function trackStandaloneWorkflowRunExportFinished(
  sink: WorkflowAppsTrackingSink | undefined,
  actor: CloudWorkspaceActor,
  run: WorkflowAppRunRecord,
  format: V2ExportFormat,
  startedAtMs: number,
  outcome: 'success' | 'failure' = 'success',
): void {
  const studio = resolveStandaloneWorkflowAppV2Studio(run.appSlug);
  const workType = resolveStandaloneWorkflowAppV2WorkType(run.appSlug, run);
  const exportId = randomUUID();
  invokeSafe(
    sink,
    {
      accountId: actor.appUserId || actor.userId,
      workspaceId: actor.workspaceId,
      workspaceType: actor.workspaceType,
      email: actor.email ?? null,
      surface: 'cloud_web',
      traceId: exportId,
      studio,
      workType,
    },
    {
      eventName: 'export_finished',
      props: {
        export_id: exportId,
        attempt_no: 1,
        work_id: run.runId,
        format,
        ...(workType === 'motion' ? { has_manual_edit: false } : {}),
        caller: 'user',
        outcome,
        ...(outcome === 'failure'
          ? {
              failure_stage: 'package' as const,
              failure_code: 'package_failed' as const,
              failure_category: 'infra' as const,
            }
          : {}),
        duration_ms: Math.max(0, Date.now() - startedAtMs),
      },
    },
  );
}

const MAX_TRACKED_USABLE_RUNS = 4096;

export class StandaloneUsableMilestoneTracker {
  readonly #byRun = new Map<string, { lastRevision: string; seq: number }>();

  trackRunSucceeded(
    sink: WorkflowAppsTrackingSink | undefined,
    run: WorkflowAppRunRecord,
    actorSnapshot: StoredActorSnapshot | null,
  ): void {
    const revision = resolveStandaloneWorkflowRunUsableRevision(run);
    if (!revision) return;
    const key = `${run.workspaceId}:${run.runId}`;
    const prev = this.#byRun.get(key);
    if (prev?.lastRevision === revision) return;
    const nextSeq = (prev?.seq ?? 0) + 1;
    if (!prev && this.#byRun.size >= MAX_TRACKED_USABLE_RUNS) {
      const oldest = this.#byRun.keys().next().value;
      if (oldest !== undefined) this.#byRun.delete(oldest);
    }
    this.#byRun.set(key, { lastRevision: revision, seq: nextSeq });

    const studio = resolveStandaloneWorkflowAppV2Studio(run.appSlug);
    const workType = resolveStandaloneWorkflowAppV2WorkType(run.appSlug, run);
    const accountId = actorSnapshot?.appUserId || actorSnapshot?.userId || run.userId;
    const sinceCreatedMs = Number.isFinite(run.createdAtMs) ? Math.max(0, Date.now() - run.createdAtMs) : 0;

    invokeSafe(
      sink,
      {
        accountId,
        workspaceId: actorSnapshot?.workspaceId || run.workspaceId,
        workspaceType: actorSnapshot?.workspaceType || 'personal',
        surface: 'cloud_web',
        traceId: run.runId,
        studio,
        workType,
      },
      {
        eventName: 'work_usable_reached',
        props: {
          work_id: run.runId,
          usable_seq: nextSeq,
          verification: 'status_set',
          ...(workType === 'motion' ? { has_manual_edit: false } : {}),
          since_created_ms: sinceCreatedMs,
        },
      },
    );
  }
}

export function wrapStandaloneCompletedExportResponse(
  res: Response,
  signal: AbortSignal,
  onCompleted: () => void,
): Response {
  const invoke = () => {
    if (signal.aborted) return;
    try {
      onCompleted();
    } catch {
      // fail-open: export analytics must never disrupt completed downloads
    }
  };
  if (!res.body) {
    invoke();
    return res;
  }
  const reader = res.body.getReader();
  let cancelled = false;
  let failed = false;
  let finished = false;
  const trackedBody = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          if (!finished && !cancelled && !failed) {
            finished = true;
            invoke();
          }
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        failed = true;
        controller.error(error);
      }
    },
    async cancel(reason) {
      cancelled = true;
      await reader.cancel(reason).catch(() => {});
    },
  });
  return new Response(trackedBody, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}
