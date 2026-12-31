// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ConversationPromptEditorHandle } from './ConversationPromptEditor';
import { DeferredPromptEditor } from './DeferredPromptEditor';

vi.mock('./ConversationPromptEditor', () => { throw new Error('Editor download failed'); });

it('submits current text and attachments after a failed download and holds unfinished picker queries', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const ref = createRef<ConversationPromptEditorHandle>();
  const submit = vi.fn();
  const trigger = vi.fn();
  try {
    await act(async () => {
      root.render(<DeferredPromptEditor eager ref={ref} ariaLabel="Message" placeholder="Ask"
        onChange={vi.fn()} onTriggerChange={trigger} onSubmit={() => submit(ref.current!.getSnapshot())} />);
    });
    await vi.dynamicImportSettled();
    const field = host.querySelector<HTMLElement>('[role=textbox]')!;
    const enter = () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await act(async () => {
      ref.current!.setPlainText('first');
      ref.current!.appendPrompt('latest');
      ref.current!.insertMention({ id: '1', title: 'notes', kind: 'file' });
      expect(ref.current!.getSnapshot().mentions).toHaveLength(1);
      ref.current!.removeMentionByKey('file:1:');
      enter();
      ref.current!.clear();
      for (const text of ['@notes', '/design']) {
        ref.current!.setPlainText(text);
        enter();
      }
    });
    expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'first\n\nlatest ', mentions: [] }));
    expect(trigger).toHaveBeenCalledWith({ active: true, kind: 'at', query: 'notes' });
    expect(trigger).toHaveBeenCalledWith({ active: true, kind: 'slash', query: 'design' });
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
