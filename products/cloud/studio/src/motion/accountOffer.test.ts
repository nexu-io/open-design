// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { billingReturnPage, billingReturnUrl } from '../../../shared/billing-return-page';
import { campaignPricingHref } from './campaignAttribution';
import { attributedEntryId } from '../../../shared/product-identity';
import { activeAccountOffer, buildCloudSubscriptionUrl, buildModelSubscriptionUrl, setHostedSubscriptionAccount, type AccountOffer } from './accountOffer';
import { optOutOfOdSilentSignIn, resetOdSilentSignInAfterSignIn } from './odSilentSignIn';

const campaign: AccountOffer = { title: 'Multimodal from $14/mo', detail: 'detail', startsAt: '2026-11-27T00:00:00Z', endsAt: '2026-12-04T23:59:59Z' };

it('shows a campaign only inside its window, including both boundaries', () => {
  expect(activeAccountOffer(Date.parse('2026-11-26T23:59:59Z'), campaign)).toBeNull();
  expect(activeAccountOffer(Date.parse('2026-11-27T00:00:00Z'), campaign)).toBe(campaign);
  expect(activeAccountOffer(Date.parse('2026-12-04T23:59:59Z'), campaign)).toBe(campaign);
  expect(activeAccountOffer(Date.parse('2026-12-05T00:00:00Z'), campaign)).toBeNull();
});

it('keeps a standing offer without an end date and hides a disabled one', () => {
  const standing = { ...campaign, endsAt: undefined };
  expect(activeAccountOffer(Date.parse('2030-01-01T00:00:00Z'), standing)).toBe(standing);
  expect(activeAccountOffer(Date.parse('2026-12-01T00:00:00Z'), null)).toBeNull();
});

it.each([
  [undefined, 'https://open-design.ai/cloud/dashboard'],
  ['', 'https://open-design.ai/cloud/dashboard'],
  ['https://console.example/', 'https://console.example/dashboard'],
  ['https://console.example/cloud/', 'https://console.example/cloud/dashboard'],
  ['https://console.example/tenant/console/', 'https://console.example/tenant/console/dashboard'],
] as const)('uses the default cloud mount only when the direct console base is missing (%s)', (consoleUrl, dashboard) => {
  const plan = new URL(buildModelSubscriptionUrl(consoleUrl, false));
  const recharge = new URL(buildCloudSubscriptionUrl(
    { hookId: 'balance_gate_topup', entryId: crypto.randomUUID() },
    { authMode: 'dev', consoleUrl },
    { billing: 'recharge' },
  ));
  expect(plan.origin + plan.pathname).toBe(dashboard);
  expect(plan.searchParams.get('billing')).toBe('plan');
  expect(recharge.origin + recharge.pathname).toBe(dashboard);
  expect(recharge.searchParams.get('billing')).toBe('recharge');
  expect(recharge.searchParams.get('od_entry_source')).toBe('balance_gate_topup');
});

