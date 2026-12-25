import { dispatchKernel } from "../reducer/coordinate-kernel.js";
import {
  createInitialKernelState,
  type KernelEffect,
  type KernelInput as LiveInput,
  type KernelState,
  type OutboxTransition,
} from "../reducer/types.js";
import { assertKernelInvariants } from "./invariants.js";

// Generate a read result, then tag it with the simulated request at dispatch.
type Hydration = Extract<LiveInput, { type: "SESSION_HYDRATED" }>;
type KernelInput = Exclude<LiveInput, Hydration> | Omit<Hydration, "hydrationId">;

/**
 * Deterministic SplitMix64 PRNG (zero Math.random, 100% reproducible by bigint seed).
 */
export class SeededPrng {
  private state: bigint;
  public readonly scenario: number;

  public constructor(seed: bigint | number) {
    this.state = BigInt.asUintN(64, BigInt(seed));
    this.scenario = Number(this.state % 12n);
  }

  public nextUint32(): number {
    this.state = BigInt.asUintN(64, this.state + 0x9e3779b97f4a7c15n);
    let z = this.state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    z = z ^ (z >> 31n);
    return Number(z & 0xffffffffn);
  }

  public nextInt(maxExclusive: number): number {
    return this.nextUint32() % maxExclusive;
  }

  public nextBool(): boolean {
    return (this.nextUint32() & 1) === 1;
  }
}

const ACCOUNTS = ["acc_1", "acc_2"] as const;
const OUTBOX_IDS = ["ob_1", "ob_2"] as const;
const DEEPLINKS = ["od://studio/project/p_1", "od://auth/callback?state=s1", "openmotion://open/m_1"] as const;

function progressOutbox(
  prng: SeededPrng, state: Readonly<KernelState>, outboxId: string, monotonicNowMs: number,
): KernelInput | undefined {
  const accountId = state.session.activeAccountId;
  if (!accountId) {
    const targetAccountId = state.session.pendingAccountId ?? ACCOUNTS[prng.nextInt(2)]!;
    const hydrated = { type: "SESSION_HYDRATED", outbox: [], accountId: targetAccountId, monotonicNowMs } as const;
    return state.session.phase === "Hydrating"
      ? hydrated
      : { type: "ACCOUNT_SWITCH", targetAccountId, monotonicNowMs };
  }
  const current = state.outbox.entries[outboxId];
  const phase = current?.phase;
  const uploadId = current?.uploadId ?? "";
  const bindRequestId = current?.bindRequestId ?? "";
  let event: OutboxTransition & { accountId: string; uploadId?: string; bindRequestId?: string };
  switch (phase) {
    case undefined:
      event = { accountId, kind: "START", bindRequestId: `req_${prng.nextUint32()}`, expectedRevision: "rev_1" };
      break;
    case "EXECUTING":
      event = prng.scenario === 2 || prng.nextInt(5) === 0
        ? { accountId, kind: "SIMULATED_KILL_9" } : { accountId, kind: "VERIFIED_ON_DISK" };
      break;
    case "INTERRUPTED_RETRYABLE": event = { accountId, kind: "VERIFIED_ON_DISK" }; break;
    case "VERIFIED_ON_DISK": event = { accountId, kind: "UPLOAD_INIT", uploadId: `upl_${prng.nextUint32()}` }; break;
    case "UPLOADING": event = { accountId, kind: "UPLOAD_COMMIT_STARTED", uploadId }; break;
    case "COMMITTING": event = { accountId, kind: "UPLOAD_COMMIT_202", uploadId }; break;
    case "FINALIZING": event = { accountId, kind: "FINALIZED", uploadId }; break;
    case "BINDING": event = prng.nextBool() ? { accountId, kind: "BIND_409_CONFLICT", bindRequestId } : { accountId, kind: "BIND_OK", bindRequestId }; break;
    default: return;
  }
  return { type: "OUTBOX_EVENT", outboxId, event, monotonicNowMs };
}

