export {
  ViewRateLimiter,
  authorizeCapabilityCall,
  getCurrentIncidentId,
  isPrivilegedDocumentAllowed,
  runWithTraceContext,
} from "./auth/authorize.js";
export type {
  AuthorizeResult,
  AuthorizedCall,
  IncidentId,
  PolicyAdmissionInput,
  RawInvocationEnvelope,
  TraceContext,
} from "./auth/authorize.js";

export { evaluatePolicyCore } from "./policy/evaluate-policy.js";
export type {
  ConfigEnvelopePayload,
  PolicyEvaluationInput,
  PolicySnapshot,
  ReleasesEnvelopePayload,
  TightenOnlyMdmOverrides,
} from "./policy/evaluate-policy.js";

export { DisposableScope } from "./scope/disposable-scope.js";
export type { DisposableResource, ScopeKind } from "./scope/disposable-scope.js";

export { coordinateKernel } from "./reducer/coordinate-kernel.js";
export { reduceBootSlice } from "./reducer/boot.js";
export { reduceOutboxSlice } from "./reducer/outbox.js";
export { reduceQuitSlice } from "./reducer/quit.js";
export { reduceSessionSlice } from "./reducer/session.js";
export { reduceUpdaterSlice } from "./reducer/updater.js";
export { assertNever, createInitialKernelState } from "./reducer/types.js";
export type {
  BootState,
  CohortWindowStats,
  EffectOrdering,
  KernelEffect,
  KernelInput,
  KernelState,
  OutboxEntry,
  OutboxPhase,
  OutboxState,
  OutboxTransition,
  QuitPhase,
  QuitState,
  SessionPhase,
  SessionState,
  ShutdownReason,
  SliceResult,
  UpdaterState,
} from "./reducer/types.js";

export { assertKernelInvariants, checkKernelInvariants } from "./dst/invariants.js";
export type { InvariantViolation } from "./dst/invariants.js";
export { SeededPrng, generateAdversarialInput, runSeededDst } from "./dst/seeded-dst.js";
export type { DstRunSummary } from "./dst/seeded-dst.js";
export { replaySymbolicTrace } from "./dst/trace-runner.js";
export type { SymbolicTraceFixture, TraceReplayResult } from "./dst/trace-runner.js";
