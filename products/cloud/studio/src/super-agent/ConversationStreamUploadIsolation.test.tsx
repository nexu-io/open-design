// @vitest-environment happy-dom
// OPEND-6427: an in-flight attachment upload must never leak into a newly opened
// conversation or blank task after the user switches away, nor leave the new task's
// upload control stuck or prematurely cleared.
import { Activity, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import type { SuperAgentChat, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { beginPrivateOwnerVerification, setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { typeInComposer } from './motionComposer.test-utils';
import { ConversationStream, preloadModeResourceShowcase } from './ConversationStream';
import { preloadConversationPromptEditor } from './DeferredPromptEditor';
import { ResourcePickerPanel } from './ResourcePickerDialog';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const uploadSuperAgentFile = vi.hoisted(() => vi.fn());
const fetchWorkspaceResources = vi.hoisted(() => vi.fn(async () => ({
  counts: {
    assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0,
    skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0,
    workflows: 0, models: 0, games: 0,
  },
  items: [],
  generatedAt: Date.now(),
})));

vi.mock('./superAgentClient', async importOriginal => ({
  ...(await importOriginal<typeof import('./superAgentClient')>()),
  uploadSuperAgentFile,
  fetchWorkspaceResources,
}));

vi.mock('../motion/tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));

// The full editor replaces the native field when it loads. Load it first so both reads see the same one.
await Promise.all([preloadConversationPromptEditor(), preloadModeResourceShowcase()]);

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

function makeChat(id: string, title = 'Game 1'): SuperAgentChat {
  return {
    id,
    title,
    intent: 'game',
    engine: 'codex',
    model: 'default',
    reasoning: 'default',
    permissionMode: 'auto',
    state: 'idle',
    createdAt: 1000,
    updatedAt: 2000,
    messages: [
      { id: `${id}-m1`, role: 'user', text: `Prompt in ${id}`, createdAt: 1000, status: 'completed' },
    ],
    artifacts: [],
    approvals: [],
  } as unknown as SuperAgentChat;
}

function makeAttachment(id: string, title: string): SuperAgentResourceAttachment {
  return {
    id,
    kind: 'file',
    title,
    filePath: title,
    mimeType: 'image/png',
    sizeBytes: 128,
  };
}

function triggerFileInput(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  uploadSuperAgentFile.mockReset();
  fetchWorkspaceResources.mockClear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  setPrivateSwrIdentity(null);
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it.each(['failed send', 'failed copy', 'aborted copy', 'successful copy', 'owner change', 'unmount'])(
  'handles a hidden %s during owner verification without resending', async outcome => {
    const send = deferred<boolean>();
    const onSend = vi.fn(() => send.promise);
    const copy = deferred<Response>();
    const remix = vi.fn(() => copy.promise);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/apex-drift-3d/card')) return Response.json({ templatePublicationId: 'fixture' });
      if (url.endsWith('/apex-drift-3d/remix')) return remix();
      return Response.json({ games: [] });
    }));
    setCachedCloudDisklessMode(true);
    try {
      const scaffold = outcome.endsWith('copy');
      const onAttachmentsChange = vi.fn();
      const logo = makeAttachment('logo', 'logo.png');
      function Composer({ original }: { original: boolean }) {
        const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>(original ? [logo] : []);
        return <ConversationStream active chat={null} requestedMode={null} loading={false} loadFailed={false}
          draftSeed={original ? { id: 1, text: 'Use a winter track.' } : undefined}
          sending={false} sidebarOpen={false} viewerOpen={false} counts={null} attachments={attachments}
          agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
          selection={{ engine: 'codex', model: 'default', reasoning: 'default' }} permissionMode="auto"
          onRetryLoad={vi.fn()} onOpenSidebar={vi.fn()} onToggleViewer={vi.fn()} onRenameChat={vi.fn()}
          onChangeSelection={vi.fn()} onChangePermissionMode={vi.fn()} onSend={onSend} onStop={vi.fn()}
          onApprove={vi.fn()} onAttachmentsChange={items => { setAttachments(items); onAttachmentsChange(items); }}
          onOpenArtifactId={vi.fn()} onOpenFilePath={vi.fn()} onOpenWebUrl={vi.fn()} onCopyText={vi.fn()}
          onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} onError={vi.fn()} />;
      }
      const render = (mode: 'visible' | 'hidden', owner = 1) => act(async () => root!.render(
        <Activity key={owner} mode={mode}>
          <I18nProvider initialLocale="en"><Composer original={owner === 1} /></I18nProvider>
        </Activity>,
      ));
      await render('visible');
      const thumbnail = () => container!.querySelector('.om-sa-motion-media-thumb[aria-label="logo.png"]');
      expect(thumbnail()).toBeTruthy();
      if (scaffold) {
        const cards = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-prompt-starter-card')];
        await act(async () => cards.find(card => card.textContent?.includes('Apex Drift 3D game'))!.click());
      }
      const editor = () => container!.querySelector('.om-sa-composer-editor')?.textContent;
      const text = editor();
      expect(text).toContain('Use a winter track.');
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click();
        // Sending loads the game code first.
        if (scaffold) await vi.waitFor(() => expect(remix).toHaveBeenCalled());
      });
      expect(remix).toHaveBeenCalledTimes(scaffold ? 1 : 0);
      expect(onSend).toHaveBeenCalledTimes(scaffold ? 0 : 1);
      expect(onAttachmentsChange).toHaveBeenLastCalledWith([]);
      await render('hidden');
      if (outcome === 'unmount') act(() => root!.render(null));
      await act(async () => {
        if (outcome === 'successful copy') copy.resolve(Response.json({ game: { id: 'copy', title: 'Copy', status: 'ready', source: 'mine' }, agentInstruction: 'Edit copy' }));
        else if (outcome === 'failed copy') copy.resolve(Response.json({ error: 'Unavailable' }, { status: 503 }));
        else if (outcome === 'aborted copy') copy.reject(new DOMException('Cancelled', 'AbortError'));
        else send.resolve(false);
      });
      expect(onAttachmentsChange).toHaveBeenLastCalledWith([]);
      if (outcome === 'owner change' || outcome === 'unmount') {
        await render('visible', 2);
        expect(editor()).not.toContain('Use a winter track.');
        expect(container!.textContent).not.toContain('logo.png');
        expect(thumbnail()).toBeNull();
      } else {
        await render('visible');
        expect(editor()).toBe(text);
        expect(onAttachmentsChange).toHaveBeenLastCalledWith([logo]);
        expect(thumbnail()).toBeTruthy();
        expect(container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.disabled).toBe(false);
        if (scaffold) expect(container!.querySelector('.om-sa-game-remix-chip')?.textContent).toBe('Apex Drift 3D game');
      }
      expect(remix).toHaveBeenCalledTimes(scaffold ? 1 : 0);
      expect(onSend).toHaveBeenCalledTimes(scaffold ? 0 : 1);
    } finally {
      setCachedCloudDisklessMode(null);
    }
  },
);

