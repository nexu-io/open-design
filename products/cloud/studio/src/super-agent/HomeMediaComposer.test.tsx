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
    return <div data-draft={studio.draftKey} data-model={studio.destination.model}>
      {studio.draftKey === imageKey
        ? <AssetComposer {...props} composerLayout="dock" draft={draft} setDraft={setDraft} studio={studio} />
        : studio.initialDraft?.prompt}
    </div>;
  },
}));

function Home({ guest = false }: { guest?: boolean }) {
  const [type, change] = useState<CreationType>(guest ? 'image' : 'agent');
  return <CreationHome active composer={<div>Agent</div>} templates={null} examples={null}
    onHomePrompt={vi.fn()} onEnterMode={vi.fn()}
    media={{ type, guest, scrollRef: { current: null }, onChange: change, visited: type === 'agent' ? [] : [type] }} />;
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
  expect(form?.textContent).toBe(prompt);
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
