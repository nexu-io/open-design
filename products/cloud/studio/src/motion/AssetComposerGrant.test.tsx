// @vitest-environment happy-dom
import { createRoot, type Root } from 'react-dom/client';
import { loadReportingTransport } from './reporting';
import { OPENTV_API_PREFIX } from '../../../packages/opentv-contracts';
import { findMediaStudio } from '../../../shared/studio-catalog';
import { act, useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssetComposer, type AssetDraft } from './AssetComposer';
import { studioDestination } from './creativeStudios';
import type { Model, ProviderState } from '../../../shared/gateway';

const { generate, loadGateway, gatewayRequest, chrome, translate } = vi.hoisted(() => ({
  generate: vi.fn(), loadGateway: vi.fn(), gatewayRequest: vi.fn(), translate: vi.fn((text: string, _values?: Record<string, unknown>) => text),
  chrome: { openModelSettings: vi.fn(), openProviderSettings: vi.fn(), openAccountSettings: vi.fn(), openSubscriptionSettings: vi.fn() },
}));
vi.mock('./tracking', async importOriginal => ({ ...await importOriginal<typeof import('./tracking')>(), trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./assetClient', () => ({ assetRequest: generate }));
vi.mock('./gatewayClient', () => ({ loadGateway, gatewayRequest, invalidateGatewayCache: vi.fn() }));
vi.mock('./AssetConversation', () => ({ AssetConversation: () => null }));
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: translate }) }));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => chrome }));
const model: Model = { id: 'codex:image', provider: 'codex', modelId: 'image', label: 'Codex Image', modality: 'image', source: 'builtin', mode: 'text-to-image' };
let root: Root, container: HTMLDivElement;
const created = vi.fn();
const props: ComponentProps<typeof AssetComposer> = {
  active: true, draft: { modality: 'image', model: model.id, prompt: 'Continue the original', parameters: { size: '1536x1024', custom: { value: 7 } }, references: [] },
  setDraft: vi.fn(), agentReferences: [], setAgentReferences: vi.fn(), jobs: [], mode: 'direct', onMode: vi.fn(), taskIds: {},
  history: { tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }, selectingTask: false,
  onNew: vi.fn(), onChatChanged: vi.fn(), onChatStarted: vi.fn(), onCancel: vi.fn(), onView: vi.fn(), onReference: vi.fn(), onCreated: created, onError: vi.fn(), onClose: vi.fn(),
};
beforeEach(async () => { await loadReportingTransport(); vi.clearAllMocks(); loadGateway.mockResolvedValue({ models: [model], status: { providers: [{ id: 'codex', available: true }], routes: {} } }); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
async function openImageSettings() {
  const trigger = container.querySelector<HTMLButtonElement>('.om-image-settings-trigger')!;
  if (trigger.getAttribute('aria-expanded') !== 'true') await act(async () => trigger.click());
  return trigger;
}
function imageOptions(group: string) {
  return [...document.querySelectorAll<HTMLButtonElement>(`.om-sa-creation-settings [role="group"][aria-label="${group}"] button`)];
}

const reference = (id: string) => ({ reference: { assetId: id, versionId: 'v1' }, name: id });

const unifiedCloudProvider: ProviderState = {
  id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
  credentialSource: 'environment', verification: 'verified', reason: 'Unified OpenDesign platform gateway',
  mediaEntitlement: 'included',
};



const hostedSignupOffer = {
  enabled: true,
  defaultImageModelId: 'public_model_hosted_signup',
  models: [{
    publicModelId: 'public_model_hosted_signup', modelId: 'signup-image', requestKind: 'image_generations',
    parameters: {
      quality: { defaultValue: 'medium', allowedValues: ['low', 'medium'] },
      size: { defaultValue: '1024x1024', allowedValues: ['1024x1024'] },
    },
  }],
};

it.each([true, false])('uses the hosted public offer for one sign-in action and saves the draft (preview %s)', async guestPreview => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { subscribeEntitlementModal } = await import('./entitlementModalBus');
  const loginModule = await import('./accountLogin');
  const login = vi.spyOn(loginModule, 'startSignupGrantLogin').mockResolvedValue(undefined);
  const listeners = vi.fn();
  const unsubscribe = subscribeEntitlementModal(listeners);
  const remember = vi.fn();
  const draft: AssetDraft = { modality: 'image', prompt: 'An unchanged draft for sign-in', references: [] };
  const destination = studioDestination(findMediaStudio('design')!, 'text-to-image');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockImplementation(async (path: string) =>
    path === 'account/signup-grant-usage' ? hostedSignupOffer : { state: 'signed-out' });
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
      destination, guestPreview, remember, chooseModel: vi.fn(), catalog: {
        catalog: {
          mode: 'opendesign',
          models: guestPreview ? [] : [{
            id: 'opendesign:signup-image', provider: 'opendesign', modelId: 'signup-image',
            label: 'signup-image', modality: 'image', mode: 'text-to-image', source: 'live',
          }],
          status: { routes: {}, providers: guestPreview ? [] : [{ ...unifiedCloudProvider, mediaEntitlement: 'unknown' }], capabilities: [], agents: [] },
        },
        failed: false, retry: vi.fn(),
      },
    }} />));
    const cta = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(cta.textContent).toContain('Sign in for free images');
    expect(container.querySelector('.om-image-billing-notice')).toBeNull();
    expect(container.querySelectorAll('.om-creation-submit-button')).toHaveLength(1);
    const picker = container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
    expect(picker.textContent).toContain('signup-image');
    expect(picker.querySelector('[data-testid="picker-free-badge"]')).toBeTruthy();
    await act(async () => picker.click());
    expect(document.querySelector('[role="option"] [data-testid="picker-free-badge"]')).toBeTruthy();
    await act(async () => picker.click());
    await act(async () => cta.click());
    expect(login).toHaveBeenCalledExactlyOnceWith('studio_generate', 'creative_studio');
    expect(listeners).not.toHaveBeenCalled();
    expect(remember).toHaveBeenCalledWith(draft, { persist: true });
    expect(container.querySelector('textarea')?.value).toBe(draft.prompt);
    expect(generate).not.toHaveBeenCalled();
  } finally {
    login.mockRestore();
    unsubscribe();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it.each([
  ['0.005', 'active', false, false, true],
  ['0.005', 'active', false, false, true, null, '15', false, false, true],
  ['0.005', 'active', true, false, true, null, '0', false, true],
  ['0.03', 'active', false, false],
  ['0.005', 'active', true, false],
  ['0.005', 'active', true, true],
  ['0', 'exhausted', false, false],
  ['0', 'expired', false, false],
  ['0', 'exhausted', false, false, false, null, '15'],
  ['0', 'expired', false, false, false, null, '15'],
  ['0', 'ineligible', false, false, false, null, '30.38'],
  ['0', 'ineligible', false, false, false, null, '30.38', true],
  ['0', 'exhausted', false, false, false, null, '15', true],
  ['0.005', 'active', false, false, false, '2000-01-01T00:00:00Z'],
] as const)('uses the hosted signup policy for %s, %s (warning %s, locked settings %s)', async (balanceUsd, status, showWarning, checkLocks, withReference = false, expiresAt = null, wallet = balanceUsd, ordinaryAccess = false, referenceGrant = false, legacyPaid = false) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { generationOptions } = await import('../../../shared/generation-options');
  const tracking = await import('./trackingV2');
  const views = vi.spyOn(tracking, 'trackV2ElementViewedWithEntryId');
  const clicks = vi.spyOn(tracking, 'trackV2ElementClicked');
  const base: Model = {
    id: 'opendesign:signup-image', provider: 'opendesign', modelId: 'signup-image',
    label: 'Configured image', source: 'live', modality: 'image', mode: 'text-to-image',
    ...(referenceGrant ? { supportsImageReference: false, supportsSignupGrantReference: true } : { supportsImageReference: true, maxInputImages: 1 }),
    nativeOptions: { quality: { values: ['low', 'medium', 'high'], default: 'high' }, sizes: { values: ['1024x1024', '1536x1024'], default: '1536x1024' } },
  };
  const live = { ...base, generationOptions: generationOptions(base) };
  const active = status === 'active' && !expiresAt;
  const destination = studioDestination(findMediaStudio('design')!, 'text-to-image', base.id);
  const draft: AssetDraft = { modality: 'image', prompt: 'Create a poster with the actual balance', references: withReference ? [reference('input')] : [] };
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  // A workspace that never received a grant has no personal model catalog.
  const offer = status === 'ineligible' ? { enabled: true, defaultImageModelId: null, models: [] } : referenceGrant
    ? { ...hostedSignupOffer, models: hostedSignupOffer.models.map(model => ({
      ...model, textToImage: false, imageToImage: true, maxInputImages: 1, maxOutputImages: 1,
    })) }
    : hostedSignupOffer;
  gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'hosted-trial-user' }, billing: {
    plan: 'free', balanceUsd: wallet, hasBalance: Number(wallet) > 0,
    signupGrantUsage: { ...offer, status, balanceUsd, expiresAt },
  } });
  generate.mockResolvedValue({ job: { id: 'hosted-signup-job' } });
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
      destination, remember: vi.fn(), chooseModel: vi.fn(), catalog: {
        catalog: { mode: 'opendesign', models: active || ordinaryAccess ? [live] : [], status: {
          routes: {}, providers: [{
            ...unifiedCloudProvider, available: active || ordinaryAccess || status === 'ineligible',
            mediaEntitlement: (withReference && !referenceGrant && !legacyPaid) || ordinaryAccess ? 'included' : 'not-included',
            ...(legacyPaid ? { entitledModelIds: [base.id] } : {}),
            ...(status === 'ineligible' && !ordinaryAccess ? { signupGrantState: 'none' as const, entitledModelIds: [] } : {}),
          }], capabilities: [], agents: [],
        } }, failed: false, retry: vi.fn(),
      },
    }} />));
    if (active && (!withReference || referenceGrant)) expect(container.querySelector('.om-image-billing-notice')).toBeNull();
    expect(Boolean(container.querySelector('[data-testid="trial-low-upgrade-bar"]'))).toBe(showWarning);
    expect(Boolean(container.querySelector('[data-testid="picker-free-badge"]'))).toBe(active && (!withReference || referenceGrant));
    if (checkLocks) {
      const modelPicker = container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
      await act(async () => modelPicker.click());
      const lockedModel = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(row => row.dataset.locked === 'true')!;
      expect(lockedModel).toBeTruthy();
      await act(async () => lockedModel.click());
      expect(open).toHaveBeenCalledTimes(1);
      expect(generate).not.toHaveBeenCalled();
      open.mockClear();
      await openImageSettings();
      const lockedQuality = imageOptions('Quality').find(row => row.textContent === 'high' && row.dataset.locked === 'true')!;
      expect(lockedQuality).toBeTruthy();
      await act(async () => lockedQuality.click());
      expect(open).toHaveBeenCalledTimes(1);
      expect(generate).not.toHaveBeenCalled();
      open.mockClear();
    }
    const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    if (status === 'ineligible' && !ordinaryAccess) {
      expect(container.querySelector('.om-dock-model-slot')?.textContent).toContain('No active signup gift remains.');
      expect(submit.disabled).toBe(false);
    }
    await act(async () => submit.click());
    if (ordinaryAccess) {
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate.mock.calls[0][0]).not.toHaveProperty('requireSignupGrant');
      expect(open).not.toHaveBeenCalled();
    } else if (referenceGrant) {
      expect(views.mock.calls.some(([event]) => event.element === 'free_generate')).toBe(false);
      expect(clicks.mock.calls.some(([event]) => event.element === 'free_generate')).toBe(false);
      expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        model: base.id, requireSignupGrant: true, references: [{ assetId: 'input', versionId: 'v1' }],
        parameters: expect.objectContaining({ quality: 'medium', size: '1024x1024' }),
      }), 'design');
      expect(open).not.toHaveBeenCalled();
    } else if (withReference) {
      expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        model: base.id, references: [{ assetId: 'input', versionId: 'v1' }],
      }), 'design');
      expect(generate.mock.calls[0][0]).not.toHaveProperty('requireSignupGrant');
    } else if (active) {
      expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        model: base.id, requireSignupGrant: true, parameters: expect.objectContaining({ quality: 'medium', size: '1024x1024' }),
      }), 'design');
      expect(open).not.toHaveBeenCalled();
    } else {
      expect(generate).not.toHaveBeenCalled();
      expect(open).toHaveBeenCalledWith(expect.stringContaining('targetPath=%2Fpricing'), '_blank', 'noopener,noreferrer');
      expect(container.querySelector('textarea')?.value).toBe(draft.prompt);
      expect(submit.textContent).toContain('Upgrade to Plus');
      expect(container.textContent).not.toContain('Configure a provider or sign in to use media models.');
      expect(container.textContent).toContain(status === 'expired' || expiresAt ? 'Your signup gift has expired.' : 'No active signup gift remains.');
      // ODC-145: Free $0 / exhausted grant must expose both Upgrade and Wallet Top-up exits while preserving draft.
      const topUpBtn = container.querySelector<HTMLButtonElement>('[data-testid="grant-exhausted-topup"]');
      expect(topUpBtn).not.toBeNull();
      open.mockClear();
      await act(async () => topUpBtn!.click());
      expect(open).toHaveBeenCalledWith(expect.stringContaining('billing=recharge'), '_blank', 'noopener,noreferrer');
      expect(container.querySelector('textarea')?.value).toBe(draft.prompt);
    }
  } finally {
    views.mockRestore();
    clicks.mockRestore();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    open.mockRestore();
  }
});

