// @vitest-environment happy-dom
// OPEND-6277: a cloud guest has no runnable Agent, so the send button signs them in instead of sitting
// disabled with no explanation, and the prompt comes back after the sign-in page round trip.
import { bindChatAccount } from '../motion/chatOwner';
import { typeInComposer } from './motionComposer.test-utils';
import { draftRoute, holdRejectedDraft, takeRejectedDraft } from './rejectedChatDraft';
import type { ChatSend } from './chatSend';
import { beginPrivateOwnerVerification, getPrivateAccountLeaveEpoch, setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import * as availability from '../gameHostBoundary/availability';
import { V2RouteContext } from '../router/V2RouteContext';
import { I18nProvider } from '../i18n/I18n';
import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import type { GameCard } from '../../../shared/game-contract';
import * as trackingV2 from '../motion/trackingV2';
import { captureGuestComposerEvents, captureGuestEvents } from '../motion/guestComposerTrackingTestUtils';
import { EntitlementModalHost, preloadEntitlementPromoModal } from '../motion/EntitlementModalHost';
import { preloadConversationPromptEditor } from './DeferredPromptEditor';
import { preloadModeResourceShowcase, ConversationStream, type AgentSelection, type DraftStudio } from './ConversationStream';
import { subscribeEntitlementModal, type EntitlementModalRequest } from '../motion/entitlementModalBus';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { completeRedirect, prepareRedirect, signedIn as loginScope, startRedirect } from '../../tests/guestLoginTestHarness';
import { consumeGuestDraft } from '../utils/guestDraftStore';
import { safeLocalStorage } from '../utils/safeStorage';

const cloudState = vi.hoisted(() => ({ guest: true }));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/cloudRuntime')>()),
  useIsKnownCloudGuest: () => cloudState.guest,
}));

const startAccountLogin = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../motion/accountLogin', async original => ({
  ...await original<typeof import('../motion/accountLogin')>(), startAccountLogin,
}));

vi.mock('../motion/tracking', () => ({ isBrowserTrackingSuppressed: () => false, trackMotion: vi.fn(async () => 'queued') }));
const DRAFT_KEY = 'om:sa-guest-send-draft';
let container: HTMLDivElement | null = null;
let root: Root | null = null;
let seedId = 1;

const flush = async () => {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};

await Promise.all([preloadModeResourceShowcase(), preloadConversationPromptEditor()]);

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  cloudState.guest = true;
  startAccountLogin.mockClear();
  setPrivateSwrIdentity(null);
  safeLocalStorage()?.clear();
  sessionStorage.clear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  document.querySelector('meta[name="openmotion-auth"]')?.remove();
  vi.unstubAllGlobals();
});

const template = (id: string, title: string): GameCard => ({
  id, title, description: title, genre: 'platformer', style: 'pixel', setting: null, multiplayer: false, maxPlayers: 1,
  orientation: 'landscape', status: 'published', cover: null, playUrl: `/api/games/${id}/play/index.html`, plays: 1,
  likes: 0, dislikes: 0, reaction: 0, favorite: false, source: 'template', remixOf: null, controls: 'Arrow keys',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
});

function render(
  promptText?: string,
  gameTemplate?: GameCard,
  overrides?: {
    scope?: number;
    requestId?: string;
    draftOwner?: string;
    attachments?: SuperAgentResourceAttachment[];
    suppressed?: boolean;
    runtimes?: AgentRuntimeInfo[];
    selection?: AgentSelection;
    key?: number;
    mode?: 'game' | 'image' | 'motion' | 'design' | null;
    active?: boolean;
    studio?: DraftStudio;
  },
) {
  const id = seedId++;
  const onSend = vi.fn<ChatSend>(async () => true);
  const onError = vi.fn();
  const onAttachmentsChange = vi.fn<(items: SuperAgentResourceAttachment[]) => void>();
  const route = overrides?.suppressed !== undefined ? {
    arrival: { arrivalKey: 'studio:motion', page: 'studio', scene: 'video', studio: 'motion', workType: 'motion' },
    suppressed: Boolean(overrides.suppressed),
  } as const : null;
  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <V2RouteContext.Provider value={route}>
        <ConversationStream
          key={overrides?.key ?? id}
          active={overrides?.active ?? true}
          draftStudio={overrides?.studio ?? null}
          {...(overrides?.studio ? { composerScopeKey: ['create', 'game', 'motion', 'design'].indexOf(overrides.studio) } : {})}
          {...(overrides?.scope === undefined ? {} : {
            composerScopeKey: overrides.scope, composerRoute: 0,
            draftStudio: overrides.mode === 'motion' ? 'motion' as const : 'game' as const,
          })}
          chat={null}
          draftOwner={overrides?.draftOwner ?? (overrides?.scope === undefined ? undefined : `cloud:${getPrivateAccountLeaveEpoch()}`)}
          requestedMode={overrides?.mode === undefined ? 'game' : overrides.mode}
          requestedDesignModule={null}
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={overrides?.attachments ?? []}
          {...(promptText !== undefined ? { draftSeed: { id, text: promptText, requestId: overrides?.requestId } } : {})}
          {...(gameTemplate ? { gameTemplateSeed: { id, game: gameTemplate } } : {})}
          agents={[]}
          {...(overrides?.runtimes ? { runtimes: overrides.runtimes } : {})}
          selection={overrides?.selection ?? { engine: 'codex', model: 'default', reasoning: 'default' }}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onSend={onSend}
          onStop={vi.fn()}
          onApprove={vi.fn()}
          onAttachmentsChange={onAttachmentsChange}
          onOpenArtifactId={vi.fn()}
          onOpenFilePath={vi.fn()}
          onOpenWebUrl={vi.fn()}
          onCopyText={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
          onError={onError}
        />
        </V2RouteContext.Provider>
      </I18nProvider>,
    );
  });
  return { onSend, onError, onAttachmentsChange };
}

const starterView = { event_name: 'element_viewed', properties: { element: 'starter_prompt' } };
const sendButton = () => container!.querySelector<HTMLButtonElement>('.om-sa-send-btn');
const editor = () => container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
const hidePage = () => document.body.dispatchEvent(new PageTransitionEvent('pagehide', { bubbles: true }));
const catalogKit = { kind: 'brand-kit', id: 'catalog:clay', title: 'Clay' } as const;

