import type {
  KernelEffect,
  KernelInput,
  OutboxEntry,
  OutboxState,
  SliceResult,
} from "./types.js";

function withEntry(
  state: OutboxState,
  entry: OutboxEntry,
): SliceResult<OutboxState> {
  const next: OutboxState = {
    entries: {
      ...state.entries,
      [entry.outboxId]: entry,
    },
  };
  const effect: KernelEffect = {
    type: "PERSIST_OUTBOX",
    outboxId: entry.outboxId,
    entry,
    ordering: "serial",
  };
  return [next, [effect]];
}

export function reduceOutboxSlice(
  state: OutboxState,
  input: KernelInput,
): SliceResult<OutboxState> {
  if (input.type !== "OUTBOX_EVENT") {
    return [state, []];
  }

  const existing = Object.hasOwn(state.entries, input.outboxId) ? state.entries[input.outboxId] : undefined;
  const ev = input.event;
  if (!ev.accountId || (existing && existing.accountId !== ev.accountId)) return [state, []];

  switch (ev.kind) {
    case "START": {
      if (existing !== undefined && existing.phase !== "INTERRUPTED_RETRYABLE") {
        return [state, []];
      }
      return withEntry(state, {
        outboxId: input.outboxId,
        accountId: ev.accountId,
        phase: "EXECUTING",
        jobState: "RUNNING",
        uploadId: null,
        bindRequestId: ev.bindRequestId,
        expectedRevision: ev.expectedRevision,
        localArtifactRetained: true,
      });
    }

    case "VERIFIED_ON_DISK": {
      if (
        existing === undefined ||
        (existing.phase !== "EXECUTING" && existing.phase !== "INTERRUPTED_RETRYABLE")
      ) {
        return [state, []];
      }
      return withEntry(state, {
        ...existing,
        phase: "VERIFIED_ON_DISK",
        jobState: "RUNNING",
        localArtifactRetained: true,
      });
    }

    case "UPLOAD_INIT": {
      if (
        existing === undefined ||
        (existing.phase !== "VERIFIED_ON_DISK" && existing.phase !== "UPLOADING")
      ) {
        return [state, []];
      }
      return withEntry(state, {
        ...existing,
        phase: "UPLOADING",
        jobState: "RUNNING",
        uploadId: existing.uploadId ?? ev.uploadId,
        localArtifactRetained: true,
      });
    }

    case "UPLOAD_COMMIT_202": {
      if (existing === undefined || existing.phase !== "UPLOADING" || existing.uploadId === null) {
        return [state, []];
      }
      return withEntry(state, {
        ...existing,
        phase: "FINALIZING",
        jobState: "RUNNING",
      });
    }

    case "FINALIZED": {
      if (existing === undefined || existing.phase !== "FINALIZING") {
        return [state, []];
      }
      return withEntry(state, {
        ...existing,
        phase: "BINDING",
        jobState: "RUNNING",
      });
    }

    case "BIND_OK": {
      if (existing === undefined || existing.phase !== "BINDING") {
        return [state, []];
      }
      return withEntry(state, {
        ...existing,
        phase: "SUCCEEDED",
        jobState: "SUCCEEDED",
      });
    }

    case "BIND_409_CONFLICT": {
      if (existing === undefined || existing.phase !== "BINDING") {
        return [state, []];
      }
      // 409 ACTIVE_CLOUD_JOB / revision conflict ALWAYS lands in first-class NEEDS_RESOLUTION
      // retaining local artifact for 7 days — never silently overwritten or flattened into FAILED.
      return withEntry(state, {
        ...existing,
        phase: "NEEDS_RESOLUTION",
        jobState: "NEEDS_RESOLUTION",
        localArtifactRetained: true,
      });
    }

    case "USER_REBIND": {
      if (existing === undefined || existing.phase !== "NEEDS_RESOLUTION" ||
          typeof ev.nextBindRequestId !== "string" || !ev.nextBindRequestId.trim() ||
          ev.nextBindRequestId.trim() !== ev.nextBindRequestId || ev.nextBindRequestId === existing.bindRequestId) {
        return [state, []];
      }
      return withEntry(state, {
        ...existing,
        phase: "BINDING",
        jobState: "RUNNING",
        expectedRevision: ev.nextRevision,
        bindRequestId: ev.nextBindRequestId,
        localArtifactRetained: true,
      });
    }

    case "SIMULATED_KILL_9": {
      if (existing === undefined) return [state, []];
      if (existing.phase === "EXECUTING") {
        return withEntry(state, {
          ...existing,
          phase: "INTERRUPTED_RETRYABLE",
          jobState: "INTERRUPTED_RETRYABLE",
          localArtifactRetained: true,
        });
      }
      // Durable phases (VERIFIED_ON_DISK..BINDING, SUCCEEDED, NEEDS_RESOLUTION) survive crash idempotently.
      return [state, []];
    }
  }
}
