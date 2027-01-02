// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GatewayStatus, Model } from '../../../shared/gateway';
import type { StepIteration } from '../../../shared/scenario-runs';
import { I18nProvider } from '../i18n/I18n';
import { closeMonetizationGate, getMonetizationGateSnapshot } from '../motion/monetization/monetizationGateBus';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { normalizeStudio } from '../../../tracking/v2/contract.ts';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from '../motion/trackingV2';
import {
  handleMediaStepGateError,
  handleScenarioRetryGateError,
} from '../scenario/steps/MediaStepMonetization';
import { ModelParameterPills } from './ModelParameterPills';
import { DEFAULT_MODE_COMPOSER_OPTIONS, ModeComposerTopBar } from './ModeComposerControls';
import { useComposerMonetizationGates } from './useComposerMonetizationGates';

const mocks = vi.hoisted(() => ({
  account: { state: 'signed-in', appUserId: 'u-free', plan: 'free', balance: 50, billingUnavailable: false } as Record<string, unknown> | null,
  refreshAccount: vi.fn(),
  setAccount: vi.fn(),
  campaign: true,
  cloudGuest: false,
  catalog: {
    models: [] as Model[],
    status: {
      providers: [
        {
          id: 'account',
          label: 'OpenDesign',
          enabled: true,
          configured: true,
          available: true,
          credentialSource: 'account',
          verification: 'verified',
          reason: '',
          mediaEntitlement: 'not-included',
          plan: 'free',
          entitledModelIds: ['account:nano-banana-2'],
        },
      ],
      routes: { image: 'account:nano-banana-2' },
      capabilities: [],
    } as GatewayStatus,
  },
  openEntitlementModal: vi.fn(),
}));

vi.mock('../motion/AccountSettings', () => ({
  useAccountSummary: () => ({ account: mocks.account, refresh: mocks.refreshAccount, setAccount: mocks.setAccount }),
}));

vi.mock('../motion/campaignAttribution', async importOriginal => {
  const actual = await importOriginal<typeof import('../motion/campaignAttribution')>();
  return {
    ...actual,
    useBlackFridayActive: () => mocks.campaign,
  };
});

vi.mock('../motion/useMediaCatalog', () => ({
  useMediaCatalog: () => ({ catalog: mocks.catalog, failed: false, retry: vi.fn() }),
}));

vi.mock('../utils/cloudRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('../utils/cloudRuntime')>();
  return {
    ...actual,
    useIsKnownCloudGuest: () => mocks.cloudGuest,
  };
});

vi.mock('../motion/entitlementModalBus', async importOriginal => {
  const actual = await importOriginal<typeof import('../motion/entitlementModalBus')>();
  return {
    ...actual,
    openEntitlementModal: mocks.openEntitlementModal,
  };
});

const SAMPLE_IMAGE_MODELS: Model[] = [
  {
    id: 'account:nano-banana-2',
    provider: 'account',
    modelId: 'nano-banana-2',
    label: 'Nano Banana 2',
    modality: 'image',
    source: 'live',
    mode: 'text-to-image',
    generationOptions: {
      fields: [
        {
          key: 'resolution',
          standardKey: 'resolution',
          label: 'Resolution',
          kind: 'choice',
          default: '1K',
          choices: [
            { value: '1K', label: '1K' },
            { value: '2K', label: '2K' },
            { value: '4K', label: '4K' },
          ],
        },
      ],
    },
  },
  {
    id: 'account:gpt-image-1.5',
    provider: 'account',
    modelId: 'gpt-image-1.5',
    label: 'GPT Image 1.5',
    modality: 'image',
    source: 'live',
    mode: 'text-to-image',
  },
  {
    id: 'account:seedream-5.0',
    provider: 'account',
    modelId: 'seedream-5.0',
    label: 'Seedream 5.0',
    modality: 'image',
    source: 'live',
    mode: 'text-to-image',
    generationOptions: {
      fields: [
        {
          key: 'size',
          standardKey: 'size',
          label: 'Resolution',
          kind: 'choice',
          default: '1K',
          choices: [
            { value: '1K', label: '1K' },
            { value: '2K', label: '2K' },
            { value: '4K', label: '4K' },
            { value: '1024x1024', label: '1024x1024' },
          ],
        },
      ],
    },
  },
];