async function submitGuestPrompt(action: 'button' | 'Enter') {
  await act(async () => {
    if (action === 'button') sendButton()!.click();
    else editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await flush();
}

it('restores only public attachment fields across full-page login without a prompt', async () => {
  const resources: SuperAgentResourceAttachment[] = [
    catalogKit,
    { kind: 'skill', id: 'library:slides', title: 'Slides' },
    { kind: 'design-template', id: 'site', title: 'Site', scenario: 'prototype' },
    { kind: 'motion-template', id: 'reveal', title: 'Reveal' },
    { kind: 'design-skill', id: 'contrast', title: 'Contrast' },
  ];
  render(undefined, undefined, { mode: null, attachments: [
    ...resources.map(item => ({ ...item, filePath: '/private', previewUrl: 'blob:private', chatId: 'private' })),
    { kind: 'brand-kit', id: 'personal', title: 'private' },
    { kind: 'file', id: 'file', title: 'private' },
    { kind: 'asset', id: 'asset', title: 'private' },
    { kind: 'design-project', id: 'site', title: 'private' },
    { kind: 'motion-project', id: 'film', title: 'private' },
    { kind: 'game-project', id: 'race', title: 'private' },
  ] });
  await flush();
  hidePage();
  const raw = readStorage('session', DRAFT_KEY);
  expect(raw).toBeTruthy();
  expect(raw).not.toContain('private');
  cloudState.guest = false;
  const { onAttachmentsChange, onSend } = render(undefined, undefined, { mode: null });
  await flush();
  expect(onAttachmentsChange).toHaveBeenCalledWith(resources);
  expect(onSend).not.toHaveBeenCalled();
});

it('uses direct on the first manual send after restoring just a catalog Brand Kit', async () => {
  render(undefined, undefined, { mode: null, attachments: [catalogKit] });
  await flush();
  hidePage();
  cloudState.guest = false;
  const options = { mode: null, key: 800, runtimes: [readyRuntime] };
  const restored = render(undefined, undefined, options);
  await flush();
  expect(restored.onAttachmentsChange).toHaveBeenCalledWith([catalogKit]);
  const { onSend } = render(undefined, undefined, { ...options, attachments: restored.onAttachmentsChange.mock.lastCall![0] });
  await typeInComposer(editor(), 'Create a launch page');
  expect(onSend).not.toHaveBeenCalled();
  await act(async () => sendButton()!.click());
  expect(onSend).toHaveBeenCalledWith('Create a launch page', expect.objectContaining({
    overrideAttachments: [catalogKit], interactionTrack: 'direct', supportsChoiceCard: false,
  }));
});

function motionSetting(value: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')].find(b => b.textContent === value)!;
}

function toggleSettings() {
  act(() => container!.querySelector<HTMLButtonElement>('.om-sa-mode-param-trigger')!.click());
}

it('preserves non-default Motion settings alone and leaves untouched defaults out of storage', async () => {
  render(undefined, undefined, { mode: 'motion' });
  await flush();
  hidePage();
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
  toggleSettings();
  act(() => motionSetting('15s').click());
  hidePage();
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
  act(() => motionSetting('9:16').click());
  act(() => motionSetting('30s').click());
  hidePage();
  cloudState.guest = false;
  render(undefined, undefined, { mode: 'motion' });
  await flush();
  toggleSettings();
  expect(motionSetting('9:16').getAttribute('aria-pressed')).toBe('true');
  expect(motionSetting('30s').getAttribute('aria-pressed')).toBe('true');
  expect(editor().textContent).toBe('');
});

it.each(['text', 'settings', 'instant settings'])('keeps new %s while the account is resolving', async change => {
  const options = { key: 810, mode: 'motion' as const };
  render(undefined, undefined, options);
  await flush();
  if (change === 'text') await typeInComposer(editor(), 'Keep my new text');
  else {
    toggleSettings();
    act(() => motionSetting('30s').click());
    toggleSettings();
  }
  writeStorage('session', DRAFT_KEY, JSON.stringify({
    text: 'Stale handoff', modeId: 'motion', modeOptions: { motionDuration: '5s' },
    instantHandoffRestore: change !== 'settings',
  }));
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, options);
  await flush();
  expect(editor().textContent).toBe(change === 'text' ? 'Keep my new text' : '');
  if (change !== 'text') {
    toggleSettings();
    expect(motionSetting('30s').getAttribute('aria-pressed')).toBe('true');
  }
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
  expect(onSend).not.toHaveBeenCalled();
});

it('lets a cloud guest press send to sign in, keeping the prompt for the return trip', async () => {
  const events = captureGuestComposerEvents();
  const { onSend } = render('Make a game like Turbo Kart');
  await flush();
  const button = sendButton()!;
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-label')).toBe('Sign in to send');
  expect(button.title).toBe('Sign in to send');

  await act(async () => { button.click(); });
  await flush();

  expect(startAccountLogin).toHaveBeenCalledTimes(1);
  expect(startAccountLogin).toHaveBeenCalledWith(expect.objectContaining({ hookId: 'studio_generate', studioId: 'game' }));
  const loginArgs = startAccountLogin.mock.calls[0]?.[0] as { entryId?: string } | undefined;
  expect(await events()).toMatchObject([starterView, {
    event_name: 'element_clicked', studio: 'game', work_type: 'game',
    properties: {
      page: 'chat', area: 'composer', element: 'sign_in',
      hook_id: 'onboarding_signin', entry_id: loginArgs?.entryId,
    },
  }]);
  expect(onSend).not.toHaveBeenCalled();
  expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({ text: 'Make a game like Turbo Kart', example: false });
});

it('restores the racing example on Create after sign-in without opening Game Studio or sending', async () => {
  render(undefined, undefined, { mode: null });
  await flush();
  const card = container!.querySelector<HTMLButtonElement>('.om-sa-home .om-sa-prompt-starter-card')!;
  await act(async () => { card.click(); });
  await flush();
  const text = container!.querySelector('.om-sa-composer-editor')?.textContent;
  expect(text).toContain('3D drift racer');
  await act(async () => { sendButton()!.click(); });
  await flush();
  expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({
    modeId: null, gameTemplate: { id: 'apex-drift-3d' }, text,
  });
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, { mode: null });
  await flush();
  expect(container!.querySelector('.om-sa-home')).toBeTruthy();
  expect(container!.querySelector('.om-sa-game-remix-chip')?.textContent).toBe('Apex Drift 3D game');
  expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toBe(text);
  expect(onSend).not.toHaveBeenCalled();
});

it.each([
  ['Product launch film', 'default-featured-launch-film', 'Aesthetics'],
  ['Interactive brand site', 'default-featured-ai-site', 'Velar'],
])('restores %s on Create after sign-in without starting a task', async (label, starterId, name) => {
  render(undefined, undefined, { mode: null });
  await flush();
  const card = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-home .om-sa-prompt-starter-card')]
    .find(item => item.textContent?.includes(label))!;
  await act(async () => { card.click(); });
  await flush();
  await act(async () => { sendButton()!.click(); });
  await flush();
  expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({
    modeId: null, projectStarterId: starterId, gameTemplate: null,
  });
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, { mode: null });
  await flush();
  expect(container!.querySelector('.om-sa-home .om-sa-template-chip')?.textContent).toBe(label);
  expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toContain(name);
  expect(onSend).not.toHaveBeenCalled();
});

it('keeps the picked template and its replaceable example prompt across the sign-in', async () => {
  render(undefined, template('turbo-kart', 'Turbo Kart'));
  await flush();
  expect(container!.textContent).toContain('Make a game based on Turbo Kart.');
  await act(async () => { sendButton()!.click(); });
  await flush();
  const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY)!);
  expect(saved).toMatchObject({ example: true, gameTemplate: { id: 'turbo-kart' } });

  act(() => { root!.unmount(); });
  root = createRoot(container!);
  cloudState.guest = false;
  render();
  await flush();
  expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  expect(container!.textContent).toContain('Turbo Kart');
  expect(container!.textContent).toContain('Make a game based on Turbo Kart.');

  // The restored example is still the prefilled one: picking another template replaces it.
  render(undefined, template('lantern-hop', 'Lantern Hop'));
  await flush();
  expect(container!.textContent).toContain('Make a game based on Lantern Hop.');
  expect(container!.textContent).not.toContain('Make a game based on Turbo Kart.');
});

it('puts the saved prompt back once and forgets it', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text: 'Make a game like Turbo Kart', example: false, gameTemplate: null }));
  cloudState.guest = false;
  render();
  await flush();
  expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  expect(container!.textContent).toContain('Make a game like Turbo Kart');
});

it('keeps carried-over text through refreshes after sign-in, until sign-out', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text: 'Plan a launch video', example: false, gameTemplate: null }));
  cloudState.guest = false;
  for (let refresh = 0; refresh < 2; refresh++) {
    const { onSend } = render(undefined, undefined, { mode: null });
    await flush();
    expect(container!.textContent).toContain('Plan a launch video');
    expect(onSend).not.toHaveBeenCalled();
    hidePage();
    expect(JSON.parse(readStorage('session', DRAFT_KEY)!)).toMatchObject({ text: 'Plan a launch video' });
    act(() => { root!.unmount(); });
    root = createRoot(container!);
  }
  render(undefined, undefined, { mode: null });
  await flush();
  writeStorage('local', 'om:studio-logout-revision', 'signed-out');
  hidePage();
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
});

it('keeps text typed before an in-place sign-in through a refresh', async () => {
  render('Typed as a guest', undefined, { key: 1 });
  await flush();
  cloudState.guest = false;
  render(undefined, undefined, { key: 1 });
  await flush();
  hidePage();
  expect(JSON.parse(readStorage('session', DRAFT_KEY)!)).toMatchObject({ text: 'Typed as a guest' });
});

it('keeps a guest prompt when the visitor opens another page before signing in', async () => {
  history.replaceState(null, '', '/agent');
  try {
    render('Write a novel', undefined, { key: 1, mode: null });
    await flush();
    // Moving inside the app changes the address first and fires no pagehide.
    history.replaceState(null, '', '/design');
    render(undefined, undefined, { key: 1, mode: null, active: false });
    await flush();
    expect(JSON.parse(readStorage('session', DRAFT_KEY)!)).toMatchObject({ text: 'Write a novel', composer: 'agent', returnTo: '/agent' });
    // Coming back finds the same editor, so nothing stale stays behind.
    history.replaceState(null, '', '/agent');
    render(undefined, undefined, { key: 1, mode: null });
    await flush();
    expect(container!.textContent).toContain('Write a novel');
    expect(readStorage('session', DRAFT_KEY)).toBeNull();
    history.replaceState(null, '', '/design');
    act(() => { root!.unmount(); });
    root = createRoot(container!);
    cloudState.guest = false;
    history.replaceState(null, '', '/agent');
    render(undefined, undefined, { mode: null });
    await flush();
    expect(container!.textContent).toContain('Write a novel');
  } finally {
    history.replaceState(null, '', '/');
  }
});

