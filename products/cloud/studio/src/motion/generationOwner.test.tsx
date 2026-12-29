// @vitest-environment happy-dom
import { Activity, act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GatewayStatus, Model } from '../../../shared/gateway';
import { findMediaStudio } from '../../../shared/studio-catalog';
import { I18nProvider } from '../i18n/I18n';
import { AssetComposer, type AssetDraft } from './AssetComposer';
import { SoundComposer } from './SoundComposer';
import type { ParameterDraft } from './GenerationParameters';
import { studioDestination } from './creativeStudios';
import { beginPrivateOwnerVerification, getPrivateAccountLeaveEpoch, isVerifyingPrivateOwner, setPrivateSwrIdentity } from './swrCache';

const { generate, loadGateway } = vi.hoisted(() => ({ generate: vi.fn(), loadGateway: vi.fn() }));
vi.mock('./assetClient', () => ({ assetRequest: generate }));
vi.mock('./gatewayClient', () => ({ loadGateway, gatewayRequest: vi.fn(), invalidateGatewayCache: vi.fn() }));
vi.mock('./AssetConversation', () => ({ AssetConversation: () => null }));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({}) }));

const owner = { userId: 'first', workspaceId: 'team' };
const onCreated = vi.fn();
const onError = vi.fn();
let container: HTMLDivElement, root: Root;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  generate.mockReset();
  vi.clearAllMocks();
  setPrivateSwrIdentity(owner);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setPrivateSwrIdentity(null);
});

function composer(modality: 'image' | 'video' | 'audio') {
  const model: Model = modality === 'audio'
    ? { id: 'account:elevenlabs-music-v2', provider: 'account', modelId: 'elevenlabs-music-v2', label: 'Music', modality, source: 'live', mode: 'text-to-audio' }
    : { id: `codex:${modality}`, provider: 'codex', modelId: modality, label: modality, modality, source: 'builtin', mode: `text-to-${modality}` };
  const status: GatewayStatus = {
    providers: [{ id: model.provider, label: model.provider, available: true, enabled: true, configured: true,
      credentialSource: 'none', verification: 'verified', reason: '' }],
    agents: [], capabilities: [], routes: {},
  };
  const catalog = { models: [model], status };
  loadGateway.mockResolvedValue(catalog);
  function Editor() {
    const [draft, setDraft] = useState<AssetDraft>({ modality, prompt: '', references: [] });
    const [parameters, setParameters] = useState<Record<string, ParameterDraft>>({});
    const promptRef = useRef<HTMLTextAreaElement>(null);
    const props = { active: true, draft, setDraft, onCreated, onError };
    if (modality === 'audio') return <SoundComposer {...props} tabId="music" studio={{
      destination: studioDestination(findMediaStudio('sound')!, 'music', model.id),
      catalog: { catalog, failed: false, retry: vi.fn() }, remember: vi.fn(), chooseModel: vi.fn(),
    }} parameterDrafts={parameters} setParameterDrafts={setParameters} promptRef={promptRef} />;
    return <AssetComposer {...props} mode="direct" onMode={vi.fn()} agentReferences={[]} setAgentReferences={vi.fn()}
      jobs={[]} taskIds={{}} history={{ tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }}
      selectingTask={false} onNew={vi.fn()} onChatChanged={vi.fn()} onChatStarted={vi.fn()} onCancel={vi.fn()}
      onView={vi.fn()} onReference={vi.fn()} onClose={vi.fn()} />;
  }
  return () => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <Activity key={getPrivateAccountLeaveEpoch()} mode={isVerifyingPrivateOwner() ? 'hidden' : 'visible'}><Editor /></Activity>
    </I18nProvider>,
  ));
}

it.each(['image', 'video', 'audio'] as const)('unlocks %s generation after owner verification and ignores late jobs', async modality => {
  const hidden = Promise.withResolvers<unknown>();
  const late = Promise.withResolvers<unknown>();
  const fresh = Promise.withResolvers<unknown>();
  generate.mockReturnValueOnce(hidden.promise).mockReturnValueOnce(late.promise).mockReturnValueOnce(fresh.promise);
  const render = composer(modality);
  await render();
  const prompt = container.querySelector('textarea')!;
  const button = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, 'Keep this draft');
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button.click());
  expect(generate).toHaveBeenCalledOnce();
  expect(button.disabled).toBe(true);
  beginPrivateOwnerVerification();
  await render();
  await act(async () => {
    if (modality === 'audio') hidden.reject(new DOMException('Verification pending', 'AbortError'));
    else hidden.resolve({ job: { id: 'hidden' } });
  });
  setPrivateSwrIdentity(owner);
  await render();
  expect(container.querySelector('textarea')).toBe(prompt);
  expect(prompt.value).toBe('Keep this draft');
  expect(generate).toHaveBeenCalledOnce();
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(generate).toHaveBeenCalledTimes(2);
  beginPrivateOwnerVerification();
  await render();
  setPrivateSwrIdentity(owner);
  await render();
  expect(generate).toHaveBeenCalledTimes(2);
  await act(async () => button.click());
  expect(generate).toHaveBeenCalledTimes(3);
  await act(async () => late.resolve({ job: { id: 'late' } }));
  expect(onCreated).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
  expect(button.disabled).toBe(true);
  await act(async () => fresh.resolve({ job: { id: 'fresh' } }));
  expect(onCreated).toHaveBeenCalledExactlyOnceWith({ id: 'fresh' });
  expect(button.disabled).toBe(false);
  beginPrivateOwnerVerification();
  await render();
  setPrivateSwrIdentity({ ...owner, userId: 'other' });
  await render();
  expect(container.querySelector('textarea')?.value).toBe('');
  expect(generate).toHaveBeenCalledTimes(3);
});
