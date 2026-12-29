/**
 * Content-policy rejection sub-codes for `generation_finished` and `turn_finished`.
 *
 * `input_policy_rejected` means the request was refused before inference produced output (prompt or
 * reference media rejected). `output_policy_rejected` means inference ran and its output was blocked.
 * `policy_blocked` remains the code for a policy rejection whose stage cannot be established from the
 * signals available to OpenGame; it is never reported for a rejection with a known stage.
 *
 * Only explicit evidence decides the stage. Provider sub-codes that name the stage (for example
 * BytePlus `InputImageSensitiveContentDetected` or AMR `output_moderation_blocked`) win; otherwise a
 * policy refusal of the synchronous submit call is an input rejection, because no output exists yet.
 */

export type PolicyRejectionStage = 'input' | 'output';
export type PolicyRejectionFailureCode = 'input_policy_rejected' | 'output_policy_rejected' | 'policy_blocked';

/** Where the failure surfaced: a synchronous submit/request refusal, or a later task/stream result. */
export type PolicyRejectionPhase = 'submit' | 'result';

export interface PolicyRejectionSignals {
  /** Error codes in any casing, e.g. the gateway code and the upstream code. */
  codes?: ReadonlyArray<string | null | undefined>;
  /** Bounded diagnostic text; only stage-naming provider identifiers are read from it. */
  text?: string | null;
  phase?: PolicyRejectionPhase;
}

const INPUT_CODE_RE =
  /^(?:input(?:text|image|video|audio)?(?:sensitivecontentdetected|datainspectionfailed|risk)|inputmoderationblocked|inputpolicy(?:violation|rejected)?|promptblocked|promptpolicyviolation)/;
const OUTPUT_CODE_RE =
  /^(?:output(?:text|image|video|audio)?(?:sensitivecontentdetected|datainspectionfailed|risk)|outputmoderationblocked|outputpolicy(?:violation|rejected)?|imagesafety)/;
// Outage, timeout, config, or validation codes mentioning safety/moderation/policy are never content rejections.
const NON_POLICY_CODE_RE =
  /(?:unavailable|timeout|timedout|badgateway|internalerror|serviceerror|networkerror|unreachable|config|invalid(?:request|param|arg|input|enum|config|policy|safety)|missing(?:required)?)/;
// Content-safety rejection codes only: billing, membership, outage, or validation codes are excluded.
const GENERIC_POLICY_CODE_RE =
  /(?:contentpolicy|policyviolation|policyrejected|policyblocked|contentblocked|nsfw|contentfilter|sensitivecontent|prohibitedcontent|blocklist|(?:content|image|text|video|audio)safety|safety(?:blocked|rejected|violation|filter|policy|checkfailed|flagged|refused|risk)|^safety$|contentmoderation|moderation(?:blocked|rejected|violation|filter|flagged|refused|failed)|^moderation$)/;

const INPUT_TEXT_RE =
  /\b(?:input(?:text|image|video|audio)?sensitivecontentdetected|input_(?:moderation_blocked|policy_rejected|policy_violation)|prompt_blocked)\b/i;
