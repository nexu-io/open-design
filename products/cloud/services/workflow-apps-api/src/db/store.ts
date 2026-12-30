import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { CloudWorkspaceActor } from '@open-design/cloud-amr-kit';
import {
  BUILTIN_WORKFLOW_APPS,
  type CreateWorkflowAppInput,
  type WorkflowAppDefinition,
  type WorkflowAppQueueScope,
  type WorkflowAppRunInput,
  type WorkflowAppRunMode,
  type WorkflowAppRunRecord,
  type WorkflowAppRunState,
  type WorkflowAppRunStatus,
} from '@open-design/workflow-apps-contracts';

export interface StoredActorSnapshot {
  readonly userId: string;
  readonly authUserId: string;
  readonly appUserId: string;
  readonly workspaceId: string;
  readonly workspaceType: 'personal' | 'team';
  readonly memberId: string;
  readonly role: 'owner' | 'admin' | 'member';
}

export function actorToSnapshot(actor: CloudWorkspaceActor): StoredActorSnapshot {
  return {
    userId: actor.userId,
    authUserId: actor.authUserId,
    appUserId: actor.appUserId,
    workspaceId: actor.workspaceId,
    workspaceType: actor.workspaceType,
    memberId: actor.memberId,
    role: actor.role,
  };
}

export interface ClaimedWorkflowRun {
  readonly run: WorkflowAppRunRecord;
  readonly actorSnapshot: StoredActorSnapshot | null;
}

export interface CreateRunEntry {
  readonly batchId: string;
  readonly appSlug: string;
  readonly title: string;
  readonly mode: WorkflowAppRunMode;
  readonly input: WorkflowAppRunInput;
  readonly state: WorkflowAppRunState;
  readonly actorSnapshot: StoredActorSnapshot;
}

export class WorkflowRunConflictError extends Error {
  readonly code: string;

  constructor(message: string, code = 'INVALID_RUN_STATE') {
    super(message);
    this.name = 'WorkflowRunConflictError';
    this.code = code;
  }
}

export interface UpdateRunProgressPatch {
  readonly status?: WorkflowAppRunStatus;
  readonly currentStep?: string;
  readonly input?: WorkflowAppRunInput;
  readonly state?: WorkflowAppRunState;
  readonly errorMessage?: string | null;
  readonly creditsCharged?: number;
  readonly expectedStatus?: WorkflowAppRunStatus;
  readonly expectedLeaseOwner?: string;
  readonly requireUnleased?: boolean;
  readonly releaseLease?: boolean;
}

export interface WorkflowAppsStore {
  listApps(workspaceId: string): Promise<WorkflowAppDefinition[]>;
  getApp(workspaceId: string, slug: string): Promise<WorkflowAppDefinition | null>;
  createApp(
    actor: Pick<CloudWorkspaceActor, 'workspaceId' | 'userId'>,
    input: CreateWorkflowAppInput,
  ): Promise<WorkflowAppDefinition>;
  listRuns(
    actor: Pick<CloudWorkspaceActor, 'workspaceId' | 'userId'>,
    appSlug: string,
    options?: { limit?: number; scope?: WorkflowAppQueueScope },
  ): Promise<WorkflowAppRunRecord[]>;
  getRun(
    actor: Pick<CloudWorkspaceActor, 'workspaceId' | 'userId'>,
    appSlug: string,
    runId: string,
  ): Promise<WorkflowAppRunRecord | null>;
  createRuns(
    actor: Pick<CloudWorkspaceActor, 'workspaceId' | 'userId'>,
    entries: readonly CreateRunEntry[],
  ): Promise<WorkflowAppRunRecord[]>;
  countActiveRuns(workspaceId: string, appSlug?: string): Promise<number>;
  countTodayCompleted(workspaceId: string, appSlug: string): Promise<number>;
  claimNextQueuedRun(
    workerId: string,
    leaseMs: number,
    concurrencyLimit?: number,
  ): Promise<ClaimedWorkflowRun | null>;
  renewRunLease(workspaceId: string, runId: string, workerId: string, leaseMs: number): Promise<boolean>;
  updateRunProgress(
    workspaceId: string,
    runId: string,
    patch: UpdateRunProgressPatch,
  ): Promise<WorkflowAppRunRecord | null>;
  confirmRun(
    actor: Pick<CloudWorkspaceActor, 'workspaceId' | 'userId'>,
    appSlug: string,
    runId: string,
    feedback?: string,
  ): Promise<WorkflowAppRunRecord | null>;
  mutateRunForRequeue(
    actor: Pick<CloudWorkspaceActor, 'workspaceId' | 'userId'>,
    appSlug: string,
    runId: string,
    nextStep: string,
    mutate: (run: WorkflowAppRunRecord) => WorkflowAppRunState,
    mutateInput?: (run: WorkflowAppRunRecord) => WorkflowAppRunInput,
  ): Promise<WorkflowAppRunRecord | null>;
  cancelRun(
    actor: Pick<CloudWorkspaceActor, 'workspaceId' | 'userId'>,
    appSlug: string,
    runId: string,
  ): Promise<WorkflowAppRunRecord | null>;
}

function normalizeSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function makeRunId(): string {
  return `run_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function startOfTodayMs(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function mapPgRunRow(row: Record<string, unknown>): WorkflowAppRunRecord {
  return {
    runId: String(row.run_id),
    batchId: String(row.batch_id),
    appSlug: String(row.app_slug),
    workspaceId: String(row.workspace_id),
    userId: String(row.user_id),
    title: String(row.title),
    mode: row.mode as WorkflowAppRunMode,
    status: row.status as WorkflowAppRunStatus,
    currentStep: String(row.current_step),
    input: row.input as WorkflowAppRunInput,
    state: row.state as WorkflowAppRunState,
    errorMessage: row.error_message == null ? null : String(row.error_message),
    creditsCharged: Number(row.credits_charged ?? 0),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

function mapPgAppRow(row: Record<string, unknown>): WorkflowAppDefinition {
  return {
    slug: String(row.slug),
    name: String(row.name),
    headline: String(row.headline ?? ''),
    subtitle: String(row.subtitle ?? ''),
    category: String(row.category ?? 'Custom App'),
    uiMode: row.ui_mode as WorkflowAppDefinition['uiMode'],
    orchestratorKind: row.orchestrator_kind as WorkflowAppDefinition['orchestratorKind'],
    designShareSlug: row.design_share_slug == null ? null : String(row.design_share_slug),
    visibility: row.visibility as WorkflowAppDefinition['visibility'],
    published: Boolean(row.published),
    builtIn: false,
    workspaceId: row.workspace_id == null ? null : String(row.workspace_id),
    createdByUserId: row.created_by_user_id == null ? null : String(row.created_by_user_id),
    config: (row.config ?? {}) as WorkflowAppDefinition['config'],
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export function createPgWorkflowAppsStore(pool: Pool): WorkflowAppsStore {
  return {
    async listApps(workspaceId) {
      const res = await pool.query(
        `SELECT * FROM workflow_apps
         WHERE workspace_id = $1 OR (published = TRUE AND visibility = 'public')
         ORDER BY updated_at DESC`,
        [workspaceId],
      );
      const custom = res.rows.map(mapPgAppRow);
      const customSlugs = new Set(custom.map((a) => a.slug));
      return [...BUILTIN_WORKFLOW_APPS.filter((a) => !customSlugs.has(a.slug)), ...custom];
    },

    async getApp(workspaceId, slug) {
      const builtin = BUILTIN_WORKFLOW_APPS.find((a) => a.slug === slug);
      const res = await pool.query('SELECT * FROM workflow_apps WHERE slug = $1 LIMIT 1', [slug]);
      const row = res.rows[0];
      if (!row) return builtin ?? null;
      const app = mapPgAppRow(row);
      if (app.workspaceId !== workspaceId && (!app.published || app.visibility === 'workspace')) {
        return null;
      }
      return app;
    },

    async createApp(actor, input) {
      const baseSlug = normalizeSlug(input.slug || input.name) || `app-${randomUUID().slice(0, 6)}`;
      if (BUILTIN_WORKFLOW_APPS.some((a) => a.slug === baseSlug)) {
        throw new Error(`Workflow app slug "${baseSlug}" is reserved`);
      }
      const res = await pool.query(
        `INSERT INTO workflow_apps (
          slug, workspace_id, created_by_user_id, name, headline, subtitle, category,
          ui_mode, orchestrator_kind, design_share_slug, config, visibility, published
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,TRUE)
        RETURNING *`,
        [
          baseSlug,
          actor.workspaceId,
          actor.userId,
          input.name.trim(),
          (input.headline ?? input.name).trim(),
          (input.subtitle ?? '').trim(),
          (input.category ?? 'Custom App').trim(),
          input.uiMode ?? 'schema_form',
          input.orchestratorKind ?? 'atomic_chain',
          input.designShareSlug ?? null,
          JSON.stringify(input.config ?? {}),
          input.visibility ?? 'unlisted_link',
        ],
      );
      return mapPgAppRow(res.rows[0]);
    },

    async listRuns(actor, appSlug, options) {
      const limit = Math.max(1, Math.min(100, options?.limit ?? 50));
      const mineOnly = options?.scope === 'mine';
      const res = mineOnly
        ? await pool.query(
            `SELECT * FROM workflow_app_runs
             WHERE workspace_id = $1 AND app_slug = $2 AND user_id = $3
             ORDER BY created_at_ms DESC LIMIT $4`,
            [actor.workspaceId, appSlug, actor.userId, limit],
          )
        : await pool.query(
            `SELECT * FROM workflow_app_runs
             WHERE workspace_id = $1 AND app_slug = $2
             ORDER BY created_at_ms DESC LIMIT $3`,
            [actor.workspaceId, appSlug, limit],
          );
      return res.rows.map(mapPgRunRow);
    },

    async getRun(actor, appSlug, runId) {
      const res = await pool.query(
        `SELECT * FROM workflow_app_runs
         WHERE workspace_id = $1 AND app_slug = $2 AND run_id = $3 LIMIT 1`,
        [actor.workspaceId, appSlug, runId],
      );
      return res.rows[0] ? mapPgRunRow(res.rows[0]) : null;
    },

    async createRuns(actor, entries) {
      if (entries.length === 0) return [];
      const nowMs = Date.now();
      const params: unknown[] = [];
      // One statement, so a failed row leaves no run from this batch for workers to claim.
      const rows = entries.map((entry, idx) => {
        const first = params.length + 1;
        params.push(
          actor.workspaceId,
          actor.userId,
          makeRunId(),
          entry.batchId,
          entry.appSlug,
          entry.title.slice(0, 200),
          entry.mode,
          JSON.stringify(entry.input),
          JSON.stringify(entry.state),
          JSON.stringify(entry.actorSnapshot),
          // Workers claim by created_at_ms, so distinct values keep the submitted order.
          nowMs + idx,
        );
        const [ws, user, run, batch, slug, title, mode, input, state, snapshot, ms] = Array.from(
          { length: 11 },
          (_, n) => `$${first + n}`,
        );
        return `(${ws},${user},${run},${batch},${slug},${title},${mode},'queued','queued',${input},${state},${snapshot},0,${ms},${ms})`;
      });
      const res = await pool.query(
        `INSERT INTO workflow_app_runs (
          workspace_id, user_id, run_id, batch_id, app_slug, title, mode, status,
          current_step, input, state, actor_snapshot, credits_charged, created_at_ms, updated_at_ms
        ) VALUES ${rows.join(',')}
        RETURNING *`,
        params,
      );
      return res.rows.map(mapPgRunRow).sort((a, b) => a.createdAtMs - b.createdAtMs);
    },

    async countActiveRuns(workspaceId, appSlug) {
      const res = appSlug
        ? await pool.query(
            `SELECT COUNT(*)::int AS cnt FROM workflow_app_runs
             WHERE workspace_id = $1 AND app_slug = $2 AND status IN ('queued','running')`,
            [workspaceId, appSlug],
          )
        : await pool.query(
            `SELECT COUNT(*)::int AS cnt FROM workflow_app_runs
             WHERE workspace_id = $1 AND status IN ('queued','running')`,
            [workspaceId],
          );
      return Number(res.rows[0]?.cnt ?? 0);
    },

    async countTodayCompleted(workspaceId, appSlug) {
      const res = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM workflow_app_runs
         WHERE workspace_id = $1 AND app_slug = $2 AND status = 'succeeded' AND updated_at_ms >= $3`,
        [workspaceId, appSlug, startOfTodayMs()],
      );
      return Number(res.rows[0]?.cnt ?? 0);
    },

    async claimNextQueuedRun(workerId, leaseMs, concurrencyLimit) {
      const nowMs = Date.now();
      const leaseUntil = new Date(nowMs + leaseMs).toISOString();
      const limit = concurrencyLimit && concurrencyLimit > 0 ? concurrencyLimit : null;
      const res = await pool.query(
        `WITH candidate AS (
           SELECT workspace_id, run_id FROM workflow_app_runs q
           WHERE (
             (q.status = 'running' AND (q.lease_until IS NULL OR q.lease_until < NOW()))
             OR (
               q.status = 'queued'
               AND (
                 $4::int IS NULL
                 OR (
                   SELECT COUNT(*)::int
                   FROM workflow_app_runs active
                   WHERE active.workspace_id = q.workspace_id
                     AND active.status = 'running'
                     AND active.lease_until IS NOT NULL
                     AND active.lease_until >= NOW()
                 ) < $4::int
               )
             )
           )
           ORDER BY q.created_at_ms ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE workflow_app_runs r
         SET status = 'running', lease_owner = $1, lease_until = $2::timestamptz, updated_at_ms = $3, updated_at = NOW()
         FROM candidate c
         WHERE r.workspace_id = c.workspace_id AND r.run_id = c.run_id
         RETURNING r.*`,
        [workerId, leaseUntil, nowMs, limit],
      );
      if (!res.rows[0]) return null;
      return {
        run: mapPgRunRow(res.rows[0]),
        actorSnapshot: (res.rows[0].actor_snapshot ?? null) as StoredActorSnapshot | null,
      };
    },

    async renewRunLease(workspaceId, runId, workerId, leaseMs) {
      const leaseUntil = new Date(Date.now() + leaseMs).toISOString();
      const res = await pool.query(
        `UPDATE workflow_app_runs
         SET lease_until = $4::timestamptz, updated_at = NOW()
         WHERE workspace_id = $1 AND run_id = $2 AND lease_owner = $3 AND status = 'running'`,
        [workspaceId, runId, workerId, leaseUntil],
      );
      return (res.rowCount ?? 0) > 0;
    },

    async updateRunProgress(workspaceId, runId, patch) {
      const sets: string[] = ['updated_at_ms = $3', 'updated_at = NOW()'];
      const params: unknown[] = [workspaceId, runId, Date.now()];
      let idx = 4;
      if (patch.status !== undefined) {
        sets.push(`status = $${idx++}`);
        params.push(patch.status);
      }
      if (patch.currentStep !== undefined) {
        sets.push(`current_step = $${idx++}`);
        params.push(patch.currentStep);
      }
      if (patch.input !== undefined) {
        sets.push(`input = $${idx++}`);
        params.push(JSON.stringify(patch.input));
      }
      if (patch.state !== undefined) {
        sets.push(`state = $${idx++}`);
        params.push(JSON.stringify(patch.state));
      }
      if (patch.errorMessage !== undefined) {
        sets.push(`error_message = $${idx++}`);
        params.push(patch.errorMessage);
      }
      if (patch.creditsCharged !== undefined) {
        sets.push(`credits_charged = $${idx++}`);
        params.push(patch.creditsCharged);
      }
      if (patch.releaseLease) {
        sets.push('lease_owner = NULL', 'lease_until = NULL');
      }
      let where = 'workspace_id = $1 AND run_id = $2';
      if (patch.expectedStatus) {
        where += ` AND status = $${idx++}`;
        params.push(patch.expectedStatus);
      }
      if (patch.expectedLeaseOwner) {
        where += ` AND lease_owner = $${idx++} AND status != 'cancelled'`;
        params.push(patch.expectedLeaseOwner);
      } else if (patch.requireUnleased) {
        where += ' AND lease_owner IS NULL';
      }
      const res = await pool.query(
        `UPDATE workflow_app_runs SET ${sets.join(', ')} WHERE ${where} RETURNING *`,
        params,
      );
      return res.rows[0] ? mapPgRunRow(res.rows[0]) : null;
    },

    async confirmRun(actor, appSlug, runId, feedback) {
      const existing = await this.getRun(actor, appSlug, runId);
      if (!existing || existing.status !== 'awaiting_confirmation') return null;
      const nowIso = new Date().toISOString();
      const nextState: WorkflowAppRunState = {
        ...existing.state,
        turnaround: existing.state.turnaround
          ? { ...existing.state.turnaround, confirmedAt: nowIso, ...(feedback ? { feedback } : {}) }
          : undefined,
        steps: existing.state.steps.map((s) =>
          s.id === 'confirm_turnaround' ? { ...s, status: 'succeeded', finishedAt: nowIso } : s,
        ),
      };
      return this.updateRunProgress(actor.workspaceId, runId, {
        status: 'queued',
        currentStep: 'shots',
        state: nextState,
        errorMessage: null,
        expectedStatus: 'awaiting_confirmation',
        releaseLease: true,
      });
    },

    async mutateRunForRequeue(actor, appSlug, runId, nextStep, mutate, mutateInput) {
      const existing = await this.getRun(actor, appSlug, runId);
      if (!existing) return null;
      if (existing.status === 'cancelled') {
        throw new WorkflowRunConflictError('Cannot requeue a cancelled run');
      }
      if (existing.status === 'queued' || existing.status === 'running') {
        throw new WorkflowRunConflictError('Run is currently active; wait for it to finish or cancel first');
      }
      const nextState = mutate(existing);
      const nextInput = mutateInput ? mutateInput(existing) : undefined;
      const updated = await this.updateRunProgress(actor.workspaceId, runId, {
        status: 'queued',
        currentStep: nextStep,
        ...(nextInput ? { input: nextInput } : {}),
        state: nextState,
        errorMessage: null,
        expectedStatus: existing.status,
        requireUnleased: true,
        releaseLease: true,
      });
      if (!updated) {
        throw new WorkflowRunConflictError('Run state changed concurrently; refresh and retry');
      }
      return updated;
    },

    async cancelRun(actor, appSlug, runId) {
      const res = await pool.query(
        `UPDATE workflow_app_runs
         SET status = 'cancelled', current_step = 'cancelled', lease_owner = NULL, lease_until = NULL,
             updated_at_ms = $4, updated_at = NOW()
         WHERE workspace_id = $1 AND app_slug = $2 AND run_id = $3
           AND status NOT IN ('succeeded','cancelled')
         RETURNING *`,
        [actor.workspaceId, appSlug, runId, Date.now()],
      );
      return res.rows[0] ? mapPgRunRow(res.rows[0]) : null;
    },
  };
}

