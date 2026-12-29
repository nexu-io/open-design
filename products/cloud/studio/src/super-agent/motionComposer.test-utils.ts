import { act } from 'react';
import { expect, vi } from 'vitest';

export function isTemplateCatalogRequest(input: RequestInfo | URL) {
  return new URL(String(input), 'http://localhost').pathname.endsWith('/template-catalog');
}

export async function checkSceneFilters(container: HTMLElement, draft: HTMLElement) {
  const scenes = container.querySelectorAll<HTMLButtonElement>('.om-sa-motion-tab');
  const starterRow = () => container.querySelector('.om-sa-prompt-starters');
  expect(starterRow()).toBeNull();
  const firstStarter = ['Feature demo', 'Launch film', 'App promo', 'Assembly', 'Typewriter'];
  const selected = () => container.querySelector('.om-sa-showcase-tab[aria-selected="true"]')?.textContent;
  const cards = () => [...container.querySelectorAll('.om-sa-motion-card-footer strong')].map(el => el.textContent);
  const filters = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab')];
  expect(filters.map(tab => tab.querySelector('span')?.textContent)).toEqual([
    'All templates', 'TOP 100 brands', ...[...scenes].map(tab => tab.textContent), 'Other',
  ]);
  expect(cards()).toHaveLength(5);
  for (const [index, example] of ['Demo', 'Launch film', 'Launch film', 'Logo reveal', 'Type sequence'].entries()) {
    await act(async () => scenes[index].click());
    expect(starterRow()?.querySelectorAll('.om-sa-starter-film')).toHaveLength(4);
    expect(starterRow()?.querySelector('.om-sa-prompt-starter-title')?.textContent).toBe(firstStarter[index]);
    expect(starterRow()?.querySelector('.om-sa-inspire-btn')).toBeTruthy();
    expect(filters[index + 2].getAttribute('aria-selected')).toBe('true');
    expect(cards()).toContain(example);
  }
  expect(cards()).toContain('Launch film');
  await act(async () => filters[7].click());
  expect(scenes[4].getAttribute('aria-pressed')).toBe('true');
  expect(cards()).toEqual(['Fundraising']);
  await act(async () => filters[5].click());
  expect(cards()).toEqual(['Logo reveal']);
  const search = container.querySelector<HTMLInputElement>('.om-sa-showcase-bar input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Launch');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(cards()).toHaveLength(0);
  await act(async () => scenes[2].click());
  expect(search.value).toBe('');
  expect(selected()).toContain('Social promo');
  expect(cards()).toEqual(['Launch film']);
  await act(async () => scenes[2].click());
  expect(starterRow()).toBeNull();
  expect(container.querySelectorAll('.om-sa-showcase-tab')).toHaveLength(8);
  expect(selected()).toContain('All templates');
  expect(cards()).toHaveLength(5);
  expect(draft.textContent).toBe('Keep the colors.');
  expect(container.querySelector('.om-sa-template-sweep')).toBeNull();
}

export async function checkTemplateReplacement(container: HTMLElement, draft: HTMLElement, first: HTMLButtonElement, second: HTMLButtonElement) {
  const slot = container.querySelector<HTMLElement>('.om-sa-dock-slot')!;
  const scroll = container.querySelector<HTMLElement>('.om-sa-messages')!;
  Object.defineProperty(scroll, 'clientHeight', { value: 600 });
  vi.spyOn(slot, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - scroll.scrollTop, 700, 150));
  async function scrollTo(top: number) {
    await act(async () => {
      scroll.scrollTop = top;
      scroll.dispatchEvent(new Event('scroll'));
    });
  }
  await scrollTo(350);
  expect(slot.dataset.position).toBe('compact');
  await act(async () => first.click());
  expect(slot.dataset.position).toBe('expanded');
  const inputSweep = () => slot.querySelector('.om-sa-composer[data-motion-integrated] > .om-sa-template-sweep');
  let sweep = inputSweep();
  expect(sweep).toBeTruthy();
  expect(slot.querySelectorAll('.om-sa-template-sweep')).toHaveLength(1);
  expect(slot.querySelector('.om-sa-remix-glow')).toBeNull();
  expect(container.querySelector('.om-sa-template-chip')?.textContent).toContain('Product reveal');
  expect(draft.querySelector('p:first-child')?.textContent).toBe('Keep my brand colors.');
  expect(draft.textContent).toMatch(/Reveal the product\.\s*Use soft light\./);
  await scrollTo(400);
  expect(slot.dataset.position).toBe('compact');
  for (let click = 0; click < 2; click++) {
    await act(async () => second.click());
    expect(slot.dataset.position).toBe('expanded');
    expect(inputSweep()).not.toBe(sweep);
    sweep = inputSweep();
    expect(sweep).toBeTruthy();
    expect([...draft.querySelectorAll('p')].map(p => p.textContent)).toEqual(['Keep my brand colors.', 'Animate paper cutouts.']);
    expect(container.querySelectorAll('.om-sa-template-chip')).toHaveLength(1);
    expect(container.querySelector('.om-sa-template-chip')?.textContent).toContain('Paper collage');
    expect(container.querySelector('.om-sa-showcase-card[aria-pressed]')).toBeNull();
  }
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-template-chip button')!.click());
  expect(container.querySelector('.om-sa-template-chip')).toBeNull();
  expect(draft.textContent).toContain('Animate paper cutouts.');
}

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
