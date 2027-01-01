// @vitest-environment happy-dom
import { act, useLayoutEffect, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { container, createTestRoot, gatewayRequest, generate, loadGateway, props, root } from '../motion/assetComposerTestSetup';
import { account, completeRedirect, startRedirect } from '../../tests/guestLoginTestHarness';
import { resetAccountSummaryCacheForTest } from '../motion/AccountSettings';
import { generationSubmission } from '../motion/chatOwner';
import { AssetComposer, type AssetDraft } from '../motion/AssetComposer';
import type { StudioCreation } from '../motion/CreativeWorkspace';
import { armGuestStudioAutoSubmit, clearGuestStudioAutoSubmit, hasPendingGuestStudioAutoSubmit,
  readPersistedStudioDrafts, savePersistedStudioDraft } from '../motion/authRecoveryStore';
import { hasUnsentStudioDrafts } from '../motion/studioDraftContent';
import { SignoutConfirmation } from '../motion/SignoutConfirmation';
import { desktopDraftStatus } from '../utils/desktopDrafts';
import HomeMediaComposer from './HomeMediaComposer';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { retireStudioDrafts } from '../motion/studioDraftSession';
import { beginPrivateOwnerVerification, setPrivateSwrIdentity } from '../motion/swrCache';
import { CreationHome } from './CreationHome';
import type { CreationType } from './CreationTypeMenu';

const model = 'opendesign:gpt-image-2.6-flare';
const prompt = 'Sunlit ceramic studio';
const imageKey = 'home-image/text-to-image';
vi.mock('../motion/FeaturedModelPreview', () => ({ SeedanceCover: () => null }));
vi.mock('../motion/monetization/ReturningUserUpsellBar', () => ({ ReturningUserUpsellBar: () => null }));
// Keep the real image form, login and one-shot submission hooks. Omit the library and job history.
vi.mock('../motion/AssetsPage', () => ({
  AssetsPage: ({ studio }: { studio: StudioCreation }) => {
    const [draft, setDraft] = useState<AssetDraft>(() => studio.initialDraft ?? {
      modality: 'image', model, prompt, references: [],
    });
    const studioRef = { current: studio };
    studioRef.current = studio;
    useLayoutEffect(() => {
      studioRef.current.remember?.(draft);
    }, [draft]);
    const rememberDraft: typeof setDraft = setDraft;
    return <div data-draft={studio.draftKey} data-model={studio.destination.model}>
      {studio.homeMediaControls?.feature}
      {studio.draftKey === imageKey || studio.draftKey?.startsWith('media-')
        ? <AssetComposer {...props} composerLayout="dock" draft={draft} setDraft={rememberDraft} studio={studio}
            onCreated={(job, batch, submittedDraft) => studio.homeMediaControls?.onJobs?.(batch ?? [job], submittedDraft)} />
        : <>
            <span data-prompt>{studio.initialDraft?.prompt ?? draft.prompt}</span>
            <button type="button" data-save-relight onClick={() => rememberDraft({
              modality: 'image', model, prompt: 'Fresh relight prompt',
              references: [{ reference: { assetId: 'ref-new', versionId: 'v2' }, name: 'ref-new.png' }],
            })}>Save relight</button>
            <button type="button" data-clear-relight onClick={() => rememberDraft({
              modality: 'image', model, prompt: '', references: [],
            })}>Clear relight</button>
          </>}
    </div>;
  },
}));

function Home({ guest = false, initialType, onJobs }: {
  guest?: boolean;
  initialType?: CreationType;
  onJobs?: (jobs: import('../../../shared/gateway').GenerationJob[], tool: import('../composer/mediaThreads').MediaTool) => void;
}) {
  const [type, change] = useState<CreationType>(initialType ?? (guest ? 'image' : 'agent'));
  const [visited, setVisited] = useState<Exclude<CreationType, 'agent'>[]>(() =>
    type === 'agent' ? [] : [type],
  );
  const handleChange = (next: CreationType) => {
    if (next !== 'agent') setVisited(prev => prev.includes(next) ? prev : [...prev, next]);
    change(next);
  };
  return <>
    <button type="button" data-switch-agent onClick={() => handleChange('agent')}>To Agent</button>
    <button type="button" data-switch-image onClick={() => handleChange('image')}>To Image</button>
    <CreationHome active composer={<div>Agent</div>} templates={null} examples={null}
      onHomePrompt={vi.fn()} onEnterMode={vi.fn()}
      media={{ type, guest, scrollRef: { current: null }, onChange: handleChange, onJobs, visited }} />
  </>;
}

async function reload() {
  await act(async () => root.unmount());
  createTestRoot();
}
async function showHome(guest = false) {
  await act(async () => root.render(<Home guest={guest} />));
}
afterEach(() => {
  clearGuestStudioAutoSubmit();
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(false);
  setCloudAuthHint(null);
  resetAccountSummaryCacheForTest();
  retireStudioDrafts();
  vi.restoreAllMocks();
});

it('restores a home image login after redirect and submits the saved draft only once', async () => {
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  setCloudAuthHint('guest');
  gatewayRequest.mockImplementation(() => new Promise(() => {}));
  generate.mockResolvedValue({ job: { id: 'home-result' } });
  await showHome(true);
  await vi.waitFor(() => expect(container.querySelector('.om-sa-send-btn')).toBeTruthy());
  const send = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  expect(send?.disabled).toBe(false);
  await act(async () => send.click());
  expect(assign).toHaveBeenCalledOnce();
  expect(generate).not.toHaveBeenCalled();
  expect(hasPendingGuestStudioAutoSubmit(imageKey)).toBe(true);
  expect(readPersistedStudioDrafts<AssetDraft>()[imageKey].prompt).toBe(prompt);
  await reload();
  gatewayRequest.mockImplementation(async route => route === 'account/summary'
    ? { ...account, authenticated: true, state: 'signed-in', plan: 'plus' } : undefined);
  resetAccountSummaryCacheForTest();
  setCloudAuthHint('authenticated');
  let loaded!: () => void;
  loadGateway.mockReturnValueOnce(new Promise(resolve => {
    loaded = () => resolve({
      mode: 'opendesign',
      models: [{ id: model, provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare',
        modality: 'image', mode: 'text-to-image', source: 'live' }],
      status: { providers: [{ id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
        mediaEntitlement: 'included' }], agents: [], routes: {}, capabilities: [] },
    });
  }));
  await completeRedirect();
  await showHome();
  expect(generate).not.toHaveBeenCalled();
  await act(async () => loaded());
  expect(container.querySelector('[data-draft]')?.getAttribute('data-draft')).toBe(imageKey);
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    action: 'generate', prompt,
    [generationSubmission]: expect.objectContaining({ binding: { owner: { user: account.user.id, workspace: account.activeWorkspace.id } } }),
  }), 'design');
  expect(hasPendingGuestStudioAutoSubmit(imageKey)).toBe(false);
  await reload();
  await showHome();
  expect(container.querySelector('[data-draft]')).toBeNull();
  expect(generate).toHaveBeenCalledOnce();
});

