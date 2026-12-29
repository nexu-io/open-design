// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ExecutionTimeline } from './ExecutionTimeline';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
});

it('uses unified "Open editor" copy on tool-row artifact buttons (OPEND-8624)', async () => {
  const now = Date.now();
  const onOpenArtifactId = vi.fn();
  const chat: SuperAgentChat = {
    id: 'chat-open-editor-copy',
    title: 'Quarterly report slides',
    intent: 'design',
    engine: 'codex',
    permissionMode: 'auto',
    state: 'idle',
    createdAt: now - 10_000,
    updatedAt: now,
    artifacts: [
      {
        id: 'design:slides-1',
        kind: 'design',
        title: 'Quarterly report',
        summary: 'Slides',
        previewUrl: '/design/slides-1',
        createdAt: now - 5_000,
      },
    ],
    approvals: [],
    messages: [
      { id: 'u1', role: 'user', text: 'Make quarterly slides', createdAt: now - 10_000 },
      {
        id: 't1',
        role: 'tool',
        text: 'create_design_project',
        createdAt: now - 8_000,
        toolEvent: {
          callId: 'call-create-slides',
          tool: 'create_design_project',
          label: 'Created project',
          category: 'mcp',
          status: 'completed',
          artifactId: 'design:slides-1',
          startedAt: now - 9_000,
          finishedAt: now - 8_000,
        },
      },
      { id: 'a1', role: 'assistant', text: 'Done.', createdAt: now - 4_000 },
    ],
  };

  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          engineLabel="Codex"
          onOpenArtifactId={onOpenArtifactId}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );
  });

  const summaryBtn = container.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn');
  if (summaryBtn) {
    await act(async () => summaryBtn.click());
  }

  const toolViewBtn = container.querySelector<HTMLButtonElement>('.om-sa-tool-row .om-sa-tool-view-btn');
  expect(toolViewBtn).toBeTruthy();
  expect(toolViewBtn?.textContent).toContain('打开编辑器');
  expect(toolViewBtn?.textContent).not.toContain('在浏览器中查看');
  await act(async () => toolViewBtn!.click());
  expect(onOpenArtifactId).toHaveBeenCalledWith('design:slides-1');
  container.remove();
});
