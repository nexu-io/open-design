// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { I18nProvider, translate } from '../i18n/I18n';
import { creativeStudios } from '../../../shared/studio-catalog';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { clearAuthPendingDraft, readAuthPendingDraft } from './authRecoveryStore';
import { subscribeEntitlementModal, type EntitlementModalRequest } from './entitlementModalBus';
import { GalleryFilterPopover } from './GalleryFilters';
import { StudioPromptBox } from './HomePromptBox';
import { MotionStudioPage } from './MotionStudioPage';
import { SiteFooter } from './SiteFooter';
import { setPrivateSwrIdentity } from './swrCache';
import { requestTemplateSuperAgent } from './templateHandoff';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { prepareStudioSearchCatalog } from './workspaceSearchCatalog';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  safeSessionStorage()?.clear();
  safeLocalStorage()?.clear();
  clearAuthPendingDraft();
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
  clearAuthPendingDraft();
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  safeSessionStorage()?.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('12/22 site-merge dogfooding Studio frontend fixes', () => {
  it('intercepts cloud guest submit in StudioPromptBox and preserves draft (OPEND-8436)', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');
    window.history.replaceState(null, '', '/motion');
    const modalRequests: Array<{ mode?: string; hookId?: string; preferPopup?: boolean }> = [];
    const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
    const onOpenAgent = vi.fn();

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <StudioPromptBox hints={['Sample hint']} mode="motion" onOpenAgent={onOpenAgent} label="Describe" />
          </I18nProvider>,
        );
      });
      const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '15 秒产品发布会片头');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
      });

      expect(onOpenAgent).not.toHaveBeenCalled();
      expect(modalRequests).toHaveLength(1);
      expect(modalRequests[0]).toMatchObject({ mode: 'guest', hookId: 'studio_generate', preferPopup: true });
      expect(textarea.value).toBe('15 秒产品发布会片头');
      expect(readAuthPendingDraft()?.instruction).toBe('15 秒产品发布会片头');
    } finally {
      unsubscribe();
      window.history.replaceState(null, '', '/');
    }
  });

  it('intercepts cloud guest scene clicks in MotionStudioPage without jumping to agent (OPEND-8436)', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [], total: 0, next: null })));
    const modalRequests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
    const onOpenAgent = vi.fn();
    const chrome = {
      guestMode: true,
      switchingDisabled: false,
      workspace: { projects: [], status: null, busy: false, error: '' },
    } as unknown as WorkspaceChrome;

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <WorkspaceChromeContext.Provider value={chrome}>
              <MotionStudioPage active={false} editorDisabled={false} onOpenEditor={vi.fn()} onOpenAgent={onOpenAgent} />
            </WorkspaceChromeContext.Provider>
          </I18nProvider>,
        );
      });
      const sceneBtn = host.querySelector<HTMLButtonElement>('.om-motion-scene')!;
      await act(async () => { sceneBtn.click(); });

      expect(onOpenAgent).not.toHaveBeenCalled();
      expect(modalRequests).toHaveLength(1);
      expect(modalRequests[0]).toMatchObject({ mode: 'guest', hookId: 'studio_generate', preferPopup: true });
      expect(readAuthPendingDraft()?.action).toBe('create_brief');

      // Completing popup sign-in establishes the signed-in scope, replays the scene handoff, and clears the pending draft.
      setCloudAuthHint('authenticated');
      setPrivateSwrIdentity({ userId: 'user-1', workspaceId: 'ws-1' });
      await act(async () => { await modalRequests[0]?.onAuthSuccess?.(); });
      expect(onOpenAgent).toHaveBeenCalledTimes(1);
      expect(readAuthPendingDraft()).toBeNull();
    } finally {
      setPrivateSwrIdentity(null);
      unsubscribe();
    }
  });

  it('continues template Run in Super Agent after popup sign-in and defers redirect draft save', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');
    const modalRequests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
    const onOpen = vi.fn();

    try {
      requestTemplateSuperAgent({ guestMode: true, templateId: 'tpl-hero', onOpen });
      expect(onOpen).not.toHaveBeenCalled();
      expect(modalRequests).toHaveLength(1);
      expect(modalRequests[0]).toMatchObject({
        mode: 'guest',
        hookId: 'template_use',
        preferPopup: true,
        pendingRedirectDraft: { action: 'use_template', templateId: 'tpl-hero' },
      });
      expect(readAuthPendingDraft()).toBeNull();

      await modalRequests[0]?.onAuthSuccess?.();
      expect(onOpen).toHaveBeenCalledTimes(1);

      modalRequests[0]?.onBeforeAuthRedirect?.();
      expect(readAuthPendingDraft()).toMatchObject({ action: 'use_template', templateId: 'tpl-hero' });
    } finally {
      unsubscribe();
    }
  });

  it('renders same-origin relative legal links in SiteFooter on merged site (OPEND-8440)', async () => {
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: 'https://studio.example.invalid',
      pagePrefix: '/studio',
      apiPrefix: '/studio/_api/site',
      authPrefix: '/studio/_api/game',
      assetPrefix: '/studio-assets/game/build-1',
    }));
    resetPublicBaseCache();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SiteFooter />
        </I18nProvider>,
      );
    });

    const hrefs = [...host.querySelectorAll<HTMLAnchorElement>('.om-capability-legal-links a')].map(el => el.getAttribute('href'));
    expect(hrefs).toEqual(['/zh/privacy/', '/zh/terms/', '/zh/refund-policy/']);
  });

  it('keeps brand facet labels verbatim in GalleryFilterPopover while translating non-brand facets in zh-CN (OPEND-8440)', async () => {
    const groups = [
      { key: 'brand', label: 'Reference brands', values: ['Linear'] },
      { key: 'uses', label: 'Video purpose', values: ['Product launch'] },
    ];
    const renderPopover = (tab: string) => (
      <I18nProvider initialLocale="zh-CN">
        <GalleryFilterPopover
          groups={groups}
          open
          onOpenChange={vi.fn()}
          draft={{}}
          onChange={vi.fn()}
          tab={tab}
          onTabChange={vi.fn()}
          query=""
          onQueryChange={vi.fn()}
          active={false}
          countLabel=""
          onApply={vi.fn()}
          onClear={vi.fn()}
          hasDraft={false}
        />
      </I18nProvider>
    );

    await act(async () => { root.render(renderPopover('brand')); });
    const brandOption = document.querySelector<HTMLButtonElement>('.om-gallery-facet-choice[aria-label="Linear"]');
    expect(brandOption).not.toBeNull();
    expect(brandOption?.textContent).toBe('Linear');
    expect(document.body.textContent).not.toContain('线性');

    await act(async () => { root.render(renderPopover('uses')); });
    const translatedUse = translate('zh-CN', 'Product launch');
    expect(translatedUse).not.toBe('Product launch');
    const useOption = document.querySelector<HTMLButtonElement>(`.om-gallery-facet-choice[aria-label="${translatedUse}"]`);
    expect(useOption).not.toBeNull();
    expect(useOption?.textContent).toBe(translatedUse);
  });

  it('resolves Marketing Studio label collisions to primary ads studio regardless of catalog order and excludes retired marketing when openAds is disabled', () => {
    const zh = (key: string) => translate('zh-CN', key);
    const marketing = creativeStudios.find(s => s.id === 'marketing')!;
    const ads = creativeStudios.find(s => s.id === 'ads')!;

    for (const ordered of [[marketing, ads], [ads, marketing]]) {
      const catalog = prepareStudioSearchCatalog(zh, { openAdsEnabled: true, studios: ordered });
      expect(catalog.items.map(s => s.id)).toEqual(['ads']);
      expect(catalog.entries[0]?.aliases).toEqual(expect.arrayContaining(['Marketing Studio', 'marketing', 'ads']));
    }

    const disabledCatalog = prepareStudioSearchCatalog(zh, { openAdsEnabled: false, studios: [marketing, ads] });
    expect(disabledCatalog.items.map(s => s.id)).toEqual([]);
  });
});