it.each([
  ['home-video/image-to-video', 'video'],
  ['home-image/relight', 'image'],
  ['home-music/speech', 'audio'],
])('opens the matching tool and model for %s only after an approved login', async (key, modality) => {
  savePersistedStudioDraft(key, { modality, model, prompt, references: [] });
  armGuestStudioAutoSubmit(key, model);
  startRedirect(key);
  await showHome();
  expect(container.querySelector('[data-draft]')).toBeNull();
  await reload();
  await completeRedirect();
  await showHome();
  await vi.waitFor(() => expect(container.querySelector('[data-draft]')).toBeTruthy());
  const form = container.querySelector<HTMLElement>('[data-draft]');
  expect(form?.dataset.draft).toBe(key);
  expect(form?.dataset.model).toBe(model);
  expect(form?.querySelector('[data-prompt]')?.textContent ?? form?.textContent).toContain(prompt);
});

it.each(['cancel', 'reload'] as const)('does not resume a guest submission on %s', async reason => {
  const url = location.href;
  try {
    savePersistedStudioDraft(imageKey, { modality: 'image', model, prompt, references: [] });
    armGuestStudioAutoSubmit(imageKey, model);
    startRedirect(imageKey);
    if (reason === 'cancel') history.replaceState(null, '', '?auth_cancelled=1');
    await completeRedirect({ navigation: reason === 'reload' ? 'reload' : 'navigate' });
    await showHome();
    expect(container.querySelector('[data-draft]')).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, '', url);
  }
});

