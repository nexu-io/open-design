import { forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import { ComposerHandoff } from './ComposerHandoff';
import { COMPOSER_FRAGMENT_MIME, composerInput, extractClipboardFiles } from './composerInput';
import type { ComposerSnapshot, ConversationPromptEditor, ConversationPromptEditorHandle } from './ConversationPromptEditor';

type Editor = typeof ConversationPromptEditor;
type Handle = ConversationPromptEditorHandle;
type Props = ComponentPropsWithoutRef<Editor> & { eager: boolean };
let loaded: Editor | undefined;

export async function preloadConversationPromptEditor() {
  loaded ??= (await import('./ConversationPromptEditor')).ConversationPromptEditor;
  return loaded;
}

function plain(text: string): ComposerSnapshot {
  return { text, segments: text ? [{ type: 'text', text }] : [], mentions: [] };
}

// Keep the native field editable until the chunk is ready, including during IME composition.
// Imperative draft restores can arrive before focus or while the import is in flight.
export const DeferredPromptEditor = forwardRef<Handle, Props>(function DeferredPromptEditor({ eager, ...props }, ref) {
  const handoff = useContext(ComposerHandoff);
  const [Editor, setEditor] = useState(() => loaded);
  const [composing, setComposing] = useState(false);
  const [empty, setEmpty] = useState(true);
  const pending = useRef(false);
  const field = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  const draft = useRef(plain(''));
  const actions = useRef<((editor: Handle) => void)[]>([]);
  const real = useRef<Handle>(null);
  const activate = useCallback(() => {
    if (pending.current || real.current) return;
    pending.current = true;
    void preloadConversationPromptEditor().then(component => {
      setEditor(() => component);
    }, () => {
      // Keep the native draft available and retry on the next interaction.
      pending.current = false;
    });
  }, []);
  useEffect(() => {
    if (eager || handoff?.editor) activate();
  }, [activate, eager, handoff]);

  const ready = Boolean(Editor && !composing);
  useLayoutEffect(() => {
    const editor = real.current;
    if (!editor) return;
    const { text, segments, mentions } = draft.current;
    if (focused.current) editor.focus();
    if (text || segments.length) editor.setStructuredContent(text, segments, mentions, { resetHistory: true });
    for (const action of actions.current.splice(0)) action(editor);
    draft.current = plain('');
  }, [ready]);

  function replace(snapshot: ComposerSnapshot) {
    draft.current = snapshot;
    setEmpty(!snapshot.text && !snapshot.mentions.length);
    if (field.current) field.current.textContent = snapshot.text;
    actions.current = [];
  }
  function enqueue(action: (editor: Handle) => void) {
    actions.current.push(action);
    activate();
  }
  useImperativeHandle(ref, (): Handle => real.current ?? {
    focus() { field.current?.focus(); activate(); },
    getSnapshot: () => draft.current,
    clear() { replace(plain('')); },
    setPlainText(text) { replace(plain(text)); if (text) activate(); },
    setStructuredContent(text, segments, attachments = []) {
      const keys = new Set(segments?.flatMap(segment => segment.type === 'mention' ? [segment.attachmentKey] : []));
      replace({ ...plain(text), ...(segments?.length ? { segments } : {}), mentions: attachments.filter(item => keys.has(resourceAttachmentKey(item))) });
      if (text || segments?.length || attachments.length) activate();
    },
    appendPrompt(prompt) { enqueue(editor => editor.appendPrompt(prompt)); },
    insertMention(item, options) { enqueue(editor => editor.insertMention(item, options)); },
    removeMentionByKey(key) { enqueue(editor => editor.removeMentionByKey(key)); },
    clearTrigger() { enqueue(editor => editor.clearTrigger()); },
  });

  if (Editor && ready) return <Editor {...props} ref={real} />;
  const input = composerInput(props, empty);
  return (
    <div className="om-sa-composer-editor-shell" data-empty={empty || undefined} data-disabled={props.disabled || undefined}>
      <div
        {...input.attributes}
        ref={field}
        role="textbox"
        contentEditable={props.disabled ? false : 'plaintext-only'}
        onFocus={() => { focused.current = true; activate(); props.onFocus?.(); }}
        onBlur={() => { focused.current = false; props.onBlur?.(); }}
        onClick={activate}
        onDragOver={event => {
          if (!event.dataTransfer.types.includes('Files')) event.stopPropagation();
        }}
        onDrop={event => {
          activate();
          // Files bubble to the workspace uploader. Native plain-text drops produce an input event.
          if (!event.dataTransfer.types.includes('Files')) event.stopPropagation();
        }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onInput={event => {
          activate();
          const node = event.currentTarget;
          const native = event.nativeEvent as InputEvent;
          const text = node.innerText ?? node.textContent ?? '';
          const snapshot = plain(text || (native.inputType === 'insertText' ? native.data ?? '' : ''));
          draft.current = snapshot;
          setEmpty(!snapshot.text);
          props.onChange(snapshot);
        }}
        onPaste={event => {
          activate();
          const data = event.clipboardData;
          const fragment = data.getData(COMPOSER_FRAGMENT_MIME);
          if (fragment && !draft.current.text) {
            try {
              const { segments, mentions } = JSON.parse(fragment) as ComposerSnapshot;
              if (Array.isArray(segments) && Array.isArray(mentions) && mentions.length) {
                const text = segments.map(item => item.type === 'mention' ? '@' + item.label : item.text).join('');
                event.preventDefault();
                replace({ text, segments, mentions });
                props.onRestoreMentions?.(mentions);
                props.onChange(draft.current);
                return;
              }
            } catch {
              // fail-open: Malformed metadata falls back to the browser's plain text paste.
            }
          }
          const files = extractClipboardFiles(data);
          if (files.length && props.onPasteFiles) {
            event.preventDefault();
            props.onPasteFiles(files);
          }
        }}
        onKeyDown={event => {
          if (props.disabled || event.nativeEvent.isComposing || event.keyCode === 229) return;
          activate();
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (props.mentionMenuOpen) props.onMenuKey?.('confirm');
            else props.onSubmit?.(event.metaKey || event.ctrlKey);
          } else if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && empty && props.example && !props.mentionMenuOpen) {
            event.preventDefault();
            replace(plain(props.example.text));
            props.onChange(draft.current);
            props.example.onAccept?.();
          }
        }}
      />
      {empty && input.placeholder}
    </div>
  );
});
