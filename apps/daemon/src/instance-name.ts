// Optional display name for a self-hosted instance (issue #9730).
//
// The daemon is the single owner of this value: it reads `OD_INSTANCE_NAME`
// from its own environment when it starts and hands the normalized result to
// the web through `/api/version`. The web never reads build-time env for it,
// so one image or one build can serve several differently named instances.
// When the variable is unset, empty, or only whitespace, the daemon reports
// `null` and every surface keeps the product name.

export const INSTANCE_NAME_ENV = 'OD_INSTANCE_NAME';

/** Upper bound in user-perceived characters (grapheme clusters). */
export const INSTANCE_NAME_MAX_LENGTH = 64;

/**
 * Raw input bound in UTF-16 code units, applied before any other work. It keeps
 * a runaway value (a pasted file, a misquoted .env line) from being normalized
 * and segmented in full. 256 units leave room for 64 graphemes even when each
 * one is a multi-unit emoji or carries combining marks.
 */
export const INSTANCE_NAME_MAX_RAW_LENGTH = 256;

// C0/C1 control characters (tabs, newlines, NUL, DEL...) never belong in a
// tab title or a label. They become spaces first so `a\nb` reads `a b`.
const CONTROL_CHARACTERS = /\p{Cc}/gu;
const WHITESPACE_RUN = /\s+/gu;

function graphemes(value: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(value), (part) => part.segment);
  }
  return Array.from(value);
}

/**
 * Normalize a raw instance name.
 *
 * Accents and punctuation are kept as typed. The value is NFC-normalized,
 * control characters are dropped, whitespace runs collapse to one space, and
 * the result is trimmed and capped at {@link INSTANCE_NAME_MAX_LENGTH}
 * graphemes so a combined emoji or accented letter is never cut in half.
 * Returns `null` when nothing visible is left.
 */
export function normalizeInstanceName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let raw = value.slice(0, INSTANCE_NAME_MAX_RAW_LENGTH);
  // Do not leave a lone high surrogate behind when the cut lands mid-pair.
  if (/[\uD800-\uDBFF]$/u.test(raw)) raw = raw.slice(0, -1);
  const cleaned = raw
    .normalize('NFC')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(WHITESPACE_RUN, ' ')
    .trim();
  if (!cleaned) return null;
  const parts = graphemes(cleaned);
  if (parts.length <= INSTANCE_NAME_MAX_LENGTH) return cleaned;
  return parts.slice(0, INSTANCE_NAME_MAX_LENGTH).join('').trim() || null;
}

export function instanceNameFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  return normalizeInstanceName(env[INSTANCE_NAME_ENV]);
}
