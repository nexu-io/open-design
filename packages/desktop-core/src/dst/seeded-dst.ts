import { coordinateKernel } from "../reducer/coordinate-kernel.js";
import {
  createInitialKernelState,
  type KernelEffect,
  type KernelInput,
  type KernelState,
  type OutboxTransition,
} from "../reducer/types.js";
import { assertKernelInvariants } from "./invariants.js";

/**
 * Deterministic SplitMix64 PRNG (zero Math.random, 100% reproducible by bigint seed).
 */
export class SeededPrng {
  private state: bigint;
  public readonly scenario: number;
  public timeoutAtMs: number = Infinity;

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

// Half the seeds retain unrestricted fuzzing. The others build a reachable
// prefix before returning to adversarial traffic, including stale callbacks.
function guidedInput(
  prng: SeededPrng, state: Readonly<KernelState>, step: number, monotonicNowMs: number,
): KernelInput | undefined {
  const scenario = prng.scenario;
  if (scenario >= 6) return;
  if (scenario < 3) {
    const accountId = ACCOUNTS[scenario % 2]!;
    if (step === 0) return { type: "ACCOUNT_SWITCH", targetAccountId: accountId, monotonicNowMs };
    if (step === 1) return { type: "SESSION_HYDRATED", monotonicNowMs };
    const outboxId = OUTBOX_IDS[scenario % 2]!;
    const phase = state.outbox.entries[outboxId]?.phase;
    let event: OutboxTransition;
    switch (phase) {
      case undefined:
        event = { kind: "START", accountId, bindRequestId: "req_seed", expectedRevision: "rev_1" };
        break;
      case "EXECUTING":
        event = scenario === 2 ? { kind: "SIMULATED_KILL_9" } : { kind: "VERIFIED_ON_DISK" };
        break;
      case "INTERRUPTED_RETRYABLE": event = { kind: "VERIFIED_ON_DISK" }; break;
      case "VERIFIED_ON_DISK": event = { kind: "UPLOAD_INIT", uploadId: `upl_${prng.nextUint32()}` }; break;
      case "UPLOADING": event = { kind: "UPLOAD_COMMIT_STARTED" }; break;
      case "COMMITTING": event = { kind: "UPLOAD_COMMIT_202" }; break;
      case "FINALIZING": event = { kind: "FINALIZED" }; break;
      case "BINDING": event = scenario === 1 ? { kind: "BIND_409_CONFLICT" } : { kind: "BIND_OK" }; break;
      default: return;
    }
    return { type: "OUTBOX_EVENT", outboxId, event, monotonicNowMs };
  }

  const attempt = state.quit.attempt;
  if (scenario === 3 && step > 0) {
    if (attempt !== 1 || state.quit.phase !== "BeforeUnload") return;
    if (step === 1) prng.timeoutAtMs = state.lastMonotonicMs + 5_000;
    return monotonicNowMs >= prng.timeoutAtMs
      ? { type: "BEFOREUNLOAD_TIMEOUT", attempt, monotonicNowMs }
      : { type: "NETWORK_STATUS", online: prng.nextBool(), monotonicNowMs };
  }
  switch (step) {
    case 0: return { type: "QUIT_REQUESTED", reason: "auto-update", webContentsIds: [101], monotonicNowMs };
    case 1:
      return { type: "WEBCONTENTS_UNLOAD_ACK", attempt, webContentsId: 101, vetoed: false, monotonicNowMs };
    case 2:
      if (scenario === 4) return { type: "QUIT_FLUSH_FAILED", attempt, monotonicNowMs };
      break;
  }
  if (scenario !== 5) return;
  switch (step) {
    case 2: return { type: "QUIT_STAGE_COMPLETE", attempt, stage: "flush-drafts", monotonicNowMs };
    case 3: return { type: "QUIT_STAGE_COMPLETE", attempt, stage: "drain-io", monotonicNowMs };
    case 4: return { type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [101], monotonicNowMs };
    case 5: return { type: "WEBCONTENTS_UNLOAD_ACK", attempt, webContentsId: 101, vetoed: true, monotonicNowMs };
    case 6: return { type: "QUIT_STAGE_COMPLETE", attempt, stage: "stop-processes", monotonicNowMs };
  }
}

export function generateAdversarialInput(
  prng: SeededPrng,
  state: Readonly<KernelState>,
  step: number,
  monotonicNowMs: number,
): KernelInput {
  const guided = guidedInput(prng, state, step, monotonicNowMs);
  if (guided) return guided;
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
      const evRoll = prng.nextInt(7);
      const events = [
        { kind: "VERIFIED_ON_DISK" as const },
        { kind: "UPLOAD_INIT" as const, uploadId: `upl_${String(step)}` },
        { kind: "UPLOAD_COMMIT_202" as const },
        { kind: "FINALIZED" as const },
        { kind: "BIND_409_CONFLICT" as const },
        { kind: "USER_REBIND" as const, nextRevision: `rev_${String(step + 2)}` },
        { kind: "SIMULATED_KILL_9" as const },
      ] as const;
      return {
        type: "OUTBOX_EVENT",
        outboxId,
        event: evRoll === 4 && prng.nextBool() ? { kind: "BIND_OK" } : events[evRoll]!,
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
  let totalTransitions = 0;
  let totalEffects = 0;

  for (let i = 0; i < seedCount; i += 1) {
    const reached = new Set<string>();
    const seed = startSeed + i;
    const prng = new SeededPrng(seed);
    let state: Readonly<KernelState> = createInitialKernelState({
      currentArch: prng.nextBool() ? "arm64" : "x64",
      runningUnderArm64Translation: prng.nextBool(),
    });
    let monotonicNowMs = 1_000;

    for (let step = 0; step < stepsPerSeed; step += 1) {
      monotonicNowMs += 50 + prng.nextInt(500);
      const input = generateAdversarialInput(prng, state, step, monotonicNowMs);
      const [nextState, effects]: readonly [Readonly<KernelState>, readonly KernelEffect[]] =
        coordinateKernel(state, input);
      assertKernelInvariants(state, input, nextState, effects);
      reached.add(nextState.quit.phase);
      reached.add(nextState.session.phase);
      for (const entry of Object.values(nextState.outbox.entries)) reached.add(entry.phase);
      if ((input.type === "BEFOREUNLOAD_TIMEOUT" && state.quit.phase === "BeforeUnload") ||
          (input.type === "QUIT_FLUSH_FAILED" && state.quit.phase === "FlushDrafts")) {
        if (nextState.quit.phase === "Idle") reached.add(input.type);
      }
      state = nextState;
      totalTransitions += 1;
      totalEffects += effects.length;
    }
    for (const key of reached) seedsReaching[key] = (seedsReaching[key] ?? 0) + 1;
  }

  return {
    seedsReaching,
    seedsRun: seedCount,
    totalTransitions,
    totalEffects,
    durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}