it('keeps the text of each studio sharing the editor through sign-in', async () => {
  const pages = { create: '/agent', design: '/design', game: '/studios/game' } as const;
  type Page = keyof typeof pages;
  const show = async (page: Page) => {
    history.replaceState(null, '', pages[page]);
    render(undefined, undefined, { key: 1, studio: page, mode: page === 'create' ? null : page });
    await flush();
  };
  const type = async (text: string) => {
    await typeInComposer(editor(), text);
    await flush();
  };
  const reload = async (page: Page) => {
    hidePage();
    act(() => { root!.unmount(); });
    root = createRoot(container!);
    await show(page);
  };
  try {
    await show('create');
    await type('Write a novel');
    await show('design');
    expect(editor().textContent).not.toContain('Write a novel');
    await type('Portfolio site');
    await show('game');
    await type('Kart racing');
    await show('create');
    expect(editor().textContent).toContain('Write a novel');
    await show('design');
    expect(editor().textContent).toContain('Portfolio site');
    cloudState.guest = false;
    // Two reloads: the sign-in return, then a refresh.
    for (let count = 0; count < 2; count++) {
      await reload('design');
      expect(editor().textContent).toContain('Portfolio site');
    }
    await show('create');
    expect(editor().textContent).toContain('Write a novel');
    expect(editor().textContent).not.toContain('Portfolio site');
    await show('game');
    expect(editor().textContent).toContain('Kart racing');
    writeStorage('local', 'om:studio-logout-revision', 'signed-out');
    await reload('create');
    expect(editor().textContent).not.toContain('Write a novel');
  } finally {
    history.replaceState(null, '', '/');
  }
});

it('does not store text that was typed while already signed in', async () => {
  cloudState.guest = false;
  render('Typed after sign-in');
  await flush();
  hidePage();
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
});

it('keeps a live standalone prompt when embedded login completes in place', async () => {
  render('Live prompt', undefined, { key: 1 });
  await flush();
  writeStorage('session', DRAFT_KEY, JSON.stringify({ text: 'Redirect backup' }));
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, { key: 1 });
  await flush();
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
  expect(container!.textContent).toContain('Live prompt');
  expect(container!.textContent).not.toContain('Redirect backup');
  expect(onSend).not.toHaveBeenCalled();
});

it('keeps a newer prompt when the shell recovers a redirect draft after mount', async () => {
  const ready = vi.spyOn(availability, 'useGameDraftReady').mockReturnValue(false);
  try {
    render('New prompt while reconnecting', undefined, { key: 1 });
    await flush();
    writeStorage('session', DRAFT_KEY, JSON.stringify({ text: 'Older redirect prompt' }));
    ready.mockReturnValue(true);
    const { onSend } = render(undefined, undefined, { key: 1 });
    await flush();
    expect(readStorage('session', DRAFT_KEY)).toBeNull();
    expect(container!.textContent).toContain('New prompt while reconnecting');
    expect(container!.textContent).not.toContain('Older redirect prompt');
    expect(onSend).not.toHaveBeenCalled();
  } finally {
    ready.mockRestore();
  }
});

it('keeps the plain disabled send for a signed-in visitor without a runnable Agent', async () => {
  cloudState.guest = false;
  render('Make a game like Turbo Kart');
  await flush();
  const button = sendButton()!;
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-label')).toBe('Send');
  expect(button.title).toBe('');
  expect(startAccountLogin).not.toHaveBeenCalled();
});

const cloudRuntime: AgentRuntimeInfo = {
  id: PILOT_RUNTIME_ID,
  kind: 'remote-service',
  name: 'Cloud',
  status: 'online',
  agents: [{
    id: PILOT_AGENT_ID,
    label: 'Cloud',
    bin: PILOT_AGENT_ID,
    icon: 'cloud',
    website: '',
    installed: true,
    auth: 'signed-in',
    models: [{ id: 'vela/claude-haiku-5.5', label: 'Claude Haiku 5.5', source: 'cli', default: true }],
  }],
  runnableAgentIds: [PILOT_AGENT_ID],
};

it.each([null, 'motion'] as const)('blocks a queued Send while the draft owner is being verified in mode %s', async mode => {
  cloudState.guest = false;
  const owner = { userId: 'current', workspaceId: 'workspace' };
  setPrivateSwrIdentity(owner);
  try {
    const { onSend } = render('Unsent request', undefined, { runtimes: [cloudRuntime], mode });
    await flush();
    const button = sendButton()!;
    expect(button.disabled).toBe(false);
    await act(async () => {
      beginPrivateOwnerVerification();
      button.click();
    });
    expect(onSend).not.toHaveBeenCalled();
    await act(async () => { setPrivateSwrIdentity(owner); });
    expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toBe('Unsent request');
    await act(async () => { button.click(); });
    expect(onSend).toHaveBeenCalledTimes(1);
  } finally {
    setPrivateSwrIdentity(null);
  }
});

it('shows cloud models to a cloud guest while still triggering sign-in on send button click', async () => {
  const { onSend } = render('Build a space shooter', undefined, {
    runtimes: [cloudRuntime],
    selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
  });
  await flush();

  expect(container!.textContent).toContain('Claude Haiku 5.5');
  expect(container!.textContent).not.toContain('antigravity');

  const button = sendButton()!;
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-label')).toBe('Sign in to send');

  await act(async () => { button.click(); });
  await flush();

  expect(startAccountLogin).toHaveBeenCalledTimes(1);
  expect(onSend).not.toHaveBeenCalled();
});

it.each(['direct', 'embedded', 'invited'] as const)('classifies a single send click with the real host (%s)', async mode => {
  const embedded = mode === 'embedded';
  const hosted = await import('../utils/hostedPopup');
  const api = vi.spyOn(hosted, 'hostedPopupApi', 'get').mockReturnValue(mode === 'invited' ? 'https://accounts.example.test' : null);
  const original = location.href;
  if (mode === 'invited') history.replaceState(null, '', '/agent?ref=guest_invite');
  const events = captureGuestComposerEvents();
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  const host = createRoot(document.createElement('div'));
  const meta = document.createElement('meta');
  meta.name = 'openmotion-auth';
  if (embedded) meta.dataset.embeddedAuth = '1';
  document.head.append(meta);
  try {
    await preloadEntitlementPromoModal();
    await act(async () => host.render(<I18nProvider initialLocale="en"><EntitlementModalHost /></I18nProvider>));
    render('Build a cozy island farming game');
    await flush();
    await act(async () => sendButton()!.click());
    const packets = await events(true);
    const gate = packets.find(p => p.event_name === 'element_viewed' && p.properties.area === 'entitlement_gate');
    expect(gate?.properties.entry_id).toBeTruthy();
    expect(assign).toHaveBeenCalledTimes(embedded ? 0 : 1);
    if (mode === 'invited') {
      const login = new URL(String(assign.mock.calls[0][0]), location.origin);
      expect(login.pathname).toBe('/auth/login');
      expect(login.searchParams.get('ref')).toBe('guest_invite');
      expect(login.searchParams.get('entry_id')).toBe(gate!.properties.entry_id);
      expect(login.searchParams.has('popup')).toBe(false);
    }
    expect(packets.filter(p => p.event_name === 'element_clicked')).toMatchObject([{
      properties: { area: 'composer', element: embedded ? 'open_sign_in_modal' : 'sign_in', entry_id: gate!.properties.entry_id },
    }]);
  } finally {
    act(() => host.unmount());
    history.replaceState(null, '', original);
    api.mockRestore();
    meta.remove();
    assign.mockRestore();
  }
});

it.each(['button', 'Enter'] as const)('reports one guest modal request on %s when the modal host is mounted (OPEND-6463)', async action => {
  const events = captureGuestComposerEvents();
  document.head.insertAdjacentHTML('beforeend', '<meta name="openmotion-auth" data-embedded-auth="1">');
  const modalRequests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
  try {
    const { onSend } = render('Build a cozy island farming game');
    await flush();
    await submitGuestPrompt(action);

    expect(startAccountLogin).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(modalRequests).toHaveLength(1);
    expect(modalRequests[0]).toMatchObject({
      mode: 'guest',
      hookId: 'studio_generate',
      attribution: { studioId: 'game' },
    });
    // OPEND-9112: draft is persisted immediately on modal open so refreshing while the modal is open never loses input.
    const immediate = JSON.parse(readStorage('session', DRAFT_KEY)!);
    expect(immediate).toMatchObject({
      text: 'Build a cozy island farming game',
      autoSend: true,
    });
    expect(immediate.idempotencyKey).toBeTruthy();
    expect(await events()).toMatchObject([starterView, {
      event_name: 'element_clicked', studio: 'game', work_type: 'game',
      properties: {
        page: 'chat', area: 'composer', element: 'open_sign_in_modal',
        hook_id: 'onboarding_signin', entry_id: modalRequests[0].entryId,
      },
    }]);
    expect(modalRequests[0].preferPopup).toBeFalsy();
    expect(typeof modalRequests[0].onAuthSuccess).toBe('function');
    // The confirmation keeps the draft persisted before document navigation too.
    await act(async () => { modalRequests[0].onBeforeAuthRedirect?.(); });
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toMatchObject({
      text: 'Build a cozy island farming game',
      autoSend: true,
    });

    // Dismissing the modal clears the pending redirect draft while keeping the typed prompt in the composer.
    await act(async () => { modalRequests[0].onAuthCancel?.(); });
    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(container!.textContent).toContain('Build a cozy island farming game');
  } finally {
    unsubscribe();
  }
});

