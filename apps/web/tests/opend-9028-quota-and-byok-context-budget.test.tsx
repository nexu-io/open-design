// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { forwardRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatPane } from '../src/components/ChatPane';
import { zhCN } from '../src/i18n/locales/zh-CN';
import { streamProxyEndpoint } from '../src/providers/api-proxy';
import { resolveRunFailureUi } from '../src/runtime/amr-guidance';
import type { AgentEvent, AppConfig, ChatMessage } from '../src/types';

const translate = (key: string, vars?: Record<string, string | number>) => {
  const text = zhCN[key as keyof typeof zhCN] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name: string) =>
    vars?.[name] === undefined ? `{${name}}` : String(vars[name]),
  );
};

vi.mock('../src/i18n', () => ({
  useI18n: () => ({ locale: 'zh-CN', setLocale: () => undefined, t: translate }),
  useT: () => translate,
}));
vi.mock('../src/components/ChatComposer', () => ({
  ChatComposer: forwardRef((_props, _ref) => <div data-testid="composer" />),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('OPEND-9028 web QUOTA_EXCEEDED guidance and card rendering', () => {
  it('resolves QUOTA_EXCEEDED across cloud, local CLI, and antigravity agents', () => {
    expect(resolveRunFailureUi('QUOTA_EXCEEDED', null, 'amr')).toMatchObject({
      primaryAction: 'contact-support',
      titleKey: 'chat.runError.title.quotaExhausted',
      messageKey: 'chat.runError.quotaExhaustedMessage',
      secondaryRetry: false,
      cloudSwitchCta: false,
    });

    expect(resolveRunFailureUi('QUOTA_EXCEEDED', 'hard_quota', 'amr')).toMatchObject({
      primaryAction: 'contact-support',
      titleKey: 'chat.runError.title.quotaExhausted',
      messageKey: 'chat.runError.quotaExhaustedMessage',
      secondaryRetry: false,
      cloudSwitchCta: false,
    });

    expect(resolveRunFailureUi('QUOTA_EXCEEDED', null, 'claude')).toMatchObject({
      primaryAction: 'switch-to-cloud',
      titleKey: 'chat.runError.title.quotaExhausted',
      messageKey: 'chat.runError.quotaExhaustedMessage',
      secondaryRetry: false,
      cloudSwitchCta: true,
    });

    expect(resolveRunFailureUi('QUOTA_EXCEEDED', null, 'antigravity')).toMatchObject({
      primaryAction: 'launch-terminal-switch-model',
      titleKey: 'chat.runError.title.quotaExhausted',
      messageKey: 'chat.runError.quotaExhaustedMessage',
      secondaryRetry: true,
    });
  });

  it('renders the quota exhausted card on Cloud without a Retry button', () => {
    const quotaEvent: Extract<AgentEvent, { kind: 'status' }> = {
      kind: 'status',
      label: 'error',
      code: 'QUOTA_EXCEEDED',
      detail: 'RESOURCE_EXHAUSTED (code 429): Individual quota reached.',
      failureCategory: 'rate_limit',
      failureDetail: 'hard_quota',
      retryable: false,
    };
    const failedMessage: ChatMessage = {
      id: 'asst-quota-1',
      role: 'assistant',
      content: '',
      createdAt: 1_000,
      endedAt: 2_000,
      runId: 'run-quota-1',
      runStatus: 'failed',
      agentId: 'amr',
      events: [quotaEvent],
    };
    render(
      <ChatPane
        messages={[
          { id: 'user-1', role: 'user', content: 'Design a pricing page', createdAt: 0 },
          failedMessage,
        ]}
        streaming={false}
        error={null}
        projectId="proj-quota"
        projectFiles={[]}
        onEnsureProject={async () => 'proj-quota'}
        onSend={vi.fn()}
        onStop={vi.fn()}
        onRetry={vi.fn()}
        conversations={[
          { projectId: 'proj-quota', id: 'conv-1', title: 'Quota test', createdAt: 0, updatedAt: 0 },
        ]}
        activeConversationId="conv-1"
        onSelectConversation={vi.fn()}
        onDeleteConversation={vi.fn()}
        config={{ mode: 'daemon', agentId: 'amr', agentCliEnv: {} } as AppConfig}
      />,
    );

    const card = screen.getByTestId('chat-run-error-card');
    expect(within(card).getByText('额度已用尽')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: '重试' })).toBeNull();
  });

  it('also hides the Retry button on Cloud for legacy persisted RATE_LIMITED + hard_quota records', () => {
    const legacyQuotaEvent: Extract<AgentEvent, { kind: 'status' }> = {
      kind: 'status',
      label: 'error',
      code: 'RATE_LIMITED',
      detail: 'You exceeded your current quota',
      failureCategory: 'rate_limit',
      failureDetail: 'hard_quota',
      retryable: false,
    };
    render(
      <ChatPane
        messages={[
          { id: 'user-1', role: 'user', content: 'Design a pricing page', createdAt: 0 },
          {
            id: 'asst-legacy-quota',
            role: 'assistant',
            content: '',
            createdAt: 1_000,
            endedAt: 2_000,
            runId: 'run-legacy-quota',
            runStatus: 'failed',
            agentId: 'amr',
            events: [legacyQuotaEvent],
          },
        ]}
        streaming={false}
        error={null}
        projectId="proj-quota"
        projectFiles={[]}
        onEnsureProject={async () => 'proj-quota'}
        onSend={vi.fn()}
        onStop={vi.fn()}
        onRetry={vi.fn()}
        conversations={[
          { projectId: 'proj-quota', id: 'conv-1', title: 'Quota test', createdAt: 0, updatedAt: 0 },
        ]}
        activeConversationId="conv-1"
        onSelectConversation={vi.fn()}
        onDeleteConversation={vi.fn()}
        config={{ mode: 'daemon', agentId: 'amr', agentCliEnv: {} } as AppConfig}
      />,
    );

    const card = screen.getByTestId('chat-run-error-card');
    expect(within(card).getByText('额度已用尽')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: '重试' })).toBeNull();
  });
});

