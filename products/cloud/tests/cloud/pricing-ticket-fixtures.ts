import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  AmrIdentityClient, InMemoryAuthCache, InMemoryAuthStore, SESSION_COOKIE_NAME,
  createAuthRoutes, createBrowserSession, oneTapSessionProofCacheKey,
} from '../../src/auth/index.ts';
import type { AppConfig } from '../../src/infra/config.ts';

export async function pricingFixture(config: AppConfig) {
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  const profile = {
    oidcSub: 'ba_pricing',
    appUserId: 'usr_pricing',
    email: 'pricing@example.com',
    displayName: 'Pricing User',
    avatarUrl: null,
    role: 'owner' as const,
  };
  const personal = await store.projectAmrUserAndWorkspace({
    ...profile, externalWorkspaceId: 'ws_default', workspaceName: 'Default',
  });
  const team = await store.projectAmrUserAndWorkspace({
    ...profile, externalWorkspaceId: 'ws_active', workspaceName: 'Pro', workspaceType: 'team',
  });
  const session = await createBrowserSession(store, { userId: personal.user.id, workspaceId: personal.workspace.id });
  await store.updateSessionWorkspace(session.sessionId, team.workspace.id);
  await cache.set(oneTapSessionProofCacheKey(session.tokenHash), 'test-proof', 3600);
  const headers = { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` };
  const destination = `${config.OPENDESIGN_API_URL}/api/auth/one-tap/handoff?ticket=pricing-ticket`;
  const tickets: { targetPath: string; billingReturnTo?: string }[] = [];
  let rejectTicket = false;
  const amrIdentity = new AmrIdentityClient({
    apiUrl: config.OPENDESIGN_API_URL,
    internalToken: config.OPENDESIGN_INTERNAL_API_TOKEN!,
    oneTapApiUrl: config.OPENDESIGN_ONE_TAP_INTERNAL_URL,
    oneTapInternalToken: config.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN,
    cache,
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/internal/identity/ba_pricing') {
        const workspaceId = url.searchParams.get('workspaceId');
        return Response.json({
          active: true, status: 'active', authUserId: 'ba_pricing', appUserId: 'usr_pricing',
          workspace: {
            workspaceId, workspaceName: 'Pro', workspaceType: 'team', workspaceMemberId: 'wm_pricing',
            role: 'owner', lifecycleState: 'active', effectiveWriteAccess: 'writable',
          },
        });
      }
      if (url.pathname === '/api/internal/auth/one-tap/handoff-ticket') {
        const payload = JSON.parse(String(init?.body));
        tickets.push(payload);
        const path = new URL(payload.targetPath, config.OPENDESIGN_API_URL).pathname;
        if (rejectTicket || payload.targetPath.length > 1024 || !/^\/(?:dashboard|pricing|plans|zh\/pricing)(?:\/|$)/.test(path)) {
          return Response.json({ code: 'CHALLENGE_INVALID', message: 'Invalid targetPath.' }, { status: 400 });
        }
        return Response.json({ ticket: 'pricing-ticket', handoffUrl: destination, expiresAt: '2030-01-01T00:00:00.000Z' });
      }
      return new Response(null, { status: 404 });
    },
  });
  const app = createAuthRoutes({ config, store, cache, amrIdentity });

  return { app, headers, tickets, destination, product: config.APP_PRODUCT, reject: () => { rejectTicket = true; } };
}

export function registerPricingTicketTests(makeFixture: (billingReturn: boolean) => ReturnType<typeof pricingFixture>, origin: string) {
  for (const billingReturn of [false, true]) {
    it(`keeps cookie-free Pricing public only for unbound requests (OPEND-8216, billing return ${billingReturn})`, async () => {
      const { app, tickets } = await makeFixture(billingReturn);
      for (const prefix of ['', '/zh', '/ja', '/pt-br']) {
        for (const slash of ['', '/']) {
          const targetPath = prefix + '/pricing' + slash;
          const link = '/auth/upgrade-handoff?' + new URLSearchParams({ targetPath });
          const guest = await app.request(link);
          assert.equal(guest.status, 302);
          assert.equal(guest.headers.get('location'), 'https://test.console.example' + targetPath);
          for (const binding of ['requireAuth=1', 'expectedSession=bound', 'expectedAppUserId=bound', 'expectedExternalWorkspaceId=bound']) {
            const denied = await app.request(link + '&' + binding);
            assert.equal(denied.status, 401);
            assert.equal(denied.headers.has('location'), false);
          }
          assert.equal(tickets.length, 0);
        }
      }
    });

    it(`uses AMR Pricing paths only for bound tickets (billing return ${billingReturn})`, async () => {
      const { app, headers, tickets, reject } = await makeFixture(billingReturn);
      const paths = ['/pricing', '/plans', '/zh/pricing', '/ja/pricing/', '/pt-br/pricing/team', '/zh/pricing/team',
        ...['ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-br', 'it', 'tr'].map(locale => `/${locale}/pricing`)];
      for (const targetPath of paths) {
        for (const source of ['header_pricing', 'bf_banner']) {
          const params = new URLSearchParams({
            targetPath: targetPath + '?od_locale=it', od_locale: 'fr',
            od_entry_source: source, od_entry_id: 'entry-pricing',
            studioReturnPage: '/agent', utm_source: 'studio',
            od_placement_id: source === 'header_pricing' ? 'gui__studio__header__all' : 'gui__studio__banner__all',
          });
          const link = () => '/auth/upgrade-handoff?' + params;
          const before = tickets.length;
          const guest = await app.request(link());
          assert.equal(guest.status, 302);
          const publicUrl = new URL(guest.headers.get('location')!);
          assert.equal(publicUrl.pathname, targetPath === '/plans' ? '/pricing' : targetPath);
          assert.equal(publicUrl.searchParams.has('workspaceId'), false);
          assert.equal(tickets.length, before);

          params.set('requireAuth', '1');
          params.set('expectedExternalWorkspaceId', 'ws_active');
          const bound = await app.request(link(), { headers });
          const ticket = tickets.at(-1)!;
          const target = new URL(ticket.targetPath, origin);
          assert.equal(bound.status, 302, target.pathname);
          const expected = targetPath.startsWith('/zh/') ? targetPath : targetPath.replace(/^\/[^/]+\/pricing/, '/pricing');
          assert.equal(target.pathname, billingReturn ? '/dashboard' : expected);
          const locale = !billingReturn && expected !== targetPath ? [targetPath.split('/')[1]] : [];
          assert.deepEqual(target.searchParams.getAll('od_locale'), locale);
          assert.equal(target.searchParams.get('od_entry_source'), source);
          assert.equal(target.searchParams.get('od_entry_id'), 'entry-pricing');
          assert.equal(target.searchParams.get('utm_source'), 'studio');
          assert.equal(target.searchParams.get('od_placement_id'), params.get('od_placement_id'));
          assert.deepEqual(target.searchParams.getAll('workspaceId'), ['ws_active']);
          assert.equal(target.searchParams.get('billing'), billingReturn ? 'plan' : null);
          assert.equal(ticket.billingReturnTo, billingReturn ? new URL('/agent?billingReturn=1', origin).href : undefined);
        }
      }
      reject();
      const rejected = await app.request('/auth/upgrade-handoff?targetPath=/ja/pricing&studioReturnPage=/agent&requireAuth=1', { headers });
      assert.equal(rejected.status, 400);
    });
  }

  for (const billingReturn of [false, true]) {
    it(`deduplicates only matching product-prefixed UUIDs on oversized Pricing tickets (billing return ${billingReturn})`, async () => {
      const { app, headers, tickets, product } = await makeFixture(billingReturn);
      const entry = '12345678-1234-4234-8234-123456789012';
      const send = async (length: number, overrides: Record<string, string> = {}) => {
        const params = new URLSearchParams({
          targetPath: '/ja/pricing', studioReturnPage: '/agent', entry_id: entry,
          od_origin: product, od_entry_id: product + '-' + entry, ...overrides,
        });
        const path = billingReturn ? '/dashboard' : params.get('targetPath')!.slice(3);
        const suffix = billingReturn ? '' : '&od_locale=ja';
        const fixed = path + '?surface=&entry_id=' + params.get('entry_id') + '&od_origin=' + params.get('od_origin')
          + '&od_entry_id=' + params.get('od_entry_id') + (billingReturn ? '&billing=plan' : '') + '&workspaceId=ws_active';
        const padding = length - fixed.length - suffix.length;
        params.set('surface', '€'.repeat(Math.floor(padding / 9)) + 'x'.repeat(padding % 9));
        const response = await app.request('/auth/upgrade-handoff?' + params, { headers });
        const ticket = tickets.at(-1)!;
        // A ticket that already fits, with or without the optional hint, must remain byte-identical.
        const base = fixed.replace('surface=', 'surface=' + encodeURIComponent(params.get('surface')!));
        if (base.length <= 1024) {
          assert.equal(ticket.targetPath, length <= 1024 ? base + suffix : base);
        }
        const target = new URL(ticket.targetPath, origin);
        assert.equal(target.pathname, billingReturn ? '/dashboard' : '/pricing');
        assert.equal(target.searchParams.get('billing'), billingReturn ? 'plan' : null);
        assert.equal(target.searchParams.get('workspaceId'), 'ws_active');
        assert.equal(target.searchParams.get('od_entry_id'), params.get('od_entry_id'));
        assert.equal(target.searchParams.get('surface'), params.get('surface'));
        assert.equal(ticket.billingReturnTo, billingReturn ? new URL('/agent?billingReturn=1', origin).href : undefined);
        return { status: response.status, length: ticket.targetPath.length,
          entry: target.searchParams.get('entry_id'), locale: target.searchParams.get('od_locale') };
      };
      const locale = billingReturn ? null : 'ja';
      assert.deepEqual(await send(1024), { status: 302, length: 1024, entry, locale });
      if (billingReturn) {
        assert.deepEqual(await send(1025), { status: 302, length: 979, entry: null, locale });
      } else {
        assert.deepEqual(await send(1025), { status: 302, length: 1012, entry, locale: null });
        assert.deepEqual(await send(1037), { status: 302, length: 1024, entry, locale: null });
        assert.deepEqual(await send(1038), { status: 302, length: 992, entry: null, locale });
      }
      assert.deepEqual(await send(1070), { status: 302, length: 1024, entry: null, locale });
      if (!billingReturn) {
        assert.deepEqual(await send(1071), { status: 302, length: 1012, entry: null, locale: null });
        assert.deepEqual(await send(1083), { status: 302, length: 1024, entry: null, locale: null });
        assert.deepEqual(await send(1084, { targetPath: '/ja/pricing/' }), {
          status: 302, length: 1024, entry: null, locale: null,
        });
      }
      const rejected = 400;
      assert.deepEqual(await send(1084), { status: rejected, length: 1038, entry: null, locale });
      for (const overrides of [{ od_origin: 'different' }, { od_entry_id: product + '-different' },
        { entry_id: 'custom', od_entry_id: product + '-custom' }] as Record<string, string>[]) {
        assert.deepEqual(await send(1070, overrides), {
          status: rejected, length: 1070, entry: overrides.entry_id ?? entry, locale,
        });
      }
    });
  }

  it('drops only the added Pricing locale when it alone exceeds the AMR ticket limit', async () => {
    const { app, headers, tickets } = await makeFixture(false);
    for (const locale of ['ja', 'pt-br']) {
      const hint = '&od_locale=' + locale;
      for (const length of [1023, 1024, 1025, 1024 + hint.length, 1025 + hint.length]) {
        const surface = '€'.repeat(100);
        const fixed = '/pricing?surface=' + encodeURIComponent(surface);
        const suffix = '&workspaceId=ws_active';
        const padding = 'x'.repeat(length - fixed.length - suffix.length - hint.length);
        const base = fixed + padding + suffix;
        const params = new URLSearchParams({
          targetPath: `/${locale}/pricing`, surface: surface + padding, requireAuth: '1',
        });
        const response = await app.request('/auth/upgrade-handoff?' + params, { headers });
        assert.equal(response.status, base.length > 1024 ? 400 : 302);
        const omit = length > 1024 && base.length <= 1024;
        assert.equal(tickets.at(-1)!.targetPath, omit ? base : base + hint);
      }
    }
  });
}