// Interleave unrelated activity with an upload or a pending shutdown.
function interference(prng: SeededPrng, attempt: number, monotonicNowMs: number): KernelInput {
  switch (prng.nextInt(4)) {
    case 0: return { type: "NETWORK_STATUS", online: prng.nextBool(), monotonicNowMs };
    case 1: return { type: "POWER_RESUMED", sleepDurationMs: 30_000, clockSkewMs: 0, monotonicNowMs };
    case 2: return { type: "WEBCONTENTS_UNLOAD_ACK", attempt: attempt - 1,
      webContentsId: 101, vetoed: prng.nextBool(), monotonicNowMs };
    default: return { type: "QUIT_STAGE_COMPLETE", attempt: attempt - 1, stage: "flush-drafts", monotonicNowMs };
  }
}

function guidedInput(
  prng: SeededPrng, state: Readonly<KernelState>, step: number, monotonicNowMs: number,
): KernelInput | undefined {
  const { scenario } = prng;
  const { attempt, phase, pendingWebContentsIds } = state.quit;
  if (scenario >= 6) return;
  if (scenario < 3) {
    if (prng.nextInt(3) === 0) return interference(prng, attempt, monotonicNowMs);
    return progressOutbox(prng, state, OUTBOX_IDS[scenario % 2]!, monotonicNowMs);
  }
  if (step === 0) {
    return { type: "QUIT_REQUESTED", reason: "auto-update",
      webContentsIds: prng.nextBool() ? [101, 102] : [101, 102, 103], monotonicNowMs };
  }
  if (attempt !== 1 || phase === "Idle") return;
  if (scenario === 3 && phase === "BeforeUnload") {
    return monotonicNowMs >= (state.quit.consentDeadlineMs ?? Infinity)
      ? { type: "BEFOREUNLOAD_TIMEOUT", attempt, monotonicNowMs }
      : interference(prng, attempt, monotonicNowMs);
  }
  if (phase === "BeforeUnload") {
    if (prng.nextBool()) return interference(prng, attempt, monotonicNowMs);
    return { type: "WEBCONTENTS_UNLOAD_ACK", attempt, vetoed: false, monotonicNowMs,
      webContentsId: pendingWebContentsIds[prng.nextInt(pendingWebContentsIds.length)]! };
  }
  if (phase === "FlushDrafts") {
    if (scenario === 4) return { type: "QUIT_FLUSH_FAILED", attempt, monotonicNowMs };
    return { type: "QUIT_STAGE_COMPLETE", attempt, stage: "flush-drafts", monotonicNowMs };
  }
  if (phase === "DrainIo") return { type: "QUIT_STAGE_COMPLETE", attempt, stage: "drain-io", monotonicNowMs };
  if (phase === "StopProcesses") {
    if (prng.nextBool()) return { type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [101], monotonicNowMs };
    return { type: "QUIT_STAGE_COMPLETE", attempt, stage: "stop-processes", monotonicNowMs };
  }
}

export function generateAdversarialInput(
  prng: SeededPrng, state: Readonly<KernelState>, step: number, monotonicNowMs: number,
): LiveInput {
  const input = sampleInput(prng, state, step, monotonicNowMs);
  return input.type === "SESSION_HYDRATED" ? { ...input, hydrationId: state.session.hydrationId } : input;
}

