import { contentPolicyCodeCategory } from '../../../../../packages/opentv-shared/content-policy.ts';
import { isUnconfirmedGeneration } from '../../../../../packages/opentv-shared/generation-outcome.ts';
import { mediaLimitMessage } from '../../../../../packages/opentv-shared/media-limit.ts';
import type { CloudJob } from '../api/cloudJobs.ts';
import { cloudEn, cloudZh, unconfirmedResult } from '../i18n/cloud.ts';
import { outputPolicyNotice } from '../i18n/content-policy.ts';
import { quoteSpec } from '../i18n/quote-spec.ts';
import type { Locale } from '../i18n/locale.ts';

export const nodeKey = (project: string | null, canvas: string | null, node: string) =>
  JSON.stringify([project, canvas, node]);

// Select a representative only for the node marker. The jobs list and successful
// assets retain every take. IDs break ties only between equivalent outcomes.
export function sameRunOutcomePriority(job: CloudJob): number {
  if (job.status === 'error') return isUnconfirmedGeneration(job.errorCode) ? 4 : 3;
  if (job.status === 'completed') return 2;
  return job.finishedAt ? 0 : 1;
}

function preferTake(current: CloudJob, incoming: CloudJob) {
  const diff = sameRunOutcomePriority(incoming) - sameRunOutcomePriority(current);
  return diff > 0 || (diff === 0 && incoming.id < current.id);
}

// The list is newest first, including on servers that omit runCreatedAt.
export function latestNodeJobs(jobs: CloudJob[]) {
  const latest = new Map<string, CloudJob>();
  for (const job of jobs) {
    if (!job.nodeId) continue;
    const key = nodeKey(job.projectId, job.canvasId, job.nodeId);
    const current = latest.get(key);
    if (!current || (current.runId && current.runId === job.runId && preferTake(current, job))) {
      latest.set(key, job);
    }
  }
  return latest;
}

type FailureCode = Pick<CloudJob, 'errorCode'>;

export function cloudErrorCode(job: FailureCode) {
  const code = typeof job.errorCode === 'string' ? job.errorCode.trim().toLowerCase() : undefined;
  if (!code) return;
  if (isUnconfirmedGeneration(code)) return 'generation_result_unconfirmed';
  if (code === 'video_concurrency_limit_exceeded') return code;
  if (/(?:^|_)(?:rate_limit(?:ed|_exceeded)?|too_many_requests|http_429|throttling|throttled|concurrency_limit_exceeded|quota_concurrency_limit)$/.test(code)) {
    return 'rate_limited';
  }
  switch (code) {
    case 'session_expired': return 'auth_expired';
    case 'insufficient_credits': return 'insufficient_balance';
    default: return contentPolicyCodeCategory(code) ?? code;
  }
}

export function nodeActionCode(job: FailureCode) {
  const code = cloudErrorCode(job);
  switch (code) {
    case 'insufficient_balance':
    case 'tier_limit_exceeded':
    case 'auth_expired': return code;
  }
}

export function failureMessage(job: Pick<CloudJob, 'errorCode' | 'errorMessage'>, locale: Locale) {
  const zh = locale === 'zh-CN';
  const copy = zh ? cloudZh : cloudEn;
  const code = cloudErrorCode(job);
  const limit = mediaLimitMessage(code, zh);
  if (limit) return copy.failureReason(limit);
  switch (code) {
    case 'generation_result_unconfirmed': return unconfirmedResult[locale];
    case 'content_policy': return copy.contentPolicy;
    case 'invalid_resolution': return copy.generationResolution;
    case 'model_unpriced': return copy.generationUnpriced;
    case 'input_policy_rejected': return copy.inputPolicy;
    case 'output_policy_rejected': return outputPolicyNotice[locale];
    case 'missing_upstream_canvas':
    case 'editor_canvas_not_found': return copy.failureReason(copy.missingCanvas);
    case 'missing_upstream_asset':
    case 'upstream_asset_not_found':
    case 'editor_no_video_clips':
    case 'editor_missing_upstream_media': return copy.failureReason(copy.missingAsset);
    case 'quote_spec_unavailable': return quoteSpec[locale](job.errorMessage ?? '');
    case 'quote_invalid': return copy.failureReason(copy.quoteExpired);
    case 'membership_revoked': return copy.failureReason(copy.accessLost);
    case 'auth_expired': return copy.failureReason(copy.sessionExpired);
    case 'media_worker_unavailable':
    case 'media_stitch_enqueue_failed':
    case 'media_stitch_failed': return copy.failureReason(copy.stitchFailed);
    case 'upstream_media_upload_failed': return copy.failureReason(copy.uploadFailed);
    default: return copy.generationFailed;
  }
}

