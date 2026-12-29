// BullMQ carries the error message across workers, not custom error properties.
// Never store or disclose upstream text, URLs, response bodies or stderr.
const downloads = new Set([
  'DOWNLOAD_FAILED', 'DOWNLOAD_TIMEOUT', 'VIDEO_RESTRICTED', 'VIDEO_GONE', 'VIDEO_UNSUPPORTED',
  'MEDIA_TOO_LARGE', 'UNSAFE_URL', 'YT_DLP_REQUIRED', 'INVALID_MEDIA',
  'VIDEO_FORMAT_UNAVAILABLE', 'VIDEO_NETWORK_ERROR', 'MEDIA_PROCESSING_FAILED',
  'VIDEO_LOGIN_REQUIRED', 'VIDEO_RATE_LIMITED',
]);

const mediaFailures = new Set(['VIDEO_RANGE_TOO_LONG', 'MEDIA_STORAGE_FAILED', 'MEDIA_PREPARATION_FAILED', 'INCOMPLETE_TIMELINE']);

// The error message is the only part BullMQ preserves across worker processes.
// Keep the old single-code form when no additional evidence is available.
export function downloadDiagnostic(error: unknown) {
  if (!(error instanceof Error)) return;
  const step = 'step' in error ? error.step : undefined;
  const http = 'upstreamStatus' in error ? error.upstreamStatus : undefined;
  const bili = 'platformCode' in error ? error.platformCode : undefined;
  const status = typeof http === 'number' && Number.isInteger(http) && http >= 400 && http <= 599 ? http : undefined;
  const platform = bili === -352 || bili === -412 ? bili : undefined;
  if (!step && !status && !platform) return;
  const detail = 'download/' + (typeof step === 'string' ? step : 'unknown') +
    (status ? ' HTTP ' + status : '') + (platform ? ' BILI ' + platform : '');
  return { detail: safeDownloadDetail(detail), ...(status && { upstreamStatus: status }) };
}

function safeDownloadDetail(detail?: string) {
  return detail && /^download\/(?:api|page|stream|proxy|resolver|unknown)(?: HTTP [45]\d\d)?(?: BILI -(?:352|412))?$/.test(detail)
    ? detail : undefined;
}

export function parseMediaFailure(message: unknown) {
  if (typeof message !== 'string') return {};
  const [code, detail, extra] = message.split('|', 3);
  if (detail === undefined) return { code: adaptErrorCode(code) };
  if (extra !== undefined || !downloads.has(code) || !safeDownloadDetail(detail)) return {};
  return { code, detail };
}

export function downloadCode(error: unknown, signal: AbortSignal) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  if (typeof code === 'string' && downloads.has(code)) return code;
  if (signal.reason?.name === 'TimeoutError' || code === 'ETIMEDOUT' ||
      (error instanceof Error && error.name === 'TimeoutError')) return 'DOWNLOAD_TIMEOUT';
  if (typeof code === 'string' && /^(?:ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|ECONNRESET)$/.test(code)) {
    return 'VIDEO_NETWORK_ERROR';
  }
  if (error instanceof Error) {
    if (error.message === 'EXTERNAL_SITE_UNSUPPORTED') return 'VIDEO_UNSUPPORTED';
    if (error.message === 'Media too large') return 'MEDIA_TOO_LARGE';
    if (error.message === 'UNSAFE_URL') return 'UNSAFE_URL';
  }
  return 'DOWNLOAD_FAILED';
}

const ADAPT_FAILURE_MESSAGES = new Set([
  'Adapt generation rejected',
  'Invalid adaptation completion stream',
  'Incomplete adaptation completion stream',
  'Adapt completion stream too large',
  'Invalid adaptation JSON output',
  'Invalid suggestions',
]);

// Internal durable marker persisted in tv_jobs.error_code when an adapt job is
// interrupted by shutdown drain, BullMQ lock loss, or stale-job recovery.
// Always mapped to public ADAPT_ANALYSIS_FAILED on API/SSE responses so same-turn
// Pilot dedup can distinguish worker interruptions from ordinary model failures.
export const ADAPT_WORKER_INTERRUPTED = 'ADAPT_WORKER_INTERRUPTED';

export function adaptErrorCode(value: unknown) {
  if (typeof value !== 'string') return undefined;
  if (value === ADAPT_WORKER_INTERRUPTED) return 'ADAPT_ANALYSIS_FAILED';
  if (value === 'Adapt output truncated' || value === 'ADAPT_OUTPUT_TRUNCATED') return 'ADAPT_OUTPUT_TRUNCATED';
  if (value === 'MODEL_TIMEOUT' || value === 'INSUFFICIENT_BALANCE' || value === 'ADAPT_ANALYSIS_FAILED' ||
      value === 'ADAPT_DIALOGUE_TIMING_CONFLICT' || value === 'ADAPT_TARGET_DURATION_UNSUPPORTED' || value === 'ADAPT_TARGET_DURATION_MISMATCH' ||
      downloads.has(value) || mediaFailures.has(value)) {
    return value;
  }
  if (ADAPT_FAILURE_MESSAGES.has(value)) return 'ADAPT_ANALYSIS_FAILED';
  return undefined;
}

export const adaptErrorKey = (workspace: string, job: string) => 'tv:adapt:error:' + JSON.stringify([workspace, job]);

// PG owns the terminal state. A missing, unavailable or slow hint store must
// never prevent the transition or prevent a client from seeing that state.
export async function tryHint<T>(request: () => Promise<T>) {
  let timer: NodeJS.Timeout | undefined;
  try {
    const hint = request().catch(() => undefined);
    return await Promise.race([hint, new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), 250);
    })]);
  } catch { return undefined; }
  finally { clearTimeout(timer); }
}