const readyRuntime: AgentRuntimeInfo = {
  id: PILOT_RUNTIME_ID,
  kind: 'remote-service',
  name: 'Cloud',
  status: 'online',
  agents: [{
    id: PILOT_AGENT_ID,
    label: 'Cloud',
    bin: PILOT_AGENT_ID,
    icon: 'cloud',
    website: '',
    installed: true,
    auth: 'signed-in',
    models: [{ id: 'vela/claude-haiku-5.5', label: 'Claude Haiku 5.5', source: 'cli', default: true }],
  }],
  runnableAgentIds: [PILOT_AGENT_ID],
};

it('sends a home Agent image from the thumbnail tray without requiring a text mention', async () => {
  cloudState.guest = false;
  const image: SuperAgentResourceAttachment = {
    id: 'photo', kind: 'file', title: 'photo.png', filePath: 'photo.png', mimeType: 'image/png', sizeBytes: 128,
  };
  const { onSend } = render(undefined, undefined, {
    mode: null, attachments: [image], runtimes: [readyRuntime],
    selection: { engine: PILOT_AGENT_ID, runtimeId: PILOT_RUNTIME_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
  });
  await flush();
  expect(container!.querySelector('.om-sa-motion-media')).toBeTruthy();
  expect(sendButton()!.closest('.om-sa-dock-slot')?.hasAttribute('data-home-prompt')).toBe(true);
  expect(sendButton()!.disabled).toBe(false);
  await act(async () => { sendButton()!.click(); });
  await flush();
  expect(onSend).toHaveBeenCalledTimes(1);
  expect(onSend).toHaveBeenCalledWith('@photo.png', expect.objectContaining({ overrideAttachments: [image] }));
});

it.each(['first login', 'logout', 'back', 'forged URL'])('restores safely without a matching login after %s', async scenario => {
  const text = 'A guest prompt';
  render(text);
  await act(async () => sendButton()!.click());
  if (scenario === 'logout') safeLocalStorage()?.setItem('om:studio-logout-revision', 'after-A');
  if (scenario === 'back') vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward' } as PerformanceNavigationTiming]);
  if (scenario === 'forged URL') history.replaceState(null, '', '/?studio_resume=forged&success=1');
  setPrivateSwrIdentity({ userId: 'B', workspaceId: 'team' });
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, { runtimes: [readyRuntime] });
  await flush();
  expect(onSend).not.toHaveBeenCalled();
  if (scenario === 'first login') expect(container!.textContent).toContain(text);
  if (scenario === 'logout') expect(container!.textContent).not.toContain(text);
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

it.each(['user-1', 'other'])('checks the receipt for %s when a second send precedes the first account snapshot', async userId => {
  const text = 'Only the original account may read this';
  render(text);
  await act(async () => sendButton()!.click());
  const { idempotencyKey } = JSON.parse(readStorage('session', DRAFT_KEY)!);
  act(() => root!.render(null));
  startRedirect(idempotencyKey);
  writeStorage('local', 'om:guest-action', 'another-tab');
  await completeRedirect({ scope: { userId, workspaceId: 'ws-1' } });
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, { runtimes: [readyRuntime] });
  await flush();
  expect(editor().textContent).toBe(userId === 'user-1' ? text : '');
  expect(onSend).not.toHaveBeenCalled();
  expect(readStorage('local', 'om:guest-action')).toBe('another-tab');
});

it('auto-sends the saved prompt exactly once on signed-in return and never double-sends on refresh', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
    text: 'Make a retro arcade shooter',
    example: false,
    gameTemplate: null,
    modeId: 'game',
    autoSend: true,
    idempotencyKey: 'auto-send-once-1',
    savedAt: Date.now(),
  }));
  startRedirect('auto-send-once-1');
  await completeRedirect();
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, {
    runtimes: [readyRuntime],
    selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
  });
  await flush();

  expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  expect(onSend).toHaveBeenCalledTimes(1);
  expect(onSend).toHaveBeenCalledWith(
    'Make a retro arcade shooter',
    expect.objectContaining({ mode: 'game' }),
  );

  // Simulating a page refresh after auto-send must never send a second time.
  act(() => { root!.unmount(); });
  root = createRoot(container!);
  const second = render(undefined, undefined, {
    runtimes: [readyRuntime],
    selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
  });
  await flush();
  expect(second.onSend).not.toHaveBeenCalled();
});

it('preserves the typed prompt across a guest page refresh while the login modal is open without arming auto-send (OPEND-9112)', async () => {
  const modalRequests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
  try {
    render('Keep this prompt after refreshing during login');
    await flush();
    await act(async () => { sendButton()!.click(); });
    await flush();
    expect(modalRequests).toHaveLength(1);
    expect(JSON.parse(readStorage('session', DRAFT_KEY)!)).toMatchObject({
      text: 'Keep this prompt after refreshing during login',
      autoSend: true,
    });

    // Simulate F5 refresh while still a guest: composer restores the prompt and disarms autoSend.
    act(() => { root!.unmount(); });
    root = createRoot(container!);
    const refreshed = render();
    await flush();
    expect(readStorage('session', DRAFT_KEY)).toBeNull();
    expect(container!.textContent).toContain('Keep this prompt after refreshing during login');
    expect(refreshed.onSend).not.toHaveBeenCalled();

    // A later unrelated sign-in must NOT auto-send the previously refreshed draft.
    const cloudRuntime: AgentRuntimeInfo = {
      id: PILOT_RUNTIME_ID,
      kind: 'remote-service',
      name: 'Cloud',
      status: 'online',
      agents: [{
        id: PILOT_AGENT_ID,
        label: 'Cloud',
        bin: PILOT_AGENT_ID,
        icon: 'cloud',
        website: '',
        installed: true,
        auth: 'signed-in',
        models: [{ id: 'vela/claude-haiku-5.5', label: 'Claude Haiku 5.5', source: 'cli', default: true }],
      }],
      runnableAgentIds: [PILOT_AGENT_ID],
    };
    cloudState.guest = false;
    const afterLaterLogin = render(undefined, undefined, {
      key: 99,
      runtimes: [cloudRuntime],
      selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
    });
    await flush();
    expect(afterLaterLogin.onSend).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

it('auto-sends exactly once after in-place embedded/popup sign-in succeeds', async () => {
  const modalRequests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
  try {
    const guest = render('Auto-send after in-place modal sign-in', undefined, {
      key: 7,
      runtimes: [readyRuntime],
      selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
    });
    await flush();
    await act(async () => { sendButton()!.click(); });
    await flush();
    expect(guest.onSend).not.toHaveBeenCalled();
    expect(modalRequests).toHaveLength(1);

    cloudState.guest = false;
    setPrivateSwrIdentity({ userId: 'A', workspaceId: 'team' });
    const signedIn = render(undefined, undefined, {
      key: 7,
      runtimes: [readyRuntime],
      selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
    });
    await act(async () => { await modalRequests[0].onAuthSuccess?.(); });
    await flush();

    expect(readStorage('session', DRAFT_KEY)).toBeNull();
    expect(signedIn.onSend).toHaveBeenCalledTimes(1);
    expect(signedIn.onSend).toHaveBeenCalledWith(
      'Auto-send after in-place modal sign-in',
      expect.objectContaining({ mode: 'game' }),
    );
  } finally {
    unsubscribe();
  }
});

it('restores the prompt without auto-submitting when the guest returns after cancelling sign-in', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
    text: 'Make a neon rhythm runner',
    example: false,
    gameTemplate: null,
    modeId: 'game',
    autoSend: true,
    savedAt: Date.now(),
  }));
  window.history.replaceState(null, '', '/agent?auth_cancelled=1');
  try {
    const cloudRuntime: AgentRuntimeInfo = {
      id: PILOT_RUNTIME_ID,
      kind: 'remote-service',
      name: 'Cloud',
      status: 'online',
      agents: [{
        id: PILOT_AGENT_ID,
        label: 'Cloud',
        bin: PILOT_AGENT_ID,
        icon: 'cloud',
        website: '',
        installed: true,
        auth: 'signed-in',
        models: [{ id: 'vela/claude-haiku-5.5', label: 'Claude Haiku 5.5', source: 'cli', default: true }],
      }],
      runnableAgentIds: [PILOT_AGENT_ID],
    };
    cloudState.guest = false;
    const { onSend } = render(undefined, undefined, {
      runtimes: [cloudRuntime],
      selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
    });
    await flush();

    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Make a neon rhythm runner');
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

it('does not auto-submit a stale saved draft older than 30 minutes', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
    text: 'Old prompt from yesterday',
    example: false,
    gameTemplate: null,
    modeId: 'game',
    autoSend: true,
    savedAt: Date.now() - 31 * 60_000,
  }));
  const cloudRuntime: AgentRuntimeInfo = {
    id: PILOT_RUNTIME_ID,
    kind: 'remote-service',
    name: 'Cloud',
    status: 'online',
    agents: [{
      id: PILOT_AGENT_ID,
      label: 'Cloud',
      bin: PILOT_AGENT_ID,
      icon: 'cloud',
      website: '',
      installed: true,
      auth: 'signed-in',
      models: [{ id: 'vela/claude-haiku-5.5', label: 'Claude Haiku 5.5', source: 'cli', default: true }],
    }],
    runnableAgentIds: [PILOT_AGENT_ID],
  };
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, {
    runtimes: [cloudRuntime],
    selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
  });
  await flush();

  expect(onSend).not.toHaveBeenCalled();
  expect(container!.textContent).toContain('Old prompt from yesterday');
});