interface MemoryRunRow {
  run: WorkflowAppRunRecord;
  actorSnapshot: StoredActorSnapshot | null;
  leaseOwner: string | null;
  leaseUntilMs: number | null;
}

export function createMemoryWorkflowAppsStore(): WorkflowAppsStore {
  const customApps = new Map<string, WorkflowAppDefinition>();
  const runs = new Map<string, MemoryRunRow>();
  const keyOf = (ws: string, id: string) => `${ws}:${id}`;

  return {
    async listApps(workspaceId) {
      const visible = [...customApps.values()].filter(
        (a) => a.workspaceId === workspaceId || (a.published && a.visibility === 'public'),
      );
      return [...BUILTIN_WORKFLOW_APPS, ...visible];
    },
    async getApp(workspaceId, slug) {
      const custom = customApps.get(slug);
      if (custom) {
        if (custom.workspaceId !== workspaceId && (!custom.published || custom.visibility === 'workspace')) {
          return null;
        }
        return custom;
      }
      return BUILTIN_WORKFLOW_APPS.find((a) => a.slug === slug) ?? null;
    },
    async createApp(actor, input) {
      const slug = normalizeSlug(input.slug || input.name) || `app-${randomUUID().slice(0, 6)}`;
      if (BUILTIN_WORKFLOW_APPS.some((a) => a.slug === slug) || customApps.has(slug)) {
        throw new Error(`Workflow app slug "${slug}" already exists`);
      }
      const now = new Date().toISOString();
      const created: WorkflowAppDefinition = {
        slug,
        name: input.name.trim(),
        headline: (input.headline ?? input.name).trim(),
        subtitle: (input.subtitle ?? '').trim(),
        category: (input.category ?? 'Custom App').trim(),
        uiMode: input.uiMode ?? 'schema_form',
        orchestratorKind: input.orchestratorKind ?? 'atomic_chain',
        designShareSlug: input.designShareSlug ?? null,
        visibility: input.visibility ?? 'unlisted_link',
        published: true,
        builtIn: false,
        workspaceId: actor.workspaceId,
        createdByUserId: actor.userId,
        config: input.config ?? {},
        createdAt: now,
        updatedAt: now,
      };
      customApps.set(slug, created);
      return created;
    },
    async listRuns(actor, appSlug, options) {
      const limit = Math.max(1, Math.min(100, options?.limit ?? 50));
      const mineOnly = options?.scope === 'mine';
      return [...runs.values()]
        .map((r) => r.run)
        .filter(
          (r) =>
            r.workspaceId === actor.workspaceId &&
            r.appSlug === appSlug &&
            (!mineOnly || r.userId === actor.userId),
        )
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .slice(0, limit);
    },
    async getRun(actor, appSlug, runId) {
      const row = runs.get(keyOf(actor.workspaceId, runId));
      return row && row.run.appSlug === appSlug ? row.run : null;
    },
    async createRuns(actor, entries) {
      const out: WorkflowAppRunRecord[] = [];
      for (const entry of entries) {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const run: WorkflowAppRunRecord = {
          runId: makeRunId(),
          batchId: entry.batchId,
          appSlug: entry.appSlug,
          workspaceId: actor.workspaceId,
          userId: actor.userId,
          title: entry.title.slice(0, 200),
          mode: entry.mode,
          status: 'queued',
          currentStep: 'queued',
          input: entry.input,
          state: entry.state,
          errorMessage: null,
          creditsCharged: 0,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        runs.set(keyOf(actor.workspaceId, run.runId), {
          run,
          actorSnapshot: entry.actorSnapshot,
          leaseOwner: null,
          leaseUntilMs: null,
        });
        out.push(run);
      }
      return out;
    },
    async countActiveRuns(workspaceId, appSlug) {
      let count = 0;
      for (const { run } of runs.values()) {
        if (
          run.workspaceId === workspaceId &&
          (!appSlug || run.appSlug === appSlug) &&
          (run.status === 'queued' || run.status === 'running')
        ) {
          count += 1;
        }
      }
      return count;
    },
    async countTodayCompleted(workspaceId, appSlug) {
      const floor = startOfTodayMs();
      let count = 0;
      for (const { run } of runs.values()) {
        if (
          run.workspaceId === workspaceId &&
          run.appSlug === appSlug &&
          run.status === 'succeeded' &&
          run.updatedAtMs >= floor
        ) {
          count += 1;
        }
      }
      return count;
    },
    async claimNextQueuedRun(workerId, leaseMs, concurrencyLimit) {
      const now = Date.now();
      const activeByWorkspace = new Map<string, number>();
      if (concurrencyLimit && concurrencyLimit > 0) {
        for (const row of runs.values()) {
          if (row.run.status === 'running' && row.leaseUntilMs !== null && row.leaseUntilMs >= now) {
            activeByWorkspace.set(
              row.run.workspaceId,
              (activeByWorkspace.get(row.run.workspaceId) ?? 0) + 1,
            );
          }
        }
      }
      const candidates = [...runs.values()]
        .filter((row) => {
          if (row.run.status === 'running' && (row.leaseUntilMs === null || row.leaseUntilMs < now)) {
            return true;
          }
          if (row.run.status !== 'queued') return false;
          if (concurrencyLimit && concurrencyLimit > 0) {
            return (activeByWorkspace.get(row.run.workspaceId) ?? 0) < concurrencyLimit;
          }
          return true;
        })
        .sort((a, b) => a.run.createdAtMs - b.run.createdAtMs);
      const next = candidates[0];
      if (!next) return null;
      next.leaseOwner = workerId;
      next.leaseUntilMs = now + leaseMs;
      next.run = {
        ...next.run,
        status: 'running',
        updatedAtMs: now,
        updatedAt: new Date(now).toISOString(),
      };
      return { run: next.run, actorSnapshot: next.actorSnapshot };
    },
    async renewRunLease(workspaceId, runId, workerId, leaseMs) {
      const row = runs.get(keyOf(workspaceId, runId));
      if (!row || row.leaseOwner !== workerId || row.run.status !== 'running') return false;
      row.leaseUntilMs = Date.now() + leaseMs;
      return true;
    },
    async updateRunProgress(workspaceId, runId, patch) {
      const row = runs.get(keyOf(workspaceId, runId));
      if (!row) return null;
      if (patch.expectedStatus && row.run.status !== patch.expectedStatus) return null;
      if (patch.expectedLeaseOwner && (row.leaseOwner !== patch.expectedLeaseOwner || row.run.status === 'cancelled')) {
        return null;
      }
      if (patch.requireUnleased && row.leaseOwner !== null) return null;
      const now = Date.now();
      row.run = {
        ...row.run,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.currentStep !== undefined ? { currentStep: patch.currentStep } : {}),
        ...(patch.input !== undefined ? { input: patch.input } : {}),
        ...(patch.state !== undefined ? { state: patch.state } : {}),
        ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {}),
        ...(patch.creditsCharged !== undefined ? { creditsCharged: patch.creditsCharged } : {}),
        updatedAtMs: now,
        updatedAt: new Date(now).toISOString(),
      };
      if (patch.releaseLease) {
        row.leaseOwner = null;
        row.leaseUntilMs = null;
      }
      return row.run;
    },
    async confirmRun(actor, appSlug, runId, feedback) {
      const existing = await this.getRun(actor, appSlug, runId);
      if (!existing || existing.status !== 'awaiting_confirmation') return null;
      const nowIso = new Date().toISOString();
      return this.updateRunProgress(actor.workspaceId, runId, {
        status: 'queued',
        currentStep: 'shots',
        state: {
          ...existing.state,
          turnaround: existing.state.turnaround
            ? { ...existing.state.turnaround, confirmedAt: nowIso, ...(feedback ? { feedback } : {}) }
            : undefined,
          steps: existing.state.steps.map((s) =>
            s.id === 'confirm_turnaround' ? { ...s, status: 'succeeded', finishedAt: nowIso } : s,
          ),
        },
        errorMessage: null,
        expectedStatus: 'awaiting_confirmation',
        releaseLease: true,
      });
    },
    async mutateRunForRequeue(actor, appSlug, runId, nextStep, mutate, mutateInput) {
      const existing = await this.getRun(actor, appSlug, runId);
      if (!existing) return null;
      if (existing.status === 'cancelled') {
        throw new WorkflowRunConflictError('Cannot requeue a cancelled run');
      }
      if (existing.status === 'queued' || existing.status === 'running') {
        throw new WorkflowRunConflictError('Run is currently active; wait for it to finish or cancel first');
      }
      const nextState = mutate(existing);
      const nextInput = mutateInput ? mutateInput(existing) : undefined;
      const updated = await this.updateRunProgress(actor.workspaceId, runId, {
        status: 'queued',
        currentStep: nextStep,
        ...(nextInput ? { input: nextInput } : {}),
        state: nextState,
        errorMessage: null,
        expectedStatus: existing.status,
        requireUnleased: true,
        releaseLease: true,
      });
      if (!updated) {
        throw new WorkflowRunConflictError('Run state changed concurrently; refresh and retry');
      }
      return updated;
    },
    async cancelRun(actor, appSlug, runId) {
      const row = runs.get(keyOf(actor.workspaceId, runId));
      if (!row || row.run.appSlug !== appSlug) return null;
      if (row.run.status === 'succeeded' || row.run.status === 'cancelled') return null;
      const now = Date.now();
      row.leaseOwner = null;
      row.leaseUntilMs = null;
      row.run = {
        ...row.run,
        status: 'cancelled',
        currentStep: 'cancelled',
        updatedAtMs: now,
        updatedAt: new Date(now).toISOString(),
      };
      return row.run;
    },
  };
}