it('keeps the newest relight prompt and references after reload instead of reverting to older All-in-one draft', async () => {
  savePersistedStudioDraft('home-image/text-to-image', { modality: 'image', model, prompt: 'Older all-in-one', references: [] });
  savePersistedStudioDraft('home-image/relight', {
    modality: 'image',
    model,
    prompt: 'Fresh relight prompt',
    references: [{ reference: { assetId: 'ref-new', versionId: 'v2' }, name: 'ref-new.png' }],
  });
  savePersistedStudioDraft('home-image/__shared__', {
    modality: 'image',
    prompt: 'Fresh relight prompt',
    references: [{ reference: { assetId: 'ref-new', versionId: 'v2' }, name: 'ref-new.png' }],
  });
  await act(async () => root.render(<Home initialType="image" />));
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])');
  expect(textarea?.value).toBe('Fresh relight prompt');
});

async function renderImageGeneration() {
  loadGateway.mockResolvedValue({
    mode: 'opendesign',
    models: [{ id: model, provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare',
      modality: 'image', mode: 'text-to-image', source: 'live' }],
    status: { providers: [{ id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
      mediaEntitlement: 'included' }], agents: [], routes: {}, capabilities: [] },
  });
  const onJobs = vi.fn();
  await act(async () => root.render(<Home initialType="image" onJobs={onJobs} />));
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn')?.disabled).toBe(false));
  const send = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  return { send, onJobs };
}

it.each(['same', 'different'])('reconciles hidden generation only for its owner after verification (%s owner)', async next => {
  const owner = { userId: 'first', workspaceId: 'team' };
  setPrivateSwrIdentity(owner);
  const late = Promise.withResolvers<unknown>();
  generate.mockReturnValueOnce(late.promise);
  const { send, onJobs } = await renderImageGeneration();
  await act(async () => { beginPrivateOwnerVerification(); send.click(); });
  expect(generate).not.toHaveBeenCalled();
  await act(async () => { setPrivateSwrIdentity(owner); send.click(); });
  expect(generate).toHaveBeenCalledOnce();
  await act(async () => container.querySelector<HTMLButtonElement>('[data-switch-agent]')!.click());
  await act(async () => { beginPrivateOwnerVerification(); });
  expect(readPersistedStudioDrafts()).toEqual({});
  await act(async () => {
    if (next === 'different') setPrivateSwrIdentity({ ...owner, workspaceId: 'other' });
    setPrivateSwrIdentity(owner);
  });
  await act(async () => container.querySelector<HTMLButtonElement>('[data-switch-image]')!.click());
  expect(send.disabled).toBe(next === 'same');
  await act(async () => late.resolve({ job: { id: 'late', state: 'queued' } }));
  expect(generate).toHaveBeenCalledOnce();
  if (next === 'same') {
    expect(onJobs).toHaveBeenCalledExactlyOnceWith([{ id: 'late', state: 'queued' }], expect.objectContaining({ kind: 'image' }));
    expect(container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe('');
  } else {
    expect(onJobs).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe(prompt);
  }
});

it('delivers accepted jobs and re-enables Send when hidden inside React Activity mid-submit', async () => {
  let resolveGenerate!: (value: { job: import('../../../shared/gateway').GenerationJob }) => void;
  generate.mockReturnValueOnce(new Promise(resolve => { resolveGenerate = resolve; }));
  const { send, onJobs } = await renderImageGeneration();
  await act(async () => { send.click(); });
  // Switch to Agent while generation request is still in-flight (hides HomeMediaComposer via <Activity mode="hidden">)
  await act(async () => { container.querySelector<HTMLButtonElement>('[data-switch-agent]')!.click(); });
  await act(async () => {
    resolveGenerate({
      job: {
        id: 'bg-activity-job', state: 'queued', modality: 'image', prompt,
        model: { id: model, label: 'GPT Image 2.6 Flare', provider: 'opendesign' },
        createdAt: 1, updatedAt: 1, phase: 'queued', assets: [], requestHash: 'h',
      } as unknown as import('../../../shared/gateway').GenerationJob,
    });
  });
  expect(onJobs).toHaveBeenCalledWith(
    [expect.objectContaining({ id: 'bg-activity-job' })],
    expect.objectContaining({ kind: 'image', scene: 'text-to-image' }),
  );
  // Switch back to Image and enter a new prompt: Send button must not be stuck disabled by busy=true
  // and the new prompt must resume persisting to sessionStorage.
  await act(async () => { container.querySelector<HTMLButtonElement>('[data-switch-image]')!.click(); });
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Follow-up prompt');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn')?.disabled).toBe(false);
  expect(readPersistedStudioDrafts<AssetDraft>()[imageKey]?.prompt).toBe('Follow-up prompt');
});

