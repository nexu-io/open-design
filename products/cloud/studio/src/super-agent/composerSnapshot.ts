import { $getRoot, $isElementNode, $isLineBreakNode, $isParagraphNode, $isTextNode, type EditorState, type RangeSelection } from 'lexical';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import type { SuperAgentPromptSegment, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { $isMentionNode } from './ComposerMention';
import { mentionsWithAutoSpace } from './composerInput';

export type ComposerSnapshot = {
  text: string;
  segments: SuperAgentPromptSegment[];
  mentions: SuperAgentResourceAttachment[];
};

function pushTextSegment(segments: SuperAgentPromptSegment[], text: string): void {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last && last.type === 'text') {
    last.text += text;
  } else {
    segments.push({ type: 'text', text });
  }
}

export function serializeLexicalEditorState(editorState: EditorState): ComposerSnapshot {
  let result: ComposerSnapshot = { text: '', segments: [], mentions: [] };
  editorState.read(() => {
    const root = $getRoot();
    const paragraphs = root.getChildren();
    const textParts: string[] = [];
    const segments: SuperAgentPromptSegment[] = [];
    const mentionMap = new Map<string, SuperAgentResourceAttachment>();

    paragraphs.forEach((para, paraIdx) => {
      if (paraIdx > 0) {
        textParts.push('\n');
        pushTextSegment(segments, '\n');
      }
      if ($isElementNode(para)) {
        for (const child of para.getChildren()) {
          if ($isMentionNode(child)) {
            const att = child.getAttachment();
            const key = resourceAttachmentKey(att);
            if (!mentionMap.has(key)) mentionMap.set(key, att);
            const tokenText = `@${att.title}`;
            textParts.push(tokenText);
            segments.push({
              type: 'mention',
              attachmentKey: key,
              label: att.title,
              kind: att.kind,
            });
            if (child.hasAutoSpace()) mentionsWithAutoSpace.add(segments[segments.length - 1]);
          } else if ($isLineBreakNode(child)) {
            textParts.push('\n');
            pushTextSegment(segments, '\n');
          } else {
            const chunk = child.getTextContent();
            if (chunk) {
              textParts.push(chunk);
              pushTextSegment(segments, chunk);
            }
          }
        }
      } else {
        const chunk = para.getTextContent();
        if (chunk) {
          textParts.push(chunk);
          pushTextSegment(segments, chunk);
        }
      }
    });

    result = {
      text: textParts.join(''),
      segments,
      mentions: [...mentionMap.values()],
    };
  });
  return result;
}

export function serializeSelectionSlice(selection: RangeSelection): ComposerSnapshot | null {
  const nodes = selection.getNodes();
  if (!nodes.some(node => $isMentionNode(node))) return null;

  const anchorPoint = selection.isBackward() ? selection.focus : selection.anchor;
  const focusPoint = selection.isBackward() ? selection.anchor : selection.focus;
  const textParts: string[] = [];
  const segments: SuperAgentPromptSegment[] = [];
  const mentionMap = new Map<string, SuperAgentResourceAttachment>();

  let lastParentKey: string | null = null;
  for (const node of nodes) {
    if ($isParagraphNode(node)) {
      if (lastParentKey !== null && lastParentKey !== node.getKey()) {
        textParts.push('\n');
        pushTextSegment(segments, '\n');
      }
      lastParentKey = node.getKey();
      continue;
    }
    const parentKey = node.getParent()?.getKey() ?? null;
    if (lastParentKey !== null && parentKey !== null && parentKey !== lastParentKey) {
      textParts.push('\n');
      pushTextSegment(segments, '\n');
    }
    if (parentKey) lastParentKey = parentKey;

    if ($isMentionNode(node)) {
      const att = node.getAttachment();
      const key = resourceAttachmentKey(att);
      if (!mentionMap.has(key)) mentionMap.set(key, att);
      const tokenText = `@${att.title}`;
      textParts.push(tokenText);
      segments.push({
        type: 'mention',
        attachmentKey: key,
        label: att.title,
        kind: att.kind,
      });
      if (node.hasAutoSpace()) mentionsWithAutoSpace.add(segments[segments.length - 1]);
    } else if ($isLineBreakNode(node)) {
      textParts.push('\n');
      pushTextSegment(segments, '\n');
    } else if ($isTextNode(node)) {
      const full = node.getTextContent();
      const start = node.getKey() === anchorPoint.key ? anchorPoint.offset : 0;
      const end = node.getKey() === focusPoint.key ? focusPoint.offset : full.length;
      const chunk = full.slice(Math.min(start, end), Math.max(start, end));
      if (chunk) {
        textParts.push(chunk);
        pushTextSegment(segments, chunk);
      }
    }
  }

  return {
    text: textParts.join(''),
    segments,
    mentions: [...mentionMap.values()],
  };
}
