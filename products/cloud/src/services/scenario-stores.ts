import { createHash } from 'node:crypto';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type {
  ScenarioBundleDownload,
  ScenarioBundleStore,
  ScenarioOwner,
  ScenarioReceipt,
  ScenarioRecordStore,
  ScenarioStoresByOwner,
  StoredScenarioBundle,
} from '../contracts/scenario-store.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { idempotencyReceipts } from '../db/schema/jobs.ts';
import { scenarioBundles, scenarioRuns } from '../db/schema/scenario-runs.ts';
import { jsonbText } from './agent-conversations.ts';
import { sessionAdvisoryLocks } from './pg-held-lock.ts';

/** How long a scenario mutation waits for another mutation by the same user, matching desktop lock behavior. */
const SCENARIO_LOCK_WAIT_MS = 30_000;
const SCENARIO_LOCK_RETRY_MS = 100;

const jsonb = (value: unknown): SQL => sql`${jsonbText(value)}::jsonb`;
const receiptHashKey = (scope: string, requestId: string): string =>
  createHash('sha256').update(`${scope}:${requestId}`).digest('hex');

export function scenarioBundleStorageKey(owner: ScenarioOwner, bundleId: string): string {
  return `workspaces/${owner.workspaceId}/scenario-bundles/${owner.userId}/${bundleId}.zip`;
}

/**
 * Keeps every user's Scenario / OpenAds workflow runs in `scenario_runs`, exported ZIP bundle metadata
 * in `scenario_bundles` (with bytes in `StoragePort`), and idempotency receipts in `idempotency_receipts`.
 * Mutations run serialized per `(workspaceId, userId)` under PostgreSQL session advisory locks.
 */
