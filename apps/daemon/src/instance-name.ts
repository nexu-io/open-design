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
 * and segmented in full. 256 units fit 64 graphemes of ordinary text, accents
 * and single emoji included; a name built only from long ZWJ sequences hits
 * this bound first and keeps fewer, whole, graphemes.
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
 * Cut an over-long value to {@link INSTANCE_NAME_MAX_RAW_LENGTH} code units
 * without leaving a broken character at the end.
 *
 * The cut can land inside a surrogate pair, inside a ZWJ emoji sequence, or
 * just before a combining mark that belonged to the last letter. The last
 * grapheme of a cut prefix is therefore never trusted: it is dropped, so what
 * remains is only graphemes that were complete in the original value.
 */
function boundRawInput(value: string): string {
  if (value.length <= INSTANCE_NAME_MAX_RAW_LENGTH) return value;
  const parts = graphemes(value.slice(0, INSTANCE_NAME_MAX_RAW_LENGTH));
  parts.pop();
  return parts.join('');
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
  const cleaned = boundRawInput(value)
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
