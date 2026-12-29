// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GLOBAL_PLACEMENTS_RESOURCE_ID,
  GLOBAL_PLACEMENTS_SWR_TTL_MS,
  PUBLIC_PRISM_DELIVERY_ORIGIN,
  filterActivePlacementItems,
  loadGlobalPlacements,
  mergeAttributedPlacementHref,
  normalizePlacementLocale,
  readCachedGlobalPlacements,
  resetGlobalPlacementsCacheForTests,
  resolveGlobalPlacementsLocaleUrl,
  resolveOverrideContent,
  resolvePlacementCta,
  resolvePlacementSpm,
  resolvePrismDeliveryEnv,
  sanitizePlacementHtml,
} from './globalPlacementsClient';
import { PlacementShadowHtml } from './PlacementShadowHtml';

const captureTracertSpy = vi.hoisted(() => vi.fn());
vi.mock('./tracertClient', () => ({
  captureTracertEvent: captureTracertSpy,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  captureTracertSpy.mockClear();
  resetGlobalPlacementsCacheForTests();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/explore?utm_source=google&gclid=test_gclid');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('opengame globalPlacementsClient', () => {
  it('adds a slash only to direct public pricing pages without changing attribution or fragments', () => {
    window.history.replaceState({}, '', '/studio/');
    const merge = (url: string) => mergeAttributedPlacementHref(url, { currentUrl: 'https://open-design.ai/studio/', cookieHeader: '' });
    for (const prefix of ['', '/zh', '/ja', '/pt-br']) {
      const base = 'https://open-design.ai' + prefix + '/pricing';
      const suffix = '?od_entry_id=entry%2B1&utm_source=studio#compare';
      expect(merge(base + suffix)).toBe(base + '/' + suffix);
      expect(merge(base + '/' + suffix)).toBe(base + '/' + suffix);
    }
    for (const url of ['https://example.org/pricing', 'https://open-design.ai/cloud/pricing', 'https://open-design.ai/ja/pricing/team']) {
      expect(merge(url)).toBe(url);
    }
  });

  it('resolves public prod delivery origin by default and supports explicit dev origin override without bundling internal hosts', () => {
    expect(resolvePrismDeliveryEnv('apps.open-design.ai')).toBe('prod');
    expect(resolvePrismDeliveryEnv('studio-test.open-design.ai')).toBe('dev');
    expect(resolvePrismDeliveryEnv('localhost')).toBe('dev');
    expect(normalizePlacementLocale('zh-CN')).toBe('zh');
    expect(resolveGlobalPlacementsLocaleUrl('prod', 'zh-CN')).toBe(
      `${PUBLIC_PRISM_DELIVERY_ORIGIN}/resources/${GLOBAL_PLACEMENTS_RESOURCE_ID}/channels/default/zh.json`,
    );
    expect(resolveGlobalPlacementsLocaleUrl('dev', 'ja')).toBe(
      `${PUBLIC_PRISM_DELIVERY_ORIGIN}/resources/${GLOBAL_PLACEMENTS_RESOURCE_ID}/channels/default/ja.json`,
    );
    expect(resolveGlobalPlacementsLocaleUrl('dev', 'ja', 'default', 'https://prism-preview.example.com/')).toBe(
      `https://prism-preview.example.com/resources/${GLOBAL_PLACEMENTS_RESOURCE_ID}/channels/default/ja.json`,
    );
  });

  it('deduplicates in-flight CSR loads and populates 10-minute localStorage SWR cache', async () => {
    const payload = {
      generation: 2,
      locale: 'zh',
      content: {
        topNotices: {
          rotationMs: 5000,
          items: [{ id: 'year-end-2026', enabled: true, tracking: { campaignId: 'year_end_2026', spm: 'c12.d12' } }],
        },
        modals: { items: [] },
      },
    };
    const fetchMock = vi.fn(async () => Response.json(payload));
    vi.stubGlobal('fetch', fetchMock);

    const [a, b] = await Promise.all([
      loadGlobalPlacements('zh-CN', 'dev', 'default'),
      loadGlobalPlacements('zh-CN', 'dev', 'default'),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a?.generation).toBe(2);
    expect(b?.generation).toBe(2);

    const now = Date.now();
    // Fresh within 10-minute SWR window (including after in-memory cache reset, simulating a new tab)
    resetGlobalPlacementsCacheForTests();
    expect(readCachedGlobalPlacements('zh-CN', 'dev', 'default', now + GLOBAL_PLACEMENTS_SWR_TTL_MS - 1000)?.generation).toBe(2);
    // Expired after 10 minutes
    expect(readCachedGlobalPlacements('zh-CN', 'dev', 'default', now + GLOBAL_PLACEMENTS_SWR_TTL_MS + 1000)).toBeNull();
  });

  it('filters apps, resolves CTA targets, overrideContent, and single-field SPM', () => {
    const items = [
      { id: 'shared', enabled: true },
      { id: 'opengame_only', enabled: true, apps: ['opengame'] },
      { id: 'amr_only', enabled: true, apps: ['amr'] },
    ];
    expect(filterActivePlacementItems(items, 'opengame').map((i) => i.id)).toEqual(['shared', 'opengame_only']);

    const cta = resolvePlacementCta(
      {
        label: 'Default',
        href: 'https://open-design.ai/pricing/',
        targets: [{ app: 'opengame', href: 'https://open-design.ai/pricing/?from=og', label: 'Studio Offer', openInNewTab: true }],
      },
      'opengame',
    );
    expect(cta?.label).toBe('Studio Offer');
    expect(cta?.openInNewTab).toBe(true);

    expect(resolvePlacementSpm({ campaignId: 'c', spm: 'c12.d12' }, 'd99')).toEqual({
      spmC: 'c12',
      spmD: 'd99',
      fullSpm: 'c12.d99',
    });

    const ov = resolveOverrideContent(
      {
        enabled: true,
        html: '<div style="color:#fff">Promo</div>',
        links: [{ key: 'go', href: 'https://open-design.ai/pricing/' }],
      },
      'opengame',
    );
    expect(ov?.links.go.href).toBe('https://open-design.ai/pricing/');
  });

  it('preserves inbound UTM/gclid over CMS defaultQuery and fixed href while retaining Studio handoff params', () => {
    const href = mergeAttributedPlacementHref('https://open-design.ai/pricing/?utm_source=cms_override', {
      currentUrl: 'https://apps.open-design.ai/explore?utm_source=google&gclid=g_123&ref=partner',
      defaultQuery: { utm_source: 'studio_default', utm_medium: 'banner_fallback' },
      fallbackAttributedUrl: 'https://open-design.ai/pricing/?od_origin=opengame&od_entry_id=opengame-uuid-1&auth_token=stripme',
    });
    const url = new URL(href);
    expect(url.searchParams.get('utm_source')).toBe('google');
    expect(url.searchParams.get('gclid')).toBe('g_123');
    expect(url.searchParams.get('ref')).toBe('partner');
    expect(url.searchParams.get('utm_medium')).toBe('banner_fallback');
    expect(url.searchParams.get('od_origin')).toBe('opengame');
    expect(url.searchParams.get('od_entry_id')).toBe('opengame-uuid-1');
    expect(url.searchParams.get('auth_token')).toBeNull();
  });

  it('sanitizes XSS vectors and mounts open Shadow DOM with data-tracert-ignore and element_click capture', () => {
    const clean = sanitizePlacementHtml(
      '<div style="color:#fff"><script>evil()</script><a href="javascript:alert(1)" onclick="x()" data-placement-link="cta">Go</a></div>',
    );
    expect(clean).not.toMatch(/<script|onclick|javascript:/i);

    const onLinkClick = vi.fn();
    act(() => {
      root.render(
        <PlacementShadowHtml
          html='<div style="display:flex"><a data-placement-link="primary" style="color:#fff">Claim</a><span data-placement-countdown=""></span></div>'
          links={{ primary: { key: 'primary', href: 'https://open-design.ai/pricing/', spm: 'd18', element: 'promo_cta' } }}
          tracking={{ campaignId: 'year_end_2026', placementId: 'top_notice', spm: 'c12.d12' }}
          countdownText="11:59:59"
          onLinkClick={onLinkClick}
        />,
      );
    });

    const shadowHost = host.querySelector('[data-gp-shadow-host="true"]') as HTMLDivElement;
    expect(shadowHost).not.toBeNull();
    expect(shadowHost.hasAttribute('data-tracert-ignore')).toBe(true);
    expect(shadowHost.shadowRoot).not.toBeNull();

    const anchor = shadowHost.shadowRoot!.querySelector('a[data-placement-link="primary"]') as HTMLAnchorElement;
    expect(anchor.getAttribute('data-tracert-spm')).toBe('c12.d18');
    expect(anchor.getAttribute('href')).toContain('utm_source=google');
    expect(anchor.getAttribute('href')).toContain('gclid=test_gclid');
    expect(shadowHost.shadowRoot!.querySelector('[data-placement-countdown]')?.textContent).toBe('11:59:59');

    anchor.addEventListener('click', (e) => e.preventDefault());
    act(() => {
      anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(captureTracertSpy).toHaveBeenCalledWith(
      'element_click',
      expect.objectContaining({
        spm: 'c12.d18',
        spm_c: 'c12',
        spm_d: 'd18',
        campaign_id: 'year_end_2026',
        element: 'promo_cta',
        source: 'shadow_dom',
      }),
      expect.objectContaining({
        eventId: expect.any(String),
        occurredAt: expect.any(Date),
      }),
    );
    expect(onLinkClick).toHaveBeenCalledTimes(1);
  });

  it('preserves hosted /auth/upgrade-handoff only for allowed upgrade paths and strips handoff control params on direct/external URLs', () => {
    const handoff =
      'https://apps.open-design.ai/auth/upgrade-handoff?targetPath=%2Fzh%2Fpricing%2F&requireAuth=1&expectedAppUserId=usr_1&expectedWorkspaceId=ws_1&expectedSession=sess_1&studioReturnPage=%2Fexplore&unavailable=1&reauth=1&prompt=login&auth_cancelled=1&od_entry_id=ent_1';
    const pricingOut = mergeAttributedPlacementHref(
      'https://open-design.ai/pricing/?studioReturnPage=%2Fevil&expectedSession=evil',
      {
        currentUrl: 'https://apps.open-design.ai/studios/game?utm_source=google&gclid=g_1',
        fallbackAttributedUrl: handoff,
        defaultQuery: { utm_medium: 'cms_fallback', studioReturnPage: '/override' },
      },
    );
    const parsedPricing = new URL(pricingOut);
    expect(parsedPricing.origin).toBe('https://apps.open-design.ai');
    expect(parsedPricing.pathname).toBe('/auth/upgrade-handoff');
    expect(parsedPricing.searchParams.get('targetPath')).toBe('/zh/pricing/');
    expect(parsedPricing.searchParams.get('requireAuth')).toBe('1');
    expect(parsedPricing.searchParams.get('expectedAppUserId')).toBe('usr_1');
    // CMS query params and defaultQuery must NOT overwrite handoff's own control parameters
    expect(parsedPricing.searchParams.get('studioReturnPage')).toBe('/explore');
    expect(parsedPricing.searchParams.get('expectedSession')).toBe('sess_1');
    expect(parsedPricing.searchParams.get('utm_source')).toBe('google');
    expect(parsedPricing.searchParams.get('gclid')).toBe('g_1');
    expect(parsedPricing.searchParams.get('utm_medium')).toBe('cms_fallback');

    // Allowed localized pricing paths (e.g. /ja/pricing/, /pt-br/pricing/) stay on /auth/upgrade-handoff
    for (const [localePath, expectedTarget] of [
      ['https://open-design.ai/ja/pricing/', '/ja/pricing/'],
      ['https://open-design.ai/pt-br/pricing/', '/pt-br/pricing/'],
    ] as const) {
      const locOut = mergeAttributedPlacementHref(localePath, {
        currentUrl: 'https://apps.open-design.ai/studios/game?utm_source=google',
        fallbackAttributedUrl: handoff,
      });
      const parsedLoc = new URL(locOut);
      expect(parsedLoc.pathname).toBe('/auth/upgrade-handoff');
      expect(parsedLoc.searchParams.get('targetPath')).toBe(expectedTarget);
    }

    // Merged-site base-path `/studio/auth/upgrade-handoff` must also stay on the handoff with binding intact
    const mergedHandoff =
      'https://open-design.ai/studio/auth/upgrade-handoff?targetPath=%2Fpricing&requireAuth=1&expectedAppUserId=usr_merged&od_entry_id=ent_merged';
    const mergedOut = mergeAttributedPlacementHref('https://open-design.ai/pricing/', {
      currentUrl: 'https://open-design.ai/studio/agent?utm_source=google',
      fallbackAttributedUrl: mergedHandoff,
    });
    const parsedMerged = new URL(mergedOut);
    expect(parsedMerged.pathname).toBe('/studio/auth/upgrade-handoff');
    expect(parsedMerged.searchParams.get('requireAuth')).toBe('1');
    expect(parsedMerged.searchParams.get('expectedAppUserId')).toBe('usr_merged');
    expect(parsedMerged.searchParams.get('od_entry_id')).toBe('ent_merged');

    // Allowed non-pricing upgrade path (e.g. /plans) stays on /auth/upgrade-handoff with forwarded targetPath
    const plansOut = mergeAttributedPlacementHref('https://open-design.ai/plans', {
      currentUrl: 'https://apps.open-design.ai/studios/game?utm_source=google',
      fallbackAttributedUrl: handoff,
    });
    const parsedPlans = new URL(plansOut);
    expect(parsedPlans.pathname).toBe('/auth/upgrade-handoff');
    expect(parsedPlans.searchParams.get('targetPath')).toBe('/plans');

    // Non-upgrade OpenDesign destinations (e.g. home, /explore, /blog) MUST NOT be rewritten to /auth/upgrade-handoff
    const blogOut = mergeAttributedPlacementHref('https://open-design.ai/blog/launch', {
      currentUrl: 'https://apps.open-design.ai/studios/game?utm_source=google',
      fallbackAttributedUrl: handoff,
    });
    const parsedBlog = new URL(blogOut);
    expect(parsedBlog.origin).toBe('https://open-design.ai');
    expect(parsedBlog.pathname).toBe('/blog/launch');
    expect(parsedBlog.searchParams.get('studioReturnPage')).toBeNull();
    expect(parsedBlog.searchParams.get('requireAuth')).toBeNull();
    expect(parsedBlog.searchParams.get('targetPath')).toBeNull();
    expect(parsedBlog.searchParams.get('od_entry_id')).toBe('ent_1');
    expect(parsedBlog.searchParams.get('utm_source')).toBe('google');

    // Third-party URLs must also strip studioReturnPage and all other handoff control parameters
    const externalOut = mergeAttributedPlacementHref('https://partner.example.com/landing', {
      currentUrl: 'https://apps.open-design.ai/studios/game?utm_source=google',
      fallbackAttributedUrl: handoff,
    });
    const parsedExternal = new URL(externalOut);
    expect(parsedExternal.origin).toBe('https://partner.example.com');
    for (const forbidden of [
      'requireAuth',
      'expectedAppUserId',
      'expectedExternalWorkspaceId',
      'expectedWorkspaceId',
      'expectedSession',
      'targetPath',
      'studioReturnPage',
      'unavailable',
      'reauth',
      'prompt',
      'auth_cancelled',
    ]) {
      expect(parsedExternal.searchParams.get(forbidden)).toBeNull();
    }
    expect(parsedExternal.searchParams.get('od_entry_id')).toBe('ent_1');
    expect(parsedExternal.searchParams.get('utm_source')).toBe('google');
  });

  it('captures Tracert element_click on Shadow DOM close buttons even when onClose is supplied', () => {
    const onClose = vi.fn();
    act(() => {
      root.render(
        <PlacementShadowHtml
          html='<div><button type="button" data-placement-close="">Close</button></div>'
          tracking={{ campaignId: 'year_end_2026', placementId: 'top_notice', spm: 'c12.d12' }}
          onClose={onClose}
        />,
      );
    });
    const shadowHost = host.querySelector('[data-gp-shadow-host="true"]') as HTMLDivElement;
    const closeBtn = shadowHost.shadowRoot!.querySelector('[data-placement-close]') as HTMLButtonElement;
    act(() => {
      closeBtn.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(captureTracertSpy).toHaveBeenCalledWith(
      'element_click',
      expect.objectContaining({
        spm: 'c12.close',
        spm_c: 'c12',
        spm_d: 'close',
        element: 'close',
        source: 'shadow_dom',
      }),
      expect.objectContaining({
        eventId: expect.any(String),
        occurredAt: expect.any(Date),
      }),
    );
  });
});
