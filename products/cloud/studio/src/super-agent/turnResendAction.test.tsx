// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ExecutionTimeline } from './ExecutionTimeline';
import * as trackingV2 from '../motion/trackingV2';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const sampleChat: SuperAgentChat = {
  id: 'chat-resend-1',
  title: 'Landing redesign',
  engine: 'codex',
  model: 'gpt-5',
  state: 'idle',
  createdAt: 1,
  updatedAt: 2,
  messages: [
    {
      id: 'u-1',
      role: 'user',
      text: 'Design a minimal launch page',
      createdAt: 1000,
    },
    {
      id: 'a-1',
      role: 'assistant',
      text: 'Here is the updated launch page.',
      createdAt: 2000,
    },
  ],
  artifacts: [],
  approvals: [],
};

describe('Super Agent completed turn resend action', () => {
  it('renders a one-click Resend button on completed turns and respects continueDisabled', async () => {
    const trackSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const onResendTurn = vi.fn();
    const container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);

    const commonProps = {
      chat: sampleChat,
      busy: false,
      sending: false,
      onOpenArtifactId: vi.fn(),
      onPreviewAttachment: vi.fn(),
      onCopyText: vi.fn(),
      onApprove: vi.fn(),
      onResendTurn,
    };

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline {...commonProps} />
        </I18nProvider>,
      );
    });

    const resendBtn = container.querySelector<HTMLButtonElement>('[data-testid="turn-action-resend"]');
    expect(resendBtn).toBeTruthy();
    expect(resendBtn!.getAttribute('aria-label')).toBe('重新发送');
    expect(resendBtn!.disabled).toBe(false);

    await act(async () => resendBtn!.click());
    expect(trackSpy).toHaveBeenCalledWith(
      {
        page: 'chat',
        area: 'chat_action_card',
        element: 'retry_task',
        option_value: 'resend_turn',
      },
      { studio: 'super_agent' },
    );
    expect(onResendTurn).toHaveBeenCalledTimes(1);
    expect(onResendTurn).toHaveBeenCalledWith(expect.objectContaining({
      id: 'u-1',
      role: 'user',
      text: 'Design a minimal launch page',
    }));

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimeline {...commonProps} continueDisabled />
        </I18nProvider>,
      );
    });
    const disabledResend = container.querySelector<HTMLButtonElement>('[data-testid="turn-action-resend"]');
    expect(disabledResend?.disabled).toBe(true);
  });
});
