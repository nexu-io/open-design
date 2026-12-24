import { coordinateKernel } from "../reducer/coordinate-kernel.js";
import {
  createInitialKernelState,
  type KernelEffect,
  type KernelInput as LiveInput,
  type KernelState,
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

  public constructor(seed: bigint | number) {
    this.state = BigInt.asUintN(64, BigInt(seed));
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
        webContentsId: prng.nextBool() ? 101 : 102,
        vetoed: prng.nextBool(),
        monotonicNowMs,
      };
    case 11: {
      const stages = ["flush-drafts", "drain-io", "stop-processes"] as const;
      return {
        type: "QUIT_STAGE_COMPLETE",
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
  let totalTransitions = 0;
  let totalEffects = 0;

  for (let i = 0; i < seedCount; i += 1) {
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
      state = nextState;
      totalTransitions += 1;
      totalEffects += effects.length;
    }
  }

  return {
    seedsRun: seedCount,
    totalTransitions,
    totalEffects,
    durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}
