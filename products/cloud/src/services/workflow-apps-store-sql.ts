import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import {
  BUILTIN_WORKFLOW_APPS,
  type WorkflowAppRunInput,
  type WorkflowAppRunRecord,
  type WorkflowAppRunState,
} from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { workflowAppRuns, workflowApps } from '../db/schema/workflow-apps.ts';
import {
  DEFAULT_WORKSPACE_CONCURRENCY_LIMIT,
  WORKFLOW_APP_LIMITS,
  buildConfirmedState,
  createWorkflowRunResetMethods,
  findBuiltInWorkflowApp,
  resolveSlugForCreate,
  toAppDefinition,
  toRunRecord,
  type WorkflowAppsStore,
} from './workflow-apps-store-shared.ts';

export function createPgWorkflowAppsStore(db: Database): WorkflowAppsStore {
  async function resetRunForStep(
    owner: CloudDataOwner,
    appSlug: string,
    runId: string,
    actionLabel: string,
    currentStep: string,
    compute: (existing: WorkflowAppRunRecord, nowIso: string) => { state: WorkflowAppRunState; input?: WorkflowAppRunInput },
  ): Promise<WorkflowAppRunRecord | null> {
    const [existingRow] = await db
      .select()
      .from(workflowAppRuns)
      .where(
        and(
          eq(workflowAppRuns.workspaceId, owner.workspaceId),
          eq(workflowAppRuns.appSlug, appSlug),
          eq(workflowAppRuns.runId, runId),
        ),
      )
      .limit(1);
    if (!existingRow) return null;
    const existing = toRunRecord(existingRow);
    if (existing.status === 'cancelled') {
      throw new CloudError('VERSION_CONFLICT', `Cannot ${actionLabel} on cancelled run ${runId}`, { status: 409 });
    }
    const nowIso = new Date().toISOString();
    const next = compute(existing, nowIso);
    // Clear lease_owner/lease_until so any currently in-flight worker fails its expectedLeaseOwner fence and exits cleanly.
    const [row] = await db
      .update(workflowAppRuns)
      .set(
        asUpdate(workflowAppRuns, {
          status: 'running',
          currentStep,
          ...(next.input ? { input: next.input } : {}),
          state: next.state,
          errorMessage: null,
          leaseOwner: null,
          leaseUntil: null,
          updatedAtMs: Date.now(),
          updatedAt: sql`now()`,
        }),
      )
      .where(
        and(
          eq(workflowAppRuns.workspaceId, owner.workspaceId),
          eq(workflowAppRuns.appSlug, appSlug),
          eq(workflowAppRuns.runId, runId),
          eq(workflowAppRuns.status, existing.status),
          eq(workflowAppRuns.updatedAtMs, existing.updatedAtMs),
          // Allow early recovery only between polls. Never displace a worker submitting or resuming a clip.
          currentStep === 'shots' && existing.status === 'running' ? isNull(workflowAppRuns.leaseOwner) : undefined,
        ),
      )
      .returning();
    if (!row) {
      throw new CloudError('VERSION_CONFLICT', `Run ${runId} changed before ${actionLabel}`, { status: 409 });
    }
    return toRunRecord(row);
  }

  return {
    async listApps(workspaceId) {
      const rows = await db
        .select()
        .from(workflowApps)
        .where(
          or(
            eq(workflowApps.workspaceId, workspaceId),
            and(eq(workflowApps.published, true), eq(workflowApps.visibility, 'public')),
          ),
        )
        .orderBy(desc(workflowApps.updatedAt));
      return [...BUILTIN_WORKFLOW_APPS, ...rows.map(toAppDefinition)];
    },

    async getApp(slug, workspaceId) {
      const builtIn = findBuiltInWorkflowApp(slug);
      if (builtIn) return builtIn;
      const [row] = await db.select().from(workflowApps).where(eq(workflowApps.slug, slug)).limit(1);
      if (!row) return null;
      if (row.visibility === 'workspace' && row.workspaceId !== workspaceId) {
        return null;
      }
      return toAppDefinition(row);
    },

    async createApp(owner, input) {
      const slug = resolveSlugForCreate(input);
      const name = input.name.trim().slice(0, WORKFLOW_APP_LIMITS.maxTitleChars);
      if (!name) {
        throw new CloudError('INVALID_ARGUMENT', 'Workflow app name is required', { status: 400 });
      }
      const [existing] = await db
        .select({ slug: workflowApps.slug })
        .from(workflowApps)
        .where(eq(workflowApps.slug, slug))
        .limit(1);
      if (existing) {
        throw new CloudError('VERSION_CONFLICT', `Workflow app slug "${slug}" already exists`, { status: 409 });
      }
      const [inserted] = await db
        .insert(workflowApps)
        .values(
          asInsert(workflowApps, {
            slug,
            workspaceId: owner.workspaceId,
            createdByUserId: owner.userId,
            name,
            headline: (input.headline?.trim() || name).slice(0, 300),
            subtitle: (input.subtitle?.trim() || '').slice(0, 1000),
            category: (input.category?.trim() || 'Custom App').slice(0, 80),
            uiMode: input.uiMode ?? (input.designShareSlug ? 'design_share' : 'schema_form'),
            orchestratorKind: input.orchestratorKind ?? 'atomic_chain',
            designShareSlug: input.designShareSlug?.trim() || null,
            config: input.config ?? {},
            visibility: input.visibility ?? 'unlisted_link',
            published: true,
          }),
        )
        .returning();
      return toAppDefinition(inserted);
    },

    async createRuns(owner, runs) {
      if (runs.length === 0) return [];
      const nowMs = Date.now();
      const rows = await db
        .insert(workflowAppRuns)
        .values(
          runs.map((item, idx) =>
            asInsert(workflowAppRuns, {
              workspaceId: owner.workspaceId,
              userId: owner.userId,
              runId: item.runId ?? `run_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
              batchId: item.batchId,
              appSlug: item.appSlug,
              title: item.title.trim().slice(0, WORKFLOW_APP_LIMITS.maxTitleChars) || `Run ${idx + 1}`,
              mode: item.mode,
              status: 'queued',
              currentStep: 'queued',
              input: item.input,
              state: item.state,
              actorSnapshot: item.actorSnapshot,
              errorMessage: null,
              creditsCharged: 0,
              leaseOwner: null,
              leaseUntil: null,
              createdAtMs: nowMs + idx,
              updatedAtMs: nowMs + idx,
            }),
          ),
        )
        .returning();
      return rows.map(toRunRecord);
    },

    async listRuns(owner, appSlug, options = {}) {
      const bounded = Math.max(1, Math.min(options.limit ?? 50, WORKFLOW_APP_LIMITS.maxRunsListed));
      const scope = options.scope ?? 'team';
      const predicate =
        scope === 'mine'
          ? and(
              eq(workflowAppRuns.workspaceId, owner.workspaceId),
              eq(workflowAppRuns.userId, owner.userId),
              eq(workflowAppRuns.appSlug, appSlug),
            )
          : and(eq(workflowAppRuns.workspaceId, owner.workspaceId), eq(workflowAppRuns.appSlug, appSlug));
      const rows = await db
        .select()
        .from(workflowAppRuns)
        .where(predicate)
        .orderBy(desc(workflowAppRuns.createdAtMs))
        .limit(bounded);
      return rows.map(toRunRecord);
    },

    async getRun(owner, appSlug, runId) {
      const [row] = await db
        .select()
        .from(workflowAppRuns)
        .where(
          and(
            eq(workflowAppRuns.workspaceId, owner.workspaceId),
            eq(workflowAppRuns.appSlug, appSlug),
            eq(workflowAppRuns.runId, runId),
          ),
        )
        .limit(1);
      return row ? toRunRecord(row) : null;
    },

    async getRunWithActor(workspaceId, runId) {
      const [row] = await db
        .select()
        .from(workflowAppRuns)
        .where(and(eq(workflowAppRuns.workspaceId, workspaceId), eq(workflowAppRuns.runId, runId)))
        .limit(1);
      if (!row) return null;
      return { run: toRunRecord(row), actorSnapshot: row.actorSnapshot ?? null };
    },

    async countActiveWorkspaceRuns(workspaceId) {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(workflowAppRuns)
        .where(and(eq(workflowAppRuns.workspaceId, workspaceId), eq(workflowAppRuns.status, 'running')));
      return Number(row?.count ?? 0);
    },

    async claimNextRunnableRun(workerId, leaseMs = 60_000, options) {
      const leaseSec = Math.max(5, Math.ceil(leaseMs / 1000));
      const concurrencyLimit = Math.max(
        1,
        Math.floor(options?.concurrencyLimit ?? DEFAULT_WORKSPACE_CONCURRENCY_LIMIT),
      );
      const onlySteps = options?.onlySteps?.filter(Boolean) ?? [];
      const excludeSteps = options?.excludeSteps?.filter(Boolean) ?? [];
      const stepClause =
        onlySteps.length > 0
          ? sql`AND r.current_step IN (${sql.join(onlySteps.map((s) => sql`${s}`), sql`, `)})`
          : excludeSteps.length > 0
            ? sql`AND r.current_step NOT IN (${sql.join(excludeSteps.map((s) => sql`${s}`), sql`, `)})`
            : sql``;
      const [row] = await db
        .update(workflowAppRuns)
        .set(
          asUpdate(workflowAppRuns, {
            status: sql`CASE WHEN ${workflowAppRuns.status} = 'queued' THEN 'running' ELSE ${workflowAppRuns.status} END`,
            leaseOwner: workerId,
            leaseUntil: sql`now() + ${leaseSec} * interval '1 second'`,
            updatedAtMs: Date.now(),
            updatedAt: sql`now()`,
          }),
        )
        .where(
          sql`(workspace_id, run_id) IN (
            SELECT r.workspace_id, r.run_id
            FROM workflow_app_runs r
            WHERE (
              r.status = 'running'
              OR (
                r.status = 'queued'
                AND (
                  SELECT count(*)
                  FROM workflow_app_runs active
                  WHERE active.workspace_id = r.workspace_id
                    AND active.status = 'running'
                ) < ${concurrencyLimit}
              )
            )
              AND (r.lease_until IS NULL OR r.lease_until <= now())
              ${stepClause}
            ORDER BY r.updated_at_ms ASC
            LIMIT 1
            FOR UPDATE SKIP LOCKED
          )`,
        )
        .returning();
      if (!row) return null;
      return { run: toRunRecord(row), actorSnapshot: row.actorSnapshot ?? null };
    },

    async renewRunLease(workspaceId, runId, leaseOwner, leaseMs = 90_000) {
      const leaseSec = Math.max(5, Math.ceil(leaseMs / 1000));
      const [row] = await db
        .update(workflowAppRuns)
        .set(
          asUpdate(workflowAppRuns, {
            leaseUntil: sql`now() + ${leaseSec} * interval '1 second'`,
            updatedAtMs: Date.now(),
            updatedAt: sql`now()`,
          }),
        )
        .where(
          and(
            eq(workflowAppRuns.workspaceId, workspaceId),
            eq(workflowAppRuns.runId, runId),
            eq(workflowAppRuns.leaseOwner, leaseOwner),
            inArray(workflowAppRuns.status, ['queued', 'running']),
          ),
        )
        .returning({ runId: workflowAppRuns.runId });
      return Boolean(row);
    },

    async updateRunProgress(workspaceId, runId, patch) {
      const nowMs = Date.now();
      const delaySec =
        typeof patch.nextPollDelayMs === 'number' && patch.nextPollDelayMs > 0
          ? Math.max(1, Math.ceil(patch.nextPollDelayMs / 1000))
          : 0;
      const updateFields: Record<string, unknown> = {
        updatedAtMs: nowMs,
        updatedAt: sql`now()`,
      };
      if (patch.status !== undefined) updateFields.status = patch.status;
      if (patch.currentStep !== undefined) updateFields.currentStep = patch.currentStep;
      if (patch.state !== undefined) updateFields.state = patch.state;
      if (patch.errorMessage !== undefined) updateFields.errorMessage = patch.errorMessage;
      if (patch.creditsCharged !== undefined) updateFields.creditsCharged = patch.creditsCharged;
      if (patch.releaseLease) {
        updateFields.leaseOwner = null;
        updateFields.leaseUntil = delaySec > 0 ? sql`now() + ${delaySec} * interval '1 second'` : null;
      }
      const [row] = await db
        .update(workflowAppRuns)
        .set(asUpdate(workflowAppRuns, updateFields))
        .where(
          and(
            eq(workflowAppRuns.workspaceId, workspaceId),
            eq(workflowAppRuns.runId, runId),
            inArray(workflowAppRuns.status, ['queued', 'running', 'awaiting_confirmation']),
            ...(patch.expectedLeaseOwner !== undefined
              ? [eq(workflowAppRuns.leaseOwner, patch.expectedLeaseOwner)]
              : []),
          ),
        )
        .returning();
      return row ? toRunRecord(row) : null;
    },

    async confirmRunCheckpoint(owner, appSlug, runId, feedback) {
      const existing = await this.getRun(owner, appSlug, runId);
      if (!existing) return null;
      if (existing.status !== 'awaiting_confirmation') {
        throw new CloudError(
          'VERSION_CONFLICT',
          `Run ${runId} is not awaiting confirmation (status=${existing.status})`,
          { status: 409 },
        );
      }
      const nowIso = new Date().toISOString();
      const nextState = buildConfirmedState(existing, feedback, nowIso);
      const [row] = await db
        .update(workflowAppRuns)
        .set(
          asUpdate(workflowAppRuns, {
            status: 'running',
            currentStep: 'shots',
            state: nextState,
            leaseOwner: null,
            leaseUntil: null,
            updatedAtMs: Date.now(),
            updatedAt: sql`now()`,
          }),
        )
        .where(
          and(
            eq(workflowAppRuns.workspaceId, owner.workspaceId),
            eq(workflowAppRuns.appSlug, appSlug),
            eq(workflowAppRuns.runId, runId),
            eq(workflowAppRuns.status, 'awaiting_confirmation'),
          ),
        )
        .returning();
      return row ? toRunRecord(row) : null;
    },

    async confirmRunsBatch(owner, appSlug, runIds, feedback, preflight) {
      const rows = await db
        .select()
        .from(workflowAppRuns)
        .where(
          and(
            eq(workflowAppRuns.workspaceId, owner.workspaceId),
            eq(workflowAppRuns.appSlug, appSlug),
            eq(workflowAppRuns.status, 'awaiting_confirmation'),
            ...(runIds && runIds.length > 0 ? [inArray(workflowAppRuns.runId, [...runIds])] : []),
          ),
        );
      if (preflight) await preflight(rows.map(row => toRunRecord(row).input));
      const updated: WorkflowAppRunRecord[] = [];
      for (const row of rows) {
        const res = await this.confirmRunCheckpoint(owner, appSlug, row.runId, feedback);
        if (res) updated.push(res);
      }
      return updated;
    },

    ...createWorkflowRunResetMethods(resetRunForStep),

    async cancelRun(owner, appSlug, runId) {
      const [row] = await db
        .update(workflowAppRuns)
        .set(
          asUpdate(workflowAppRuns, {
            status: 'cancelled',
            currentStep: 'cancelled',
            leaseOwner: null,
            leaseUntil: null,
            updatedAtMs: Date.now(),
            updatedAt: sql`now()`,
          }),
        )
        .where(
          and(
            eq(workflowAppRuns.workspaceId, owner.workspaceId),
            eq(workflowAppRuns.appSlug, appSlug),
            eq(workflowAppRuns.runId, runId),
            inArray(workflowAppRuns.status, ['queued', 'running', 'awaiting_confirmation']),
          ),
        )
        .returning();
      return row ? toRunRecord(row) : null;
    },
  };
}
