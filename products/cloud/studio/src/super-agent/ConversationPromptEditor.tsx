import { serializeLexicalEditorState, serializeSelectionSlice, type ComposerSnapshot } from './composerSnapshot';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $addUpdateTag,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $nodesOfType,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_HIGH,
  COPY_COMMAND,
  CUT_COMMAND,
  HISTORY_PUSH_TAG,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_TAB_COMMAND,
  TextNode,
  type LexicalEditor,
  type LexicalNode,
} from 'lexical';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { type SuperAgentPromptSegment, type SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { isSkillResource } from './skillDisplay';
import { mentionsWithAutoSpace, writeComposerFragment } from './composerInput';
import { MentionNode, $createMentionNode, $isMentionNode, $removeSkillMention, MentionEditorContext, MentionView } from './ComposerMention';
import { HANDOFF_UPLOAD_TAG } from './ComposerHandoff';
import { ComposerPromptEditor, COMPOSER_FRAGMENT_MIME, type ComposerPromptEditorProps } from './ComposerPromptEditor';
import { MentionDecoratorView } from './MentionNode';
export type { ComposerSnapshot } from './composerSnapshot';
export { COMPOSER_FRAGMENT_MIME, type ComposerMentionTrigger } from './ComposerPromptEditor';

export type ConversationPromptEditorHandle = {
  focus: () => void;
  clear: () => void;
  clearTrigger: () => void;
  getSnapshot: () => ComposerSnapshot;
  setPlainText: (text: string) => void;
  appendPrompt: (prompt: string) => void;
  setStructuredContent: (
    text: string,
    segments?: SuperAgentPromptSegment[],
    attachments?: SuperAgentResourceAttachment[],
    options?: { resetHistory?: boolean; selection?: { start: number; end: number; backward: boolean } },
  ) => void;
  insertMention: (
    item: SuperAgentResourceAttachment,
    options?: { singleSkill?: boolean; replaceTrigger?: boolean; handoffUpload?: boolean },
  ) => void;
  removeMentionByKey: (attachmentKey: string) => void;
};

function appendLinesToParagraphs(root: ReturnType<typeof $getRoot>, text: string) {
  const lines = text.split('\n');
  lines.forEach(line => {
    const para = $createParagraphNode();
    if (line) para.append($createTextNode(line));
    root.append(para);
  });
}

// Native offsets count each paragraph break once and each mention as its @label.
function $restoreSelection({ start, end, backward }: { start: number; end: number; backward: boolean }) {
  const range = $createRangeSelection();
  const locate = (point: typeof range.anchor, offset: number) => {
    for (const paragraph of $getRoot().getChildren()) {
      if (!$isElementNode(paragraph)) continue;
      let index = 0;
      for (const child of paragraph.getChildren()) {
        const length = child.getTextContentSize();
        if (offset <= length) {
          if ($isTextNode(child)) point.set(child.getKey(), offset, 'text');
          else point.set(paragraph.getKey(), index + Number(offset > 0), 'element');
          return;
        }
        offset -= length;
        index++;
      }
      if (offset === 0) {
        point.set(paragraph.getKey(), index, 'element');
        return;
      }
      offset--;
    }
    point.set($getRoot().getKey(), $getRoot().getChildrenSize(), 'element');
  };
  locate(range.anchor, backward ? end : start);
  locate(range.focus, backward ? start : end);
  $setSelection(range);
}

function $replacePlainText(text: string) {
  const root = $getRoot();
  root.clear();
  appendLinesToParagraphs(root, text);
  root.selectEnd();
}

function $removeMention(node: MentionNode) {
  if (isSkillResource(node.getAttachment())) $removeSkillMention(node);
  else node.remove();
}

function removeAdjacentMentionOnBackspace(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const anchorNode = selection.anchor.getNode();
  if (selection.anchor.type === 'text' && selection.anchor.offset === 0) {
    const prev = anchorNode.getPreviousSibling();
    if ($isMentionNode(prev)) {
      $removeMention(prev);
      return true;
    }
  } else if ($isElementNode(anchorNode) && selection.anchor.offset > 0) {
    const prev = anchorNode.getChildAtIndex(selection.anchor.offset - 1);
    if ($isMentionNode(prev)) {
      $removeMention(prev);
      return true;
    }
  }
  return false;
}

function removeAdjacentMentionOnDelete(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const anchorNode = selection.anchor.getNode();
  if ($isTextNode(anchorNode) && selection.anchor.offset === anchorNode.getTextContentSize()) {
    const next = anchorNode.getNextSibling();
    if ($isMentionNode(next)) {
      $removeMention(next);
      return true;
    }
  } else if ($isElementNode(anchorNode)) {
    const next = anchorNode.getChildAtIndex(selection.anchor.offset);
    if ($isMentionNode(next)) {
      $removeMention(next);
      return true;
    }
  }
  return false;
}

function ConversationCommands({
  example, mentionMenuOpen, onMenuKey, onCancelEdit,
}: Pick<ComposerPromptEditorProps, 'example' | 'mentionMenuOpen' | 'onMenuKey'> & { onCancelEdit?: () => void }) {
  const [editor] = useLexicalComposerContext();
  const exampleRef = useRef(example);
  exampleRef.current = example;
  const mentionMenuOpenRef = useRef(mentionMenuOpen);
  mentionMenuOpenRef.current = mentionMenuOpen;
  const onMenuKeyRef = useRef(onMenuKey);
  onMenuKeyRef.current = onMenuKey;
  const onCancelEditRef = useRef(onCancelEdit);
  onCancelEditRef.current = onCancelEdit;
  useEffect(() => {
    const cleanups = [
      // Once the separator is deleted, a later space belongs to the user.
      editor.registerNodeTransform(MentionNode, node => node.syncAutoSpace()),
      editor.registerNodeTransform(TextNode, node => {
        const previous = node.getPreviousSibling();
        if ($isMentionNode(previous)) previous.syncAutoSpace();
        // Once displaced, the space belongs to the user's editable brief.
        if (node.isToken() && node.getTextContent() === ' ' && !($isMentionNode(previous) && previous.hasAutoSpace())) {
          node.setMode('normal');
        }
      }),
      editor.registerCommand(
        KEY_ARROW_DOWN_COMMAND,
        event => {
          if (!mentionMenuOpenRef.current) return false;
          event?.preventDefault();
          onMenuKeyRef.current?.('down');
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ARROW_UP_COMMAND,
        event => {
          if (!mentionMenuOpenRef.current) return false;
          event?.preventDefault();
          onMenuKeyRef.current?.('up');
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_TAB_COMMAND,
        event => {
          if (mentionMenuOpenRef.current) {
            event?.preventDefault();
            onMenuKeyRef.current?.('confirm');
            return true;
          }
          const current = exampleRef.current;
          if (!current || !event || event.defaultPrevented || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
            || event.isComposing || event.keyCode === 229 || editor.isComposing() || !editor.isEditable()
            || $getRoot().getTextContentSize() !== 0) return false;
          event.preventDefault();
          $addUpdateTag(HISTORY_PUSH_TAG);
          $replacePlainText(current.text);
          current.onAccept?.();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        event => {
          if (mentionMenuOpenRef.current) {
            event?.preventDefault();
            onMenuKeyRef.current?.('escape');
            return true;
          }
          if (onCancelEditRef.current) {
            event?.preventDefault();
            onCancelEditRef.current();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        event => {
          if (removeAdjacentMentionOnBackspace()) {
            event?.preventDefault();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_DELETE_COMMAND,
        event => {
          if (removeAdjacentMentionOnDelete()) {
            event?.preventDefault();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        COPY_COMMAND,
        event => {
          const clipboardData = event && 'clipboardData' in event ? event.clipboardData : null;
          if (!clipboardData) return false;
          const selection = $getSelection();
          if (!$isRangeSelection(selection) || selection.isCollapsed()) return false;
          const slice = serializeSelectionSlice(selection);
          if (!slice) return false;
          event!.preventDefault();
          clipboardData.setData('text/plain', slice.text);
          clipboardData.setData(
            COMPOSER_FRAGMENT_MIME,
            writeComposerFragment(slice),
          );
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        CUT_COMMAND,
        event => {
          const clipboardData = event && 'clipboardData' in event ? event.clipboardData : null;
          if (!clipboardData) return false;
          const selection = $getSelection();
          if (!$isRangeSelection(selection) || selection.isCollapsed()) return false;
          const slice = serializeSelectionSlice(selection);
          if (!slice) return false;
          event!.preventDefault();
          clipboardData.setData('text/plain', slice.text);
          clipboardData.setData(
            COMPOSER_FRAGMENT_MIME,
            writeComposerFragment(slice),
          );
          const chip = slice.segments.length === 1 && slice.segments[0].type === 'mention'
            ? selection.getNodes().find($isMentionNode) : undefined;
          if (chip?.hasAutoSpace()) $removeMention(chip);
          else selection.removeText();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    ];

    return () => {
      for (const unregister of cleanups) unregister();
    };
  }, [editor]);

  return null;
}

export const ConversationPromptEditor = forwardRef<
  ConversationPromptEditorHandle,
  Omit<ComposerPromptEditorProps, 'children' | 'editorRef'> & {
    onCancelEdit?: () => void;
    onRemoveSkill?: (item: SuperAgentResourceAttachment) => void;
    onOpenMention?: (item: SuperAgentResourceAttachment) => void;
  }
>(function ConversationPromptEditor({ onOpenMention, onRemoveSkill, onCancelEdit, ...props }, ref) {
  const editorRef = useRef<LexicalEditor | null>(null);
  const mentionContextValue = useMemo(
    () => ({ onOpenMention, onRemoveSkill }),
    [onOpenMention, onRemoveSkill],
  );

  useImperativeHandle(
    ref,
    () => ({
      focus() {
        const editor = editorRef.current;
        if (!editor) return;
        editor.getRootElement()?.focus();
        editor.focus();
      },
      clear() {
        const editor = editorRef.current;
        if (!editor) return;
        const wasFocused = editor.getRootElement() === document.activeElement;
        editor.update(
          () => {
            const root = $getRoot();
            root.clear();
            const para = $createParagraphNode();
            root.append(para);
            if (wasFocused) para.selectEnd();
            else $setSelection(null);
          },
          { discrete: true },
        );
        editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
      },
      clearTrigger() {
        const editor = editorRef.current;
        if (!editor) return;
        editor.update(() => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection) || !selection.isCollapsed()) return;
          const anchorNode = selection.anchor.getNode();
          if (!$isTextNode(anchorNode)) return;
          const full = anchorNode.getTextContent();
          const offset = selection.anchor.offset;
          const before = full.slice(0, offset);
          const atMatched = /(?:^|([^A-Za-z0-9_]))@([^\s@]{0,64})$/.exec(before);
          const slashMatched = atMatched ? null : /(?:^|(\s))\/([^\s/]{0,40})$/.exec(before);
          const matched = atMatched ?? slashMatched;
          if (!matched) return;
          const tokenStart = matched.index + (matched[1] ? matched[1].length : 0);
          const nextText = full.slice(0, tokenStart) + full.slice(offset);
          anchorNode.setTextContent(nextText);
          anchorNode.select(tokenStart, tokenStart);
        });
      },
      getSnapshot() {
        const editor = editorRef.current;
        if (!editor) return { text: '', segments: [], mentions: [] };
        return serializeLexicalEditorState(editor.getEditorState());
      },
      appendPrompt(prompt: string) {
        const editor = editorRef.current;
        if (!editor || !editor.isEditable()) return;
        editor.getRootElement()?.focus();
        const { text } = serializeLexicalEditorState(editor.getEditorState());
        editor.update(() => {
          const root = $getRoot();
          if (!text.includes(prompt)) {
            if (text) root.append($createParagraphNode());
            else root.clear();
            appendLinesToParagraphs(root, prompt);
          }
          root.selectEnd();
        }, { discrete: true, tag: HISTORY_PUSH_TAG });
      },
      setPlainText(text: string) {
        const editor = editorRef.current;
        if (!editor) return;
        editor.update(() => $replacePlainText(text));
      },
      setStructuredContent(text, segments, attachments = [], options) {
        const editor = editorRef.current;
        if (!editor) return;
        const resetHistory = options?.resetHistory;
        const keepFocus = !resetHistory || editor.getRootElement() === document.activeElement;
        const byKey = new Map(attachments.map(item => [resourceAttachmentKey(item), item]));
        editor.update(() => {
          const root = $getRoot();
          root.clear();
          if (!segments?.length) {
            appendLinesToParagraphs(root, text);
            if (keepFocus) root.selectEnd();
            else $setSelection(null);
            return;
          }
          let para = $createParagraphNode();
          root.append(para);
          for (const seg of segments) {
            if (seg.type === 'mention') {
              const att = byKey.get(seg.attachmentKey);
              if (att) {
                para.append($createMentionNode(att, mentionsWithAutoSpace.has(seg)));
              } else {
                para.append($createTextNode(`@${seg.label}`));
              }
            } else if (seg.text) {
              const lines = seg.text.split('\n');
              lines.forEach((line, idx) => {
                if (idx > 0) {
                  para = $createParagraphNode();
                  root.append(para);
                }
                if (line) para.append($createTextNode(line));
              });
            }
          }
          if (keepFocus && options?.selection) $restoreSelection(options.selection);
          else if (keepFocus) para.selectEnd();
          else $setSelection(null);
        }, resetHistory ? { discrete: true } : undefined);
        // Undo must stay inside the studio that owns this draft.
        if (resetHistory) editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
      },
      insertMention(item, opts) {
        const editor = editorRef.current;
        if (!editor) return;
        editor.update(() => {
          const previousSkills = opts?.singleSkill
            ? $nodesOfType(MentionNode).filter(node => isSkillResource(node.getAttachment()))
            : [];
          if (previousSkills.length && !opts?.replaceTrigger) {
            const [current, ...extra] = previousSkills;
            extra.forEach($removeSkillMention);
            current!.replace($createMentionNode(item, current!.hasAutoSpace()));
            return;
          }
          // Insert or replace the @trigger before removing older skill chips so removing a leading
          // chip + separator space never shifts selection.anchor.offset into adjacent brief text.
          const removePreviousSkills = () => {
            previousSkills.forEach($removeSkillMention);
          };
          let selection = $getSelection();
          if (!$isRangeSelection(selection)) {
            $getRoot().selectEnd();
            selection = $getSelection();
          }
          if (!$isRangeSelection(selection)) return;

          if (opts?.replaceTrigger) {
            const anchorNode = selection.anchor.getNode();
            if (selection.isCollapsed() && $isTextNode(anchorNode)) {
              const full = anchorNode.getTextContent();
              const offset = selection.anchor.offset;
              const before = full.slice(0, offset);
              const matched = /(?:^|([^A-Za-z0-9_]))@([^\s@]{0,64})$/.exec(before);
              if (matched) {
                const tokenStart = matched.index + (matched[1] ? matched[1].length : 0);
                const nextText = full.slice(0, tokenStart) + full.slice(offset);
                const beforeText = full.slice(0, tokenStart);
                const afterText = full.slice(offset);
                const addSpace = !afterText.startsWith(' ');
                const mentionNode = $createMentionNode(item, addSpace && isSkillResource(item));
                const trailingSpace = $createTextNode(addSpace ? ' ' : '');

                if (!nextText) {
                  anchorNode.replace(mentionNode);
                  if (trailingSpace.getTextContent()) {
                    mentionNode.insertAfter(trailingSpace);
                    trailingSpace.selectEnd();
                  } else {
                    mentionNode.selectNext();
                  }
                  removePreviousSkills();
                  return;
                }

                anchorNode.setTextContent(beforeText);
                if (beforeText) {
                  anchorNode.insertAfter(mentionNode);
                } else {
                  anchorNode.replace(mentionNode);
                }
                const afterNode = afterText ? $createTextNode(afterText) : null;
                if (trailingSpace.getTextContent()) {
                  mentionNode.insertAfter(trailingSpace);
                  if (afterNode) trailingSpace.insertAfter(afterNode);
                  trailingSpace.selectEnd();
                } else if (afterNode) {
                  mentionNode.insertAfter(afterNode);
                  afterNode.select(0, 0);
                } else {
                  mentionNode.selectNext();
                }
                removePreviousSkills();
                return;
              }
            }
          }

          const mentionNode = $createMentionNode(item, isSkillResource(item));
          const trailingSpace = $createTextNode(' ');
          selection.insertNodes([mentionNode, trailingSpace]);
          trailingSpace.selectEnd();
          removePreviousSkills();
        }, opts?.handoffUpload ? { discrete: true, tag: HANDOFF_UPLOAD_TAG } : undefined);
      },
      removeMentionByKey(attachmentKey) {
        const editor = editorRef.current;
        if (!editor) return;
        editor.update(() => {
          const visit = (nodes: LexicalNode[]) => {
            for (const node of nodes) {
              if ($isMentionNode(node) && resourceAttachmentKey(node.getAttachment()) === attachmentKey) {
                $removeMention(node);
              } else if ($isElementNode(node)) {
                visit(node.getChildren());
              }
            }
          };
          visit($getRoot().getChildren());
        });
      },
    }),
    [],
  );

  return (
    <MentionView.Provider value={MentionDecoratorView}>
      <MentionEditorContext.Provider value={mentionContextValue}>
        <ComposerPromptEditor {...props} editorRef={editorRef}>
          <ConversationCommands example={props.disabled ? undefined : props.example} mentionMenuOpen={props.mentionMenuOpen} onMenuKey={props.onMenuKey}
            onCancelEdit={onCancelEdit} />
        </ComposerPromptEditor>
      </MentionEditorContext.Provider>
    </MentionView.Provider>
  );
});
