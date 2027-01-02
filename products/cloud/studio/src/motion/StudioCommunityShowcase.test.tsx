// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { consumeExternalCheckoutPending, subscribeEntitlementModal } from './entitlementModalBus';
import { I18nProvider, ensureLocaleNamespaces, useI18n } from '../i18n/I18n';
import * as tracking from './exploreTracking';
import { StudioCommunityShowcase, loadNanoCatalog, resetNanoCatalogForTest } from './StudioCommunityShowcase';
import { guestMediaCatalog } from './guestMediaCatalog';

let account: { signupGrantUsage?: import('../../../shared/signup-grant').SignupGrantUsage; state: string; authMode: string; plan?: string; appUserId?: string; activeWorkspace?: { externalWorkspaceId: string } };
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account, error: false, refresh: vi.fn() }) }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T09:00:00Z'));
  setCachedCloudDisklessMode(true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function showOffer() {
  await act(async () => root.render(<StudioCommunityShowcase modality="video" selectedHubId="seedance-2-5"
    onSelectHub={() => {}} onRemix={() => {}} />));
}

it('opens hosted guest sign-in from the offer without leaving the Community tab', async () => {
  account = { state: 'signed-out', authMode: 'oidc' };
  const request = vi.fn();
  const unsubscribe = subscribeEntitlementModal(request);
  try {
    await showOffer();
    await act(async () => host.querySelector<HTMLButtonElement>('button.om-hub-promo-pill')!.click());
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'guest', hookId: 'model_hub_bf_pill', preferPopup: true, attribution: { studioId: 'cinema', modality: 'video' },
    }));
    expect(host.querySelector('.om-studio-community')?.getAttribute('data-hub')).toBe('seedance-2-5');
  } finally {
    unsubscribe();
  }
});

it('binds hosted pricing to the signed-in Free account and opens it in a separate tab', async () => {
  account = { state: 'signed-in', authMode: 'oidc', plan: 'free', appUserId: 'user-42' };
  await showOffer();
  const link = host.querySelector<HTMLAnchorElement>('a.om-hub-promo-pill')!;
  const url = new URL(link.href);
  expect(link.target).toBe('_blank');
  expect(url.origin).toBe(location.origin);
  expect(url.pathname).toBe('/auth/upgrade-handoff');
  expect(url.searchParams.get('requireAuth')).toBe('1');
  expect(url.searchParams.get('expectedAppUserId')).toBe('user-42');
  expect(url.searchParams.get('targetPath')).toContain('/pricing');
  expect(url.searchParams.get('od_entry_source')).toBe('model_hub_bf_pill');
  link.addEventListener('click', event => event.preventDefault(), { once: true });
  await act(async () => link.click());
  expect(consumeExternalCheckoutPending()).toMatchObject({
    hookId: 'model_hub_bf_pill', attribution: { studioId: 'cinema', modality: 'video' },
  });
});