const OUTPUT_TEXT_RE =
  /\b(?:output(?:text|image|video|audio)?sensitivecontentdetected|output_(?:moderation_blocked|policy_rejected|policy_violation)|image_safety)\b|finish_reason["']?\s*[:=]\s*["']?content_filter/i;

function normalizeCode(code: string): string {
  return code.toLowerCase().replace(/[^a-z0-9.]/g, '').split('.')[0] ?? '';
}

/** True when any code is a content-policy rejection (stage-specific or generic). */
function isPolicyRejectionCode(codes: PolicyRejectionSignals['codes']): boolean {
  return (codes ?? []).some((code) => {
    if (typeof code !== 'string' || !code.trim()) return false;
    const normalized = normalizeCode(code);
    if (!normalized || NON_POLICY_CODE_RE.test(normalized)) return false;
    return INPUT_CODE_RE.test(normalized) || OUTPUT_CODE_RE.test(normalized) || GENERIC_POLICY_CODE_RE.test(normalized);
  });
}

// Safety/moderation service outages are upstream failures, not content-policy rejections (aligned with `isSafetyOutageText`).
const SAFETY_OUTAGE_TEXT_RE =
  /(?:(?:safety|moderation) (?:system|service) unavailable|service unavailable|temporarily unavailable|unreachable|service error|internal error|bad gateway)/i;

// Parameter/schema validation or config errors that name a policy identifier are not content rejections.
const VALIDATION_OR_CONFIG_TEXT_RE =
  /\b(?:invalid\s+(?:parameter|param|argument|arg|value|enum|field|option|config(?:uration)?)|parameter\s+validation\s+failed|missing\s+required|must\s+be\s+(?:a\s+|an\s+)?(?:boolean|string|number|integer|object|array|enum|one\s+of)|expected\s+(?:a\s+|an\s+)?(?:boolean|string|number|integer|object|array|enum|[^\n.]{0,64}\benum\b)|unknown\s+(?:parameter|field|option|argument)|configuration\s+(?:missing|invalid|error))\b/i;

// Structured snake_case policy identifiers in diagnostic text (never space-separated prose like validation messages).
const POLICY_CODE_IN_TEXT_RE =
  /\b(?:content_policy(?:_violation|_rejected|_blocked)?|policy_(?:violation|rejected|blocked)|(?:content_)?safety_(?:blocked|rejected|violation|filter)|moderation_(?:blocked|rejected|violation|flagged)|content_filter|sensitive_content|prohibited_content|nsfw)\b/i;

// Explicit natural-language refusal phrasing (aligned with `isExplicitSafetyRejectionText` in `tracking/tool-fields.ts`).
const EXPLICIT_POLICY_REJECTION_TEXT_RE =
  /\b(?:(?:rejected|blocked|flagged|disallowed)\s+(?:as\s+a\s+result\s+of|by)\s+(?:(?:our|the)\s+)?(?:(?:content|usage|platform\s+security)\s+)?(?:safety(?:\s+(?:policy|system|filter))?|content\s+policy|moderation(?:\s+(?:policy|system))?)|content\s+policy\s+(?:rejected|blocked)|violat(?:es|ed|ing)\s+(?:(?:our|the)\s+)?(?:content|usage|safety|platform\s+security)\s+polic(?:y|ies)|violat(?:es|ed|ing)\s+policy)\b/i;

export function isExcludedPolicyText(text: string): boolean {
  return SAFETY_OUTAGE_TEXT_RE.test(text) || VALIDATION_OR_CONFIG_TEXT_RE.test(text);
}

/** True when diagnostic text names a content-policy rejection, with or without a stage. */
function isPolicyRejectionText(text: string | null | undefined): boolean {
  if (typeof text !== 'string' || !text) return false;
  const bounded = text.slice(0, 4096);
  if (isExcludedPolicyText(bounded)) return false;
  return (
    INPUT_TEXT_RE.test(bounded)
    || OUTPUT_TEXT_RE.test(bounded)
    || POLICY_CODE_IN_TEXT_RE.test(bounded)
    || EXPLICIT_POLICY_REJECTION_TEXT_RE.test(bounded)
  );
}

/** Returns the rejection stage when the signals establish it, otherwise `undefined`. */
export function policyRejectionStage(signals: PolicyRejectionSignals): PolicyRejectionStage | undefined {
  let input = false;
  let output = false;
  for (const code of signals.codes ?? []) {
    if (typeof code !== 'string' || !code.trim()) continue;
    const normalized = normalizeCode(code);
    if (!normalized || NON_POLICY_CODE_RE.test(normalized)) continue;
    if (INPUT_CODE_RE.test(normalized)) input = true;
    else if (OUTPUT_CODE_RE.test(normalized)) output = true;
  }
  const text = typeof signals.text === 'string' ? signals.text.slice(0, 4096) : '';
  if (!input && !output && text && !isExcludedPolicyText(text)) {
    input = INPUT_TEXT_RE.test(text);
    output = OUTPUT_TEXT_RE.test(text);
  }
  if (input !== output) return input ? 'input' : 'output';
  if (input && output) return undefined;
  return signals.phase === 'submit' ? 'input' : undefined;
}

export function policyRejectionFailureCode(signals: PolicyRejectionSignals): PolicyRejectionFailureCode {
  const stage = policyRejectionStage(signals);
  return stage === 'input' ? 'input_policy_rejected' : stage === 'output' ? 'output_policy_rejected' : 'policy_blocked';
}

/**
 * The policy failure code when the signals name a content-policy rejection (or `known` says the
 * caller already identified one), otherwise `undefined`.
 */
export function policyRejectionFailure(
  signals: PolicyRejectionSignals & { known?: boolean },
): PolicyRejectionFailureCode | undefined {
  if (!signals.known && !isPolicyRejectionCode(signals.codes) && !isPolicyRejectionText(signals.text)) return undefined;
  return policyRejectionFailureCode(signals);
}
