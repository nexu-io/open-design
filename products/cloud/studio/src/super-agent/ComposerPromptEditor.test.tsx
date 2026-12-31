// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { $getRoot, $getSelection, $isRangeSelection, getNearestEditorFromDOMNode, UNDO_COMMAND } from 'lexical';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import {
  COMPOSER_FRAGMENT_MIME,
  ConversationPromptEditor,
  type ComposerMentionTrigger,
  type ConversationPromptEditorHandle,
  type ComposerSnapshot,
} from './ConversationPromptEditor';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

async function setDomEditableText(editable: HTMLElement, ref: React.RefObject<ConversationPromptEditorHandle | null>, text: string) {
  ref.current?.clear();
  ref.current?.focus();
  await Promise.resolve();
  editable.dispatchEvent(
    new InputEvent('input', {
      inputType: 'insertText',
      data: text,
      bubbles: true,
    }),
  );
}

function renderEditor(props: Partial<React.ComponentProps<typeof ConversationPromptEditor>> & { ref?: React.Ref<ConversationPromptEditorHandle> } = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const snapshots: ComposerSnapshot[] = [];
  const triggers: ComposerMentionTrigger[] = [];
  const defaultRef = createRef<ConversationPromptEditorHandle>();

  const ref = props.ref ?? defaultRef;
  act(() => {
    root!.render(
      <I18nProvider>
        <ConversationPromptEditor
          ref={ref}
          ariaLabel="Message Super Agent"
          placeholder="Ask Super Agent…"
          example={props.example}
          onChange={snap => {
            snapshots.push(snap);
            props.onChange?.(snap);
          }}
          onTriggerChange={trig => {
            triggers.push(trig);
            props.onTriggerChange?.(trig);
          }}
          {...(props.mentionMenuOpen !== undefined ? { mentionMenuOpen: props.mentionMenuOpen } : {})}
          {...(props.disabled !== undefined ? { disabled: props.disabled } : {})}
          {...(props.onMenuKey ? { onMenuKey: props.onMenuKey } : {})}
          {...(props.onSubmit ? { onSubmit: props.onSubmit } : {})}
          {...(props.onCancelEdit ? { onCancelEdit: props.onCancelEdit } : {})}
          {...(props.onPasteFiles ? { onPasteFiles: props.onPasteFiles } : {})}
          {...(props.onRestoreMentions ? { onRestoreMentions: props.onRestoreMentions } : {})}
          {...(props.onOpenMention ? { onOpenMention: props.onOpenMention } : {})}
        />
      </I18nProvider>,
    );
  });

  const editable = container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  return { ref, editable, snapshots, triggers };
}

