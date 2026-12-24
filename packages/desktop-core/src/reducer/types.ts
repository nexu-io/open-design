import type { JobState } from "@open-design/bridge-contract";

export type EffectOrdering = "serial" | "concurrent";

export type SessionPhase =
  | "SignedOut"
  | "Hydrating"
  | "Active"
  | "OfflineReadOnly"
  | "Draining"
  | "Switching";

export type QuitPhase =
  | "Idle"
  | "BeforeUnload"
  | "FlushDrafts"
  | "DrainIo"
  | "StopProcesses"
  | "Terminated";

export type ShutdownReason = "user-quit" | "auto-update" | "os-session-end";

export type OutboxPhase =
  | "EXECUTING"
  | "VERIFIED_ON_DISK"
  | "UPLOADING"
  | "COMMITTING"
  | "FINALIZING"
  | "BINDING"
  | "SUCCEEDED"
  | "INTERRUPTED_RETRYABLE"
  | "NEEDS_RESOLUTION";

export interface OutboxEntry {
  /** Local persistence generation, independent of the cloud revision and bind key. */
  readonly rowVersion: number;
  readonly outboxId: string;
  readonly accountId: string;
  readonly phase: OutboxPhase;
  readonly jobState: JobState;
  readonly uploadId: string | null;
  readonly bindRequestId: string;
  readonly expectedRevision: string;
  readonly previousBindRequestIds?: readonly string[];
  readonly localArtifactRetained: boolean;
}

export interface BootState {
  readonly shellVersion: string;
  readonly gpuFingerprintHash: string;
  readonly consecutiveBootCrashes: number;
  readonly safeModeActive: boolean;
  readonly guiReady: boolean;
}

export interface SessionState {
  readonly phase: SessionPhase;
  readonly hydrationId: number;
  readonly activeAccountId: string | null;
  readonly pendingAccountId: string | null;
  readonly deferredDeepLinks: readonly string[];
  readonly flushedDraftRevisions: Readonly<Record<string, number>>;
}

export interface QuitState {
  readonly consentDeadlineMs: number | null;
  readonly osDeadlineMs: number | null;
  readonly attempt: number;
  readonly phase: QuitPhase;
  readonly reason: ShutdownReason | null;
  readonly pendingWebContentsIds: readonly number[];
  readonly vetoedByWebContentsId: number | null;
  readonly pendingUpdateInstall: boolean;
}

export interface OutboxState {
  readonly entries: Readonly<Record<string, OutboxEntry>>;
}

export interface UpdaterState {
  readonly currentArch: "arm64" | "x64";
  readonly runningUnderArm64Translation: boolean;
  readonly arm64MigrationEnabled: boolean;
  readonly effectiveArch: "arm64" | "x64";
  readonly crossArchDeltaAllowed: boolean;
  readonly manifestPendingVersion: string | null;
}

export interface KernelState {
  readonly boot: BootState;
  readonly session: SessionState;
  readonly quit: QuitState;
  readonly outbox: OutboxState;
  readonly updater: UpdaterState;
  readonly lastMonotonicMs: number;
  readonly terminatedOutbox: OutboxState | null;
  readonly deferredCompletion: {
    readonly attempt: number;
    readonly target: string | null;
    readonly input: Extract<KernelInput, { type: "SESSION_DRAIN_COMPLETE" | "SESSION_HYDRATED" }>;
  } | null;
  readonly clockSkewDetected: boolean;
}

export type OutboxTransition = { readonly accountId: string } & (
  | { readonly kind: "START"; readonly bindRequestId: string; readonly expectedRevision: string }
  | { readonly kind: "VERIFIED_ON_DISK" }
  | { readonly kind: "UPLOAD_COMMIT_STARTED"; readonly uploadId: string }
  | { readonly kind: "UPLOAD_INIT"; readonly uploadId: string }
  | { readonly kind: "UPLOAD_COMMIT_202"; readonly uploadId: string }
  | { readonly kind: "FINALIZED"; readonly uploadId: string }
  | { readonly kind: "BIND_OK"; readonly bindRequestId: string }
  | { readonly kind: "BIND_409_CONFLICT"; readonly bindRequestId: string }
  | { readonly kind: "USER_REBIND"; readonly nextRevision: string; readonly nextBindRequestId: string }
  | { readonly kind: "SIMULATED_KILL_9" }
);

