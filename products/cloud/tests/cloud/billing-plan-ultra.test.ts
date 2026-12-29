import assert from 'node:assert/strict';
import { it } from 'node:test';
import { normalizePlanTier } from '../../src/services/billing-plan.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

for (const tier of ['ultra_200', 'ultra_300', 'ultra_400']) {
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
