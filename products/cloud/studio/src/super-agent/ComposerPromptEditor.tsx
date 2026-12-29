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
import { type SuperAgentPromptSegment, type SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { $createMentionNode, MentionNode } from './ComposerMention';
import { composerInput, COMPOSER_FRAGMENT_MIME, extractClipboardFiles } from './composerInput';
export type { ComposerSnapshot } from './composerSnapshot';
export { COMPOSER_FRAGMENT_MIME } from './composerInput';

export type ComposerMentionTrigger = {
  active: boolean;
  kind: 'at' | 'slash';
  query: string;
} | null;

type MenuKeyAction = 'up' | 'down' | 'confirm' | 'escape';

const TRIGGER_RE = /(?:^|[^A-Za-z0-9_])@([^\s@]{0,64})$/;
const SLASH_TRIGGER_RE = /(?:^|\s)\/([^\s/]{0,40})$/;

function detectTriggerInSelection(): ComposerMentionTrigger {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const anchorNode = selection.anchor.getNode();
  if (!$isTextNode(anchorNode)) return null;
  const textBefore = anchorNode.getTextContent().slice(0, selection.anchor.offset);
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
              const parsed = JSON.parse(rawFrag) as {
                segments?: SuperAgentPromptSegment[];
                mentions?: SuperAgentResourceAttachment[];
              };
              if (Array.isArray(parsed.segments) && parsed.mentions?.length) {
                event!.preventDefault();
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
                      if (att) nodes.push($createMentionNode(att));
                      else nodes.push($createTextNode(`@${seg.label}`));
                    } else if (seg.text) {
                      const lines = seg.text.split('\n');
                      lines.forEach((line, idx) => {
                        if (idx > 0) nodes.push($createLineBreakNode());
                        if (line) nodes.push($createTextNode(line));
                      });
                    }
                  }
                  if (nodes.length) selection.insertNodes(nodes);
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
  }, [editor]);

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
