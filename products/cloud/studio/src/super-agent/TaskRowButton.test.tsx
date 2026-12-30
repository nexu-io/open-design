// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';
import { I18nProvider } from '../i18n/I18n';
import { TaskRowButton } from './ConversationSidebar';

afterEach(() => {
  cleanupMounted();
  vi.restoreAllMocks();
});

it.each([120, 240])('reveals a task name only when clipped at %i px', async width => {
  const title = 'Aura Pro 头戴降噪耳机 · 新品发布会';
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.matches('.om-sa-chat-title') ? 240 : width;
  });
  const onFocus = vi.fn();
  const host = mountHost(
    <I18nProvider initialLocale="en">
      <TaskRowButton
        item={{ id: 'test', title, engine: 'codex', state: 'completed', artifactCount: 1, messageCount: 2, createdAt: 1, updatedAt: 2 }}
        onFocus={onFocus}
        onClick={vi.fn()}
      />
    </I18nProvider>,
  );
  act(() => host.querySelector('button')!.focus());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(onFocus).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(width < 240 ? title : undefined);
});
