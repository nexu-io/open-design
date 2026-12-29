// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://studio.preview.example.test/explore"}
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { currentProductId } from '../../../shared/product-identity';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setHostedSubscriptionAccount } from './accountOffer';
import { CAMPAIGN_ENTRY_SOURCES, campaignPricingUrl } from './campaignAttribution';

afterEach(() => {
  setHostedSubscriptionAccount(null);
  setCachedCloudDisklessMode(null);
});

const PRODUCTION_HOST = /(^|\.)open-design\.ai$/;

it('never resolves a hosted-web campaign or upgrade entry to the production Pricing host (OPEND-6737)', () => {
  // A non-production hosted deployment: every campaign and upgrade entry must stay on this origin.
  expect(window.location.hostname).toBe('studio.preview.example.test');
  expect(CAMPAIGN_ENTRY_SOURCES.length).toBeGreaterThan(10);
  setCachedCloudDisklessMode(true);
  const accounts = [
    null,
    { state: 'signed-out' as const, authMode: 'oidc' as const },
    { state: 'signed-in' as const, authMode: 'oidc' as const, appUserId: 'usr_hosted', activeWorkspace: { externalWorkspaceId: 'ws_active' } },
  ];
  for (const account of accounts) {
    setHostedSubscriptionAccount(account);
    for (const source of CAMPAIGN_ENTRY_SOURCES) {
      for (const [locale, expectedPath] of [
        ['en', '/pricing'],
        ['zh-CN', '/zh/pricing'],
        ['ja', '/ja/pricing'],
        ['pt-BR', '/pt-br/pricing'],
      ] as const) {
        const url = new URL(campaignPricingUrl(locale, source, 'entry-1', { recommendedPlan: 'plus', persistAuthContext: true }));
        expect(url.hostname, source).not.toMatch(PRODUCTION_HOST);
        expect(url.origin, source).toBe(window.location.origin);
        expect(url.pathname, source).toBe('/auth/upgrade-handoff');
        expect(url.searchParams.get('targetPath'), source).toBe(expectedPath);
        expect(url.searchParams.get('plan'), source).toBe('plus');
        const signedIn = account?.state === 'signed-in';
        expect(url.searchParams.get('requireAuth'), source).toBe(signedIn ? '1' : null);
        expect(url.searchParams.get('expectedAppUserId'), source).toBe(signedIn ? 'usr_hosted' : null);
        expect(url.searchParams.get('expectedExternalWorkspaceId'), source).toBe(signedIn && currentProductId() === 'opengame' ? 'ws_active' : null);
      }
    }
  }

  // An entry's own account read wins over the shared summary.
  setHostedSubscriptionAccount(null);
  const own = new URL(campaignPricingUrl('en', 'opengame_explore_bf_hero', 'entry-2', {
    account: { state: 'signed-in', authMode: 'oidc', appUserId: 'usr_own' },
  }));
  expect(own.origin).toBe(window.location.origin);
  expect(own.searchParams.get('expectedAppUserId')).toBe('usr_own');

  // Local dev auth and non-hosted (desktop or local) builds keep the public Pricing page.
  setHostedSubscriptionAccount({ state: 'signed-out', authMode: 'dev' });
  expect(new URL(campaignPricingUrl('en', 'opengame_explore_bf_hero', 'entry-3')).hostname).toMatch(PRODUCTION_HOST);
  setHostedSubscriptionAccount(null);
  setCachedCloudDisklessMode(false);
  expect(new URL(campaignPricingUrl('en', 'opengame_explore_bf_hero', 'entry-4')).hostname).toMatch(PRODUCTION_HOST);
});

it('builds production Pricing addresses only inside the shared campaign Pricing helper', () => {
  const root = [join(process.cwd(), 'studio', 'src'), join(process.cwd(), 'src')]
    .find(candidate => existsSync(join(candidate, 'motion', 'campaignAttribution.ts')));
  expect(root).toBeTruthy();
  const offenders: string[] = [];
  for (const entry of readdirSync(root!, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    if (file === join(root!, 'motion', 'campaignAttribution.ts')) continue;
    if (/https:\/\/open-design\.ai\/([a-z]{2}(?:-[a-z]{2})?\/)?pricing/.test(readFileSync(file, 'utf8'))) offenders.push(file.slice(root!.length + 1));
  }
  expect(offenders).toEqual([]);
});