export type KernelInput =
  | { readonly type: "BOOT_PRE_READY"; readonly shellVersion: string; readonly gpuFingerprintHash: string; readonly crashCountOnDisk: number; readonly monotonicNowMs: number }
  | { readonly type: "BOOT_GUI_HEALTHY"; readonly headless: boolean; readonly monotonicNowMs: number }
  | { readonly type: "BOOT_CRASH_BEFORE_GUI"; readonly monotonicNowMs: number }
  | { readonly type: "DEEPLINK"; readonly url: string; readonly source: "cold" | "second-instance"; readonly monotonicNowMs: number }
  | { readonly type: "ACCOUNT_SWITCH"; readonly targetAccountId: string | null; readonly monotonicNowMs: number }
  | { readonly type: "SESSION_DRAIN_COMPLETE"; readonly monotonicNowMs: number }
  | { readonly type: "SESSION_HYDRATED"; readonly hydrationId: number; readonly outbox: readonly OutboxEntry[]; readonly accountId: string; readonly monotonicNowMs: number }
  | { readonly type: "NETWORK_STATUS"; readonly online: boolean; readonly monotonicNowMs: number }
  | { readonly type: "DRAFT_FLUSHED"; readonly accountId: string; readonly draftId: string; readonly revision: number; readonly monotonicNowMs: number }
  | { readonly type: "QUIT_REQUESTED"; readonly reason: ShutdownReason; readonly webContentsIds: readonly number[]; readonly monotonicNowMs: number }
  | { readonly type: "WEBCONTENTS_UNLOAD_ACK"; readonly attempt: number; readonly webContentsId: number; readonly vetoed: boolean; readonly monotonicNowMs: number }
  | { readonly type: "BEFOREUNLOAD_TIMEOUT" | "QUIT_FLUSH_FAILED"; readonly attempt: number; readonly monotonicNowMs: number }
  | { readonly type: "QUIT_AGENT_CLEANUP"; readonly attempt: number; readonly settled: boolean; readonly monotonicNowMs: number }
  | { readonly type: "QUIT_STAGE_COMPLETE"; readonly attempt: number; readonly stage: "flush-drafts" | "drain-io" | "stop-processes"; readonly monotonicNowMs: number }
  | { readonly type: "OUTBOX_EVENT"; readonly outboxId: string; readonly event: OutboxTransition; readonly monotonicNowMs: number }
  | { readonly type: "POWER_RESUMED"; readonly sleepDurationMs: number; readonly clockSkewMs: number; readonly monotonicNowMs: number }
  | { readonly type: "UPDATE_FEED_SEEN"; readonly version: string; readonly listedInReleasesJson: boolean; readonly arm64MigrationEnabled: boolean; readonly monotonicNowMs: number };

export type KernelEffect =
  | { readonly type: "ENTER_SAFE_MODE"; readonly ordering: "serial" }
  | { readonly type: "CLEAR_BOOT_SENTINEL"; readonly ordering: "serial" }
  | { readonly type: "FLUSH_SQLITE"; readonly attempt: number | null; readonly accountId: string | null; readonly budgetMs: number; readonly ordering: "serial" }
  | { readonly type: "REVOKE_ACCOUNT_SCOPE"; readonly accountId: string; readonly ordering: "serial" }
  | { readonly type: "CLEAR_SESSION_PARTITIONS"; readonly ordering: "serial" }
  | { readonly type: "HYDRATE_ACCOUNT"; readonly hydrationId: number; readonly accountId: string; readonly ordering: "serial" }
  | { readonly type: "ROUTE_DEEPLINK"; readonly url: string; readonly ordering: "concurrent" }
  | { readonly type: "ASK_WEBCONTENTS_BEFOREUNLOAD"; readonly attempt: number; readonly webContentsIds: readonly number[]; readonly timeoutMs: number; readonly ordering: "concurrent" }
  | { readonly type: "TIGHTEN_QUIT_DEADLINE"; readonly attempt: number; readonly phase: "FlushDrafts" | "DrainIo" | "StopProcesses"; readonly deadlineMs: number; readonly ordering: "concurrent" }
  | { readonly type: "DRAIN_IO"; readonly attempt: number; readonly budgetMs: number; readonly ordering: "serial" }
  | { readonly type: "STOP_PROCESSES"; readonly attempt: number; readonly budgetMs: number; readonly ordering: "serial" }
  | { readonly type: "QUIT_AND_INSTALL"; readonly attempt: number; readonly installUpdate: boolean; readonly ordering: "serial" }
  | { readonly type: "PERSIST_OUTBOX"; readonly expectedRowVersion: number; readonly outboxId: string; readonly entry: OutboxEntry; readonly ordering: "serial" }
  | { readonly type: "RECONCILE_AFTER_WAKE"; readonly refreshPolicy: boolean; readonly resetStaleUploads: boolean; readonly ordering: "concurrent" }
  | { readonly type: "REFRESH_RELEASES_ENVELOPE"; readonly pendingVersion: string; readonly ordering: "concurrent" };

export type SliceResult<TSlice> = readonly [TSlice, readonly KernelEffect[]];

export function assertNever(value: never): never {
  throw new Error(`Unhandled discriminated union member: ${JSON.stringify(value)}`);
}

export function createInitialKernelState(options?: {
  readonly shellVersion?: string;
  readonly gpuFingerprintHash?: string;
  readonly currentArch?: "arm64" | "x64";
  readonly runningUnderArm64Translation?: boolean;
}): KernelState {
  const currentArch = options?.currentArch ?? "arm64";
  const runningUnderArm64Translation = options?.runningUnderArm64Translation ?? false;
  return {
    boot: {
      shellVersion: options?.shellVersion ?? "1.0.0",
      gpuFingerprintHash: options?.gpuFingerprintHash ?? "gpu_init",
      consecutiveBootCrashes: 0,
      safeModeActive: false,
      guiReady: false,
    },
    session: {
      phase: "SignedOut",
      hydrationId: 0,
      activeAccountId: null,
      pendingAccountId: null,
      deferredDeepLinks: [],
      flushedDraftRevisions: {},
    },
    quit: {
      attempt: 0,
      consentDeadlineMs: null,
      osDeadlineMs: null,
      phase: "Idle",
      reason: null,
      pendingWebContentsIds: [],
      vetoedByWebContentsId: null,
      pendingUpdateInstall: false,
    },
    outbox: {
      entries: {},
    },
    updater: {
      currentArch,
      runningUnderArm64Translation,
      arm64MigrationEnabled: false,
      effectiveArch: currentArch,
      crossArchDeltaAllowed: true,
      manifestPendingVersion: null,
    },
    lastMonotonicMs: 0,
    deferredCompletion: null,
    terminatedOutbox: null,
    clockSkewDetected: false,
  };
}
