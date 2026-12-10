import { describe, expect, it } from 'vitest';
import {
  INSTANCE_NAME_MAX_LENGTH,
  INSTANCE_NAME_MAX_RAW_LENGTH,
  instanceNameFromEnv,
  normalizeInstanceName,
} from '../src/instance-name.js';

describe('normalizeInstanceName', () => {
  it('returns null when nothing is configured', () => {
    expect(normalizeInstanceName(undefined)).toBeNull();
    expect(normalizeInstanceName(null)).toBeNull();
    expect(normalizeInstanceName(42)).toBeNull();
    expect(normalizeInstanceName('')).toBeNull();
  });

  it('treats whitespace-only and control-only values as unset', () => {
    expect(normalizeInstanceName('   ')).toBeNull();
    expect(normalizeInstanceName('\t\n\r ')).toBeNull();
    expect(normalizeInstanceName('\u0000\u001b\u007f')).toBeNull();
  });

  it('keeps accents as typed and composes decomposed input', () => {
    expect(normalizeInstanceName('Équipe Façade Noël')).toBe('Équipe Façade Noël');
    // "e" + combining acute accent becomes the single precomposed "é".
    expect(normalizeInstanceName('Café')).toBe('Café');
  });

  it('keeps punctuation and symbols untouched', () => {
    expect(normalizeInstanceName(`Studio "Nord" & Co. <beta> — l'atelier #2 (staging)!`))
      .toBe(`Studio "Nord" & Co. <beta> — l'atelier #2 (staging)!`);
  });

  it('trims the ends and collapses inner whitespace runs', () => {
    expect(normalizeInstanceName('  Design   studio   two  ')).toBe('Design studio two');
  });

  it('turns control characters into separators instead of gluing words', () => {
    expect(normalizeInstanceName('Design\nstudio\tA\u0007B')).toBe('Design studio A B');
  });

  it(`caps the name at ${INSTANCE_NAME_MAX_LENGTH} characters`, () => {
    const exact = 'a'.repeat(INSTANCE_NAME_MAX_LENGTH);
    expect(normalizeInstanceName(exact)).toBe(exact);
    expect(normalizeInstanceName(`${exact}bcd`)).toBe(exact);
  });

  it('never cuts an accented letter or an emoji in half when capping', () => {
    const accented = 'é'.repeat(INSTANCE_NAME_MAX_LENGTH + 5);
    expect(normalizeInstanceName(accented)).toBe('é'.repeat(INSTANCE_NAME_MAX_LENGTH));

    const family = '\u{1F468}‍\u{1F469}‍\u{1F467}';
    const capped = normalizeInstanceName(`${'x'.repeat(INSTANCE_NAME_MAX_LENGTH - 1)}${family}tail`);
    expect(capped).toBe(`${'x'.repeat(INSTANCE_NAME_MAX_LENGTH - 1)}${family}`);
  });

  it('bounds the raw input before normalizing it', () => {
    // Leading whitespace past the raw bound means nothing visible survives.
    expect(normalizeInstanceName(`${' '.repeat(INSTANCE_NAME_MAX_RAW_LENGTH)}Studio`)).toBeNull();
    expect(normalizeInstanceName('x'.repeat(100_000))).toBe('x'.repeat(INSTANCE_NAME_MAX_LENGTH));
  });

  it('does not leave half an emoji behind when the raw bound splits a pair', () => {
    const emoji = '\u{1F3A8}';
    const name = `${' '.repeat(INSTANCE_NAME_MAX_RAW_LENGTH - 1)}${emoji}`;
    expect(normalizeInstanceName(name)).toBeNull();
  });

  it('keeps only whole graphemes when the raw bound cuts a ZWJ sequence', () => {
    // 11 UTF-16 units each: 24 of them (264 units) cross the 256-unit bound
    // inside the 24th family, which must go rather than end as a half emoji.
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
    expect(family.length).toBe(11);
    expect(normalizeInstanceName(family.repeat(24))).toBe(family.repeat(23));
  });

  it('drops a joined emoji when the raw bound splits one of its surrogate pairs', () => {
    const family = '👨‍👩‍👧‍👦';
    // 10 + 23 * 11 = 263 units; the bound lands on the high surrogate of the
    // man that opens the 23rd family.
    expect(normalizeInstanceName('x'.repeat(10) + '👨‍👩‍👧‍👦'.repeat(23))).toBe('x'.repeat(10) + family.repeat(22));
  });

  it('never ends on a partial emoji, wherever the raw bound lands inside it', () => {
    const family = '👨‍👩‍👧‍👦';
    // Shift the bound across every unit of one family: surrogate halves,
    // joiners, and the exact end of a sequence.
    for (let pad = 0; pad < family.length; pad += 1) {
      const name = 'x'.repeat(pad) + family.repeat(24);
      const whole = Math.floor((INSTANCE_NAME_MAX_RAW_LENGTH - pad) / family.length);
      expect(normalizeInstanceName(name), `pad ${pad}`).toBe('x'.repeat(pad) + family.repeat(whole));
    }
  });

  it('keeps a joined emoji that ends exactly on the raw bound', () => {
    const family = '👨‍👩‍👧‍👦';
    const pad = INSTANCE_NAME_MAX_RAW_LENGTH - family.length * 23;
    expect(normalizeInstanceName('x'.repeat(pad) + family.repeat(23) + 'tail')).toBe('x'.repeat(pad) + family.repeat(23));
  });

  it('drops a flag the raw bound splits and keeps the whole one before it', () => {
    const flag = '🇫🇷'; // two regional indicators, four units
    expect(normalizeInstanceName('x'.repeat(INSTANCE_NAME_MAX_RAW_LENGTH - 2) + flag)).toBe('x'.repeat(INSTANCE_NAME_MAX_LENGTH));
    const name = `${' '.repeat(INSTANCE_NAME_MAX_RAW_LENGTH - 6)}A${flag}${flag}`;
    expect(normalizeInstanceName(name)).toBe(`A${flag}`);
  });

  it('drops a letter whose combining mark falls past the raw bound', () => {
    // NFD input: the bound lands between "e" and its acute accent.
    const name = `${'a'.repeat(INSTANCE_NAME_MAX_RAW_LENGTH - 1)}e\u0301`;
    expect(normalizeInstanceName(name)).toBe('a'.repeat(INSTANCE_NAME_MAX_LENGTH));
    const short = `${' '.repeat(INSTANCE_NAME_MAX_RAW_LENGTH - 2)}Le\u0301`;
    expect(normalizeInstanceName(short)).toBe('L');
  });

  it('drops a trailing space left by the cap', () => {
    const name = `${'a'.repeat(INSTANCE_NAME_MAX_LENGTH - 1)} tail`;
    expect(normalizeInstanceName(name)).toBe('a'.repeat(INSTANCE_NAME_MAX_LENGTH - 1));
  });
});

describe('instanceNameFromEnv', () => {
  it('reads OD_INSTANCE_NAME and falls back to null', () => {
    expect(instanceNameFromEnv({ OD_INSTANCE_NAME: ' Studio Nord ' })).toBe('Studio Nord');
    expect(instanceNameFromEnv({ OD_INSTANCE_NAME: '' })).toBeNull();
    expect(instanceNameFromEnv({})).toBeNull();
  });
});