it.each([
  ['free', 'high', '1024x1024', 1],
  ['plus', 'high', '1024x1024', 1],
  ['plus', 'medium', '1024x1024', 2],
  ['pro', 'medium', '1536x1024', 1],
  ['max', 'medium', '1024x1024', 1],
] as const)('preserves %s access with active credit for restored %s / %s settings', async (plan, quality, size, batchCount) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { generationOptions } = await import('../../../shared/generation-options');
  const base: Model = {
    id: 'opendesign:signup-image', provider: 'opendesign', modelId: 'signup-image',
    label: 'Configured image', source: 'live', modality: 'image', mode: 'text-to-image',
    nativeOptions: { quality: { values: ['low', 'medium', 'high'], default: 'medium' }, sizes: { values: ['1024x1024', '1536x1024'], default: '1024x1024' } },
  };
  const destination = studioDestination(findMediaStudio('design')!, 'text-to-image', base.id);
  const draft: AssetDraft = {
    modality: 'image', model: base.id, prompt: 'Restore my image settings', batchCount, references: [], parameters: { quality, size },
  };
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'upgraded-user' }, billing: {
    plan, balanceUsd: '10', hasBalance: true,
    signupGrantUsage: { ...hostedSignupOffer, status: 'active', balanceUsd: '0.005', expiresAt: null },
  } });
  generate.mockResolvedValue({ job: { id: 'upgraded-job' } });
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
      destination, remember: vi.fn(), chooseModel: vi.fn(), catalog: {
        catalog: { mode: 'opendesign', models: [{ ...base, generationOptions: generationOptions(base) }], status: {
          routes: {}, providers: [{ ...unifiedCloudProvider, plan, mediaEntitlement: plan === 'free' ? 'not-included' : 'included' }], capabilities: [], agents: [],
        } }, failed: false, retry: vi.fn(),
      },
    }} />));
    const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    await act(async () => submit.click());
    if (plan === 'free') {
      expect(open).toHaveBeenCalledTimes(1);
      expect(generate).not.toHaveBeenCalled();
      return;
    }
    expect(open).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(batchCount);
    for (const [request] of generate.mock.calls) {
      expect(request).toMatchObject({ model: base.id, parameters: expect.objectContaining({ quality, size }) });
      expect(request).not.toHaveProperty('requireSignupGrant');
    }
    expect(container.querySelector('[data-testid="trial-low-upgrade-bar"]')).toBeNull();
    expect(container.querySelector('[data-testid="picker-free-badge"]')).toBeNull();
    await openImageSettings();
    const high = imageOptions('Quality').find(row => row.textContent === 'high');
    expect(high).toBeTruthy();
    expect(high?.dataset.locked).not.toBe('true');
  } finally {
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    open.mockRestore();
  }
});

