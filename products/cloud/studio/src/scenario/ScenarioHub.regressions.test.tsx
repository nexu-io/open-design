// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SignupGrantUsage } from '../../../shared/signup-grant';
import { I18nProvider } from '../i18n/I18n';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { subscribeEntitlementModal, type EntitlementModalRequest } from '../motion/entitlementModalBus';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { clearAdsHeroGuestDraft, clearAdsStudioSeed, consumeAdsHeroGuestDraft } from './adsStudioSeed';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hubMockState = vi.hoisted(() => ({
  cloudGuest: false,
  hydrating: false,
  accountEpoch: 0,
  uploadLibraryAsset: vi.fn(),
  account: null as {
    state?: 'signed-in' | 'signed-out';
    userId?: string;
    plan?: string;
    hasBalance?: boolean;
    signupGrantUsage?: SignupGrantUsage;
  } | null,
}));

vi.mock('../motion/assetClient', () => ({
  uploadLibraryAsset: hubMockState.uploadLibraryAsset,
}));

vi.mock('../utils/cloudRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('../utils/cloudRuntime')>();
  return {
    ...actual,
    useIsKnownCloudGuest: () => hubMockState.cloudGuest,
    useIsCloudAuthHydrating: () => hubMockState.hydrating,
    usePrivateCacheEpoch: () => hubMockState.accountEpoch,
  };
});

vi.mock('../motion/AccountSettings', async importOriginal => {
  const actual = await importOriginal<typeof import('../motion/AccountSettings')>();
  return {
    ...actual,
    useAccountSummary: () => ({ account: hubMockState.account, refresh: vi.fn() }),
  };
});

vi.mock('../super-agent/StudioLauncherModelPicker', () => ({
  StudioLauncherModelPicker: ({ onGuestPick }: { onGuestPick?: (entryId: string) => void }) => (
    <button
      type="button"
      data-testid="mock-guest-model-picker"
      onClick={() => onGuestPick?.('entry-guest-model-pick')}
    >
      Pick cloud model
    </button>
  ),
}));

import { ScenarioHub, type AdsStudioDraft } from './ScenarioHub';
import { AdsPhotoHandoff } from './AdsPhotoHandoff';
import { ProductPhotoButton } from '../super-agent/ProductPhotoButton';
import { AssetUploadError } from '../motion/assetUploadError';
import { heroSignupGrantGuidance, productUrlGuidance } from './adsStudioSeed';

function makeChrome(overrides: Partial<WorkspaceChrome> = {}): WorkspaceChrome {
  return {
    openInSuperAgent: vi.fn(),
    preloadSurface: vi.fn(),
    startGuestSignIn: vi.fn(),
    openSubscriptionSettings: vi.fn(),
    ...overrides,
  } as unknown as WorkspaceChrome;
}

