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
import * as gates from './monetization/monetizationGateBus';
import { mediaEditorDestination, studioDestination } from './creativeStudios';
import { beginPrivateOwnerVerification, dispatchPrivateAccountChanged, getPrivateAccountLeaveEpoch, isVerifyingPrivateOwner, setPrivateSwrIdentity } from './swrCache';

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
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  generate.mockReset();
  vi.clearAllMocks();
  setPrivateSwrIdentity(owner);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  setPrivateSwrIdentity(null);
});

function composer(modality: 'image' | 'video' | 'audio', batchCount?: number) {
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
    const [draft, setDraft] = useState<AssetDraft>({ modality, prompt: '', references: [], batchCount });
    const [parameters, setParameters] = useState<Record<string, ParameterDraft>>({});
    const promptRef = useRef<HTMLTextAreaElement>(null);
    const props = { active: true, draft, setDraft, onCreated, onError };
    if (modality === 'audio') return <SoundComposer {...props} tabId="music" studio={{
      destination: studioDestination(findMediaStudio('sound')!, 'music', model.id),
      catalog: { catalog, failed: false, retry: vi.fn() }, remember: vi.fn(), chooseModel: vi.fn(),
    }} parameterDrafts={parameters} setParameterDrafts={setParameters} promptRef={promptRef} />;
    return <AssetComposer {...props} studio={batchCount ? {
      destination: mediaEditorDestination('text-to-image', model.id),
      catalog: { catalog, failed: false, retry: vi.fn() }, remember: vi.fn(), chooseModel: vi.fn(),
    } : undefined} mode="direct" onMode={vi.fn()} agentReferences={[]} setAgentReferences={vi.fn()}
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

async function start(render: ReturnType<typeof composer>) {
  await render();
  const prompt = container.querySelector('textarea')!;
  const button = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, 'Keep this draft');
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button.click());
  return { prompt, button };
}

it.each([
  ['same', 'during dispatch'],
  ['same', 'after dispatch'],
  ['same', 'with a balance refresh'],
  ['different', 'during dispatch'],
] as const)('reconciles a three-image batch for the %s owner after verification starts %s', async (next, timing) => {
  const second = Promise.withResolvers<unknown>();
  generate.mockImplementation(({ requestId }) => {
    if (generate.mock.calls.length === 2) {
      if (timing === 'during dispatch') beginPrivateOwnerVerification();
      return second.promise;
    }
    return { job: { id: requestId, state: 'queued' } };
  });
  const render = composer('image', 3);
  const { button, prompt } = await start(render);
  if (timing !== 'during dispatch') beginPrivateOwnerVerification();
  if (timing === 'with a balance refresh') await act(async () => dispatchPrivateAccountChanged(false));
  await render();
  expect(generate).toHaveBeenCalledTimes(timing === 'during dispatch' ? 2 : 3);
  setPrivateSwrIdentity(next === 'same' ? owner : { ...owner, workspaceId: 'other' });
  await render();
  if (next === 'same') expect(button.disabled).toBe(true);
  await act(async () => second.resolve({ job: { id: 'second', state: 'queued' } }));
  if (next === 'different') {
    expect(container.querySelector('textarea')?.value).toBe('');
    expect(onCreated).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(2);
    return;
  }
  await act(async () => button.click());
  expect(new Set(generate.mock.calls.map(([request]) => request.requestId)).size).toBe(3);
  expect(generate).toHaveBeenCalledTimes(3);
  expect(prompt.value).toBe('');
  expect(onCreated).toHaveBeenCalledTimes(3);
});

it('keeps the recovery callback valid after a transient retry failure', async () => {
  const gate = vi.spyOn(gates, 'handleMonetizationGateError').mockReturnValue(null);
  try {
    generate.mockRejectedValueOnce(new Error('Insufficient balance'))
      .mockRejectedValueOnce(new Error('Service unavailable'))
      .mockResolvedValue({ job: { id: 'accepted' } });
    await start(composer('image'));
    const recover = gate.mock.calls[0][1]!.onRecovered!;
    await act(async () => { await expect(recover()).rejects.toThrow('Service unavailable'); });
    await act(async () => { await recover('retry'); });
    expect(onCreated).toHaveBeenCalledTimes(1);
    await act(async () => { await recover('retry'); });
    expect(generate).toHaveBeenCalledTimes(3);
    expect(onCreated).toHaveBeenCalledExactlyOnceWith({ id: 'accepted' });
  } finally { gate.mockRestore(); }
});

it.each(['image', 'video', 'audio'] as const)('unlocks settled %s generation after verification and ignores late jobs after an owner change', async modality => {
  const hidden = Promise.withResolvers<unknown>();
  const late = Promise.withResolvers<unknown>();
  const fresh = Promise.withResolvers<unknown>();
  generate.mockReturnValueOnce(hidden.promise).mockReturnValueOnce(late.promise).mockReturnValueOnce(fresh.promise);
  const render = composer(modality);
  const { prompt, button } = await start(render);
  expect(generate).toHaveBeenCalledOnce();
  expect(button.disabled).toBe(true);
  beginPrivateOwnerVerification();
  await render();
  await act(async () => {
    if (modality === 'audio') hidden.reject(new DOMException('Verification pending', 'AbortError'));
    else hidden.resolve({ job: { id: 'hidden' } });
  });
  expect(onCreated).not.toHaveBeenCalled();
  setPrivateSwrIdentity(owner);
  await render();
  if (modality === 'audio') expect(onCreated).not.toHaveBeenCalled();
  else expect(onCreated).toHaveBeenCalledExactlyOnceWith({ id: 'hidden' });
  onCreated.mockClear();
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
  expect(button.disabled).toBe(true);
  await act(async () => button.click());
  expect(generate).toHaveBeenCalledTimes(2);
  setPrivateSwrIdentity({ ...owner, workspaceId: 'other' });
  const { button: freshButton } = await start(render);
  expect(generate).toHaveBeenCalledTimes(3);
  await act(async () => late.resolve({ job: { id: 'late' } }));
  expect(onCreated).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
  expect(freshButton.disabled).toBe(true);
  await act(async () => fresh.resolve({ job: { id: 'fresh' } }));
  expect(onCreated).toHaveBeenCalledExactlyOnceWith({ id: 'fresh' });
  expect(freshButton.disabled).toBe(false);
  beginPrivateOwnerVerification();
  await render();
  setPrivateSwrIdentity({ ...owner, userId: 'other' });
  await render();
  expect(container.querySelector('textarea')?.value).toBe('');
  expect(generate).toHaveBeenCalledTimes(3);
});

it('delivers a sound job accepted during verification exactly once', async () => {
  const result = Promise.withResolvers<unknown>();
  generate.mockReturnValueOnce(result.promise);
  const render = composer('audio');
  const { button } = await start(render);
  beginPrivateOwnerVerification();
  await render();
  await act(async () => dispatchPrivateAccountChanged(false));
  await act(async () => result.resolve({ job: { id: 'sound', state: 'queued' } }));
  expect(onCreated).not.toHaveBeenCalled();
  setPrivateSwrIdentity(owner);
  await render();
  expect(onCreated).toHaveBeenCalledExactlyOnceWith({ id: 'sound', state: 'queued' });
  expect(generate).toHaveBeenCalledOnce();
  expect(button.disabled).toBe(false);
});
