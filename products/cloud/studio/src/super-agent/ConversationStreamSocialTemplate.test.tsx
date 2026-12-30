// @vitest-environment happy-dom
import { COMPOSER_FRAGMENT_MIME } from './composerInput';
import { seedHomeDraft } from './homeDraft.test-utils';
import { CreationSkillsContext, type CreationLibrary } from '../router/CreationSkillsContext';
import { act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { readStorage } from '../gameHostBoundary/storage';
import { completeRedirect, prepareRedirect, signedIn } from '../../tests/guestLoginTestHarness';
import { takeGuestLoginReturn, verifyGuestLoginReturn } from '../motion/guestAction';
import { consumeAuthCancelledFromUrl } from '../motion/authRecoveryStore';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { subscribeEntitlementModal, type EntitlementModalRequest } from '../motion/entitlementModalBus';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { PRIVATE_SCOPE_STORAGE_KEY } from '../motion/privateAccountStorage';
import { collectDirtyWorkspaceDrafts, confirmWorkspaceSwitchIfDirty, readRecoveredWorkspaceDraft } from '../../../shared/workspace-switch-guard';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { ConversationStream, preloadModeResourceShowcase } from './ConversationStream';
import { preloadConversationPromptEditor } from './DeferredPromptEditor';
import { typeInComposer } from './motionComposer.test-utils';
import { mergeSocialHandoffAttachments } from './socialTemplateComposer';

const cloudState = vi.hoisted(() => ({ guest: false }));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...(await importOriginal<typeof import('../utils/cloudRuntime')>()),
  useIsKnownCloudGuest: () => cloudState.guest,
}));

const uploadSuperAgentFile = vi.hoisted(() => vi.fn(async (file: File) => ({
  kind: 'file' as const,
  id: `uploaded:${file.name}`,
  title: file.name,
  filePath: `/uploads/${file.name}`,
  mimeType: file.type || 'image/png',
})));
vi.mock('./superAgentClient', async importOriginal => ({
  ...(await importOriginal<typeof import('./superAgentClient')>()),
  uploadSuperAgentFile,
}));

vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../motion/trackingV2', async importOriginal => ({
  ...(await importOriginal<typeof import('../motion/trackingV2')>()),
  trackV2ElementClicked: vi.fn(() => 'queued'),
}));

await Promise.all([preloadModeResourceShowcase(), preloadConversationPromptEditor()]);