it.each([
  ['free', 'text-to-image', 'image'],
  ['go', 'image-edit', 'image'],
  ['free', 'text-to-video', 'video'],
  ['go', 'image-to-video', 'video'],
] as const)('keeps %s previews locked in OpenGame %s before account hydration', async (plan, scene, modality) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { mediaEditorDestination } = await import('./creativeStudios');
  const modelPickerMenu = await import('./ModelPickerMenu');
  const clicks = vi.spyOn(await import('./trackingV2'), 'trackV2ElementClicked').mockReturnValue('disabled');
  const openPricing = vi.spyOn(modelPickerMenu, 'openModelPickerPricing').mockImplementation(() => {});
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockReturnValue(new Promise(() => {}));
  const image = modality === 'image';
  const preview: Model = {
    id: 'opendesign:preview', provider: 'opendesign', modelId: 'preview', label: 'Preview model', source: 'builtin',
    modality, mode: image ? 'text-to-image' : 'text-to-video', supportsImageReference: true, maxInputImages: 1,
    generationOptions: { delivery: 'provider', fields: [{ key: image ? 'quality' : 'ratio', label: image ? 'Quality' : 'Aspect ratio',
      kind: 'choice', choices: (image ? ['medium', 'high'] : ['16:9', '4:3']).map(value => ({ value, label: value })) },
      ...(image ? [{ key: 'background', label: 'Background', kind: 'choice' as const, choices: [{ value: 'opaque', label: 'Opaque' }] }] : []),
    ] },
  };
  const provider: ProviderState = { ...unifiedCloudProvider, available: false, plan, mediaEntitlement: 'not-included' };
  const chooseModel = vi.fn();
  const draft = { modality, prompt: 'Ocean sunset', references: scene.startsWith('image-') ? [reference('source')] : [] };
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
      catalog: { catalog: { mode: 'opendesign', models: [preview], status: { routes: {}, providers: [provider], agents: [], capabilities: [] } }, failed: false, retry: vi.fn() },
      chooseModel, remember: vi.fn(), destination: mediaEditorDestination(scene, preview.id),
    }} />));
    expect(container.querySelector('[data-testid="studio-free-gate"]')).toBeNull();
    const trigger = container.querySelector<HTMLButtonElement>(image ? '.om-image-settings-trigger' : 'button[aria-label="Generation model"]')!;
    expect(trigger).toBeTruthy();
    expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
    await act(async () => trigger.click());
    const row = document.querySelector<HTMLButtonElement>('[role="option"][data-locked="true"]')!;
    expect(row).toBeTruthy();
    const options = document.querySelectorAll('[role="option"]');
    expect(options.length).toBeGreaterThan(1);
    expect([...options].every(option => option.getAttribute('data-locked') === 'true')).toBe(true);
    await act(async () => row.click());
    expect(openPricing).toHaveBeenCalledWith(expect.objectContaining({ modality }));
    expect(clicks).toHaveBeenCalledWith(expect.objectContaining({
      hook_id: 'model_switcher_gate', entry_id: openPricing.mock.calls[0][0]?.entryId,
    }), { studio: image ? 'design' : 'motion', workType: image ? 'design' : 'motion' });
    if (image) await openImageSettings();
    else await act(async () => container.querySelector<HTMLButtonElement>('.om-video-param-strip')!.click());
    const parameterChoice = () => [...document.querySelectorAll<HTMLButtonElement>('[role="group"] button')]
      .find(button => button.textContent === (image ? 'Smart' : '4:3'))!;
    const choice = parameterChoice();
    expect(choice.dataset.locked).toBe('true');
    expect(choice.querySelector('svg')).toBeTruthy();
    await act(async () => choice.click());
    expect(openPricing).toHaveBeenCalledTimes(2);
    if (!image) {
      await act(async () => container.querySelector<HTMLButtonElement>('.om-video-batch-stepper [aria-label="Next"]')!.click());
      expect(openPricing).toHaveBeenCalledTimes(3);
    }
    expect(container.querySelector('textarea')?.value).toBe(draft.prompt);
    expect(props.setDraft).not.toHaveBeenCalled();
    expect(chooseModel).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();

    const included = { ...unifiedCloudProvider, plan: 'pro' };
    await act(async () => root.render(<AssetComposer key="included" {...props} draft={draft} studio={{
      catalog: { catalog: { mode: 'opendesign', models: [{ ...preview, source: 'live' }], status: { routes: {}, providers: [included], agents: [], capabilities: [] } }, failed: false, retry: vi.fn() },
      chooseModel, remember: vi.fn(), destination: mediaEditorDestination(scene, preview.id),
    }} />));
    if (image) await openImageSettings();
    else await act(async () => container.querySelector<HTMLButtonElement>('.om-video-param-strip')!.click());
    expect(parameterChoice().dataset.locked).toBeUndefined();
    openPricing.mockClear();
    await act(async () => parameterChoice().click());
    expect(openPricing).not.toHaveBeenCalled();
  } finally {
    clicks.mockRestore();
    openPricing.mockRestore();
    vi.unstubAllGlobals();
    setCachedCloudDisklessMode(null);
    resetAccountSummaryCacheForTest();
  }
});

it.each([
  ['free', 'relight', 'direction', 'left', 'Backlight', 'back'],
  ['go', 'video-camera-control', 'movement', 'push-in', 'Orbit', 'orbit'],
  ['free', 'video-multi-shot', 'shots', '3', '4 shots', '4'],
] as const)('gates %s preview feature controls in %s until the model is runnable', async (plan, scene, key, initial, label, next) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { mediaEditorDestination, supportsScene } = await import('./creativeStudios');
  const { guestMediaCatalog } = await import('./guestMediaCatalog');
  const modelPickerMenu = await import('./ModelPickerMenu');
  const openPricing = vi.spyOn(modelPickerMenu, 'openModelPickerPricing').mockImplementation(() => {});
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockReturnValue(new Promise(() => {}));
  try {
    const destination = mediaEditorDestination(scene);
    const preview = guestMediaCatalog.models.find(model => supportsScene(model, destination.scene))!;
    const field = scene === 'relight' ? 'relight' : 'videoChoices';
    const draft: AssetDraft = {
      modality: preview.modality, prompt: 'Ocean sunset', references: scene === 'relight' ? [reference('source')] : [],
      [field]: { [key]: initial }, capabilityOptions: { [key]: initial },
    };
    const original = structuredClone(draft);
    const render = (provider: ProviderState, models: Model[]) => act(async () => root.render(
      <AssetComposer {...props} draft={draft} studio={{
        destination: { ...destination, model: preview.id }, chooseModel: vi.fn(), remember: vi.fn(),
        catalog: { catalog: { mode: 'opendesign', models, status: { routes: {}, providers: [provider], agents: [], capabilities: [] } }, failed: false, retry: vi.fn() },
      }} />,
    ));
    const changeFeature = async () => {
      if (scene === 'relight') {
        const trigger = container.querySelector<HTMLButtonElement>('.om-relight-trigger')!;
        if (trigger.getAttribute('aria-expanded') !== 'true') await act(async () => trigger.click());
      } else {
        const control = scene === 'video-camera-control' ? 'Camera movement' : 'Shot count';
        await act(async () => container.querySelector<HTMLElement>(`[role="combobox"][aria-label="${control}"]`)!.click());
      }
      const selector = scene === 'relight' ? '.om-relight-popover [role="group"] button' : '[data-slot="select-item"]';
      const option = [...document.querySelectorAll<HTMLElement>(selector)].find(item => item.textContent === label)!;
      await act(async () => option.click());
    };

    await render({ ...unifiedCloudProvider, plan, available: false, mediaEntitlement: 'not-included' }, []);
    await changeFeature();
    expect(openPricing).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ modality: draft.modality }));
    expect(props.setDraft).not.toHaveBeenCalled();
    expect(draft).toEqual(original);
    expect(generate).not.toHaveBeenCalled();

    openPricing.mockClear();
    await render({ ...unifiedCloudProvider, plan: 'pro' }, [{ ...preview, source: 'live' }]);
    await changeFeature();
    expect(openPricing).not.toHaveBeenCalled();
    expect(props.setDraft).toHaveBeenCalledOnce();
    const [update] = vi.mocked(props.setDraft).mock.calls[0];
    expect(typeof update === 'function' ? update(draft) : update).toEqual({
      ...original, [field]: { [key]: next }, capabilityOptions: { [key]: next },
    });
  } finally {
    openPricing.mockRestore();
    vi.unstubAllGlobals();
    setCachedCloudDisklessMode(null);
    resetAccountSummaryCacheForTest();
  }
});

