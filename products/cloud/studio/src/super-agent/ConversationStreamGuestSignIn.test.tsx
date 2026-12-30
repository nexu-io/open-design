// @vitest-environment happy-dom
// OPEND-6277: a cloud guest has no runnable Agent, so the send button signs them in instead of sitting
// disabled with no explanation, and the prompt comes back after the sign-in page round trip.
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
import { getCanvasPlaceholderPrompts, getCanvasRandomInspirations, getHomePlaceholderPrompts, getStudioRandomInspirations } from './studioPromptStarters';
import { subscribeEntitlementModal, type EntitlementModalRequest } from '../motion/entitlementModalBus';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { completeRedirect, prepareRedirect, startRedirect } from '../../tests/guestLoginTestHarness';
import { consumeGuestDraft } from '../utils/guestDraftStore';
import { safeLocalStorage } from '../utils/safeStorage';
import { typeInComposer } from './motionComposer.test-utils';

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
  const onSend = vi.fn(async () => true);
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
          chat={null}
          draftOwner={overrides?.draftOwner}
          requestedMode={overrides?.mode === undefined ? 'game' : overrides.mode}
          requestedDesignModule={null}
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={overrides?.attachments ?? []}
          {...(promptText !== undefined ? { draftSeed: { id, text: promptText } } : {})}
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
          onError={vi.fn()}
        />
        </V2RouteContext.Provider>
      </I18nProvider>,
    );
  });
  return { onSend, onAttachmentsChange };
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

it('shows cloud models to a cloud guest while still triggering sign-in on send button click', async () => {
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
  try {
    const guest = render('Auto-send after in-place modal sign-in', undefined, {
      key: 7,
      runtimes: [cloudRuntime],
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
      runtimes: [cloudRuntime],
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

async function switchHomeMode(label: string) {
  const tab = Array.from(container!.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find(item => item.textContent?.includes(label));
  await act(async () => tab!.click());
  await flush();
}

it('hides quick start prompts on canvas and restores them when switching back to chat', async () => {
  render(undefined, undefined, { mode: null });
  await flush();
  const prompts = () => container!.querySelector('.om-sa-home .om-sa-prompt-starters');
  const placeholder = () => container!.querySelector('.om-sa-example-text')?.textContent;
  expect(prompts()).toBeTruthy();
  expect(placeholder()).toBe(getHomePlaceholderPrompts('en')[0]);
  await switchHomeMode('Create on canvas');
  expect(prompts()).toBeNull();
  expect(container!.querySelector('.om-sa-home-projects')).toBeTruthy();
  expect(placeholder()).toBe(getCanvasPlaceholderPrompts(key => key)[0]);
  await switchHomeMode('Generate in chat');
  expect(prompts()).toBeTruthy();
  expect(placeholder()).toBe(getHomePlaceholderPrompts('en')[0]);
});

it('rotates media examples, accepts Tab and shuffles only the active mode’s inspirations without sending', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ projects: [], assets: [] })));
  const trackV2ElementClicked = spyOnComposerClicks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    const { onSend } = render(undefined, undefined, { mode: null });
    await flush();
    await switchHomeMode('Create on canvas');
    const examples = getCanvasPlaceholderPrompts(key => key);
    const pool = getCanvasRandomInspirations(key => key);
    const editor = container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
    const shuffle = container!.querySelector<HTMLButtonElement>('.om-sa-inspire-btn')!;
    for (let i = 0; i < 3; i++) {
      if (i) await act(async () => { vi.advanceTimersByTime(5500); });
      expect(container!.querySelector('.om-sa-example-text')?.textContent).toBe(examples[i]);
    }
    await act(async () => {
      editor.focus();
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(editor.textContent).toBe(examples[2]);
    expect(trackV2ElementClicked).toHaveBeenCalledWith(expect.objectContaining({ option_value: 'canvas_placeholder_3' }), expect.anything());
    await act(async () => shuffle.click());
    const picked = editor.textContent!;
    expect(pool).toContain(picked);
    expect(trackV2ElementClicked).toHaveBeenCalledWith(expect.objectContaining({ option_value: 'canvas_inspiration_' + (pool.indexOf(picked) + 1) }), expect.anything());
    await act(async () => shuffle.click());
    expect(pool).toContain(editor.textContent);
    expect(editor.textContent).not.toBe(picked);
    await switchHomeMode('Generate in chat');
    await act(async () => shuffle.click());
    expect(getStudioRandomInspirations('default', 'en')).toContain(editor.textContent);
    expect(onSend).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('starts a general canvas without forcing a TV or Motion mode for a plain video request', async () => {
  cloudState.guest = false;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ projects: [], assets: [] })));
  const { onSend } = render('Generate a video', undefined, {
    mode: null, runtimes: [readyRuntime],
    selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'default', reasoning: 'default' },
  });
  await flush();
  const canvas = Array.from(container!.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find(tab => tab.textContent?.includes('Create on canvas'));
  expect(canvas).toBeTruthy();
  await act(async () => { canvas!.click(); });
  await flush();
  await act(async () => { sendButton()!.click(); });
  await flush();
  expect(onSend).toHaveBeenCalledWith('Generate a video', expect.objectContaining({ createCanvas: true }));
  expect(onSend).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ mode: expect.any(String) }));
});

it.each([null, 'game', 'design', 'motion'] as const)('keeps non-canvas submissions unchanged for %s', async mode => {
  cloudState.guest = false;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ projects: [], assets: [] })));
  const { onSend } = render('Generate a video', undefined, {
    mode, runtimes: [readyRuntime],
    selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'default', reasoning: 'default' },
  });
  await flush();
  await act(async () => { sendButton()!.click(); });
  await flush();
  expect(onSend).toHaveBeenCalled();
  expect(onSend).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ createCanvas: true }));
});