it('keeps newer edits made while a Create generation is pending and preserves desktop draft protection', async () => {
  let resolveGenerate!: (value: { job: import('../../../shared/gateway').GenerationJob }) => void;
  generate.mockReturnValueOnce(new Promise(resolve => { resolveGenerate = resolve; }));
  loadGateway.mockResolvedValue({
    mode: 'opendesign',
    models: [{ id: model, provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare',
      modality: 'image', mode: 'text-to-image', source: 'live' }],
    status: { providers: [{ id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
      mediaEntitlement: 'included' }], agents: [], routes: {}, capabilities: [] },
  });
  const onJobs = vi.fn();
  await act(async () => root.render(<SignoutConfirmation><Home initialType="image" onJobs={onJobs} /></SignoutConfirmation>));
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn')?.disabled).toBe(false));
  const send = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  await act(async () => { send.click(); });
  // Edit prompt while the generation request is still pending.
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Newer prompt while pending');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    resolveGenerate({
      job: {
        id: 'pending-edit-job', state: 'queued', modality: 'image', prompt,
        model: { id: model, label: 'GPT Image 2.6 Flare', provider: 'opendesign' },
        createdAt: 1, updatedAt: 1, phase: 'queued', assets: [], requestHash: 'h',
      } as unknown as import('../../../shared/gateway').GenerationJob,
    });
  });
  expect(onJobs).toHaveBeenCalledOnce();
  expect(textarea.value).toBe('Newer prompt while pending');
  expect(readPersistedStudioDrafts<AssetDraft>()[imageKey]?.prompt).toBe('Newer prompt while pending');
  expect(hasUnsentStudioDrafts(new Map(), false)).toBe(true);
  expect(desktopDraftStatus().state).toBe('unsaved');
});

it('preserves Create draft and stays on Create when the submitted job immediately fails', async () => {
  generate.mockResolvedValueOnce({
    job: {
      id: 'failed-immediate-job', state: 'failed', modality: 'image', prompt,
      model: { id: model, label: 'GPT Image 2.6 Flare', provider: 'opendesign' },
      createdAt: 1, updatedAt: 1, phase: 'failed', assets: [], requestHash: 'h',
    } as unknown as import('../../../shared/gateway').GenerationJob,
  });
  loadGateway.mockResolvedValue({
    mode: 'opendesign',
    models: [{ id: model, provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare',
      modality: 'image', mode: 'text-to-image', source: 'live' }],
    status: { providers: [{ id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
      mediaEntitlement: 'included' }], agents: [], routes: {}, capabilities: [] },
  });
  const onJobs = vi.fn();
  await act(async () => root.render(<SignoutConfirmation><Home initialType="image" onJobs={onJobs} /></SignoutConfirmation>));
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn')?.disabled).toBe(false));
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Preserve on immediate failure');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click(); });
  expect(onJobs).not.toHaveBeenCalled();
  expect(textarea.value).toBe('Preserve on immediate failure');
  expect(readPersistedStudioDrafts<AssetDraft>()[imageKey]?.prompt).toBe('Preserve on immediate failure');
});

