/**
 * Workspace library storage quota ledger (OPEND-8106).
 *
 * - `library_quota_ledger` holds one row per library version; `active` + `trash` rows count toward the plan quota.
 * - `library_quota_reservations` holds short-lived capacity holds (upload tickets). They are taken and checked under a
 *   per-workspace `pg_advisory_xact_lock`, so concurrent requests cannot jointly oversubscribe a workspace, and they
 *   stop counting once `expires_at` passes (timeout release) without needing a sweeper to run first.
 * - Enforcement is opt-in (`LIBRARY_QUOTA_HARD_BLOCK_ENABLED`); usage reporting and ledger sync are always on.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database, DbExecutor } from '../db/client.ts';
import { CloudError } from '../contracts/errors.ts';
import { libraryQuotaLedger, libraryQuotaReservations, workspaces } from '../db/schema/index.ts';
import type { AuthContext } from '../contracts/auth.ts';
import {
  DEFAULT_LIBRARY_QUOTA_SETTINGS,
  libraryQuotaSettingsFromConfig,
  quotaForPlan,
  type LibraryQuotaConfigInput,
  type LibraryQuotaModality,
  type LibraryQuotaSettings,
} from './library-quota-config.ts';
import { quotaPageKeys, type QuotaPage } from './library-quota-batch.ts';
import { gatewayCallContextFromAuth, type GatewayCallContext, type GatewayBillingSummary } from './model-gateway.ts';

/** Anything that may expose the platform gateway's billing summary (the worker's gateway port is narrower). */
type BillingSummarySource = {
  getBillingSummary?: (ctx: GatewayCallContext) => Promise<GatewayBillingSummary>;
};

export type LibraryWarningLevel = 'normal' | 'warning' | 'critical' | 'exceeded';

export interface LibraryUsageDto {
  workspaceId: string;
  plan: string;
  /** `null` while billing is unavailable: the quota is then unknown, never assumed Free or unlimited. */
  quotaBytes: number | null;
  limitBytes: number | null;
  usedBytes: number;
  activeBytes: number;
  trashBytes: number;
  reservedBytes: number;
  fileCount: number;
  activeFileCount: number;
  trashFileCount: number;
  usageRatio: number;
  warningLevel: LibraryWarningLevel;
  hardBlockEnabled: boolean;
  hardBlocked: boolean;
  billingStatus: 'ok' | 'unavailable';
  source: 'ledger';
  asOf: string;
}

export interface LibraryQuotaExceededDetails extends Record<string, unknown> {
  quotaBytes: number;
  usedBytes: number;
  activeBytes: number;
  trashBytes: number;
  reservedBytes: number;
  requiredBytes: number;
  availableBytes: number;
  warningLevel: LibraryWarningLevel;
  suggestedAction: 'empty_trash' | 'upgrade';
}

type UsageInput = Pick<LibraryUsageDto, 'usedBytes' | 'activeBytes' | 'trashBytes' | 'reservedBytes' | 'warningLevel'> & {
  quotaBytes: number;
};

export function warningLevelFor(ratio: number, settings: LibraryQuotaSettings): LibraryWarningLevel {
  if (ratio >= 1) return 'exceeded';
  if (ratio >= settings.criticalRatio) return 'critical';
  if (ratio >= settings.warningRatio) return 'warning';
  return 'normal';
}

/** Pure capacity decision: `null` when the request fits (or enforcement is off), error details otherwise. */
export function quotaDecision(
  usage: UsageInput,
  requiredBytes: number,
  hardBlockEnabled: boolean,
): LibraryQuotaExceededDetails | null {
  const availableBytes = Math.max(0, usage.quotaBytes - usage.usedBytes - usage.reservedBytes);
  if (!hardBlockEnabled || requiredBytes <= availableBytes) return null;
  return {
    quotaBytes: usage.quotaBytes,
    usedBytes: usage.usedBytes,
    activeBytes: usage.activeBytes,
    trashBytes: usage.trashBytes,
    reservedBytes: usage.reservedBytes,
    requiredBytes,
    availableBytes,
    warningLevel: usage.warningLevel,
    suggestedAction: usage.trashBytes > 0 ? 'empty_trash' : 'upgrade',
  };
}

export function libraryQuotaExceededError(details: LibraryQuotaExceededDetails): CloudError {
  return new CloudError('LIBRARY_QUOTA_EXCEEDED', 'Library storage quota exceeded', {
    status: 413,
    applied: false,
    details,
  });
}