function sampleInput(
  prng: SeededPrng,
  state: Readonly<KernelState>,
  step: number,
  monotonicNowMs: number,
): KernelInput {
  if (state.quit.phase === "StopProcesses" && prng.nextBool()) {
    return {
      type: "QUIT_AGENT_CLEANUP", attempt: state.quit.attempt - (prng.nextInt(5) === 0 ? 1 : 0),
      settled: prng.nextBool(), monotonicNowMs,
    };
  }
  const guided = guidedInput(prng, state, step, monotonicNowMs);
  if (guided) return guided;
  // No scenario prefix on these seeds. Sample both valid next edges and arbitrary events.
  if (prng.scenario >= 6 && prng.nextInt(10) < 5) {
    const progress = progressOutbox(prng, state, "ob_1", monotonicNowMs);
    if (progress) return progress;
  }
  if (state.quit.phase === "FlushDrafts" && prng.nextInt(8) === 0) {
    return { type: "QUIT_FLUSH_FAILED", attempt: state.quit.attempt, monotonicNowMs };
  }
  if (state.quit.phase === "BeforeUnload" && monotonicNowMs >= (state.quit.consentDeadlineMs ?? Infinity)) {
    return { type: "BEFOREUNLOAD_TIMEOUT", attempt: state.quit.attempt, monotonicNowMs };
  }
  const roll = prng.nextInt(16);
  const acc = ACCOUNTS[prng.nextInt(ACCOUNTS.length)]!;
  const outboxId = OUTBOX_IDS[prng.nextInt(OUTBOX_IDS.length)]!;

  switch (roll) {
    case 0:
      return {
        type: "BOOT_PRE_READY",
        shellVersion: prng.nextBool() ? "1.0.0" : "1.0.1",
        gpuFingerprintHash: prng.nextBool() ? "gpu_a" : "gpu_b",
        crashCountOnDisk: prng.nextInt(4),
        monotonicNowMs,
      };
    case 1:
      return {
        type: "BOOT_CRASH_BEFORE_GUI",
        monotonicNowMs,
      };
    case 2:
      return {
        type: "BOOT_GUI_HEALTHY",
        headless: prng.nextBool(),
        monotonicNowMs,
      };
    case 3:
      return {
        type: "ACCOUNT_SWITCH",
        targetAccountId: prng.nextInt(3) === 0 ? null : acc,
        monotonicNowMs,
      };
    case 4:
      return {
        type: "SESSION_DRAIN_COMPLETE",
        monotonicNowMs,
      };
    case 5:
      return {
        type: "SESSION_HYDRATED",
        accountId: prng.nextBool() ? (state.session.pendingAccountId ?? acc) : acc,
        outbox: [],
        monotonicNowMs,
      };
    case 6:
      return {
        type: "DEEPLINK",
        url: DEEPLINKS[prng.nextInt(DEEPLINKS.length)]!,
        source: prng.nextBool() ? "cold" : "second-instance",
        monotonicNowMs,
      };
    case 7:
      return {
        type: "DRAFT_FLUSHED",
        accountId: state.session.activeAccountId ?? acc,
        draftId: `draft_${String(prng.nextInt(2))}`,
        revision: step + 1,
        monotonicNowMs,
      };
    case 8:
      return {
        type: "NETWORK_STATUS",
        online: prng.nextBool(),
        monotonicNowMs,
      };
    case 9:
      return {
        type: "QUIT_REQUESTED",
        reason: prng.nextInt(3) === 0 ? "auto-update" : prng.nextBool() ? "user-quit" : "os-session-end",
        webContentsIds: [101, 102],
        monotonicNowMs,
      };
    case 10:
      return {
        type: "WEBCONTENTS_UNLOAD_ACK",
        attempt: state.quit.attempt - (prng.nextInt(5) === 0 ? 1 : 0),
        webContentsId: prng.nextBool() ? 101 : 102,
        vetoed: prng.nextBool(),
        monotonicNowMs,
      };
    case 11: {
      const stages = ["flush-drafts", "drain-io", "stop-processes"] as const;
      return {
        type: "QUIT_STAGE_COMPLETE",
        attempt: state.quit.attempt - (prng.nextInt(5) === 0 ? 1 : 0),
        stage: stages[prng.nextInt(stages.length)]!,
        monotonicNowMs,
      };
    }
    case 12:
    case 13: {
      const existing = state.outbox.entries[outboxId];
      if (existing === undefined) {
        return {
          type: "OUTBOX_EVENT",
          outboxId,
          event: {
            kind: "START",
            accountId: prng.nextBool() ? (state.session.activeAccountId ?? acc) : acc,
            bindRequestId: `req_${String(step)}`,
            expectedRevision: "rev_1",
          },
          monotonicNowMs,
        };
      }
      const evRoll = prng.nextInt(8);
      const uploadId = existing.uploadId ?? "";
      const bindRequestId = existing.bindRequestId;
      const events = [
        { kind: "VERIFIED_ON_DISK" as const },
        { kind: "UPLOAD_INIT" as const, uploadId: `upl_${String(step)}` },
        { kind: "UPLOAD_COMMIT_202" as const, uploadId },
        { kind: "FINALIZED" as const, uploadId },
        { kind: "BIND_409_CONFLICT" as const, bindRequestId },
        { kind: "USER_REBIND" as const, nextBindRequestId: `rebind_${step}`, nextRevision: `rev_${String(step + 2)}` },
        { kind: "SIMULATED_KILL_9" as const },
        { kind: "UPLOAD_COMMIT_STARTED" as const, uploadId },
      ] as const;
      return {
        type: "OUTBOX_EVENT",
        outboxId,
        event: {
          accountId: prng.nextBool() ? existing.accountId : acc,
          ...(evRoll === 4 && prng.nextBool() ? { kind: "BIND_OK" as const, bindRequestId } : events[evRoll]!),
        },
        monotonicNowMs,
      };
    }
    case 14:
      return {
        type: "POWER_RESUMED",
        sleepDurationMs: prng.nextBool() ? 864_000_000 : 3_000,
        clockSkewMs: prng.nextBool() ? 600_000 : 1_000,
        monotonicNowMs,
      };
    default:
      return {
        type: "UPDATE_FEED_SEEN",
        version: "1.0.2",
        listedInReleasesJson: prng.nextBool(),
        arm64MigrationEnabled: prng.nextBool(),
        monotonicNowMs,
      };
  }
}

