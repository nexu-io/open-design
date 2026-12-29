import { randomUUID } from 'node:crypto';
import {
  BUILTIN_WORKFLOW_APPS,
  type WorkflowAppDefinition,
  type WorkflowAppRunRecord,
} from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';
import { checkReviewBatch } from './workflow-app-drama-review.ts';
import type { WorkflowAppActorSnapshot } from '../db/schema/workflow-apps.ts';
import {
  DEFAULT_WORKSPACE_CONCURRENCY_LIMIT,
  WORKFLOW_APP_LIMITS,
  buildConfirmedState,
  createWorkflowRunResetMethods,
  findBuiltInWorkflowApp,
  resolveSlugForCreate,
  type WorkflowAppsStore,
  type WorkflowRunStepResetter,
} from './workflow-apps-store-shared.ts';

interface MemoryRunRow {
  run: WorkflowAppRunRecord;
  actorSnapshot: WorkflowAppActorSnapshot | null;
  leaseOwner: string | null;
  leaseUntilMs: number | null;
}

/**
 * In-memory `WorkflowAppsStore` implementation for deterministic unit/integration tests and local preview.
 */
export function createMemoryWorkflowAppsStore(): WorkflowAppsStore {
  const customApps = new Map<string, WorkflowAppDefinition>();
  const runRows = new Map<string, MemoryRunRow>();
  let monotonicClockMs = 0;

  const keyOf = (workspaceId: string, runId: string) => `${workspaceId}:${runId}`;
  const nextTickMs = () => {
    const now = Date.now();
    monotonicClockMs = Math.max(now, monotonicClockMs + 1);
    return monotonicClockMs;
  };

  const countActiveForWorkspace = (workspaceId: string): number => {
    let active = 0;
    for (const entry of runRows.values()) {
      if (entry.run.workspaceId === workspaceId && entry.run.status === 'running') {
        active += 1;
      }
    }
    return active;
  };

  const resetRunForStep: WorkflowRunStepResetter = async (
    owner, appSlug, runId, actionLabel, currentStep, compute,
  ) => {
    const entry = runRows.get(keyOf(owner.workspaceId, runId));
    if (!entry || entry.run.appSlug !== appSlug) return null;
    if (entry.run.status === 'cancelled') {
      throw new CloudError('VERSION_CONFLICT', `Cannot ${actionLabel} on cancelled run ${runId}`, { status: 409 });
    }
    const nowMs = nextTickMs();
    const nowIso = new Date(nowMs).toISOString();
    if (currentStep === 'shots' && entry.run.status === 'running' && entry.leaseOwner !== null) {
      throw new CloudError('VERSION_CONFLICT', 'Clip status is updating. Please try again.', { status: 409 });
    }
    const next = compute(entry.run, nowIso);
    entry.run = {
      ...entry.run,
      ...(next.review ? { mode: 'confirm_turnaround' as const } : {}),
      status: next.review === 'ready' ? 'awaiting_confirmation' : 'running',
      currentStep: next.review === 'ready' ? 'confirm_turnaround' : currentStep,
      ...(next.input ? { input: next.input } : {}),
      state: next.state,
      errorMessage: null,
      updatedAtMs: nowMs,
      updatedAt: nowIso,
    };
    entry.leaseOwner = null;
    entry.leaseUntilMs = null;
    return entry.run;
  };

  return {
    async listApps(workspaceId) {
      const visible = [...customApps.values()].filter(
        (app) => app.workspaceId === workspaceId || (app.published && app.visibility === 'public'),
      );
      return [...BUILTIN_WORKFLOW_APPS, ...visible];
    },

    async getApp(slug, workspaceId) {
      const builtIn = findBuiltInWorkflowApp(slug);
      if (builtIn) return builtIn;
      const app = customApps.get(slug);
      if (!app) return null;
      if (app.visibility === 'workspace' && app.workspaceId !== workspaceId) return null;
      return app;
    },

    async createApp(owner, input) {
      const slug = resolveSlugForCreate(input);
      const name = input.name.trim().slice(0, WORKFLOW_APP_LIMITS.maxTitleChars);
      if (!name) {
        throw new CloudError('INVALID_ARGUMENT', 'Workflow app name is required', { status: 400 });
      }
      if (customApps.has(slug)) {
        throw new CloudError('VERSION_CONFLICT', `Workflow app slug "${slug}" already exists`, { status: 409 });
      }
      const nowIso = new Date().toISOString();
      const created: WorkflowAppDefinition = {
        slug,
        name,
        headline: (input.headline?.trim() || name).slice(0, 300),
        subtitle: (input.subtitle?.trim() || '').slice(0, 1000),
        category: (input.category?.trim() || 'Custom App').slice(0, 80),
        uiMode: input.uiMode ?? (input.designShareSlug ? 'design_share' : 'schema_form'),
        orchestratorKind: input.orchestratorKind ?? 'atomic_chain',
        designShareSlug: input.designShareSlug?.trim() || null,
        visibility: input.visibility ?? 'unlisted_link',
        published: true,
        builtIn: false,
        workspaceId: owner.workspaceId,
        createdByUserId: owner.userId,
        config: input.config ?? {},
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      customApps.set(slug, created);
      return created;
    },

    async createRuns(owner, runs) {
      const created: WorkflowAppRunRecord[] = [];
      for (let idx = 0; idx < runs.length; idx += 1) {
        const item = runs[idx];
        const tsMs = nextTickMs();
        const runId = item.runId ?? `run_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const iso = new Date(tsMs).toISOString();
        const record: WorkflowAppRunRecord = {
          runId,
          batchId: item.batchId,
          appSlug: item.appSlug,
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          title: item.title.trim().slice(0, WORKFLOW_APP_LIMITS.maxTitleChars) || `Run ${idx + 1}`,
          mode: item.mode,
          status: 'queued',
          currentStep: 'queued',
          input: item.input,
          state: item.state,
          errorMessage: null,
          creditsCharged: 0,
          createdAtMs: tsMs,
          updatedAtMs: tsMs,
          createdAt: iso,
          updatedAt: iso,
        };
        runRows.set(keyOf(owner.workspaceId, runId), {
          run: record,
          actorSnapshot: item.actorSnapshot,
          leaseOwner: null,
          leaseUntilMs: null,
        });
        created.push(record);
      }
      return created;
    },

    async listRuns(owner, appSlug, options = {}) {
      const bounded = Math.max(1, Math.min(options.limit ?? 50, WORKFLOW_APP_LIMITS.maxRunsListed));
      const scope = options.scope ?? 'team';
      return [...runRows.values()]
        .map((entry) => entry.run)
        .filter(
          (run) =>
            run.workspaceId === owner.workspaceId &&
            run.appSlug === appSlug &&
            (scope === 'team' || run.userId === owner.userId),
        )
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .slice(0, bounded);
    },

    async getRun(owner, appSlug, runId) {
      const entry = runRows.get(keyOf(owner.workspaceId, runId));
      if (!entry || entry.run.appSlug !== appSlug) return null;
      return entry.run;
    },

    async renameRun(owner, appSlug, runId, title) {
      const entry = runRows.get(keyOf(owner.workspaceId, runId));
      if (!entry || entry.run.appSlug !== appSlug || entry.run.userId !== owner.userId) return null;
      entry.run = { ...entry.run, title };
      return entry.run;
    },

    async getRunWithActor(workspaceId, runId) {
      const entry = runRows.get(keyOf(workspaceId, runId));
      if (!entry) return null;
      return { run: entry.run, actorSnapshot: entry.actorSnapshot };
    },

    async countActiveWorkspaceRuns(workspaceId) {
      return countActiveForWorkspace(workspaceId);
    },

    async claimNextRunnableRun(workerId, leaseMs = 60_000, options) {
      const nowMs = Date.now();
      const concurrencyLimit = Math.max(
        1,
        Math.floor(options?.concurrencyLimit ?? DEFAULT_WORKSPACE_CONCURRENCY_LIMIT),
      );
      const onlySteps = options?.onlySteps?.filter(Boolean) ?? [];
      const excludeSteps = options?.excludeSteps?.filter(Boolean) ?? [];
      const candidates = [...runRows.values()]
        .filter((entry) => {
          if (entry.run.status !== 'queued' && entry.run.status !== 'running') return false;
          if (entry.leaseUntilMs !== null && entry.leaseUntilMs > nowMs) return false;
          if (onlySteps.length > 0 && !onlySteps.includes(entry.run.currentStep)) return false;
          if (excludeSteps.length > 0 && excludeSteps.includes(entry.run.currentStep)) return false;
          if (entry.run.status === 'queued' && countActiveForWorkspace(entry.run.workspaceId) >= concurrencyLimit) {
            return false;
          }
          return true;
        })
        .sort((a, b) => a.run.updatedAtMs - b.run.updatedAtMs);
      const target = candidates[0];
      if (!target) return null;
      const tickMs = nextTickMs();
      target.leaseOwner = workerId;
      target.leaseUntilMs = nowMs + leaseMs;
      target.run = {
        ...target.run,
        status: target.run.status === 'queued' ? 'running' : target.run.status,
        updatedAtMs: tickMs,
        updatedAt: new Date(tickMs).toISOString(),
      };
      return { run: target.run, actorSnapshot: target.actorSnapshot };
    },

    async renewRunLease(workspaceId, runId, leaseOwner, leaseMs = 90_000) {
      const entry = runRows.get(keyOf(workspaceId, runId));
      if (!entry) return false;
      if (entry.leaseOwner !== leaseOwner) return false;
      if (entry.run.status !== 'queued' && entry.run.status !== 'running') return false;
      const nowMs = Date.now();
      const tickMs = nextTickMs();
      entry.leaseUntilMs = nowMs + leaseMs;
      entry.run = {
        ...entry.run,
        updatedAtMs: tickMs,
        updatedAt: new Date(tickMs).toISOString(),
      };
      return true;
    },

    async updateRunProgress(workspaceId, runId, patch) {
      const entry = runRows.get(keyOf(workspaceId, runId));
      if (!entry) return null;
      if (
        entry.run.status !== 'queued' &&
        entry.run.status !== 'running' &&
        entry.run.status !== 'awaiting_confirmation'
      ) {
        return null;
      }
      if (patch.expectedLeaseOwner !== undefined && entry.leaseOwner !== patch.expectedLeaseOwner) {
        return null;
      }
      const nowMs = Date.now();
      const tickMs = nextTickMs();
      entry.run = {
        ...entry.run,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.currentStep !== undefined ? { currentStep: patch.currentStep } : {}),
        ...(patch.state !== undefined ? { state: patch.state } : {}),
        ...(patch.input !== undefined ? { input: patch.input } : {}),
        ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {}),
        ...(patch.creditsCharged !== undefined ? { creditsCharged: patch.creditsCharged } : {}),
        updatedAtMs: tickMs,
        updatedAt: new Date(tickMs).toISOString(),
      };
      if (patch.releaseLease) {
        entry.leaseOwner = null;
        entry.leaseUntilMs =
          typeof patch.nextPollDelayMs === 'number' && patch.nextPollDelayMs > 0
            ? nowMs + patch.nextPollDelayMs
            : null;
      }
      return entry.run;
    },

    async confirmRunCheckpoint(owner, appSlug, runId, feedback, reviewVersions) {
      const entry = runRows.get(keyOf(owner.workspaceId, runId));
      if (!entry || entry.run.appSlug !== appSlug) return null;
      if (entry.run.status !== 'awaiting_confirmation') {
        throw new CloudError(
          'VERSION_CONFLICT',
          `Run ${runId} is not awaiting confirmation (status=${entry.run.status})`,
          { status: 409 },
        );
      }
      const nowMs = nextTickMs();
      const nowIso = new Date(nowMs).toISOString();
      entry.run = {
        ...entry.run,
        status: 'running',
        currentStep: 'shots',
        state: buildConfirmedState(entry.run, feedback, nowIso, reviewVersions),
        updatedAtMs: nowMs,
        updatedAt: nowIso,
      };
      entry.leaseOwner = null;
      entry.leaseUntilMs = null;
      return entry.run;
    },

    async confirmRunsBatch(owner, appSlug, runIds, feedback, preflight, reviewVersions) {
      const targets = [...runRows.values()]
        .map((e) => e.run)
        .filter(
          (r) =>
            r.workspaceId === owner.workspaceId &&
            r.appSlug === appSlug &&
            r.status === 'awaiting_confirmation' &&
            (!runIds || runIds.length === 0 || runIds.includes(r.runId)),
        );
      checkReviewBatch(targets, reviewVersions);
      if (preflight) await preflight(targets.map(run => run.input));
      if (targets.some(run => runRows.get(keyOf(owner.workspaceId, run.runId))?.run !== run)) {
        throw new CloudError('VERSION_CONFLICT', 'The queue changed before approval.', { status: 409 });
      }
      // The memory store writes synchronously. Do not yield between approvals.
      const updated = await Promise.all(targets.map(run =>
        this.confirmRunCheckpoint(owner, appSlug, run.runId, feedback, reviewVersions?.[run.runId])));
      return updated.filter((run): run is WorkflowAppRunRecord => Boolean(run));
    },

    ...createWorkflowRunResetMethods(resetRunForStep),

    async cancelRun(owner, appSlug, runId) {
      const entry = runRows.get(keyOf(owner.workspaceId, runId));
      if (!entry || entry.run.appSlug !== appSlug) return null;
      if (
        entry.run.status !== 'queued' &&
        entry.run.status !== 'running' &&
        entry.run.status !== 'awaiting_confirmation'
      ) {
        return null;
      }
      const nowMs = nextTickMs();
      entry.run = {
        ...entry.run,
        status: 'cancelled',
        currentStep: 'cancelled',
        updatedAtMs: nowMs,
        updatedAt: new Date(nowMs).toISOString(),
      };
      entry.leaseOwner = null;
      entry.leaseUntilMs = null;
      return entry.run;
    },
  };
}
