import { serializeLexicalEditorState, type ComposerSnapshot } from './composerSnapshot';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { ComposerHandoff, HANDOFF_UPLOAD_TAG } from './ComposerHandoff';
import { LexicalComposerContext, useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { createEmptyHistoryState, HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import {
  $createLineBreakNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $nodesOfType,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  FOCUS_COMMAND,
  KEY_ENTER_COMMAND,
  PASTE_COMMAND,
  type EditorState,
  type LexicalEditor,
  type LexicalNode,
} from 'lexical';
import { useEffect, useContext, useLayoutEffect, useRef, useState } from 'react';
import { type SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { $createMentionNode, $removeSkillMention, MentionNode } from './ComposerMention';
import { isSkillResource } from './skillDisplay';
import { composerInput, composerTrigger, COMPOSER_FRAGMENT_MIME, extractClipboardFiles, mentionsWithAutoSpace, readComposerFragment } from './composerInput';
export type { ComposerSnapshot } from './composerSnapshot';
export { COMPOSER_FRAGMENT_MIME } from './composerInput';

export type ComposerMentionTrigger = {
  active: boolean;
  kind: 'at' | 'slash';
  query: string;
} | null;

type MenuKeyAction = 'up' | 'down' | 'confirm' | 'escape';

function detectTriggerInSelection(): ComposerMentionTrigger {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const anchorNode = selection.anchor.getNode();
  if (!$isTextNode(anchorNode)) return null;
  const textBefore = anchorNode.getTextContent().slice(0, selection.anchor.offset);
  return composerTrigger(textBefore);
}

function EditorPlugins({
  editorRef,
  disabled,
  mentionMenuOpen,
  onMenuKey,
  onChange,
  onTriggerChange,
  onSubmit,
  onPasteFiles,
  onRestoreMentions,
  fixedSkill,
  singleSkill,
  onEmptyChange,
}: {
  editorRef?: React.MutableRefObject<LexicalEditor | null>;
  disabled: boolean;
  mentionMenuOpen: boolean;
  onMenuKey?: (action: MenuKeyAction) => void;
  onChange: (snapshot: ComposerSnapshot) => void;
  onTriggerChange: (trigger: ComposerMentionTrigger) => void;
  onSubmit?: (oppositeFollowUp: boolean) => void;
  onPasteFiles?: (files: File[]) => void;
  fixedSkill?: boolean;
  singleSkill?: boolean;
  onRestoreMentions?: (items: SuperAgentResourceAttachment[]) => void;
  onEmptyChange: (empty: boolean) => void;
}) {
  const context = useLexicalComposerContext();
  const [editor] = context;
  const handoff = useContext(ComposerHandoff);
  useLayoutEffect(() => {
    if (handoff && !handoff.consumed) handoff.editor = context;
  }, [context, handoff]);
  if (editorRef) editorRef.current = editor;

  const mentionMenuOpenRef = useRef(mentionMenuOpen);
  mentionMenuOpenRef.current = mentionMenuOpen;
  const onMenuKeyRef = useRef(onMenuKey);
  onMenuKeyRef.current = onMenuKey;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onTriggerChangeRef = useRef(onTriggerChange);
  onTriggerChangeRef.current = onTriggerChange;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  const onPasteFilesRef = useRef(onPasteFiles);
  onPasteFilesRef.current = onPasteFiles;
  const onRestoreMentionsRef = useRef(onRestoreMentions);
  onRestoreMentionsRef.current = onRestoreMentions;
  const onEmptyChangeRef = useRef(onEmptyChange);
  onEmptyChangeRef.current = onEmptyChange;

  useEffect(() => {
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  useLayoutEffect(() => {
    let lastTriggerJson = '';
    const notify = (editorState: EditorState, insertedUpload = false) => {
      const snap = serializeLexicalEditorState(editorState);
      onEmptyChangeRef.current(snap.text.length === 0 && snap.mentions.length === 0);
      // Only the upload itself may extend a queued prompt. User edits still cancel it.
      if (insertedUpload && handoff?.submit != null && !handoff.consumed) handoff.submit = snap.text;
      onChangeRef.current(snap);
      editorState.read(() => {
        if (editor.isComposing()) return;
        const trig = detectTriggerInSelection();
        const nextJson = JSON.stringify(trig);
        if (nextJson !== lastTriggerJson) {
          lastTriggerJson = nextJson;
          onTriggerChangeRef.current(trig);
        }
      });
    };
    // A fresh editor is empty until its parent restores the pending native input.
    if (handoff?.editor && !handoff.consumed && !editor.getEditorState().isEmpty()) notify(editor.getEditorState());
    return editor.registerUpdateListener(({ editorState, tags }) => notify(editorState, tags.has(HANDOFF_UPLOAD_TAG)));
  }, [editor, handoff]);

  useEffect(() => {
    const cleanups = [
      editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          if (!$isRangeSelection($getSelection())) {
            $getRoot().selectEnd();
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        event => {
          if (event?.isComposing || event?.keyCode === 229) return false;
          if (mentionMenuOpenRef.current) {
            event?.preventDefault();
            onMenuKeyRef.current?.('confirm');
            return true;
          }
          if (!event?.shiftKey) {
            event?.preventDefault();
            onSubmitRef.current?.(Boolean(event?.metaKey || event?.ctrlKey));
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        PASTE_COMMAND,
        event => {
          const clipboardData = event && 'clipboardData' in event ? event.clipboardData : null;
          if (!clipboardData) return false;
          const rawFrag = clipboardData.getData(COMPOSER_FRAGMENT_MIME);
          if (rawFrag) {
            try {
              const parsed = readComposerFragment(rawFrag, { fixedSkill, singleSkill });
              if (parsed) {
                event!.preventDefault();
                const previousSkills = singleSkill && parsed.mentions.some(isSkillResource)
                  ? $nodesOfType(MentionNode).filter(node => isSkillResource(node.getAttachment()))
                  : [];
                const byKey = new Map(parsed.mentions.map(m => [resourceAttachmentKey(m), m]));
                let selection = $getSelection();
                if (!$isRangeSelection(selection)) {
                  $getRoot().selectEnd();
                  selection = $getSelection();
                }
                if ($isRangeSelection(selection)) {
                  const nodes: LexicalNode[] = [];
                  for (const seg of parsed.segments) {
                    if (seg.type === 'mention') {
                      const att = byKey.get(seg.attachmentKey);
                      if (att) nodes.push($createMentionNode(att, mentionsWithAutoSpace.has(seg)));
                      else nodes.push($createTextNode(`@${seg.label}`));
                    } else if (seg.text) {
                      const lines = seg.text.split('\n');
                      lines.forEach((line, idx) => {
                        if (idx > 0) nodes.push($createLineBreakNode());
                        if (line) nodes.push($createTextNode(line));
                      });
                    }
                  }
                  if (nodes.length) {
                    // Keep selection offsets intact until the fragment has replaced the selected text.
                    selection.insertNodes(nodes);
                    for (const node of previousSkills) {
                      if (node.isAttached()) $removeSkillMention(node);
                    }
                  }
                }
                onRestoreMentionsRef.current?.(parsed.mentions);
                return true;
              }
            } catch {
              // fail-open: Malformed clipboard metadata still allows a plain text paste.
            }
          }

          const files = extractClipboardFiles(clipboardData);
          if (files.length > 0 && onPasteFilesRef.current) {
            event!.preventDefault();
            onPasteFilesRef.current(files);
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    ];

    return () => {
      for (const unregister of cleanups) unregister();
    };
  }, [editor, fixedSkill, singleSkill]);

  return null;
}

type ComposerExample = {
  placeholderPrefix?: string;
  /** Display-only wording around the prompt. Tab inserts only text. */
  placeholderText?: string;
  text: string;
  hint: string;
  onAccept?: () => void;
};

export type ComposerPromptEditorProps = {
  ariaLabel: string;
  placeholder: string;
  inlinePlaceholder?: string;
  example?: ComposerExample;
  disabled?: boolean;
  mentionMenuOpen?: boolean;
  onMenuKey?: (action: MenuKeyAction) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onChange: (snapshot: ComposerSnapshot) => void;
  onTriggerChange: (trigger: ComposerMentionTrigger) => void;
  onSubmit?: (oppositeFollowUp: boolean) => void;
  onPasteFiles?: (files: File[]) => void;
  fixedSkill?: boolean;
  singleSkill?: boolean;
  onRestoreMentions?: (items: SuperAgentResourceAttachment[]) => void;
  editorRef?: React.MutableRefObject<LexicalEditor | null>;
  children?: React.ReactNode;
};

// The workspace adds menu navigation, structured editing and clipboard commands
// to the same editor. History and input handling are live from the first key.
export function ComposerPromptEditor(props: ComposerPromptEditorProps) {
  const { editorRef, children, disabled = false, mentionMenuOpen = false, onMenuKey, onFocus, onBlur,
    onChange, onTriggerChange, onSubmit, onPasteFiles, onRestoreMentions } = props;
  const handoff = useContext(ComposerHandoff);
  const [transfer] = useState(() => handoff && !handoff.consumed ? handoff : null);
  const [existing] = useState(() => transfer?.editor);
  const [isEmpty, setIsEmpty] = useState(true);

  const input = composerInput(props, isEmpty);
  const [history] = useState(() => transfer ? (transfer.history ??= createEmptyHistoryState()) : undefined);

  const [initialConfig] = useState(
    () => ({
      namespace: 'OpenMotionSuperAgentComposer',
      nodes: [MentionNode],
      editable: !disabled,
      theme: {
        paragraph: 'om-sa-composer-paragraph',
      },
      onError(error: Error) {
        console.error('SuperAgent Composer Error:', error);
      },
    }),
  );

  const plugins = (
    <>
      <PlainTextPlugin
        contentEditable={<ContentEditable {...input.attributes} onFocus={onFocus} onBlur={onBlur} />}
        placeholder={input.placeholder}
        ErrorBoundary={LexicalErrorBoundary}
      />
      <HistoryPlugin externalHistoryState={history} />
      <EditorPlugins
        editorRef={editorRef}
        disabled={disabled}
        mentionMenuOpen={mentionMenuOpen}
        onMenuKey={onMenuKey}
        onChange={onChange}
        onTriggerChange={onTriggerChange}
        onSubmit={onSubmit}
        onPasteFiles={onPasteFiles}
        fixedSkill={props.fixedSkill}
        singleSkill={props.singleSkill}
        onRestoreMentions={onRestoreMentions}
        onEmptyChange={setIsEmpty}
      />
      {children}
    </>
  );
  return (
    <div className="om-sa-composer-editor-shell" data-empty={isEmpty || undefined} data-disabled={disabled || undefined}>
      {existing
        ? <LexicalComposerContext.Provider value={existing}>{plugins}</LexicalComposerContext.Provider>
        : <LexicalComposer initialConfig={initialConfig}>{plugins}</LexicalComposer>}
    </div>
  );
}
