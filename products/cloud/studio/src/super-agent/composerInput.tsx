import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import type { ComposerSnapshot } from './composerSnapshot';
import { isSkillResource } from './skillDisplay';
import type { CSSProperties } from 'react';
import { LEGACY_STORAGE_NAMESPACE } from '../../../shared/product-identity';
import type { ComposerMentionTrigger, ComposerPromptEditorProps } from './ComposerPromptEditor';

export const COMPOSER_FRAGMENT_MIME = `application/x-${LEGACY_STORAGE_NAMESPACE}-mention-fragment+json`;

// Keep editor-only ownership with the segment during native/Lexical handoff
// and in-memory draft restore, without adding fields to the turn payload.
export const mentionsWithAutoSpace = new WeakSet<ComposerSnapshot['segments'][number]>();

// An inserted space becomes part of the brief once it separates two runs of text.
export function needsSkillSeparator(before: string, after: string) {
  return /\S$/u.test(before) && /^\S/u.test(after);
}

export function writeComposerFragment({ segments, mentions }: ComposerSnapshot) {
  const autoSpaceAfter = segments.flatMap((segment, index) => {
    const next = segments[index + 1];
    return mentionsWithAutoSpace.has(segment) && next?.type === 'text' && next.text.startsWith(' ') ? [index] : [];
  });
  return JSON.stringify({ segments, mentions, autoSpaceAfter });
}

type PasteBoundary = { before: string; after: string };

export function removeMentions(
  segments: ComposerSnapshot['segments'],
  remove: (segment: ComposerSnapshot['segments'][number]) => boolean,
  boundary?: PasteBoundary,
) {
  const kept: ComposerSnapshot['segments'] = [];
  let trimSeparator = false;
  for (const [index, segment] of segments.entries()) {
    if (segment.type === 'mention' && remove(segment)) {
      trimSeparator = isSkillResource(segment) && mentionsWithAutoSpace.has(segment);
      continue;
    }
    if (trimSeparator && segment.type === 'text' && segment.text.startsWith(' ')) {
      // Other chips may disappear after this one. Only text separates words.
      const before = kept.findLast(s => s.type === 'text')?.text ?? boundary?.before ?? '';
      const rest = segment.text.slice(1);
      const after = rest || segments.slice(index + 1).find(s => s.type === 'text')?.text || boundary?.after || '';
      if (needsSkillSeparator(before, after)) kept.push(segment);
      else if (rest) kept.push({ type: 'text', text: rest });
    } else {
      kept.push(segment);
    }
    trimSeparator = false;
  }
  return kept;
}

// A preview already owns its skill. Create keeps just the last skill in
// clipboard order, even if the same chip was copied more than once.
export function readComposerFragment(
  raw: string,
  { fixedSkill, singleSkill }: { fixedSkill?: boolean; singleSkill?: boolean },
  boundary?: PasteBoundary,
) {
  const { segments, mentions, autoSpaceAfter } = JSON.parse(raw) as ComposerSnapshot & { autoSpaceAfter?: number[] };
  if (!Array.isArray(segments) || !Array.isArray(mentions) || !mentions.length) return null;
  if (Array.isArray(autoSpaceAfter)) {
    for (const index of autoSpaceAfter) {
      const next = segments[index + 1];
      if (segments[index]?.type === 'mention' && next?.type === 'text' && next.text.startsWith(' ')) {
        mentionsWithAutoSpace.add(segments[index]);
      }
    }
  }
  if (!fixedSkill && !singleSkill) return { segments, mentions };
  const skillKeys = new Set(mentions.filter(isSkillResource).map(resourceAttachmentKey));
  const selected = fixedSkill ? undefined : segments.findLast(s => s.type === 'mention' && skillKeys.has(s.attachmentKey));
  // The first and last words can belong to the destination, outside the copied fragment.
  const remove = (s: ComposerSnapshot['segments'][number]) =>
    s !== selected && s.type === 'mention' && (isSkillResource(s) || skillKeys.has(s.attachmentKey));
  // Pasting only excluded chips must not overwrite a selection in a fixed preview.
  if (fixedSkill && segments.every((s, i) => remove(s)
    || (s.type === 'text' && s.text === ' ' && mentionsWithAutoSpace.has(segments[i - 1])))) {
    return { segments: [], mentions: [] };
  }
  return {
    segments: removeMentions(segments, remove, boundary),
    mentions: mentions.filter(item => !isSkillResource(item) || (selected?.type === 'mention' && selected.attachmentKey === resourceAttachmentKey(item))),
  };
}

export function extractClipboardFiles(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  if (clipboardData.files && clipboardData.files.length > 0) {
    return Array.from(clipboardData.files);
  }
  const files: File[] = [];
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  }
  return files;
}

// Both the native input and Lexical use the same placeholder, keyboard hints and accessible name.
export function composerInput({ ariaLabel, placeholder, inlinePlaceholder, example, disabled, mentionMenuOpen }: ComposerPromptEditorProps, isEmpty: boolean) {
  const prefix = example?.placeholderPrefix ? example.placeholderPrefix + ' ' : '';
  const exampleBody = example?.placeholderText ?? example?.text;
  const exampleLabel = example ? prefix + exampleBody : undefined;
  const visibleExample = isEmpty && !disabled ? example : undefined;
  const tabExample = mentionMenuOpen ? undefined : visibleExample;

  return {
    attributes: {
      className: 'om-sa-composer-editor',
      'aria-label': ariaLabel,
      'aria-multiline': true,
      'aria-disabled': disabled || undefined,
      'aria-keyshortcuts': tabExample ? 'Tab' : undefined,
      'aria-description': inlinePlaceholder ?? (visibleExample ? (tabExample ? `${exampleLabel} ${tabExample.hint}` : exampleLabel) : undefined),
      'data-placeholder': inlinePlaceholder ?? exampleLabel ?? placeholder,
      style: inlinePlaceholder ? { '--inline-placeholder': JSON.stringify(inlinePlaceholder) } as CSSProperties : undefined,
      spellCheck: true,
    } as const,
    placeholder: (
      <div className="om-sa-composer-placeholder" aria-hidden="true">
        {visibleExample ? (
          <>
            <span className="om-sa-example-text">{exampleLabel}</span>
            {tabExample && (
              <span className="om-sa-example-hint">
                {tabExample.hint.split(/(\bTab\b)/).map((part, index) =>
                  part === 'Tab' ? <kbd className="ui-kbd" key={index}>{part}</kbd> : part
                )}
              </span>
            )}
          </>
        ) : placeholder}
      </div>
    ),
  };
}

const TRIGGER_RE = /(?:^|[^A-Za-z0-9_])@([^\s@]{0,64})$/;
const SLASH_TRIGGER_RE = /(?:^|\s)\/([^\s/]{0,40})$/;

export function composerTrigger(textBefore: string): ComposerMentionTrigger {
  const atMatched = TRIGGER_RE.exec(textBefore);
  if (atMatched) {
    return { active: true, kind: 'at', query: atMatched[1] ?? '' };
  }
  const slashMatched = SLASH_TRIGGER_RE.exec(textBefore);
  if (slashMatched) {
    return { active: true, kind: 'slash', query: slashMatched[1] ?? '' };
  }
  return null;
}