it('binds the OpenGame Model Hub offer to the active workspace so a stale tab gets the workspace mismatch guard', async () => {
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  try {
    account = { state: 'signed-in', authMode: 'oidc', plan: 'free', appUserId: 'user-42', activeWorkspace: { externalWorkspaceId: 'ws_selected' } };
    await showOffer();
    const url = new URL(host.querySelector<HTMLAnchorElement>('a.om-hub-promo-pill')!.href);
    expect(url.pathname).toBe('/auth/upgrade-handoff');
    expect(url.searchParams.get('requireAuth')).toBe('1');
    expect(url.searchParams.get('expectedAppUserId')).toBe('user-42');
    expect(url.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_selected');
    expect(url.searchParams.get('studioReturnPage')).toBe(location.pathname + location.search);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('omits the upgrade offer for Ultra accounts', async () => {
  account = { state: 'signed-in', authMode: 'oidc', plan: 'ultra' };
  await showOffer();
  expect(host.querySelector('.om-studio-community')).not.toBeNull();
  expect(host.querySelector('.om-hub-promo-pill')).toBeNull();
});

it('keeps a selected category and its tracking key when changing languages', async () => {
  account = { state: 'signed-out', authMode: 'oidc' };
  const report = vi.spyOn(tracking, 'reportHubClick');
  function SwitchLocale() {
    const { setLocale } = useI18n();
    return <button data-switch-locale onClick={() => setLocale('zh-CN')}>Switch language</button>;
  }
  await ensureLocaleNamespaces('zh-CN', ['model-hub']);
  await loadNanoCatalog();
  await act(async () => root.render(<I18nProvider initialLocale="en"><SwitchLocale />
    <StudioCommunityShowcase modality="image" selectedHubId="nano-banana-3" onSelectHub={() => {}} onRemix={() => {}} />
  </I18nProvider>));
  const category = [...host.querySelectorAll<HTMLButtonElement>('.om-hub-editorial-tabs button')].find(tab => tab.textContent === 'Architecture')!;
  await act(async () => category.click());
  expect(report).toHaveBeenCalledWith('nano-banana-3', 'hub_videos', 'category_select', expect.objectContaining({ filter: 'architecture-space' }));
  const cardIds = () => [...host.querySelectorAll<HTMLElement>('[data-template-id]')].map(card => card.dataset.templateId);
  const before = cardIds();
  expect(before.length).toBeGreaterThan(0);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-switch-locale]')!.click());
  expect(host.querySelector('.om-hub-editorial-tabs [aria-selected="true"]')?.textContent).not.toBe('Architecture');
  expect(cardIds()).toEqual(before);
});

it('sends one-based card and detail positions and carries the displayed 2:3 ratio into remix', async () => {
  account = { state: 'signed-out', authMode: 'oidc' };
  const remix = vi.fn();
  const report = vi.spyOn(tracking, 'reportHubClick');
  await act(async () => root.render(<StudioCommunityShowcase modality="image" selectedHubId="nano-banana-3" onSelectHub={() => {}} onRemix={remix} />));
  const first = host.querySelector<HTMLElement>('[data-template-id]')!;
  await act(async () => first.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!.click());
  expect(remix.mock.lastCall?.[4]).toMatchObject({ position: 1, area: 'card' });
  await act(async () => first.querySelector<HTMLButtonElement>('.om-hub-showcase-media button')!.click());
  expect(report).toHaveBeenCalledWith('nano-banana-3', 'hub_videos', 'open_detail', expect.objectContaining({ position: 1 }));
  await act(async () => document.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!.click());
  expect(remix.mock.lastCall?.[4]).toMatchObject({ position: 1, area: 'detail' });
  const portrait = host.querySelector<HTMLElement>('[data-template-id="nb3-127"]')!;
  await act(async () => portrait.querySelector<HTMLButtonElement>('.om-hub-showcase-media button')!.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('2:3');
  await act(async () => document.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!.click());
  expect(remix.mock.lastCall?.[3]).toBe('2:3');
});

it('shows the Seedance 2.6 tab after Gemini 4 Neon with deduplicated templates and remix handoff', async () => {
  account = { state: 'signed-out', authMode: 'oidc' };
  const onSelectHub = vi.fn();
  const onRemix = vi.fn();
  await act(async () => root.render(
    <StudioCommunityShowcase modality="video" selectedHubId={null} onSelectHub={onSelectHub} onRemix={onRemix} />,
  ));
  const tabs = [...host.querySelectorAll<HTMLButtonElement>('.om-studio-community-model-tab')];
  expect(tabs.map(tab => tab.textContent?.trim())).toEqual([
    'All models', 'HappyWan', 'Seedance 2.5', 'Gemini 4 Neon', 'Seedance 2.6',
  ]);
  expect(host.querySelector('.om-studio-community-learn')).toBeNull();
  const allIds = [...host.querySelectorAll<HTMLElement>('[data-template-id]')].map(el => el.dataset.templateId!);
  expect(new Set(allIds).size).toBe(allIds.length);
  expect(allIds.some(id => id.startsWith('sd26-'))).toBe(true);
  await act(async () => tabs[4].click());
  expect(onSelectHub).toHaveBeenCalledWith('seedance-2-6');

  await act(async () => root.render(
    <StudioCommunityShowcase modality="video" selectedHubId="seedance-2-6" onSelectHub={onSelectHub} onRemix={onRemix} />,
  ));
  const learn = host.querySelector<HTMLAnchorElement>('.om-studio-community-learn')!;
  expect(learn.textContent).toContain('Learn about Seedance 2.6');
  expect(learn.href).toBe('https://open-design.ai/tools/seedance-2-6-video-generator/');
  expect(learn.target).toBe('_blank');
  expect(learn.relList.contains('noopener')).toBe(true);
  const sd26Cards = [...host.querySelectorAll<HTMLElement>('[data-template-id]')];
  expect(sd26Cards.length).toBe(106);
  expect(sd26Cards[0].dataset.templateId).toBe('sd26-w1-ap-sd687');
  await act(async () => sd26Cards[0].querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!.click());
  expect(onRemix.mock.lastCall?.[2]).toBe('seedance-2-6');

  await act(async () => root.render(
    <StudioCommunityShowcase modality="video" selectedHubId="gemini-4" onSelectHub={onSelectHub} onRemix={onRemix} />,
  ));
  const geminiCols = [...host.querySelectorAll<HTMLElement>('.om-hub-masonry-col')];
  expect(geminiCols.length).toBeGreaterThanOrEqual(3);
  const firstRowIds = geminiCols.slice(0, 3).map(col => col.querySelector<HTMLElement>('[data-template-id]')?.dataset.templateId);
  const secondRowFirstColId = geminiCols[0].querySelectorAll<HTMLElement>('[data-template-id]')[1]?.dataset.templateId;
  expect([...firstRowIds, secondRowFirstColId]).toEqual([
    'gemini-4-x-37', 'gemini-4-x-30', 'gemini-4-x-25', 'gemini-4-h-g28',
  ]);
});

it('links to the Chinese campaign only while the Seedance 2.6 tab is selected', async () => {
  account = { state: 'signed-out', authMode: 'oidc' };
  await ensureLocaleNamespaces('zh-CN', ['model-hub']);
  const renderHub = (id: 'seedance-2-6' | 'seedance-2-5') => act(async () => root.render(
    <I18nProvider initialLocale="zh-CN">
      <StudioCommunityShowcase modality="video" selectedHubId={id} onSelectHub={vi.fn()} onRemix={vi.fn()} />
    </I18nProvider>,
  ));
  await renderHub('seedance-2-6');
  const learn = host.querySelector<HTMLAnchorElement>('.om-studio-community-learn')!;
  expect(learn.textContent).toContain('了解 Seedance 2.6');
  expect(learn.href).toBe('https://open-design.ai/zh/tools/seedance-2-6-video-generator/');
  await renderHub('seedance-2-5');
  expect(host.querySelector('.om-studio-community-learn')).toBeNull();
});

it.each([
  ['sd26-w1-ap-SD687', 'sd26-w1-ap-sd687'],
  ['sd26-w1-lp--on-d581d036c3b0', 'sd26-w1-lp-on-d581d036c3b0'],
  ['sd26-hfl-532', 'sd26-hfl-532'],
  ['sd26-hfl-573', 'sd26-hfl-573'],
  ['sd26-as-91adc46c8167', 'sd26-as-91adc46c8167'],
  ['sd26-unknown', null],
] as const)('handles the campaign remix link %s once without losing the route or history state', async (remix, expected) => {
  const original = window.location.href;
  const state = window.history.state;
  const path = '/cinema/text-to-video?tab=community&hub=seedance-2-6&model=opendesign%3Adoubao-seedance-2-6';
  window.history.replaceState({ idx: 2 }, '', path + '&remix=' + remix + '&prompt=Ignored&ratio=9%3A16&duration=5s&aspect=3%3A4#keep');
  try {
    account = { state: 'signed-out', authMode: 'oidc' };
    const onRemix = vi.fn();
    const show = (ready: boolean) => act(async () => root.render(
      <StudioCommunityShowcase modality="video" selectedHubId="seedance-2-6"
        onSelectHub={vi.fn()} onRemix={onRemix} catalog={ready ? guestMediaCatalog : undefined} />,
    ));
    await show(false);
    expect(onRemix).not.toHaveBeenCalled();
    await show(true);
    await show(false);
    await show(true);
    if (!expected) {
      expect(onRemix).not.toHaveBeenCalled();
      return;
    }
    expect(onRemix).toHaveBeenCalledTimes(1);
    const [item, prompt, hubId, aspect] = onRemix.mock.calls[0];
    expect(item.id).toBe(expected);
    expect(prompt).toBe(item.prompt.trim());
    expect(prompt).not.toMatch(/@|seedance\s*2\.5|start image|首帧/i);
    expect(hubId).toBe('seedance-2-6');
    expect(aspect).toBeTruthy();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(path + '#keep');
    expect(window.history.state).toEqual({ idx: 2 });
  } finally {
    window.history.replaceState(state, '', original);
  }
});

it('shows current signup credit for the live flagship on any plan and hides it on a stale catalog', async () => {
  const modelId = 'nano-banana-3';
  const id = 'opendesign:' + modelId;
  account = {
    state: 'signed-in', authMode: 'oidc', plan: 'go',
    signupGrantUsage: {
      enabled: true, status: 'active', balanceUsd: '0.09', expiresAt: '2027-01-01T00:00:00Z',
      defaultImageModelId: modelId, models: [{ publicModelId: modelId, requestKind: 'image_generations' }],
    },
  };
  const show = async (available: boolean) => act(async () => root.render(
    <I18nProvider initialLocale="en"><StudioCommunityShowcase modality="image" selectedHubId="nano-banana-3"
      onSelectHub={() => {}} onRemix={() => {}} catalog={{
        ...guestMediaCatalog,
        status: { ...guestMediaCatalog.status, providers: [{
          id: 'opendesign', label: 'OpenDesign', credentialSource: 'environment', available,
          enabled: true, configured: true, verification: 'verified', reason: '',
          mediaEntitlement: 'not-included', signupGrantState: 'active', entitledModelIds: [id], signupGrantOnlyModelIds: [id],
        }] },
        models: [{ id, modelId, label: 'Nano Banana 3', provider: 'opendesign', imageAccess: 'grant',
          source: 'live', modality: 'image', mode: 'text-to-image' }],
      }} /></I18nProvider>,
  ));
  await show(true);
  expect(host.textContent).toContain('Shared signup gift remaining: $0.09');
  expect(host.textContent).not.toContain('Lite generates 1K');
  await show(false);
  expect(host.textContent).not.toContain('Shared signup gift remaining:');
});

it('omits the empty gift notice for a runnable cloud Go flagship without promising an upgrade', async () => {
  account = { state: 'signed-in', authMode: 'oidc', plan: 'go',
    signupGrantUsage: {
      enabled: false, status: 'ineligible', balanceUsd: '0', expiresAt: null, defaultImageModelId: null, models: [],
    },
  };
  const flagship = {
    ...guestMediaCatalog.models.find(model => model.modelId === 'nano-banana-3-lite')!,
    source: 'live' as const, modelId: 'nano-banana-3', id: 'opendesign:nano-banana-3',
  };
  for (const entitledModelIds of [[], [flagship.id]]) {
    const catalog: typeof guestMediaCatalog = {
      ...guestMediaCatalog,
      models: [flagship],
      status: { ...guestMediaCatalog.status, providers: [{
        id: 'opendesign', label: 'OpenDesign', credentialSource: 'environment',
        enabled: true, verification: 'verified', reason: '',
        available: true, configured: true, mediaEntitlement: 'not-included', plan: 'go', signupGrantState: 'none', entitledModelIds,
      }] },
    };
    await act(async () => root.render(
      <StudioCommunityShowcase modality="image" selectedHubId="nano-banana-3" catalog={catalog}
        onSelectHub={() => {}} onRemix={() => {}} />
    ));
    expect(host.textContent).not.toContain('Upgrade for the flagship model');
    expect(host.textContent?.includes('No active signup gift remains.')).toBe(entitledModelIds.length === 0);
  }
});

it('clears a failed Nano Banana 3 catalog import so a subsequent retry succeeds (OPEND-10331)', async () => {
  let attempts = 0;
  const mockCatalog = {
    aestheticCategories: [{ id: 'portrait', en: 'Portrait' }],
    aestheticTemplates: [{
      id: 'nb3-retry-1',
      titleEn: 'Recovered Template',
      titleZh: '恢复模板',
      category: 'portrait',
      imageUrl: 'https://r.open-design.ai/files/example',
      aspectRatio: 1,
      prompt: 'Studio portrait',
    }],
  } as unknown as Awaited<ReturnType<typeof loadNanoCatalog>>;

  resetNanoCatalogForTest(async () => {
    attempts += 1;
    if (attempts === 1) throw new TypeError('Failed to fetch dynamically imported module: catalog.json');
    return { default: mockCatalog };
  });

  try {
    await expect(loadNanoCatalog()).rejects.toThrow(/dynamically imported module/);
    expect(attempts).toBe(1);

    const loaded = await loadNanoCatalog();
    expect(attempts).toBe(2);
    expect(loaded).toBe(mockCatalog);

    // Subsequent calls reuse the resolved catalog without re-fetching.
    expect(await loadNanoCatalog()).toBe(mockCatalog);
    expect(attempts).toBe(2);
  } finally {
    resetNanoCatalogForTest();
  }
});
