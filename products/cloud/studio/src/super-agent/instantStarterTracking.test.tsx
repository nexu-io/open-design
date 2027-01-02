// @vitest-environment happy-dom
import { bindChatAccount } from '../motion/chatOwner';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeSessionStorage } from '../utils/safeStorage';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { subscribeEntitlementModal, type EntitlementModalRequest } from '../motion/entitlementModalBus';
import { gameApi } from '../motion/game/gameCatalogRuntime';
import { ConversationStream } from './ConversationStream';
import { typeInComposer } from './motionComposer.test-utils';
import { useInstantStarterPreview } from './useInstantStarterPreview';
import {
  buildInstantStarterArtifact,
  buildInstantStarterChatSnapshot,
  resolveInstantStarterHandoff,
  resolveInstantStarterMatch,
  resolveInstantStarterTrackingMeta,
  type InstantStarterHandoff,
  type InstantStarterMatch,
  type InstantStarterRunOrigin,
} from './instantStarterPool';
import { getHomePlaceholderPrompts, getStudioRandomInspirations } from './studioPromptStarters';
import type { SuperAgentChat, SuperAgentResourceAttachment } from '../../../shared/super-agent';

const cloudState = vi.hoisted(() => ({ guest: true }));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/cloudRuntime')>()),
  useIsKnownCloudGuest: () => cloudState.guest,
}));

const startAccountLogin = vi.hoisted(() => vi.fn<typeof import('../motion/accountLogin').startAccountLogin>(async () => undefined));
vi.mock('../motion/accountLogin', () => ({ startAccountLogin }));

vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
const trackV2ElementClicked = vi.hoisted(() => vi.fn(() => 'queued'));
const trackV2ElementViewed = vi.hoisted(() => vi.fn(() => 'queued'));
vi.mock('../motion/trackingV2', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/trackingV2')>()),
  trackV2ElementClicked,
  trackV2ElementViewed,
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
  cloudState.guest = true;
  startAccountLogin.mockClear();
  trackV2ElementClicked.mockClear();
  trackV2ElementViewed.mockClear();
  safeSessionStorage()?.clear();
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

function renderStream(opts?: {
  chat?: SuperAgentChat | null;
  attachments?: SuperAgentResourceAttachment[];
  draftSeedText?: string;
  onRunInstantStarter?: (promptText: string, match: InstantStarterMatch, origin?: InstantStarterRunOrigin) => void;
  onResolveInstantHandoff?: (input: { choiceOptionId?: string; customFollowUpText?: string }) => InstantStarterHandoff | null;
  onHandoffInstantStarter?: (handoff: InstantStarterHandoff) => Promise<boolean>;
}) {
  const onSend = vi.fn(async () => true);
  const onRunInstantStarter = opts?.onRunInstantStarter ?? vi.fn();
  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <ConversationStream
          active
          chat={opts?.chat ?? null}
          requestedMode={null}
          requestedDesignModule={null}
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={opts?.attachments ?? []}
          {...(opts?.draftSeedText !== undefined ? { draftSeed: { id: 1, text: opts.draftSeedText } } : {})}
          agents={[]}
          selection={{ engine: 'codex', model: 'default', reasoning: 'default' }}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={onSend}
          onRunInstantStarter={onRunInstantStarter}
          onResolveInstantHandoff={opts?.onResolveInstantHandoff}
          onHandoffInstantStarter={opts?.onHandoffInstantStarter}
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
  return { onSend, onRunInstantStarter };
}

describe('instant starter Tracking v2 funnel', () => {
  it('pairs a manual Agent prompt with direct sign-in when no modal host is mounted', async () => {
    renderStream({ draftSeedText: 'Explain my project structure' });
    await flush();
    await act(async () => { container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click(); });
    await flush();

    expect(startAccountLogin).toHaveBeenCalledExactlyOnceWith({
      hookId: 'studio_generate', entryId: expect.any(String),
    });
    expect(trackV2ElementClicked).toHaveBeenCalledExactlyOnceWith({
      page: 'chat',
      area: 'composer',
      element: 'sign_in',
      hook_id: 'onboarding_signin',
      entry_id: startAccountLogin.mock.calls[0][0].entryId,
    }, { studio: 'super_agent', workType: 'none' });
  });

  it('tracks placeholder exposure, random pick, and unmodified 0-token send with paired entry_id without firing sign_in', async () => {
    const onRunInstantStarter = vi.fn();
    renderStream({ onRunInstantStarter });
    await flush();

    // Stage 1: composer starter_prompt exposure emitted once
    expect(trackV2ElementViewed).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'home',
        area: 'composer',
        element: 'starter_prompt',
      }),
      expect.objectContaining({
        studio: 'super_agent',
        viewKey: 'composer_starter_prompt_default',
      }),
    );

    // Stage 1b: clicking Random inspiration emits random_inspiration with semantic option_value
    const randomBtn = [...container!.querySelectorAll<HTMLButtonElement>('button')].find(btn =>
      btn.textContent?.includes('Random inspiration'),
    )!;
    expect(randomBtn).toBeTruthy();
    await act(async () => { randomBtn.click(); });
    await flush();

    const randomCall = trackV2ElementClicked.mock.calls.find(
      ([props]) => (props as Record<string, unknown>).element === 'random_inspiration',
    );
    expect(randomCall).toBeTruthy();
    const randomProps = randomCall![0] as Record<string, unknown>;
    expect(randomProps.area).toBe('prompt_starters');
    expect(String(randomProps.option_value)).toMatch(/^(chat|demo)_[a-z0-9_]+$/);

    // Stage 2: guest submits unmodified random inspiration -> fires instant_starter_send + passes same entryId
    const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => { sendBtn.click(); });
    await flush();

    expect(onRunInstantStarter).toHaveBeenCalledTimes(1);
    const [, matched, origin] = onRunInstantStarter.mock.calls[0] as [string, InstantStarterMatch, InstantStarterRunOrigin];
    expect(origin.entryId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(origin.page).toBe('home');

    const sendCall = trackV2ElementClicked.mock.calls.find(
      ([props]) => (props as Record<string, unknown>).element === 'instant_starter_send',
    );
    expect(sendCall).toBeTruthy();
    expect(sendCall![0]).toMatchObject({
      page: 'home',
      area: 'prompt_starters',
      element: 'instant_starter_send',
      option_value: matched.id,
      entry_id: origin.entryId,
    });
    expect(startAccountLogin).not.toHaveBeenCalled();
    expect(
      trackV2ElementClicked.mock.calls.some(
        ([props]) => (props as Record<string, unknown>).element === 'sign_in',
      ),
    ).toBe(false);
  });

  it('tracks guest follow-up inside instant preview as instant_starter_customize ONCE with paired entry_id and no duplicate sign_in', async () => {
    const promptText = getHomePlaceholderPrompts('en')[0];
    const match = resolveInstantStarterMatch({ text: promptText, studio: 'default', locale: 'en' })!;
    const meta = resolveInstantStarterTrackingMeta(match);
    const artifact = buildInstantStarterArtifact(match, false, 1000);
    const previewChat = buildInstantStarterChatSnapshot({
      promptText,
      match,
      phase: 'ready',
      locale: 'en',
      isGuest: true,
      now: 1000,
      artifact,
    });
    const pairedEntryId = '11111111-2222-4333-8444-555555555555';
    const modalRequests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));

    try {
      const skill = { kind: 'skill', id: 'library:slides', title: 'Slides' } as const;
      renderStream({
        chat: previewChat,
        attachments: [skill, { kind: 'asset', id: 'private', title: 'Private asset' }],
        draftSeedText: 'Swap in my SaaS metrics',
        onResolveInstantHandoff: input => ({
          ...resolveInstantStarterHandoff({ match, isZh: false, ...input }),
          tracking: {
            ...meta,
            entryId: pairedEntryId,
            originPage: 'home',
          },
        }),
      });
      await flush();

      const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
      await act(async () => { sendBtn.click(); });
      await flush();

      const customizeCalls = trackV2ElementClicked.mock.calls.filter(
        ([props]) => (props as Record<string, unknown>).element === 'instant_starter_customize',
      );
      expect(customizeCalls).toHaveLength(1);
      expect(customizeCalls[0]![0]).toEqual({
        page: 'home',
        area: 'chat_action_card',
        element: 'instant_starter_customize',
        option_value: 'home_x_pitch_deck_custom_followup',
        template_id: 'deck-swiss-international',
        hook_id: 'onboarding_signin',
        entry_id: pairedEntryId,
      });
      expect(customizeCalls[0]![1]).toEqual({
        studio: 'super_agent',
        workType: 'ppt',
      });
      // Must NOT double-report composer / sign_in for the same click
      expect(
        trackV2ElementClicked.mock.calls.filter(
          ([props]) => ['sign_in', 'open_sign_in_modal'].includes(String((props as Record<string, unknown>).element)),
        ),
      ).toHaveLength(0);
      // Must forward the exact paired entryId + templateId into EntitlementModal for AMR signin_finished attribution
      expect(modalRequests).toHaveLength(1);
      const saved = JSON.parse(safeSessionStorage()!.getItem('om:sa-guest-send-draft')!);
      expect(saved).toMatchObject({ attachments: [skill], instantHandoffRestore: true, idempotencyKey: pairedEntryId });
      expect(saved.attachments).toEqual([skill]);
      expect(saved.autoSend).not.toBe(true);
      expect(modalRequests[0]).toMatchObject({
        mode: 'guest',
        hookId: 'studio_generate',
        entryId: pairedEntryId,
        attribution: {
          studioId: 'super_agent',
          templateId: 'deck-swiss-international',
        },
      });
    } finally {
      unsubscribe();
    }
  });

  it('keeps edits made in an instant preview before its sign-in callback returns', async () => {
    const promptText = getHomePlaceholderPrompts('en')[0];
    const match = resolveInstantStarterMatch({ text: promptText, studio: 'default', locale: 'en' })!;
    const chat = buildInstantStarterChatSnapshot({
      promptText, match, phase: 'ready', locale: 'en', isGuest: true, now: 1000,
      artifact: buildInstantStarterArtifact(match, false, 1000),
    });
    const requests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
    try {
      renderStream({ chat, draftSeedText: 'Use these metrics', onResolveInstantHandoff: () => ({
        prompt: 'Use these metrics', contextInstructions: 'Original context', modeId: 'motion',
      }) });
      await flush();
      await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
      const editor = container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
      await typeInComposer(editor, ' and add a title');
      expect(editor.textContent).toBe('Use these metrics and add a title');
      cloudState.guest = false;
      renderStream({ chat });
      await act(async () => requests[0].onAuthSuccess?.());
      expect(editor.textContent).toBe('Use these metrics and add a title');
    } finally {
      unsubscribe();
    }
  });

  it('keeps om:sa-guest-send-draft intact while instant preview is mounted and restores it once preview clears after sign-in', async () => {
    const promptText = getHomePlaceholderPrompts('en')[0];
    const match = resolveInstantStarterMatch({ text: promptText, studio: 'default', locale: 'en' })!;
    const previewChat = buildInstantStarterChatSnapshot({
      promptText,
      match,
      phase: 'ready',
      locale: 'en',
      isGuest: true,
      now: 1000,
      artifact: buildInstantStarterArtifact(match, false, 1000),
    });
    const modalRequests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));

    try {
      renderStream({
        chat: previewChat,
        draftSeedText: 'Make the second one',
        onResolveInstantHandoff: () => ({
          prompt: 'Make the second one',
          contextInstructions: '1. Option A\n2. Option B\n3. Option C',
          supportsChoiceCard: true,
          modeId: 'motion',
          tracking: {
            ...resolveInstantStarterTrackingMeta(match),
            entryId: '22222222-3333-4444-8555-666666666666',
            originPage: 'home',
          },
        }),
      });
      await flush();

      const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
      expect(sendBtn).toBeTruthy();
      await act(async () => { sendBtn.click(); });
      await flush();

      expect(modalRequests).toHaveLength(1);
      // Simulate post-popup auth where cloudGuest flips false BEFORE instant preview finishes clearing.
      modalRequests[0]!.onAuthSuccess?.();
      const rawBeforeClear = safeSessionStorage()?.getItem('om:sa-guest-send-draft');
      expect(rawBeforeClear).toBeTruthy();

      cloudState.guest = false;
      renderStream({ chat: previewChat });
      await flush();
      expect(safeSessionStorage()?.getItem('om:sa-guest-send-draft')).toBe(rawBeforeClear);

      // Once clearInstantPreview() unmounts the synthetic chat (chat = null), restore triggers cleanly.
      renderStream({ chat: null });
      await flush();
      expect(safeSessionStorage()?.getItem('om:sa-guest-send-draft')).toBeNull();
      expect(container!.textContent).toContain('Make the second one');
    } finally {
      unsubscribe();
    }
  });

  it('sends creative-align track with supportsChoiceCard=true for unselected Layer-A free-form handoff (P2 #1)', async () => {
    const match = resolveInstantStarterMatch({
      text: getStudioRandomInspirations('default', 'en')[0]!,
      studio: 'default',
      locale: 'en',
    })!;
    const sendSpy = vi.fn(async () => true);
    let latestHook: ReturnType<typeof useInstantStarterPreview> | null = null;
    function Harness() {
      latestHook = useInstantStarterPreview({
        locale: 'en', t: (k: string) => k, cloudGuest: false, requestedMode: null,
        chatId: null, activeChat: null, handleSendRef: { current: sendSpy },
        setOpenTabIds: vi.fn(), setActiveTabId: vi.fn(), newViewerTabId: 'new',
        setViewerOpen: vi.fn(), setViewerExpanded: vi.fn(),
      });
      return null;
    }
    act(() => { root!.render(<Harness />); });
    await flush();
    const handoff = resolveInstantStarterHandoff({
      match, isZh: false, customFollowUpText: 'Make the second one', variantIndex: 0,
    });
    let ok = false;
    await act(async () => { ok = await latestHook!.streamProps.onHandoffInstantStarter(handoff); });
    expect(ok).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith(
      'Make the second one',
      expect.objectContaining({
        interactionTrack: 'creative-align',
        supportsChoiceCard: true,
        hiddenInstructions: expect.stringContaining('1.'),
      }),
    );
  });

  it('creates a remix copy before handing off a bundled instant-preview game and keeps requestId stable across retries (P0 #1 / P2 #3)', async () => {
    const match = getStudioRandomInspirations('game', 'en')
      .map(text => resolveInstantStarterMatch({ text, studio: 'game', locale: 'en' }))
      .find(m => m?.deliverable.kind === 'game' && m.deliverable.gameId === 'gold-miner')!;
    expect(match).toBeTruthy();
    const copiedCard = {
      id: 'user-copy-gold-miner-99',
      title: 'Gold Miner Copy',
      description: 'Copied game',
      genre: 'arcade' as const,
      source: 'mine' as const,
      updatedAt: 2000,
    };
    const remixSpy = vi.spyOn(gameApi, 'remix')
      .mockRejectedValueOnce(new Error('network drop'))
      .mockResolvedValue({ game: copiedCard, agentInstruction: 'Edit copied game' });
    const cloudCardSpy = vi.spyOn(gameApi, 'cloudCard').mockResolvedValue(null as never);
    const sendSpy = vi.fn(async () => true);
    let latestHook: ReturnType<typeof useInstantStarterPreview> | null = null;

    function Harness() {
      latestHook = useInstantStarterPreview({
        locale: 'en',
        t: (k: string) => k,
        cloudGuest: false,
        requestedMode: 'game',
        chatId: null,
        activeChat: null,
        handleSendRef: { current: sendSpy },
        setOpenTabIds: vi.fn(),
        setActiveTabId: vi.fn(),
        newViewerTabId: 'new',
        setViewerOpen: vi.fn(),
        setViewerExpanded: vi.fn(),
      });
      return null;
    }

    try {
      act(() => { root!.render(<Harness />); });
      await flush();
      // Turn-1 preview stays 0-token (no remix API call)
      act(() => { latestHook!.streamProps.onRunInstantStarter('Gold Miner', match); });
      await flush();
      expect(remixSpy).not.toHaveBeenCalled();

      // First Turn-2 confirmation fails on network drop; second retry must reuse same requestId
      let firstOk = true;
      await act(async () => {
        firstOk = await latestHook!.streamProps.onHandoffInstantStarter({
          prompt: 'Customize gold miner theme',
          modeId: 'game',
          gameTemplateId: 'gold-miner',
        });
      });
      expect(firstOk).toBe(false);
      expect(sendSpy).not.toHaveBeenCalled();

      setCachedCloudDisklessMode(true);
      const bind = (userId: string, id: string) => bindChatAccount({
        state: 'signed-in', userId, activeWorkspace: { id },
      } as Parameters<typeof bindChatAccount>[0]);
      bind('first', 'shared');
      let ok = false;
      await act(async () => {
        const pending = latestHook!.streamProps.onHandoffInstantStarter({
          prompt: 'Customize gold miner theme',
          modeId: 'game',
          gameTemplateId: 'gold-miner',
        });
        bind('second', 'next');
        ok = await pending;
      });
      expect(ok).toBe(true);
      expect(remixSpy).toHaveBeenCalledTimes(2);
      expect(remixSpy.mock.calls[0]![0]).toBe('gold-miner');
      expect(remixSpy.mock.calls[0]![1]?.requestId).toBeTruthy();
      expect(remixSpy.mock.calls[1]![1]?.requestId).toBe(remixSpy.mock.calls[0]![1]?.requestId);
      expect(sendSpy).toHaveBeenCalledWith(
        'Customize gold miner theme',
        expect.objectContaining({
          submission: expect.objectContaining({ binding: { owner: { user: 'first', workspace: 'shared' } } }),
          mode: 'game',
          overrideAttachments: expect.arrayContaining([
            expect.objectContaining({ kind: 'game-project', id: 'user-copy-gold-miner-99' }),
          ]),
          initialArtifact: expect.objectContaining({
            kind: 'game-project',
            projectId: 'user-copy-gold-miner-99',
            id: 'game:user-copy-gold-miner-99',
          }),
        }),
      );
    } finally {
      bindChatAccount(null);
      setCachedCloudDisklessMode(null);
      remixSpy.mockRestore();
      cloudCardSpy.mockRestore();
    }
  });
});