it('retains media conversation follow-up drafts across unmount and reports unsaved desktop state', async () => {
  loadGateway.mockResolvedValue({
    mode: 'opendesign',
    models: [{ id: model, provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare',
      modality: 'image', mode: 'text-to-image', source: 'live' }],
    status: { providers: [{ id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
      mediaEntitlement: 'included' }], agents: [], routes: {}, capabilities: [] },
  });
  const renderThread = (threadId: string) => act(async () => root.render(
    <SignoutConfirmation>
      <HomeMediaComposer key={threadId} threadId={threadId} kind="image"
        tool={{ kind: 'image', scene: 'text-to-image' }}
        seed={{ modality: 'image', model, prompt: '', references: [] }}
        active guest={false} scrollRef={{ current: null }} onChange={vi.fn()} onJobs={vi.fn()} />
    </SignoutConfirmation>,
  ));
  await renderThread('thread-a');
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Follow-up in thread A');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(desktopDraftStatus().state).toBe('unsaved');
  expect(hasUnsentStudioDrafts(new Map(), false)).toBe(true);
  // Switch to another thread (unmounts thread A composer), then return to thread A.
  await renderThread('thread-b');
  expect(hasUnsentStudioDrafts(new Map(), false)).toBe(true);
  await renderThread('thread-a');
  expect(container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe('Follow-up in thread A');
  expect(desktopDraftStatus().state).toBe('unsaved');
});

it('preserves newer drafts across tool switches and editor remounts during pending submission', async () => {
  let resolveGenerate!: (value: { job: import('../../../shared/gateway').GenerationJob }) => void;
  generate.mockReturnValueOnce(new Promise(resolve => { resolveGenerate = resolve; }));
  loadGateway.mockResolvedValue({
    mode: 'opendesign',
    models: [{ id: model, provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare',
      modality: 'image', mode: 'text-to-image', source: 'live' }],
    status: { providers: [{ id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
      mediaEntitlement: 'included' }], agents: [], routes: {}, capabilities: [] },
  });
  const onJobs = vi.fn();
  await act(async () => root.render(<SignoutConfirmation><Home initialType="image" onJobs={onJobs} /></SignoutConfirmation>));
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn')?.disabled).toBe(false));
  await act(async () => { container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click(); });
  // Switch to Relight while the All-in-one request is pending and enter a newer prompt.
  await act(async () => { container.querySelector<HTMLButtonElement>('.om-creation-mode-trigger')!.click(); });
  await act(async () => { document.querySelector<HTMLElement>('[data-creation-option="relight"]')!.click(); });
  await act(async () => { container.querySelector<HTMLButtonElement>('[data-save-relight]')!.click(); });
  expect(desktopDraftStatus().state).toBe('unsaved');
  await act(async () => {
    resolveGenerate({
      job: {
        id: 'tool-switch-job', state: 'queued', modality: 'image', prompt,
        model: { id: model, label: 'GPT Image 2.6 Flare', provider: 'opendesign' },
        createdAt: 1, updatedAt: 1, phase: 'queued', assets: [], requestHash: 'h',
      } as unknown as import('../../../shared/gateway').GenerationJob,
    });
  });
  expect(onJobs).toHaveBeenCalledOnce();
  expect(readPersistedStudioDrafts<AssetDraft>()['home-image/__shared__']?.prompt).toBe('Fresh relight prompt');
  expect(readPersistedStudioDrafts<AssetDraft>()['home-image/relight']?.prompt).toBe('Fresh relight prompt');
  expect(hasUnsentStudioDrafts(new Map(), false)).toBe(true);
  expect(desktopDraftStatus().state).toBe('unsaved');
  // Clearing the prompt in Relight clears sibling in-memory drafts too so desktop immediately reports saved.
  await act(async () => { container.querySelector<HTMLButtonElement>('[data-clear-relight]')!.click(); });
  expect(hasUnsentStudioDrafts(new Map(), false)).toBe(false);
  expect(desktopDraftStatus().state).toBe('saved');
});

it('preserves newer drafts written in a remounted editor while an earlier submission finishes', async () => {
  let resolveGenerate!: (value: { job: import('../../../shared/gateway').GenerationJob }) => void;
  generate.mockReturnValueOnce(new Promise(resolve => { resolveGenerate = resolve; }));
  loadGateway.mockResolvedValue({
    mode: 'opendesign',
    models: [{ id: model, provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare',
      modality: 'image', mode: 'text-to-image', source: 'live' }],
    status: { providers: [{ id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
      mediaEntitlement: 'included' }], agents: [], routes: {}, capabilities: [] },
  });
  const onJobs = vi.fn();
  await act(async () => root.render(<SignoutConfirmation><Home initialType="image" onJobs={onJobs} /></SignoutConfirmation>));
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn')?.disabled).toBe(false));
  await act(async () => { container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click(); });
  // Simulate remounting the Create editor while the first request is still in flight.
  await reload();
  await act(async () => root.render(<SignoutConfirmation><Home initialType="image" onJobs={onJobs} /></SignoutConfirmation>));
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Edited after remount');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(readPersistedStudioDrafts<AssetDraft>()['home-image/__shared__']?.prompt).toBe('Edited after remount');
  await act(async () => {
    resolveGenerate({
      job: {
        id: 'remount-job', state: 'queued', modality: 'image', prompt,
        model: { id: model, label: 'GPT Image 2.6 Flare', provider: 'opendesign' },
        createdAt: 1, updatedAt: 1, phase: 'queued', assets: [], requestHash: 'h',
      } as unknown as import('../../../shared/gateway').GenerationJob,
    });
  });
  expect(onJobs).toHaveBeenCalledOnce();
  expect(readPersistedStudioDrafts<AssetDraft>()['home-image/__shared__']?.prompt).toBe('Edited after remount');
  expect(hasUnsentStudioDrafts(new Map(), false)).toBe(true);
  expect(desktopDraftStatus().state).toBe('unsaved');
});