it.each([
  ['opengame', 'go', true],
  ['opengame', 'plus', false],
  ['opengame', 'pro', false],
  ['opengame', 'max', false],
  ['opengame', 'ultra', false],
  ['openmotion', 'go', false],
] as const)('preserves the live route in a partial %s %s catalog', async (product, plan, supplement) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { guestMediaCatalog } = await import('./guestMediaCatalog');
  const live: Model = { ...guestMediaCatalog.models.find(item => item.modality === 'image' && item.mode === 'text-to-image')!, source: 'live', imageAccess: 'catalog' };
  const provider: ProviderState = {
    ...unifiedCloudProvider, plan, mediaEntitlement: plan === 'go' ? 'not-included' : 'included', entitledModelIds: [live.id],
  };
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', product);
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'partial' }, billing: {
    plan, signupGrantUsage: provider.mediaEntitlement === 'included'
      ? { ...hostedSignupOffer, status: 'active', balanceUsd: '1', expiresAt: null } : undefined,
  } });
  try {
    const models = [live];
    await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'Sunset', references: [] }} studio={{
      catalog: { catalog: { mode: 'opendesign', models, status: { routes: { image: live.id }, providers: [provider], agents: [], capabilities: [] } }, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(), remember: vi.fn(), destination: mediaEditorDestination('text-to-image', live.id),
    }} />));
    await openImageSettings();
    expect(Boolean(document.querySelector('[role="option"][data-locked="true"]'))).toBe(supplement);
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.getAttribute('data-locked')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(false);
    expect(models).toEqual([live]);
  } finally {
    vi.unstubAllGlobals();
    setCachedCloudDisklessMode(null);
    resetAccountSummaryCacheForTest();
  }
});

it.each(['free', 'go', 'pro'] as const)('keeps the Seedance 2.6 ratio for one reference image on %s', async plan => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { guestMediaCatalog } = await import('./guestMediaCatalog');
  const id = 'opendesign:doubao-seedance-2-6-261215';
  const model = guestMediaCatalog.models.find(item => item.id === id)!;
  const locked = plan !== 'pro';
  const provider: ProviderState = {
    ...unifiedCloudProvider, plan, available: !locked, mediaEntitlement: locked ? 'not-included' : 'included',
  };
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockReturnValue(new Promise(() => {}));
  try {
    const draft: AssetDraft = {
      modality: 'video', prompt: 'Stone arch', parameters: { ratio: '9:16', duration: 10 },
      references: [{ name: 'Reference', reference: { assetId: 'arch', versionId: 'v1', role: 'reference' } }],
    };
    await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
      destination: mediaEditorDestination('text-to-video', id), chooseModel: vi.fn(), remember: vi.fn(),
      catalog: { failed: false, retry: vi.fn(), catalog: {
        mode: 'opendesign', models: locked ? [] : [{ ...model, source: 'live' }],
        status: { providers: [provider], agents: [], capabilities: [], routes: {} },
      } },
    }} />));
    expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(locked);
    const summary = container.querySelector('.om-video-param-strip')!.textContent;
    expect(summary).toContain('9:16');
    expect(summary).not.toContain('Follows first frame');
  } finally {
    vi.unstubAllGlobals();
    setCachedCloudDisklessMode(null);
    resetAccountSummaryCacheForTest();
  }
});

it.each([
  ['ultra_400', 'unknown', true, '8K', 0.3402],
  ['ultra_400', 'unknown', true, '4K', 0],
  ['free', 'not-included', false, '8K', undefined],
  [undefined, 'unknown', true, '8K', undefined],
  ['unknown', 'unknown', true, '8K', undefined],
  ['free', 'not-included', true, '8K', 0.3402],
] as const)('handles unknown grant image estimates for %s (%s, wallet %s) at %s', async (plan, mediaEntitlement, hasWalletBalance, resolution, costUsd) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { setCloudFeatureOverridesForTest } = await import('../utils/cloudFeatures');
  const { generationOptions } = await import('../../../shared/generation-options');
  const image: Model = {
    ...model, id: 'opendesign:nano-banana-3', provider: 'opendesign', modelId: 'nano-banana-3', label: 'Nano Banana 3', source: 'live',
    nativeOptions: { profiles: { generations: {
      profiles: [{ aspect_ratio: '1:1', resolution: '4K' }, { aspect_ratio: '1:1', resolution: '8K' }],
      default: { aspect_ratio: '1:1', resolution: '4K' },
    } } },
  };
  const billing = { plan, mediaEntitlement, hasBalance: hasWalletBalance, hasWalletBalance };
  const provider: ProviderState = {
    ...unifiedCloudProvider, ...billing, signupGrantState: 'unknown', signupGrantOnlyModelIds: [],
    entitledModelIds: [image.id],
  };
  const destination = studioDestination(findMediaStudio('design')!, 'text-to-image');
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ opentvCloud: true });
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'estimate-user' }, activeWorkspace: { id: 'workspace' }, billing });
  vi.useFakeTimers();
  const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ exact: true, waived: costUsd === 0, batchCount: 1, costUsd }));
  translate.mockImplementation((text, values) => text.replace('{amount}', String(values?.amount)));
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={{
      modality: 'image', model: image.id, prompt: 'A blue cat', references: [], parameters: { aspect_ratio: '1:1', resolution },
    }} studio={{
      destination, remember: vi.fn(), chooseModel: vi.fn(), catalog: {
        catalog: {
          mode: 'opendesign', models: [{ ...image, generationOptions: generationOptions(image) }],
          status: { routes: { image: image.id }, providers: [provider], capabilities: [], agents: [] },
        },
        failed: false, retry: vi.fn(),
      },
    }} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    const notice = container.querySelector('.om-image-billing-notice');
    if (costUsd === undefined) {
      expect(request).not.toHaveBeenCalled();
      expect(notice?.textContent).toBe('Resolutions outside your plan are billed per use.');
    } else {
      expect(request).toHaveBeenCalledWith(OPENTV_API_PREFIX + '/models/estimate', expect.anything());
      expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toMatchObject({ model: image.modelId, resolution });
      expect(notice?.textContent).toContain(costUsd ? '$0.3402' : 'No extra charge for this generation.');
    }
  } finally {
    translate.mockReset();
    request.mockRestore();
    vi.useRealTimers();
    resetAccountSummaryCacheForTest();
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
  }
});

