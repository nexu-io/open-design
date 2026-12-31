import {
  $applyNodeReplacement,
  $getState,
  $isTextNode,
  $setState,
  createState,
  DecoratorNode,
  type DOMExportOutput,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from 'lexical';
import { createContext, useContext, type ComponentType, type ReactElement } from 'react';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';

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

// Distinct node state keeps Lexical from merging the separator into a user's
// adjacent space. Cutting the separator then removes its marker as well.
const skillSeparator = createState('skillSeparator', { parse: value => value === true });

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
      && (owned === true || (owned === 'isolated' && $getState(next, skillSeparator)));
  }

  syncAutoSpace(): void {
    if (!this.getLatest().__autoSpace) return;
    if (!this.hasAutoSpace()) {
      this.getWritable().__autoSpace = false;
      return;
    }
    const next = this.getNextSibling();
    if (!$isTextNode(next)) return;
    if (next.getTextContent().startsWith('  ')) {
      const [space, rest] = next.splitText(1);
      $setState(space, skillSeparator, true);
      $setState(rest, skillSeparator, false);
    }
    if (this.getLatest().__autoSpace === true && $getState(next, skillSeparator)) {
      this.getWritable().__autoSpace = 'isolated';
    }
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

// A pasted chip can sit immediately before a space that belongs to the brief.
export function $removeSkillMention(node: MentionNode) {
  const next = node.getNextSibling();
  if (node.hasAutoSpace() && $isTextNode(next)) next.spliceText(0, 1, '');
  node.remove();
}
