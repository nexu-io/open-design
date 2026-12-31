import { randomUUID } from 'node:crypto';
import {
  fireAndForgetStandaloneV2Event,
  type StandaloneV2Actor,
  type StandaloneV2ServerEvent,
} from '../../../../tracking/standalone-v2-node.ts';
import type {
  V2Caller,
  V2CreateMode,
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2ExportFormat,
  V2FailureCategory,
  V2Surface,
  V2UsableVerification,
  V2WorkspaceType,
} from '../../../../tracking/v2/enums.ts';

export type OpenTvTrackingV2Sink = (actor: StandaloneV2Actor, event: StandaloneV2ServerEvent) => void;

export interface OpenTvTrackingV2Actor {
  readonly accountId?: string | null;
  readonly workspaceId?: string | null;
  readonly workspaceType?: V2WorkspaceType | string | null;
  readonly traceId?: string | null;
  readonly surface?: V2Surface;
}

let testSinkOverride: OpenTvTrackingV2Sink | null = null;

/** Test-only hook to observe Cloud OpenTV Tracking v2 server emissions without network I/O. */
export function setOpenTvTrackingV2TestSink(sink: OpenTvTrackingV2Sink | null): void {
  testSinkOverride = sink;
}

function emitOpenTvV2(
  actor: OpenTvTrackingV2Actor,
  event: StandaloneV2ServerEvent,
  env?: NodeJS.ProcessEnv,
): void {
  const fullActor: StandaloneV2Actor = {
    accountId: actor.accountId ?? null,
    workspaceId: actor.workspaceId ?? null,
    workspaceType: actor.workspaceType ?? 'personal',
    surface: actor.surface ?? 'cloud_web',
    traceId: actor.traceId ?? null,
    studio: 'tv',
    workType: 'motion',
  };
  try {
    if (testSinkOverride) {
      testSinkOverride(fullActor, event);
      return;
    }
    fireAndForgetStandaloneV2Event(fullActor, event, env ? { env } : undefined);
  } catch {
    // fail-open: analytics failures must never break OpenTV API responses or media workers
  }
}

export function trackOpenTvWorkCreated(
  actor: OpenTvTrackingV2Actor,
  input: {
    readonly workId: string;
    readonly createMode: V2CreateMode;
    readonly templateId?: string;
    readonly sourceWorkId?: string;
    readonly caller?: V2Caller;
  },
  env?: NodeJS.ProcessEnv,
): void {
  let createMode: V2CreateMode = input.createMode;
  if (createMode === 'template' && !input.templateId?.trim()) {
    createMode = 'brief';
  }
  if (createMode === 'remix' && !input.sourceWorkId?.trim()) {
    createMode = 'brief';
  }
  emitOpenTvV2(
    { ...actor, traceId: actor.traceId ?? input.workId },
    {
      eventName: 'work_created',
      props: {
        work_id: input.workId,
        create_mode: createMode,
        ...(createMode === 'template' && input.templateId ? { template_id: input.templateId } : {}),
        ...(createMode === 'remix' && input.sourceWorkId ? { source_work_id: input.sourceWorkId } : {}),
        caller: input.caller ?? 'user',
      },
    },
    env,
  );
}

export function trackOpenTvWorkUsableReached(
  actor: OpenTvTrackingV2Actor,
  input: {
    readonly workId: string;
    readonly usableSeq?: number;
    readonly verification?: V2UsableVerification;
    readonly sinceCreatedMs?: number;
  },
  env?: NodeJS.ProcessEnv,
): void {
  const usableSeq =
    typeof input.usableSeq === 'number' && Number.isSafeInteger(input.usableSeq) && input.usableSeq >= 1
      ? input.usableSeq
      : 1;
  const sinceCreatedMs =
    typeof input.sinceCreatedMs === 'number' && Number.isFinite(input.sinceCreatedMs) && input.sinceCreatedMs >= 0
      ? Math.round(input.sinceCreatedMs)
      : 0;
  emitOpenTvV2(
    { ...actor, traceId: actor.traceId ?? input.workId },
    {
      eventName: 'work_usable_reached',
      props: {
        work_id: input.workId,
        usable_seq: usableSeq,
        verification: input.verification ?? 'export_completed',
        has_manual_edit: false,
        since_created_ms: sinceCreatedMs,
      },
    },
    env,
  );
}

export function trackOpenTvExportFinished(
  actor: OpenTvTrackingV2Actor,
  input: {
    readonly exportId?: string;
    readonly workId: string;
    readonly format: V2ExportFormat;
    readonly caller?: V2Caller;
    readonly outcome: 'success' | 'failure' | 'cancelled';
    readonly failureStage?: V2ExportFailureStage;
    readonly failureCode?: V2ExportFailureCode;
    readonly failureCategory?: V2FailureCategory;
    readonly durationMs: number;
  },
  env?: NodeJS.ProcessEnv,
): void {
  const exportId = input.exportId?.trim() || randomUUID();
  const isFailure = input.outcome === 'failure';
  emitOpenTvV2(
    { ...actor, traceId: actor.traceId ?? exportId },
    {
      eventName: 'export_finished',
      props: {
        export_id: exportId,
        attempt_no: 1,
        work_id: input.workId,
        format: input.format,
        has_manual_edit: false,
        caller: input.caller ?? 'user',
        outcome: input.outcome,
        ...(isFailure
          ? {
              failure_stage: input.failureStage ?? 'package',
              failure_code: input.failureCode ?? 'package_failed',
              failure_category: input.failureCategory ?? 'infra',
            }
          : {}),
        duration_ms: Math.max(0, Math.round(input.durationMs)),
      },
    },
    env,
  );
}

export function trackOpenTvShareCreated(
  actor: OpenTvTrackingV2Actor,
  input: {
    readonly shareId: string;
    readonly workId: string;
    readonly isRegenerated?: boolean;
    readonly caller?: V2Caller;
  },
  env?: NodeJS.ProcessEnv,
): void {
  emitOpenTvV2(
    { ...actor, traceId: actor.traceId ?? input.shareId },
    {
      eventName: 'share_created',
      props: {
        share_id: input.shareId,
        work_id: input.workId,
        share_target: 'cloud_link',
        is_regenerated: Boolean(input.isRegenerated),
        caller: input.caller ?? 'user',
      },
    },
    env,
  );
}