// The jobs menu discards older terminal jobs. Keep the latest outcome per node
// separately so a large canvas cannot lose failure strips as other jobs finish.
export function cloudFailures(workspace: string, signal: AbortSignal,
  notify: (jobs: CloudJob[], unconfirmed: boolean) => boolean | undefined,
  isCurrent: (job: CloudJob) => boolean = () => true) {
  const key = JSON.stringify(['opentv-run-notices', workspace]);
  const pending = new Map<string, CloudJob[]>();
  // Older session records only know whether a notice was shown. Let them
  // suppress another retry prompt but never suppress a first refresh warning.
  const seen = new Map<string, { time: number; notified: boolean; unconfirmed?: boolean }>();
  const recent = 10 * 60_000;
  try {
    for (const [id, record] of JSON.parse(sessionStorage.getItem(key) ?? '[]')) {
      if (record?.time > Date.now() - recent) seen.set(id, record);
    }
  } catch { /* Storage is optional. */ }
  function remember(id: string, notified: boolean, unconfirmed = false) {
    seen.delete(id);
    seen.set(id, { time: Date.now(), notified, unconfirmed });
    try {
      sessionStorage.setItem(key, JSON.stringify([...seen].slice(-500)));
    } catch { /* In-memory deduplication remains available. */ }
  }
  const timers = new Set<ReturnType<typeof setTimeout>>();
  signal.addEventListener('abort', () => timers.forEach(clearTimeout), { once: true });

  const deferred = new Map<string, CloudJob[]>();
  function deliver(run: string, jobs: CloudJob[]) {
    const current = jobs.filter(isCurrent);
    const unconfirmed = current.some(job => isUnconfirmedGeneration(job.errorCode));
    const result = current.length ? notify(current, unconfirmed) : false;
    if (result === undefined) deferred.set(run, jobs);
    else {
      deferred.delete(run);
      if (result) remember(run, true, unconfirmed);
    }
  }

  function receive(previous: CloudJob | undefined, job: CloudJob, live: boolean) {
    if (signal.aborted || !job.runId || !job.nodeId) return false;
    // These synthetic jobs report failures in their own production views.
    if (job.nodeId === '__stitch__' || job.nodeId.startsWith('adapt-film/') || job.nodeId.startsWith('interactive/')) return false;
    if (previous?.id === job.id && previous.finishedAt) return false;
    if (previous?.runId === job.runId && previous.id !== job.id && !preferTake(previous, job)) return false;
    if (previous?.runCreatedAt && job.runCreatedAt && previous.runCreatedAt > job.runCreatedAt) return false;
    const run = job.runId;
    const recorded = seen.get(run);
    if (!job.finishedAt) {
      if (!recorded) remember(run, false);
      return true;
    }
    if (job.status !== 'error' || job.cloudStatus === 'skipped_upstream_failed') return true;
    if (recorded?.notified && (recorded.unconfirmed || !isUnconfirmedGeneration(job.errorCode))) return true;
    if (!live && !recorded && !(Date.parse(job.runCreatedAt ?? '') >= Date.now() - recent)) return true;

    const batch = pending.get(run) ?? deferred.get(run);
    if (batch) batch.push(job);
    else {
      pending.set(run, [job]);
      const timer = setTimeout(() => {
        timers.delete(timer);
        const jobs = pending.get(run)!;
        pending.delete(run);
        deliver(run, jobs);
      }, 200);
      timers.add(timer);
    }
    return true;
  }
  return Object.assign(receive, {
    confirmed(run: string) {
      if (!signal.aborted && run && !seen.has(run)) remember(run, false);
    },
    revisit() {
      if (!signal.aborted) for (const [run, jobs] of deferred) deliver(run, jobs);
    },
  });
}
