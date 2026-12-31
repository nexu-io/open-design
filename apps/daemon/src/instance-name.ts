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

// Extra code units segmented past the raw bound. A grapheme break depends on
// the text before it and the next code point after it, so a few units of
// lookahead are enough to tell whether the grapheme ending at the bound is
// really complete. 64 leaves ample room and keeps the work bounded.
const RAW_LOOKAHEAD = 64;

// C0/C1 control characters (tabs, newlines, NUL, DEL...) never belong in a
// tab title or a label. They become spaces first so `a\nb` reads `a b`.
const CONTROL_CHARACTERS = /\p{Cc}/gu;
const WHITESPACE_RUN = /\s+/gu;

function graphemes(value: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(value), (part) => part.segment);
  }
  // Without a segmenter, code points are the safest unit available: a cut
  // never splits a surrogate pair, even if it may split a joined emoji.
  return Array.from(value);
}

/**
 * Cut an over-long value to at most {@link INSTANCE_NAME_MAX_RAW_LENGTH} code
 * units, on a grapheme boundary of the original value.
 *
 * Segmenting only the cut prefix cannot tell a complete grapheme from one the
 * cut went through: the cut may land inside a surrogate pair, inside a ZWJ
 * emoji sequence, or just before a combining mark. So the boundary is found by
 * segmenting a slightly wider window and keeping the graphemes that end at or
 * before the bound. Whatever the cut crossed is dropped whole.
 */
function boundRawInput(value: string): string {
  if (value.length <= INSTANCE_NAME_MAX_RAW_LENGTH) return value;
  const window = value.slice(0, INSTANCE_NAME_MAX_RAW_LENGTH + RAW_LOOKAHEAD);
  let end = 0;
  for (const part of graphemes(window)) {
    const next = end + part.length;
    if (next > INSTANCE_NAME_MAX_RAW_LENGTH) break;
    end = next;
  }
  return value.slice(0, end);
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
