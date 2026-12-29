/**
 * OPEND-8434: Canonical Single Source of Truth (SSOT) for classifying Pilot paid-media
 * approval & policy failures.
 *
 * Isolates interactive approval lifecycle outcomes (`paid_media_approval_expired`,
 * `paid_media_approval_declined`, `paid_media_approval_cancelled`,
 * `paid_media_approval_superseded`, `paid_media_approval_unavailable`, `paid_media_forbidden`)
 * from account/plan entitlement failures so expired/declined approvals NEVER trigger
 * `entitlement_required` telemetry or misleading Free/Go plan upgrade cards.
 */

export type PaidMediaApprovalErrorCode =
  | 'paid_media_forbidden'
  | 'paid_media_approval_unavailable'
  | 'paid_media_approval_expired'
  | 'paid_media_approval_declined'
  | 'paid_media_approval_cancelled'
  | 'paid_media_approval_superseded';

export type PaidMediaApprovalErrorKind =
  | 'policy_forbidden'
  | 'approval_unavailable'
  | 'approval_expired'
  | 'approval_declined'
  | 'approval_cancelled';

export type PaidMediaApprovalErrorClassification = {
  readonly code: PaidMediaApprovalErrorCode;
  readonly kind: PaidMediaApprovalErrorKind;
  readonly retryable: boolean;
  /** Structured recovery message shown on the blocked tool card (never a plan-upgrade prompt). */
  readonly summary: string;
};

const APPROVAL_ERROR_SPECS: Record<PaidMediaApprovalErrorCode, PaidMediaApprovalErrorClassification> = {
  paid_media_forbidden: {
    code: 'paid_media_forbidden',
    kind: 'policy_forbidden',
    retryable: false,
    summary: 'Paid media generation is disabled for this message. No paid media request was sent.',
  },
  paid_media_approval_unavailable: {
    code: 'paid_media_approval_unavailable',
    kind: 'approval_unavailable',
    retryable: true,
    summary:
      'Paid media approval is temporarily unavailable. No paid media request was sent. If you accept charges, enable automatic media generation and choose Auto-approve tool runs (Always allow), or try again later.',
  },
  paid_media_approval_expired: {
    code: 'paid_media_approval_expired',
    kind: 'approval_expired',
    retryable: true,
    summary:
      'Paid media confirmation timed out before approval. No charge was made—retry the request and click Approve on the confirmation card to continue.',
  },
  paid_media_approval_declined: {
    code: 'paid_media_approval_declined',
    kind: 'approval_declined',
    retryable: true,
    summary: 'Paid media generation was declined. No paid media request was sent.',
  },
  paid_media_approval_cancelled: {
    code: 'paid_media_approval_cancelled',
    kind: 'approval_cancelled',
    retryable: true,
    summary: 'Paid media confirmation was cancelled before submission. No charge was made.',
  },
  paid_media_approval_superseded: {
    code: 'paid_media_approval_superseded',
    kind: 'approval_cancelled',
    retryable: true,
    summary: 'Paid media confirmation was superseded by a newer request. No charge was made.',
  },
};

export const PAID_MEDIA_APPROVAL_ERROR_CODES = Object.keys(
  APPROVAL_ERROR_SPECS,
) as readonly PaidMediaApprovalErrorCode[];

const ANCHORED_CODE_RE =
  /^(?:\[media_error:permission_denied\]\s*)?(paid_media_forbidden|paid_media_approval_unavailable|paid_media_approval_expired|paid_media_approval_declined|paid_media_approval_cancelled|paid_media_approval_superseded)\b/i;

const ANCHORED_EXPIRED_PHRASE_RE =
  /^(?:\[media_error:permission_denied\]\s*)?the approval expired\b/i;

function normalizeKnownCode(raw: unknown): PaidMediaApprovalErrorCode | undefined {
  if (typeof raw !== 'string') return undefined;
  const lower = raw.trim().toLowerCase() as PaidMediaApprovalErrorCode;
  return Object.prototype.hasOwnProperty.call(APPROVAL_ERROR_SPECS, lower) ? lower : undefined;
}

function extractStructuredCode(output: unknown): PaidMediaApprovalErrorCode | undefined {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return undefined;
  const rec = output as Record<string, unknown>;
  const direct = normalizeKnownCode(rec.code) ?? normalizeKnownCode(rec.errorCode);
  if (direct) return direct;
  if (rec.job && typeof rec.job === 'object' && !Array.isArray(rec.job)) {
    const job = rec.job as Record<string, unknown>;
    const jobCode = normalizeKnownCode(job.errorCode) ?? normalizeKnownCode(job.code);
    if (jobCode) return jobCode;
  }
  if (Array.isArray(rec.jobs)) {
    for (const item of rec.jobs) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const job = item as Record<string, unknown>;
      const jobCode = normalizeKnownCode(job.errorCode) ?? normalizeKnownCode(job.code);
      if (jobCode) return jobCode;
    }
  }
  return undefined;
}

/**
 * Classifies a Pilot paid-media approval/policy error from structured tool output or anchored
 * error text. Deliberately ignores unanchored mentions inside unrelated prose.
 */
export function classifyPaidMediaApprovalError(
  output: unknown,
  rawText = '',
): PaidMediaApprovalErrorClassification | undefined {
  const structured = extractStructuredCode(output);
  if (structured) return APPROVAL_ERROR_SPECS[structured];

  const trimmed = rawText.trim();
  if (!trimmed) return undefined;

  const matched = ANCHORED_CODE_RE.exec(trimmed)?.[1];
  const fromPrefix = normalizeKnownCode(matched);
  if (fromPrefix) return APPROVAL_ERROR_SPECS[fromPrefix];

  if (ANCHORED_EXPIRED_PHRASE_RE.test(trimmed)) {
    return APPROVAL_ERROR_SPECS.paid_media_approval_expired;
  }

  return undefined;
}

/**
 * True when a media tool failure is a Pilot approval lifecycle / policy denial
 * (timeout, decline, cancel, unavailable, or turn-forbid) rather than a missing plan tier.
 */
export function isPaidMediaApprovalError(output: unknown, rawText = ''): boolean {
  return classifyPaidMediaApprovalError(output, rawText) !== undefined;
}