it.each(['ineligible', 'exhausted', 'expired'] as const)('unlocks /create/text-to-image for Free workspace with spendable wallet balance ($1.70) when signup grant is %s (OPEND-8625)', async (grantStatus) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { generationOptions } = await import('../../../shared/generation-options');
  const flareBase: Model = {
    id: 'opendesign:gpt-image-2.6-flare', provider: 'opendesign', modelId: 'gpt-image-2.6-flare',
    label: 'GPT Image 2.6 Flare', source: 'live', supportsImageReference: true, maxInputImages: 4, modality: 'image', mode: 'text-to-image',
    nativeOptions: { quality: { values: ['low', 'medium', 'high'], default: 'medium' }, sizes: { values: ['1024x1024', '1536x1024'], default: '1024x1024' } },
  };
  const proBase: Model = {
    id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5',
    label: 'Seedream 5.5', source: 'live', supportsImageReference: true, maxInputImages: 1, modality: 'image', mode: 'text-to-image',
    nativeOptions: { sizes: { values: ['1K', '2K'], default: '1K' } },
  };
  const flare = { ...flareBase, generationOptions: generationOptions(flareBase) };
  const proModel = { ...proBase, generationOptions: generationOptions(proBase) };
  const destination = studioDestination(findMediaStudio('design')!, 'text-to-image');
  const draft: AssetDraft = { modality: 'image', prompt: 'A blue cat in warm studio lighting', references: [] };
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({
    authenticated: true,
    user: { id: 'free-wallet-user' },
    billing: {
      plan: 'free',
      mediaEntitlement: 'not-included',
      balanceUsd: '1.70',
      walletBalanceUsd: '1.70',
      hasBalance: true,
      hasWalletBalance: true,
      signupGrantUsage: {
        enabled: true,
        status: grantStatus,
        balanceUsd: '0',
        expiresAt: grantStatus === 'expired' ? '2020-01-01T00:00:00Z' : null,
        defaultImageModelId: null,
        models: [],
      },
    },
  });
  generate.mockResolvedValue({ job: { id: 'wallet-payg-job' } });
  const freeWalletProvider: ProviderState = {
    ...unifiedCloudProvider,
    available: true,
    plan: 'free',
    mediaEntitlement: 'not-included',
    hasBalance: true,
    hasWalletBalance: true,
    signupGrantState: grantStatus === 'ineligible' ? 'none' : grantStatus,
    entitledModelIds: [],
  };
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
      destination, remember: vi.fn(), chooseModel: vi.fn(), catalog: {
        catalog: {
          mode: 'opendesign',
          models: [flare, proModel],
          status: { routes: { image: flare.id }, providers: [freeWalletProvider], capabilities: [], agents: [] },
        },
        failed: false, retry: vi.fn(),
      },
    }} />));
    const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(submit.disabled).toBe(false);
    expect(submit.textContent).not.toContain('Upgrade to Plus');
    expect(container.textContent).not.toContain('No active signup gift remains.');
    expect(container.textContent).not.toContain('Your signup gift has expired.');
    expect(container.querySelector('[data-testid="grant-exhausted-topup"]')).toBeNull();
    expect(container.querySelector('[data-testid="trial-low-upgrade-bar"]')).toBeNull();

    expect(container.querySelector('.om-image-billing-notice')?.textContent).toBe('Resolutions outside your plan are billed per use.');
    expect(generate).not.toHaveBeenCalled();

    // Models in picker must not show Plus / Pro / Max locks when unlocked by wallet balance.
    await openImageSettings();
    const modelOptions = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(modelOptions.length).toBeGreaterThanOrEqual(2);
    expect(modelOptions.every(option => option.dataset.locked !== 'true')).toBe(true);

    await act(async () => submit.click());
    expect(open).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0][0]).toMatchObject({ action: 'generate', modality: 'image', model: flare.id, prompt: draft.prompt });
    expect(generate.mock.calls[0][0]).not.toHaveProperty('requireSignupGrant');
  } finally {
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    open.mockRestore();
  }
});

it('unlocks video and audio asset generation for Free workspace with positive wallet balance (OPEND-8625)', async () => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { resolveSoundModels } = await import('./SoundComposer');
  const videoModel: Model = {
    id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan 2.7',
    source: 'live', modality: 'video', mode: 'text-to-video',
    generationOptions: { delivery: 'provider', fields: [{ key: 'ratio', label: 'Aspect ratio', kind: 'choice', choices: [{ value: '16:9', label: '16:9' }] }] },
  };
  const audioModel: Model = {
    id: 'opendesign:elevenlabs-music-v2', provider: 'opendesign', modelId: 'elevenlabs-music-v2', label: 'ElevenLabs Music',
    source: 'live', modality: 'audio', mode: 'text-to-audio', audioKind: 'music',
  };
  const freeWalletProvider: ProviderState = {
    ...unifiedCloudProvider,
    available: true,
    plan: 'free',
    mediaEntitlement: 'not-included',
    hasBalance: true,
    hasWalletBalance: true,
    signupGrantState: 'none',
    entitledModelIds: [],
  };
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({
    authenticated: true,
    user: { id: 'free-wallet-av-user' },
    billing: { plan: 'free', mediaEntitlement: 'not-included', balanceUsd: '1.70', walletBalanceUsd: '1.70', hasBalance: true, hasWalletBalance: true },
  });
  generate.mockResolvedValue({ job: { id: 'wallet-video-job' } });
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', prompt: 'Ocean waves', references: [] }} studio={{
      destination: mediaEditorDestination('text-to-video'),
      remember: vi.fn(),
      chooseModel: vi.fn(),
      catalog: {
        catalog: { mode: 'opendesign', models: [videoModel], status: { routes: { video: videoModel.id }, providers: [freeWalletProvider], capabilities: [], agents: [] } },
        failed: false, retry: vi.fn(),
      },
    }} />));
    const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(submit.disabled).toBe(false);
    expect(container.querySelector('[data-testid="studio-free-gate"]')).toBeNull();
    await act(async () => submit.click());
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0][0]).toMatchObject({ modality: 'video', model: videoModel.id });

    // Shared audio resolver must also treat live audio models as runnable under Free wallet balance.
    const soundDestination = studioDestination(findMediaStudio('sound')!, 'music');
    const soundResolved = resolveSoundModels({
      destination: soundDestination,
      remember: vi.fn(),
      chooseModel: vi.fn(),
      catalog: {
        catalog: { mode: 'opendesign', models: [audioModel], status: { routes: { audio: audioModel.id }, providers: [freeWalletProvider], capabilities: [], agents: [] } },
        failed: false, retry: vi.fn(),
      },
    }, 'music');
    expect(soundResolved.available.map(m => m.id)).toEqual([audioModel.id]);
    expect(soundResolved.selected?.id).toBe(audioModel.id);
  } finally {
    vi.unstubAllGlobals();
    setCachedCloudDisklessMode(null);
    resetAccountSummaryCacheForTest();
  }
});