export interface DstRunSummary {
  readonly distinctPaths: Readonly<Record<string, number>>;
  readonly randomPaths: Readonly<Record<string, number>>;
  readonly seedsReaching: Readonly<Record<string, number>>;
  readonly seedsRun: number;
  readonly totalTransitions: number;
  readonly totalEffects: number;
  readonly durationMs: number;
}

export function runSeededDst(
  seedCount: number,
  stepsPerSeed = 24,
  startSeed = 1,
): DstRunSummary {
  const startedAt = performance.now();
  const seedsReaching: Record<string, number> = {};
  const paths = new Map<string, Set<string>>();
  const randomPaths = new Map<string, Set<string>>();
  const counts = (map: Map<string, Set<string>>) =>
    Object.fromEntries([...map].map(([key, values]) => [key, values.size]));
  let totalTransitions = 0;
  let totalEffects = 0;

  for (let i = 0; i < seedCount; i += 1) {
    const reached = new Set<string>();
    const path: string[] = [];
    const seed = startSeed + i;
    const prng = new SeededPrng(seed);
    function record(key: string): void {
      if (reached.has(key)) return;
      reached.add(key);
      // The first arrival counts once. Ignore clocks, generated IDs and payloads.
      const prefix = path.join("/");
      for (const map of prng.scenario >= 6 ? [paths, randomPaths] : [paths]) {
        if (!map.has(key)) map.set(key, new Set());
        map.get(key)!.add(prefix);
      }
    }
    let state: Readonly<KernelState> = createInitialKernelState({
      currentArch: prng.nextBool() ? "arm64" : "x64",
      runningUnderArm64Translation: prng.nextBool(),
    });
    let monotonicNowMs = 1_000;

    for (let step = 0; step < stepsPerSeed; step += 1) {
      monotonicNowMs += 50 + prng.nextInt(500);
      const input = generateAdversarialInput(prng, state, step, monotonicNowMs);
      const [nextState, effects]: readonly [Readonly<KernelState>, readonly KernelEffect[]] =
        dispatchKernel(state, input, assertKernelInvariants);
      path.push(input.type === "OUTBOX_EVENT" ? input.event.kind :
        input.type === "QUIT_STAGE_COMPLETE" ? input.stage : input.type);
      if (input.type === "QUIT_AGENT_CLEANUP" && state.quit.pendingUpdateInstall &&
          input.attempt === state.quit.attempt) record(input.settled ? "AGENT_SETTLED" : "AGENT_TIMEOUT");
      reached.add(nextState.quit.phase);
      reached.add(nextState.session.phase);
      for (const entry of Object.values(nextState.outbox.entries)) record(entry.phase);
      if ((input.type === "BEFOREUNLOAD_TIMEOUT" && state.quit.phase === "BeforeUnload") ||
          (input.type === "QUIT_FLUSH_FAILED" && state.quit.phase === "FlushDrafts")) {
        if (nextState.quit.phase === "Idle") record(input.type);
      }
      state = nextState;
      totalTransitions += 1;
      totalEffects += effects.length;
    }
    for (const key of reached) seedsReaching[key] = (seedsReaching[key] ?? 0) + 1;
  }

  return {
    distinctPaths: counts(paths),
    randomPaths: counts(randomPaths),
    seedsReaching,
    seedsRun: seedCount,
    totalTransitions,
    totalEffects,
    durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}
