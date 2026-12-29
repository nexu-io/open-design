import type { GameCard } from '../../../shared/game-contract';
import type {
  WebPublicationRecord,
  WebPublishListResponse,
  WebPublishStats,
  WebPublishStatusResponse,
} from '../../../shared/web-publish';

/**
 * Share stats reach the studio from caches the gateway writes to disk and passes through as-is.
 * Records written by older builds can miss counters added later (`plays`, `last7dPlays`, ...), or
 * hold `null` / strings in their place, so every surface that formats a counter has to read it
 * through these helpers instead of trusting the declared type.
 */

function count(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Returns a fully-populated stats object, or `undefined` when there is no usable record at all. */
export function normalizeWebPublishStats(raw: unknown): WebPublishStats | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const ratio = nullableNumber(r.mobileRatio);
  const avg = nullableNumber(r.avgDurationSec);
  return {
    plays: count(r.plays),
    uniquePlayers: count(r.uniquePlayers),
    last7dPlays: count(r.last7dPlays),
    last7dUniquePlayers: count(r.last7dUniquePlayers),
    avgDurationSec: avg !== null && avg >= 0 ? avg : null,
    mobileRatio: ratio !== null ? Math.min(1, Math.max(0, ratio)) : null,
    errorCount: count(r.errorCount),
    lastPlayedAt: nullableNumber(r.lastPlayedAt),
    updatedAt: nullableNumber(r.updatedAt),
  };
}

export function normalizeWebPublicationRecord<T extends WebPublicationRecord | null | undefined>(record: T): T {
  if (!record || typeof record !== 'object') return record;
  if (!('stats' in record) || record.stats === undefined) return record;
  const stats = normalizeWebPublishStats(record.stats);
  const next: WebPublicationRecord = { ...record };
  if (stats) next.stats = stats;
  else delete next.stats;
  return next as T;
}

const records = (list: unknown): WebPublicationRecord[] =>
  Array.isArray(list) ? (list as WebPublicationRecord[]).map(normalizeWebPublicationRecord) : [];

export function normalizeWebPublishStatus(status: WebPublishStatusResponse): WebPublishStatusResponse {
  if (!status || typeof status !== 'object') return status;
  return {
    ...status,
    publications: records(status.publications),
    deployments: records(status.deployments),
    active: normalizeWebPublicationRecord(status.active ?? null),
  };
}

export function normalizeWebPublishList(list: WebPublishListResponse): WebPublishListResponse {
  if (!list || typeof list !== 'object') return list;
  return { ...list, publications: records(list.publications) };
}

/** Play counters of a game card's cached share summary; missing or malformed fields read as 0. */
export function gameSharePlayCounts(shareStats: GameCard['shareStats'] | null | undefined): { plays: number; uniquePlayers: number } {
  const r = (shareStats && typeof shareStats === 'object' ? shareStats : {}) as Record<string, unknown>;
  return { plays: count(r.plays), uniquePlayers: count(r.uniquePlayers) };
}