it('clears the /create/text-to-image prompt after successful submit while preserving it on failure, block, or concurrent edit (OPEND-8626)', async () => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const liveImage: Model = {
    id: 'opendesign:gpt-image-2.6-flare', provider: 'opendesign', modelId: 'gpt-image-2.6-flare',
    label: 'GPT Image 2.6 Flare', source: 'live', modality: 'image', mode: 'text-to-image',
  };
  const destination = studioDestination(findMediaStudio('design')!, 'text-to-image', liveImage.id);
  const studioProp = {
    destination,
    remember: vi.fn(),
    chooseModel: vi.fn(),
    catalog: {
      catalog: { mode: 'opendesign' as const, models: [liveImage], status: { routes: { image: liveImage.id }, providers: [unifiedCloudProvider], capabilities: [], agents: [] } },
      failed: false,
      retry: vi.fn(),
    },
  };
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'clear-user' }, billing: { plan: 'plus', mediaEntitlement: 'included', balanceUsd: '10', hasBalance: true } });

  let latestDraft!: AssetDraft;
  let updateDraft!: ComponentProps<typeof AssetComposer>['setDraft'];
  function Harness({ initialPrompt }: { initialPrompt: string }) {
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'image', model: liveImage.id, prompt: initialPrompt, references: [] });
    latestDraft = draft;
    updateDraft = setDraft;
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} studio={studioProp} />;
  }

  try {
    // 1. Successful submission clears the prompt so the user can type the next one immediately.
    generate.mockResolvedValueOnce({ job: { id: 'cat-job-1' } });
    await act(async () => root.render(<Harness initialPrompt="A blue cat" />));
    expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('A blue cat');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    expect(created).toHaveBeenCalledWith({ id: 'cat-job-1' });
    expect(latestDraft.prompt).toBe('');
    expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('');

    // 2. Failed submission preserves the prompt draft for retry.
    generate.mockRejectedValueOnce(new Error('Upstream timeout'));
    await act(async () => updateDraft(current => ({ ...current, prompt: 'Keep me on failure' })));
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    expect(latestDraft.prompt).toBe('Keep me on failure');
    expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Keep me on failure');

    // 3. Blocked submission (e.g. grant-restricted quality) preserves the prompt draft.
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      const restrictedModel: Model = {
        ...liveImage,
        id: 'opendesign:signup-image',
        modelId: 'signup-image',
        nativeOptions: { quality: { values: ['low', 'medium', 'high'], default: 'high' }, sizes: { values: ['1024x1024'], default: '1024x1024' } },
      };
      const { generationOptions } = await import('../../../shared/generation-options');
      const liveRestricted = { ...restrictedModel, generationOptions: generationOptions(restrictedModel) };
      resetAccountSummaryCacheForTest();
      gatewayRequest.mockResolvedValue({
        authenticated: true,
        user: { id: 'restricted-user' },
        billing: {
          plan: 'free',
          mediaEntitlement: 'not-included',
          balanceUsd: '0.05',
          hasBalance: true,
          hasWalletBalance: false,
          signupGrantUsage: { ...hostedSignupOffer, status: 'active', balanceUsd: '0.05', expiresAt: null },
        },
      });
      function BlockedHarness() {
        const [draft, setDraft] = useState<AssetDraft>({
          modality: 'image', model: liveRestricted.id, prompt: 'Keep me when blocked', parameters: { quality: 'high', size: '1024x1024' }, references: [],
        });
        latestDraft = draft;
        return <AssetComposer {...props} draft={draft} setDraft={setDraft} studio={{
          destination: studioDestination(findMediaStudio('design')!, 'text-to-image', liveRestricted.id),
          remember: vi.fn(),
          chooseModel: vi.fn(),
          catalog: {
            catalog: {
              mode: 'opendesign',
              models: [liveRestricted],
              status: {
                routes: { image: liveRestricted.id },
                providers: [{ ...unifiedCloudProvider, plan: 'free', mediaEntitlement: 'not-included', hasWalletBalance: false }],
                capabilities: [],
                agents: [],
              },
            },
            failed: false,
            retry: vi.fn(),
          },
        }} />;
      }
      await act(async () => root.render(<BlockedHarness key="blocked" />));
      await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
      expect(open).toHaveBeenCalledTimes(1);
      expect(latestDraft.prompt).toBe('Keep me when blocked');
      expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Keep me when blocked');
    } finally {
      open.mockRestore();
    }

    // 4. New edits typed while a submission is in-flight are not wiped when that earlier request resolves.
    resetAccountSummaryCacheForTest();
    gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'clear-user' }, billing: { plan: 'plus', mediaEntitlement: 'included', balanceUsd: '10', hasBalance: true } });
    await act(async () => root.render(<Harness key="inflight" initialPrompt="First prompt" />));
    let resolveInFlight!: (value: unknown) => void;
    generate.mockImplementationOnce(() => new Promise(done => { resolveInFlight = done; }));
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    await act(async () => updateDraft(current => ({ ...current, prompt: 'Second prompt typed while waiting' })));
    await act(async () => resolveInFlight({ job: { id: 'cat-job-2' } }));
    expect(latestDraft.prompt).toBe('Second prompt typed while waiting');
    expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Second prompt typed while waiting');

    // 5. Non-prompt edits made while submitting (e.g. changing size) still clear the submitted prompt while keeping the new parameters.
    await act(async () => root.render(<Harness key="inflight-param" initialPrompt="Clear after param change" />));
    let resolveParamInFlight!: (value: unknown) => void;
    generate.mockImplementationOnce(() => new Promise(done => { resolveParamInFlight = done; }));
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    await act(async () => updateDraft(current => ({ ...current, parameters: { ...current.parameters, aspect_ratio: '16:9' } })));
    await act(async () => resolveParamInFlight({ job: { id: 'cat-job-3' } }));
    expect(latestDraft.prompt).toBe('');
    expect(latestDraft.parameters).toMatchObject({ aspect_ratio: '16:9' });

    // 6. Free workspace with positive wallet balance does not flash Upgrade to Plus while catalog is still loading.
    resetAccountSummaryCacheForTest();
    gatewayRequest.mockResolvedValue({
      authenticated: true,
      user: { id: 'wallet-loading-user' },
      billing: {
        plan: 'free',
        mediaEntitlement: 'not-included',
        balanceUsd: '1.70',
        walletBalanceUsd: '1.70',
        hasBalance: true,
        hasWalletBalance: true,
        signupGrantUsage: { ...hostedSignupOffer, status: 'ineligible', balanceUsd: '0', expiresAt: null },
      },
    });
    function LoadingWalletHarness() {
      const [draft, setDraft] = useState<AssetDraft>({
        modality: 'image', model: '', prompt: 'Waiting on catalog', parameters: {}, references: [],
      });
      return <AssetComposer {...props} draft={draft} setDraft={setDraft} studio={{
        destination: studioDestination(findMediaStudio('design')!, 'text-to-image'),
        remember: vi.fn(),
        chooseModel: vi.fn(),
        catalog: { catalog: undefined, failed: false, retry: vi.fn() },
      }} />;
    }
    await act(async () => root.render(<LoadingWalletHarness key="loading-wallet" />));
    const loadingSubmit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(loadingSubmit.textContent).not.toContain('Upgrade to Plus');
    expect(container.textContent).not.toContain('No active signup gift remains.');
  } finally {
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it.each(['resolution', 'size'])('enforces account resolution limits for a preselected %s field', async key => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const { closeMonetizationGate, getMonetizationGateSnapshot } = await import('./monetization/monetizationGateBus');
  closeMonetizationGate();

  const gptImage2Base: Model = {
    id: 'account:gpt-image-2',
    provider: 'account',
    modelId: 'gpt-image-2',
    label: 'GPT Image 2',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '16:9', resolution: '2k' },
            { aspect_ratio: '1:1', resolution: '1k' },
            { aspect_ratio: '1:1', resolution: '2k' },
          ],
          default: { aspect_ratio: '16:9', resolution: '2k' },
        },
      },
    },
  };
  const settings = generationOptions(gptImage2Base)!;
  const gptImage2: Model = key === 'size'
    ? { ...gptImage2Base, nativeOptions: { sizes: { values: ['1024x1024', '2048x2048'], default: '2048x2048' } },
      generationOptions: { ...settings, fields: [{ key: 'size', label: 'Resolution', kind: 'choice', default: '2048x2048',
        choices: ['1024x1024', '2048x2048'].map(value => ({ value, label: value })) }] } }
    : { ...gptImage2Base, generationOptions: settings };
  const plusCatalog = {
    models: [gptImage2],
    status: {
      routes: { image: gptImage2.id },
      providers: [{ id: 'account', label: 'OpenDesign', available: true, plan: 'plus', mediaEntitlement: 'included' as const, imageResolutionLimits: { default: '4K' as const, models: { 'gpt-image-2': '1K' as const } } }],
    },
  };

  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'image', model: gptImage2.id, prompt: 'Porcelain cup', references: [], parameters: key === 'size' ? { size: '2048x2048' } : {} }}
    studio={{
      catalog: { catalog: plusCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(),
      remember: vi.fn(),
      destination: mediaEditorDestination('text-to-image'),
    }}
  />));

  await openImageSettings();
  const locked2k = imageOptions('Resolution').find(el => /2K|2048/.test(el.textContent ?? ''))!;
  expect(locked2k).toBeTruthy();
  expect(locked2k.dataset.locked).toBe('true');
  await act(async () => locked2k.click());

  expect(getMonetizationGateSnapshot()).toMatchObject({ kind: 'resolution' });
  if (key === 'resolution') expect(getMonetizationGateSnapshot()).toMatchObject({ resolutionLabel: '2K' });
  closeMonetizationGate();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(getMonetizationGateSnapshot()).toMatchObject({ kind: 'resolution' });
  expect(document.querySelector('.om-image-settings-popover')).toBeNull();
  expect(generate).not.toHaveBeenCalled();
  closeMonetizationGate();
});

