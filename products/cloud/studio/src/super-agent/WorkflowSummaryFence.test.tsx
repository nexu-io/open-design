// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { WORKFLOW_SUMMARY_FENCE } from '../../../shared/workflow-summary';
import { I18nProvider } from '../i18n/I18n';
import { ExecutionTimeline } from './ExecutionTimeline';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(element: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
}

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
});

function buildChat(assistantText: string, status: 'completed' | 'streaming' = 'completed'): SuperAgentChat {
  return {
    id: 'chat-workflow-summary-ui',
    title: 'Marketing kit',
    createdAt: 100,
    updatedAt: 200,
    state: status === 'streaming' ? 'running' : 'idle',
    engine: 'cloud',
    messages: [
      {
        id: 'u-1',
        role: 'user',
        text: 'https://brand.example.com/p/duvet',
        createdAt: 100,
      },
      {
        id: 'a-1',
        role: 'assistant',
        text: assistantText,
        status,
        createdAt: 150,
      },
    ],
    approvals: [],
    artifacts: [],
  };
}

describe('ExecutionTimeline workflow summary fence stripping', () => {
  it('hides persisted opendesign-workflow-summary JSON blocks while preserving ordinary markdown code fences', () => {
    const chat = buildChat([
      '已为你生成电商海报套图与宣传视频。',
      '',
      '```json',
      '{"visibleCodeBlock": true}',
      '```',
      '',
      `\`\`\`${WORKFLOW_SUMMARY_FENCE}`,
      '{"brandName":"SNOWMAN","productName":"白鹅绒冬被","socialPosts":[{"platform":"xiaohongshu","body":"隐藏的同步数据"}]}',
      '```',
    ].join('\n'));

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onOpenArtifactId={() => {}}
        />
      </I18nProvider>,
    );

    const renderedText = container?.textContent ?? '';
    expect(renderedText).toContain('已为你生成电商海报套图与宣传视频');
    expect(renderedText).toContain('visibleCodeBlock');
    expect(renderedText).not.toContain(WORKFLOW_SUMMARY_FENCE);
    expect(renderedText).not.toContain('SNOWMAN');
    expect(renderedText).not.toContain('隐藏的同步数据');
  });

  it('hides actively streaming partial and unclosed opendesign-workflow-summary fences without flashing JSON', () => {
    const chat = buildChat(
      `已生成全部电商素材，正在收尾。\n\n\`\`\`${WORKFLOW_SUMMARY_FENCE}\n{"brandName":"HiddenStreamingBrand"`,
      'streaming',
    );

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy
          sending={false}
          onOpenArtifactId={() => {}}
        />
      </I18nProvider>,
    );

    const renderedText = container?.textContent ?? '';
    expect(renderedText).toContain('已生成全部电商素材');
    expect(renderedText).not.toContain(WORKFLOW_SUMMARY_FENCE);
    expect(renderedText).not.toContain('HiddenStreamingBrand');
  });

  it('omits empty ghost assistant bubbles when a message contains only an opendesign-workflow-summary fence', () => {
    const chat = buildChat(
      `\`\`\` ${WORKFLOW_SUMMARY_FENCE}\n{"brandName":"GhostBubbleBrand"}\n\`\`\``,
      'completed',
    );

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onOpenArtifactId={() => {}}
        />
      </I18nProvider>,
    );

    expect(container?.querySelectorAll('article.om-sa-message[data-role="assistant"]').length).toBe(0);
    expect(container?.textContent ?? '').not.toContain('GhostBubbleBrand');
  });

  it('hides truncated opendesign-workflow-summary tag prefixes in finalized interrupted replies', () => {
    const chat = buildChat('已生成海报素材。\n\n```opendesign-work', 'completed');

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onOpenArtifactId={() => {}}
        />
      </I18nProvider>,
    );

    const renderedText = container?.textContent ?? '';
    expect(renderedText).toContain('已生成海报素材');
    expect(renderedText).not.toContain('opendesign-work');
  });

  it('preserves literal opendesign-workflow-summary examples nested inside outer markdown code blocks', () => {
    const chat = buildChat(
      [
        'Protocol example:',
        '',
        '````markdown',
        `\`\`\`${WORKFLOW_SUMMARY_FENCE}`,
        '{"brief":{"productName":"NestedDocDemo"}}',
        '```',
        '````',
      ].join('\n'),
      'completed',
    );

    mount(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onOpenArtifactId={() => {}}
        />
      </I18nProvider>,
    );

    const renderedText = container?.textContent ?? '';
    expect(renderedText).toContain('Protocol example:');
    expect(renderedText).toContain('NestedDocDemo');
  });
});
