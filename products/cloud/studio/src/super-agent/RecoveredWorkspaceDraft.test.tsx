// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import {
  clearRecoveredWorkspaceDraft,
  readRecoveredWorkspaceDraft,
  stashRecoveredWorkspaceDraft,
} from '../../../shared/workspace-switch-guard';
import { ConversationStream } from './ConversationStream';

vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../motion/trackingV2', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/trackingV2')>()),
  trackV2ElementClicked: vi.fn(() => 'queued'),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  sessionStorage.clear();
  clearRecoveredWorkspaceDraft();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  clearRecoveredWorkspaceDraft();
  vi.unstubAllGlobals();
});

function renderStream(options: { locale?: 'en' | 'zh-CN' | 'ja'; draftOwner?: string; draftSeed?: { id: number; text: string } }) {
  act(() => {
    root!.render(
      <I18nProvider key={options.locale ?? 'en'} initialLocale={options.locale ?? 'en'}>
        <ConversationStream
          active
          chat={null}
          draftOwner={options.draftOwner}
          requestedMode="game"
          requestedDesignModule={null}
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={[]}
          {...(options.draftSeed ? { draftSeed: options.draftSeed } : {})}
          agents={[]}
          selection={{ engine: 'codex', model: 'default', reasoning: 'default' }}
          permissionMode="auto"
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
          onOpenFilePath={vi.fn()}
          onOpenWebUrl={vi.fn()}
          onCopyText={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
          onError={vi.fn()}
        />
      </I18nProvider>,
    );
  });
}

it('surfaces recovered unsent draft after workspace switch with Copy and Clear actions (EN & ZH)', async () => {
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  renderStream({
    locale: 'en',
    draftOwner: 'cloud:user-a|ws-team',
    draftSeed: { id: 1, text: 'Keep this unsent pitch after revocation' },
  });
  await flush();

  // Switching to another workspace stashes the unsent text and surfaces the recovery banner.
  renderStream({
    locale: 'en',
    draftOwner: 'cloud:user-a|ws-personal',
  });
  await flush();

  const banner = container!.querySelector<HTMLElement>('[data-testid="workspace-recovered-draft-banner"]');
  expect(banner).not.toBeNull();
  expect(banner!.textContent).toContain('Saved unsent draft from previous workspace');
  expect(banner!.textContent).toContain('Keep this unsent pitch after revocation');

  const copyBtn = container!.querySelector<HTMLButtonElement>('[data-testid="workspace-recovered-draft-copy"]')!;
  expect(copyBtn.textContent).toBe('Copy draft');
  await act(async () => {
    copyBtn.click();
  });
  expect(writeText).toHaveBeenCalledWith('Keep this unsent pitch after revocation');
  expect(copyBtn.textContent).toBe('Copied');

  // Dismiss button removes the recovered draft from state & sessionStorage and hides the banner.
  const clearBtn = container!.querySelector<HTMLButtonElement>('[data-testid="workspace-recovered-draft-clear"]')!;
  expect(clearBtn.textContent).toBe('Dismiss');
  await act(async () => {
    clearBtn.click();
  });
  expect(readRecoveredWorkspaceDraft()).toBeNull();
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-banner"]')).toBeNull();

  // Localized Chinese copy via Studio i18n when a draft is stashed externally.
  renderStream({ locale: 'zh-CN', draftOwner: 'cloud:user-a|ws-personal' });
  await act(async () => {
    stashRecoveredWorkspaceDraft({
      text: '被移出团队前还没发出去的脚本',
      attachmentCount: 0,
      sourceOwner: 'cloud:user-a|ws-team',
    });
  });
  const zhBanner = container!.querySelector<HTMLElement>('[data-testid="workspace-recovered-draft-banner"]');
  expect(zhBanner).not.toBeNull();
  expect(zhBanner!.textContent).toContain('已保留切换工作空间前的未发送草稿');
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-copy"]')?.textContent).toBe('复制草稿');
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-clear"]')?.textContent).toBe('隐藏');

  // Localized Japanese copy via Studio i18n (verifies non-EN/non-ZH locale coverage).
  renderStream({ locale: 'ja', draftOwner: 'cloud:user-a|ws-personal' });
  await flush();
  const jaBanner = container!.querySelector<HTMLElement>('[data-testid="workspace-recovered-draft-banner"]');
  expect(jaBanner).not.toBeNull();
  expect(jaBanner!.textContent).toContain('前のワークスペースの未送信下書きを保持しました');
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-copy"]')?.textContent).toBe('下書きをコピー');
});
