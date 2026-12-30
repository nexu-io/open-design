import { forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import { loadOptionalModule } from '../utils/chunkLoadRecovery';
import { isSkillResource } from './skillDisplay';
import { nativeSelection, reconcileInput, snapshotFromSegments, spliceDraft } from './nativeComposerDraft';
import { ComposerHandoff, createComposerHandoff } from './ComposerHandoff';
import { COMPOSER_FRAGMENT_MIME, composerInput, composerTrigger, extractClipboardFiles, readComposerFragment } from './composerInput';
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

// Match Lexical's chip removal while the editor chunk is loading.
function removeMentions(segments: ComposerSnapshot['segments'], remove: (segment: ComposerSnapshot['segments'][number]) => boolean) {
  const kept: ComposerSnapshot['segments'] = [];
  let trimSeparator = false;
  for (const segment of segments) {
    if (segment.type === 'mention' && remove(segment)) {
      trimSeparator = isSkillResource(segment);
      continue;
    }
    if (trimSeparator && segment.type === 'text' && segment.text.startsWith(' ')) {
      if (segment.text.length > 1) kept.push({ type: 'text', text: segment.text.slice(1) });
    } else {
      kept.push(segment);
    }
    trimSeparator = false;
  }
  return kept;
}

// Keep the native field editable until the chunk is ready, including during IME composition.
// Imperative draft restores can arrive before focus or while the import is in flight.
export const DeferredPromptEditor = forwardRef<Handle, Props>(function DeferredPromptEditor({ eager, ...props }, ref) {
  const handoff = useContext(ComposerHandoff);
  const [Editor, setEditor] = useState(() => loaded);
  const [composing, setComposing] = useState(false);
  const [local] = useState(createComposerHandoff);
  const draft = (handoff ?? local).native;
  const [empty, setEmpty] = useState(() => !draft.current.text);
  const pending = useRef(false);
  const field = useRef<HTMLDivElement>(null);
  const bindField = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      node.textContent = draft.current.text;
      if (draft.focused) {
        node.focus({ preventScroll: true });
        const range = draft.selection;
        if (node.firstChild && range) {
          window.getSelection()?.setBaseAndExtent(node.firstChild, range.backward ? range.end : range.start,
            node.firstChild, range.backward ? range.start : range.end);
        }
      }
    } else if (field.current && draft.focused) {
      draft.selection = nativeSelection(field.current);
    }
    field.current = node;
  }, [draft]);
  const real = useRef<Handle>(null);
  const activate = useCallback(() => {
    if (pending.current || real.current) return;
    pending.current = true;
    void loadOptionalModule(preloadConversationPromptEditor).then(component => {
      setEditor(() => component);
    }, () => {
      // Keep the native draft available and retry on the next interaction.
      pending.current = false;
    });
  }, []);
  useEffect(() => {
    if (eager || handoff?.editor || draft.current.text) activate();
  }, [activate, draft, eager, handoff]);

  const ready = Boolean(Editor && !composing);
  useLayoutEffect(() => {
    const editor = real.current;
    if (!editor) return;
    const { text, segments, mentions } = draft.current;
    if (draft.focused) editor.focus();
    if (text || segments.length) editor.setStructuredContent(text, segments, mentions, { resetHistory: true, selection: draft.selection });
    draft.current = plain('');
    draft.focused = false;
    draft.selection = undefined;
  }, [ready, draft]);

  function replace(snapshot: ComposerSnapshot, caret = snapshot.text.length) {
    draft.current = snapshot;
    setEmpty(!snapshot.text && !snapshot.mentions.length);
    const node = field.current;
    if (node) {
      node.textContent = snapshot.text;
      if (draft.focused && node.firstChild) window.getSelection()?.collapse(node.firstChild, caret);
    }
    props.onChange(snapshot);
  }
  function cursor() {
    const end = draft.current.text.length;
    return nativeSelection(field.current) ?? { start: end, end };
  }
  function trigger() {
    const { start, end } = cursor();
    if (start !== end) return null;
    let offset = 0;
    let afterMention = 0;
    for (const segment of draft.current.segments) {
      if (offset >= start) break;
      if (segment.type === 'mention') {
        offset += 1 + segment.label.length;
        afterMention = offset;
      } else offset += segment.text.length;
    }
    return composerTrigger(draft.current.text.slice(afterMention, start));
  }
  useImperativeHandle(ref, (): Handle => real.current ?? {
    focus() { field.current?.focus(); activate(); },
    getSnapshot: () => draft.current,
    clear() { replace(plain('')); },
    setPlainText(text) { replace(plain(text)); if (text) activate(); },
    setStructuredContent(text, segments, attachments = []) {
      replace(segments?.length ? snapshotFromSegments(segments, attachments) : plain(text));
      if (text || segments?.length || attachments.length) activate();
    },
    appendPrompt(prompt) {
      if (props.disabled) return;
      field.current?.focus();
      const { text, segments, mentions } = draft.current;
      if (!text.includes(prompt)) {
        replace(snapshotFromSegments([...segments, { type: 'text', text: (text ? '\n\n' : '') + prompt }], mentions));
      }
      activate();
    },
    insertMention(item, options) {
      const { start, end } = cursor();
      const match = options?.replaceTrigger && trigger();
      const from = match && match.kind === 'at' ? start - 1 - match.query.length : start;
      const space = from < start && draft.current.text[end] === ' ' ? '' : ' ';
      const mention = { type: 'mention' as const, attachmentKey: resourceAttachmentKey(item), label: item.title, kind: item.kind };
      const current = draft.current;
      const mentions = [...current.mentions, item];
      const isSkill = (segment: ComposerSnapshot['segments'][number]) => segment.type === 'mention' && isSkillResource(segment);
      const previous = options?.singleSkill && !options.replaceTrigger ? current.segments.find(isSkill) : undefined;
      // Replace a chip in place, or insert at the typed @ before removing older skills.
      const inserted = previous
        ? current.segments.map(s => s === previous ? mention : s)
        : spliceDraft(current, from, end, [mention, { type: 'text', text: space }], mentions).segments;
      const segments = options?.singleSkill ? removeMentions(inserted, s => s !== mention && isSkill(s)) : inserted;
      const snapshot = snapshotFromSegments(segments, mentions);
      if (options?.handoffUpload && handoff?.submit != null && !handoff.consumed) handoff.submit = snapshot.text;
      const before = segments.slice(0, segments.indexOf(mention));
      replace(snapshot, snapshotFromSegments(before, mentions).text.length + 1 + item.title.length + (previous ? 0 : space.length));
      props.onTriggerChange(null);
      activate();
    },
    removeMentionByKey(key) {
      const { segments, mentions } = draft.current;
      const kept = removeMentions(segments, segment => segment.type === 'mention' && segment.attachmentKey === key);
      if (kept.length !== segments.length) replace(snapshotFromSegments(kept, mentions));
    },
    clearTrigger() {
      const match = trigger();
      if (!match) return;
      const { end } = cursor();
      const start = end - match.query.length - 1;
      replace(spliceDraft(draft.current, start, end, []), start);
      props.onTriggerChange(null);
    },
  });

  if (Editor && ready) return <Editor {...props} ref={real} />;
  const input = composerInput(props, empty);
  return (
    <div className="om-sa-composer-editor-shell" data-empty={empty || undefined} data-disabled={props.disabled || undefined}>
      <div
        {...input.attributes}
        ref={bindField}
        role="textbox"
        contentEditable={props.disabled ? false : 'plaintext-only'}
        onFocus={() => { draft.focused = true; activate(); props.onFocus?.(); }}
        onBlur={() => { draft.focused = false; props.onBlur?.(); }}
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
          const text = node.childElementCount ? node.innerText : node.textContent ?? '';
          const next = text || (native.inputType === 'insertText' ? native.data ?? '' : '');
          const snapshot = reconcileInput(draft.current, next, nativeSelection(node)?.end ?? next.length);
          draft.current = snapshot;
          setEmpty(!snapshot.text);
          props.onChange(snapshot);
          if (!native.isComposing) props.onTriggerChange(trigger());
        }}
        onPaste={event => {
          activate();
          const data = event.clipboardData;
          const fragment = data.getData(COMPOSER_FRAGMENT_MIME);
          if (fragment && !draft.current.text) {
            try {
              const parsed = readComposerFragment(fragment, props);
              if (parsed) {
                const snapshot = snapshotFromSegments(parsed.segments, parsed.mentions);
                event.preventDefault();
                props.onRestoreMentions?.(snapshot.mentions);
                replace(snapshot);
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
          if (props.mentionMenuOpen && ['ArrowUp', 'ArrowDown', 'Escape', 'Enter', 'Tab'].includes(event.key)) {
            event.preventDefault();
            props.onMenuKey?.(event.key === 'ArrowUp' ? 'up' : event.key === 'ArrowDown' ? 'down' : event.key === 'Escape' ? 'escape' : 'confirm');
          } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            const match = trigger();
            if (match) props.onTriggerChange(match);
            else props.onSubmit?.(event.metaKey || event.ctrlKey);
          } else if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && empty && props.example && !props.mentionMenuOpen) {
            event.preventDefault();
            replace(plain(props.example.text));
            props.example.onAccept?.();
          }
        }}
      />
      {empty && input.placeholder}
    </div>
  );
});