function toNumber(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Serializes quota-affecting work for one workspace for the rest of the transaction. */
export async function lockWorkspaceLibraryQuota(tx: DbExecutor, workspaceId: string): Promise<void> {
  if (typeof tx.execute !== 'function') return;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`library-quota:${workspaceId}`}, 0))`);
}

async function ledgerTotals(db: DbExecutor, workspaceId: string, excludeVersionId?: string) {
  const rows = await db
    .select({
      state: libraryQuotaLedger.state,
      bytes: sql<string>`coalesce(sum(${libraryQuotaLedger.sizeBytes}), 0)`,
      count: sql<string>`count(*)`,
    })
    .from(libraryQuotaLedger)
    .where(and(
      eq(libraryQuotaLedger.workspaceId, workspaceId), inArray(libraryQuotaLedger.state, ['active', 'trash']),
      excludeVersionId ? sql`${libraryQuotaLedger.assetVersionId} IS DISTINCT FROM ${excludeVersionId}` : undefined,
    ))
    .groupBy(libraryQuotaLedger.state);
  const active = rows.find((row) => row.state === 'active');
  const trash = rows.find((row) => row.state === 'trash');
  return {
    activeBytes: toNumber(active?.bytes),
    trashBytes: toNumber(trash?.bytes),
    activeFileCount: toNumber(active?.count),
    trashFileCount: toNumber(trash?.count),
  };
}

export async function heldReservationBytes(db: DbExecutor, workspaceId: string, excludeRequestId?: string): Promise<number> {
  const conditions = [
    eq(libraryQuotaReservations.workspaceId, workspaceId),
    eq(libraryQuotaReservations.state, 'active'),
    sql`${libraryQuotaReservations.expiresAt} > now()`,
  ];
  if (excludeRequestId) conditions.push(sql`${libraryQuotaReservations.requestId} <> ${excludeRequestId}`);
  const [row] = await db
    .select({ bytes: sql<string>`coalesce(sum(${libraryQuotaReservations.reservedBytes}), 0)` })
    .from(libraryQuotaReservations)
    .where(and(...conditions));
  return toNumber(row?.bytes);
}

/** Usage of a workspace whose plan (and therefore quota) is known. */
export type KnownQuotaUsage = LibraryUsageDto & { quotaBytes: number; limitBytes: number };

export async function getLibraryUsage(
  db: DbExecutor,
  workspaceId: string,
  plan: string,
  settings: LibraryQuotaSettings,
  options: { excludeReservationRequestId?: string } = {},
): Promise<KnownQuotaUsage> {
  const totals = await ledgerTotals(db, workspaceId);
  const reservedBytes = await heldReservationBytes(db, workspaceId, options.excludeReservationRequestId);
  const quotaBytes = quotaForPlan(plan, settings, workspaceId);
  const usedBytes = totals.activeBytes + totals.trashBytes;
  const usageRatio = quotaBytes > 0 ? usedBytes / quotaBytes : 1;
  const warningLevel = warningLevelFor(usageRatio, settings);
  return {
    workspaceId,
    plan,
    quotaBytes,
    limitBytes: quotaBytes,
    usedBytes,
    activeBytes: totals.activeBytes,
    trashBytes: totals.trashBytes,
    reservedBytes,
    fileCount: totals.activeFileCount + totals.trashFileCount,
    activeFileCount: totals.activeFileCount,
    trashFileCount: totals.trashFileCount,
    usageRatio,
    warningLevel,
    hardBlockEnabled: settings.hardBlockEnabled,
    hardBlocked: settings.hardBlockEnabled && warningLevel === 'exceeded',
    billingStatus: 'ok',
    source: 'ledger',
    asOf: new Date().toISOString(),
  };
}

/**
 * Usage for display. While billing is unavailable the plan is `unknown` and the quota is `null`: the workspace is
 * neither treated as Free nor as unlimited, and nothing is hard-blocked.
 */
export async function getLibraryUsageForDisplay(
  db: DbExecutor,
  workspaceId: string,
  plan: string | null,
  settings: LibraryQuotaSettings,
): Promise<LibraryUsageDto> {
  if (plan !== null) return getLibraryUsage(db, workspaceId, plan, settings);
  const totals = await ledgerTotals(db, workspaceId);
  const reservedBytes = await heldReservationBytes(db, workspaceId);
  return {
    workspaceId,
    plan: 'unknown',
    quotaBytes: null,
    limitBytes: null,
    usedBytes: totals.activeBytes + totals.trashBytes,
    activeBytes: totals.activeBytes,
    trashBytes: totals.trashBytes,
    reservedBytes,
    fileCount: totals.activeFileCount + totals.trashFileCount,
    activeFileCount: totals.activeFileCount,
    trashFileCount: totals.trashFileCount,
    usageRatio: 0,
    warningLevel: 'normal',
    hardBlockEnabled: settings.hardBlockEnabled,
    hardBlocked: false,
    billingStatus: 'unavailable',
    source: 'ledger',
    asOf: new Date().toISOString(),
  };
}

export interface ReserveLibraryCapacityInput {
  workspaceId: string;
  plan: string;
  requestId: string;
  sizeBytes: number;
  settings: LibraryQuotaSettings;
  jobId?: string | null;
}

/**
 * Atomically checks capacity and, when it fits, records a capacity hold that expires after the configured TTL.
 * Re-reserving the same `requestId` refreshes the hold instead of double counting it.
 */
export async function reserveLibraryCapacity(db: Database, input: ReserveLibraryCapacityInput): Promise<string | null> {
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 0) {
    throw new CloudError('INVALID_ARGUMENT', 'sizeBytes must be a non-negative integer', { status: 400 });
  }
  return db.transaction(async (tx) => {
    await lockWorkspaceLibraryQuota(tx, input.workspaceId);
    await releaseExpiredLibraryReservations(tx, input.workspaceId);
    const usage = await getLibraryUsage(tx, input.workspaceId, input.plan, input.settings, {
      excludeReservationRequestId: input.requestId,
    });
    const exceeded = quotaDecision(usage, input.sizeBytes, input.settings.hardBlockEnabled);
    if (exceeded) throw libraryQuotaExceededError(exceeded);
    const quotaLimitBytes = quotaForPlan(input.plan, input.settings, input.workspaceId);
    // expires_at is computed on the database clock so it agrees with the `now()` used by every expiry check.
    const result = await tx.execute(sql`
      INSERT INTO library_quota_reservations
        (workspace_id, request_id, reserved_bytes, quota_limit_bytes, job_id, state, expires_at)
      VALUES
        (${input.workspaceId}, ${input.requestId}, ${input.sizeBytes}, ${quotaLimitBytes}, ${input.jobId ?? null}, 'active',
         now() + make_interval(secs => ${input.settings.reservationTtlSec}::double precision))
      ON CONFLICT (workspace_id, request_id) DO UPDATE SET
        reserved_bytes = EXCLUDED.reserved_bytes,
        quota_limit_bytes = EXCLUDED.quota_limit_bytes,
        job_id = EXCLUDED.job_id,
        state = 'active',
        expires_at = EXCLUDED.expires_at,
        updated_at = now()
      RETURNING id, expires_at
    `);
    const row = (result.rows as Array<{ id: string; expires_at: Date }>)[0];
    return row?.id ?? null;
  });
}

/** Read-only capacity check under the workspace lock (no hold is taken). */
export async function assertLibraryCapacity(
  db: DbExecutor,
  input: Omit<ReserveLibraryCapacityInput, 'requestId'>,
): Promise<void> {
  if (!input.settings.hardBlockEnabled) return;
  const check = async (tx: DbExecutor) => {
    await lockWorkspaceLibraryQuota(tx, input.workspaceId);
    const usage = await getLibraryUsage(tx, input.workspaceId, input.plan, input.settings);
    const exceeded = quotaDecision(usage, input.sizeBytes, true);
    if (exceeded) throw libraryQuotaExceededError(exceeded);
  };
  if ('transaction' in db && typeof db.transaction === 'function') {
    await db.transaction((tx) => check(tx));
  } else {
    await check(db);
  }
}

/** Housekeeping: flips elapsed holds to `expired`. Expired holds already stop counting without this. */
export async function releaseExpiredLibraryReservations(
  db: DbExecutor,
  workspaceId: string,
): Promise<number> {
  const result = await db.execute(sql`
    UPDATE library_quota_reservations
    SET state = 'expired', updated_at = now()
    WHERE workspace_id = ${workspaceId} AND state = 'active' AND expires_at <= now()
    RETURNING id
  `);
  const rows = result.rows as Array<{ id: string }>;
  return rows.length;
}

export interface LibraryLedgerReconcileResult {
  workspaceId: string;
  repaired: boolean;
  driftBytes: number;
  driftFiles: number;
  missingRows: number;
  staleRows: number;
  mismatchedRows: number;
  next?: string;
  checkedAt: string;
}

/**
 * Compares the ledger against the authoritative `asset_versions` rows of a workspace and, with `repair`, fixes the
 * ledger: inserts missing rows, corrects size/state, and releases rows whose version no longer exists.
 * Drift is reported as ledger minus truth (positive: ledger over-counts).
 */
export async function reconcileWorkspaceLibraryLedger(
  db: Database,
  workspaceId: string,
  options: { repair?: boolean; page?: QuotaPage } = {},
): Promise<LibraryLedgerReconcileResult> {
  const repair = options.repair === true;
  const attempt = () => db.transaction(async (tx) => {
    if (repair) {
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
      await lockWorkspaceLibraryQuota(tx, workspaceId);
      // A new version can supersede a different asset on the same Shelf path. Serialize its workspace FK check.
      await tx.execute(sql`SELECT id FROM workspaces WHERE id = ${workspaceId} FOR UPDATE`);
    }
    const page = await quotaPageKeys(tx, workspaceId, options.page);
    const scope = sql`asset_versions.workspace_id = ${workspaceId} AND ${page.versions ?? sql`true`}`;
    if (repair) {
      // Take a fresh READ COMMITTED snapshot after concurrent trash, restore, resize or delete finishes.
      await tx.execute(sql`
        SELECT asset_versions.id FROM asset_versions JOIN assets ON assets.id = asset_versions.asset_id
        WHERE ${scope} ORDER BY assets.id, asset_versions.id FOR UPDATE OF assets, asset_versions
      `);
    }
    const truthRows = (await tx.execute(sql`
      SELECT av.id AS version_id, av.asset_id, av.size_bytes, av.shelf_project_id, av.shelf_path,
             CASE WHEN a.trashed THEN 'trash' ELSE 'active' END AS state
      FROM (SELECT * FROM asset_versions WHERE ${scope}) av
      JOIN assets a ON a.id = av.asset_id
      LEFT JOIN library_quota_ledger own ON own.asset_version_id = av.id
      WHERE (own.state IS NULL OR own.state IN ('active','trash'))
        AND NOT EXISTS (
          SELECT 1 FROM asset_versions newer WHERE newer.workspace_id = av.workspace_id
            AND newer.shelf_project_id = av.shelf_project_id AND newer.shelf_path = av.shelf_path
            AND (newer.created_at, newer.id) > (av.created_at, av.id)
        )
        AND (own.id IS NOT NULL OR NOT EXISTS (
          SELECT 1 FROM library_quota_ledger retired WHERE retired.workspace_id = av.workspace_id
            AND retired.shelf_project_id = av.shelf_project_id AND retired.shelf_path = av.shelf_path
            AND retired.state IN ('released','pending_delete')
        ))
    `)).rows as Array<{
      version_id: string;
      asset_id: string;
      size_bytes: string | number;
      shelf_project_id: string | null;
      shelf_path: string | null;
      state: 'active' | 'trash';
    }>;
    const ledgerRows = await tx
      .select()
      .from(libraryQuotaLedger)
      .where(and(eq(libraryQuotaLedger.workspaceId, workspaceId), inArray(libraryQuotaLedger.state, ['active', 'trash']), page.ledger));

    const truthByVersion = new Map(truthRows.map((row) => [row.version_id, row]));
    const ledgerByVersion = new Map(
      ledgerRows.filter((row) => row.assetVersionId).map((row) => [row.assetVersionId as string, row]),
    );
    const truthBytes = truthRows.reduce((sum, row) => sum + toNumber(row.size_bytes), 0);
    const ledgerBytes = ledgerRows.reduce((sum, row) => sum + toNumber(row.sizeBytes), 0);

    const missing = truthRows.filter((row) => !ledgerByVersion.has(row.version_id));
    const stale = ledgerRows.filter((row) => !row.assetVersionId || !truthByVersion.has(row.assetVersionId));
    const mismatched = ledgerRows.filter((row) => {
      const truth = row.assetVersionId ? truthByVersion.get(row.assetVersionId) : undefined;
      return truth && (toNumber(truth.size_bytes) !== toNumber(row.sizeBytes) || truth.state !== row.state
        || truth.shelf_project_id !== row.shelfProjectId || truth.shelf_path !== row.shelfPath || truth.asset_id !== row.assetId);
    });

    if (repair) {
      const changes = [...missing, ...mismatched.map(row => truthByVersion.get(row.assetVersionId!)!)];
      if (changes.length) {
        await tx.execute(sql`
          INSERT INTO library_quota_ledger (workspace_id, asset_id, asset_version_id, size_bytes, state, shelf_project_id, shelf_path)
          SELECT ${workspaceId}, asset_id, version_id, size_bytes, state, shelf_project_id, shelf_path
          FROM jsonb_to_recordset(${JSON.stringify(changes)}::jsonb) AS batch(
            asset_id uuid, version_id uuid, size_bytes bigint, state text, shelf_project_id text, shelf_path text)
          ON CONFLICT (asset_version_id) DO UPDATE SET
            asset_id = excluded.asset_id, size_bytes = excluded.size_bytes, state = excluded.state,
            shelf_project_id = excluded.shelf_project_id, shelf_path = excluded.shelf_path, updated_at = now()
          WHERE library_quota_ledger.state IN ('active','trash')
        `);
      }
      if (stale.length > 0) {
        const staleIds = stale.map((row) => row.id);
        await tx.execute(sql`
          UPDATE library_quota_ledger
          SET state = 'released', updated_at = now()
          WHERE id IN (${sql.join(staleIds.map((id) => sql`${id}::uuid`), sql`, `)})
        `);
      }
    }

    return {
      workspaceId,
      repaired: repair,
      driftBytes: ledgerBytes - truthBytes,
      driftFiles: ledgerRows.length - truthRows.length,
      missingRows: missing.length,
      staleRows: stale.length,
      mismatchedRows: mismatched.length,
      next: page.next,
      checkedAt: new Date().toISOString(),
    };
  }, repair ? { isolationLevel: 'read committed' } : { isolationLevel: 'repeatable read', accessMode: 'read only' });

  // Retry complete transactions when writers acquire their row locks in a different order.
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      const code = (error as { code?: string; cause?: { code?: string } }).code
        ?? (error as { cause?: { code?: string } }).cause?.code;
      if ((code !== '40001' && code !== '40P01') || tries >= 5) throw error;
    }
  }
}

export interface LibraryQuotaGuard {
  readonly settings: LibraryQuotaSettings;
  /** Plan name used for quota lookup, or `null` when billing is unavailable (never mapped to Free or unlimited). */
  resolvePlan(ctx: GatewayCallContext): Promise<string | null>;
  /** Pre-billing capacity interception for work whose result size is only estimated (import, generation). */
  assertCapacity(ctx: GatewayCallContext, requiredBytes: number, executor?: DbExecutor): Promise<void>;
  /** `assertCapacity` with the configured size estimate of one generated file of `modality`. */
  assertGeneration(ctx: GatewayCallContext, modality: LibraryQuotaModality): Promise<void>;
  reserveGeneration(ctx: GatewayCallContext, jobId: string, modality: LibraryQuotaModality): Promise<boolean>;
  /** Capacity check for a URL import of unknown size. */
  assertImport(auth: AuthContext, executor?: DbExecutor): Promise<void>;
  /** Capacity check plus an expiring hold keyed by `requestId`. Returns whether a hold was taken. */
  reserve(ctx: GatewayCallContext, requestId: string, requiredBytes: number): Promise<boolean>;
  /** Hold for an upload ticket. Project-media holds stay active until library_copy settles them. */
  reserveUpload(auth: AuthContext, uploadId: string, requiredBytes: number): Promise<boolean>;
  /**
   * Quota gate for an upload ticket. Library uploads reserve space. Project media uploads are copied into the
   * library afterwards (`library_copy`), so they reserve too; an instant (CAS) commit has no ticket to settle a
   * hold, so it only gets the capacity check.
   */
  gateUpload(auth: AuthContext, uploadId: string, upload: LibraryUploadGate): Promise<void>;
}

export async function resolveWorkerLibraryQuotaLimit(
  db: Database,
  guard: LibraryQuotaGuard | undefined,
  workspaceId: string,
): Promise<number | null> {
  if (!guard || !guard.settings.hardBlockEnabled) return null;
  let externalWorkspaceId: string | undefined;
  try {
    const rows = await db.select({ externalWorkspaceId: workspaces.externalWorkspaceId }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
    externalWorkspaceId = rows[0]?.externalWorkspaceId ?? undefined;
  } catch {
    externalWorkspaceId = undefined;
  }
  const plan = await guard.resolvePlan({ workspaceId, externalWorkspaceId });
  return plan === null ? null : quotaForPlan(plan, guard.settings, workspaceId);
}

export async function hasLibraryCopyReservation(db: DbExecutor, workspaceId: string, sourceId: string, reservationRequestId?: string): Promise<boolean> {
  if (typeof db.execute !== 'function') return false;
  const result = await db.execute(sql`SELECT 1 FROM library_quota_reservations
    WHERE workspace_id = ${workspaceId} AND request_id = ${reservationRequestId ?? `project-upload:${sourceId}`}
      AND state IN ('active', 'expired') LIMIT 1`);
  return Boolean((result as unknown as { rows?: unknown[] }).rows?.length);
}

export async function refreshWorkerQuotaReservation(
  db: Database,
  guard: LibraryQuotaGuard | undefined,
  workspaceId: string,
  requestId: string,
  sizeBytes: number,
  reservationTtlSec: number | undefined,
  hardBlockEnabled: boolean | undefined,
  explicitLimit: number | undefined,
  failOpen: boolean | undefined,
): Promise<boolean> {
  if (!hardBlockEnabled) return true;
  let limit = explicitLimit;
  if (limit === undefined && guard && !(await hasLibraryCopyReservation(db, workspaceId, requestId, requestId))) {
    limit = await resolveWorkerLibraryQuotaLimit(db, guard, workspaceId) ?? undefined;
  }
  return refreshLibraryCopyReservationLocked(db, workspaceId, requestId, sizeBytes, reservationTtlSec, limit, true, failOpen, requestId);
}

export interface LibraryUploadGate {
  purpose: string;
  mimeType: string;
  sizeBytes: number;
  instantCommit: boolean;
}

export function createLibraryQuotaGuard(deps: {
  db: Database;
  gateway?: object;
  config?: LibraryQuotaConfigInput;
  logger?: { warn(message: string, meta?: Record<string, unknown>): void };
}): LibraryQuotaGuard {
  const { db } = deps;
  const settings = deps.config ? libraryQuotaSettingsFromConfig(deps.config) : DEFAULT_LIBRARY_QUOTA_SETTINGS;
  const gateway = deps.gateway as BillingSummarySource | undefined;

  const billingUnavailable = (ctx: GatewayCallContext, reason: string): string | null => {
    // Billing outages are surfaced loudly: fail_open lets the work through, fail_closed treats the workspace as Free.
    deps.logger?.warn('library quota: billing unavailable, plan unknown', {
      workspaceId: ctx.workspaceId,
      reason,
      policy: settings.billingUnavailablePolicy,
    });
    return settings.billingUnavailablePolicy === 'fail_closed' ? 'free' : null;
  };

  const resolvePlan = async (ctx: GatewayCallContext): Promise<string | null> => {
    if (!gateway?.getBillingSummary) return billingUnavailable(ctx, 'no_billing_source');
    try {
      const billing = await gateway.getBillingSummary(ctx);
      if (!billing || billing.unavailable || billing.plan === 'unknown') return billingUnavailable(ctx, 'unavailable');
      return billing.plan;
    } catch {
      return billingUnavailable(ctx, 'error');
    }
  };

  const guard: LibraryQuotaGuard = {
    settings,
    resolvePlan,
    async assertCapacity(ctx, requiredBytes, executor) {
      if (!settings.hardBlockEnabled) return;
      const plan = await resolvePlan(ctx);
      if (plan === null) return;
      await assertLibraryCapacity(executor ?? db, { workspaceId: ctx.workspaceId, plan, sizeBytes: requiredBytes, settings });
    },
    assertGeneration: (ctx, modality) => guard.assertCapacity(ctx, settings.generationEstimateBytes[modality]),
    reserveGeneration: (ctx, jobId, modality) => guard.reserve(ctx, `generation:${jobId}`, settings.generationEstimateBytes[modality]),
    assertImport: (auth, executor) => guard.assertCapacity(gatewayCallContextFromAuth(auth), 1, executor),
    async reserve(ctx, requestId, requiredBytes) {
      if (!settings.hardBlockEnabled) return false;
      const plan = await resolvePlan(ctx);
      if (plan === null) return false;
      await reserveLibraryCapacity(db, { workspaceId: ctx.workspaceId, plan, requestId, sizeBytes: requiredBytes, settings });
      return true;
    },
    reserveUpload: (auth, uploadId, requiredBytes) =>
      guard.reserve(gatewayCallContextFromAuth(auth), `upload:${uploadId}`, requiredBytes),
    async gateUpload(auth, uploadId, upload) {
      const copiedToLibrary = upload.purpose === 'project_asset';
      if (upload.purpose !== 'library_asset' && !copiedToLibrary) return;
      if (copiedToLibrary) {
        const ctx = gatewayCallContextFromAuth(auth);
        if (!settings.hardBlockEnabled) return;
        const plan = await resolvePlan(ctx);
        if (plan === null) return;
        await reserveLibraryCapacity(db, {
          workspaceId: ctx.workspaceId,
          plan,
          requestId: `project-upload:${uploadId}`,
          sizeBytes: upload.sizeBytes,
          settings,
        });
        return;
      }
      await guard.reserveUpload(auth, uploadId, upload.sizeBytes);
    },
  };
  return guard;
}

/** Settles a project-media hold after its asynchronous library_copy outcome is known. */
export async function settleLibraryCopyReservation(
  db: DbExecutor,
  workspaceId: string,
  sourceId: string,
  state: 'committed' | 'released',
): Promise<void> {
  if (typeof db.execute !== 'function') return;
  await db.execute(sql`
    UPDATE library_quota_reservations
    SET state = ${state}, updated_at = now()
    WHERE workspace_id = ${workspaceId}
      AND request_id = ${`project-upload:${sourceId}`}
      AND state = 'active'
  `);
}

export async function settleLibraryQuotaReservation(
  db: DbExecutor,
  workspaceId: string,
  requestId: string,
  state: 'committed' | 'released',
): Promise<void> {
  if (typeof db.execute !== 'function') return;
  await db.execute(sql`UPDATE library_quota_reservations SET state = ${state}, updated_at = now()
    WHERE workspace_id = ${workspaceId} AND request_id = ${requestId} AND state = 'active'`);
}

export async function settleLibraryCopyReservationLocked(
  db: Database,
  workspaceId: string,
  sourceId: string,
): Promise<void> {
  if (typeof db.transaction !== 'function') {
    await settleLibraryCopyReservation(db, workspaceId, sourceId, 'released');
    return;
  }
  await db.transaction(async (tx) => {
    if (typeof tx.execute !== 'function') {
      await settleLibraryCopyReservation(db, workspaceId, sourceId, 'released');
      return;
    }
    await lockWorkspaceLibraryQuota(tx, workspaceId);
    await settleLibraryCopyReservation(tx, workspaceId, sourceId, 'released');
  });
}

/** Revalidates a project-media hold after probing and extends it across queue delay. */
export async function refreshLibraryCopyReservation(
  db: DbExecutor,
  workspaceId: string,
  sourceId: string,
  sizeBytes: number,
  reservationTtlSec = DEFAULT_LIBRARY_QUOTA_SETTINGS.reservationTtlSec,
  quotaLimitBytes?: number,
  hardBlockEnabled = false,
  failOpen = true,
  reservationRequestId?: string,
): Promise<boolean> {
  if (typeof db.execute !== 'function') return true;
  const requestId = reservationRequestId ?? `project-upload:${sourceId}`;
  const lookup = await db.execute(sql`SELECT state, quota_limit_bytes FROM library_quota_reservations
    WHERE workspace_id = ${workspaceId} AND request_id = ${requestId} LIMIT 1`);
  const row = (lookup as unknown as { rows?: Array<{ state: string; quota_limit_bytes: number | null }> }).rows?.[0];
  const effectiveLimit = quotaLimitBytes ?? row?.quota_limit_bytes ?? null;
  if (!row) {
    if (!hardBlockEnabled) return true;
    if (effectiveLimit === null) return failOpen;
    const capacity = await db.execute(sql`
      WITH usage AS (
        SELECT coalesce(sum(CASE WHEN state IN ('active', 'trash') THEN size_bytes ELSE 0 END), 0) AS used_bytes
        FROM library_quota_ledger WHERE workspace_id = ${workspaceId}
      ), held AS (
        SELECT coalesce(sum(reserved_bytes), 0) AS held_bytes
        FROM library_quota_reservations
        WHERE workspace_id = ${workspaceId} AND state = 'active' AND expires_at > now()
      )
      SELECT (SELECT used_bytes FROM usage) + (SELECT held_bytes FROM held) + ${sizeBytes} <= ${effectiveLimit} AS available
    `);
    const available = Array.isArray(capacity)
      ? (capacity[0] as { available?: boolean | string | number } | undefined)?.available
      : (capacity as unknown as { rows?: Array<{ available?: boolean | string | number }> }).rows?.[0]?.available;
    return available === true || available === 't' || available === 1;
  }
  if (row.state === 'released' && effectiveLimit === null) return failOpen;
  const result = await db.execute(sql`
    WITH usage AS (
      SELECT coalesce(sum(CASE WHEN state IN ('active', 'trash') THEN size_bytes ELSE 0 END), 0) AS used_bytes
      FROM library_quota_ledger WHERE workspace_id = ${workspaceId}
    ), held AS (
      SELECT coalesce(sum(reserved_bytes), 0) AS held_bytes
      FROM library_quota_reservations
      WHERE workspace_id = ${workspaceId} AND state = 'active'
        AND expires_at > now()
        AND request_id <> ${requestId}
    )
    UPDATE library_quota_reservations
    SET reserved_bytes = ${sizeBytes},
        quota_limit_bytes = ${effectiveLimit},
        state = 'active',
        expires_at = now() + make_interval(secs => ${reservationTtlSec}::double precision),
        updated_at = now()
    WHERE workspace_id = ${workspaceId}
      AND request_id = ${requestId}
      AND state IN ('active', 'expired', 'released')
      AND (SELECT used_bytes FROM usage) + (SELECT held_bytes FROM held) + ${sizeBytes} <= ${effectiveLimit}
    RETURNING id
  `);
  if (Array.isArray(result)) return result.length > 0;
  const updated = (result as { rowCount?: number; rows?: unknown[] }).rowCount !== undefined
    ? (result as { rowCount: number }).rowCount > 0
    : Boolean((result as { rows?: unknown[] }).rows?.length);
  if (!updated) {
    await db.execute(sql`
      UPDATE library_quota_reservations SET state = 'released', updated_at = now()
      WHERE workspace_id = ${workspaceId} AND request_id = ${requestId} AND state IN ('active', 'expired', 'released')
    `);
  }
  return updated;
}

export async function refreshLibraryCopyReservationLocked(
  db: Database,
  workspaceId: string,
  sourceId: string,
  sizeBytes: number,
  reservationTtlSec?: number,
  quotaLimitBytes?: number,
  hardBlockEnabled = false,
  failOpen = true,
  reservationRequestId?: string,
): Promise<boolean> {
  if (typeof db.transaction !== 'function') {
    return refreshLibraryCopyReservation(db, workspaceId, sourceId, sizeBytes, reservationTtlSec, quotaLimitBytes, hardBlockEnabled, failOpen, reservationRequestId);
  }
  return db.transaction(async (tx) => {
    if (typeof tx.execute !== 'function') return refreshLibraryCopyReservation(db, workspaceId, sourceId, sizeBytes, reservationTtlSec, quotaLimitBytes, hardBlockEnabled, failOpen, reservationRequestId);
    await lockWorkspaceLibraryQuota(tx, workspaceId);
    return refreshLibraryCopyReservation(
      tx,
      workspaceId,
      sourceId,
      sizeBytes,
      reservationTtlSec,
      quotaLimitBytes,
      hardBlockEnabled,
      failOpen,
      reservationRequestId,
    );
  });
}

// Direct uploads settle their hold through the ticket trigger. Keep this check
// read-only so no reservation or ticket row is locked before the target asset.
async function uploadFits(
  tx: DbExecutor, workspaceId: string, upload: { id: string; versionId: string },
  sizeBytes: number, limit: number | undefined, failOpen: boolean,
) {
  const key = `upload:${upload.id}`;
  if (limit === undefined) {
    // A more recently issued upload can reflect a downgrade since this ticket.
    // Scope other tickets' recorded limits to their original reservation lifetime.
    const { rows } = await tx.execute<{ quota_limit_bytes: string }>(sql`
      SELECT quota_limit_bytes FROM library_quota_reservations
      WHERE workspace_id = ${workspaceId} AND request_id LIKE 'upload:%' AND quota_limit_bytes IS NOT NULL
        AND (request_id = ${key} OR (state IN ('active', 'committed') AND expires_at > now()))
      ORDER BY created_at DESC, quota_limit_bytes ASC LIMIT 1
    `);
    if (!rows.length) return failOpen;
    limit = Number(rows[0].quota_limit_bytes);
  }
  // Replayed jobs write the same deterministic version. Do not count it twice.
  const used = await ledgerTotals(tx, workspaceId, upload.versionId);
  const held = await heldReservationBytes(tx, workspaceId, key);
  return used.activeBytes + used.trashBytes + held + sizeBytes <= limit;
}

export async function enforceLibraryQuotaAtCommit(
  tx: DbExecutor,
  workspaceId: string,
  requestId: string,
  sizeBytes: number,
  reservationTtlSec?: number,
  quotaLimitBytes?: number,
  hardBlockEnabled = false,
  failOpen = true,
  upload?: { id: string; versionId: string },
): Promise<void> {
  await lockWorkspaceLibraryQuota(tx, workspaceId);
  const allowed = upload
    ? await uploadFits(tx, workspaceId, upload, sizeBytes, quotaLimitBytes, failOpen)
    : await refreshLibraryCopyReservation(
        tx, workspaceId, requestId, sizeBytes, reservationTtlSec, quotaLimitBytes, hardBlockEnabled, failOpen,
      );
  if (!allowed && hardBlockEnabled) {
    throw new CloudError('LIBRARY_QUOTA_EXCEEDED', 'Library quota is full', { status: 413 });
  }
}
