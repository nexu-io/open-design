import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import { mentionsWithAutoSpace, readComposerFragment, removeMentions } from './composerInput';
import type { ComposerSnapshot } from './composerSnapshot';
import { isSkillResource } from './skillDisplay';

type Segment = ComposerSnapshot['segments'][number];

function label(segment: Segment) {
  return segment.type === 'mention' ? '@' + segment.label : segment.text;
}

export function snapshotFromSegments(segments: Segment[], attachments: ComposerSnapshot['mentions']): ComposerSnapshot {
  const normalized: Segment[] = [];
  const keys = new Set<string>();
  for (const segment of segments) {
    const last = normalized.at(-1);
    if (segment.type === 'mention') keys.add(segment.attachmentKey);
    else if (!segment.text) continue;
    else if (last?.type === 'text') {
      normalized[normalized.length - 1] = { type: 'text', text: last.text + segment.text };
      continue;
    }
    normalized.push(segment);
  }
  const mentions = new Map(attachments.map(item => [resourceAttachmentKey(item), item]));
  return {
    text: segments.map(label).join(''),
    segments: normalized,
    mentions: [...mentions.values()].filter(item => keys.has(resourceAttachmentKey(item))),
  };
}

// Preserve intact mention tokens on either side of an edit. A partial token is plain text.
function sliceSegments(draft: ComposerSnapshot, start: number, end: number): Segment[] {
  const segments: Segment[] = [];
  let offset = 0;
  for (const segment of draft.segments) {
    const value = label(segment);
    const part = value.slice(Math.max(0, start - offset), Math.max(0, end - offset));
    if (part && part === value && end === offset + value.length && mentionsWithAutoSpace.has(segment)) {
      // The slice ends before the automatic space. A subsequent edit must
      // not inherit its ownership or mutate the original snapshot.
      segments.push({ ...segment });
    } else if (part) {
      segments.push(part === value ? segment : { type: 'text', text: part });
    }
    offset += value.length;
  }
  return segments;
}

export function spliceDraft(draft: ComposerSnapshot, start: number, end: number, insert: Segment[], mentions = draft.mentions) {
  return snapshotFromSegments([
    ...sliceSegments(draft, 0, start), ...insert, ...sliceSegments(draft, end, draft.text.length),
  ], mentions);
}

export function pasteDraftFragment(
  draft: ComposerSnapshot,
  { start, end }: { start: number; end: number },
  raw: string,
  options: { fixedSkill?: boolean; singleSkill?: boolean },
) {
  const left = sliceSegments(draft, 0, start);
  const right = sliceSegments(draft, end, draft.text.length);
  const fragment = readComposerFragment(raw, options, {
    before: left.findLast(s => s.type === 'text')?.text ?? '',
    after: right.find(s => s.type === 'text')?.text ?? '',
  });
  if (!fragment) return null;
  const { segments, mentions } = snapshotFromSegments(fragment.segments, fragment.mentions);
  if (!segments.length) return { snapshot: draft, caret: end, mentions: [] };
  const isSkill = (s: Segment) => s.type === 'mention' && isSkillResource(s);
  const selected = options.singleSkill && segments.find(isSkill);
  const inserted = [...left, ...segments, ...right];
  const kept = selected ? removeMentions(inserted, s => s !== selected && isSkill(s)) : inserted;
  // The retained chip is a stable reference even if an old skill was removed
  // before the paste. Keep the caret immediately after the inserted fragment.
  const prefix = selected ? kept.slice(0, kept.indexOf(selected)) : left;
  const tail = selected ? segments.slice(segments.indexOf(selected)) : segments;
  const caret = [...prefix, ...tail].reduce((length, s) => length + label(s).length, 0);
  return { snapshot: snapshotFromSegments(kept, [...draft.mentions, ...mentions]), caret, mentions };
}

export function reconcileInput(draft: ComposerSnapshot, text: string, caret: number) {
  const previous = draft.text;
  if (previous === text) return draft;
  if (!draft.mentions.length) return { text, segments: text ? [{ type: 'text' as const, text }] : [], mentions: [] };
  let start = 0;
  let suffix = 0;
  while (suffix < text.length - caret && suffix < previous.length &&
    previous[previous.length - suffix - 1] === text[text.length - suffix - 1]) suffix++;
  while (start < Math.min(previous.length, text.length) - suffix && previous[start] === text[start]) start++;
  const inserted = text.slice(start, text.length - suffix);
  return spliceDraft(draft, start, previous.length - suffix, inserted ? [{ type: 'text', text: inserted }] : []);
}

export function nativeSelection(field: HTMLElement | null) {
  const selection = window.getSelection();
  if (!field || !selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!field.contains(range.commonAncestorContainer)) return;
  const before = range.cloneRange();
  before.selectNodeContents(field);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  const end = start + range.toString().length;
  const backward = !range.collapsed && selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
  return { start, end, backward };
}
