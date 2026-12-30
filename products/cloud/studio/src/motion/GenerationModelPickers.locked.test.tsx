// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model, ProviderState } from '../../../shared/gateway';
import { buildOpenDesignPreviewModels } from '../../../shared/opendesign-preview-catalog';
import { I18nProvider } from '../i18n/I18n';
import { CreationModelPicker } from './GenerationModelPickers';

describe('CreationModelPicker locked account model gating', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('invokes onLockedModelClick instead of onChoose in video-hero layout for locked account models', async () => {
    const onChoose = vi.fn();
    const onLockedModelClick = vi.fn();

    const lockedVideoModel: Model = {
      id: 'account:seedance-2-5',
      provider: 'account',
      modelId: 'seedance-2-5',
      label: 'SeeDance 2.5',
      modality: 'video',
      mode: 'text-to-video',
      source: 'builtin',
    };
    const providers: ProviderState[] = [
      {
        id: 'account',
        label: 'OpenDesign',
        available: true,
        configured: true,
        credentialSource: 'account',
        mediaEntitlement: 'not-included',
        plan: 'free',
        entitledModelIds: [],
      },
    ];

    await act(async () => {
      root.render(
        <I18nProvider>
          <CreationModelPicker
            models={[lockedVideoModel]}
            providers={providers}
            selected={lockedVideoModel}
            modelHeading={<span>Model</span>}
            disabled={false}
            accountPrompt="upgrade"
            layout="video-hero"
            onChoose={onChoose}
            onLockedModelClick={onLockedModelClick}
          />
        </I18nProvider>,
      );
    });

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]');
    expect(trigger).not.toBeNull();
    await act(async () => { trigger!.click(); });

    const lockedOption = document.querySelector<HTMLButtonElement>('button[role="option"][data-locked="true"]');
    expect(lockedOption).not.toBeNull();
    await act(async () => { lockedOption!.click(); });

    expect(onLockedModelClick).toHaveBeenCalledWith(lockedVideoModel);
    expect(onChoose).not.toHaveBeenCalled();
  });


  it.each(['free', 'go', 'plus'] as const)('keeps Lite available and respects flagship availability for %s', async plan => {
    const onChoose = vi.fn();
    const onLockedModelClick = vi.fn();
    const models = buildOpenDesignPreviewModels();
    const lite: Model = { ...models.find(model => model.modelId === 'nano-banana-3-lite')!, source: 'live' };
    const flagship: Model = {
      id: 'opendesign:nano-banana-3', provider: 'opendesign', modelId: 'nano-banana-3',
      label: 'Nano Banana 3', modality: 'image', mode: 'text-to-image',
      source: plan === 'free' ? 'builtin' : 'live',
    };
    const providers: ProviderState[] = [{
      id: 'opendesign',
      label: 'OpenDesign',
      available: true,
      configured: true,
      credentialSource: 'environment',
      plan,
      mediaEntitlement: plan === 'plus' ? 'included' : 'not-included',
      signupGrantState: plan === 'free' ? 'active' : 'none',
      signupGrantExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      entitledModelIds: plan === 'free' ? [lite.id] : [lite.id, flagship.id],
    }];
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CreationModelPicker models={[lite, flagship]} providers={providers} selected={lite}
            modelHeading={<span>Model</span>} disabled={false} hideProvider
            onChoose={onChoose} onLockedModelClick={onLockedModelClick} />
        </I18nProvider>,
      );
    });

    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
    const options = [...document.querySelectorAll<HTMLButtonElement>('button[role="option"]')];
    const liteOption = options.find(option => option.textContent?.includes(lite.label))!;
    const flagshipOption = options.find(option => option !== liteOption && option.textContent?.includes(flagship.label))!;
    expect(liteOption.getAttribute('data-locked')).toBeNull();
    expect(flagshipOption.getAttribute('data-locked')).toBe(plan === 'free' ? 'true' : null);
    await act(async () => flagshipOption.click());
    if (plan === 'free') {
      expect(onLockedModelClick).toHaveBeenCalledExactlyOnceWith(flagship);
      expect(onChoose).not.toHaveBeenCalled();
    } else {
      expect(onChoose).toHaveBeenCalledExactlyOnceWith(flagship.id);
      expect(onLockedModelClick).not.toHaveBeenCalled();
    }
  });

  it.each(['free', 'go', 'pro'] as const)(
    'does not show a Free badge for %s accounts when Flare / Seedream 5.0 Flash are not server-entitled',
    async plan => {
      const onChoose = vi.fn();
      const onLockedModelClick = vi.fn();
      const flare: Model = {
        id: 'account:gpt-image-2.6-flare',
        provider: 'account',
        modelId: 'gpt-image-2.6-flare',
        label: 'GPT Image 2.6 Flare',
        modality: 'image',
        mode: 'text-to-image',
        source: 'builtin',
      };
      const seedreamFlash: Model = {
        id: 'account:seedream-5.0-flash',
        provider: 'account',
        modelId: 'seedream-5.0-flash',
        label: 'Seedream 5.0 Flash',
        modality: 'image',
        mode: 'text-to-image',
        source: 'builtin',
      };
      const providers: ProviderState[] = [
        {
          id: 'account',
          label: 'OpenDesign',
          available: true,
          configured: true,
          credentialSource: 'account',
          mediaEntitlement: 'not-included',
          plan,
          entitledModelIds: [],
        },
      ];

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <CreationModelPicker
              models={[flare, seedreamFlash]}
              providers={providers}
              selected={flare}
              account={{ state: 'signed-in', plan, balance: '10', billingUnavailable: false }}
              modelHeading={<span>Model</span>}
              disabled={false}
              accountPrompt="upgrade"
              onChoose={onChoose}
              onLockedModelClick={onLockedModelClick}
            />
          </I18nProvider>,
        );
      });

      const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
      expect(trigger.querySelector('[data-testid="picker-free-badge"]')).toBeNull();
      expect(trigger.querySelector('[data-testid="picker-lock-upgrade"]')?.textContent).toBe('Upgrade');

      await act(async () => { trigger.click(); });
      const options = [...document.querySelectorAll<HTMLButtonElement>('button[role="option"]')];
      expect(options).toHaveLength(2);
      for (const option of options) {
        expect(option.getAttribute('data-locked')).toBe('true');
        expect(option.querySelector('[data-testid="picker-option-free-badge"]')).toBeNull();
        expect(option.querySelector('[data-testid="picker-option-lock-upgrade"]')?.textContent).toBe('Upgrade');
      }
      await act(async () => { options[0]!.click(); });
      expect(onLockedModelClick).toHaveBeenCalledExactlyOnceWith(flare);
      expect(onChoose).not.toHaveBeenCalled();
    },
  );

  it('keeps server-entitled NB3 Lite unlocked on unified cloud while locking un-entitled Flare for signed-in Free accounts', async () => {
    const onChoose = vi.fn();
    const onLockedModelClick = vi.fn();
    const models = buildOpenDesignPreviewModels();
    const lite: Model = { ...models.find(model => model.modelId === 'nano-banana-3-lite')!, source: 'live' };
    const flare: Model = {
      id: 'opendesign:gpt-image-2.6-flare',
      provider: 'opendesign',
      modelId: 'gpt-image-2.6-flare',
      label: 'GPT Image 2.6 Flare',
      modality: 'image',
      mode: 'text-to-image',
      source: 'builtin',
    };
    const providers: ProviderState[] = [{
      id: 'opendesign',
      label: 'OpenDesign',
      available: true,
      configured: true,
      credentialSource: 'environment',
      plan: 'free',
      mediaEntitlement: 'not-included',
      signupGrantState: 'active',
      signupGrantExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      entitledModelIds: [lite.id],
    }];

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CreationModelPicker
            models={[lite, flare]}
            providers={providers}
            selected={lite}
            account={{ state: 'signed-in', plan: 'free', balance: '10', billingUnavailable: false }}
            modelHeading={<span>Model</span>}
            disabled={false}
            hideProvider
            onChoose={onChoose}
            onLockedModelClick={onLockedModelClick}
          />
        </I18nProvider>,
      );
    });

    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
    const options = [...document.querySelectorAll<HTMLButtonElement>('button[role="option"]')];
    const liteOption = options.find(option => option.textContent?.includes(lite.label))!;
    const flareOption = options.find(option => option.textContent?.includes('GPT Image 2.6 Flare'))!;
    expect(liteOption.getAttribute('data-locked')).toBeNull();
    expect(flareOption.getAttribute('data-locked')).toBe('true');
    expect(flareOption.querySelector('[data-testid="picker-option-free-badge"]')).toBeNull();
    expect(flareOption.querySelector('[data-testid="picker-option-lock-upgrade"]')?.textContent).toBe('Upgrade');
  });

  it.each(['account', 'opendesign'] as const)('keeps Go Flare selectable without inferring free cloud usage for %s', async provider => {
    const onChoose = vi.fn();
    const flare: Model = {
      id: `${provider}:gpt-image-2.6-flare`,
      provider,
      modelId: 'gpt-image-2.6-flare',
      label: 'GPT Image 2.6 Flare',
      modality: 'image',
      mode: 'text-to-image',
      source: 'live',
    };
    const sunburst: Model = {
      id: `${provider}:gpt-image-2.6-sunburst`,
      provider,
      modelId: 'gpt-image-2.6-sunburst',
      label: 'GPT Image 2.6 Sunburst',
      modality: 'image',
      mode: 'text-to-image',
      source: 'builtin',
    };
    const providers: ProviderState[] = [
      {
        id: provider,
        label: 'OpenDesign',
        available: true,
        configured: true,
        credentialSource: provider === 'account' ? 'account' : 'environment',
        mediaEntitlement: 'not-included',
        plan: 'go',
        entitledModelIds: [flare.id],
      },
    ];

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CreationModelPicker
            models={[flare, sunburst]}
            providers={providers}
            selected={sunburst}
            account={{ state: 'signed-in', plan: 'go', balance: '10', billingUnavailable: false }}
            modelHeading={<span>Model</span>}
            disabled={false}
            accountPrompt="upgrade"
            onChoose={onChoose}
          />
        </I18nProvider>,
      );
    });

    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
    const options = [...document.querySelectorAll<HTMLButtonElement>('button[role="option"]')];
    const flareOption = options.find(el => el.textContent?.includes('GPT Image 2.6 Flare'))!;
    expect(flareOption.getAttribute('data-locked')).toBeNull();
    expect(flareOption.textContent).not.toContain('Free');
    expect(flareOption.querySelector('[data-testid="picker-option-free-badge"]')).toBeNull();

    await act(async () => { flareOption.click(); });
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(flare.id);
  });

  it.each([
    ['active grant', true, true, 'environment', true, false],
    ['excluded from runnable models', true, false, 'environment', false, true],
    ['excluded from scoped catalog', false, true, 'environment', false, true],
    ['stored BYOK', false, true, 'stored', false, false],
  ] as const)('uses the scoped catalog and current grant for a renamed model (%s)', async (_, entitled, runnable, credentialSource, free, locked) => {
    const model: Model = {
      id: 'opendesign:custom-image', provider: 'opendesign', modelId: 'custom-image',
      label: 'Seedream 5.5', modality: 'image', mode: 'text-to-image', source: 'live',
    };
    const providers: ProviderState[] = [{
      id: 'opendesign', label: 'OpenDesign', available: true, configured: true, credentialSource,
      enabled: true, verification: 'verified', reason: 'Ready',
      mediaEntitlement: 'not-included', entitledModelIds: entitled ? [model.id] : [],
      signupGrantOnlyModelIds: [model.id], signupGrantState: 'active',
    }];
    const grant = {
      enabled: true, status: 'active' as const, balanceUsd: '1', expiresAt: null,
      defaultImageModelId: model.modelId, models: [{ publicModelId: model.modelId, requestKind: 'image_generations' as const }],
    };
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <CreationModelPicker models={[model]} providers={providers} selected={model}
          runnableModels={runnable ? [{ ...model }] : []} signupOffer={grant}
          modelHeading={<span>Model</span>} disabled={false} onChoose={vi.fn()} />
      </I18nProvider>,
    ));
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
    expect(Boolean(trigger.querySelector('[data-testid="picker-free-badge"]'))).toBe(free);
    expect(Boolean(trigger.querySelector('[data-testid="picker-lock-upgrade"]'))).toBe(locked);
    expect(trigger.textContent).not.toMatch(/Plus|Pro \/ Max/);
    await act(async () => { trigger.click(); });
    const option = document.querySelector<HTMLButtonElement>('button[role="option"]')!;
    expect(Boolean(option.querySelector('[data-testid="picker-free-badge"]'))).toBe(free);
    expect(option.getAttribute('data-locked') === 'true').toBe(locked);
  });

  it('allows wallet catalog images without unlocking expired grant-only images', async () => {
    const paid: Model = {
      id: 'opendesign:paid', provider: 'opendesign', modelId: 'paid', label: 'Paid',
      modality: 'image', mode: 'text-to-image', source: 'live', imageAccess: 'catalog',
    };
    const expired: Model = { ...paid, id: 'opendesign:expired', modelId: 'expired', label: 'Expired', imageAccess: 'grant' };
    const providers: ProviderState[] = [{
      id: 'opendesign', label: 'OpenDesign', available: true, configured: true, credentialSource: 'environment',
      plan: 'free', hasWalletBalance: true, mediaEntitlement: 'not-included',
      entitledModelIds: [paid.id, expired.id], signupGrantOnlyModelIds: [expired.id], signupGrantState: 'expired',
    }];
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <CreationModelPicker models={[paid, expired]} providers={providers} selected={paid}
          modelHeading={<span>Model</span>} disabled={false} onChoose={vi.fn()} />
      </I18nProvider>,
    ));
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click(); });
    const options = [...document.querySelectorAll<HTMLButtonElement>('button[role="option"]')];
    expect(options.find(option => option.textContent?.includes('Paid'))!.getAttribute('data-locked')).toBeNull();
    expect(options.find(option => option.textContent?.includes('Expired'))!.getAttribute('data-locked')).toBe('true');
    expect(document.querySelector('[data-testid="picker-free-badge"]')).toBeNull();
  });

  it.each(['free', 'go'] as const)('unlocks only listed live cloud videos on %s accounts', async plan => {
    const onChoose = vi.fn();
    const onLockedModelClick = vi.fn();
    const liteVideo: Model = {
      id: 'opendesign:happywan-lite',
      provider: 'opendesign',
      modelId: 'happywan-lite',
      label: 'HappyWan Lite',
      modality: 'video',
      mode: 'text-to-video',
      source: 'live',
    };
    const flagshipVideo: Model = {
      id: 'opendesign:happywan-2.6-pro',
      provider: 'opendesign',
      modelId: 'happywan-2.6-pro',
      label: 'HappyWan 2.6 Pro',
      modality: 'video',
      mode: 'text-to-video',
      source: 'live',
    };
    const providers: ProviderState[] = [
      {
        id: 'opendesign',
        label: 'OpenDesign',
        available: true,
        configured: true,
        credentialSource: 'environment',
        mediaEntitlement: 'not-included',
        plan,
        entitledModelIds: [liteVideo.id],
      },
    ];

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CreationModelPicker
            models={[liteVideo, flagshipVideo]}
            providers={providers}
            selected={liteVideo}
            account={{ state: 'signed-in', plan, balance: '0', billingUnavailable: false }}
            modelHeading={<span>Model</span>}
            disabled={false}
            onChoose={onChoose}
            onLockedModelClick={onLockedModelClick}
          />
        </I18nProvider>,
      );
    });

    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
    const options = [...document.querySelectorAll<HTMLButtonElement>('button[role="option"]')];
    const liteOption = options.find(option => option.textContent?.includes('HappyWan Lite'))!;
    expect(liteOption.getAttribute('data-locked')).toBeNull();
    expect(liteOption.textContent).not.toContain('Free');
    const proOption = options.find(option => option.textContent?.includes('HappyWan 2.6 Pro'))!;
    expect(proOption.getAttribute('data-locked')).toBe('true');
    expect(proOption.querySelector('[data-testid="picker-option-lock-plus"]')?.textContent).toBe('Plus');

    await act(async () => proOption.click());
    expect(onLockedModelClick).toHaveBeenCalledExactlyOnceWith(flagshipVideo);
    expect(onChoose).not.toHaveBeenCalled();
  });
});
