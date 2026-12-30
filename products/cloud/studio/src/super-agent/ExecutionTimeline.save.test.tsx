// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ensureLocaleLoaded } from '../i18n/messages';
import { ExecutionTimeline } from './ExecutionTimeline';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const timelineCallbacks = {
  onOpenArtifactId: () => {},
  onPreviewAttachment: () => {},
  onCopyText: () => {},
  onApprove: () => {},
};

it('keeps Continue on an unconfirmed save and hides the warning after a successful reload', async () => {
  await ensureLocaleLoaded('zh-CN');
  const chat: SuperAgentChat = {
    id: 'save-status', title: 'Test', engine: 'codex', model: 'default',
    reasoning: 'default', permissionMode: 'on-request', createdAt: 1, updatedAt: 2,
    messages: [], artifacts: [], approvals: [],
    state: 'failed',
    error: 'We couldn’t confirm that the changes from this turn were saved. Check the latest version of your project first.',
  };
  const onContinue = vi.fn();
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = (snapshot: SuperAgentChat) => act(async () => root.render(
    <I18nProvider initialLocale="zh-CN">
      <ExecutionTimeline {...timelineCallbacks} chat={snapshot} busy={false} sending={false} onContinue={onContinue} />
    </I18nProvider>,
  ));
  try {
    await render(chat);
    const card = container.querySelector('.om-sa-error-card');
    expect(card?.querySelector('p')?.textContent).toBe('本轮改动尚未确认保存。请先检查项目中的最新版本。');
    card?.querySelector('button')?.click();
    expect(onContinue).toHaveBeenCalledOnce();
    await render({ ...chat, state: 'idle' });
    expect(container.querySelector('.om-sa-error-card')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});