export function createPgScenarioStores(pool: Database, storage: StoragePort): ScenarioStoresByOwner {
  const locks = sessionAdvisoryLocks(pool, { waitMs: SCENARIO_LOCK_WAIT_MS, retryMs: SCENARIO_LOCK_RETRY_MS });
  const db = locks.executor;

  return {
    forOwner(owner: ScenarioOwner): ScenarioRecordStore {
      const mine = and(eq(scenarioRuns.workspaceId, owner.workspaceId), eq(scenarioRuns.userId, owner.userId))!;
      const runRow = (runId: string) => and(mine, eq(scenarioRuns.runId, runId))!;
      const receiptScope = `og-scenario:${owner.userId}`;
      const receiptRow = (scope: string, requestId: string) => and(
        eq(idempotencyReceipts.workspaceId, owner.workspaceId),
        eq(idempotencyReceipts.scope, receiptScope),
        eq(idempotencyReceipts.requestId, receiptHashKey(scope, requestId)),
      )!;

      const myBundles = and(
        eq(scenarioBundles.workspaceId, owner.workspaceId),
        eq(scenarioBundles.userId, owner.userId),
      )!;
      const bundleRow = (bundleId: string) => and(myBundles, eq(scenarioBundles.bundleId, bundleId))!;

      const bundles: ScenarioBundleStore = {
        async saveBundle({ bundleId, runId, filename, bytes, receipt }) {
          const storageKey = scenarioBundleStorageKey(owner, bundleId);
          await storage.putObject(storageKey, bytes, 'application/zip', bytes.length);
          await db().insert(scenarioBundles)
            .values(asInsert(scenarioBundles, {
              workspaceId: owner.workspaceId,
              userId: owner.userId,
              bundleId,
              runId,
              filename: filename.slice(0, 256),
              storageKey,
              sizeBytes: bytes.length,
              data: jsonb(receipt),
            }))
            .onConflictDoUpdate({
              target: [scenarioBundles.workspaceId, scenarioBundles.userId, scenarioBundles.bundleId],
              set: asUpdate(scenarioBundles, {
                filename: filename.slice(0, 256),
                storageKey,
                sizeBytes: bytes.length,
                data: jsonb(receipt),
              }),
            });
          return { storageKey };
        },

        async hasBundle(bundleId: string): Promise<boolean> {
          const [row] = await db()
            .select({ storageKey: scenarioBundles.storageKey })
            .from(scenarioBundles)
            .where(bundleRow(bundleId));
          if (!row) return false;
          const head = await storage.headObject(row.storageKey).catch(() => null);
          return Boolean(head);
        },

        async readBundleMetadata(bundleId: string): Promise<StoredScenarioBundle | null> {
          const [row] = await db()
            .select({
              bundleId: scenarioBundles.bundleId,
              runId: scenarioBundles.runId,
              filename: scenarioBundles.filename,
              sizeBytes: scenarioBundles.sizeBytes,
              storageKey: scenarioBundles.storageKey,
              data: scenarioBundles.data,
            })
            .from(scenarioBundles)
            .where(bundleRow(bundleId));
          if (!row) return null;
          return {
            bundleId: row.bundleId,
            runId: row.runId,
            filename: row.filename,
            sizeBytes: row.sizeBytes,
            storageKey: row.storageKey,
            receipt: row.data,
          };
        },

        async openBundleStream(bundleId: string): Promise<ScenarioBundleDownload | null> {
          const meta = await bundles.readBundleMetadata(bundleId);
          if (!meta) return null;
          const obj = storage.getObjectStreamIfExists
            ? await storage.getObjectStreamIfExists(meta.storageKey)
            : await storage.getObjectStream(meta.storageKey).catch(() => null);
          if (!obj) return null;
          return {
            filename: meta.filename,
            sizeBytes: obj.contentLength ?? meta.sizeBytes,
            stream: obj.stream,
          };
        },
      };

      return {
        async list() {
          const rows = await db()
            .select({ data: scenarioRuns.data })
            .from(scenarioRuns)
            .where(mine)
            .orderBy(desc(scenarioRuns.updatedAtMs));
          return rows.map(row => row.data);
        },

        async read(runId: string) {
          const [row] = await db()
            .select({ data: scenarioRuns.data })
            .from(scenarioRuns)
            .where(runRow(runId));
          return row ? row.data : null;
        },

        async save(run) {
          await db().insert(scenarioRuns)
            .values(asInsert(scenarioRuns, {
              workspaceId: owner.workspaceId,
              userId: owner.userId,
              runId: run.id,
              scenarioId: run.scenarioId,
              revision: run.revision,
              archivedAt: run.archivedAt,
              updatedAtMs: run.updatedAt,
              data: jsonb(run),
            }))
            .onConflictDoUpdate({
              target: [scenarioRuns.workspaceId, scenarioRuns.userId, scenarioRuns.runId],
              set: asUpdate(scenarioRuns, {
                scenarioId: run.scenarioId,
                revision: run.revision,
                archivedAt: run.archivedAt,
                updatedAtMs: run.updatedAt,
                data: jsonb(run),
                updatedAt: sql`now()`,
              }),
            });
        },

        async readReceipt(scope: string, requestId: string): Promise<ScenarioReceipt | null> {
          const [row] = await db()
            .select({
              inputHash: idempotencyReceipts.inputHash,
              payload: idempotencyReceipts.responsePayload,
            })
            .from(idempotencyReceipts)
            .where(receiptRow(scope, requestId));
          if (!row) return null;
          return {
            inputHash: row.inputHash,
            result: (row.payload as { result?: unknown } | null)?.result,
          };
        },

        async writeReceipt(scope: string, requestId: string, receipt: ScenarioReceipt): Promise<void> {
          await db().insert(idempotencyReceipts)
            .values(asInsert(idempotencyReceipts, {
              workspaceId: owner.workspaceId,
              scope: receiptScope,
              requestId: receiptHashKey(scope, requestId),
              inputHash: receipt.inputHash,
              state: 'completed',
              responsePayload: jsonb({ result: receipt.result }),
            }))
            .onConflictDoNothing();
        },

        withLock<T>(work: () => Promise<T>): Promise<T> {
          return locks.withLock(
            `og-scenario:${owner.workspaceId}:${owner.userId}`,
            work,
            'Timed out waiting for another change to your workflow runs',
          );
        },

        bundles,
      };
    },
  };
}
