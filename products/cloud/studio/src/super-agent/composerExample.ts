import type { ComposerSnapshot } from './ComposerPromptEditor';

export type ComposerExample = {
  source: 'game' | 'suggestion' | 'appended';
  text: string;
  addedBreak?: boolean;
};

export function hasUntouchedExample(draft: ComposerSnapshot, example: ComposerExample): boolean {
  if (example.source === 'appended') {
    return draft.text.endsWith('\n' + example.text) || draft.text === example.text;
  }
  return !draft.mentions.length && draft.text === example.text;
}

// Only remove the exact text inserted by the picker. The user may have edited the lines above it.
export function manualDraft(draft: ComposerSnapshot, example: ComposerExample | null): ComposerSnapshot {
  if (!example || !hasUntouchedExample(draft, example)) return draft;
  if (draft.text === example.text) return { text: '', segments: [], mentions: [] };

  const length = example.text.length + (example.addedBreak ? 1 : 0);
  const segments = draft.segments.slice();
  const last = segments.at(-1);
  // Lexical merges consecutive text, including paragraph breaks, into the final text segment.
  if (last?.type !== 'text' || last.text.length < length) return draft;
  if (last.text.length === length) segments.pop();
  else segments[segments.length - 1] = { type: 'text', text: last.text.slice(0, -length) };
  return { ...draft, text: draft.text.slice(0, -length), segments };
}

/** True when the draft contains user-authored text or mentions beyond any untouched example text. */
export function hasManualComposerDraft(draft: ComposerSnapshot, example: ComposerExample | null): boolean {
  const manual = manualDraft(draft, example);
  return Boolean(manual.text.trim() || manual.mentions.length);
}
