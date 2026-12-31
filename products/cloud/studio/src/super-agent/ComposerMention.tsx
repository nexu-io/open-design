import {
  $applyNodeReplacement,
  $isElementNode,
  $isTextNode,
  DecoratorNode,
  type DOMExportOutput,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type PointType,
  type RangeSelection,
  type SerializedLexicalNode,
  type Spread,
} from 'lexical';
import { createContext, useContext, type ComponentType, type ReactElement } from 'react';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import { needsSkillSeparator } from './composerInput';

export const MentionView = createContext<ComponentType<{ attachment: SuperAgentResourceAttachment }> | null>(null);

function Decorator({ attachment }: { attachment: SuperAgentResourceAttachment }) {
  const View = useContext(MentionView);
  return View ? <View attachment={attachment} /> : <>@{attachment.title}</>;
}

export type MentionEditorContextValue = {
  onRemoveSkill?: (item: SuperAgentResourceAttachment) => void;
  onOpenMention?: (attachment: SuperAgentResourceAttachment) => void;
};

export const MentionEditorContext = createContext<MentionEditorContextValue>({});

export type SerializedMentionNode = Spread<
  {
    attachment: SuperAgentResourceAttachment;
    autoSpace?: boolean;
  },
  SerializedLexicalNode
>;

export class MentionNode extends DecoratorNode<ReactElement> {
  __attachment: SuperAgentResourceAttachment;
  __autoSpace: boolean | 'isolated';

  static getType(): string {
    return 'sa-mention';
  }

  static clone(node: MentionNode): MentionNode {
    return new MentionNode(node.__attachment, node.__autoSpace, node.__key);
  }

  static importJSON(serializedNode: SerializedMentionNode): MentionNode {
    return $createMentionNode(serializedNode.attachment, serializedNode.autoSpace);
  }

  constructor(attachment: SuperAgentResourceAttachment, autoSpace: boolean | 'isolated' = false, key?: NodeKey) {
    super(key);
    this.__attachment = attachment;
    this.__autoSpace = autoSpace;
  }

  exportJSON(): SerializedMentionNode {
    return {
      ...super.exportJSON(),
      type: 'sa-mention',
      version: 1,
      attachment: this.__attachment,
      autoSpace: this.hasAutoSpace(),
    };
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const dom = document.createElement('span');
    dom.className = 'om-sa-mention-slot';
    dom.setAttribute('data-mention-key', resourceAttachmentKey(this.__attachment));
    return dom;
  }

  updateDOM(): false {
    return false;
  }

  exportDOM(): DOMExportOutput {
    const span = document.createElement('span');
    span.setAttribute('data-mention-key', resourceAttachmentKey(this.__attachment));
    span.textContent = `@${this.__attachment.title}`;
    return { element: span };
  }

  getAttachment(): SuperAgentResourceAttachment {
    return this.getLatest().__attachment;
  }

  hasAutoSpace(): boolean {
    const owned = this.getLatest().__autoSpace;
    const next = this.getNextSibling();
    return $isTextNode(next) && next.getTextContent().startsWith(' ')
      && (owned === true || (owned === 'isolated' && next.isToken() && next.getTextContentSize() === 1));
  }

  syncAutoSpace(): void {
    const owned = this.getLatest().__autoSpace;
    if (!owned) return;
    if (!this.hasAutoSpace()) {
      this.getWritable().__autoSpace = false;
      return;
    }
    const next = this.getNextSibling();
    if (owned === 'isolated' || !$isTextNode(next)) return;
    // A token is atomic. Typing on either side creates ordinary text instead
    // of transferring ownership to a newly typed leading space.
    if (next.getTextContentSize() > 1) next.splitText(1);
    next.setMode('token');
    this.getWritable().__autoSpace = 'isolated';
  }

  getTextContent(): string {
    return `@${this.__attachment.title}`;
  }

  isInline(): true {
    return true;
  }

  isIsolated(): true {
    return true;
  }

  decorate(): ReactElement {
    return <Decorator attachment={this.__attachment} />;
  }
}

export function $createMentionNode(attachment: SuperAgentResourceAttachment, autoSpace = false): MentionNode {
  return $applyNodeReplacement(new MentionNode(attachment, autoSpace));
}

export function $isMentionNode(node: LexicalNode | null | undefined): node is MentionNode {
  return node instanceof MentionNode;
}

// Adjacent attachments can be removed in either order. Look through chips,
// stopping at the nearest text or the edge of this line.
function $nearbyText(node: LexicalNode | null, direction: 'previous' | 'next'): string {
  while ($isMentionNode(node)) {
    node = direction === 'previous' ? node.getPreviousSibling() : node.getNextSibling();
  }
  return $isTextNode(node) ? node.getTextContent() : '';
}

function $textBesidePoint(point: PointType, direction: 'previous' | 'next') {
  const node = point.getNode();
  const before = direction === 'previous';
  if ($isElementNode(node)) {
    return $nearbyText(node.getChildAtIndex(point.offset - (before ? 1 : 0)), direction);
  }
  const text = node.getTextContent();
  const local = before ? text.slice(0, point.offset) : text.slice(point.offset);
  return local || $nearbyText(before ? node.getPreviousSibling() : node.getNextSibling(), direction);
}

export function $pasteBoundary(selection: RangeSelection) {
  const [start, end] = selection.isBackward() ? [selection.focus, selection.anchor] : [selection.anchor, selection.focus];
  return { before: $textBesidePoint(start, 'previous'), after: $textBesidePoint(end, 'next') };
}

export function $removeSkillMention(node: MentionNode) {
  const next = node.getNextSibling();
  if (node.hasAutoSpace() && $isTextNode(next)) {
    const rest = next.getTextContent().slice(1);
    if (needsSkillSeparator($nearbyText(node.getPreviousSibling(), 'previous'), rest || $nearbyText(next.getNextSibling(), 'next'))) {
      next.setMode('normal');
    } else if (rest) next.spliceText(0, 1, '');
    else next.remove();
  }
  node.remove();
}
