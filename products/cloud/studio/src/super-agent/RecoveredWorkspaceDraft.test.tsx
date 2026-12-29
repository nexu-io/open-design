// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import {
  clearRecoveredWorkspaceDraft,
  extractPrivateScopeUserId,
  readRecoveredWorkspaceDraft,
  stashRecoveredWorkspaceDraft,
} from '../../../shared/workspace-switch-guard';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { PRIVATE_SCOPE_STORAGE_KEY } from '../motion/privateAccountStorage';
import { safeLocalStorage } from '../utils/safeStorage';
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

function renderStream(options: {
  locale?: 'en' | 'zh-CN' | 'ja';
  draftOwner?: string;
  draftAccountUserId?: string | null;
  draftSeed?: { id: number; text: string };
}) {
  act(() => {
    root!.render(
      <I18nProvider key={options.locale ?? 'en'} initialLocale={options.locale ?? 'en'}>
        <ConversationStream
          active
          chat={null}
          draftOwner={options.draftOwner}
          {...(options.draftAccountUserId !== undefined ? { draftAccountUserId: options.draftAccountUserId } : {})}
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

it('does not stash or display unsent drafts across sign-out or cross-account switches (OPEND-9799)', async () => {
  renderStream({
    locale: 'zh-CN',
    draftOwner: 'cloud:user-a|ws-team',
    draftSeed: { id: 1, text: 'Account A private draft secret' },
  });
  await flush();

  // Cross-account switch to user-b must NOT stash user-a's unsent draft or display the recovery banner.
  renderStream({
    locale: 'zh-CN',
    draftOwner: 'cloud:user-b|ws-personal',
  });
  await flush();

  expect(readRecoveredWorkspaceDraft()).toBeNull();
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-banner"]')).toBeNull();
  expect(container!.textContent).not.toContain('Account A private draft secret');

  // If a draft was previously stashed for user-a, user-b or an unverified/guest owner must NOT see it.
  await act(async () => {
    stashRecoveredWorkspaceDraft({
      text: 'Account A earlier workspace switch draft',
      attachmentCount: 0,
      sourceOwner: 'cloud:user-a|ws-team',
    });
  });
  await flush();
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-banner"]')).toBeNull();

  // Opaque epoch-only cloud owner (without a verified account user ID) must never stash or display across transitions.
  clearRecoveredWorkspaceDraft();
  renderStream({
    locale: 'zh-CN',
    draftOwner: 'cloud:0',
    draftSeed: { id: 2, text: 'Opaque owner secret before sign-out' },
  });
  await flush();
  renderStream({
    locale: 'zh-CN',
    draftOwner: 'cloud:1',
  });
  await flush();

  expect(readRecoveredWorkspaceDraft()).toBeNull();
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-banner"]')).toBeNull();

  // Explicit draftAccountUserId preserves same-account workspace recovery across opaque cloud:<epoch> owners,
  // while immediately hiding and purging the recovered draft on sign-out or switch to another account.
  renderStream({
    locale: 'zh-CN',
    draftOwner: 'cloud:10',
    draftAccountUserId: 'user-a',
    draftSeed: { id: 3, text: 'Same-user team workspace unsent draft' },
  });
  await flush();
  renderStream({
    locale: 'zh-CN',
    draftOwner: 'cloud:11',
    draftAccountUserId: 'user-a',
  });
  await flush();
  expect(readRecoveredWorkspaceDraft({ currentUserId: 'user-a' })?.text).toBe('Same-user team workspace unsent draft');
  expect(readRecoveredWorkspaceDraft({ currentUserId: 'user-b' })).toBeNull();
  expect(readRecoveredWorkspaceDraft({ currentUserId: null })).toBeNull();
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-banner"]')?.textContent).toContain(
    'Same-user team workspace unsent draft',
  );

  // Sign-out (draftAccountUserId -> null) must clear and hide the recovered draft immediately.
  renderStream({
    locale: 'zh-CN',
    draftOwner: 'cloud:12',
    draftAccountUserId: null,
  });
  await flush();
  expect(readRecoveredWorkspaceDraft()).toBeNull();
  expect(container!.querySelector('[data-testid="workspace-recovered-draft-banner"]')).toBeNull();
});

it('purges recovered drafts on cross-tab logout and cross-account switches while keeping same-account workspace switches (OPEND-9799)', () => {
  const storage = safeLocalStorage();
  try {
    setPrivateSwrIdentity(null);
    setPrivateSwrIdentity({ userId: 'u1', workspaceId: 'ws-team' });
    stashRecoveredWorkspaceDraft({
      text: 'u1 team draft',
      attachmentCount: 0,
      sourceOwner: 'cloud:0',
      ownerUserId: 'u1',
    });

    // Same-user workspace switch keeps the recovered draft for u1.
    setPrivateSwrIdentity({ userId: 'u1', workspaceId: 'ws-personal' });
    expect(readRecoveredWorkspaceDraft({ currentUserId: 'u1' })?.text).toBe('u1 team draft');

    // Cross-tab logout storage event must immediately purge this tab's recovered draft.
    storage?.removeItem(PRIVATE_SCOPE_STORAGE_KEY);
    storage?.setItem('om:account-change', JSON.stringify({ revision: 'rev-logout', signedOut: true }));
    const target: EventTarget = window;
    target.dispatchEvent(new StorageEvent('storage', {
      key: 'om:account-change',
      storageArea: storage ?? undefined,
    }));
    expect(readRecoveredWorkspaceDraft()).toBeNull();

    // Cross-account switch (u1 -> u2) must also purge u1's recovered draft.
    setPrivateSwrIdentity({ userId: 'u1', workspaceId: 'ws-personal' });
    stashRecoveredWorkspaceDraft({
      text: 'u1 second draft',
      attachmentCount: 0,
      sourceOwner: 'cloud:2',
      ownerUserId: 'u1',
    });
    setPrivateSwrIdentity({ userId: 'u2', workspaceId: 'ws-other' });
    expect(readRecoveredWorkspaceDraft()).toBeNull();
    expect(readRecoveredWorkspaceDraft({ currentUserId: 'u2' })).toBeNull();

    // Cold-tab null -> null identity check still purges a stale draft left in sessionStorage.
    setPrivateSwrIdentity(null);
    stashRecoveredWorkspaceDraft({
      text: 'stale draft from previous session',
      attachmentCount: 0,
      sourceOwner: 'cloud:0',
      ownerUserId: 'u1',
    });
    setPrivateSwrIdentity(null);
    expect(readRecoveredWorkspaceDraft()).toBeNull();

    // Host JSON tuple scope strings (e.g. Game shell `["user:1","ws:1"]`) parse cleanly without truncating on `:`.
    expect(extractPrivateScopeUserId('["user:1","ws:1"]')).toBe('user:1');
    expect(extractPrivateScopeUserId('u1:ws-personal')).toBe('u1');
    expect(extractPrivateScopeUserId('[invalid-json')).toBeNull();
  } finally {
    setPrivateSwrIdentity(null);
    clearRecoveredWorkspaceDraft();
  }
});