const READY_RUNTIME: AgentRuntimeInfo = {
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

const SOCIAL_TEMPLATE: SuperAgentResourceAttachment = {
  kind: 'social-template',
  id: 'surprise-unboxing',
  title: 'Surprise Unboxing',
  subtitle: '9:16 · 10s',
  thumbnailUrl: 'https://r.open-design.ai/files/' + 'a'.repeat(64),
  uploadLabel: 'Upload photo',
};

const USER_PHOTO: SuperAgentResourceAttachment = {
  kind: 'asset',
  id: 'photo-1',
  title: 'pet.png',
  modality: 'image',
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let seedSeq = 1;

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  cloudState.guest = false;
  uploadSuperAgentFile.mockClear();
  setPrivateSwrIdentity(null);
  safeLocalStorage()?.clear();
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

function createHarness(
  initialAttachments: SuperAgentResourceAttachment[] = [],
  openLibrary: ((library: CreationLibrary) => void) | null = null,
  initialStudio: 'create' | 'design' | 'chat' = 'create',
  failFirstSend = false,
  instantHandoff?: () => Promise<boolean>,
) {
  const sends: Array<{ text: string; meta?: Record<string, unknown> }> = [];
  const onError = vi.fn();
  const onHasDraftChange = vi.fn();
  let setAttachmentsExternal: ((next: SuperAgentResourceAttachment[]) => void) | null = null;
  let setSeedExternal: ((seed: { id: number; text: string; preserveExistingText?: boolean } | null) => void) | null = null;
  let latestAttachments: SuperAgentResourceAttachment[] = initialAttachments;
  let rerenderKey = 0;
  let studio: 'create' | 'design' | 'chat' = initialStudio;
  let draftOwner = 'account-a';
  let draftAccountUserId: string | null | undefined;
  let populated = initialStudio === 'chat';
  const chatId = instantHandoff ? '__instant_starter_preview__' : 'new-chat';
  let scope = 0;

  function Harness({ renderTick }: { renderTick: number }) {
    void renderTick;
    const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>(initialAttachments);
    const [draftSeed, setDraftSeed] = useState<{ id: number; text: string; preserveExistingText?: boolean } | null>(null);
    latestAttachments = attachments;
    setAttachmentsExternal = setAttachments;
    setSeedExternal = setDraftSeed;

    return (
      <I18nProvider initialLocale="en">
        <CreationSkillsContext.Provider value={openLibrary}>
        <ConversationStream
          active
          chat={populated ? {
            id: chatId, title: 'Submitted preview', engine: 'codex', model: 'gpt-5', permissionMode: 'on-request',
            createdAt: 1000, updatedAt: 1001, state: instantHandoff ? 'idle' : 'waiting', artifacts: [], approvals: [],
            messages: [{ id: 'preview', role: 'user', text: 'Send once', createdAt: 1001 }],
          } : null}
          composerScopeKey={scope}
          draftOwner={draftOwner}
          draftAccountUserId={draftAccountUserId}
          onHasDraftChange={onHasDraftChange}
          draftStudio={studio === 'chat' ? null : studio}
          routedChatId={studio === 'chat' ? chatId : null}
          requestedMode={studio === 'design' ? 'design' : null}
          requestedDesignModule={null}
          loading={false}
          loadFailed={false}
          sending={false}
          sidebarOpen={false}
          viewerOpen={false}
          counts={null}
          attachments={attachments}
          draftSeed={draftSeed}
          agents={[]}
          runtimes={[READY_RUNTIME]}
          selection={{ runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'vela/claude-haiku-5.5', reasoning: 'default' }}
          permissionMode="auto"
          onRetryLoad={vi.fn()}
          onOpenSidebar={vi.fn()}
          onToggleViewer={vi.fn()}
          onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()}
          onChangePermissionMode={vi.fn()}
          onResolveInstantHandoff={instantHandoff ? () => ({ prompt: 'Customize' }) : undefined}
          onHandoffInstantStarter={instantHandoff}
          onSend={async (text, meta) => {
            sends.push({ text, meta: meta as Record<string, unknown> | undefined });
            return !failFirstSend || sends.length > 1;
          }}
          onStop={vi.fn()}
          onApprove={vi.fn()}
          onAttachmentsChange={setAttachments}
          onOpenArtifactId={vi.fn()}
          onOpenFilePath={vi.fn()}
          onOpenWebUrl={vi.fn()}
          onCopyText={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
          onError={onError}
        />
        </CreationSkillsContext.Provider>
      </I18nProvider>
    );
  }

  const renderNow = () => {
    act(() => { root!.render(<Harness renderTick={++rerenderKey} />); });
  };
  renderNow();

  return {
    sends,
    onError,
    onHasDraftChange,
    getAttachments: () => latestAttachments,
    rerender: renderNow,
    switchAccount(owner = 'account-b', userId?: string | null) {
      draftOwner = owner;
      draftAccountUserId = userId;
      renderNow();
    },
    showMessages() {
      populated = true;
      renderNow();
    },
    visit(next: typeof studio) {
      studio = next;
      if (next !== 'chat') populated = false;
      // A first send creates its own chat in the same composer scope.
      if (next !== 'chat') scope++;
      renderNow();
    },
    applySocialRemix: async (note = '') => {
      await act(async () => {
        const merged = mergeSocialHandoffAttachments(
          latestAttachments,
          [SOCIAL_TEMPLATE],
          true,
          item => `${item.kind}:${item.id}:${item.versionId ?? ''}`,
        );
        setAttachmentsExternal!(merged);
        setSeedExternal!({ id: seedSeq++, text: note, preserveExistingText: true });
      });
      await flush();
    },
  };
}

const editor = () => container!.querySelector<HTMLElement>('.om-sa-composer-editor')!;
const sendBtn = () => container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
const gameChip = () => container!.querySelector<HTMLElement>('.om-sa-game-remix-chip');
const uploadChip = () => container!.querySelector<HTMLButtonElement>('.om-sa-social-upload-chip');
const fileInput = () => container!.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;

async function pickHomeStarter(label: string) {
  const button = [...container!.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes(label));
  expect(button, `home starter "${label}"`).toBeTruthy();
  await act(async () => { button!.click(); });
  await flush();
}

it('replaces an untouched Apex Drift home starter when remixing a social template without a note', async () => {
  const harness = createHarness();
  await flush();

  await seedHomeDraft('Apex Drift 3D game');
  expect(gameChip()?.textContent).toBe('Apex Drift 3D game');
  expect(editor().textContent).toContain('3D drift racer');

  await harness.applySocialRemix('');
  expect(gameChip()).toBeNull();
  expect(editor().textContent).not.toContain('3D drift racer');
  expect(harness.getAttachments()).toEqual([SOCIAL_TEMPLATE]);

  await act(async () => { sendBtn().click(); });
  await flush();
  expect(harness.sends).toHaveLength(1);
  expect(harness.sends[0].text).not.toContain('3D drift racer');
  expect(harness.sends[0].meta?.overrideAttachments).toEqual([SOCIAL_TEMPLATE]);
});

it('switches both directions between Apex Drift and social templates while preserving user notes and photos', async () => {
  const harness = createHarness([USER_PHOTO]);
  await flush();

  await typeInComposer(editor(), 'Keep my cozy dog note.');
  await seedHomeDraft('Apex Drift 3D game');
  expect(gameChip()?.textContent).toBe('Apex Drift 3D game');
  expect(editor().textContent).toContain('Keep my cozy dog note.');
  expect(editor().textContent).toContain('3D drift racer');

  // Direction 1: Apex Drift -> Social template (strips Apex Drift brief, keeps note + photo).
  await harness.applySocialRemix('Add holiday snow');
  expect(gameChip()).toBeNull();
  expect(editor().textContent).not.toContain('3D drift racer');
  expect(editor().textContent).toContain('Keep my cozy dog note.');
  expect(editor().textContent).toContain('Add holiday snow');
  expect(harness.getAttachments().map(item => item.id)).toEqual(['photo-1', 'surprise-unboxing']);

  // Direction 2: Social template -> Apex Drift (drops social template, keeps photo + notes + game chip).
  await seedHomeDraft('Apex Drift 3D game');
  expect(gameChip()?.textContent).toBe('Apex Drift 3D game');
  expect(harness.getAttachments().map(item => item.id)).toEqual(['photo-1']);
  expect(editor().textContent).toContain('Keep my cozy dog note.');
  expect(editor().textContent).toContain('Add holiday snow');
  expect(editor().textContent).toContain('3D drift racer');
});

it('keeps social template and note across guest sign-in when clicking upload chip or picking a photo without auto-sending', async () => {
  cloudState.guest = true;
  const modalRequests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
  try {
    const harness = createHarness([SOCIAL_TEMPLATE]);
    await flush();
    await typeInComposer(editor(), 'Make the gift box golden');

    // Path A: Clicking the upload chip as a guest opens non-sending picker sign-in without posting to upload routes.
    expect(uploadChip()?.textContent).toContain('Upload photo');
    await act(async () => { uploadChip()!.click(); });
    await flush();
    expect(uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(harness.sends).toHaveLength(0);
    expect(modalRequests).toHaveLength(1);
    expect(modalRequests[0]).toMatchObject({ mode: 'guest', preferPopup: true });
    const saved = JSON.parse(readStorage('session', 'om:sa-guest-send-draft')!);
    expect(saved.autoSend).toBeUndefined();
    expect(saved.text).toBe('Make the gift box golden');
    expect(saved.templateAttachment).toEqual(SOCIAL_TEMPLATE);

    // Path B: Selecting a photo directly while guest stages it locally without calling uploadSuperAgentFile.
    const photoFile = new File(['pixels'], 'puppy.png', { type: 'image/png' });
    await act(async () => {
      Object.defineProperty(fileInput(), 'files', { value: [photoFile], configurable: true });
      fileInput().dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(harness.sends).toHaveLength(0);
    expect(modalRequests).toHaveLength(2);

    // Completing popup sign-in preserves template + note, attaches the staged photo, and does not start generation.
    cloudState.guest = false;
    await act(async () => {
      modalRequests[1].onAuthSuccess?.();
    });
    harness.rerender();
    await flush();

    expect(uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(harness.sends).toHaveLength(0);
    expect(editor().textContent).toContain('Make the gift box golden');
    expect(harness.getAttachments().map(item => item.id)).toEqual(['surprise-unboxing', 'uploaded:puppy.png']);
  } finally {
    unsubscribe();
  }
});

it('restores social template, upload chip, and note across full-page guest sign-in and attaches photo without sending', async () => {
  cloudState.guest = true;
  const modalRequests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
  try {
    createHarness([SOCIAL_TEMPLATE]);
    await flush();
    await typeInComposer(editor(), 'Snowy street vibe');

    await act(async () => { uploadChip()!.click(); });
    await flush();
    expect(uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(modalRequests).toHaveLength(1);
    await act(async () => { modalRequests[0].onBeforeAuthRedirect?.(); });

    // Simulate full-page reload returning signed in.
    act(() => { root!.unmount(); });
    root = createRoot(container!);
    cloudState.guest = false;
    const restored = createHarness([]);
    await flush();

    expect(restored.sends).toHaveLength(0);
    expect(editor().textContent).toContain('Snowy street vibe');
    expect(restored.getAttachments()).toEqual([SOCIAL_TEMPLATE]);
    expect(uploadChip()?.textContent).toContain('Upload photo');

    const photoFile = new File(['pixels'], 'cat.png', { type: 'image/png' });
    await act(async () => {
      Object.defineProperty(fileInput(), 'files', { value: [photoFile], configurable: true });
      fileInput().dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();

    expect(uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(restored.sends).toHaveLength(0);
    expect(restored.getAttachments().map(item => item.id)).toEqual(['surprise-unboxing', 'uploaded:cat.png']);
    expect(uploadChip()).toBeNull();
  } finally {
    unsubscribe();
  }
});

async function openSkillPreview(openLibrary: Mock<(library: CreationLibrary) => void>, item: SuperAgentResourceAttachment) {
  await pickHomeStarter('More skills');
  const library = openLibrary.mock.calls.at(-1)![0];
  const close = vi.fn();
  const setDetailOpen = vi.fn();
  const view = library.render(close, setDetailOpen) as ReactElement<{ onDetail: (item: SuperAgentResourceAttachment, card: HTMLElement) => void }>;
  await act(async () => view.props.onDetail(item, library.trigger));
  expect(close).not.toHaveBeenCalled();
  expect(setDetailOpen).toHaveBeenCalledWith(true);
  await flush();
}

it.each(['untouched', 'edited'])('restores the guest Create brief after refreshing an %s skill preview', async state => {
  cloudState.guest = true;
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  createHarness([], openLibrary);
  await flush();
  const brief = state === 'untouched' ? 'A' : '设计🎨'.repeat(1900);
  await typeInComposer(editor(), brief);
  await openSkillPreview(openLibrary, { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' });
  const preview = document.querySelector<HTMLElement>('.om-creation-skill-dialog .om-sa-composer-editor')!;
  if (state === 'edited') await typeInComposer(preview, 'Preview only');

  window.dispatchEvent(new PageTransitionEvent('pagehide'));
  const saved = JSON.parse(readStorage('session', 'om:sa-guest-send-draft')!);
  expect(saved.text).toBe(brief);
  expect(saved.attachments).toBeUndefined();
  expect(saved.autoSend).toBeUndefined();
  act(() => root!.unmount());
  root = createRoot(container!);
  const restored = createHarness();
  await flush();
  expect(editor().textContent).toBe(brief);
  expect(restored.getAttachments()).toEqual([]);
  expect(restored.sends).toHaveLength(0);
});

it.each([
  'cancel', 'cancel long brief', 'success', 'success long brief', 'cancel inline', 'success inline',
  'success workflow', 'interrupted', 'interrupted long brief',
])('separates Create and skill drafts across a sign-in redirect: %s', async result => {
  cloudState.guest = true;
  const originalPath = location.pathname + location.search + location.hash;
  history.replaceState(null, '', '/agent');
  const success = result.startsWith('success');
  const interrupted = result.startsWith('interrupted');
  const workflow = { kind: 'workflow', id: 'ad-campaign', title: 'Ad campaign' } as const;
  const design = { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' } as const;
  const inline = result.endsWith('inline') ? workflow : result.endsWith('workflow') ? design : null;
  const preview = result.endsWith('workflow') ? workflow : design;
  const brief = result.endsWith('long brief') ? '设计🎨'.repeat(3000) : 'My original brief';
  const previewText = result.endsWith('long brief') ? '预览🎞'.repeat(3000) : 'Preview only';
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const requests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
  try {
    const initial = createHarness([SOCIAL_TEMPLATE], openLibrary);
    await flush();
    await typeInComposer(editor(), brief);
    if (inline) {
      await pickHomeStarter('More skills');
      const library = openLibrary.mock.calls.at(-1)![0];
      const view = library.render(vi.fn(), vi.fn()) as ReactElement<{ onSelect: (item: SuperAgentResourceAttachment) => void }>;
      await act(async () => view.props.onSelect(inline));
      await flush();
      expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain(inline.title);
    }
    const originalText = editor().textContent;
    const originalAttachments = initial.getAttachments();
    expect(originalText).toContain(brief);
    expect(originalAttachments).toContainEqual(SOCIAL_TEMPLATE);
    await openSkillPreview(openLibrary, preview);
    const dialog = document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
    await typeInComposer(dialog.querySelector<HTMLElement>('.om-sa-composer-editor')!, previewText);
    await act(async () => dialog.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await flush();
    expect(requests).toHaveLength(1);
    await act(async () => { requests[0].onBeforeAuthRedirect?.(); });
    prepareRedirect(requests[0].entryId!);
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    expect(JSON.parse(readStorage('session', 'om:sa-guest-send-draft')!)).toMatchObject({
      text: previewText, autoSend: true, attachments: [preview],
    });
    act(() => root!.unmount());
    if (interrupted) {
      await completeRedirect({ slow: true });
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      takeGuestLoginReturn();
      await verifyGuestLoginReturn({ state: 'signed-in', userId: signedIn.userId, activeWorkspace: { id: signedIn.workspaceId } });
      cloudState.guest = false;
      const recovery = JSON.parse(readStorage('session', 'om:sa-guest-send-draft')!);
      expect(recovery.autoSend).toBeUndefined();
      expect(recovery.idempotencyKey).toBeUndefined();
      expect(recovery.attachments).toBeUndefined();
    } else if (success) {
      await completeRedirect();
      cloudState.guest = false;
    } else {
      history.replaceState(null, '', '/agent?auth_cancelled=1');
      expect(consumeAuthCancelledFromUrl()).toBe(true);
    }
    root = createRoot(container!);
    const restored = createHarness([], openLibrary);
    await flush();
    if (success) {
      expect(restored.sends).toHaveLength(1);
      expect(restored.sends[0].text).toContain(previewText);
      expect(restored.sends[0].text).not.toContain(brief);
      expect(restored.sends[0].meta?.overrideAttachments).toEqual([preview]);
      restored.visit('chat');
    } else {
      expect(restored.sends).toHaveLength(0);
      expect(editor().textContent).toBe(originalText);
      expect(restored.getAttachments()).toEqual(interrupted ? [] : originalAttachments);
      restored.visit('design');
    }
    await flush();
    restored.visit('create');
    await flush();
    expect(editor().textContent).toBe(originalText);
    expect(restored.getAttachments()).toEqual(interrupted ? [] : originalAttachments);
    expect(restored.sends).toHaveLength(success ? 1 : 0);
    if (!success) {
      for (const item of [workflow, preview]) {
        await openSkillPreview(openLibrary, item);
        const reopened = document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
        expect(reopened.querySelector('.om-sa-composer-editor')?.textContent).toBe(item === preview ? previewText : '');
        await act(async () => reopened.querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
        await flush();
        expect(editor().textContent).toBe(originalText);
        expect(restored.sends).toHaveLength(0);
      }
    }
    if (inline) {
      expect(editor().querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
      if (success) {
        await act(async () => sendBtn().click());
        await flush();
        expect(restored.sends[1].meta?.segments).toContainEqual(
          expect.objectContaining({ type: 'mention', kind: inline.kind, label: inline.title }),
        );
      }
    }
  } finally {
    unsubscribe();
    history.replaceState(null, '', originalPath);
  }
});

function guestPreviewSession(failFirstSend = false) {
  const originalPath = location.pathname + location.search + location.hash;
  history.replaceState(null, '', '/agent');
  cloudState.guest = true;
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const requests: EntitlementModalRequest[] = [];
  const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
  const item = { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' } as const;
  async function redirect(outcome: 'success' | 'cancel' | 'interrupted' | 'refresh', withSend = true, studio: 'create' | 'design' | 'chat' = 'create') {
    await flush();
    if (outcome !== 'refresh') {
      expect(requests).toHaveLength(1);
      const request = requests.shift()!;
      await act(async () => { request.onBeforeAuthRedirect?.(); });
      if (withSend) prepareRedirect(request.entryId!);
    }
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    act(() => root!.unmount());
    if (outcome === 'success' || outcome === 'interrupted') {
      await completeRedirect({ slow: outcome === 'interrupted' });
      if (outcome === 'interrupted') {
        window.dispatchEvent(new PageTransitionEvent('pagehide'));
        takeGuestLoginReturn();
        await verifyGuestLoginReturn({ state: 'signed-in', userId: signedIn.userId, activeWorkspace: { id: signedIn.workspaceId } });
      }
      cloudState.guest = false;
    } else if (outcome === 'cancel') {
      history.replaceState(null, '', '/agent?auth_cancelled=1');
      expect(consumeAuthCancelledFromUrl()).toBe(true);
    }
    root = createRoot(container!);
    const restored = createHarness([], openLibrary, studio, failFirstSend && outcome === 'success');
    await flush();
    return restored;
  }
  const dispose = () => {
    unsubscribe();
    history.replaceState(null, '', originalPath);
  };
  const writePreview = async (skill: SuperAgentResourceAttachment, value: string, send: boolean) => {
    await openSkillPreview(openLibrary, skill);
    const dialog = document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
    await typeInComposer(dialog.querySelector<HTMLElement>('.om-sa-composer-editor')!, value);
    if (send) await act(async () => dialog.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  };
  return { openLibrary, item, redirect, dispose, writePreview };
}

it.each([
  'cancel', 'success', 'cancel long brief', 'success long brief', 'empty preview', 'empty upload',
])('keeps an unsent preview separate from the next Create sign-in: %s', async scenario => {
  const { openLibrary, item, redirect, dispose } = guestPreviewSession();
  const previewText = scenario.startsWith('empty') ? '' : scenario.endsWith('long brief') ? '预览🎞'.repeat(3000) : 'X';
  const success = scenario.startsWith('success') || !previewText;
  try {
    createHarness([], openLibrary);
    await flush();
    await openSkillPreview(openLibrary, item);
    const dialog = document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
    if (previewText) await typeInComposer(dialog.querySelector<HTMLElement>('.om-sa-composer-editor')!, previewText);
    if (scenario === 'empty upload') {
      const input = document.querySelector<HTMLInputElement>('.om-sa-composer-wrap input[type="file"]:not([webkitdirectory])')!;
      await act(async () => {
        Object.defineProperty(input, 'files', { configurable: true, value: [new File(['test'], 'sample.png', { type: 'image/png' })] });
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    } else {
      await act(async () => dialog.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    }
    const first = await redirect('cancel', Boolean(previewText));
    expect(first.sends).toHaveLength(0);
    expect(editor().textContent).toBe('');
    expect(first.getAttachments()).toEqual([]);
    await typeInComposer(editor(), 'Unrelated Create request');
    await act(async () => sendBtn().click());
    const second = await redirect(success ? 'success' : 'cancel');
    if (success) {
      expect(second.sends).toHaveLength(1);
      expect(second.sends[0].text).toBe('Unrelated Create request');
      expect(second.sends[0].meta?.overrideAttachments ?? []).toEqual([]);
      second.visit('chat');
      await flush();
      second.visit('create');
      await flush();
    } else {
      expect(editor().textContent).toBe('Unrelated Create request');
    }
    await openSkillPreview(openLibrary, item);
    expect(document.querySelector('.om-creation-skill-dialog .om-sa-composer-editor')?.textContent).toBe(previewText);
    expect(second.sends).toHaveLength(success ? 1 : 0);
  } finally {
    dispose();
  }
});

it.each(['refresh', 'cancel', 'success', 'interrupted', 'navigation'] as const)('preserves each skill preview separately across %s', async outcome => {
  const { openLibrary, item, redirect, dispose, writePreview } = guestPreviewSession();
  const other = { kind: 'workflow', id: 'campaign', title: 'Campaign' } as const;
  const firstText = '原稿🎨'.repeat(3000);
  try {
    createHarness([], openLibrary);
    await flush();
    await typeInComposer(editor(), 'Create brief');
    await writePreview(item, firstText, true);
    const first = await redirect('cancel');
    await writePreview(other, 'Y', outcome !== 'refresh' && outcome !== 'navigation');
    const restored = outcome === 'navigation' ? first : await redirect(outcome);
    if (outcome === 'navigation') {
      first.visit('design');
      await flush();
      first.visit('create');
      await flush();
    }
    if (outcome === 'success') {
      expect(restored.sends[0].text).toContain('@Campaign Y');
      restored.visit('chat');
      await flush();
      restored.visit('create');
      await flush();
    }
    for (const skill of [item, other]) {
      expect(editor().textContent).toBe('Create brief');
      await openSkillPreview(openLibrary, skill);
      const dialog = document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
      expect(dialog.querySelector('.om-sa-composer-editor')?.textContent).toBe(skill === item ? firstText : outcome === 'success' ? '' : 'Y');
      await act(async () => dialog.querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
      await flush();
    }
    expect(restored.sends).toHaveLength(outcome === 'success' ? 1 : 0);
  } finally {
    dispose();
  }
});

it.each(['new', 'edited', 'cleared'])('keeps an open preview when switching directly to Design and back: %s', async scenario => {
  const { openLibrary, item, redirect, dispose, writePreview } = guestPreviewSession();
  try {
    let harness = createHarness([], openLibrary);
    await flush();
    await typeInComposer(editor(), 'Original Create text');
    if (scenario !== 'new') {
      await writePreview(item, 'Earlier text', true);
      harness = await redirect('cancel');
    }
    await openSkillPreview(openLibrary, item);
    const preview = () => document.querySelector<HTMLElement>('.om-creation-skill-dialog .om-sa-composer-editor')!;
    const latest = scenario === 'cleared' ? '' : 'Latest text';
    await typeInComposer(preview(), latest, { clear: true });
    expect(preview().textContent).toBe(latest);
    history.replaceState(null, '', '/studios/design');
    harness.visit('design');
    await flush();
    history.replaceState(null, '', '/agent');
    harness.visit('create');
    await flush();
    for (const reload of [false, true]) {
      if (reload) harness = await redirect('refresh');
      expect(editor().textContent).toBe('Original Create text');
      await openSkillPreview(openLibrary, item);
      expect(preview().textContent).toBe(latest);
      expect(harness.sends).toHaveLength(0);
    }
  } finally {
    dispose();
  }
});

it.each([
  'short', 'long', 'other preview', 'account change',
  'messages first short', 'messages first long', 'messages first logout', 'messages first account change',
])('keeps the original Create brief through a reload of the submitted preview chat: %s', async scenario => {
  const { openLibrary, item, redirect, dispose, writePreview } = guestPreviewSession();
  const messagesFirst = scenario.startsWith('messages first');
  const leave = scenario.endsWith('account change') || scenario.endsWith('logout');
  const brief = scenario.endsWith('short') ? 'A' : '原稿🎨'.repeat(3000);
  const otherText = scenario.endsWith('short') ? 'B' : '预览🎨'.repeat(3000);
  const other = { kind: 'workflow', id: 'campaign', title: 'Campaign' } as const;
  try {
    createHarness([], openLibrary);
    await flush();
    await typeInComposer(editor(), brief);
    if (messagesFirst || scenario === 'other preview') {
      await writePreview(other, otherText, true);
      await redirect('cancel');
    }
    await writePreview(item, 'Send once', true);
    const sent = await redirect('success');
    expect(sent.sends).toHaveLength(1);
    expect(sent.sends[0].text).toContain('Send once');
    if (messagesFirst) {
      sent.showMessages();
      await flush();
      const saved = JSON.parse(readStorage('session', 'om:sa-guest-send-draft')!);
      expect(saved).toMatchObject({ text: brief, returnTo: '/agent', skillPreviews: [{ text: otherText }] });
      expect(saved.autoSend).toBeUndefined();
      expect(saved.idempotencyKey).toBeUndefined();
    }
    history.replaceState(null, '', '/agent?chat=new-chat');
    sent.visit('chat');
    await flush();
    if (scenario.endsWith('account change')) setPrivateSwrIdentity({ userId: 'other', workspaceId: 'other' });
    if (scenario.endsWith('logout')) setPrivateSwrIdentity(null);
    const restored = await redirect('refresh', false, 'chat');
    expect(editor().textContent).toBe('');
    history.replaceState(null, '', '/agent');
    restored.visit('create');
    await flush();
    expect(editor().textContent).toBe(leave ? '' : brief);
    expect(restored.getAttachments()).toEqual([]);
    await openSkillPreview(openLibrary, item);
    expect(document.querySelector('.om-creation-skill-dialog .om-sa-composer-editor')?.textContent).toBe('');
    if (messagesFirst || scenario === 'other preview') {
      await act(async () => document.querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
      await flush();
      await openSkillPreview(openLibrary, other);
      expect(document.querySelector('.om-creation-skill-dialog .om-sa-composer-editor')?.textContent).toBe(leave ? '' : otherText);
    }
    expect(restored.sends).toHaveLength(0);
  } finally {
    dispose();
  }
});

it.each(['short', 'long', 'retry', 'logout', 'account change'])('keeps unsent previews after reloading an ordinary Create chat: %s', async scenario => {
  const { openLibrary, item, redirect, dispose, writePreview } = guestPreviewSession(scenario === 'retry');
  const leave = scenario === 'logout' || scenario === 'account change';
  const previews = [
    [item, scenario === 'long' ? '预览🎨'.repeat(3000) : 'X'],
    [{ kind: 'workflow', id: 'campaign', title: 'Campaign' }, 'Other preview'],
  ] as const;
  const close = async () => {
    await act(async () => document.querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
    await flush();
  };
  try {
    createHarness([], openLibrary);
    await flush();
    for (const [skill, text] of previews) {
      await writePreview(skill, text, false);
      await close();
    }
    await typeInComposer(editor(), 'Ordinary Create brief');
    await act(async () => sendBtn().click());
    const sent = await redirect('success');
    if (scenario === 'retry') {
      expect(editor().textContent).toBe('Ordinary Create brief');
      await act(async () => sendBtn().click());
      await flush();
    }
    expect(sent.sends.map(send => send.text)).toEqual(Array(scenario === 'retry' ? 2 : 1).fill('Ordinary Create brief'));
    sent.showMessages();
    await flush();
    const saved = JSON.parse(readStorage('session', 'om:sa-guest-send-draft')!);
    expect(saved).toMatchObject({ text: '', returnTo: '/agent', skillPreviews: previews.map(([, text]) => ({ text })) });
    expect(saved.autoSend).toBeUndefined();
    expect(saved.idempotencyKey).toBeUndefined();
    history.replaceState(null, '', '/agent?chat=new-chat');
    sent.visit('chat');
    await flush();
    if (scenario === 'account change') setPrivateSwrIdentity({ userId: 'other', workspaceId: 'other' });
    if (scenario === 'logout') setPrivateSwrIdentity(null);
    const restored = await redirect('refresh', false, 'chat');
    history.replaceState(null, '', '/agent');
    restored.visit('create');
    await flush();
    expect(editor().textContent).toBe('');
    expect(restored.getAttachments()).toEqual([]);
    for (const [skill, text] of previews) {
      await openSkillPreview(openLibrary, skill);
      expect(document.querySelector('.om-creation-skill-dialog .om-sa-composer-editor')?.textContent).toBe(leave ? '' : text);
      await close();
    }
    expect(restored.sends).toHaveLength(0);
  } finally {
    dispose();
  }
});

it.each(['', 'Create brief'])('recovers the skill preview after interrupted Design verification with Create text "%s"', async brief => {
  const { openLibrary, item, redirect, dispose, writePreview } = guestPreviewSession();
  const previewText = brief ? '预览🎨'.repeat(3000) : 'Z';
  try {
    createHarness([], openLibrary);
    await flush();
    if (brief) await typeInComposer(editor(), brief);
    await writePreview(item, previewText, true);
    const first = await redirect('cancel');
    history.replaceState(null, '', '/studios/design');
    first.visit('design');
    await flush();
    await typeInComposer(editor(), 'Design brief');
    await act(async () => sendBtn().click());
    const restored = await redirect('interrupted', true, 'design');
    expect(editor().textContent).toBe('Design brief');
    history.replaceState(null, '', '/agent');
    restored.visit('create');
    await flush();
    expect(editor().textContent).toBe(brief);
    await openSkillPreview(openLibrary, item);
    expect(document.querySelector('.om-creation-skill-dialog .om-sa-composer-editor')?.textContent).toBe(previewText);
    expect(restored.sends).toHaveLength(0);
  } finally {
    dispose();
  }
});

it('keeps a pending Create upload in its editor if a skill card is chosen mid-upload', async () => {
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const harness = createHarness([], openLibrary);
  await flush();
  await typeInComposer(editor(), 'Keep my upload');
  await pickHomeStarter('More skills');
  const library = openLibrary.mock.calls.at(-1)![0];
  const setOpen = vi.fn();
  const view = library.render(vi.fn(), setOpen) as ReactElement<{ onDetail: (item: SuperAgentResourceAttachment, card: HTMLElement) => void }>;
  const gate = Promise.withResolvers<void>();
  const upload = uploadSuperAgentFile.getMockImplementation()!;
  uploadSuperAgentFile.mockImplementationOnce(async file => { await gate.promise; return upload(file); });
  const file = new File(['test'], 'pending.txt', { type: 'text/plain' });
  await act(async () => {
    Object.defineProperty(fileInput(), 'files', { configurable: true, value: [file] });
    fileInput().dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(uploadSuperAgentFile).toHaveBeenCalledTimes(1);
  await act(async () => view.props.onDetail({ kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' }, library.trigger));
  expect(setOpen).toHaveBeenLastCalledWith(false);
  expect(document.querySelector('.om-creation-skill-dialog')).toBeNull();
  await act(async () => gate.resolve());
  await flush();
  await act(async () => sendBtn().click());
  await flush();
  expect(harness.sends[0].meta?.overrideAttachments).toEqual([expect.objectContaining({ title: 'pending.txt' })]);
});

it.each(['close', 'navigate', 'send'])('keeps failed Create uploads retryable after leaving a preview via %s', async action => {
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const harness = createHarness([], openLibrary);
  await flush();
  await typeInComposer(editor(), 'Keep my file');
  uploadSuperAgentFile.mockRejectedValueOnce(new Error('Could not upload file'));
  const file = new File(['test'], 'retry.txt', { type: 'text/plain' });
  await act(async () => {
    Object.defineProperty(fileInput(), 'files', { configurable: true, value: [file] });
    fileInput().dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
  const retry = () => document.querySelector<HTMLButtonElement>('.om-sa-upload-status-retry');
  expect(retry()).toBeTruthy();
  await openSkillPreview(openLibrary, { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' });
  expect(retry()).toBeNull();
  if (action === 'close') {
    await act(async () => document.querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
  } else {
    if (action === 'send') {
      const dialog = document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
      await typeInComposer(dialog.querySelector<HTMLElement>('.om-sa-composer-editor')!, 'Send the preview');
      await act(async () => dialog.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
      await flush();
      expect(harness.sends[0].meta?.overrideAttachments).toEqual([expect.objectContaining({ id: 'frontend-design' })]);
      harness.visit('chat');
    } else {
      harness.visit('design');
    }
    await flush();
    expect(retry()).toBeNull();
    harness.visit('create');
  }
  await flush();
  expect(editor().textContent).toContain('Keep my file');
  await act(async () => retry()!.click());
  await flush();
  expect(uploadSuperAgentFile.mock.calls.at(-1)?.[0]).toBe(file);
  expect(retry()).toBeNull();
  await act(async () => sendBtn().click());
  await flush();
  expect(harness.sends.at(-1)?.meta?.overrideAttachments).toEqual([expect.objectContaining({ title: 'retry.txt' })]);
});

it.each(['outside', 'Escape', 'navigation', 'failed send', 'sent', 'cleared', 'account change'])('remembers signed-in previews by skill after %s', async action => {
  const first = { kind: 'workflow', id: 'campaign', title: 'Campaign' } as const;
  const second = { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' } as const;
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const harness = createHarness([], openLibrary, 'create', action === 'failed send');
  const dialog = () => document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
  const input = () => dialog().querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const close = async () => {
    await act(async () => dialog().querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
    await flush();
  };
  await flush();
  const text = 'Brief 🎬 '.repeat(1100);
  await openSkillPreview(openLibrary, second);
  await typeInComposer(input(), 'Independent preview');
  await close();
  await openSkillPreview(openLibrary, first);
  await typeInComposer(input(), text);
  if (action === 'sent' || action === 'failed send') {
    await act(async () => dialog().querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await flush();
    expect(harness.sends).toHaveLength(1);
    if (action === 'failed send') await close();
    else {
      harness.visit('chat');
      await flush();
      harness.visit('create');
    }
  } else if (action === 'navigation') {
    harness.visit('design');
    await flush();
    harness.visit('create');
  } else if (action === 'outside') {
    await act(async () => { dialog().dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  } else if (action === 'Escape') {
    await act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  } else {
    await close();
    if (action === 'cleared') {
      await openSkillPreview(openLibrary, first);
      expect(input().textContent).toBe(text);
      await typeInComposer(input(), '', { clear: true });
      await close();
    } else {
      harness.switchAccount();
    }
  }
  await flush();
  expect(dialog()).toBeNull();
  await openSkillPreview(openLibrary, first);
  expect(input().textContent).toBe(['sent', 'cleared', 'account change'].includes(action) ? '' : text);
  await close();
  await openSkillPreview(openLibrary, second);
  expect(input().textContent).toBe(action === 'account change' ? '' : 'Independent preview');
});

it.each(['closed', 'open', 'failed send', 'cross-tab'])('protects a %s preview across workspace switches', async action => {
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const harness = createHarness([], openLibrary, 'create', action === 'failed send');
  let epoch = 0;
  async function visit(workspaceId: string, userId = 'alice') {
    const owner = `cloud:${++epoch}`;
    if (action === 'cross-tab' && epoch > 1) {
      const scope = `${userId}:${workspaceId}`;
      safeLocalStorage()?.setItem(PRIVATE_SCOPE_STORAGE_KEY, scope);
      await act(async () => {
        window.dispatchEvent(new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY, newValue: scope }));
      });
      // The new private scope arrives before the account summary refreshes.
      harness.switchAccount(owner, null);
      await flush();
      expect(collectDirtyWorkspaceDrafts()).toEqual([]);
    }
    setPrivateSwrIdentity({ userId, workspaceId });
    harness.switchAccount(owner, userId);
    await flush();
  }
  const open = () => openSkillPreview(openLibrary, { kind: 'workflow', id: 'campaign', title: 'Campaign' });
  const dialog = () => document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
  const input = () => dialog().querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const close = async () => {
    await act(async () => dialog().querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
    await flush();
  };
  await visit('team');
  await open();
  const brief = action === 'closed' ? 'x' : 'Brief 🎬 '.repeat(1100);
  await typeInComposer(input(), brief);
  if (action === 'failed send') {
    await act(async () => dialog().querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await flush();
    expect(harness.sends).toHaveLength(1);
  }
  if (action !== 'open') await close();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    expect(confirmWorkspaceSwitchIfDirty(false)).toBe(false);
    if (action !== 'open') await open();
    expect(input().textContent).toBe(brief);
    if (action !== 'open') await close();
    expect(confirmWorkspaceSwitchIfDirty(false)).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  } finally {
    confirm.mockRestore();
  }
  await visit('personal');
  expect(collectDirtyWorkspaceDrafts()).toEqual([]);
  expect(readRecoveredWorkspaceDraft({ currentUserId: 'alice' })).toBeNull();
  await open();
  expect(input().textContent).toBe('');
  await typeInComposer(input(), 'Other workspace');
  await close();
  await visit('team');
  expect(collectDirtyWorkspaceDrafts()).toEqual([expect.objectContaining({ text: brief })]);
  await open();
  expect(input().textContent).toBe(brief);
  await close();
  await visit('personal');
  await open();
  expect(input().textContent).toBe('Other workspace');
  await close();
  await visit('personal', 'bob');
  await open();
  expect(input().textContent).toBe('');
  await close();
  await visit('team');
  await open();
  expect(input().textContent).toBe('');
});

it.each(['cleared', 'sent', 'account change'])('retains a failed preview until it is removed: %s', async action => {
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const harness = createHarness([], openLibrary, 'create', true);
  const item = { kind: 'workflow', id: 'campaign', title: 'Campaign' } as const;
  const brief = 'Unsent🎬 '.repeat(1100);
  const dialog = () => document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
  const input = () => dialog().querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const click = async (selector: string) => {
    await act(async () => dialog().querySelector<HTMLButtonElement>(selector)!.click());
    await flush();
  };
  await flush();
  await openSkillPreview(openLibrary, item);
  await typeInComposer(input(), brief);
  await click('.om-sa-send-btn');
  await click('.om-creation-skill-dialog-close');
  expect(editor().textContent).toBe('');
  expect(harness.onHasDraftChange).toHaveBeenLastCalledWith(true);
  harness.visit('design');
  await flush();
  harness.visit('create');
  await flush();
  await openSkillPreview(openLibrary, item);
  expect(input().textContent).toBe(brief);
  if (action === 'sent') {
    await click('.om-sa-send-btn');
  } else {
    if (action === 'cleared') await typeInComposer(input(), '', { clear: true });
    await click('.om-creation-skill-dialog-close');
    if (action === 'account change') harness.switchAccount();
  }
  await flush();
  expect(harness.onHasDraftChange).toHaveBeenLastCalledWith(false);
  expect(harness.sends).toHaveLength(action === 'sent' ? 2 : 1);
});

it('removes only the rejected @ query and closes the menu at the attachment limit', async () => {
  const files = Array.from({ length: 30 }, (_, i) => ({ ...USER_PHOTO, id: 'image-' + i }));
  const item = { kind: 'design-skill', id: 'design-editorial', title: 'Editorial Layout Skill' };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [item], counts: {}, skills: [] })));
  const harness = createHarness(files);
  await flush();
  await typeInComposer(editor(), 'Keep -20 degrees! 🎉 @Editorial');
  const option = () => [...document.querySelectorAll<HTMLButtonElement>('.om-sa-mention-row')]
    .find(row => row.textContent?.includes(item.title));
  await vi.waitFor(async () => { await flush(); expect(option()).toBeTruthy(); }, { timeout: 3000 });
  await act(async () => option()!.click());
  await flush();
  expect(harness.onError).toHaveBeenCalledWith('Limit of 30 files reached');
  expect(editor().textContent).toBe('Keep -20 degrees! 🎉 ');
  expect(option()).toBeUndefined();
  expect(harness.getAttachments()).toEqual(files);
});

it.each([['create', 30], ['instant preview', 30], ['instant preview', 29]] as const)(
  'checks pasted skill capacity in %s with %i assets', async (mode, count) => {
    const files = Array.from({ length: count }, (_, i) => ({ ...USER_PHOTO, id: 'image-' + i }));
    const handoff = vi.fn(async () => true);
    const harness = mode === 'create' ? createHarness(files) : createHarness(files, null, 'chat', false, handoff);
    await flush();
    await typeInComposer(editor(), 'Keep the brief');
    const skill = { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' };
    const segment = { type: 'mention', kind: skill.kind, attachmentKey: 'design-skill:frontend-design:', label: skill.title };
    const fragment = JSON.stringify({ mentions: [skill], segments: [segment] });
    await act(async () => {
      editor().focus();
      editor().dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
        clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
      }));
    });
    await flush();
    await act(async () => sendBtn().click());
    await flush();
    expect(harness.sends).toHaveLength(0);
    if (count === 29) {
      expect(harness.onError).not.toHaveBeenCalled();
      expect(handoff).toHaveBeenCalledExactlyOnceWith({ prompt: 'Customize' }, {
        extraAttachments: [...files, expect.objectContaining(skill)],
        segments: expect.arrayContaining([expect.objectContaining(segment)]),
      });
      return;
    }
    expect(harness.onError).toHaveBeenCalledWith('Limit of 30 files reached');
    expect(handoff).not.toHaveBeenCalled();
    expect(editor().textContent).toContain('Keep the brief');
    expect(harness.getAttachments()).toEqual(files);
  },
);

it('can replace a skill when the remaining 29 slots are occupied', async () => {
  const files = Array.from({ length: 29 }, (_, i) => ({ ...USER_PHOTO, id: 'image-' + i }));
  const harness = createHarness(files);
  await flush();
  await typeInComposer(editor(), 'Keep the brief');
  await pickHomeStarter('Viral video remix');
  await pickHomeStarter('One-take VFX');
  expect(harness.onError).not.toHaveBeenCalled();
  await act(async () => sendBtn().click());
  await flush();
  expect(harness.sends[0].meta?.overrideAttachments).toEqual([
    ...files, expect.objectContaining({ id: 'first-last-frame-vfx-transition' }),
  ]);
});

it('warns before adding a skill to a full tray and keeps every file and the brief', async () => {
  const files = Array.from({ length: 30 }, (_, i) => ({ ...USER_PHOTO, id: 'image-' + i }));
  const harness = createHarness(files);
  await flush();
  await typeInComposer(editor(), 'Keep the brief');
  await pickHomeStarter('Viral video remix');
  expect(harness.onError).toHaveBeenCalledWith('Limit of 30 files reached');
  expect(editor().querySelector('.om-sa-inline-mention')).toBeNull();
  expect(harness.getAttachments()).toEqual(files);
  await act(async () => sendBtn().click());
  await flush();
  expect(harness.sends[0].text).toBe('Keep the brief');
  expect(harness.sends[0].meta?.overrideAttachments).toEqual(files);
});

it.each(['single', 'multiple'])('replaces the selected workflow with a pasted skill and keeps the brief and photo: %s', async scenario => {
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const harness = createHarness([USER_PHOTO], openLibrary);
  await flush();
  await typeInComposer(editor(), 'Keep this brief');
  await pickHomeStarter('More skills');
  const library = openLibrary.mock.calls.at(-1)![0];
  const view = library.render(vi.fn(), vi.fn()) as ReactElement<{ onSelect: (item: SuperAgentResourceAttachment) => void }>;
  await act(async () => view.props.onSelect({ kind: 'workflow', id: 'campaign', title: 'Campaign' }));
  await flush();
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain('Campaign');
  const replacement = { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' };
  const mentions = [...(scenario === 'multiple' ? [{ kind: 'skill', id: 'extra', title: 'Extra' }] : []), replacement];
  const fragment = JSON.stringify({
    mentions,
    segments: [...mentions.map(({ kind, id, title }) => ({ type: 'mention', kind, label: title, attachmentKey: kind + ':' + id + ':' })),
      { type: 'text', text: ' pasted text' }],
  });
  await act(async () => {
    editor().focus();
    editor().dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
      clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
    }));
  });
  await flush();
  expect(editor().querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
  expect(editor().querySelector('.om-sa-inline-mention')?.textContent).toContain(replacement.title);
  await act(async () => sendBtn().click());
  await flush();
  expect(harness.sends).toHaveLength(1);
  const [sent] = harness.sends;
  expect(sent.text).toContain('Keep this brief');
  expect(sent.text).toContain('pasted text');
  expect(sent.meta?.overrideAttachments).toEqual([USER_PHOTO, replacement]);
  expect(JSON.stringify(sent)).not.toMatch(/Campaign|Extra/);
});

it('isolates the fixed skill draft and sends it through the home agent exactly once', async () => {
  const item: SuperAgentResourceAttachment = { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' };
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const harness = createHarness([USER_PHOTO], openLibrary);
  await flush();
  const open = () => openSkillPreview(openLibrary, item);
  await typeInComposer(editor(), 'My home draft');
  await open();
  const dialog = () => document.body.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
  const detailEditor = () => dialog().querySelector<HTMLElement>('.om-sa-composer-editor')!;
  expect(dialog().parentElement).toBe(document.body);
  expect(harness.getAttachments()).toEqual([USER_PHOTO]);
  expect(document.body.querySelector('.om-creation-skill-dialog .om-sa-inline-mention')?.textContent).toContain('Frontend design');
  expect(document.body.querySelector('.om-creation-skill-dialog .om-sa-skill-btn')).toBeNull();
  expect(detailEditor().textContent).not.toContain('My home draft');
  const plus = dialog().querySelector<HTMLButtonElement>('[data-mention-trigger="plus"]')!;
  await act(async () => plus.click());
  await flush();
  const menu = document.body.querySelector('.om-sa-mention-menu[data-source="design-attachments"]')!;
  expect([...menu.querySelectorAll('[role="option"]')].map(row => row.textContent)).toEqual([
    'Local upload', 'From asset library',
  ]);
  await act(async () => plus.click());
  await flush();
  await typeInComposer(detailEditor(), 'First attempt');
  await act(async () => dialog().querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
  expect(editor().textContent).toContain('My home draft');
  expect(harness.getAttachments()).toEqual([USER_PHOTO]);
  await open();
  expect(detailEditor().textContent).toBe('First attempt');
  await typeInComposer(detailEditor(), '', { clear: true });
  const fragment = JSON.stringify({
    segments: [
      { type: 'mention', attachmentKey: 'workflow:other:', label: 'Other workflow', kind: 'workflow' },
      { type: 'text', text: 'Build a dashboard' },
    ],
    mentions: [{ id: 'other', title: 'Other workflow', kind: 'workflow' }],
  });
  await act(async () => {
    detailEditor().focus();
    detailEditor().dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
      clipboardData: { getData: (key: string) => key === COMPOSER_FRAGMENT_MIME ? fragment : '' },
    }));
  });
  await flush();
  expect(detailEditor().textContent).toBe('Build a dashboard');
  await act(async () => dialog().querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
  await flush();
  expect(harness.sends).toHaveLength(1);
  expect(harness.sends[0].text).toContain('Build a dashboard');
  expect(harness.sends[0].text).not.toContain('Other workflow');
  expect(harness.sends[0].meta?.overrideAttachments).toEqual([item]);
  expect(harness.sends[0].meta?.segments).toContainEqual(expect.objectContaining({ type: 'mention', label: item.title }));
  expect(document.body.querySelector('.om-creation-skill-dialog')).toBeNull();
});

async function uploadComposerFile(root: HTMLElement, name: string) {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
  await act(async () => {
    const type = name.endsWith('.png') ? 'image/png' : 'text/plain';
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['test'], name, { type })] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}

it.each(['close', 'file only', 'image', 'navigation', 'workspace switch', 'failed send', 'failed upload', 'account change'])(
  'keeps the original skill preview attachment scoped to its editor after %s', async action => {
    const openLibrary = vi.fn<(library: CreationLibrary) => void>();
    const original = action === 'workspace switch' ? [] : [USER_PHOTO];
    const harness = createHarness(original, openLibrary, 'create', action === 'failed send');
    const skill = { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' } as const;
    const file = action === 'image' ? 'cover.png' : 'brief.txt';
    const dialog = () => document.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
    const input = () => dialog().querySelector<HTMLElement>('.om-sa-composer-editor')!;
    const close = async () => {
      await act(async () => dialog().querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
      await flush();
    };
    const send = async () => {
      await act(async () => dialog().querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
      await flush();
      const meta = harness.sends.at(-1)?.meta;
      expect(meta?.overrideAttachments).toEqual([skill, expect.objectContaining({ id: 'uploaded:' + file })]);
      expect(meta?.segments).toEqual(expect.any(Array));
      if (Array.isArray(meta?.segments)) {
        expect(meta.segments.filter(segment => segment.type === 'mention').map(segment => segment.label)).toEqual([skill.title, file]);
      }
    };
    if (action === 'workspace switch') harness.switchAccount('cloud:alice|team');
    await flush();
    await typeInComposer(editor(), 'Create draft');
    await openSkillPreview(openLibrary, skill);
    if (action !== 'file only') await typeInComposer(input(), 'Preview brief');
    if (action === 'failed upload') uploadSuperAgentFile.mockRejectedValueOnce(new Error('Upload failed'));
    await uploadComposerFile(dialog(), file);
    if (action === 'failed send') await send();
    if (action === 'navigation') {
      harness.visit('design');
      await flush();
      harness.visit('create');
      await flush();
    } else {
      await close();
    }
    expect(editor().textContent).toBe('Create draft');
    expect(harness.getAttachments()).toEqual(original);
    await openSkillPreview(openLibrary, { kind: 'workflow', id: 'campaign', title: 'Campaign' });
    expect(input().textContent).toBe('');
    expect(dialog().querySelector('.om-sa-upload-status-retry')).toBeNull();
    await close();
    if (action === 'account change') {
      harness.switchAccount();
      await flush();
    } else if (action === 'workspace switch') {
      harness.switchAccount('cloud:alice|personal');
      await flush();
      await openSkillPreview(openLibrary, skill);
      expect(input().textContent).toBe('');
      await close();
      harness.switchAccount('cloud:alice|team');
      await flush();
    }
    await openSkillPreview(openLibrary, skill);
    if (action === 'account change') {
      expect(input().textContent).toBe('');
      expect(dialog().textContent).not.toContain(file);
      return;
    }
    if (action === 'failed upload') {
      await act(async () => dialog().querySelector<HTMLButtonElement>('.om-sa-upload-status-retry')!.click());
      await flush();
    }
    expect(input().querySelector('.om-sa-inline-mention')?.textContent).toContain(file);
    expect(uploadSuperAgentFile).toHaveBeenCalledTimes(action === 'failed upload' ? 2 : 1);
    await send();
    expect(harness.sends).toHaveLength(action === 'failed send' ? 2 : 1);
  },
);

it.each(['Close', 'Escape', 'Back and Forward', 'full tray'])('submits only the original Create draft after dismissing a skill via %s', async action => {
  const openLibrary = vi.fn<(library: CreationLibrary) => void>();
  const full = action === 'full tray';
  const initial = full ? Array.from({ length: 30 }, (_, i) => ({ ...USER_PHOTO, id: 'image-' + i })) : [];
  const harness = createHarness(initial, openLibrary);
  const upload = async (root: HTMLElement, name: string) => {
    await uploadComposerFile(root, name);
    expect(root.querySelector('.om-sa-composer-editor')?.textContent).toContain(name);
  };
  await flush();
  await typeInComposer(editor(), 'Use my original brief');
  if (!full) await upload(container!, 'home.txt');
  const original = harness.getAttachments();
  expect(original).toHaveLength(full ? 30 : 1);
  await openSkillPreview(openLibrary, { kind: 'design-skill', id: 'frontend-design', title: 'Frontend design' });
  const dialog = document.body.querySelector<HTMLElement>('.om-creation-skill-dialog')!;
  const input = dialog.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  await typeInComposer(input, 'Discard this preview');
  await upload(dialog, 'detail.txt');
  expect(harness.getAttachments()).toEqual(original);
  if (action === 'Back and Forward') {
    harness.visit('design');
    await flush();
    harness.visit('create');
  } else if (action === 'Escape') {
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  } else {
    await act(async () => dialog.querySelector<HTMLButtonElement>('.om-creation-skill-dialog-close')!.click());
  }
  await flush();
  expect(document.body.querySelector('.om-creation-skill-dialog')).toBeNull();
  expect(editor().textContent).toContain('Use my original brief');
  await act(async () => sendBtn().click());
  await flush();
  expect(harness.sends).toHaveLength(1);
  expect(harness.sends[0].meta?.overrideAttachments).toEqual(original);
  expect(harness.sends[0].text).toContain('Use my original brief');
  expect(JSON.stringify(harness.sends[0])).not.toMatch(/detail\.txt|Discard this preview|frontend-design/);
});