it('leaves a redirect draft untouched on a different route', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
    text: 'Route-specific prompt', example: false, gameTemplate: null,
    modeId: 'game', returnTo: '/studios/game', savedAt: Date.now(),
  }));
  history.replaceState(null, '', '/agent');
  try {
    cloudState.guest = false;
    const { onSend } = render();
    await flush();
    expect(sessionStorage.getItem(DRAFT_KEY)).not.toBeNull();
    expect(container!.textContent).not.toContain('Route-specific prompt');
    expect(onSend).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, '', '/');
  }
});

function spyOnComposerClicks() {
  const spy = vi.spyOn(trackingV2, 'trackV2ElementClicked');
  onTestFinished(() => spy.mockRestore());
  return spy;
}

it('keeps Game starter clicks in the Game context without a Motion trace', async () => {
  const trackV2ElementClicked = spyOnComposerClicks();
  render();
  await flush();
  const editor = container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  await act(async () => {
    editor.focus();
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  });
  const click = trackV2ElementClicked.mock.calls.find(([props]) => props.element === 'starter_prompt');
  expect(click?.[1]?.studio).toBe('game');
  expect(click?.[1]?.traceId).toBeUndefined();
});

it.each([false, true])('tracks Motion starter interactions with the selected trace only on visible routes (suppressed=%s)', async suppressed => {
  const trackV2ElementClicked = spyOnComposerClicks();
  const events = captureGuestEvents();
  render(undefined, undefined, { mode: 'motion', suppressed });
  await flush();
  await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-motion-tab')!.click());
  const editor = container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  await act(async () => {
    editor.focus();
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  });
  expect(editor.textContent?.trim()).toBeTruthy();
  await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-inspire-btn')!.click());
  const clicks = trackV2ElementClicked.mock.calls.filter(([props]) => ['scene_select', 'starter_prompt', 'random_inspiration'].includes(props.element));
  const packets = (await events()).filter(packet => packet.event_name === 'element_clicked');
  if (suppressed) {
    expect(packets).toEqual([]);
    expect(clicks).toEqual([]);
    return;
  }
  expect(clicks.map(([props]) => props.element)).toEqual(['scene_select', 'starter_prompt', 'random_inspiration']);
  const traceId = clicks[0][1]?.traceId;
  expect(traceId).toBeTruthy();
  for (const [, ctx] of clicks) expect(ctx).toMatchObject({ studio: 'motion', workType: 'motion', traceId });
  expect(packets).toMatchObject(['scene_select', 'starter_prompt', 'random_inspiration'].map(element => ({
    studio: 'motion', work_type: 'motion', trace_id: traceId, properties: { element },
  })));
});

it.each([
  ['button', 'send_button', 'popup'],
  ['Enter', 'send_enter', 'popup'],
  ['button', 'send_button', 'redirect'],
  ['Enter', 'send_enter', 'redirect'],
] as const)('reports one Motion guest send on %s (%s) and keeps the prompt after %s sign-in', async (action, element, flow) => {
  const requests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
  try {
    document.head.insertAdjacentHTML('beforeend', '<meta name="openmotion-auth" data-embedded-auth="1">');
    const prompt = '让耳机缓缓旋转，柔光扫过金属外壳。';
    const events = captureGuestComposerEvents();
    const trackV2ElementClicked = spyOnComposerClicks();
    const guest = render(prompt, undefined, { mode: 'motion', key: 1 });
    await flush();
    const launch = () => container!.querySelectorAll<HTMLButtonElement>('.om-sa-motion-tab')[1];
    await act(async () => launch().click());
    const traceId = trackV2ElementClicked.mock.calls.find(([p]) => p.element === 'scene_select')?.[1]?.traceId;
    expect(traceId).toMatch(/^[a-f0-9-]{36}$/);
    expect(trackV2ElementClicked).toHaveBeenCalledWith(
      expect.objectContaining({ element: 'scene_select', option_value: 'launch' }),
      expect.objectContaining({ traceId }),
    );
    await submitGuestPrompt(action);
    expect(guest.onSend).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ mode: 'guest', preferPopup: true });
    expect(await events()).toMatchObject([
      { event_name: 'element_viewed', properties: { element: 'motion_scene_tabs' } },
      { event_name: 'element_viewed', properties: { element: 'motion_media_add' } },
      starterView,
      { event_name: 'element_clicked', trace_id: traceId, properties: { element: 'scene_select', option_value: 'launch' } },
      { event_name: 'element_viewed', trace_id: traceId, properties: { element: 'motion_media_add' } },
      { event_name: 'element_clicked', studio: 'motion', properties: { element, option_value: 'unknown' } },
      {
        event_name: 'element_clicked',
        properties: { element: 'open_sign_in_modal', hook_id: 'onboarding_signin', entry_id: requests[0].entryId },
      },
    ]);
    if (flow === 'redirect') {
      requests[0].onBeforeAuthRedirect?.();
      expect(JSON.parse(readStorage('session', DRAFT_KEY)!)).toMatchObject({ text: prompt, modeId: 'motion', motionSelection: { category: 'launch', traceId } });
    }

    cloudState.guest = false;
    const signedIn = render(undefined, undefined, { mode: 'motion', key: flow === 'redirect' ? 2 : 1 });
    await flush();
    expect(launch().getAttribute('aria-pressed')).toBe('true');
    expect(trackV2ElementClicked).not.toHaveBeenCalledWith(
      expect.objectContaining({ element: 'motion_submit' }), expect.anything(),
    );
    expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toBe(prompt);
    expect(readStorage('session', DRAFT_KEY)).toBeNull();
    expect(signedIn.onSend).not.toHaveBeenCalled();
    const sends = (await events()).filter(({ properties }) =>
      properties.element === 'send_button' || properties.element === 'send_enter');
    expect(sends).toHaveLength(1);
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-inspire-btn')!.click());
    expect(trackV2ElementClicked.mock.calls.map(([p]) => p.element)).toEqual([
      'scene_select', element, 'open_sign_in_modal', 'random_inspiration',
    ]);
    expect(trackV2ElementClicked.mock.lastCall?.[1]?.traceId).toBe(traceId);
  } finally {
    unsubscribe();
  }
});

const motionOptions = { mode: 'motion' as const, runtimes: [readyRuntime], draftOwner: 'cloud:1' };
const launchTab = () => container!.querySelectorAll<HTMLButtonElement>('.om-sa-motion-tab')[1];

async function selectLaunch(events: ReturnType<typeof captureGuestEvents>) {
  await flush();
  await act(async () => launchTab().click());
  const traceId = (await events()).find(p => p.properties.element === 'scene_select')?.trace_id;
  expect(traceId).toBeTruthy();
  return traceId;
}

it.each([false, true])('keeps the Motion selection on retry after a delayed rejection (guest recovery: %s)', async guest => {
  const events = captureGuestEvents();
  const prompt = 'Animate the product.';
  cloudState.guest = guest;
  let stream = render(prompt, undefined, motionOptions);
  const traceId = await selectLaunch(events);
  if (guest) {
    await submitGuestPrompt('button');
    cloudState.guest = false;
    stream = render(undefined, undefined, motionOptions);
    await flush();
  }
  const pending = Promise.withResolvers<boolean>();
  stream.onSend.mockReturnValueOnce(pending.promise);
  await submitGuestPrompt('button');
  expect(stream.onSend).toHaveBeenCalledOnce();
  expect(editor().textContent).toBe('');
  await act(async () => pending.resolve(false));
  expect(editor().textContent).toBe(prompt);
  await submitGuestPrompt('button');
  expect(stream.onSend).toHaveBeenCalledTimes(2);
  const submits = (await events()).filter(p => p.properties.element === 'motion_submit');
  expect(submits.map(p => [p.properties.option_value, p.trace_id])).toEqual([['launch', traceId], ['launch', traceId]]);
  expect(submits[1].event_id).not.toBe(submits[0].event_id);
});

