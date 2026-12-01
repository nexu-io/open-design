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
