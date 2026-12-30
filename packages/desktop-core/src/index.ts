export { storageFailure, startupFailure, type StorageFailure } from "./policy/storage-errors.js";
export { downloadName, WINDOWS_RESERVED_DEVICE_RE } from "./policy/download-name.js";
export { studioFailure, type StudioCause } from "./policy/studio-failure.js";
export { isJobDocumentInScope } from "./policy/job-document.js";
export {
  ViewRateLimiter,
  authorizeCapabilityCall,
  consumeAuthorizedCall,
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

export {
  canonicalizeJson,
  evaluatePolicyCore,
  signPolicyEnvelope,
  verifySignedEnvelope,
} from "./policy/evaluate-policy.js";
export type {
  ConfigEnvelopePayload,
  PolicyEvaluationInput,
  PolicySnapshot,
  PolicyTrustAnchors,
  ReleasesEnvelopePayload,
  RootKeyId,
  RootTakeoverPayload,
  SignedPolicyEnvelope,
  TightenOnlyMdmOverrides,
} from "./policy/evaluate-policy.js";

export { DisposableScope } from "./scope/disposable-scope.js";
export type { DisposableResource, ScopeKind } from "./scope/disposable-scope.js";
export { HANDLE_OPS, ScopedHandleTable } from "./scope/handle-table.js";
export type {
  CoreScopedHandle,
  HandleOpFlag,
  HandleResolveResult,
  IssueCoreHandleParams,
  ScopedHandleBinding,
} from "./scope/handle-table.js";

export { dispatchKernel } from "./reducer/coordinate-kernel.js";
export { reduceBootSlice } from "./reducer/boot.js";
export { reduceOutboxSlice } from "./reducer/outbox.js";
export { reduceQuitSlice, windowCloseAction } from "./reducer/quit.js";
export { reduceSessionSlice } from "./reducer/session.js";
export { updateOutcome, needsPreviewWarning, canRestartForUpdate, canUpdateInPlace, reduceUpdaterSlice } from "./reducer/updater.js";
export { assertNever, createInitialKernelState } from "./reducer/types.js";
export type {
  BootState,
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
export * from "./policy/update-v2.js";

export {
  hourlyWait, stageResult, updateFacts, type UpdateFact, type UpdateResult,
  advanceHealth, type WindowFact, type LaunchPhase, type StabilityOutcome,
  admitFault, dailyFaultLimit, dailyResultLimit, healthBudget, healthDayMs, healthFaults, nextHealthRequest, processFault, retryHealth, terminalHealth,
  type HealthBudget, type HealthFault,
} from "./health.js";
export { draftAnswer, unchangedDraft, unchangedEditor, type DraftAnswer } from "./leave.js";
export {
  earlyJobResponseMs, jobProofReady, jobReportRetryable, recentJobResponses, reduceJobProof,
  type JobObservation, type JobProof, type JobResponseRef,
} from "./policy/job-reports.js";

export {
  createInitialLocalAgentTurnState,
  reduceLocalAgentEvent,
  requestLocalAgentAbort,
  shouldAbortLocalAgentOnSessionChange,
} from "./local-agent/state.js";
export type { LocalAgentTurnPhase, LocalAgentTurnState } from "./local-agent/state.js";
export { resolveMediaRoute } from "./local-agent/media-routing.js";
export type {
  ConfiguredMediaSlot,
  ConfiguredTextSlot,
  MediaRouteDecision,
  MediaRouteInput,
} from "./local-agent/media-routing.js";