it('starts a fresh Motion selection when switching accounts in the same composer', async () => {
  cloudState.guest = false;
  const events = captureGuestEvents();
  render('First account', undefined, { ...motionOptions, key: 1 });
  const traceId = await selectLaunch(events);
  const { onSend } = render(undefined, undefined, { ...motionOptions, key: 1, draftOwner: 'cloud:2' });
  await flush();
  expect(editor().textContent).toBe('');
  await typeInComposer(editor(), 'Second account');
  await submitGuestPrompt('button');
  expect(onSend).toHaveBeenCalledOnce();
  const submit = (await events()).find(p => p.properties.element === 'motion_submit');
  expect(submit?.trace_id).toBeTruthy();
  expect(submit?.trace_id).not.toBe(traceId);
  expect(submit?.properties.option_value).toBe('none');
});

it.each(['owner', 'text'])('ignores a delayed Motion rejection after the draft %s changes', async change => {
  captureGuestEvents();
  cloudState.guest = false;
  const { onSend } = render('First account', undefined, { ...motionOptions, key: 1 });
  await flush();
  await act(async () => launchTab().click());
  const pending = Promise.withResolvers<boolean>();
  onSend.mockReturnValueOnce(pending.promise);
  await submitGuestPrompt('button');
  expect(onSend).toHaveBeenCalledOnce();
  if (change === 'owner') render(undefined, undefined, { ...motionOptions, key: 1, draftOwner: 'cloud:2' });
  else await typeInComposer(editor(), 'New draft');
  await act(async () => pending.resolve(false));
  expect(editor().textContent).toBe(change === 'owner' ? '' : 'New draft');
  expect(container!.querySelector('.om-sa-motion-tab[aria-pressed="true"]')).toBeNull();
});

it('restores only the Motion selection after a local image redirect without sending an empty prompt', async () => {
  const events = captureGuestEvents();
  const requests: EntitlementModalRequest[] = [];
  onTestFinished(subscribeEntitlementModal(request => requests.push(request)));
  render(undefined, undefined, { mode: 'motion' });
  const traceId = await selectLaunch(events);
  const input = container!.querySelector<HTMLInputElement>('.om-sa-motion-media input')!;
  Object.defineProperty(input, 'files', { value: [new File(['image'], 'private.png', { type: 'image/png' })] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(container!.querySelector('.om-sa-motion-media-thumb')).toBeTruthy();
  await submitGuestPrompt('button');
  requests[0].onBeforeAuthRedirect?.();
  prepareRedirect(requests[0].entryId!);
  hidePage();
  const raw = readStorage('session', DRAFT_KEY);
  expect(raw).toBeTruthy();
  expect(raw).not.toContain('private.png');
  const saved = JSON.parse(raw!);
  expect(saved.motionSelection).toEqual({ category: 'launch', traceId });
  expect(saved.idempotencyKey).toBe(requests[0].entryId);
  expect(saved.attachments).toBeUndefined();
  expect(saved.modeOptions).toBeUndefined();
  expect(saved.autoSend).not.toBe(true);
  act(() => root!.render(null));
  await completeRedirect();
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, motionOptions);
  await flush();
  expect(launchTab().getAttribute('aria-pressed')).toBe('true');
  expect(container!.querySelector('.om-sa-motion-media-thumb')).toBeNull();
  expect(onSend).not.toHaveBeenCalled();
  await typeInComposer(editor(), 'Animate a new photo.');
  expect(onSend).not.toHaveBeenCalled();
  await submitGuestPrompt('button');
  expect(onSend).toHaveBeenCalledOnce();
  expect((await events()).filter(p => p.properties.element === 'motion_submit')).toMatchObject([
    { trace_id: traceId, properties: { option_value: 'launch' } },
  ]);
});

it('opens media sign-in in place and immediately persists the template model so refresh or redirect keeps it', async () => {
  const modalRequests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(request => modalRequests.push(request));
  try {
    const { onSend } = render(undefined, undefined, { mode: 'image' });
    await flush();
    const templateCard = container!.querySelector<HTMLButtonElement>('button[aria-label="Use this prompt: Paint an anime character"]')!;
    await act(async () => templateCard.click());
    await act(async () => sendButton()!.click());

    expect(onSend).not.toHaveBeenCalled();
    expect(startAccountLogin).not.toHaveBeenCalled();
    expect(modalRequests[0]).toMatchObject({ mode: 'guest', hookId: 'studio_generate', preferPopup: true });
    expect(JSON.parse(readStorage('session', DRAFT_KEY)!)).toMatchObject({
      text: expect.stringContaining('a young witch'),
      modeId: 'design',
      modeOptions: { designFormat: 'image', imageModelId: 'gpt-image-2.6-flare' },
      autoSend: true,
    });
    modalRequests[0].onBeforeAuthRedirect?.();
    expect(JSON.parse(readStorage('session', DRAFT_KEY)!)).toMatchObject({
      text: expect.stringContaining('a young witch'),
      modeId: 'design',
      modeOptions: { designFormat: 'image', imageModelId: 'gpt-image-2.6-flare' },
      autoSend: true,
    });
  } finally {
    unsubscribe();
  }
});

it.each(['same', 'account', 'workspace', 'expired', 'failed', 'cancelled', 'late callback', 'redirect', 'return', 'manual', 'scope', 'replace', 'clear'])(
  'pins guest auto-send to the first confirmed login (%s)', async scenario => {
    const ready = {
      key: 91, runtimes: [readyRuntime],
      selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' },
    };
    const publish = (userId: string, workspaceId = 'shared') => {
      cloudState.guest = !userId;
      bindChatAccount(userId ? { state: 'signed-in', userId, activeWorkspace: { id: workspaceId } } as Parameters<typeof bindChatAccount>[0] : null);
      setPrivateSwrIdentity(userId ? { userId, workspaceId } : null);
    };
    const requests: EntitlementModalRequest[] = [];
    const unsubscribe = scenario === 'failed' ? () => {} : subscribeEntitlementModal(req => requests.push(req));
    setCachedCloudDisklessMode(true);
    try {
      publish(scenario === 'expired' ? 'original' : '');
      const scoped = (key = 91) => ({ key, scope: getPrivateAccountLeaveEpoch() });
      const editor = () => container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
      render('Only this login', undefined, { ...ready, ...scoped() });
      await flush();
      if (scenario === 'expired') {
        publish('');
        render(undefined, undefined, { ...ready, ...scoped() });
      }
      if (scenario === 'failed') startAccountLogin.mockRejectedValueOnce(new Error('offline'));
      await act(async () => { sendButton()!.click(); });
      await flush();
      if (scenario === 'cancelled') await act(async () => { requests[0].onAuthCancel?.(); });
      if (scenario === 'redirect') requests[0].onBeforeAuthRedirect?.();
      if (scenario === 'expired') expect(readStorage('session', DRAFT_KEY)).toBeNull();
      publish('first');
      if (scenario === 'redirect') {
        render(undefined, undefined, scoped(92));
        await flush();
        publish('second');
        const after = render(undefined, undefined, { ...ready, ...scoped(92) });
        await flush();
        expect(after.onSend).not.toHaveBeenCalled();
        expect(editor().textContent).toBe('');
        return;
      }
      if (scenario === 'failed') {
        const after = render(undefined, undefined, { ...ready, ...scoped() });
        await flush();
        expect(after.onSend).not.toHaveBeenCalled();
        expect(container!.textContent).toContain('Only this login');
        return;
      }
      if (scenario === 'late callback') publish('second');
      render(undefined, undefined, scoped());
      await act(async () => { await requests[0].onAuthSuccess?.(); });
      if (['account', 'return', 'manual'].includes(scenario)) publish('second');
      if (scenario === 'workspace') publish('first', 'other');
      const scope = scoped();
      if (scenario === 'scope') scope.scope++;
      if (['return', 'manual', 'scope', 'replace', 'clear'].includes(scenario)) {
        const replaced = scenario === 'replace';
        render(replaced ? 'Replacement' : undefined, undefined, scope);
        await flush();
        if (scenario === 'clear') await typeInComposer(editor(), '', { clear: true });
        if (!replaced) expect(editor().textContent).toBe('');
        if (scenario === 'return') {
          publish('first');
          render(undefined, undefined, scoped());
        }
        const after = render(undefined, undefined, { ...ready, ...(scenario === 'return' ? scoped() : scope) });
        if (!replaced) await typeInComposer(editor(), 'New private text');
        await flush();
        expect(after.onSend).not.toHaveBeenCalled();
        if (scenario === 'manual') {
          await act(async () => { sendButton()!.click(); });
          expect(after.onSend).toHaveBeenCalledTimes(1);
          const [text, meta] = after.onSend.mock.calls[0];
          expect(text).toBe('New private text');
          const route = draftRoute(null, 'game');
          publish('first');
          holdRejectedDraft(route, { text, submission: meta?.submission });
          publish('first');
          expect.soft(takeRejectedDraft(route)).toBeUndefined();
          expect(meta?.submission?.binding.owner).toEqual({ user: 'second', workspace: 'shared' });
          publish('second');
          expect(takeRejectedDraft(route)?.text).toBe(text);
          expect(takeRejectedDraft(route)).toBeUndefined();
        }
        return;
      }
      const after = render(undefined, undefined, { ...ready, ...scoped() });
      await act(async () => { await requests[0].onAuthSuccess?.(); });
      await flush();
      if (scenario === 'same') {
        expect(after.onSend).toHaveBeenCalledTimes(1);
        expect(after.onSend).toHaveBeenCalledWith('Only this login', expect.objectContaining({
          submission: expect.objectContaining({ binding: { owner: { user: 'first', workspace: 'shared' } } }),
        }));
      } else {
        expect(after.onSend).not.toHaveBeenCalled();
        if (scenario === 'cancelled') expect(editor().textContent).toContain('Only this login');
        else expect(editor().textContent).toBe('');
      }
    } finally {
      unsubscribe();
      publish('');
      setCachedCloudDisklessMode(null);
    }
  },
);
it.each(['text', 'mode', 'attachment', 'template', 'unchanged'])('checks %s while waiting for an Agent runtime after in-place login', async change => {
  const requests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
  try {
    render('Send this', undefined, { key: 94 });
    await act(async () => sendButton()!.click());
    cloudState.guest = false;
    setPrivateSwrIdentity({ userId: 'A', workspaceId: 'team' });
    render(undefined, undefined, { key: 94 });
    await act(async () => requests[0].onAuthSuccess?.());
    if (change === 'text') {
      render('Private edit', undefined, { key: 94 });
      expect(container!.textContent).toContain('Private edit');
    }
    if (change === 'mode') render(undefined, undefined, { key: 94, mode: 'motion' });
    if (change === 'attachment') render(undefined, undefined, { key: 94, attachments: [{ id: 'added', title: 'Extra', kind: 'asset' }] });
    if (change === 'template') render(undefined, template('new', 'Changed'), { key: 94 });
    const { onSend } = render(undefined, undefined, { key: 94, runtimes: [readyRuntime] });
    await flush();
    if (change === 'unchanged') expect(onSend).toHaveBeenCalledOnce();
    else expect(onSend).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

it.each(['during lookup', 'once', 'three times', 'after placeholder', 'after user change'])('uploads the original three files only on Retry after the account refreshes %s', async refresh => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  resetAccountSummaryCacheForTest();
  cloudState.guest = false;
  setCachedCloudDisklessMode(true);
  onTestFinished(() => {
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  });
  const files = ['one', 'two', 'three'].map(name => new File([name], name));
  const uploads: RequestInit[] = [];
  const bind = (userId = 'first') => bindChatAccount({
    state: 'signed-in', userId, activeWorkspace: { id: 'shared' },
  } as Parameters<typeof bindChatAccount>[0]);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (String(url).includes('/account/summary')) {
      if (refresh === 'during lookup') bind();
      throw new TypeError('Offline');
    }
    if (!String(url).endsWith('/super-agent/uploads')) return Response.json({ items: [] });
    uploads.push(init);
    const title = new Headers(init.headers).get('x-file-name');
    return Response.json({ attachment: { kind: 'file', title, id: title } });
  });
  const hydrate = refresh.startsWith('after');
  const redraw = () => render(undefined, undefined, { key: 94, scope: getPrivateAccountLeaveEpoch() });
  if (hydrate) {
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'default' });
    redraw();
  } else render();
  await flush();
  const input = container!.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
  Object.defineProperty(input, 'files', { value: files });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(container!.querySelectorAll('.om-sa-upload-status-item-retry')).toHaveLength(3);
  if (hydrate) {
    const userId = refresh === 'after user change' ? 'second' : 'first';
    setPrivateSwrIdentity({ userId, workspaceId: 'shared' });
    bind(userId);
    redraw();
    expect(uploads).toHaveLength(0);
    if (userId === 'second') {
      expect(container!.querySelector('.om-sa-upload-status')).toBeNull();
      return;
    }
    expect(container!.querySelectorAll('.om-sa-upload-status-item-retry')).toHaveLength(3);
  } else if (refresh !== 'during lookup') await act(async () => bind());
  if (refresh === 'three times') {
    await act(async () => bind());
    await act(async () => bind());
  }
  expect(uploads).toHaveLength(0);
  await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-upload-status-retry')!.click());
  expect(uploads).toHaveLength(3);
  uploads.forEach(({ body, headers }, index) => {
    expect(body).toBe(files[index]);
    expect(new Headers(headers).get('x-studio-draft-user-id')).toBe('first');
    expect(new Headers(headers).get('x-studio-draft-workspace-id')).toBe('shared');
  });
  expect(container!.querySelector('.om-sa-upload-status')).toBeNull();
});

