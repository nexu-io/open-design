// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { container, createTestRoot, gatewayRequest, generate, loadGateway, props, root } from '../motion/assetComposerTestSetup';
import { account, completeRedirect, startRedirect } from '../../tests/guestLoginTestHarness';
import { resetAccountSummaryCacheForTest } from '../motion/AccountSettings';
import { AssetComposer, type AssetDraft } from '../motion/AssetComposer';
import type { StudioCreation } from '../motion/CreativeWorkspace';
import { armGuestStudioAutoSubmit, clearGuestStudioAutoSubmit, hasPendingGuestStudioAutoSubmit,
  readPersistedStudioDrafts, savePersistedStudioDraft } from '../motion/authRecoveryStore';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { retireStudioDrafts } from '../motion/studioDraftSession';
import { setPrivateSwrIdentity } from '../motion/swrCache';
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
    const rememberDraft: typeof setDraft = next => setDraft(current => {
      const resolved = typeof next === 'function' ? next(current) : next;
      studio.remember?.(resolved);
      return resolved;
    });
    return <div data-draft={studio.draftKey} data-model={studio.destination.model}>
      {studio.homeMediaControls?.feature}
      {studio.draftKey === imageKey
        ? <AssetComposer {...props} composerLayout="dock" draft={draft} setDraft={rememberDraft} studio={studio}
            onCreated={(job, batch) => studio.homeMediaControls?.onJobs?.(batch ?? [job])} />
        : <>
            <span data-prompt>{studio.initialDraft?.prompt ?? draft.prompt}</span>
            <button type="button" data-save-relight onClick={() => rememberDraft({
              modality: 'image', model, prompt: 'Fresh relight prompt',
              references: [{ reference: { assetId: 'ref-new', versionId: 'v2' }, name: 'ref-new.png' }],
            })}>Save relight</button>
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
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'generate', prompt }));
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

it('delivers accepted jobs and re-enables Send when hidden inside React Activity mid-submit', async () => {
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
  await act(async () => root.render(<Home initialType="image" onJobs={onJobs} />));
  await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.om-sa-send-btn')?.disabled).toBe(false));
  const send = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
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
