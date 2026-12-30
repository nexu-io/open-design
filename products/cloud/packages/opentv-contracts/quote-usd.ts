/**
 * Pure USD conversion and formatting helpers for OpenTV quotes and 402 billing responses.
 *
 * AMR fixed accounting unit: 10,000 credits = $1 USD.
 * Cryptographic quote signatures (HMAC / SHA-256) remain bound to integer credits;
 * these helpers derive display-ready USD numbers and two-decimal strings from those integers.
 */

export const TV_QUOTE_CREDITS_PER_USD = 10_000;

const USD_TWO_DECIMALS = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'negative',
});

/** Convert raw non-negative credits (`10,000 credits = $1 USD`) to a finite USD number. */
export function creditsToUsd(raw: bigint | number | string): number {
  if (typeof raw === 'bigint') {
    if (raw <= 0n) return 0;
    return Number(raw) / TV_QUOTE_CREDITS_PER_USD;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) return Number(BigInt(trimmed)) / TV_QUOTE_CREDITS_PER_USD;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed / TV_QUOTE_CREDITS_PER_USD : 0;
  }
  return Number.isFinite(raw) && raw > 0 ? raw / TV_QUOTE_CREDITS_PER_USD : 0;
}

/**
 * Format a USD amount strictly with two decimal places (`0` -> `$0.00`, `18.166` -> `$18.17`).
 * Positive amounts below half a cent read `<$0.01` so paid calls never appear free.
 */
export function formatQuoteUsd(usd: number): string {
  if (!Number.isFinite(usd)) return '';
  if (usd > 0 && usd < 0.005) return `<${USD_TWO_DECIMALS.format(0.01)}`;
  return USD_TWO_DECIMALS.format(Object.is(usd, -0) ? 0 : usd);
}

function readPositiveNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

function tryParseJsonRecord(rawBody: string): Record<string, unknown> | null {
  const trimmed = rawBody.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    // fail-open: upstream 402 bodies may be plain text rather than JSON.
    return null;
  }
}

/**
 * Extracts a structured `requiredUsd` value from an upstream 402 error payload or text body.
 * Accepts direct `requiredUsd`/`required_usd` fields, `requiredCredits`/`required_credits`,
 * or legacy `Required credits: <int>` message fragments.
 */
export function extractRequiredUsdFromError(
  rawBody: string,
  payload?: Record<string, unknown> | null,
): number | undefined {
  const resolvedPayload = payload ?? tryParseJsonRecord(rawBody);
  const candidates: Array<Record<string, unknown>> = [];
  if (resolvedPayload) {
    candidates.push(resolvedPayload);
    if (resolvedPayload.error && typeof resolvedPayload.error === 'object' && !Array.isArray(resolvedPayload.error)) {
      const errObj = resolvedPayload.error as Record<string, unknown>;
      candidates.push(errObj);
      if (errObj.details && typeof errObj.details === 'object' && !Array.isArray(errObj.details)) {
        candidates.push(errObj.details as Record<string, unknown>);
      }
    }
    if (resolvedPayload.details && typeof resolvedPayload.details === 'object' && !Array.isArray(resolvedPayload.details)) {
      candidates.push(resolvedPayload.details as Record<string, unknown>);
    }
  }

  for (const obj of candidates) {
    const directUsd = readPositiveNumber(obj.requiredUsd ?? obj.required_usd);
    if (directUsd !== undefined) return directUsd;
    const credits = readPositiveNumber(obj.requiredCredits ?? obj.required_credits);
    if (credits !== undefined) return creditsToUsd(credits);
  }

  const textCredits = /required\s+credits\s*[:=]\s*(\d{1,3}(?:,\d{3})+|\d+)(?![\d.,])/i.exec(rawBody)?.[1];
  if (textCredits) {
    const usd = creditsToUsd(textCredits.replaceAll(',', ''));
    return usd > 0 ? usd : undefined;
  }
  const textUsd = /required\s*(?:usd|amount)?\s*[:=]\s*\$(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)(?![\d.,])/i.exec(rawBody)?.[1];
  if (textUsd) {
    return readPositiveNumber(textUsd.replaceAll(',', ''));
  }
  return undefined;
}

/** Replaces legacy `Required credits: <int>` text fragments with formatted USD (`Required: $X.XX`). */
export function replaceRequiredCreditsWithUsd(message: string): string {
  return message.replace(/required\s+credits\s*[:=]\s*(\d{1,3}(?:,\d{3})+|\d+)(?![\d.,])/gi, (_match, rawCredits: string) => {
    const usd = creditsToUsd(rawCredits.replaceAll(',', ''));
    return `Required: ${formatQuoteUsd(usd)}`;
  });
}