// Cloud subscription and upgrade links route through the same-origin handoff; `requireAuth` makes that handoff sign a
// guest in first so one click lands the plans page whether the browser already holds a session or not.
it('asks the cloud upgrade handoff to sign a guest in when the caller requires an authenticated landing', () => {
  const attribution = {
    hookId: 'header_pricing' as const,
    entryId: '00000000-0000-4000-8000-000000000003',
    studioId: 'header',
    modality: 'all' as const,
  };
  const guest = new URL(buildCloudSubscriptionUrl(attribution, { state: 'signed-out', authMode: 'oidc' }, { requireAuth: true }));
  expect(guest.pathname).toBe('/auth/upgrade-handoff');
  expect(guest.searchParams.get('requireAuth')).toBe('1');
  expect(guest.searchParams.get('targetPath')).toBe('/dashboard');
  expect(guest.searchParams.get('od_placement_id')).toBe('gui__studio__header__all');
  // Nothing to bind to yet: the handoff binds whatever session the sign-in ends with.
  expect(guest.searchParams.get('expectedAppUserId')).toBeNull();
  expect(guest.searchParams.get('expectedExternalWorkspaceId')).toBeNull();

  // A known account binds the landing to that account, so an upgrade never lands on someone else's console session.
  const known = new URL(buildCloudSubscriptionUrl(attribution, {
    state: 'signed-in', appUserId: 'usr_1', authMode: 'oidc',
    activeWorkspace: { externalWorkspaceId: 'ws_selected' },
  }, { requireAuth: true }));
  expect(known.searchParams.get('requireAuth')).toBe('1');
  expect(known.searchParams.get('expectedAppUserId')).toBe('usr_1');
  expect(known.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_selected');
});

it('requests fresh sign-in for an authenticated upgrade landing after Studio sign-out', () => {
  const attribution = {
    hookId: 'header_pricing' as const,
    entryId: '00000000-0000-4000-8000-000000000003',
  };
  const guest = { state: 'signed-out', authMode: 'oidc' } as const;
  resetOdSilentSignInAfterSignIn();
  try {
    expect(new URL(buildCloudSubscriptionUrl(attribution, guest, { requireAuth: true })).pathname).toBe('/auth/upgrade-handoff');
    optOutOfOdSilentSignIn();
    const login = new URL(buildCloudSubscriptionUrl(attribution, guest, { requireAuth: true }));
    expect(login.pathname).toBe('/auth/login');
    expect(login.searchParams.get('hook_id')).toBe('pricing_cta');
    expect(login.searchParams.get('entry_id')).toBe(attribution.entryId);
    expect(login.searchParams.get('prompt')).toBe('login');
    const handoff = new URL(login.searchParams.get('returnTo')!, window.location.origin);
    expect(handoff.origin).toBe(window.location.origin);
    expect(handoff.pathname).toBe('/auth/upgrade-handoff');
    expect(handoff.searchParams.get('requireAuth')).toBe('1');
    expect(handoff.searchParams.get('prompt')).toBe('login');
    expect(handoff.searchParams.get('targetPath')).toBe('/dashboard');
    expect(handoff.searchParams.get('od_entry_source')).toBe(attribution.hookId);
    expect(handoff.searchParams.get('od_entry_id')).toBe(attributedEntryId(attribution.entryId));
    expect(handoff.searchParams.has('expectedAppUserId')).toBe(false);

    // An established product account retains its normal account-bound handoff.
    const known = new URL(buildCloudSubscriptionUrl(attribution, { state: 'signed-in', authMode: 'oidc', appUserId: 'usr_1' }));
    expect(known.pathname).toBe('/auth/upgrade-handoff');
    expect(known.searchParams.get('expectedAppUserId')).toBe('usr_1');

    resetOdSilentSignInAfterSignIn();
    expect(new URL(buildCloudSubscriptionUrl(attribution, guest, { requireAuth: true })).pathname).toBe('/auth/upgrade-handoff');
  } finally {
    resetOdSilentSignInAfterSignIn();
  }
});

it('uses the bound handoff for hosted model-catalog upgrades and preserves local console links', () => {
  const consoleUrl = 'https://test.console.example/cloud';
  setHostedSubscriptionAccount({
    state: 'signed-in', authMode: 'oidc', appUserId: 'usr_selected',
    activeWorkspace: { externalWorkspaceId: 'ws_selected' },
  });
  try {
    const hosted = new URL(buildModelSubscriptionUrl(consoleUrl, true));
    expect(hosted.pathname).toBe('/auth/upgrade-handoff');
    expect(hosted.searchParams.get('targetPath')).toBe('/dashboard');
    expect(hosted.searchParams.get('requireAuth')).toBe('1');
    expect(hosted.searchParams.get('expectedAppUserId')).toBe('usr_selected');
    expect(hosted.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_selected');
    expect(new URL(buildModelSubscriptionUrl(consoleUrl, false)).href).toContain('https://test.console.example/cloud/dashboard?');
  } finally {
    setHostedSubscriptionAccount(null);
  }
});

it('binds hosted credit recharge handoff to the signed-in account and active workspace (OPEND-6830)', () => {
  const account = {
    state: 'signed-in' as const,
    authMode: 'oidc' as const,
    appUserId: 'usr_recharge',
    activeWorkspace: { externalWorkspaceId: 'ws_qa_6304' },
  };
  const recharge = new URL(
    buildCloudSubscriptionUrl(
      { hookId: 'balance_gate_topup', entryId: '11111111-2222-4333-8444-555555555555' },
      account,
      { requireAuth: true, billing: 'recharge' },
    ),
  );
  expect(recharge.pathname).toBe('/auth/upgrade-handoff');
  expect(recharge.searchParams.get('targetPath')).toBe('/dashboard');
  expect(recharge.searchParams.get('billing')).toBe('recharge');
  expect(recharge.searchParams.get('requireAuth')).toBe('1');
  expect(recharge.searchParams.get('expectedAppUserId')).toBe('usr_recharge');
  expect(recharge.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_qa_6304');
});

it('falls back to hostedSubscriptionAccount when caller passes null and avoids forcing /auth/login while loading', () => {
  const attribution = {
    hookId: 'settings_subscription' as const,
    entryId: '11111111-2222-4333-8444-555555555557',
    studioId: 'account',
    modality: 'all' as const,
  };
  setHostedSubscriptionAccount({
    state: 'signed-in',
    authMode: 'oidc',
    appUserId: 'usr_cached',
    activeWorkspace: { externalWorkspaceId: 'ws_cached' },
  });
  try {
    const bound = new URL(buildCloudSubscriptionUrl(attribution, null, { requireAuth: true, loginForGuest: true, recommendedPlan: 'plus', billingCycle: 'yearly' }));
    expect(bound.pathname).toBe('/auth/upgrade-handoff');
    expect(bound.searchParams.get('requireAuth')).toBe('1');
    expect(bound.searchParams.get('expectedAppUserId')).toBe('usr_cached');
    expect(bound.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_cached');
    expect(bound.searchParams.get('plan')).toBe('plus');
    expect(bound.searchParams.get('interval')).toBe('yearly');

    setHostedSubscriptionAccount(null);
    const loading = new URL(buildCloudSubscriptionUrl(attribution, null, { requireAuth: true, loginForGuest: true }));
    expect(loading.pathname).toBe('/auth/upgrade-handoff');
    expect(loading.searchParams.get('requireAuth')).toBe('1');

    const knownGuest = new URL(buildCloudSubscriptionUrl(attribution, { state: 'signed-out', authMode: 'oidc' }, { requireAuth: true, loginForGuest: true }));
    expect(knownGuest.pathname).toBe('/auth/login');
  } finally {
    setHostedSubscriptionAccount(null);
  }
});

it('carries the selected workspace and project on subscription and campaign links', () => {
  const previous = window.location.pathname + window.location.search + window.location.hash;
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  try {
    window.history.replaceState({}, '', '/studios/game?game=original-project');
    const account = { state: 'signed-in' as const, authMode: 'oidc' as const, activeWorkspace: { externalWorkspaceId: 'ws_selected' } };
    setHostedSubscriptionAccount(account);
    const links = [
      buildCloudSubscriptionUrl({ hookId: 'header_pricing', entryId: crypto.randomUUID() }, account),
      buildModelSubscriptionUrl(undefined, true),
      ...['en', 'zh-CN'].map(locale => campaignPricingHref(locale, 'opengame_header_pricing', 'entry', true, {
        requireAuth: true, expectedExternalWorkspaceId: 'ws_selected',
      })),
    ];
    for (const link of links) {
      const params = new URL(link).searchParams;
      expect(params.get('studioReturnPage')).toBe('/studios/game?game=original-project');
      expect(params.get('expectedExternalWorkspaceId')).toBe('ws_selected');
    }
    // The server owns sanitizing and the fallback page; the browser forwards its location without the fragment.
    window.history.replaceState({}, '', '/login?next=x#top');
    expect(new URL(buildModelSubscriptionUrl(undefined, true)).searchParams.get('studioReturnPage')).toBe('/login?next=x');
  } finally {
    setHostedSubscriptionAccount(null);
    window.history.replaceState({}, '', previous);
    vi.unstubAllGlobals();
  }
});

it('keeps only unambiguous Studio navigation that AMR accepts', () => {
  expect(billingReturnPage('/game?game=abc&utm_source=qa&token=hidden#panel')).toBe('/game?game=abc');
  expect(billingReturnPage('/game?game=a&game=b&task=build')).toBe('/game?task=build');
  expect(billingReturnPage('/game?view=callback&next=https://example.com')).toBe('/game');
  expect(billingReturnPage('/agent/abc?chat=c1')).toBe('/agent/abc?chat=c1');
  // Model IDs such as `gemini-4.0` contain dots; AMR accepts them because they are not scheme-like.
  expect(billingReturnPage('/create/text-to-image?model=gemini-4.0')).toBe('/create/text-to-image?model=gemini-4.0');
  expect(billingReturnPage('/game?model=..&view=.&tab=login.x&chat=a:b&task=a/b')).toBe('/game');
  // Studio encodes model IDs in the path (workspacePageHref); decode them into the routed form.
  expect(billingReturnPage('/models/fal%3Afal-ai%2Fsuno%2Fv4')).toBe('/models/fal:fal-ai/suno/v4');
  expect(billingReturnPage('/models/opendesign%3Aseedream-5.5')).toBe('/models/opendesign:seedream-5.5');
  expect(billingReturnPage('/models/gemini-4.0')).toBe('/models/gemini-4.0');
  expect(billingReturnPage('/zh-CN/models/nano-banana-3')).toBe('/model-hub/nano-banana-3');
  for (const page of ['//evil.example/x', 'https://evil.example/', '/game/../login', '/game%2f..%2flogin',
    '/game/a%5cb', '/game/%E0%A4%A', '/game/./x', '/models/a%2Fb.json', '/settings/login', '/settings/oidc', '/subscription', '/pricing', '/pricing/extra', '/pricing/team', '/ja/pricing', '/zh-cn/pricing', '/plugins', '/404']) {
    expect(billingReturnPage(page), page).toBeUndefined();
  }
  const origin = 'https://studio.example';
  expect(billingReturnUrl('http://studio.example', '/game')).toBeUndefined();
  const max = 512 - (origin + '/game/?billingReturn=1').length;
  expect(billingReturnUrl(origin, '/game/' + 'a'.repeat(max))).toHaveLength(512);
  expect(billingReturnUrl(origin, '/game/' + 'a'.repeat(max + 1))).toBe(origin + '/settings/subscription?billingReturn=1');
});

it('forwards rechargeAmount, placementOverride, and od_mcp_client for mcp_setup $10 credit pack CTA', () => {
  const account = {
    state: 'signed-in' as const,
    authMode: 'oidc' as const,
    appUserId: 'usr_mcp_setup',
    activeWorkspace: { externalWorkspaceId: 'ws_mcp_1' },
  };
  const topup = new URL(
    buildCloudSubscriptionUrl(
      { hookId: 'balance_gate_topup', entryId: '22222222-3333-4444-8555-666666666666', studioId: 'none', modality: 'all' },
      account,
      {
        requireAuth: true,
        billing: 'recharge',
        rechargeAmount: 10,
        placementOverride: 'cloud_web__mcp_setup__claude_code__all',
        mcpClient: 'claude_code',
      },
    ),
  );
  expect(topup.pathname).toBe('/auth/upgrade-handoff');
  expect(topup.searchParams.get('billing')).toBe('recharge');
  expect(topup.searchParams.get('rechargeAmount')).toBe('10');
  expect(topup.searchParams.get('od_placement_id')).toBe('cloud_web__mcp_setup__claude_code__all');
  expect(topup.searchParams.get('od_mcp_client')).toBe('claude_code');
  expect(topup.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_mcp_1');
});
