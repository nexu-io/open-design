/**
 * One settled cohort of Tracking v2 generation_finished events (JSONL on stdin).
 * Scope the export to one product, environment and window. Include late terminal
 * updates for the same attempts. This reports observed attempts only; reconcile
 * missing events with the job ledger before certifying production coverage.
 */
import { createInterface } from 'node:readline';
import { V2_OUTCOMES, type V2Outcome } from '../tracking/v2/enums.ts';

type Attempt = { outcome: V2Outcome; group: string };
const TARGET = 95;
const label = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/.test(value)
  ? value : 'unknown';

export function mediaReliability() {
  const attempts = new Map<string, Attempt>();
  let duplicates = 0;
  function add(input: Record<string, unknown>) {
    // Accept both a flat Tracking v2 record and a PostHog batch entry.
    const record = input.event === 'generation_finished' && input.properties && typeof input.properties === 'object'
      ? input.properties as Record<string, unknown> : input;
    if (record.event_name !== 'generation_finished' && input.event !== 'generation_finished') return;
    const { generation_id: id, attempt_no: number, outcome } = record;
    if (typeof id !== 'string' || !id.trim() || typeof number !== 'number' || !Number.isSafeInteger(number)
        || number < 1 || !V2_OUTCOMES.some(value => value === outcome)) {
      throw new Error('Invalid generation_finished identity or outcome');
    }
    const key = JSON.stringify([id, number]);
    const prior = attempts.get(key);
    if (prior) {
      if (prior.outcome !== outcome && prior.outcome !== 'lost' && outcome !== 'lost') {
        throw new Error('Conflicting terminal outcomes for one generation attempt');
      }
      duplicates++;
      if (prior.outcome !== 'lost') return;
    }
    // Retain only aggregate dimensions, never prompts, payloads or free-form messages.
    const group = JSON.stringify({
      modality: label(record.modality), model: label(record.model_id),
      stage: label(record.failure_stage), failure: outcome === 'lost' ? 'lost' : label(record.failure_code),
      code: label(record.error_code), upstream: label(record.upstream_error_code),
      field: label(record.invalid_field), reason: label(record.error_reason),
    });
    attempts.set(key, { outcome: outcome as V2Outcome, group });
  }
  function report() {
    const counts = { success: 0, failure: 0, lost: 0, cancelled: 0 };
    const groups = new Map<string, number>();
    for (const { outcome, group } of attempts.values()) {
      counts[outcome]++;
      if (outcome === 'failure' || outcome === 'lost') groups.set(group, (groups.get(group) ?? 0) + 1);
    }
    const total = counts.success + counts.failure + counts.lost;
    const required = Math.ceil(TARGET * total / 100);
    return {
      targetPercent: TARGET, total, ...counts, duplicates,
      successPercent: total ? Number((100 * counts.success / total).toFixed(2)) : null,
      meetsTarget: total ? counts.success >= required : null,
      additionalSuccessesNeededAtFixedVolume: total ? Math.max(0, required - counts.success) : null,
      failures: [...groups].sort((a, b) => b[1] - a[1]).map(([group, count]) => ({ ...JSON.parse(group), count })),
    };
  }
  return { add, report };
}

if (import.meta.main) {
  const stats = mediaReliability();
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let lineNo = 0;
  for await (const line of input) {
    lineNo++;
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { throw new Error('Invalid JSON on line ' + lineNo); }
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Invalid event on line ' + lineNo);
    stats.add(record);
  }
  console.log(JSON.stringify(stats.report(), null, 2));
}