describe('ComposerPromptEditor', () => {
  it('cannot undo a studio switch into the previous prompt', async () => {
    const { ref, editable } = renderEditor();
    await act(async () => ref.current!.setPlainText('Draft a game.'));
    await act(async () => ref.current!.setStructuredContent('A short film.', [], [], { resetHistory: true }));
    const editor = getNearestEditorFromDOMNode(editable)!;
    await act(async () => { editor.dispatchCommand(UNDO_COMMAND, undefined); });
    expect(ref.current!.getSnapshot().text).toBe('A short film.');
  });

  it('shows guidance without inserting it into the Tab-filled prompt', async () => {
    const example = {
      placeholderPrefix: '【上传产品图或粘贴官网链接】',
      placeholderText: '描述你想要生成的视频，例如“让耳机缓缓旋转”',
      text: '让耳机缓缓旋转',
      hint: 'Tab 填入',
    };
    const { ref, editable } = renderEditor({ example });
    await act(async () => ref.current!.focus());
    const label = example.placeholderPrefix + ' ' + example.placeholderText;
    expect(container!.querySelector('.om-sa-example-text')?.textContent).toBe(label);
    expect(container!.querySelector('.om-sa-example-hint')?.textContent).toBe('Tab 填入');
    expect(container!.querySelector('.om-sa-example-hint kbd')?.textContent).toBe('Tab');
    expect(editable.getAttribute('aria-description')).toBe(label + ' ' + example.hint);
    await act(async () => {
      editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(ref.current!.getSnapshot().text).toBe(example.text);
  });

  it('fills the visible example with plain Tab once, leaving an editable and undoable draft', async () => {
    const onSubmit = vi.fn();
    const example = { text: 'Make a tiny arcade game.', hint: 'Press Tab to fill in', onAccept: vi.fn() };
    const { ref, editable } = renderEditor({ example, onSubmit });
    await act(async () => ref.current!.focus());
    expect(container!.querySelector('.om-sa-example-text')?.textContent).toBe(example.text);
    expect(container!.querySelector('.om-sa-example-hint')?.textContent).toBe(example.hint);
    expect(container!.querySelector('.om-sa-example-hint kbd')?.textContent).toBe('Tab');
    const pressTab = async (options: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, ...options });
      await act(async () => { editable.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(await pressTab({ shiftKey: true })).toBe(false);
    expect(await pressTab({ ctrlKey: true })).toBe(false);
    expect(await pressTab({ isComposing: true })).toBe(false);
    expect(ref.current!.getSnapshot().text).toBe('');
    expect(await pressTab()).toBe(true);
    expect(ref.current!.getSnapshot().text).toBe(example.text);
    expect(container!.querySelector('.om-sa-example-hint')).toBeNull();
    expect(await pressTab()).toBe(false);
    expect(example.onAccept).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
    const editor = getNearestEditorFromDOMNode(editable)!;
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) throw new Error('Expected a text caret');
      expect(selection.isCollapsed()).toBe(true);
      expect(selection.anchor.offset).toBe(example.text.length);
    });
    await act(async () => { editor.dispatchCommand(UNDO_COMMAND, undefined); });
    expect(ref.current!.getSnapshot().text).toBe('');
  });

  it('keeps Tab navigation for general hints', async () => {
    const { ref, editable } = renderEditor();
    await act(async () => ref.current!.focus());
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    await act(async () => { editable.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(false);
    expect(ref.current!.getSnapshot().text).toBe('');
  });

  it('never replaces an inline reference with the example on Tab', async () => {
    const example = { text: 'A sample prompt', hint: 'Press Tab to fill in', onAccept: vi.fn() };
    const { ref, editable } = renderEditor({ example });
    const file: SuperAgentResourceAttachment = { id: 'hero', kind: 'file', title: 'hero.png', filePath: 'hero.png' };
    await act(async () => ref.current!.insertMention(file));
    const original = ref.current!.getSnapshot();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    await act(async () => { editable.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(false);
    expect(example.onAccept).not.toHaveBeenCalled();
    expect(ref.current!.getSnapshot()).toEqual(original);
  });

  it('appends an undoable catalog prompt after an inline attachment with the caret at the end', async () => {
    const { ref, editable } = renderEditor();
    const file: SuperAgentResourceAttachment = { id: 'hero', kind: 'file', title: 'hero.png', filePath: 'hero.png' };
    await act(async () => ref.current!.insertMention(file));
    const original = ref.current!.getSnapshot();
    const prompt = 'Download this model.\nKeep its textures.';
    await act(async () => ref.current!.appendPrompt(prompt));
    expect(ref.current!.getSnapshot().text).toBe(`${original.text}\n\n${prompt}`);
    expect(ref.current!.getSnapshot().mentions).toEqual([file]);
    const editor = getNearestEditorFromDOMNode(editable)!;
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) throw new Error('Expected a text caret');
      expect(selection.isCollapsed()).toBe(true);
      expect(selection.anchor.key).toBe($getRoot().getLastDescendant()?.getKey());
      expect(selection.anchor.offset).toBe('Keep its textures.'.length);
    });
    await act(async () => { editor.dispatchCommand(UNDO_COMMAND, undefined); });
    expect(ref.current!.getSnapshot()).toEqual(original);
  });

  it('sets placeholder & disabled attributes cleanly and serializes plain text', async () => {
    const { ref, editable } = renderEditor({ disabled: true });
    expect(editable.getAttribute('aria-label')).toBe('Message Super Agent');
    expect(editable.getAttribute('aria-disabled')).toBe('true');
    expect(editable.getAttribute('data-placeholder')).toBe('Ask Super Agent…');

    await act(async () => {
      ref.current!.setPlainText('Build a clean prototype');
    });
    expect(ref.current!.getSnapshot().text).toBe('Build a clean prototype');
  });

  it('detects @ triggers for ASCII & CJK while ignoring email addresses', async () => {
    const triggers: ComposerMentionTrigger[] = [];
    const { ref, editable } = renderEditor({
      onTriggerChange: trig => triggers.push(trig),
    });

    await act(async () => {
      await setDomEditableText(editable, ref, 'Inspect @brief');
      await new Promise(r => setTimeout(r, 10));
    });
    expect(triggers.at(-1)).toEqual({ active: true, kind: 'at', query: 'brief' });

    await act(async () => {
      await setDomEditableText(editable, ref, '查看 @产品');
      await new Promise(r => setTimeout(r, 10));
    });
    expect(triggers.at(-1)).toEqual({ active: true, kind: 'at', query: '产品' });

    await act(async () => {
      await setDomEditableText(editable, ref, '/compact');
      await new Promise(r => setTimeout(r, 10));
    });
    expect(triggers.at(-1)).toEqual({ active: true, kind: 'slash', query: 'compact' });

    await act(async () => {
      await setDomEditableText(editable, ref, 'Email user@example.com');
      await new Promise(r => setTimeout(r, 10));
    });
    expect(triggers.at(-1)).toBeNull();
  });

  it('inserts heterogeneous inline MentionNodes, clicks to open, and removes via removeMentionByKey & setStructuredContent', async () => {
    const onOpenMention = vi.fn();
    const { ref } = renderEditor({ onOpenMention });

    const fileAtt: SuperAgentResourceAttachment = {
      id: 'custom:AGENTS.md',
      kind: 'file',
      title: 'AGENTS.md',
      filePath: 'AGENTS.md',
      rootKey: 'custom',
      sizeBytes: 2048,
      mimeType: 'text/markdown',
    };
    const chatAtt: SuperAgentResourceAttachment = {
      id: 'chat-prev-1',
      chatId: 'chat-prev-1',
      kind: 'chat',
      title: 'Design Kickoff',
      subtitle: '6 messages',
    };
    const brandAtt: SuperAgentResourceAttachment = {
      id: 'kit-1',
      kind: 'brand-kit',
      title: 'Editorial Neo',
      swatches: ['#111111', '#ff5500', '#f4f0ea'],
    };

    await act(async () => {
      await setDomEditableText(container!.querySelector('.om-sa-composer-editor')!, ref, 'Compare @AGE');
      await new Promise(r => setTimeout(r, 10));
    });
    await act(async () => {
      ref.current!.insertMention(fileAtt, { replaceTrigger: true });
    });
    await act(async () => {
      ref.current!.insertMention(chatAtt, { replaceTrigger: false });
    });
    await act(async () => {
      ref.current!.insertMention(brandAtt, { replaceTrigger: false });
    });

    const snap = ref.current!.getSnapshot();
    expect(snap.text).toContain('Compare ');
    expect(snap.text).toContain('@AGENTS.md');
    expect(snap.text).toContain('@Design Kickoff');
    expect(snap.text).toContain('@Editorial Neo');
    expect(snap.mentions).toHaveLength(3);
    expect(snap.segments.filter(s => s.type === 'mention')).toHaveLength(3);

    const chips = container!.querySelectorAll<HTMLButtonElement>('.om-sa-inline-mention');
    expect(chips).toHaveLength(3);
    await act(async () => {
      chips[0].click();
    });
    expect(onOpenMention).toHaveBeenCalledWith(expect.objectContaining({ id: 'custom:AGENTS.md', kind: 'file' }));

    await act(async () => {
      ref.current!.removeMentionByKey(`chat:${chatAtt.id}:`);
    });
    expect(ref.current!.getSnapshot().mentions).toHaveLength(2);

    await act(async () => {
      ref.current!.setStructuredContent(snap.text, snap.segments, [fileAtt, chatAtt, brandAtt]);
    });
    expect(ref.current!.getSnapshot().mentions).toHaveLength(3);
  });

  it('preserves punctuation, minus signs, and emoji when replacing an active skill via @ mid-brief', async () => {
    const { ref } = renderEditor();
    const initialSkill: SuperAgentResourceAttachment = {
      id: 'viral-video-remix',
      kind: 'design-skill',
      title: 'Viral video remix',
    };
    const nextSkill: SuperAgentResourceAttachment = {
      id: 'design-editorial',
      kind: 'design-skill',
      title: 'Editorial Layout Skill',
    };

    const cases = [
      {
        suffix: ' @Editorial-20 degrees! 🎉',
        caretAt: '@Viral video remix @Editorial'.length,
        expected: '@Editorial Layout Skill -20 degrees! 🎉',
      },
      {
        suffix: ' Keep @Editorial-20 degrees! 🎉',
        caretAt: '@Viral video remix Keep @Editorial'.length,
        expected: 'Keep @Editorial Layout Skill -20 degrees! 🎉',
      },
      {
        suffix: ' Keep @Editorial🎉!',
        caretAt: '@Viral video remix Keep @Editorial'.length,
        expected: 'Keep @Editorial Layout Skill 🎉!',
      },
    ];

    await act(async () => ref.current!.insertMention(initialSkill, { singleSkill: true }));
    const [inserted] = ref.current!.getSnapshot().segments;
    for (const testCase of cases) {
      await act(async () => {
        ref.current!.setStructuredContent(
          `@Viral video remix${testCase.suffix}`,
          [
            inserted,
            { type: 'text', text: testCase.suffix },
          ],
          [initialSkill],
          {
            selection: { start: testCase.caretAt, end: testCase.caretAt, backward: false },
          },
        );
        await new Promise(r => setTimeout(r, 10));
      });

      await act(async () => {
        ref.current!.insertMention(nextSkill, { replaceTrigger: true, singleSkill: true });
      });

      const snap = ref.current!.getSnapshot();
      expect(snap.mentions).toEqual([expect.objectContaining({ id: 'design-editorial' })]);
      expect(snap.text).toBe(testCase.expected);
      expect(snap.text).not.toContain('Viral video remix');
    }
  });

  it('preserves a space typed after deleting the automatic separator', async () => {
    const { ref, editable } = renderEditor();
    await act(async () => ref.current!.insertMention({ kind: 'workflow', id: 'shot', title: 'Shot' }, { singleSkill: true }));
    const editor = getNearestEditorFromDOMNode(editable)!;
    await act(async () => { editor.update(() => { $getRoot().getLastDescendant()!.remove(); }); });
    expect(ref.current!.getSnapshot().text).toBe('@Shot');
    await act(async () => { editor.update(() => { $getRoot().selectEnd().insertText(' 20'); }); });
    await act(async () => ref.current!.removeMentionByKey('workflow:shot:'));
    expect(ref.current!.getSnapshot().text).toBe(' 20');
  });

  it('cuts an inserted skill without leaving its automatic separator behind', async () => {
    const { ref, editable } = renderEditor();
    await act(async () => ref.current!.insertMention({ kind: 'workflow', id: 'shot', title: 'Shot' }, { singleSkill: true }));
    const snap = ref.current!.getSnapshot();
    await act(async () => ref.current!.setStructuredContent(snap.text, snap.segments, snap.mentions, {
      selection: { start: 0, end: '@Shot'.length, backward: false },
    }));
    const setData = vi.fn();
    await act(async () => {
      editable.dispatchEvent(Object.assign(new Event('cut', { bubbles: true, cancelable: true }), {
        clipboardData: { setData },
      }));
    });
    expect(setData).toHaveBeenCalledWith('text/plain', '@Shot');
    expect(ref.current!.getSnapshot().text).toBe('');
  });

  it.each([true, false])('copies separator ownership only when the space is selected (%s)', async withSpace => {
    const { ref, editable } = renderEditor();
    const skill = { kind: 'workflow', id: 'shot', title: 'Shot' } as const;
    await act(async () => ref.current!.insertMention(skill, { singleSkill: true }));
    const snap = ref.current!.getSnapshot();
    await act(async () => ref.current!.setStructuredContent(snap.text, snap.segments, [skill], {
      selection: { start: 0, end: withSpace ? snap.text.length : snap.text.length - 1, backward: false },
    }));
    const data = new Map<string, string>();
    await act(async () => {
      editable.dispatchEvent(Object.assign(new Event('copy', { bubbles: true, cancelable: true }), {
        clipboardData: { setData: (key: string, value: string) => data.set(key, value) },
      }));
    });
    expect(data.get('text/plain')).toBe(withSpace ? '@Shot ' : '@Shot');
    await act(async () => ref.current!.setStructuredContent(' 20', [{ type: 'text', text: ' 20' }], [], {
      selection: { start: 0, end: 0, backward: false },
    }));
    await act(async () => {
      editable.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: (key: string) => data.get(key) ?? '' },
      }));
    });
    expect(ref.current!.getSnapshot().text).toBe(withSpace ? '@Shot  20' : '@Shot 20');
    await act(async () => ref.current!.removeMentionByKey('workflow:shot:'));
    expect(ref.current!.getSnapshot().text).toBe(' 20');
  });

  it('invokes onPasteFiles when files are pasted and restores serialized mention fragments on paste', async () => {
    const onPasteFiles = vi.fn();
    const onRestoreMentions = vi.fn();
    const { ref, editable } = renderEditor({ onPasteFiles, onRestoreMentions });

    const sampleAtt: SuperAgentResourceAttachment = {
      id: 'upload-99',
      kind: 'file',
      title: 'spec.json',
      rootKey: 'upload',
      mimeType: 'application/json',
    };

    // Paste custom serialized fragment
    const fragPayload = JSON.stringify({
      segments: [
        { type: 'text', text: 'Inspect ' },
        { type: 'mention', attachmentKey: `file:${sampleAtt.id}:`, label: 'spec.json', kind: 'file' },
      ],
      mentions: [sampleAtt],
    });
    await act(async () => {
      const pasteEv = new Event('paste', { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
      Object.defineProperty(pasteEv, 'clipboardData', {
        value: {
          getData: (mime: string) => (mime === COMPOSER_FRAGMENT_MIME ? fragPayload : ''),
          files: [],
          items: [],
        },
      });
      editable.dispatchEvent(pasteEv);
      await new Promise(r => setTimeout(r, 10));
    });
    expect(ref.current!.getSnapshot().mentions.some(m => m.id === 'upload-99')).toBe(true);
    expect(onRestoreMentions).toHaveBeenCalledWith([expect.objectContaining({ id: 'upload-99' })]);

    // Paste file upload
    const pastedFile = new File(['hello'], 'notes.md', { type: 'text/markdown' });
    await act(async () => {
      const filePasteEv = new Event('paste', { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
      Object.defineProperty(filePasteEv, 'clipboardData', {
        value: {
          getData: () => '',
          files: [pastedFile],
          items: [{ kind: 'file', getAsFile: () => pastedFile }],
        },
      });
      editable.dispatchEvent(filePasteEv);
      await new Promise(r => setTimeout(r, 10));
    });
    expect(onPasteFiles).toHaveBeenCalledWith([pastedFile]);
  });

  it('forwards menu keyboard shortcuts when mentionMenuOpen and submits on Enter otherwise', async () => {
    const onMenuKey = vi.fn();
    const onSubmit = vi.fn();
    const example = { text: 'Sample', hint: 'Press Tab to fill in' };
    const { ref, editable } = renderEditor({
      mentionMenuOpen: true,
      example,
      onMenuKey,
      onSubmit,
    });
    expect(container!.querySelector('.om-sa-example-text')?.textContent).toBe(example.text);
    expect(container!.querySelector('.om-sa-example-hint')).toBeNull();
    expect(editable.getAttribute('aria-description')).toBe(example.text);
    expect(editable.hasAttribute('aria-keyshortcuts')).toBe(false);

    await act(async () => {
      ref.current!.focus();
      editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onMenuKey.mock.calls.map(c => c[0])).toEqual(['down', 'up', 'confirm', 'confirm', 'escape']);
    expect(ref.current!.getSnapshot().text).toBe('');
    expect(onSubmit).not.toHaveBeenCalled();

    // Re-render with menu closed and verify Enter submits
    await act(async () => {
      root!.render(
        <I18nProvider>
          <ConversationPromptEditor
            ref={ref}
            ariaLabel="Message Super Agent"
            placeholder="Ask Super Agent…"
            example={example}
            mentionMenuOpen={false}
            onChange={() => {}}
            onTriggerChange={() => {}}
            onSubmit={onSubmit}
          />
        </I18nProvider>,
      );
    });
    expect(container!.querySelector('.om-sa-example-hint')?.textContent).toBe(example.hint);
    expect(editable.getAttribute('aria-keyshortcuts')).toBe('Tab');
    await act(async () => {
      ref.current!.focus();
      editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(onSubmit).toHaveBeenCalledWith(false);
  });

  it('synchronously clears DOM content, snapshot, and empty state on clear()', async () => {
    const { ref, editable } = renderEditor({});
    await act(async () => {
      ref.current!.setPlainText('Clear me synchronously');
    });
    expect(ref.current!.getSnapshot().text).toBe('Clear me synchronously');
    expect(editable.textContent).toBe('Clear me synchronously');
    expect(container!.querySelector('.om-sa-composer-editor-shell')?.getAttribute('data-empty')).toBeNull();

    await act(async () => {
      ref.current!.clear();
    });
    expect(ref.current!.getSnapshot().text).toBe('');
    expect(editable.textContent).toBe('');
    expect(container!.querySelector('.om-sa-composer-editor-shell')?.getAttribute('data-empty')).toBe('true');
  });
});
