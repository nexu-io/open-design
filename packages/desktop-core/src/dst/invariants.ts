import type { KernelEffect, KernelInput, KernelState } from "../reducer/types.js";

export interface InvariantViolation {
  readonly code: string;
  readonly message: string;
}

// INV-2 correlates a callback before any request-specific oracle sees it.
function checkForeignProgress(
  prev: KernelState, input: KernelInput, next: KernelState, effects: readonly KernelEffect[],
  violations: InvariantViolation[],
): KernelInput | { type: "STALE_OUTBOX_CALLBACK"; monotonicNowMs: number } {
  if (input.type === "OUTBOX_EVENT") {
    const oldEntry = Object.hasOwn(prev.outbox.entries, input.outboxId)
      ? prev.outbox.entries[input.outboxId] : undefined;
    const event = input.event;
    const stale = event.accountId !== prev.session.activeAccountId ||
      (oldEntry && oldEntry.accountId !== event.accountId) ||
      ((event.kind === "BIND_OK" || event.kind === "BIND_409_CONFLICT") &&
        oldEntry && oldEntry.bindRequestId !== event.bindRequestId) ||
      ((event.kind === "UPLOAD_COMMIT_STARTED" || event.kind === "UPLOAD_COMMIT_202" ||
        event.kind === "FINALIZED") && oldEntry && oldEntry.uploadId !== event.uploadId);
    const blocked = stale || prev.session.phase === "Draining" ||
      (prev.boot.safeModeActive && event.kind !== "SIMULATED_KILL_9" && event.kind !== "BIND_409_CONFLICT");
    if (blocked && (next.outbox !== prev.outbox || effects.length > 0)) {
      violations.push({ code: "INV_2_FOREIGN_PROGRESS", message: "Blocked outbox callback changed state" });
    }
    // A rejected response is not a conflict on the current request. Keep checking
    // all global oracles and leave the original caller-owned input untouched.
    if (stale && event.kind === "BIND_409_CONFLICT" && next.outbox === prev.outbox && !effects.length) {
      return { type: "STALE_OUTBOX_CALLBACK", monotonicNowMs: input.monotonicNowMs };
    }
  }
  return input;
}

/**
 * CODEOWNERS-protected invariant oracle checked on EVERY transition of Seeded DST
 * and symbolic regression trace replay across all (a)-(i) cross-cutting collisions.
 */