describe('ConversationStream upload session isolation (OPEND-6427)', () => {
  it('allows a fresh upload after owner verification without attaching the interrupted file', async () => {
    const owner = { userId: 'first', workspaceId: 'team' };
    setPrivateSwrIdentity(owner);
    const old = deferred<SuperAgentResourceAttachment>();
    const next = deferred<SuperAgentResourceAttachment>();
    uploadSuperAgentFile.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const onSend = vi.fn(async () => true);
    let attachments: SuperAgentResourceAttachment[] = [];
    const chat = makeChat('chat-a');
    const render = (mode: 'visible' | 'hidden') => act(async () => root!.render(
      <Activity mode={mode}>
        <I18nProvider initialLocale="en">
          <ConversationStream active chat={chat} routedChatId={chat.id} loading={false} loadFailed={false}
            sending={false} sidebarOpen={false} viewerOpen={false} counts={null} attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
            selection={{ engine: 'codex', model: 'default', reasoning: 'default' }} permissionMode="auto"
            onRetryLoad={vi.fn()} onOpenSidebar={vi.fn()} onToggleViewer={vi.fn()} onRenameChat={vi.fn()}
            onChangeSelection={vi.fn()} onChangePermissionMode={vi.fn()} onSend={onSend} onStop={vi.fn()}
            onApprove={vi.fn()} onAttachmentsChange={items => { attachments = items; }} onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()} onOpenFilePath={vi.fn()} onOpenWebUrl={vi.fn()} onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} onError={vi.fn()} />
        </I18nProvider>
      </Activity>,
    ));
    await render('visible');
    const editor = container!.querySelector<HTMLElement>('[contenteditable="true"]')!;
    await typeInComposer(editor, 'Keep this draft');
    const input = container!.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['image'], 'photo.png', { type: 'image/png' });
    const upload = () => act(async () => triggerFileInput(input, [file]));
    const send = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    const attach = container!.querySelector<HTMLButtonElement>('[data-mention-trigger="plus"]')!;
    expect(send.disabled).toBe(false);
    await upload();
    expect(send.disabled).toBe(true);
    beginPrivateOwnerVerification();
    await render('hidden');
    expect(uploadSuperAgentFile.mock.calls[0][2].signal.aborted).toBe(true);
    await upload();
    expect(uploadSuperAgentFile).toHaveBeenCalledOnce();
    setPrivateSwrIdentity(owner);
    await render('visible');
    expect(container!.querySelector('[contenteditable="true"]')).toBe(editor);
    expect(editor.textContent).toContain('Keep this draft');
    expect(send.disabled).toBe(false);
    expect(attach.disabled).toBe(false);
    expect(uploadSuperAgentFile).toHaveBeenCalledOnce();
    await upload();
    await act(async () => old.resolve(makeAttachment('old', 'photo.png')));
    expect(attach.disabled).toBe(true);
    expect(attachments).toEqual([]);
    expect(container!.querySelector('.om-sa-inline-mention')).toBeNull();
    const fresh = makeAttachment('new', 'photo.png');
    await act(async () => next.resolve(fresh));
    expect(attachments).toEqual([fresh]);
    expect(container!.querySelectorAll('.om-sa-inline-mention')).toHaveLength(1);
    expect(uploadSuperAgentFile).toHaveBeenCalledTimes(2);
    expect(send.disabled).toBe(false);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('discards an in-flight upload when switching to a blank new task and keeps the new task uploadable', async () => {
    const uploadG1 = deferred<SuperAgentResourceAttachment>();
    const uploadG2 = deferred<SuperAgentResourceAttachment>();
    uploadSuperAgentFile
      .mockImplementationOnce(() => uploadG1.promise)
      .mockImplementationOnce(() => uploadG2.promise);

    const onSend = vi.fn(async () => true);
    const onNotify = vi.fn();
    let latestAttachments: SuperAgentResourceAttachment[] = [];
    let switchToNewTask!: () => void;

    function Harness() {
      const [chat, setChat] = useState<SuperAgentChat | null>(() => makeChat('chat-g1', 'G1'));
      const [routedChatId, setRoutedChatId] = useState<string | null>('chat-g1');
      const [draftSeed, setDraftSeed] = useState<{ id: number; text: string; mode?: 'game' } | null>(null);
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      latestAttachments = attachments;
      switchToNewTask = () => {
        setChat(null);
        setRoutedChatId(null);
        setAttachments([]);
        setDraftSeed({ id: 2, text: '', mode: 'game' });
      };
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={chat}
            routedChatId={routedChatId}
            requestedMode="game"
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            draftSeed={draftSeed}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
            selection={{ engine: 'codex', model: 'default', reasoning: 'default' }}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onNotify={onNotify}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const fileInput = container!.querySelectorAll<HTMLInputElement>('input[type="file"]')[0]!;
    const attachButton = () => container!.querySelector<HTMLButtonElement>('[data-mention-trigger="plus"]')!;

    const redFile = new File([new Uint8Array([1, 2, 3])], 'red.png', { type: 'image/png' });
    await act(async () => { triggerFileInput(fileInput, [redFile]); });
    await flush();
    expect(uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(attachButton().disabled).toBe(true);

    // Switch to a blank new task (G2) while red.png is still uploading.
    await act(async () => { switchToNewTask(); });
    await flush();
    expect(attachButton().disabled).toBe(false);

    // Start a separate upload (blue.png) in G2 before G1's upload finishes.
    const blueFile = new File([new Uint8Array([4, 5, 6])], 'blue.png', { type: 'image/png' });
    await act(async () => { triggerFileInput(fileInput, [blueFile]); });
    await flush();
    expect(uploadSuperAgentFile).toHaveBeenCalledTimes(2);
    expect(attachButton().disabled).toBe(true);

    // Now G1's delayed upload resolves: it must NOT appear in G2 and must NOT clear G2's uploading indicator.
    await act(async () => {
      uploadG1.resolve(makeAttachment('att-red', 'red.png'));
    });
    await flush();
    expect(latestAttachments).toEqual([]);
    expect(container!.textContent).not.toContain('red.png');
    expect(container!.querySelector('.om-sa-motion-media-thumb[aria-label="red.png"]')).toBeNull();
    expect(attachButton().disabled).toBe(true);

    // Finally G2's own upload resolves cleanly.
    await act(async () => {
      uploadG2.resolve(makeAttachment('att-blue', 'blue.png'));
    });
    await flush();
    expect(latestAttachments.map(item => item.title)).toEqual(['blue.png']);
    expect(container!.textContent).toContain('blue.png');
    expect(container!.textContent).not.toContain('red.png');
    expect(container!.querySelector('.om-sa-motion-media-thumb[aria-label="red.png"]')).toBeNull();
    expect(attachButton().disabled).toBe(false);
    expect(onNotify).not.toHaveBeenCalled();
  });

  it('discards an in-flight upload immediately when routedChatId changes while the next chat is still loading', async () => {
    const uploadG1 = deferred<SuperAgentResourceAttachment>();
    uploadSuperAgentFile.mockImplementationOnce(() => uploadG1.promise);

    let latestAttachments: SuperAgentResourceAttachment[] = [];
    let navigateToG2Loading!: () => void;

    function Harness() {
      const [routedChatId, setRoutedChatId] = useState<string | null>('chat-g1');
      const [loading, setLoading] = useState(false);
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      latestAttachments = attachments;
      navigateToG2Loading = () => {
        setRoutedChatId('chat-g2');
        setLoading(true);
      };
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            // Simulates SuperAgentWorkspace while chat-g2 is fetching: chat still holds chat-g1 momentarily.
            chat={makeChat('chat-g1', 'G1')}
            routedChatId={routedChatId}
            loading={loading}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const fileInput = container!.querySelectorAll<HTMLInputElement>('input[type="file"]')[0]!;
    await act(async () => {
      triggerFileInput(fileInput, [new File([new Uint8Array([1])], 'red.png', { type: 'image/png' })]);
    });
    await flush();

    await act(async () => { navigateToG2Loading(); });
    await flush();

    await act(async () => { uploadG1.resolve(makeAttachment('att-red', 'red.png')); });
    await flush();

    expect(latestAttachments).toEqual([]);
    expect(container!.textContent).not.toContain('red.png');
    expect(container!.querySelector('.om-sa-motion-media-thumb[aria-label="red.png"]')).toBeNull();
  });

  it('clears draft attachments when switching directly from one conversation to another', async () => {
    let latestAttachments: SuperAgentResourceAttachment[] = [];
    let switchChat!: () => void;

    function Harness() {
      const [chat, setChat] = useState<SuperAgentChat>(() => makeChat('chat-g1', 'G1'));
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([
        makeAttachment('att-red', 'red.png'),
      ]);
      latestAttachments = attachments;
      switchChat = () => setChat(makeChat('chat-g2', 'G2'));
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={chat}
            routedChatId={chat.id}
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();
    expect(latestAttachments).toHaveLength(1);

    await act(async () => { switchChat(); });
    await flush();
    expect(latestAttachments).toEqual([]);
  });

  it('ignores a ResourcePickerDialog upload that finishes after the popover closes', async () => {
    const upload = deferred<SuperAgentResourceAttachment>();
    uploadSuperAgentFile.mockImplementationOnce(() => upload.promise);
    const onAddItems = vi.fn();
    let closePicker!: () => void;

    function PickerHarness() {
      const [open, setOpen] = useState(true);
      closePicker = () => setOpen(false);
      return (
        <I18nProvider initialLocale="en">
          <ResourcePickerPanel
            open={open}
            selected={[]}
            onToggle={vi.fn()}
            onAddItems={onAddItems}
            onClear={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<PickerHarness />); });
    await flush();

    const fileInput = container!.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      triggerFileInput(fileInput, [new File([new Uint8Array([9])], 'late.png', { type: 'image/png' })]);
    });
    await flush();

    await act(async () => { closePicker(); });
    await flush();

    await act(async () => { upload.resolve(makeAttachment('att-late', 'late.png')); });
    await flush();

    expect(onAddItems).not.toHaveBeenCalled();
  });

  it('aborts remaining files in a multi-file batch and suppresses error toasts after switching tasks', async () => {
    const firstFile = deferred<SuperAgentResourceAttachment>();
    uploadSuperAgentFile.mockImplementationOnce(() => firstFile.promise);
    const onNotify = vi.fn();
    let latestAttachments: SuperAgentResourceAttachment[] = [];
    let switchScope!: () => void;

    function Harness() {
      const [scopeKey, setScopeKey] = useState(0);
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      latestAttachments = attachments;
      switchScope = () => setScopeKey(k => k + 1);
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={makeChat('chat-g1', 'G1')}
            composerScopeKey={scopeKey}
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onNotify={onNotify}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const fileInput = container!.querySelectorAll<HTMLInputElement>('input[type="file"]')[0]!;
    await act(async () => {
      triggerFileInput(fileInput, [
        new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }),
        new File([new Uint8Array([2])], 'b.png', { type: 'image/png' }),
      ]);
    });
    await flush();
    expect(uploadSuperAgentFile).toHaveBeenCalledTimes(1);

    await act(async () => { switchScope(); });
    await flush();

    // First upload rejects after the switch: second file must never start and no error toast may fire.
    await act(async () => { firstFile.reject(new Error('Upload timed out')); });
    await flush();

    expect(uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(latestAttachments).toEqual([]);
    expect(onNotify).not.toHaveBeenCalled();
  });

  it('drops async drag-and-drop directory scans when the user switches tasks before scanning finishes', async () => {
    const fileRead = deferred<File>();
    let switchScope!: () => void;

    function Harness() {
      const [scopeKey, setScopeKey] = useState(0);
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      switchScope = () => setScopeKey(k => k + 1);
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={makeChat('chat-g1', 'G1')}
            composerScopeKey={scopeKey}
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const section = container!.querySelector<HTMLElement>('section.om-sa-stream')!;
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: {
        items: [{
          webkitGetAsEntry: () => ({
            isFile: true,
            isDirectory: false,
            name: 'dropped.png',
            file: (resolve: (f: File) => void) => { void fileRead.promise.then(resolve); },
          }),
        }],
        files: [],
      },
    });
    await act(async () => { section.dispatchEvent(dropEvent); });
    await flush();

    // Switch tasks before the async FileSystemEntry scan resolves.
    await act(async () => { switchScope(); });
    await flush();

    await act(async () => {
      fileRead.resolve(new File([new Uint8Array([7])], 'dropped.png', { type: 'image/png' }));
    });
    await flush();

    expect(uploadSuperAgentFile).not.toHaveBeenCalled();
  });

  it('keeps a file drag-over prevented while uploads are disabled so the drop cannot navigate the tab away', async () => {
    let latestAttachments: SuperAgentResourceAttachment[] = [];

    function Harness() {
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      latestAttachments = attachments;
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={makeChat('chat-g1', 'G1')}
            loading
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const section = container!.querySelector<HTMLElement>('section.om-sa-stream')!;
    const droppedFile = new File([new Uint8Array([5])], 'disabled.png', { type: 'image/png' });
    const dragoverEvent = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(dragoverEvent, 'dataTransfer', {
      value: { types: ['Files'], files: [droppedFile], dropEffect: 'none', items: [] },
    });

    let dragoverResult!: Event;
    await act(async () => {
      section.dispatchEvent(dragoverEvent);
      dragoverResult = dragoverEvent;
    });
    await flush();

    // The browser default (opening the dropped file:// URL) must stay cancelled while loading.
    expect(dragoverResult.defaultPrevented).toBe(true);
    expect(container!.querySelector('.om-sa-drop-overlay')).toBeNull();

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: {
        types: ['Files'],
        files: [droppedFile],
        items: [{
          webkitGetAsEntry: () => ({
            isFile: true,
            isDirectory: false,
            name: 'disabled.png',
            file: (resolve: (f: File) => void) => resolve(droppedFile),
          }),
        }],
      },
    });
    await act(async () => { section.dispatchEvent(dropEvent); });
    await flush();

    expect(dropEvent.defaultPrevented).toBe(true);
    expect(uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(latestAttachments).toEqual([]);
    expect(container!.querySelector('.om-sa-drop-overlay')).toBeNull();
  });

  it('preserves an in-flight upload when a blank draft materializes in-place (same composerScopeKey) but clears completed blank-task attachments when switching to an existing chat', async () => {
    const upload = deferred<SuperAgentResourceAttachment>();
    uploadSuperAgentFile.mockImplementationOnce(() => upload.promise);
    let latestAttachments: SuperAgentResourceAttachment[] = [];
    let materializeInPlace!: () => void;
    let switchToExistingChat!: () => void;

    function Harness() {
      const [chat, setChat] = useState<SuperAgentChat | null>(null);
      const [routedChatId, setRoutedChatId] = useState<string | null>(null);
      const [scopeKey, setScopeKey] = useState(0);
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      latestAttachments = attachments;
      materializeInPlace = () => {
        setChat(makeChat('chat-created', 'Created in place'));
        setRoutedChatId('chat-created');
      };
      switchToExistingChat = () => {
        setChat(makeChat('chat-existing', 'Existing chat'));
        setRoutedChatId('chat-existing');
        setScopeKey(k => k + 1);
      };
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={chat}
            routedChatId={routedChatId}
            composerScopeKey={scopeKey}
            requestedMode="game"
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const fileInput = container!.querySelectorAll<HTMLInputElement>('input[type="file"]')[0]!;
    await act(async () => {
      triggerFileInput(fileInput, [new File([new Uint8Array([3])], 'hero.png', { type: 'image/png' })]);
    });
    await flush();

    // Blank draft materializes in-place without changing composerScopeKey.
    await act(async () => { materializeInPlace(); });
    await flush();
    await act(async () => { upload.resolve(makeAttachment('att-hero', 'hero.png')); });
    await flush();
    expect(latestAttachments.map(item => item.title)).toEqual(['hero.png']);

    // Switching to another existing chat increments composerScopeKey and clears previous attachments.
    await act(async () => { switchToExistingChat(); });
    await flush();
    expect(latestAttachments).toEqual([]);
  });

  it('keeps a reopened ResourcePickerPanel upload isolated from an abandoned prior upload', async () => {
    const uploadA = deferred<SuperAgentResourceAttachment>();
    const uploadB = deferred<SuperAgentResourceAttachment>();
    uploadSuperAgentFile
      .mockImplementationOnce(() => uploadA.promise)
      .mockImplementationOnce(() => uploadB.promise);
    const onAddItems = vi.fn();
    const onError = vi.fn();
    let setPickerOpen!: (next: boolean) => void;

    function PickerHarness() {
      const [open, setOpen] = useState(true);
      setPickerOpen = setOpen;
      return (
        <I18nProvider initialLocale="en">
          <ResourcePickerPanel
            open={open}
            selected={[]}
            onToggle={vi.fn()}
            onAddItems={onAddItems}
            onClear={vi.fn()}
            onError={onError}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<PickerHarness />); });
    await flush();

    const fileInput = container!.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      triggerFileInput(fileInput, [new File([new Uint8Array([1])], 'old.png', { type: 'image/png' })]);
    });
    await flush();

    await act(async () => { setPickerOpen(false); });
    await flush();
    await act(async () => { setPickerOpen(true); });
    await flush();

    await act(async () => {
      triggerFileInput(fileInput, [new File([new Uint8Array([2])], 'new.png', { type: 'image/png' })]);
    });
    await flush();

    // Abandoned upload A fails after reopen; it must not toast or unlock upload B.
    await act(async () => { uploadA.reject(new Error('network blip')); });
    await flush();
    expect(onError).not.toHaveBeenCalled();

    // Upload B succeeds cleanly.
    await act(async () => { uploadB.resolve(makeAttachment('att-new', 'new.png')); });
    await flush();
    expect(onAddItems).toHaveBeenCalledTimes(1);
    expect(onAddItems).toHaveBeenCalledWith([expect.objectContaining({ title: 'new.png' })]);
  });

  it('passes active chatId and aborts the in-flight upload AbortSignal on chat switch (OPEND-6430)', async () => {
    const uploadG1 = deferred<SuperAgentResourceAttachment>();
    const capturedOptions: Array<{ chatId?: string; signal?: AbortSignal } | undefined> = [];
    uploadSuperAgentFile.mockImplementationOnce((_file, _path, options) => {
      capturedOptions.push(options);
      return uploadG1.promise;
    });

    let switchToG2!: () => void;
    function Harness() {
      const [activeChat, setActiveChat] = useState(() => makeChat('11111111-1111-4111-8111-111111111111', 'G1'));
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      switchToG2 = () => {
        setActiveChat(makeChat('22222222-2222-4222-8222-222222222222', 'G2'));
        setAttachments([]);
      };
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={activeChat}
            routedChatId={activeChat.id}
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onNotify={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const fileInput = container!.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
    await act(async () => {
      triggerFileInput(fileInput, [new File([new Uint8Array([1, 2])], 'hero.png', { type: 'image/png' })]);
    });
    await flush();

    expect(capturedOptions).toHaveLength(1);
    expect(capturedOptions[0]?.chatId).toBe('11111111-1111-4111-8111-111111111111');
    expect(capturedOptions[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(capturedOptions[0]?.signal?.aborted).toBe(false);

    await act(async () => { switchToG2(); });
    await flush();

    expect(capturedOptions[0]?.signal?.aborted).toBe(true);
  });

  it('disables submit while an attachment batch upload is in progress so in-flight files are not dropped (OPEND-6676)', async () => {
    const uploadFirst = deferred<SuperAgentResourceAttachment>();
    const uploadSecond = deferred<SuperAgentResourceAttachment>();
    uploadSuperAgentFile
      .mockImplementationOnce(() => uploadFirst.promise)
      .mockImplementationOnce(() => uploadSecond.promise);
    const onSend = vi.fn(async () => true);

    function Harness() {
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={makeChat('chat-uploading', 'Uploading')}
            routedChatId="chat-uploading"
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
            selection={{ engine: 'codex', model: 'default', reasoning: 'default' }}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const fileInput = container!.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
    await act(async () => {
      triggerFileInput(fileInput, [
        new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }),
        new File([new Uint8Array([2])], 'b.png', { type: 'image/png' }),
      ]);
    });
    await flush();

    await act(async () => { uploadFirst.resolve(makeAttachment('att-a', 'a.png')); });
    await flush();

    // First file is attached while second is still uploading: submit button must remain disabled.
    const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    expect(sendBtn.disabled).toBe(true);
    await act(async () => { sendBtn.click(); });
    await flush();
    expect(onSend).not.toHaveBeenCalled();

    await act(async () => { uploadSecond.resolve(makeAttachment('att-b', 'b.png')); });
    await flush();

    expect(sendBtn.disabled).toBe(false);
  });

  it('does not restore a failed send draft into another conversation after switching chats (OPEND-6676)', async () => {
    const sendDeferred = deferred<boolean>();
    const onSend = vi.fn(() => sendDeferred.promise);
    let latestAttachments: SuperAgentResourceAttachment[] = [];
    let switchChat!: () => void;

    function Harness() {
      const [activeChat, setActiveChat] = useState(() => makeChat('chat-a', 'Chat A'));
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([
        makeAttachment('att-a', 'secret-a.png'),
      ]);
      const [draftSeed] = useState(() => ({ id: 101, text: 'Prompt from Chat A' }));
      latestAttachments = attachments;
      switchChat = () => setActiveChat(makeChat('chat-b', 'Chat B'));
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={activeChat}
            routedChatId={activeChat.id}
            draftSeed={draftSeed}
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
            selection={{ engine: 'codex', model: 'default', reasoning: 'default' }}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const sendBtn = container!.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => { sendBtn.click(); });
    await flush();
    expect(onSend).toHaveBeenCalledTimes(1);

    await act(async () => { switchChat(); });
    await flush();
    expect(latestAttachments).toEqual([]);

    // Original send fails after switching to Chat B: must NOT restore Chat A draft or attachments into Chat B.
    await act(async () => { sendDeferred.resolve(false); });
    await flush();

    expect(latestAttachments).toEqual([]);
    expect(container!.querySelector<HTMLElement>('[contenteditable="true"]')?.textContent?.trim() ?? '').toBe('');
  });

  it('retains already-uploaded attachments from the live composer batch when a later file fails (OPEND-6676)', async () => {
    uploadSuperAgentFile
      .mockResolvedValueOnce(makeAttachment('att-ok', 'first.png'))
      .mockRejectedValueOnce(new Error('Second file too large'));
    const onNotify = vi.fn();
    let latestAttachments: SuperAgentResourceAttachment[] = [];

    function Harness() {
      const [attachments, setAttachments] = useState<SuperAgentResourceAttachment[]>([]);
      latestAttachments = attachments;
      return (
        <I18nProvider initialLocale="en">
          <ConversationStream
            active
            chat={makeChat('chat-partial', 'Partial')}
            routedChatId="chat-partial"
            loading={false}
            loadFailed={false}
            sending={false}
            sidebarOpen={false}
            viewerOpen={false}
            counts={null}
            attachments={attachments}
            agents={[{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }]}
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
            onAttachmentsChange={setAttachments}
            onOpenArtifactId={vi.fn()}
            onPreviewAttachment={vi.fn()}
            onOpenFilePath={vi.fn()}
            onOpenWebUrl={vi.fn()}
            onCopyText={vi.fn()}
            onNotify={onNotify}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
            onError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<Harness />); });
    await flush();

    const fileInput = container!.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
    await act(async () => {
      triggerFileInput(fileInput, [
        new File([new Uint8Array([1])], 'first.png', { type: 'image/png' }),
        new File([new Uint8Array([2])], 'second.png', { type: 'image/png' }),
      ]);
    });
    await flush();

    // The successful file stays attached; the failed file is reported in the status list & toast instead of being attached.
    expect(latestAttachments.map(item => item.title)).toEqual(['first.png']);
    const inlineMentions = [...container!.querySelectorAll('.om-sa-inline-mention')].map(el => el.textContent?.trim());
    expect(inlineMentions).toEqual(['first.png']);
    const failedStatusRows = [...container!.querySelectorAll('.om-sa-upload-status-item[data-status="failed"]')];
    expect(failedStatusRows.map(el => el.textContent)).toEqual([expect.stringContaining('second.png')]);
    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('second.png'), 'error');
    expect(container!.querySelector<HTMLButtonElement>('[data-mention-trigger="plus"]')!.disabled).toBe(false);
  });

  it('retains already-uploaded items in ResourcePickerPanel when a later file fails (OPEND-6676)', async () => {
    uploadSuperAgentFile
      .mockResolvedValueOnce(makeAttachment('att-ok', 'first.png'))
      .mockRejectedValueOnce(new Error('Second file too large'));
    const onAddItems = vi.fn();
    const onError = vi.fn();
    const onUploaded = vi.fn();

    act(() => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ResourcePickerPanel
            open
            selected={[]}
            onToggle={vi.fn()}
            onAddItems={onAddItems}
            onClear={vi.fn()}
            onUploaded={onUploaded}
            onError={onError}
          />
        </I18nProvider>,
      );
    });
    await flush();

    const fileInput = container!.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      triggerFileInput(fileInput, [
        new File([new Uint8Array([1])], 'first.png', { type: 'image/png' }),
        new File([new Uint8Array([2])], 'second.png', { type: 'image/png' }),
      ]);
    });
    await flush();

    expect(onAddItems).toHaveBeenCalledTimes(1);
    expect(onAddItems).toHaveBeenCalledWith([expect.objectContaining({ id: 'att-ok', title: 'first.png' })]);
    expect(onUploaded).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('Second file too large');
  });
});
