// @vitest-environment happy-dom
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectionDialog } from './ConnectionDialog';
import { I18nProvider } from '../i18n/I18n';

vi.mock('../../../web/connect', () => ({ mountConnection: () => ({
  destroy() {}, suspend() {}, resume() {}, showTemplates() {}, setLanguage() {},
}) }));
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

it.each(['escape', 'close'])('restores focus after conditional unmount via %s, including repeated opens', async method => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [], next: null, catalogVersion: 'test' })));
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  function Harness() {
    const [trigger, setTrigger] = useState<HTMLElement | null>(null);
    return <><button onClick={event => setTrigger(event.currentTarget)}>Library</button>
      {trigger && <ConnectionDialog open section="templates" returnFocus={trigger} busy={false} error="" onClose={() => setTrigger(null)} onOpen={() => {}} />}</>;
  }
  try {
    await act(async () => root.render(<I18nProvider><Harness /></I18nProvider>));
    const trigger = host.querySelector('button')!;
    for (let i = 0; i < 2; i++) {
      await act(async () => trigger.click());
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog).not.toBeNull();
      expect(dialog.contains(document.activeElement)).toBe(true);
      await act(async () => {
        if (method === 'escape') dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        else dialog.querySelector<HTMLButtonElement>('header button')!.click();
      });
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
  } finally { act(() => root.unmount()); host.remove(); }
});
