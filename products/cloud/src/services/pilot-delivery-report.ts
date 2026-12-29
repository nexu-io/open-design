import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db/client.ts';

/**
 * Closed Beijing cohorts only. Keep a full day on either side of the 28 days
 * inside the ledger's 30-day retention. The deployment's first complete day
 * must stay fixed even when the oldest measured rows have been pruned.
 */
export async function pilotDeliveryReport(db: DbExecutor, firstFullDay: string, now = new Date()) {
  const result = await db.execute(sql`
    WITH bounds AS (
      SELECT date_trunc('day', ${now.toISOString()}::timestamptz, 'Asia/Shanghai') AS today,
        ${firstFullDay}::date::timestamp AT TIME ZONE 'Asia/Shanghai' AS first_day
    ), starts AS (
      SELECT account_id, workspace_id, chat_id, min(started_at) AS start_at
      FROM tracking_turn_runs CROSS JOIN bounds
      WHERE pilot_external AND turn_index = 1 AND account_id IS NOT NULL
        AND started_at >= greatest(first_day, today - 29 * interval '24 hours')
        AND started_at < today - interval '24 hours'
      GROUP BY account_id, workspace_id, chat_id
    ), turns AS (
      SELECT s.*, t.delivered_at, t.delivery_kinds, t.declared_kinds, t.confirmed_kinds,
        t.delivered_at >= s.start_at AND t.delivered_at < s.start_at + interval '24 hours'
          AND cardinality(t.delivery_kinds) > 0 AS delivered
      FROM starts s LEFT JOIN tracking_turn_runs t
        ON t.chat_id = s.chat_id AND t.account_id = s.account_id
        AND t.workspace_id IS NOT DISTINCT FROM s.workspace_id AND t.pilot_external
        AND t.started_at >= s.start_at AND t.started_at < s.start_at + interval '24 hours'
    ), sessions AS (
      SELECT (start_at AT TIME ZONE 'Asia/Shanghai')::date AS day,
        extract(epoch FROM min(delivered_at) FILTER (WHERE delivered) - start_at) * 1000 AS elapsed,
        array_agg(DISTINCT k.kind) FILTER (WHERE delivered AND k.kind IS NOT NULL) AS kinds,
        array_agg(DISTINCT k.declared) FILTER (WHERE k.declared IS NOT NULL) AS declared,
        -- The gateway matched the exact job before aggregation. Never infer a match
        -- from two different jobs of the same modality in a session or turn.
        array_agg(DISTINCT k.declared) FILTER (WHERE delivered AND k.declared = ANY(confirmed_kinds)
          AND k.declared = ANY(delivery_kinds)) AS confirmed
      FROM turns
      LEFT JOIN LATERAL unnest(delivery_kinds, declared_kinds) k(kind, declared) ON true
      GROUP BY account_id, workspace_id, chat_id, start_at
    ), by_kind AS (
      SELECT day, kind, count(*) AS n FROM sessions, unnest(kinds) k(kind) GROUP BY day, kind
    ), by_declaration AS (
      SELECT day, kind, count(*) AS n, count(*) FILTER (WHERE kind = ANY(confirmed)) AS matched
      FROM sessions, unnest(declared) k(kind) GROUP BY day, kind
    )
    SELECT to_char(s.day, 'YYYY-MM-DD') AS day, count(*)::int AS sessions,
      count(elapsed)::int AS delivered,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY elapsed) AS "p50Ms",
      percentile_cont(0.9) WITHIN GROUP (ORDER BY elapsed) AS "p90Ms",
      -- A known declaration with no saved output has a measured zero, not a missing count.
      coalesce((SELECT jsonb_object_agg(kind, 0) FROM by_declaration b WHERE b.day = s.day), '{}') ||
        coalesce((SELECT jsonb_object_agg(kind, n) FROM by_kind b WHERE b.day = s.day), '{}') AS "byKind",
      coalesce((SELECT jsonb_object_agg(kind, n) FROM by_declaration b WHERE b.day = s.day), '{}') AS "declaredByKind",
      coalesce((SELECT jsonb_object_agg(kind, matched) FROM by_declaration b WHERE b.day = s.day), '{}') AS "confirmedByKind"
    FROM sessions s GROUP BY s.day ORDER BY s.day
  `);
  return { daily: result.rows };
}
