import { and, inArray, isNull, or, sql } from 'drizzle-orm';
import type { DbExecutor } from '../db/client.ts';
import { assetVersions, libraryQuotaLedger } from '../db/schema/index.ts';

export interface QuotaPage {
  after?: string;
  limit: number;
}

export async function quotaPageKeys(tx: DbExecutor, workspaceId: string, page?: QuotaPage) {
  if (!page) return {};
  const { after, limit } = page;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('Invalid quota batch size');
  // Include orphan ledger rows, even when the workspace no longer has any versions.
  const keys = await tx.execute(sql`
    SELECT id FROM (
      (SELECT id FROM asset_versions WHERE workspace_id = ${workspaceId}
        ${after ? sql`AND id > ${after}` : sql``} ORDER BY id LIMIT ${limit + 1})
      UNION
      (SELECT asset_version_id FROM library_quota_ledger
        WHERE workspace_id = ${workspaceId} AND state IN ('active','trash') AND asset_version_id IS NOT NULL
        ${after ? sql`AND asset_version_id > ${after}` : sql``} ORDER BY asset_version_id LIMIT ${limit + 1})
      UNION
      (SELECT id FROM library_quota_ledger
        WHERE workspace_id = ${workspaceId} AND state IN ('active','trash') AND asset_version_id IS NULL
        ${after ? sql`AND id > ${after}` : sql``} ORDER BY id LIMIT ${limit + 1})
    ) candidates ORDER BY id LIMIT ${limit + 1}
  `);
  const ids = keys.rows.slice(0, limit).map(row => String(row.id));
  return {
    versions: inArray(assetVersions.id, ids),
    ledger: or(
      inArray(libraryQuotaLedger.assetVersionId, ids),
      and(isNull(libraryQuotaLedger.assetVersionId), inArray(libraryQuotaLedger.id, ids)),
    ),
    next: keys.rows.length > limit ? ids.at(-1) : undefined,
  };
}
