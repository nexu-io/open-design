import type { SuperAgentPromptSegment, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import type { ComposerSnapshot } from './ConversationPromptEditor';

export type FreeGameAssetSummary = {
  id: string;
  title: string;
  category: string;
  thumbnailUrl: string;
};

function buildFreeGameAssetAttachment(asset: FreeGameAssetSummary): SuperAgentResourceAttachment {
  return {
    kind: 'asset',
    id: asset.id,
    title: asset.title,
    subtitle: asset.category,
    modality: '3d',
    versionId: 'kit',
    previewUrl: asset.thumbnailUrl,
  };
}

export function collectSelectedFreeGameAssetIds(attachments: readonly SuperAgentResourceAttachment[]): Set<string> {
  return new Set(
    attachments
      .filter(item => item.kind === 'asset' && item.modality === '3d')
      .map(item => item.id),
  );
}

function isGeneratedFreeAssetLine(line: string, fragment: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  const needle = fragment.trim();
  return Boolean(needle && trimmed === needle);
}

function hasGeneratedFreeAssetPrompt(raw: string, fragment: string): boolean {
  return raw.split('\n').some(line => isGeneratedFreeAssetLine(line, fragment));
}

function pushMergedText(segments: SuperAgentPromptSegment[], text: string): void {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last && last.type === 'text') {
    last.text += text;
  } else {
    segments.push({ type: 'text', text });
  }
}

function splitSegmentsIntoParagraphs(segments: readonly SuperAgentPromptSegment[]): SuperAgentPromptSegment[][] {
  const paragraphs: SuperAgentPromptSegment[][] = [[]];
  for (const segment of segments) {
    if (segment.type !== 'text') {
      paragraphs[paragraphs.length - 1].push(segment);
      continue;
    }
    const parts = segment.text.split('\n');
    parts.forEach((part, index) => {
      if (index > 0) paragraphs.push([]);
      if (part) pushMergedText(paragraphs[paragraphs.length - 1], part);
    });
  }
  return paragraphs;
}

function joinParagraphsToSnapshot(
  paragraphs: readonly SuperAgentPromptSegment[][],
  mentions: SuperAgentResourceAttachment[],
): ComposerSnapshot {
  const segments: SuperAgentPromptSegment[] = [];
  const textParts: string[] = [];
  paragraphs.forEach((paragraph, index) => {
    if (index > 0) {
      pushMergedText(segments, '\n');
      textParts.push('\n');
    }
    for (const segment of paragraph) {
      if (segment.type === 'text') {
        pushMergedText(segments, segment.text);
        textParts.push(segment.text);
      } else {
        segments.push(segment);
        textParts.push(`@${segment.label}`);
      }
    }
  });
  return {
    text: textParts.join(''),
    segments,
    mentions,
  };
}

export function appendFreeAssetPromptToSnapshot(
  snapshot: ComposerSnapshot,
  fragment: string,
  assetId?: string,
): ComposerSnapshot {
  const cleanFragment = fragment.trim();
  if (!cleanFragment) return snapshot;
  if (
    (assetId && snapshot.text.includes(assetId))
    || snapshot.text.includes(cleanFragment)
  ) {
    return snapshot;
  }
  if (!snapshot.text.trim() && snapshot.mentions.length === 0) {
    return {
      text: cleanFragment,
      segments: [{ type: 'text', text: cleanFragment }],
      mentions: [],
    };
  }
  const suffix = `${snapshot.text.endsWith('\n') || !snapshot.text ? '' : '\n'}${cleanFragment}`;
  const combined = snapshot.text + suffix;
  return {
    text: combined,
    segments: [...snapshot.segments, { type: 'text', text: suffix }],
    mentions: snapshot.mentions,
  };
}

export function removeFreeAssetPromptFromSnapshot(
  snapshot: ComposerSnapshot,
  fragment: string,
  _assetId?: string,
): ComposerSnapshot {
  const sourceSegments: readonly SuperAgentPromptSegment[] = snapshot.segments.length > 0
    ? snapshot.segments
    : (snapshot.text ? [{ type: 'text', text: snapshot.text }] : []);
  if (sourceSegments.length === 0) return snapshot;

  const paragraphs = splitSegmentsIntoParagraphs(sourceSegments);
  const kept = paragraphs.filter(paragraph => {
    if (paragraph.some(segment => segment.type !== 'text')) return true;
    const lineText = paragraph.map(segment => (segment.type === 'text' ? segment.text : '')).join('');
    return !isGeneratedFreeAssetLine(lineText, fragment);
  });
  if (kept.length === paragraphs.length) return snapshot;
  return joinParagraphsToSnapshot(kept, snapshot.mentions);
}

export function toggleFreeGameAssetSelection(params: {
  prompt: string;
  asset: FreeGameAssetSummary;
  composerText: string;
  onToggleAttachment: (item: SuperAgentResourceAttachment) => boolean | void;
  onPickPrompt: (
    prompt: string,
    meta?: {
      optionsPatch?: { gameTemplate: null };
      promptMode?: 'append' | 'remove';
      assetId?: string;
    },
  ) => void;
  onApplyTemplate: () => void;
  onFocusComposer?: () => void;
}): void {
  const { prompt, asset, composerText, onToggleAttachment, onPickPrompt, onApplyTemplate, onFocusComposer } = params;
  const added = onToggleAttachment(buildFreeGameAssetAttachment(asset));
  if (added === false) {
    if (hasGeneratedFreeAssetPrompt(composerText, prompt)) {
      onPickPrompt(prompt, { promptMode: 'remove', assetId: asset.id });
    }
    return;
  }
  if (!composerText.includes(asset.id)) {
    onPickPrompt(prompt, {
      optionsPatch: { gameTemplate: null },
      promptMode: 'append',
      assetId: asset.id,
    });
  }
  onApplyTemplate();
  onFocusComposer?.();
}