it('emits deduplicated V2 element_viewed and paired element_clicked for Free Generate, and stays silent when grant is inactive', async () => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { generationOptions } = await import('../../../shared/generation-options');
  const trackingV2 = await import('./trackingV2');
  const viewedSpy = vi.spyOn(trackingV2, 'trackV2ElementViewedWithEntryId').mockImplementation(props => ({
    status: 'queued',
    entryId: props.entry_id,
  }));
  const clickedSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
  const base: Model = {
    id: 'opendesign:signup-image', provider: 'opendesign', modelId: 'signup-image',
    label: 'Configured image', source: 'live', supportsImageReference: true, maxInputImages: 1, modality: 'image', mode: 'text-to-image',
    nativeOptions: { quality: { values: ['low', 'medium', 'high'], default: 'medium' }, sizes: { values: ['1024x1024', '1536x1024'], default: '1024x1024' } },
  };
  const live = { ...base, generationOptions: generationOptions(base) };
  const destination = studioDestination(findMediaStudio('design')!, 'text-to-image', base.id);
  const draft: AssetDraft = { modality: 'image', prompt: 'A glowing paper lantern', references: [] };
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({
    authenticated: true,
    user: { id: 'hosted-free-v2-user' },
    billing: {
      plan: 'free',
      balanceUsd: '0.1',
      hasBalance: true,
      signupGrantUsage: { ...hostedSignupOffer, status: 'active', balanceUsd: '0.1', expiresAt: null },
    },
  });
  generate.mockResolvedValue({ job: { id: 'hosted-signup-v2-job' } });
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
      destination, remember: vi.fn(), chooseModel: vi.fn(), catalog: {
        catalog: { mode: 'opendesign', models: [live], status: {
          routes: {}, providers: [{ ...unifiedCloudProvider, mediaEntitlement: 'not-included' }], capabilities: [], agents: [],
        } }, failed: false, retry: vi.fn(),
      },
    }} />));

    const freeViews = viewedSpy.mock.calls.filter(([p]) => p.element === 'free_generate');
    expect(freeViews).toHaveLength(1);
    expect(freeViews[0]?.[0]).toMatchObject({
      page: 'studio',
      scene: 'image',
      area: 'composer',
      element: 'free_generate',
      hook_id: 'free_limit_gate',
    });
    expect(freeViews[0]?.[1]).toMatchObject({
      studio: 'design',
      workType: 'design',
      viewKey: `free_generate:${base.id}`,
    });
    const entryId = freeViews[0]?.[0].entry_id;
    expect(entryId).toBeTruthy();

    const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(submit.textContent).toContain('Free Generate');
    await act(async () => submit.click());

    const freeClicks = clickedSpy.mock.calls.filter(([p]) => p.element === 'free_generate');
    expect(freeClicks).toHaveLength(1);
    expect(freeClicks[0]?.[0]).toMatchObject({
      page: 'studio',
      scene: 'image',
      area: 'composer',
      element: 'free_generate',
      option_value: 'signup_image',
      hook_id: 'free_limit_gate',
      entry_id: entryId,
    });
    expect(freeClicks[0]?.[1]).toMatchObject({ studio: 'design', workType: 'design' });

    // Inactive grant (paid Plus user) emits neither free_generate view nor click.
    viewedSpy.mockClear();
    clickedSpy.mockClear();
    resetAccountSummaryCacheForTest();
    gatewayRequest.mockResolvedValue({
      authenticated: true,
      user: { id: 'hosted-plus-v2-user' },
      billing: {
        plan: 'plus',
        balanceUsd: '10',
        hasBalance: true,
        signupGrantUsage: { ...hostedSignupOffer, status: 'exhausted', balanceUsd: '0', expiresAt: null },
      },
    });
    await act(async () => root.render(<AssetComposer key="plus-user" {...props} draft={draft} studio={{
      destination, remember: vi.fn(), chooseModel: vi.fn(), catalog: {
        catalog: { mode: 'opendesign', models: [live], status: {
          routes: {}, providers: [{ ...unifiedCloudProvider, plan: 'plus', mediaEntitlement: 'included' }], capabilities: [], agents: [],
        } }, failed: false, retry: vi.fn(),
      },
    }} />));
    const plusSubmit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    await act(async () => plusSubmit.click());
    expect(viewedSpy.mock.calls.filter(([p]) => p.element === 'free_generate')).toHaveLength(0);
    expect(clickedSpy.mock.calls.filter(([p]) => p.element === 'free_generate')).toHaveLength(0);
  } finally {
    viewedSpy.mockRestore();
    clickedSpy.mockRestore();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it.each(['text-only', 'reference-only', 'one-reference'] as const)('guards %s signup drafts independently of paid editing', async mode => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { generationOptions } = await import('../../../shared/generation-options');
  const { creationModels, attachableReferenceLimit } = await import('./creationModels');
  const base: Model = {
    id: 'opendesign:signup-image', provider: 'opendesign', modelId: 'signup-image', imageAccess: 'grant',
    label: 'Trial image', source: 'live', modality: 'image', mode: 'text-to-image',
    supportsImageReference: true, maxInputImages: 8,
    nativeOptions: { edits: true, quality: { values: ['low', 'medium', 'high'], default: 'medium' } },
  };
  const destination = studioDestination(findMediaStudio('design')!, 'text-to-image', base.id);
  const usage = { ...hostedSignupOffer, status: 'active', balanceUsd: '0.2', expiresAt: null,
    models: [{ ...hostedSignupOffer.models[0], requestKind: 'image_generations', textToImage: mode !== 'reference-only',
      imageToImage: mode !== 'text-only', maxInputImages: 3, maxOutputImages: 1 }] } as const;
  const catalog = { mode: 'opendesign' as const, models: [{ ...base, generationOptions: generationOptions(base) }],
    status: { routes: {}, providers: [{ ...unifiedCloudProvider, mediaEntitlement: 'not-included' as const,
      signupGrantState: 'active' as const, entitledModelIds: [base.id] }], capabilities: [], agents: [] } };
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'trial-user' }, billing: {
    plan: 'free', balanceUsd: '15', hasBalance: true, signupGrantUsage: usage,
  } });
  try {
    const references = mode === 'text-only' ? [reference('a')] : mode === 'one-reference' ? [reference('a'), reference('b')] : [];
    await act(async () => root.render(<AssetComposer {...props}
      draft={{ modality: 'image', model: base.id, prompt: 'Restore draft', references }}
      studio={{ destination, remember: vi.fn(), chooseModel: vi.fn(), catalog: { catalog, failed: false, retry: vi.fn() } }} />));
    await openImageSettings();
    expect(imageOptions('Output count')).toHaveLength(0);
    if (mode === 'reference-only') {
      const quality = imageOptions('Quality');
      expect(quality.find(el => el.textContent === 'medium')).toBeTruthy();
      expect(quality.find(el => el.textContent === 'medium')?.dataset.locked).not.toBe('true');
      expect(quality.find(el => el.textContent === 'high')?.dataset.locked).toBe('true');
    }
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    expect(generate).not.toHaveBeenCalled();
    const resolved = creationModels(catalog, 'image', base.id, destination, 0, undefined, { ...usage, models: [...usage.models] });
    expect(attachableReferenceLimit(resolved, destination.scene)).toBe(mode === 'text-only' ? 0 : 1);
  } finally {
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(false);
  }
});

