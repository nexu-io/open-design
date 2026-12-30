import { act } from 'react';

export async function typeInComposer(editor: HTMLElement, text: string, options?: { clear?: boolean }) {
  await act(async () => {
    editor.focus();
    await Promise.resolve();
    if (options?.clear) {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
      await Promise.resolve();
    }
    // Sync happy-dom DOM selection to the end of the last paragraph/text node so Lexical's onInput matches the active node
    const doc = editor.ownerDocument;
    const sel = doc.getSelection();
    if (sel) {
      const walker = doc.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let lastText: Node | null = null;
      let cur = walker.nextNode();
      while (cur) {
        if (!cur.parentElement?.closest('.om-sa-inline-mention')) lastText = cur;
        cur = walker.nextNode();
      }
      const p = editor.querySelector('p:last-of-type') ?? editor;
      const range = doc.createRange();
      if (lastText) {
        const prev = lastText.textContent ?? '';
        lastText.textContent = `${prev}${text}`;
        range.setStart(lastText, prev.length + text.length);
      } else {
        range.setStart(p, p.childNodes.length);
      }
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      doc.dispatchEvent(new Event('selectionchange'));
    }
    editor.dispatchEvent(
      new InputEvent('input', {
        inputType: 'insertText',
        data: text,
        bubbles: true,
      }),
    );
    await Promise.resolve();
  });
}
