import assert from 'node:assert/strict';
import { it } from 'node:test';
import { normalizePlanTier } from '../../src/services/billing-plan.ts';
import { assertFreeQuotas, createHtmlCommunityPolicy } from '../../src/services/html-community/policy.ts';
import { createInMemoryHtmlCommunityStore } from './html-community-test-store.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

const policy = createHtmlCommunityPolicy();
const viewer = { userId: 'member', displayName: 'Member', handle: 'member', signedIn: true };
const atQuota = {
  ...createInMemoryHtmlCommunityStore(),
  countAuthorDailyDeploys: async () => policy.limits.freeDailyDeployLimit,
  countAuthorPublicLinks: async () => policy.limits.freeMaxPublicLinks,
};

for (const tier of ['ultra_200', 'ultra_300', 'ultra_400']) {
  it(`keeps HTML hosting limits for ${tier} even when media is included`, async () => {
    for (const subscriptionStatus of ['active', 'past_due', 'canceled']) {
      const account = { ...viewer, plan: ` ${tier.toUpperCase()} `, subscriptionStatus };
      assert.equal(policy.isPaidViewer(account), false);
      assert.equal(policy.maxBundleBytesFor(account), policy.limits.freeMaxBundleBytes);
      assert.throws(() => policy.assertCanUseVisibility(account, 'private'), { code: 'PLAN_UPGRADE_REQUIRED' });
      policy.assertCanUseVisibility(account, 'public');
      policy.assertCanUseVisibility(account, 'unlisted');
      await assert.rejects(assertFreeQuotas(policy, atQuota, account, 'unlisted', undefined, true), {
        code: 'DAILY_DEPLOY_QUOTA_EXCEEDED',
      });
      await assert.rejects(assertFreeQuotas(policy, atQuota, account, 'public', undefined, false), {
        code: 'PUBLIC_LINK_QUOTA_EXCEEDED',
      });
    }
  });

  it(`includes ${tier} in media coverage only while the subscription entitles the member`, async () => {
    let subscriptionEntitlementStatus = 'active';
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test',
      linkUrl: 'https://link.example.test',
      billingSyncEnabled: true,
      fetcher: async () => Response.json({
        membershipTier: ` ${tier.toUpperCase()} `,
        subscriptionEntitlementStatus,
        totalAvailableCreditsUsd: '0',
      }),
    });
    const ctx = { workspaceId: 'workspace', appUserId: 'member' };
    for (const status of ['active', 'past_due', 'canceled']) {
      subscriptionEntitlementStatus = status;
      const summary = await gateway.getBillingSummary(ctx);
      assert.equal(summary.plan, tier);
      assert.equal(summary.mediaEntitlement, 'included');
      assert.equal(summary.hasBalance, false);
    }
    subscriptionEntitlementStatus = 'inactive';
    const expired = await gateway.getBillingSummary(ctx);
    assert.equal(expired.plan, 'free');
    assert.equal(expired.mediaEntitlement, 'not-included');
  });
}

it('does not infer entitlement from an unrecognized Ultra name or a known balance', () => {
  for (const tier of ['ultra', 'ultra_100', 'ultra_500', 'ultra_200_extra', 'ultra-300', 'ultra 400']) {
    assert.deepEqual(normalizePlanTier(tier, { hasKnownBalance: true, subscriptionEntitlementStatus: 'active' }), {
      plan: tier,
      mediaEntitlement: 'unknown',
    });
  }
});

it('retains paid HTML hosting for existing plans only while coverage lasts', async () => {
  for (const plan of ['plus', 'pro', 'max', 'team', 'team_annual', 'enterprise']) {
    const account = { ...viewer, plan, subscriptionStatus: 'active' };
    assert.equal(policy.maxBundleBytesFor(account), policy.limits.paidMaxBundleBytes);
    policy.assertCanUseVisibility(account, 'private');
    await assertFreeQuotas(policy, atQuota, account, 'public', undefined, true);
    assert.equal(policy.isPaidViewer({ ...account, subscriptionStatus: 'inactive' }), false);
  }
});
