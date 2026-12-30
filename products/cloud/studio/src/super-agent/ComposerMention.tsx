import {
  $applyNodeReplacement,
  $isTextNode,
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
  },
  SerializedLexicalNode
>;

export class MentionNode extends DecoratorNode<ReactElement> {
  __attachment: SuperAgentResourceAttachment;

  static getType(): string {
    return 'sa-mention';
  }

  static clone(node: MentionNode): MentionNode {
    return new MentionNode(node.__attachment, node.__key);
  }

  static importJSON(serializedNode: SerializedMentionNode): MentionNode {
    return $createMentionNode(serializedNode.attachment);
  }

  constructor(attachment: SuperAgentResourceAttachment, key?: NodeKey) {
    super(key);
    this.__attachment = attachment;
  }

  exportJSON(): SerializedMentionNode {
    return {
      ...super.exportJSON(),
      type: 'sa-mention',
      version: 1,
      attachment: this.__attachment,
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

export function $createMentionNode(attachment: SuperAgentResourceAttachment): MentionNode {
  return $applyNodeReplacement(new MentionNode(attachment));
}

export function $isMentionNode(node: LexicalNode | null | undefined): node is MentionNode {
  return node instanceof MentionNode;
}

// Skill insertion adds one separator before the prompt. Removing or replacing
// the chip must leave an otherwise empty editor ready for Tab completion.
export function $removeSkillMention(node: MentionNode) {
  const next = node.getNextSibling();
  if ($isTextNode(next) && next.getTextContent().startsWith(' ')) next.spliceText(0, 1, '');
  node.remove();
}
