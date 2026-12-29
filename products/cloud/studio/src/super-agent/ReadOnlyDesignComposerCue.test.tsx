// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { ensureLocaleLoaded, I18nProvider } from '../i18n/I18n';
import { ConversationStream } from './ConversationStream';

vi.mock('../motion/tracking', () => ({
  trackMotion: vi.fn(async () => 'queued'),
}));

const { loadReportingTransport } = await import('../motion/reporting');
await loadReportingTransport();

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

function makeDesignChat(title = 'Team Pricing Card'): SuperAgentChat {
  return {
    id: 'chat-ro-1',
    title,
    intent: 'design',
    status: 'idle',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    approvals: [],
    steps: [],
    queuedMessages: [],
    messages: [
      { id: 'm1', role: 'user', text: 'Inspect this design', createdAt: Date.now() },
      { id: 'm2', role: 'assistant', text: 'Looks good.', createdAt: Date.now() },
    ],
    artifacts: [
      {
        id: 'design:proj_ro_1',
        kind: 'design-project',
        projectId: 'proj_ro_1',
        title,
        entry: 'index.html',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
  } as unknown as SuperAgentChat;
}

function renderStream(
  readOnlyDesignProject: React.ComponentProps<typeof ConversationStream>['readOnlyDesignProject'],
  onNotify = vi.fn(),
) {
  act(() => {
    root!.render(
      <I18nProvider initialLocale="zh-CN">
        <ConversationStream
          active
          chat={makeDesignChat()}
          routedChatId="chat-ro-1"
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen
          viewerOpen
          activeViewerArtifactId="design:proj_ro_1"
          readOnlyDesignProject={readOnlyDesignProject}
          counts={null}
          attachments={[]}
          agents={[]}
          selection={{ engine: 'pilot', model: 'default', reasoning: 'medium' }}
          permissionMode="acceptEdits"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={vi.fn(async () => true)}
          onStop={vi.fn()}
          onApprove={vi.fn()}
          onAttachmentsChange={vi.fn()}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onNotify={onNotify}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
          onError={vi.fn()}
        />
      </I18nProvider>,
    );
  });
}

beforeEach(async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  await ensureLocaleLoaded('zh-CN');
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('OPEND-8341 Read-only Design project SuperAgent composer cue', () => {
  it('shows read-only hint, updates placeholder, and invokes 1-click Fork in zh-CN', async () => {
    let resolveFork!: () => void;
    const forkSpy = vi.fn(() => new Promise<void>(resolve => { resolveFork = resolve; }));

    renderStream({
      projectId: 'proj_ro_1',
      title: 'Team Pricing Card',
      canFork: true,
      archived: false,
      workspaceReadOnly: false,
      fork: forkSpy,
    });
    await flush();

    const cue = container!.querySelector('[data-testid="om-sa-readonly-design-cue"]');
    expect(cue).not.toBeNull();
    expect(cue?.textContent).toContain('只读项目');
    expect(cue?.textContent).toContain('Fork 并编辑');

    // Placeholder should no longer invite direct edits without forking
    const placeholder = container!.querySelector('.om-sa-composer-placeholder')?.textContent ?? '';
    expect(placeholder).toContain('咨询《Team Pricing Card》');
    expect(placeholder).toContain('Fork');
    expect(placeholder).not.toContain('继续提出对');

    const forkBtn = container!.querySelector('[data-testid="om-sa-readonly-design-fork-cta"]') as HTMLButtonElement;
    expect(forkBtn).not.toBeNull();
    await act(async () => {
      forkBtn.click();
    });
    expect(forkSpy).toHaveBeenCalledTimes(1);
    expect(forkBtn.disabled).toBe(true);
    expect(forkBtn.textContent).toContain('正在 Fork');

    await act(async () => {
      resolveFork();
    });
    await flush();
    expect(forkBtn.disabled).toBe(false);
  });

  it('notifies user when Fork fails and hides Fork CTA on archived read-only projects', async () => {
    const onNotify = vi.fn();
    const failingFork = vi.fn(async () => { throw new Error('boom'); });

    renderStream({
      projectId: 'proj_ro_1',
      title: 'Team Pricing Card',
      canFork: true,
      archived: false,
      workspaceReadOnly: false,
      fork: failingFork,
    }, onNotify);
    await flush();

    const forkBtn = container!.querySelector('[data-testid="om-sa-readonly-design-fork-cta"]') as HTMLButtonElement;
    await act(async () => {
      forkBtn.click();
    });
    await flush();
    expect(onNotify).toHaveBeenCalledWith('Fork 项目失败，请重试。', 'error');

    renderStream({
      projectId: 'proj_ro_1',
      title: 'Team Pricing Card',
      canFork: false,
      archived: true,
      workspaceReadOnly: false,
    }, onNotify);
    await flush();
    expect(container!.querySelector('[data-testid="om-sa-readonly-design-cue"]')?.textContent).toContain('已归档只读项目');
    expect(container!.querySelector('[data-testid="om-sa-readonly-design-fork-cta"]')).toBeNull();
  });
});