const SAMPLE_VIDEO_AUDIO_MODELS: Model[] = [
  {
    id: 'account:kling-2.6',
    provider: 'account',
    modelId: 'kling-2.6',
    label: 'Kling 2.6',
    modality: 'video',
    source: 'live',
    mode: 'text-to-video',
  },
  {
    id: 'account:minimax-music',
    provider: 'account',
    modelId: 'minimax-music',
    label: 'MiniMax Music',
    modality: 'audio',
    source: 'live',
    mode: 'text-to-audio',
  },
];

describe('Super Agent P0 monetization gates', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    closeMonetizationGate();
    mocks.account = { state: 'signed-in', appUserId: 'u-free', plan: 'free', balance: 50, billingUnavailable: false };
    mocks.campaign = true;
    mocks.cloudGuest = false;
    mocks.catalog.models = SAMPLE_IMAGE_MODELS;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    closeMonetizationGate();
  });

  it('locks 2K/4K resolution pills in ModelParameterPills, keeps purple ye_08 strip suppressed (#901), and routes clicks to onLockedResolutionClick', async () => {
    const onChange = vi.fn();
    const onLocked = vi.fn();
    const onOpenMenuChange = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider>
          <ModelParameterPills
            modality="image"
            model={SAMPLE_IMAGE_MODELS[0]}
            values={{}}
            openMenu="param-all"
            isLockedResolution={value => /^(2k|4k)$/i.test(value)}
            onLockedResolutionClick={onLocked}
            onOpenMenuChange={onOpenMenuChange}
            onChange={onChange}
          />
        </I18nProvider>,
      );
    });

    const lockedButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-resolution-list [role="option"][data-locked="true"]'));
    expect(lockedButtons.map(btn => btn.querySelector('strong')?.textContent?.trim())).toEqual(['2K', '4K']);

    await act(async () => {
      lockedButtons[1].click();
    });

    expect(onLocked).toHaveBeenCalledWith('4K', '4K');
    expect(onChange).not.toHaveBeenCalled();

    expect(document.querySelector('.om-resolution-yearend-hint')).toBeNull();
  });

  it('locks 2K/4K choices on size-keyed resolution fields (e.g. Seedream) while keeping non-resolution sizes unlocked', async () => {
    const onChange = vi.fn();
    const onLocked = vi.fn();
    const onOpenMenuChange = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider>
          <ModelParameterPills
            modality="image"
            model={SAMPLE_IMAGE_MODELS[2]}
            values={{}}
            openMenu="param-geometry"
            isLockedResolution={value => /^(2k|4k)$/i.test(value)}
            onLockedResolutionClick={onLocked}
            onOpenMenuChange={onOpenMenuChange}
            onChange={onChange}
          />
        </I18nProvider>,
      );
    });

    const lockedButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-resolution-list [role="option"][data-locked="true"]'));
    expect(lockedButtons.map(btn => btn.querySelector('strong')?.textContent?.trim())).toEqual(['2K', '4K']);

    await act(async () => {
      lockedButtons[0].click();
    });

    expect(onLocked).toHaveBeenCalledWith('2K', '2K');
    expect(onChange).not.toHaveBeenCalled();

    const nonResButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-resolution-list [role="option"]'))
      .find(btn => btn.querySelector('strong')?.textContent?.trim() === '1024x1024');
    expect(nonResButton?.getAttribute('data-locked')).toBeNull();
  });

  it('shows tier lock badge without purple Year-End footer (#901) in ModeComposerTopBar media model picker and intercepts locked model clicks', async () => {
    const onChange = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider>
          <ModeComposerTopBar
            modeId="image"
            options={DEFAULT_MODE_COMPOSER_OPTIONS}
            onChange={onChange}
            onOpenResourcePicker={vi.fn()}
            onOpenModelSettings={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const trigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
      btn => btn.textContent?.includes('Nano Banana 2'),
    );
    expect(trigger).toBeDefined();

    await act(async () => {
      trigger!.click();
    });

    const lockBadge = document.querySelector('[data-testid="sa-model-picker-lock-upgrade"]');
    expect(lockBadge).not.toBeNull();
    expect(lockBadge!.hasAttribute('data-tier')).toBe(false);
    expect(document.querySelector('.om-picker-yearend-footer')).toBeNull();

    const lockedRow = document.querySelector<HTMLButtonElement>('.om-sa-mode-model-row[data-locked="true"]');
    expect(lockedRow).not.toBeNull();

    await act(async () => {
      lockedRow!.click();
    });

    expect(onChange).not.toHaveBeenCalled();
    const gate = getMonetizationGateSnapshot();
    expect(gate).not.toBeNull();
    expect(gate?.kind).toBe('balance');
    expect(gate?.reason).toBe('plan_not_included');
    expect(gate?.hookId).toBe('model_picker_upgrade');
  });

  it('uses scoped image access and configured resolution caps independently of plan names', async () => {
    const model: Model = { ...SAMPLE_IMAGE_MODELS[0]!, provider: 'opendesign', id: 'opendesign:custom', modelId: 'custom' };
    const hosted = {
      ...mocks.catalog.status.providers[0]!, id: 'opendesign', credentialSource: 'environment',
      entitledModelIds: [model.id], signupGrantOnlyModelIds: [], mediaEntitlement: 'included',
    } satisfies GatewayStatus['providers'][number];
    function Probe({ provider }: { provider: GatewayStatus['providers'][number] }) {
      const gates = useComposerMonetizationGates({ modeId: 'image', providers: [provider], openMenu: null, setOpenMenu: vi.fn() });
      const image = provider.id === 'account' ? SAMPLE_IMAGE_MODELS[0]! : model;
      const tier = gates.modelTierFor(image);
      const locked = gates.isLockedHighResForModel(image);
      return <div data-locked={tier.locked} data-2k={locked('2K')} data-4k={locked('4K')}>{tier.badge}</div>;
    }
    const check = async (provider: GatewayStatus['providers'][number], expected: boolean[]) => {
      await act(async () => { root.render(<I18nProvider><Probe provider={provider} /></I18nProvider>); });
      const row = container.querySelector('[data-locked]')!;
      expect(['locked', '2k', '4k'].map(key => row.getAttribute('data-' + key) === 'true')).toEqual(expected);
    };
    mocks.account = { state: 'signed-in', plan: 'pro' };
    await check(hosted, [false, false, false]);
    mocks.account.imageResolutionLimits = { default: '1K', models: { custom: '2K' } };
    await check({ ...hosted }, [false, false, true]);
    await check({ ...hosted, entitledModelIds: [] }, [true, false, true]);
    const grant = { ...hosted, signupGrantOnlyModelIds: [model.id], signupGrantState: 'active' as const };
    await check(grant, [false, false, false]);
    expect(container.querySelector('[data-testid="sa-model-picker-free-badge"]')).not.toBeNull();
    mocks.account.signupGrantUsage = {
      enabled: true, status: 'active', balanceUsd: '1', expiresAt: null, defaultImageModelId: 'custom',
      models: [{
        publicModelId: 'custom', requestKind: 'image_generations', textToImage: false, imageToImage: true, maxInputImages: 1,
        parameters: { size: { defaultValue: '1K', allowedValues: ['1K', '2k'] } },
      }],
    };
    await check(grant, [false, false, true]);
    mocks.account.imageResolutionLimits = { default: '4K' };
    await check(grant, [false, false, true]);
    await check({ ...hosted }, [false, false, false]);
    await check({ ...grant, signupGrantExpiresAt: '2000-01-01T00:00:00Z' }, [true, false, false]);
    await check({ ...hosted, credentialSource: 'stored', entitledModelIds: [] }, [false, false, false]);
    await check({ ...mocks.catalog.status.providers[0]!, imageResolutionLimits: { default: '1K' } }, [false, true, true]);
  });

  it('locks paid video and audio models for signed-in Free accounts when provider is available but mediaEntitlement is not-included', async () => {
    mocks.catalog.models = [...SAMPLE_IMAGE_MODELS, ...SAMPLE_VIDEO_AUDIO_MODELS];
    const onChange = vi.fn();

    for (const [modeId, modelLabel, opts] of [
      ['media', 'Kling 2.6', { ...DEFAULT_MODE_COMPOSER_OPTIONS, mediaSubMode: 'video' as const, videoModelId: 'account:kling-2.6' }],
      ['audio', 'MiniMax Music', { ...DEFAULT_MODE_COMPOSER_OPTIONS, audioType: 'music' as const, audioModelId: 'account:minimax-music' }],
    ] as const) {
      closeMonetizationGate();
      await act(async () => {
        root.render(
          <I18nProvider>
            <ModeComposerTopBar
              modeId={modeId}
              options={opts}
              onChange={onChange}
              onOpenResourcePicker={vi.fn()}
              onOpenModelSettings={vi.fn()}
            />
          </I18nProvider>,
        );
      });

      const trigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
        btn => btn.textContent?.includes(modelLabel),
      );
      expect(trigger).toBeDefined();

      await act(async () => {
        trigger!.click();
      });

      const lockedRow = document.querySelector<HTMLButtonElement>('.om-sa-mode-model-row[data-locked="true"]');
      expect(lockedRow).not.toBeNull();
      expect(lockedRow?.querySelector('[data-testid="sa-model-picker-lock-plus"]')).not.toBeNull();

      await act(async () => {
        lockedRow!.click();
      });

      expect(onChange).not.toHaveBeenCalled();
      const gate = getMonetizationGateSnapshot();
      expect(gate?.kind).toBe('balance');
      expect(gate?.reason).toBe('plan_not_included');
      expect(gate?.hookId).toBe('model_picker_upgrade');
    }
  });

  it('does not falsely lock paid models or high-res pills while account summary is null (hydrating) or billingUnavailable', async () => {
    mocks.catalog.models = [...SAMPLE_IMAGE_MODELS, ...SAMPLE_VIDEO_AUDIO_MODELS];

    for (const accountState of [
      null,
      { state: 'signed-in', appUserId: 'u-pro', plan: 'free', balance: 50, billingUnavailable: true },
    ]) {
      mocks.account = accountState;
      const onChange = vi.fn();
      await act(async () => {
        root.render(
          <I18nProvider>
            <ModeComposerTopBar
              modeId="image"
              options={{ ...DEFAULT_MODE_COMPOSER_OPTIONS, imageModelId: 'account:nano-banana-2' }}
              onChange={onChange}
              onOpenResourcePicker={vi.fn()}
              onOpenModelSettings={vi.fn()}
            />
          </I18nProvider>,
        );
      });

      // Open model picker and confirm paid models are not falsely locked.
      const modelTrigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
        btn => btn.textContent?.includes('Nano Banana 2'),
      );
      expect(modelTrigger).toBeDefined();
      await act(async () => {
        modelTrigger!.click();
      });
      expect(document.querySelector('.om-sa-mode-model-row[data-locked="true"]')).toBeNull();

      // Open parameters popover and confirm 2K/4K pills are not falsely locked.
      const paramsTrigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
        btn => btn.textContent?.includes('1K') || btn.textContent?.includes('Parameters'),
      );
      expect(paramsTrigger).toBeDefined();
      await act(async () => {
        paramsTrigger!.click();
      });
      expect(document.querySelector('.om-sa-popover-pill[data-locked="true"]')).toBeNull();
    }
  });

  it('fails closed in scenario gate helpers when provider is BYOK or unknown', async () => {
    const byokIteration: StepIteration = {
      id: 'iter-byok',
      number: 1,
      createdAt: 1000,
      source: 'generated',
      inputs: [],
      outputs: [],
      job: {
        jobId: 'job-byok',
        state: 'failed',
        modality: 'image',
        model: 'fal:flux-pro',
        error: 'Insufficient credits',
      },
    };
    const unknownIteration: StepIteration = {
      id: 'iter-unknown',
      number: 2,
      createdAt: 1000,
      source: 'generated',
      inputs: [],
      outputs: [],
      job: {
        jobId: 'job-unknown',
        state: 'failed',
        modality: 'image',
        model: 'custom-unlisted-model',
        error: 'Insufficient credits',
      },
    };
    const odIteration: StepIteration = {
      id: 'iter-od',
      number: 3,
      createdAt: 1000,
      source: 'generated',
      inputs: [],
      outputs: [],
      job: {
        jobId: 'job-od',
        state: 'failed',
        modality: 'image',
        model: 'account:nano-banana-2',
        provider: 'account',
        error: 'Insufficient credits',
      },
    };

    // Direct gate handlers fail closed for BYOK and unknown providers, and attribute OpenDesign retries to Ads.
    expect(handleMediaStepGateError(new Error('Insufficient credits'), 'image', 'fal', { id: 'black-friday', category: 'campaign' })).toBe(false);
    expect(handleScenarioRetryGateError(new Error('Insufficient credits'), byokIteration.job!, { id: 'black-friday', category: 'campaign' })).toBe(false);
    expect(handleScenarioRetryGateError(new Error('Insufficient credits'), unknownIteration.job!, { id: 'black-friday', category: 'campaign' })).toBe(false);
    expect(getMonetizationGateSnapshot()).toBeNull();

    expect(handleScenarioRetryGateError(new Error('Insufficient credits'), odIteration.job!, { id: 'black-friday', category: 'campaign' })).toBe(true);
    expect(getMonetizationGateSnapshot()).toMatchObject({ kind: 'balance', studioId: 'ads', modality: 'image' });
    closeMonetizationGate();
  });

  it('normalizes ads/marketing to marketing, tv/short-drama to tv, sound/audio to motion, and image to design in shared normalizeStudio', () => {
    expect(normalizeStudio('ads')).toBe('marketing');
    expect(normalizeStudio('marketing')).toBe('marketing');
    expect(normalizeStudio('tv')).toBe('tv');
    expect(normalizeStudio('short-drama')).toBe('tv');
    expect(normalizeStudio('drama-ad')).toBe('tv');
    expect(normalizeStudio('sound')).toBe('motion');
    expect(normalizeStudio('audio')).toBe('motion');
    expect(normalizeStudio('image')).toBe('design');
  });

  it('emits v2 element_viewed + element_clicked for composer model/resolution gates', async () => {
    const sent: Array<{ event_name: string; studio: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof sent };
        if (Array.isArray(parsed.events)) sent.push(...parsed.events);
        return Response.json({ ok: true });
      }),
    );
    configureTrackingV2(
      buildBrowserTrackingRuntimeConfig({
        protocol: 'v2',
        env: 'test',
        surface: 'cloud_web',
        posthogEnabled: true,
        allowlistEnabled: true,
        appVersion: '2.0.0',
        appCommit: '1234567',
        testRunId: '55555555-5555-4555-8555-555555555555',
      }),
    );

    const originalProviders = mocks.catalog.status.providers;
    mocks.catalog.status.providers = originalProviders.map(provider => ({
      ...provider,
      imageResolutionLimits: { default: '2K' },
    }));
    try {
      // ModeComposerTopBar locked model + locked resolution v2 view & click (paired hook_id + entry_id).
      await act(async () => {
        root.render(
          <I18nProvider>
            <ModeComposerTopBar
              modeId="image"
              options={DEFAULT_MODE_COMPOSER_OPTIONS}
              onChange={vi.fn()}
              onOpenResourcePicker={vi.fn()}
              onOpenModelSettings={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      const modelTrigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
        btn => btn.textContent?.includes('Nano Banana 2'),
      )!;
      await act(async () => modelTrigger.click());
      await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-mode-model-row[data-locked="true"]')!.click());

      const paramsTrigger = [...container.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')].find(
        btn => btn.textContent?.includes('1K') || btn.textContent?.includes('Parameters'),
      )!;
      await act(async () => paramsTrigger.click());
      const locked4k = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-resolution-list [role="option"][data-locked="true"], .om-sa-popover-pill[data-locked="true"]')].find(
        btn => btn.textContent?.includes('4K'),
      )!;
      await act(async () => locked4k.click());
      await flushTrackingV2();

      const modelView = sent.find(e => e.event_name === 'element_viewed' && e.properties.hook_id === 'model_switcher_gate');
      const modelClick = sent.find(e => e.event_name === 'element_clicked' && e.properties.hook_id === 'model_switcher_gate');
      expect(modelView).toMatchObject({ studio: 'design', properties: { area: 'composer', element: 'upgrade' } });
      expect(modelClick).toMatchObject({ studio: 'design', properties: { area: 'composer', element: 'upgrade', entry_id: modelView?.properties.entry_id } });

      const resView = sent.find(e => e.event_name === 'element_viewed' && e.properties.hook_id === 'plan_tier_gate');
      const resClick = sent.find(e => e.event_name === 'element_clicked' && e.properties.hook_id === 'plan_tier_gate');
      expect(resView).toMatchObject({ studio: 'design', properties: { area: 'composer', element: 'upgrade' } });
      expect(resClick).toMatchObject({ studio: 'design', properties: { area: 'composer', element: 'upgrade', option_value: '4k', entry_id: resView?.properties.entry_id } });
      expect(getMonetizationGateSnapshot()?.entryId).toBe(resView?.properties.entry_id);
    } finally {
      mocks.catalog.status.providers = originalProviders;
      resetTrackingV2ForTests();
      vi.unstubAllGlobals();
    }
  });
});