it.each(['remove', 'replace', 'same metadata', 'add', 'redirect', 'unchanged'])(
  'requires the original local Motion selection for guest auto-send (%s)', async change => {
    const requests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
    const uploaded: string[] = [];
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:local');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).endsWith('/super-agent/uploads')) return Response.json({ games: [], items: [] });
      const headers = new Headers(init?.headers);
      const title = headers.get('x-file-name')!;
      uploaded.push(title);
      expect(headers.get('x-studio-draft-user-id')).toBe(loginScope.userId);
      expect(headers.get('x-studio-draft-workspace-id')).toBe(loginScope.workspaceId);
      return Response.json({ attachment: { kind: 'file', title, id: title, mimeType: 'image/png', previewUrl: '/' + title } });
    }));
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');
    try {
      const options = { key: 98, mode: 'motion' as const, scope: getPrivateAccountLeaveEpoch() };
      const prompt = 'Animate this photo';
      const guest = render(prompt, undefined, options);
      await flush();
      const picker = container!.querySelector('.om-sa-motion-media')!;
      const input = picker.querySelector('input')!;
      const choose = (name: string, content: string) => {
        const file = new File([content], name, { type: 'image/png', lastModified: 123 });
        Object.defineProperty(input, 'files', { configurable: true, value: [file] });
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const thumb = () => picker.querySelector<HTMLButtonElement>('.om-sa-motion-media-thumb');
      const remove = () => picker.querySelector<HTMLButtonElement>('[aria-label="Remove first.png"]')!.click();
      await act(async () => choose('first.png', 'one'));
      expect(thumb()).toBeTruthy();
      await act(async () => sendButton()!.click());
      expect(requests).toHaveLength(1);
      if (change === 'replace' || change === 'same metadata') {
        await act(async () => thumb()!.click());
        // Both edits can commit together. Even identical file metadata does not identify the selected bytes.
        await act(async () => {
          remove();
          choose(change === 'replace' ? 'second.png' : 'first.png', 'two');
        });
        expect(picker.querySelectorAll('.om-sa-motion-media-thumb')).toHaveLength(1);
      }
      if (change === 'add') {
        await act(async () => choose('second.png', 'two'));
        expect(picker.querySelectorAll('.om-sa-motion-media-thumb')).toHaveLength(2);
      }
      expect(uploaded).toEqual([]);
      expect(guest.onSend).not.toHaveBeenCalled();
      if (change === 'redirect') {
        requests[0].onBeforeAuthRedirect?.();
        prepareRedirect(requests[0].entryId!);
        act(() => root!.unmount());
        root = createRoot(container!);
        await completeRedirect();
        options.key++;
      }
      cloudState.guest = false;
      bindChatAccount({ state: 'signed-in', userId: loginScope.userId, activeWorkspace: { id: loginScope.workspaceId } } as Parameters<typeof bindChatAccount>[0]);
      act(() => {
        setCloudAuthHint('authenticated');
        setPrivateSwrIdentity(loginScope);
      });
      const waiting = render(undefined, undefined, options);
      await flush();
      if (change !== 'redirect') await act(async () => requests[0].onAuthSuccess?.());
      if (change === 'remove') {
        await act(async () => thumb()!.click());
        await act(async () => remove());
        expect(thumb()).toBeNull();
      }
      expect(waiting.onSend).not.toHaveBeenCalled();
      expect(container!.querySelector('.om-sa-composer-editor')?.textContent).toBe(prompt);
      const { onSend } = render(undefined, undefined, { ...options, runtimes: [readyRuntime] });
      if (change !== 'redirect') await act(async () => requests[0].onAuthSuccess?.());
      await flush();
      if (change === 'unchanged') {
        expect(uploaded).toEqual(['first.png']);
        expect(onSend).toHaveBeenCalledOnce();
        expect(onSend).toHaveBeenCalledWith(prompt, expect.objectContaining({
          overrideAttachments: [expect.objectContaining({ title: 'first.png' })],
          submission: expect.objectContaining({ binding: { owner: { user: loginScope.userId, workspace: loginScope.workspaceId } } }),
        }));
      } else {
        expect(uploaded).toEqual([]);
        expect(onSend).not.toHaveBeenCalled();
        if (change === 'same metadata' || change === 'remove') {
          await act(async () => sendButton()!.click());
          await flush();
          expect(onSend).toHaveBeenCalledOnce();
          expect(uploaded).toEqual(change === 'remove' ? [] : ['first.png']);
        }
      }
    } finally {
      unsubscribe();
      bindChatAccount(null);
      act(() => {
        setCloudAuthHint(null);
        setCachedCloudDisklessMode(null);
      });
      createUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  },
);