it.each([
  ['pro', 'included', undefined],
  ['ultra_400', 'unknown', 'unknown'],
  ['unknown', 'unknown', 'unknown'],
] as const)('shows the workspace video billing notice below Generate for a team member on %s', async (plan, mediaEntitlement, signupGrantState) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { setCloudFeatureOverridesForTest } = await import('../utils/cloudFeatures');
  const { generationOptions } = await import('../../../shared/generation-options');
  const video: Model = {
    id: 'opendesign:sample-video', provider: 'opendesign', modelId: 'sample-video', label: 'Sample video',
    source: 'live', modality: 'video', mode: 'text-to-video',
    nativeOptions: { durations: [5, 10], resolutions: ['720p', '1080p'], ratios: ['16:9'] },
  };
  const billing = { plan, mediaEntitlement, hasBalance: true };
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ opentvCloud: true });
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'member' }, activeWorkspace: { id: 'workspace', role: 'member' }, billing });
  vi.useFakeTimers();
  const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ exact: false, waived: false, batchCount: 1, costUsd: 0.25 }));
  translate.mockImplementation((text, values) => text.replace('{amount}', String(values?.amount)));
  try {
    await act(async () => root.render(<AssetComposer {...props} draft={{
      modality: 'video', model: video.id, prompt: 'A sunset', references: [],
    }} studio={{
      destination: studioDestination(findMediaStudio('cinema')!, 'text-to-video'), remember: vi.fn(), chooseModel: vi.fn(),
      catalog: {
        catalog: {
          mode: 'opendesign', models: [{ ...video, generationOptions: generationOptions(video) }],
          status: { routes: { video: video.id }, providers: [{ ...unifiedCloudProvider, ...billing, signupGrantState }], capabilities: [], agents: [] },
        },
        failed: false, retry: vi.fn(),
      },
    }} />));
    expect(container.querySelector('.om-video-param-strip')?.textContent).toContain('5s');
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    if (plan === 'unknown') {
      expect(request).not.toHaveBeenCalled();
      expect(container.querySelector('.om-video-sidebar-submit [role="status"]')?.textContent).toBe('Video settings outside your plan are billed per use.');
      return;
    }
    expect(request).toHaveBeenCalledWith(OPENTV_API_PREFIX + '/models/estimate', expect.anything());
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
      nodeType: 'video', model: video.modelId, durationSec: 5, resolution: '720p', aspectRatio: '16:9', inputImages: 0, batchCount: 1,
    });
    expect(container.querySelector('.om-video-sidebar-submit [role="status"]')?.textContent).toContain('Estimated total: $0.25');

    request.mockResolvedValueOnce(Response.json({ exact: true, waived: true, batchCount: 2, costUsd: 0 }));
    await act(async () => container.querySelector<HTMLButtonElement>('.om-video-param-strip')!.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.om-video-settings-popover .om-option-pill')]
      .find(button => button.textContent === '10s')!.click());
    expect(container.textContent).not.toContain('$0.25');
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Resolution"] [role="option"]')]
      .find(button => button.textContent?.trim() === '1080p')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('.om-video-batch-stepper [aria-label="Next"]')!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toMatchObject({ durationSec: 10, resolution: '1080p', batchCount: 2 });
    expect(container.querySelector('.om-video-sidebar-submit [role="status"]')?.textContent).toBe('No extra charge for this generation.');
    expect(generate).not.toHaveBeenCalled();
  } finally {
    translate.mockReset();
    request.mockRestore();
    vi.useRealTimers();
    resetAccountSummaryCacheForTest();
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
  }
});

it.each([
  ['text-to-video', 'free', 'personal'],
  ['video-multi-shot', 'free', 'personal'],
  ['music', 'free', 'personal'],
  ['text-to-video', 'go', 'personal'],
  ['music', 'go', 'personal'],
  ['text-to-video', 'free', 'editor'],
  ['video-multi-shot', 'free', 'editor'],
  ['music', 'free', 'editor'],
] as const)('explains the %s plan limit for %s (%s) with image-only access', async (scene, plan, role) => {
  const { resetAccountSummaryCacheForTest } = await import('./AccountSettings');
  const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { SoundComposer } = await import('./SoundComposer');
  const image: Model = { ...model, provider: 'opendesign', id: 'opendesign:image', source: 'live', imageAccess: plan === 'go' ? 'catalog' : 'grant' };
  const provider: ProviderState = {
    ...unifiedCloudProvider, plan, mediaEntitlement: 'not-included', hasBalance: true, hasWalletBalance: false,
    entitledModelIds: [image.id],
    ...(plan === 'free' && { signupGrantState: 'active' as const, signupGrantOnlyModelIds: [image.id] }),
  };
  const studio = {
    destination: scene === 'music' ? studioDestination(findMediaStudio('sound')!, scene) : mediaEditorDestination(scene),
    remember: vi.fn(), chooseModel: vi.fn(),
    catalog: { catalog: { mode: 'opendesign' as const, models: [image], status: { routes: {}, providers: [provider], capabilities: [], agents: [] } }, failed: false, retry: vi.fn() },
  };
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  gatewayRequest.mockResolvedValue({ authenticated: true, user: { id: 'grant-user' },
    activeWorkspace: role === 'editor' ? { id: 'team', workspaceType: 'team', role } : undefined,
    billing: {
      plan, mediaEntitlement: 'not-included', hasWalletBalance: false,
      signupGrantUsage: plan === 'free' ? { ...hostedSignupOffer, status: 'active', balanceUsd: '0.1', expiresAt: null } : undefined,
    },
  });
  try {
    await act(async () => root.render(scene === 'music'
      ? <SoundComposer {...props} tabId="music" studio={studio} draft={{ modality: 'audio', prompt: '', references: [] }}
          parameterDrafts={{}} setParameterDrafts={vi.fn()} promptRef={{ current: null }} />
      : <AssetComposer {...props} studio={studio} draft={{ modality: 'video', prompt: '', references: [] }} />));
    if (role === 'editor') {
      expect(container.textContent).toContain('Only the workspace owner can upgrade the plan or manage billing.');
      expect(container.querySelector('[data-testid="studio-free-gate"] :is(a, button)')).toBeNull();
    } else {
      expect(container.textContent).toContain('Available with Plus or higher');
      expect(container.querySelector('[data-testid="studio-free-gate"] a[href]')).toBeTruthy();
    }
    expect(container.textContent).not.toContain('does not include OpenDesign hosted image');
    expect(container.textContent).not.toMatch(/Configure a provider|Sync models|No models available/);
  } finally {
    vi.unstubAllGlobals();
    setCachedCloudDisklessMode(null);
    resetAccountSummaryCacheForTest();
  }
});