describe('OPEND-9028 pure BYOK API context budget compaction', () => {
  const baseCfg = {
    mode: 'api',
    apiProtocol: 'openai',
    apiKey: 'sk-test-key',
    baseUrl: 'https://api.example.com/v1',
    model: 'gpt-5-unknown',
  } as AppConfig;

  it('compacts long multi-turn history before calling the proxy endpoint', async () => {
    const history: ChatMessage[] = [];
    // 50 turns * 2 messages * 3,500 chars ≈ 350 KB (~116k tokens > 96k budget).
    // Each message is below the 4,000-char single-message Level 1 cap so Level 2 folding triggers.
    for (let i = 1; i <= 50; i += 1) {
      history.push({
        id: `u-${i}`,
        role: 'user',
        content: `Turn ${i}: ${'u'.repeat(3_500)}`,
        createdAt: i * 2 - 1,
      });
      history.push({
        id: `a-${i}`,
        role: 'assistant',
        content: `Reply ${i}: ${'a'.repeat(3_500)}`,
        createdAt: i * 2,
      });
    }
    history.push({
      id: 'u-final',
      role: 'user',
      content: 'Make the CTA button larger',
      createdAt: 1000,
    });

    let sentMessages: Array<{ role: string; content: string }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content: string }>;
      };
      sentMessages = parsed.messages ?? [];
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('event: end\ndata: {}\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    });

    const onError = vi.fn();
    const onDone = vi.fn();
    await streamProxyEndpoint(
      '/api/proxy/openai/stream',
      baseCfg,
      'System instructions.',
      history,
      new AbortController().signal,
      { onDelta: vi.fn(), onDone, onError },
    );

    expect(onError).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledOnce();
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(sentMessages.length).toBeGreaterThan(0);
    expect(sentMessages[sentMessages.length - 1]?.content).toBe('Make the CTA button larger');
    expect(
      sentMessages.some((m) => String(m.content).includes('[Earlier user turn omitted:')),
    ).toBe(true);
  });

  it('rejects an oversized single current input before fetch with AGENT_PROMPT_TOO_LARGE', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const onError = vi.fn();
    const history: ChatMessage[] = [
      {
        id: 'u-huge',
        role: 'user',
        content: 'L'.repeat(320_000),
        createdAt: 1,
      },
    ];

    await streamProxyEndpoint(
      '/api/proxy/openai/stream',
      baseCfg,
      'System instructions.',
      history,
      new AbortController().signal,
      { onDelta: vi.fn(), onDone: vi.fn(), onError },
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
    const err = onError.mock.calls[0]?.[0] as Error & { code?: string; retryable?: boolean };
    expect(err.code).toBe('AGENT_PROMPT_TOO_LARGE');
    expect(err.retryable).toBe(false);
  });
});