export function checkKernelInvariants(
  prev: Readonly<KernelState>,
  received: KernelInput,
  next: Readonly<KernelState>,
  effects: readonly KernelEffect[],
): readonly InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const input = checkForeignProgress(prev, received, next, effects, violations);

  if ((input.type === "WEBCONTENTS_UNLOAD_ACK" || input.type === "QUIT_STAGE_COMPLETE" ||
       input.type === "BEFOREUNLOAD_TIMEOUT" || input.type === "QUIT_FLUSH_FAILED") &&
      input.attempt !== prev.quit.attempt) {
    if (next.quit !== prev.quit || effects.length > 0) {
      violations.push({ code: "INV_1_STALE_QUIT", message: "Stale callback changed shutdown" });
    }
  }

  // INV-1: Zero veto override — a webContents beforeunload veto MUST unconditionally abort quit & update install.
  if (
    prev.quit.phase === "BeforeUnload" &&
    input.type === "WEBCONTENTS_UNLOAD_ACK" &&
    input.attempt === prev.quit.attempt &&
    input.vetoed &&
    prev.quit.pendingWebContentsIds.includes(input.webContentsId)
  ) {
    if (next.quit.phase !== "Idle" || next.quit.pendingUpdateInstall) {
      violations.push({
        code: "INV_1_VETO_NOT_ABORTED",
        message: `Veto from webContents ${String(input.webContentsId)} did not abort quit/update`,
      });
    }
    if (effects.some((effect) => effect.type === "QUIT_AND_INSTALL")) {
      violations.push({
        code: "INV_1_VETO_EMITTED_QUIT",
        message: "QUIT_AND_INSTALL emitted despite beforeunload veto",
      });
    }
  }

  const now = Math.max(prev.lastMonotonicMs, input.monotonicNowMs);
  const tightening = input.type === "QUIT_REQUESTED" && input.reason === "os-session-end" &&
    prev.quit.osDeadlineMs === null && (prev.quit.phase === "FlushDrafts" ||
      prev.quit.phase === "DrainIo" || prev.quit.phase === "StopProcesses");
  if (tightening && (next.quit.osDeadlineMs !== now + 3_000 ||
      effects.length !== 1 || effects[0]?.type !== "TIGHTEN_QUIT_DEADLINE" ||
      effects[0].deadlineMs !== now + 1_000 || effects[0].phase !== prev.quit.phase ||
      effects[0].attempt !== prev.quit.attempt || effects[0].ordering !== "concurrent")) {
    violations.push({ code: "INV_1_OS_TAKEOVER", message: "OS takeover did not cap the in-flight stage" });
  }
  for (const effect of effects) {
    if (effect.type === "DRAIN_IO" || effect.type === "STOP_PROCESSES" ||
        effect.type === "ASK_WEBCONTENTS_BEFOREUNLOAD" || effect.type === "QUIT_AND_INSTALL" ||
        (effect.type === "FLUSH_SQLITE" && input.type !== "ACCOUNT_SWITCH")) {
      if (effect.attempt !== next.quit.attempt) {
        violations.push({ code: "INV_1_UNTAGGED_EFFECT", message: "Quit effect lacks the active attempt" });
      }
      if ("budgetMs" in effect && next.quit.osDeadlineMs !== null &&
          effect.budgetMs > Math.max(0, Math.min(1_000, next.quit.osDeadlineMs - now))) {
        violations.push({ code: "INV_1_OS_BUDGET", message: "Stage exceeds the OS shutdown deadline" });
      }
    }
  }

  if (input.type === "QUIT_REQUESTED" && prev.quit.phase !== "Idle" &&
      !(prev.quit.phase === "BeforeUnload" && input.reason === "os-session-end") &&
      (next.quit.phase !== prev.quit.phase || next.quit.reason !== prev.quit.reason ||
       next.quit.pendingUpdateInstall !== prev.quit.pendingUpdateInstall ||
       next.quit.attempt !== prev.quit.attempt || (!tightening &&
        (effects.length > 0 || next.quit.osDeadlineMs !== prev.quit.osDeadlineMs)))) {
    violations.push({
      code: "INV_1_QUIT_REENTERED",
      message: "Repeated quit changed the active shutdown or repeated its effects",
    });
  }
  if (prev.quit.phase === "StopProcesses" && input.type === "QUIT_STAGE_COMPLETE" &&
      input.attempt === prev.quit.attempt &&
      input.stage === "stop-processes" &&
      (next.quit.phase !== "Terminated" || effects.length !== 1 ||
       effects[0]?.type !== "QUIT_AND_INSTALL" || effects[0].installUpdate !== prev.quit.pendingUpdateInstall)) {
    violations.push({
      code: "INV_1_INSTALL_DECISION_LOST",
      message: "Final shutdown must honor the accepted install decision exactly once",
    });
  }

  if (((input.type === "BEFOREUNLOAD_TIMEOUT" && prev.quit.phase === "BeforeUnload") ||
       (input.type === "QUIT_FLUSH_FAILED" && prev.quit.phase === "FlushDrafts")) &&
      input.attempt === prev.quit.attempt &&
      (next.quit.phase !== "Idle" || next.quit.pendingUpdateInstall || effects.length > 0)) {
    violations.push({
      code: "INV_1_UNSAFE_QUIT",
      message: "Shutdown continued without consent or a successful flush",
    });
  }

  if ((prev.quit.phase === "FlushDrafts" || prev.quit.phase === "DrainIo" ||
       prev.quit.phase === "StopProcesses") &&
      (input.type === "ACCOUNT_SWITCH" || input.type === "DEEPLINK" ||
       input.type === "SESSION_DRAIN_COMPLETE" || input.type === "SESSION_HYDRATED" ||
       input.type === "POWER_RESUMED" || input.type === "UPDATE_FEED_SEEN" ||
       (input.type === "OUTBOX_EVENT" && input.event.kind === "START")) &&
      (effects.length > 0 || next.session !== prev.session || next.outbox !== prev.outbox ||
       next.updater !== prev.updater || next.clockSkewDetected !== prev.clockSkewDetected)) {
    violations.push({ code: "INV_1_WORK_DURING_QUIT", message: "New work started after quit consent" });
  }

  const starting = input.type === "QUIT_REQUESTED" && (prev.quit.phase === "Idle" ||
    (prev.quit.phase === "BeforeUnload" && input.reason === "os-session-end"));
  const cleanupVeto = input.type === "QUIT_AGENT_CLEANUP" && input.attempt === prev.quit.attempt &&
    prev.quit.phase === "StopProcesses" && input.settled !== true;
  if (input.type === "QUIT_AGENT_CLEANUP" && (effects.length !== 0 ||
      next.quit.phase !== prev.quit.phase || next.quit.attempt !== prev.quit.attempt ||
      (!cleanupVeto && next.quit !== prev.quit))) {
    violations.push({ code: "INV_1_INSTALL_INTENT", message: "Cleanup advanced or restarted shutdown" });
  }
  const cancelling = cleanupVeto || input.type === "WEBCONTENTS_UNLOAD_ACK" && input.attempt === prev.quit.attempt &&
    prev.quit.phase === "BeforeUnload" && prev.quit.pendingWebContentsIds.includes(input.webContentsId) &&
    input.vetoed || (input.type === "BEFOREUNLOAD_TIMEOUT" && prev.quit.phase === "BeforeUnload" ||
      input.type === "QUIT_FLUSH_FAILED" && prev.quit.phase === "FlushDrafts") &&
    input.attempt === prev.quit.attempt;
  const expectedInstall = starting ? input.reason === "auto-update" :
    !cancelling && prev.quit.pendingUpdateInstall;
  if (next.quit.pendingUpdateInstall !== expectedInstall ||
      effects.some((effect) => effect.type === "QUIT_AND_INSTALL" &&
        (effect.installUpdate !== expectedInstall || next.quit.phase !== "Terminated"))) {
    violations.push({ code: "INV_1_INSTALL_INTENT", message: "Installation intent changed during shutdown" });
  }

  // INV-2: Zero cross-account visibility & no new account-scoped work started during Draining.
  if (
    input.type === "OUTBOX_EVENT" &&
    input.event.kind === "START" &&
    (prev.session.phase === "Draining" || prev.session.activeAccountId !== input.event.accountId)
  ) {
    const started = next.outbox.entries[input.outboxId];
    const existed = prev.outbox.entries[input.outboxId];
    if (started !== existed) {
      violations.push({
        code: "INV_2_CROSS_ACCOUNT_OR_DRAINING_START",
        message: `Outbox ${input.outboxId} started for ${input.event.accountId} while session=${prev.session.phase}/${String(prev.session.activeAccountId)}`,
      });
    }
  }
  if (
    prev.session.phase === "Draining" &&
    effects.some((effect) => effect.type === "ROUTE_DEEPLINK")
  ) {
    violations.push({
      code: "INV_2_DEEPLINK_DURING_DRAINING",
      message: "ROUTE_DEEPLINK emitted while account session is Draining",
    });
  }

  if (Object.values(next.outbox.entries).some((entry) => entry.accountId !== next.session.activeAccountId)) {
    violations.push({ code: "INV_2_FOREIGN_ENTRY", message: "Inactive account outbox still loaded" });
  }
  if (input.type === "SESSION_HYDRATED" && input.accountId !== prev.session.pendingAccountId &&
      (next.session !== prev.session || effects.length > 0)) {
    violations.push({ code: "INV_2_STALE_HYDRATION", message: "Stale hydration changed account state" });
  }

  // INV-3: Zero lost flushed drafts — committed draft revisions are strictly monotonic across crashes/quits/switches.
  for (const [draftKey, prevRev] of Object.entries(prev.session.flushedDraftRevisions)) {
    const nextRev = next.session.flushedDraftRevisions[draftKey];
    if (nextRev === undefined || nextRev < prevRev) {
      violations.push({
        code: "INV_3_FLUSHED_DRAFT_REGRESSED",
        message: `Committed draft ${draftKey} regressed from rev ${String(prevRev)} to ${String(nextRev)}`,
      });
    }
  }

  if (prev.quit.phase === "Terminated" && (next !== prev || effects.length > 0)) {
    violations.push({ code: "INV_1_AFTER_TERMINATION", message: "Terminated kernel accepted work" });
  }

  if (input.type === "OUTBOX_EVENT") {
    const entry = next.outbox.entries[input.outboxId];
    if (entry && entry !== prev.outbox.entries[input.outboxId] &&
        !effects.some((e) => e.type === "PERSIST_OUTBOX" && e.entry === entry && e.outboxId === input.outboxId)) {
      violations.push({ code: "INV_4_MISSING_PERSIST", message: "Outbox transition lacks a durable write" });
    }
  }

  // INV-4: Zero silent 409 double-write or overwrite — BIND_409_CONFLICT MUST land in NEEDS_RESOLUTION retaining local artifact.
  if (input.type === "OUTBOX_EVENT" && input.event.kind === "BIND_409_CONFLICT") {
    const prevEntry = prev.outbox.entries[input.outboxId];
    const nextEntry = next.outbox.entries[input.outboxId];
    if (prevEntry?.phase === "BINDING") {
      if (
        nextEntry?.phase !== "NEEDS_RESOLUTION" ||
        nextEntry.jobState !== "NEEDS_RESOLUTION" ||
        !nextEntry.localArtifactRetained
      ) {
        violations.push({
          code: "INV_4_409_NOT_NEEDS_RESOLUTION",
          message: `Outbox ${input.outboxId} failed to preserve local artifact in NEEDS_RESOLUTION on 409`,
        });
      }
    }
  }

  // INV-5: 3 consecutive pre-GUI crashes MUST activate SafeMode; headless boot MUST NOT clear crash sentinel.
  if (next.boot.consecutiveBootCrashes >= 3 && !next.boot.safeModeActive) {
    violations.push({
      code: "INV_5_SAFE_MODE_NOT_ENTERED",
      message: `Consecutive crashes=${String(next.boot.consecutiveBootCrashes)} without SafeMode`,
    });
  }
  if (
    input.type === "BOOT_GUI_HEALTHY" &&
    input.headless &&
    effects.some((effect) => effect.type === "CLEAR_BOOT_SENTINEL")
  ) {
    violations.push({
      code: "INV_5_HEADLESS_CLEARED_SENTINEL",
      message: "Headless boot must never clear boot-sentinel crash counter",
    });
  }

  // INV-6: Every KernelEffect MUST declare explicit ordering ('serial' | 'concurrent').
  for (const effect of effects) {
    const raw = effect as { readonly type: string; readonly ordering: string };
    if (raw.ordering !== "serial" && raw.ordering !== "concurrent") {
      violations.push({
        code: "INV_6_MISSING_EFFECT_ORDERING",
        message: `Effect ${raw.type} missing explicit ordering`,
      });
    }
  }

  // INV-7 now runs on release-wide samples in scripts/release-brake.test.ts.

  // INV-8: SafeMode suppresses update feeds and starting new outbox jobs.
  if (prev.boot.safeModeActive && input.type === "UPDATE_FEED_SEEN" && effects.length > 0) {
    violations.push({
      code: "INV_8_SAFEMODE_ALLOWED_UPDATE",
      message: "SafeMode must suppress UPDATE_FEED_SEEN effects",
    });
  }
  if (
    prev.boot.safeModeActive &&
    input.type === "OUTBOX_EVENT" &&
    input.event.kind === "START" &&
    next.outbox.entries[input.outboxId] !== prev.outbox.entries[input.outboxId]
  ) {
    violations.push({
      code: "INV_8_SAFEMODE_STARTED_OUTBOX",
      message: "SafeMode must block starting new outbox jobs",
    });
  }

  // INV-9: Cross-arch ARM64 translation migration MUST disable delta updates.
  if (
    next.updater.effectiveArch !== next.updater.currentArch &&
    next.updater.crossArchDeltaAllowed
  ) {
    violations.push({
      code: "INV_9_CROSS_ARCH_DELTA_ALLOWED",
      message: "Cross-architecture ARM64 migration must forbid delta updates",
    });
  }

  return violations;
}

export function assertKernelInvariants(
  prev: Readonly<KernelState>,
  input: KernelInput,
  next: Readonly<KernelState>,
  effects: readonly KernelEffect[],
): void {
  const violations = checkKernelInvariants(prev, input, next, effects);
  if (violations.length > 0) {
    const summary = violations.map((v) => `[${v.code}] ${v.message}`).join("; ");
    throw new Error(`Kernel invariant violation on ${input.type}: ${summary}`);
  }
}