const cloudSend = {
  runtimes: [readyRuntime],
  selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' } satisfies AgentSelection,
};

it.each(['confirmed', 'saved ID', 'insufficient balance', 'dismissed', 'edited', 'workspace', 'account', 'reload', 'attached', 'lost attachment', 'blocked attachment', 'catalog attachment'])(
  'resumes the original Agent send only after a confirmed popup (%s)', async outcome => {
    const popup = await import('../utils/hostedPopup');
    const api = vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue('https://accounts.example.test');
    const requests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
    const attachments: SuperAgentResourceAttachment[] = [{ id: 'asset', title: 'Image', kind: 'asset' }];
    if (outcome === 'catalog attachment') attachments.splice(0, 1, catalogKit);
    const settings = await import('../motion/AccountSettings');
    const gates = await import('../motion/monetization/monetizationGateBus');
    using balance = vi.spyOn(gates, 'openBalanceGate').mockImplementation(() => {});
    using _summary = vi.spyOn(settings, 'useAccountSummary').mockReturnValue({
      account: { state: 'signed-in', userId: 'user', activeWorkspace: { id: 'ws' }, hasBalance: outcome !== 'insufficient balance' },
    } as ReturnType<typeof settings.useAccountSummary>);
    try {
      setCachedCloudDisklessMode(true);
      bindChatAccount(null);
      const attachment = outcome.includes('attach');
      render('A small garden', undefined, {
        key: 90, mode: null, attachments: attachment ? attachments : [],
        requestId: outcome === 'saved ID' ? 'original-id' : undefined,
      });
      await flush();
      await act(async () => sendButton()!.click());
      const request = requests[0];
      expect(request.resumeNotice).toBe('message');
      if (outcome === 'blocked attachment' || outcome === 'catalog attachment') {
        // The saved draft carries catalog attachments through a full-page login.
        expect(request.canRedirect?.()).toBe(outcome === 'catalog attachment');
        expect(container!.textContent).toContain('A small garden');
        return;
      }
      if (outcome === 'dismissed') request.onAuthCancel?.();
      if (outcome === 'edited') render('Another prompt', undefined, { key: 90, mode: null });
      await act(async () => {
        bindChatAccount({ state: 'signed-in', userId: 'user', activeWorkspace: { id: 'ws' } } as Parameters<typeof bindChatAccount>[0]);
        setPrivateSwrIdentity({ userId: 'user', workspaceId: 'ws' });
        await request.onAuthSuccess?.();
        await request.onAuthSuccess?.();
        if (outcome === 'workspace') setPrivateSwrIdentity({ userId: 'user', workspaceId: 'another' });
        if (outcome === 'account') setPrivateSwrIdentity({ userId: 'other', workspaceId: 'ws' });
      });
      cloudState.guest = false;
      const options = {
        key: outcome === 'reload' ? 91 : 90, mode: null, attachments: outcome === 'attached' ? attachments : [],
        ...cloudSend,
      };
      const { onSend } = render(undefined, undefined, options);
      if (outcome === 'saved ID') {
        onSend.mockResolvedValueOnce(false);
        await flush();
        expect(onSend).toHaveBeenCalledOnce();
        await act(async () => sendButton()!.click());
        expect(onSend.mock.calls.map(([, options]) => options?.requestId)).toEqual(['original-id', 'original-id']);
        return;
      }
      await flush();
      expect(onSend).toHaveBeenCalledTimes(outcome === 'confirmed' || outcome === 'attached' ? 1 : 0);
      expect(balance).toHaveBeenCalledTimes(outcome === 'insufficient balance' ? 1 : 0);
      if (outcome === 'attached') expect(onSend).toHaveBeenCalledWith('A small garden', expect.objectContaining({
        overrideAttachments: [expect.objectContaining({ id: 'asset' })],
      }));
      if (outcome === 'confirmed') expect(onSend).toHaveBeenCalledWith('A small garden', expect.objectContaining({ requestId: request.entryId, submission: expect.objectContaining({ binding: { owner: { user: 'user', workspace: 'ws' } }, canDispatch: expect.any(Function) }) }));
      const next = render(undefined, undefined, options);
      await flush();
      expect(next.onSend).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      api.mockRestore();
      bindChatAccount(null);
      setCachedCloudDisklessMode(null);
      setPrivateSwrIdentity(null);
    }
  },
);

const editorText = () => container!.querySelector('.om-sa-composer-editor')?.textContent ?? '';
const leavePage = () => { document.body.dispatchEvent(new PageTransitionEvent('pagehide', { bubbles: true })); };
const reload = () => {
  act(() => { root!.unmount(); });
  root = createRoot(container!);
};
it('keeps the prompt when a guest refreshes repeatedly behind the sign-in dialog', async () => {
  const requests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
  try {
    render('Keep this prompt after a refresh');
    await flush();
    await act(async () => { sendButton()!.click(); });
    expect(requests).toHaveLength(1);

    // No pagehide here: a crashed tab still has the copy saved when the dialog opened.
    reload();
    const first = render();
    await flush();
    expect(editorText()).toContain('Keep this prompt after a refresh');
    expect(first.onSend).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);

    leavePage();
    reload();
    const second = render();
    await flush();
    expect(editorText()).toContain('Keep this prompt after a refresh');
    expect(second.onSend).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

it('restores but never sends when sign-in finishes while the page reloads', async () => {
  render('Review me after signing in');
  await flush();
  leavePage();
  reload();
  cloudState.guest = false;
  const { onSend } = render(undefined, undefined, cloudSend);
  await flush();
  expect(editorText()).toContain('Review me after signing in');
  expect(onSend).not.toHaveBeenCalled();
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
});

it('drops a refresh draft after an account sign-out', async () => {
  render('Text from the previous visitor');
  await flush();
  leavePage();
  expect(readStorage('session', DRAFT_KEY)).not.toBeNull();
  reload();
  writeStorage('local', 'om:studio-logout-revision', 'signed-out');
  render();
  await flush();
  expect(editorText()).not.toContain('previous visitor');
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
});

it('does not back up text still on screen after an account signs out', async () => {
  render('Typed while signed in');
  await flush();
  writeStorage('local', 'om:studio-logout-revision', 'signed-out-in-place');
  leavePage();
  expect(readStorage('session', DRAFT_KEY)).toBeNull();
});

it('does not replace a sign-in draft when the page unloads', async () => {
  render('A later edit');
  await flush();
  const pending = JSON.stringify({ composer: 'agent', modeId: 'game', text: 'Sent with sign-in', autoSend: true, idempotencyKey: 'pending', returnTo: '/' });
  writeStorage('session', DRAFT_KEY, pending);
  leavePage();
  expect(readStorage('session', DRAFT_KEY)).toBe(pending);
});
it.each([
  ['/agent', null], ['/studios/game', 'game'], ['/agent?mode=motion', 'motion'],
] as const)('keeps the still-mounted %s composer out of Design on pagehide', async (path, mode) => {
  history.replaceState(null, '', path);
  try {
    render('Main composer only', undefined, { mode });
    await flush();
    history.replaceState(null, '', '/design');
    hidePage();
    expect(consumeGuestDraft('design')).toBeNull();
    expect(JSON.parse(readStorage('session', DRAFT_KEY)!)).toMatchObject({ text: 'Main composer only', composer: 'agent' });
  } finally {
    history.replaceState(null, '', '/');
  }
});
