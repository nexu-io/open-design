import { coordinateKernel } from "../reducer/coordinate-kernel.js";
import {
  createInitialKernelState,
  type KernelEffect,
  type KernelInput,
  type KernelState,
} from "../reducer/types.js";
import { assertKernelInvariants } from "./invariants.js";
import { SeededPrng, generateAdversarialInput } from "./seeded-dst.js";

export interface SymbolicTraceFixture {
  readonly schemaVersion: 1;
  readonly incidentId: string;
  readonly description: string;
  readonly initialOptions?: {
    readonly shellVersion?: string;
    readonly gpuFingerprintHash?: string;
    readonly currentArch?: "arm64" | "x64";
    readonly runningUnderArm64Translation?: boolean;
  };
  readonly inputs: readonly KernelInput[];
}

export interface TraceReplayResult {
  readonly incidentId: string;
  readonly prefixSteps: number;
  readonly suffixFuzzSeeds: number;
  readonly finalPrefixState: Readonly<KernelState>;
  readonly prefixEffects: readonly KernelEffect[];
}

/**
 * Deterministic replay for anonymized symbolic topology trace fixtures
 * (`dst/regressions/incident-<id>.trace.json`), with optional suffix PRNG fuzzing.
 */
export function replaySymbolicTrace(
  fixture: SymbolicTraceFixture,
  suffixFuzzSeeds = 100,
  suffixStepsPerSeed = 12,
): TraceReplayResult {
  // Schema-v1 fixtures predate hydration IDs. An untagged read can represent
  // the first load only. Never retag a duplicate with the current generation.
  fixture = { ...fixture, inputs: fixture.inputs.map(input =>
    input.type === "SESSION_HYDRATED" && input.hydrationId === undefined
      ? { ...input, hydrationId: 1 } : input) };
  let state: Readonly<KernelState> = createInitialKernelState(fixture.initialOptions);
  const prefixEffects: KernelEffect[] = [];

  for (const input of fixture.inputs) {
    const [nextState, effects] = coordinateKernel(state, input);
    assertKernelInvariants(state, input, nextState, effects);
    state = nextState;
    prefixEffects.push(...effects);
  }

  const finalPrefixState = state;

  for (let seed = 1; seed <= suffixFuzzSeeds; seed += 1) {
    const prng = new SeededPrng(seed * 31_337);
    let fuzzState = finalPrefixState;
    let monotonicNowMs = finalPrefixState.lastMonotonicMs + 100;

    for (let step = 0; step < suffixStepsPerSeed; step += 1) {
      monotonicNowMs += 100 + prng.nextInt(400);
      const input = generateAdversarialInput(prng, fuzzState, step, monotonicNowMs);
      const [nextState, effects] = coordinateKernel(fuzzState, input);
      assertKernelInvariants(fuzzState, input, nextState, effects);
      fuzzState = nextState;
    }
  }

  return {
    incidentId: fixture.incidentId,
    prefixSteps: fixture.inputs.length,
    suffixFuzzSeeds,
    finalPrefixState,
    prefixEffects,
  };
}