describe('ScenarioHub review regressions', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    hubMockState.cloudGuest = false;
    hubMockState.hydrating = false;
    hubMockState.accountEpoch = 0;
    hubMockState.account = null;
    hubMockState.uploadLibraryAsset.mockReset();
    safeLocalStorage()?.clear();
    safeSessionStorage()?.clear();
    clearAdsStudioSeed();
    clearAdsHeroGuestDraft();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ runs: [], nextOffset: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    safeLocalStorage()?.clear();
    safeSessionStorage()?.clear();
    vi.restoreAllMocks();
  });

  async function renderHub(chrome: WorkspaceChrome, draft?: AdsStudioDraft) {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <ScenarioHub
              draft={draft}
              isMarketingRoute={!!draft}
              category={null}
              active
              onCategory={vi.fn()}
              onOpenScenario={vi.fn()}
              onCreate={vi.fn()}
            />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('opens Ads with the uploaded product after confirmation and only sends on submit', async () => {
    const draft: AdsStudioDraft = { brief: { current: null }, template: { current: null } };
    const chrome = makeChrome();
    const handoff = vi.fn((photo: NonNullable<AdsStudioDraft['incomingPhoto']>) => {
      draft.incomingPhoto = photo;
    });
    const file = new File(['test'], 'product.png', { type: 'image/png' });
    const asset = { id: 'product', currentVersionId: 'v1', name: file.name, modality: 'image' };
    const upload = Promise.withResolvers<typeof asset>();
    hubMockState.uploadLibraryAsset.mockReturnValue(upload.promise);
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <AdsPhotoHandoff.Provider value={handoff}><ProductPhotoButton active /></AdsPhotoHandoff.Provider>
      </I18nProvider>,
    ));
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [file] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(handoff).not.toHaveBeenCalled();
    expect(host.querySelector('button')?.disabled).toBe(true);
    await act(async () => upload.resolve(asset));
    expect(handoff).toHaveBeenCalledOnce();
    await renderHub(chrome, draft);
    expect(draft.incomingPhoto).toBeUndefined();
    expect(host.querySelector('.om-sume-file-chip-thumb')?.getAttribute('src')).toBe(assetMediaUrl('product', 'v1'));
    expect(hubMockState.uploadLibraryAsset).toHaveBeenCalledOnce();
    expect(chrome.openInSuperAgent).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.om-sume-submit-btn')!.click());
    expect(chrome.openInSuperAgent).toHaveBeenCalledWith(expect.objectContaining({
      attachments: expect.arrayContaining([expect.objectContaining({ id: 'product', versionId: 'v1' })]),
    }));
  });

  it.each(['popup', 'redirect', 'cancel'])('handles a cold guest choosing a product photo before sign-in via %s', async mode => {
    const handoff = vi.fn();
    const file = new File(['product'], 'photo.png', { type: 'image/png' });
    const requests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
    const renderPicker = () => act(async () => root.render(
      <I18nProvider initialLocale="en">
        <AdsPhotoHandoff.Provider value={handoff}><ProductPhotoButton active /></AdsPhotoHandoff.Provider>
      </I18nProvider>,
    ));
    try {
      hubMockState.hydrating = true;
      hubMockState.uploadLibraryAsset.mockResolvedValue({ id: 'photo', currentVersionId: 'v1' });
      await renderPicker();
      const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
      Object.defineProperty(input, 'files', { value: [file] });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(requests).toHaveLength(0);
      hubMockState.hydrating = false;
      hubMockState.cloudGuest = true;
      await renderPicker();
      expect(requests).toHaveLength(1);
      expect(host.querySelector('button')?.disabled).toBe(false);
      expect(hubMockState.uploadLibraryAsset).not.toHaveBeenCalled();
      // Embedded login also saves the draft before completing on this page.
      requests[0].onBeforeAuthRedirect!();
      if (mode === 'redirect') {
        window.dispatchEvent(new Event('pagehide'));
        await act(async () => root.render(null));
      } else if (mode === 'cancel') {
        requests[0].onAuthCancel?.();
      }
      hubMockState.cloudGuest = false;
      await renderPicker();
      expect(hubMockState.uploadLibraryAsset).not.toHaveBeenCalled();
      if (mode !== 'redirect') expect(document.querySelector('.hf-toast-viewport')).toBeNull();
      if (mode === 'popup') {
        await act(async () => { await requests[0].onAuthSuccess!(); });
        expect(hubMockState.uploadLibraryAsset).toHaveBeenCalledExactlyOnceWith(file, expect.anything());
        expect(handoff).toHaveBeenCalledOnce();
      } else if (mode === 'redirect') {
        const retry = document.querySelector<HTMLButtonElement>('.hf-toast-viewport button')!;
        const pick = vi.spyOn(host.querySelector<HTMLInputElement>('input[type=file]')!, 'click');
        await act(async () => retry.click());
        expect(pick).toHaveBeenCalledOnce();
        expect(handoff).not.toHaveBeenCalled();
      } else {
        expect(handoff).not.toHaveBeenCalled();
        expect(host.querySelector('button')?.disabled).toBe(false);
      }
      window.dispatchEvent(new Event('pagehide'));
      await act(async () => root.render(null));
      await renderPicker();
      expect(document.querySelector('.hf-toast-viewport')).toBeNull();
    } finally {
      unsubscribe();
    }
  });

  it.each([
    ['unknown', 'Check the asset library before uploading unconfirmed files again.'],
    ['rejected', 'Could not upload photo.png'],
  ] as const)('distinguishes a product photo upload with outcome %s', async (outcome, message) => {
    const handoff = vi.fn();
    hubMockState.uploadLibraryAsset.mockRejectedValueOnce(new AssetUploadError(outcome));
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <AdsPhotoHandoff.Provider value={handoff}><ProductPhotoButton active /></AdsPhotoHandoff.Provider>
      </I18nProvider>,
    ));
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [new File(['photo'], 'photo.png', { type: 'image/png' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(document.querySelector('.hf-toast-viewport')?.textContent).toContain(message);
    expect(input.disabled).toBe(false);
    expect(handoff).not.toHaveBeenCalled();
    expect(hubMockState.uploadLibraryAsset).toHaveBeenCalledOnce();
  });

  it('keeps the first product upload when the other picker is used after sign-in', async () => {
    safeSessionStorage()?.setItem('om-ads-reselect-product-photo', String(Date.now() + 60_000));
    const handoff = vi.fn();
    const upload = Promise.withResolvers<{ id: string; currentVersionId: string }>();
    hubMockState.uploadLibraryAsset.mockReturnValueOnce(upload.promise).mockRejectedValue(new Error('offline'));
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <AdsPhotoHandoff.Provider value={handoff}><ProductPhotoButton active /></AdsPhotoHandoff.Provider>
      </I18nProvider>,
    ));
    const retry = document.querySelector<HTMLButtonElement>('.hf-toast-viewport button')!;
    expect(retry.disabled).toBe(false);
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
    const select = async (name: string) => {
      const file = new File(['test'], name, { type: 'image/png' });
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    };
    await select('first.png');
    expect(retry.disabled).toBe(true);
    expect(input.disabled).toBe(true);
    await act(async () => retry.click());
    await select('second.png');
    await act(async () => upload.resolve({ id: 'first', currentVersionId: 'v1' }));
    expect(hubMockState.uploadLibraryAsset).toHaveBeenCalledOnce();
    expect(handoff).toHaveBeenCalledExactlyOnceWith({ name: 'first.png', reference: { assetId: 'first', versionId: 'v1' } });
  });

  it('keeps the picker available without navigating on cancellation or failed upload', async () => {
    const handoff = vi.fn();
    hubMockState.uploadLibraryAsset.mockRejectedValue(new Error('offline'));
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <AdsPhotoHandoff.Provider value={handoff}><ProductPhotoButton active /></AdsPhotoHandoff.Provider>
      </I18nProvider>,
    ));
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(hubMockState.uploadLibraryAsset).not.toHaveBeenCalled();
    Object.defineProperty(input, 'files', { value: [new File(['test'], 'test.png', { type: 'image/png' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(handoff).not.toHaveBeenCalled();
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(document.querySelector('.hf-toast-viewport [role=alert]')?.textContent).toContain('test.png');
    expect(host.querySelector('button')?.disabled).toBe(false);
  });

  async function openFirstTemplateAndClickFullKit(options?: { uploadFile?: File }) {
    const card = host.querySelector<HTMLButtonElement>('[data-curated-template]')!;
    expect(card).toBeTruthy();
    await act(async () => {
      card.click();
    });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).toBeTruthy();

    if (options?.uploadFile) {
      const fileInput = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(fileInput, 'files', { value: [options.uploadFile], configurable: true });
      await act(async () => {
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });
    }

    const kitCta = dialog.querySelector<HTMLButtonElement>('.om-ads-lightbox-secondary')!;
    expect(kitCta).toBeTruthy();
    await act(async () => {
      kitCta.click();
      await Promise.resolve();
    });
  }

  it.each([
    { input: 'brief', offer: 'all' },
    { input: 'photo', offer: 'all' },
    { input: 'photo', offer: 'text-only' },
    { input: 'url', offer: 'edit-only' },
    { input: 'url', offer: 'text-only' },
    { input: 'url', offer: 'all' },
    { input: 'photo+url', offer: 'all' },
  ])('matches Hero Visual starter models to $input with $offer', async ({ input, offer }) => {
    const hasPhoto = input.includes('photo');
    const hasUrl = input.includes('url');
    const chrome = makeChrome();
    hubMockState.account = {
      state: 'signed-in', userId: 'starter', plan: 'free', hasBalance: false,
      signupGrantUsage: {
        enabled: true, status: 'active', balanceUsd: '1', expiresAt: null, defaultImageModelId: 'text-only',
        models: [
          { publicModelId: 'text-only', requestKind: 'image_generations' },
          { publicModelId: 'edit-only', requestKind: 'image_generations', textToImage: false, imageToImage: true, maxInputImages: 1 },
          { publicModelId: 'both-modes', requestKind: 'image_generations', imageToImage: true, maxInputImages: 1 },
        ],
      },
    };
    const grant = hubMockState.account.signupGrantUsage!;
    if (offer !== 'all') {
      grant.models = grant.models.filter(model => model.publicModelId === offer);
      grant.defaultImageModelId = offer;
    }
    await renderHub(chrome);
    if (hasPhoto) {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:product');
      hubMockState.uploadLibraryAsset.mockResolvedValue({ id: 'product', currentVersionId: 'v1', name: 'photo.png' });
      const photoInput = host.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!;
      Object.defineProperty(photoInput, 'files', { value: [new File(['photo'], 'photo.png', { type: 'image/png' })] });
      await act(async () => { photoInput.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    if (!hasPhoto || hasUrl) {
      const brief = host.querySelector<HTMLTextAreaElement>('textarea')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(brief, hasUrl ? 'https://shop.example/product' : 'A product poster');
      await act(async () => { brief.dispatchEvent(new Event('input', { bubbles: true })); });
    }
    await act(async () => { host.querySelector<HTMLButtonElement>('.om-sume-submit-btn')!.click(); });
    expect(chrome.openInSuperAgent).toHaveBeenCalledOnce();
    const instructions = vi.mocked(chrome.openInSuperAgent!).mock.calls[0]![0].hiddenInstructions;
    if (offer === 'all') {
      expect(instructions).toContain('Deliver the generated image directly as the only artwork');
      expect(instructions).toContain('only published aspect ratio and resolution pairs');
    }
    if (input === 'photo+url') {
      expect(instructions).toContain('Keep the uploaded photo as the sole reference');
      expect(instructions).not.toContain('import useful product photos');
    }
    if (input === 'url') {
      expect(instructions).toContain('Agent calls can consume credits');
      expect(instructions).toContain('do not claim the balance is unchanged');
      expect(instructions).toContain('If the product cannot be verified, stop');
      if (offer !== 'text-only') {
        expect(instructions).toContain('exactly one photo');
        expect(instructions).toContain('do not suggest multiple uploads');
      } else {
        expect(instructions).not.toContain('ask the user to upload');
      }
      expect(instructions).toContain('Inspect https://shop.example/product');
      expect(instructions).not.toContain('No starter credit image model supports this input');
      if (offer === 'edit-only') {
        expect(instructions).toContain('After importing one product photo, use it as the sole reference with: edit-only.');
        expect(instructions).toContain('ask the user to upload a product photo');
        expect(instructions).not.toContain('text-only');
      } else if (offer === 'text-only') {
        expect(instructions).toContain('Without a reference, use: text-only.');
        expect(instructions).not.toContain('edit-only');
      } else {
        expect(instructions).toContain('sole reference with: edit-only, both-modes.');
        expect(instructions).toContain('Without a reference, use: text-only, both-modes.');
      }
      return;
    }
    if (offer === 'text-only') {
      expect(instructions).toContain('No starter credit image model supports this input');
      expect(instructions).not.toContain('text-only');
      return;
    }
    expect(instructions).toContain('both-modes');
    expect(instructions).toContain(hasPhoto ? 'edit-only' : 'text-only');
    expect(instructions).not.toContain(hasPhoto ? 'text-only' : 'edit-only');
  });

  it('uses assetMediaUrl instead of modal blob URL in AdsHeroComposer chip after dialog closes', async () => {
    hubMockState.account = { state: 'signed-in', userId: 'user-paid-1', plan: 'pro', hasBalance: true };
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:modal-owned-thumb');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    hubMockState.uploadLibraryAsset.mockResolvedValue({
      id: 'asset-chip-1',
      currentVersionId: 'ver-chip-1',
      name: 'lotion.png',
    });

    await renderHub(makeChrome());
    await openFirstTemplateAndClickFullKit({
      uploadFile: new File(['img'], 'lotion.png', { type: 'image/png' }),
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(revokeSpy).toHaveBeenCalledWith('blob:modal-owned-thumb');
    const chipThumb = host.querySelector<HTMLImageElement>('.om-sume-file-chip-thumb')!;
    expect(chipThumb).toBeTruthy();
    expect(chipThumb.getAttribute('src')).toBe(assetMediaUrl('asset-chip-1', 'ver-chip-1'));
    expect(chipThumb.getAttribute('src')).not.toContain('blob:');
  });

  it('does not mark Marketing Studio used on guest submit and scopes first-visit default per account', async () => {
    const chrome = makeChrome();
    hubMockState.cloudGuest = true;
    hubMockState.account = null;

    await renderHub(chrome);

    const textarea = host.querySelector<HTMLTextAreaElement>('.om-sume-composer-input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(textarea, 'https://example.com/serum');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const submitBtn = host.querySelector<HTMLButtonElement>('.om-sume-submit-btn')!;
    await act(async () => {
      submitBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Guest submit must NOT mark Marketing Studio as used in localStorage.
    expect(safeLocalStorage()?.length ?? 0).toBe(0);

    // Clear draft so we inspect the clean first-visit default when a brand-new paid account signs in.
    clearAdsHeroGuestDraft();
    hubMockState.cloudGuest = false;
    hubMockState.accountEpoch = 1;
    hubMockState.account = { state: 'signed-in', userId: 'user-brand-new', plan: 'pro', hasBalance: true };
    await renderHub(chrome);
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('Hero Visual');

    // Submit once as authenticated user-brand-new -> marks ONLY user-brand-new.
    await act(async () => {
      setValue.call(textarea, 'Authenticated launch brief');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.om-sume-submit-btn')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(safeLocalStorage()?.getItem('om.marketingStudio.used.v2:user-brand-new')).toBe('1');
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('All-channel kit');

    // Switching to another brand-new paid account on the same browser resets back to Hero Visual.
    hubMockState.accountEpoch = 2;
    hubMockState.account = { state: 'signed-in', userId: 'user-second-account', plan: 'pro', hasBalance: true };
    await renderHub(chrome);
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('Hero Visual');
  });

  it('aligns "Build full 6-piece kit in this style" CTA across guest, free, zero-balance paid, and funded paid users', async () => {
    // (a) Guest user -> stays on Hero Visual + shows sign-in guidance with action button
    const latestToast = () => Array.from(document.querySelectorAll('.motion-feedback-layer [role="status"]')).at(-1)!;

    const guestChrome = makeChrome();
    hubMockState.cloudGuest = true;
    hubMockState.account = null;
    await renderHub(guestChrome);
    await openFirstTemplateAndClickFullKit();
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('Hero Visual');
    const guestToast = latestToast();
    expect(guestToast?.textContent).toContain('sign in to unlock full 6-piece kits');
    const guestActionBtn = guestToast.querySelector<HTMLButtonElement>('button')!;
    await act(async () => {
      guestActionBtn.click();
    });
    expect(guestChrome.startGuestSignIn).toHaveBeenCalledTimes(1);

    // (b) Free signed-in user -> stays on Hero Visual + shows upgrade guidance with action button
    const freeChrome = makeChrome();
    hubMockState.cloudGuest = false;
    hubMockState.accountEpoch = 1;
    hubMockState.account = { state: 'signed-in', userId: 'user-free', plan: 'free', hasBalance: true };
    await renderHub(freeChrome);
    await openFirstTemplateAndClickFullKit();
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('Hero Visual');
    const freeToast = latestToast();
    expect(freeToast?.textContent).toContain('upgrade to build a full 6-piece kit');
    await act(async () => {
      freeToast.querySelector<HTMLButtonElement>('button')!.click();
    });
    expect(freeChrome.openSubscriptionSettings).toHaveBeenCalledTimes(1);

    // (c) Zero-balance paid user -> stays on Hero Visual (consistent with zero-balance rule) + shows top-up guidance
    const zeroBalChrome = makeChrome();
    hubMockState.accountEpoch = 2;
    hubMockState.account = { state: 'signed-in', userId: 'user-zero-bal', plan: 'pro', hasBalance: false };
    await renderHub(zeroBalChrome);
    await openFirstTemplateAndClickFullKit();
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('Hero Visual');
    const zeroBalToast = latestToast();
    expect(zeroBalToast?.textContent).toContain('add credits to build a full 6-piece kit');
    await act(async () => {
      zeroBalToast.querySelector<HTMLButtonElement>('button')!.click();
    });
    expect(zeroBalChrome.openSubscriptionSettings).toHaveBeenCalledTimes(1);

    // (d) Funded paid user -> switches directly to All-channel kit
    const fundedChrome = makeChrome();
    hubMockState.accountEpoch = 3;
    hubMockState.account = { state: 'signed-in', userId: 'user-funded', plan: 'pro', hasBalance: true };
    await renderHub(fundedChrome);
    const toastCountBeforeFunded = document.querySelectorAll('.motion-feedback-layer [role="status"]').length;
    await openFirstTemplateAndClickFullKit();
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('All-channel kit');
    expect(document.querySelectorAll('.motion-feedback-layer [role="status"]').length).toBeLessThanOrEqual(toastCountBeforeFunded);
  });

  it('resets hero channel back to Hero Visual on direct same-tier account switch and when full-kit fallback toast appears after manual channel change', async () => {
    const chrome = makeChrome();
    hubMockState.cloudGuest = false;
    hubMockState.accountEpoch = 10;
    hubMockState.account = { state: 'signed-in', userId: 'user-free-a', plan: 'free', hasBalance: true };
    await renderHub(chrome);

    // Manually switch channel from Hero Visual to Short Video
    const trigger = host.querySelector<HTMLButtonElement>('[data-hero-channel-select]')!;
    await act(async () => {
      trigger.click();
    });
    const shortVideoOption = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find(el => el.textContent?.includes('Short Video'));
    expect(shortVideoOption).toBeTruthy();
    await act(async () => {
      shortVideoOption!.click();
    });
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('TikTok / Reels');

    // Clicking "Build full 6-piece kit" as a free user shows Hero Visual fallback toast AND resets selector to Hero Visual
    await openFirstTemplateAndClickFullKit();
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('Hero Visual');

    // Manually switch to Short Video again, then switch directly to another account with identical plan & balance
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-hero-channel-select]')!.click();
    });
    const shortVideoOptionAgain = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find(el => el.textContent?.includes('Short Video'));
    await act(async () => {
      shortVideoOptionAgain!.click();
    });
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('TikTok / Reels');

    hubMockState.accountEpoch = 11;
    hubMockState.account = { state: 'signed-in', userId: 'user-free-b', plan: 'free', hasBalance: true };
    await renderHub(chrome);
    expect(host.querySelector('[data-hero-channel-select]')?.textContent).toContain('Hero Visual');
  });

  it('persists guest Hero draft (including styleTemplateId) before sign-in from model picker and full-kit fallback, and restores it after sign-in', async () => {
    const chrome = makeChrome();
    hubMockState.cloudGuest = true;
    hubMockState.account = null;
    await renderHub(chrome);

    // Apply a template style first (triggers guest full-kit fallback toast)
    await openFirstTemplateAndClickFullKit();
    const textarea = host.querySelector<HTMLTextAreaElement>('.om-sume-composer-input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(textarea, 'Ceramic pour-over kettle brief');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // (1) Clicking full-kit fallback Sign in button persists brief + styleTemplateId before redirect
    const guestToast = Array.from(document.querySelectorAll('.motion-feedback-layer [role="status"]')).at(-1)!;
    await act(async () => {
      guestToast.querySelector<HTMLButtonElement>('button')!.click();
    });
    expect(chrome.startGuestSignIn).toHaveBeenCalledTimes(1);
    const savedFromFallback = consumeAdsHeroGuestDraft();
    expect(savedFromFallback?.heroUrl).toBe('Ceramic pour-over kettle brief');
    expect(savedFromFallback?.channelId).toBe('quick-hero');
    expect(savedFromFallback?.styleTemplateId).toBeTruthy();

    // (2) Clicking cloud model picker as guest also persists the full draft before redirect
    const modelPickerBtn = host.querySelector<HTMLButtonElement>('[data-testid="mock-guest-model-picker"]')!;
    expect(modelPickerBtn).toBeTruthy();
    await act(async () => {
      modelPickerBtn.click();
    });
    expect(chrome.startGuestSignIn).toHaveBeenCalledTimes(2);

    // (3) Returning signed-in restores heroUrl, channelId, styleId, and the applied styleTemplate chip
    hubMockState.cloudGuest = false;
    hubMockState.accountEpoch = 1;
    hubMockState.account = { state: 'signed-in', userId: 'user-restored', plan: 'free', hasBalance: true };
    await renderHub(chrome);
    expect(host.querySelector<HTMLTextAreaElement>('.om-sume-composer-input')?.value).toBe('Ceramic pour-over kettle brief');
    expect(host.querySelector('.om-sume-style-chip')).toBeTruthy();
  });

  it('passes validated workflowChannel on workflow attachments for Hero Visual and All-channel launches', async () => {
    const chrome = makeChrome();
    hubMockState.cloudGuest = false;
    hubMockState.account = { state: 'signed-in', userId: 'user-channel-check', plan: 'pro', hasBalance: true };
    await renderHub(chrome);

    const textarea = host.querySelector<HTMLTextAreaElement>('.om-sume-composer-input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(textarea, 'Single hero poster launch');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.om-sume-submit-btn')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const firstPayload = vi.mocked(chrome.openInSuperAgent!).mock.calls[0]?.[0];
    const firstWorkflow = firstPayload?.attachments?.find(item => item.kind === 'workflow');
    expect(firstWorkflow?.workflowChannel).toBe('quick-hero');

    // Second launch for returning paid user defaults to All-channel kit
    await act(async () => {
      setValue.call(textarea, 'Full multi-channel campaign');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.om-sume-submit-btn')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const secondPayload = vi.mocked(chrome.openInSuperAgent!).mock.calls[1]?.[0];
    const secondWorkflow = secondPayload?.attachments?.find(item => item.kind === 'workflow');
    expect(secondWorkflow?.workflowChannel).toBe('all-channel');
  });

  it('uses platform-agnostic screenshot/link placeholder copy and guides blocked product URLs to screenshot upload', async () => {
    const chrome = makeChrome();
    await renderHub(chrome);

    const textarea = host.querySelector<HTMLTextAreaElement>('.om-sume-composer-input')!;
    expect(textarea.placeholder).toMatch(/screenshot/i);
    expect(textarea.placeholder).toMatch(/URL/i);
    expect(textarea.placeholder).not.toMatch(/\bNaver\b/i);

    const blockedUrlRule = productUrlGuidance('https://shop.example.com/item/1', false, false) ?? '';
    expect(blockedUrlRule).toMatch(/without fabricating product details or generating substitute generic artwork/i);
    expect(blockedUrlRule).toMatch(/product-page screenshot/i);

    const photoWithUrlRule = productUrlGuidance('https://shop.example.com/item/1', false, true) ?? '';
    expect(photoWithUrlRule).toMatch(/uploaded product photo\/screenshot/i);
    expect(photoWithUrlRule).toMatch(/skip inaccessible pages/i);

    const starterUrlRule = heroSignupGrantGuidance(
      {
        enabled: true,
        status: 'active',
        balanceUsd: '1',
        expiresAt: null,
        defaultImageModelId: 'both-modes',
        models: [{ publicModelId: 'both-modes', requestKind: 'image_generations', imageToImage: true, maxInputImages: 1 }],
      },
      'url',
    ) ?? '';
    expect(starterUrlRule).toMatch(/upload a product photo or product-page screenshot/i);
    expect(starterUrlRule).not.toMatch(/working product link|working link/i);
  });
});
