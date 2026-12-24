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

  // INV-1: Zero veto override — a webContents beforeunload veto MUST unconditionally abort quit & update install.
  if (
    prev.quit.phase === "BeforeUnload" &&
    input.type === "WEBCONTENTS_UNLOAD_ACK" &&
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

  // INV-7: Dual-window Cohort auto-brake MUST trip whenever sample & threshold breach.
  const c30 = next.updater.immediateCohort30m;
  const c72 = next.updater.onQuitCohort72h;
  const shouldTrip30 = c30.installStarted >= 100 && c30.bootVerified / c30.installStarted < 0.97;
  const shouldTrip72 = c72.installStarted >= 200 && c72.bootVerified / c72.installStarted < 0.96;
  if ((shouldTrip30 || shouldTrip72) && !next.updater.autoBrakeTripped) {
    violations.push({
      code: "INV_7_COHORT_BRAKE_NOT_TRIPPED",
      message: "Dual-window Cohort-Completion threshold breached without tripping auto-brake",
    });
  }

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
