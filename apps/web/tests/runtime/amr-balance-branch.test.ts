// 红测:余额不足的**身份 × 订阅**四种分支(规格 §6.V,2026-08-26 用户裁决;
// 第三格 2026-09-06 由 T58 定终态)。
//
// 卡片永远保留,四组的差别只在「同时唤起什么弹窗、点了跳哪」:
//
//   非 Max · owner    卡 + 会员转化弹窗          卡和弹窗都跳 console 套餐页
//   非 Max · 非 owner 卡 + 新的「告知所有者」弹窗  不跳
//   Max   · owner     卡 + **同一张**会员转化弹窗  卡和弹窗都跳自动充值
//   Max   · 非 owner  卡 + 新的「告知所有者」弹窗  不跳
//
// 第三格的弹窗**和第一格是同一张、文案一字不差**(产品文档第四节第 3 行),
// 差别只在主按钮的落点:第一格 `billing=plan`,第三格 `billing=auto-recharge`。
//
// 「Max」= 个人 Max 和团队 Max 都算(用户修正)。
//
// 这一层是**纯判据**:它不认识钱包,也不决定拦不拦 —— 拦不拦在
// `runtime/amr-balance-gate.ts`,「付费档余额 0 = 不限量,不拦」(#7190)是那一层
// 的口径,这里只回答「该拦的时候按什么身份呈现」。
import {
  buildWorkspacePermissions,
  buildWorkspaceSeatSummary,
  type WorkspaceBillingSummary,
  type WorkspaceBillingPreflight,
  type WorkspaceCollabContext,
} from '@open-design/contracts';
import { describe, expect, it } from 'vitest';

import {
  amrBalanceBlockedDialog,
  amrBalanceDialogUpgradeIntent,
  amrBalanceUpgradeIntent,
  resolveAmrBalanceAudience,
  resolveAmrBalanceBranch,
  resolveAmrConcurrencyPresentation,
  withAmrFundingPlan,
} from '../../src/runtime/amr-balance-branch';
import { isMaxPlanTier, isTopPlanTier } from '../../src/collab/team-plan';
import { workspaceUpgradeUrl } from '../../src/components/EntryNavRail';

function context({
  role,
  ...overrides
}: Partial<WorkspaceCollabContext> & Pick<WorkspaceCollabContext, 'role'>): WorkspaceCollabContext {
  return {
    workspaceId: 'ws-1',
    workspaceType: 'team',
    workspaceMemberId: 'member-1',
    role,
    memberStatus: 'active',
    lifecycleState: 'active',
    billingState: 'active',
    planId: null,
    providerMode: 'platform_credits',
    seatSummary: buildWorkspaceSeatSummary({ seatLimit: 5, usedSeats: 2 }),
    permissions: buildWorkspacePermissions({ role, lifecycleState: 'active' }),
    ...overrides,
  } as WorkspaceCollabContext;
}

function billing(membershipTier: string): WorkspaceBillingSummary {
  return {
    workspaceId: null,
    membershipTier,
    totalAvailableCredits: 0,
    subscriptionCredits: 0,
    rechargeCredits: 0,
    balanceUsd: '0',
    subscriptionStatus: 'active',
    availableActions: [],
    workspaceBalance: null,
  };
}

describe('「Max」的判据:个人 Max 和团队 Max 都算', () => {
  it('个人 max 与 team_max 都是 Max', () => {
    expect(isMaxPlanTier('max')).toBe(true);
    expect(isMaxPlanTier('team_max')).toBe(true);
    expect(isMaxPlanTier('team_max_yearly')).toBe(true);
    expect(isMaxPlanTier('MAX')).toBe(true);
    expect(isMaxPlanTier('ultra')).toBe(true);
    expect(isMaxPlanTier('team_ultra')).toBe(true);
    expect(isMaxPlanTier('ULTRA')).toBe(true);
    expect(isTopPlanTier('team_ultra')).toBe(true);
    expect(isTopPlanTier('ultra')).toBe(false);
  });

  it('其它档不是 Max,读不到档次也不是', () => {
    expect(isMaxPlanTier('pro')).toBe(false);
    expect(isMaxPlanTier('team_pro')).toBe(false);
    expect(isMaxPlanTier('team_basic')).toBe(false);
    expect(isMaxPlanTier('free')).toBe(false);
    expect(isMaxPlanTier(null)).toBe(false);
    expect(isMaxPlanTier('')).toBe(false);
  });

  // `isTopPlanTier` 问的是另一个问题(「上面还有没有可升的」),个人 Max 之上还有
  // 整条团队梯子,所以它对个人 max 返回 false。两者不能互相顶替。
  it('和 isTopPlanTier 不是同一个问题', () => {
    expect(isTopPlanTier('max')).toBe(false);
    expect(isMaxPlanTier('max')).toBe(true);
  });
});

describe('身份判据:谁算 owner', () => {
  it('拿得到账单权限的就是 owner', () => {
    expect(resolveAmrBalanceAudience(context({ role: 'owner' }))).toBe('owner');
  });

  it('团队里的 admin / member 都不是 owner', () => {
    expect(resolveAmrBalanceAudience(context({ role: 'admin' }))).toBe('member');
    expect(resolveAmrBalanceAudience(context({ role: 'member' }))).toBe('member');
  });

  it('个人工作区的受邀 Member / Admin 仍应找 Owner', () => {
    expect(
      resolveAmrBalanceAudience(
        context({ role: 'member', workspaceType: 'personal', memberCount: 2 }),
      ),
    ).toBe('member');
    expect(
      resolveAmrBalanceAudience(
        context({ role: 'admin', workspaceType: 'personal', memberCount: 2 }),
      ),
    ).toBe('member');
    for (const role of ['admin', 'member'] as const) {
      const invited = context({ role, workspaceType: 'personal', memberCount: 2 });
      expect(resolveAmrConcurrencyPresentation({ context: invited }).branch.audience).toBe('member');
      expect(amrBalanceBlockedDialog(resolveAmrBalanceBranch({ context: invited }))).toBe('ask_owner');
    }
  });

  // 没有工作区身份可授权时沿用今天的兜底(和 `workspaceUpgradeUrl` 一致)。
  it('完全没有工作区上下文时按 owner 兜底', () => {
    expect(resolveAmrBalanceAudience(null)).toBe('owner');
    expect(resolveAmrBalanceAudience(undefined)).toBe('owner');
  });
});

describe('四种分支', () => {
  // 反向对照(T58 的对照组):这一格**没有变**。它和第三格出的是同一张弹窗,
  // 但主按钮必须仍然落在套餐页 —— 少了这条,把两格合并成「都跳自动充值」也会绿。
  it('非 Max · owner:卡 + 会员转化弹窗,卡和弹窗都跳套餐页', () => {
    const branch = resolveAmrBalanceBranch({
      context: context({ role: 'owner', planId: 'team_pro' }),
    });
    expect(branch).toEqual({ tier: 'below_max', audience: 'owner' });
    expect(amrBalanceBlockedDialog(branch)).toBe('upgrade');
    expect(amrBalanceUpgradeIntent(branch)).toBe('pricing');
    expect(amrBalanceDialogUpgradeIntent(branch)).toBe('pricing');
  });

  it('非 Max · 非 owner:卡 + 告知所有者弹窗,不跳', () => {
    const branch = resolveAmrBalanceBranch({
      context: context({ role: 'member', planId: 'team_pro' }),
    });
    expect(branch).toEqual({ tier: 'below_max', audience: 'member' });
    expect(amrBalanceBlockedDialog(branch)).toBe('ask_owner');
    expect(amrBalanceUpgradeIntent(branch)).toBe('ask_owner');
  });

  // T58(2026-09-06):这一格从「不弹窗」改成**和第一格同一张会员转化弹窗**,
  // 只有主按钮的落点不同 —— 他没有更高的套餐可买,充值才是解法。
  it('Max · owner:卡 + 同一张会员转化弹窗,卡和弹窗都跳自动充值', () => {
    const branch = resolveAmrBalanceBranch({
      context: context({ role: 'owner', planId: 'team_max' }),
    });
    expect(branch).toEqual({ tier: 'max', audience: 'owner' });
    expect(amrBalanceBlockedDialog(branch)).toBe('upgrade');
    expect(amrBalanceUpgradeIntent(branch)).toBe('auto_recharge');
    expect(amrBalanceDialogUpgradeIntent(branch)).toBe('auto_recharge');
  });

  it('个人 Max · owner 与团队 Max 同档', () => {
    const branch = resolveAmrBalanceBranch({
      context: context({ role: 'owner', workspaceType: 'personal', planId: 'max' }),
    });
    expect(branch).toEqual({ tier: 'max', audience: 'owner' });
    expect(amrBalanceBlockedDialog(branch)).toBe('upgrade');
    expect(amrBalanceUpgradeIntent(branch)).toBe('auto_recharge');
    expect(amrBalanceDialogUpgradeIntent(branch)).toBe('auto_recharge');
  });

  it('Max · 非 owner:和非 Max 的成员同一条路', () => {
    const branch = resolveAmrBalanceBranch({
      context: context({ role: 'member', planId: 'team_max' }),
    });
    expect(branch).toEqual({ tier: 'max', audience: 'member' });
    expect(amrBalanceBlockedDialog(branch)).toBe('ask_owner');
    expect(amrBalanceUpgradeIntent(branch)).toBe('ask_owner');
  });

  // 会员转化弹窗只在 owner 那两格出现,所以 `amrBalanceDialogUpgradeIntent`
  // 对成员是**不会被问到**的。这里把它钉在安全默认值上,免得哪天有人在成员
  // 那一格错误地渲染这张弹窗时,主按钮把他送进一个他没有权限的自动充值面板。
  it('成员那两格不出这张弹窗,落点退回套餐页这个安全默认值', () => {
    expect(
      amrBalanceDialogUpgradeIntent(
        resolveAmrBalanceBranch({ context: context({ role: 'member', planId: 'team_max' }) }),
      ),
    ).toBe('pricing');
  });
});

describe('档次读数的来源优先级', () => {
  it('工作区投影后的账单摘要压过 context 的 planId', () => {
    const branch = resolveAmrBalanceBranch({
      context: context({ role: 'owner', planId: 'team_pro' }),
      billing: billing('team_max'),
    });
    expect(branch.tier).toBe('max');
  });

  // 账号档次回答不了「这个团队工作区订了什么」——那正是把付费团队成员当免费用户
  // 的老毛病。团队工作区一律不采信账号读数。
  it('团队工作区不采信账号级档次', () => {
    const branch = resolveAmrBalanceBranch({
      context: context({ role: 'owner', planId: 'team_pro' }),
      accountPlan: 'max',
    });
    expect(branch.tier).toBe('below_max');
  });

  it('个人工作区可以采信账号级档次', () => {
    const branch = resolveAmrBalanceBranch({
      context: context({ role: 'owner', workspaceType: 'personal', planId: null }),
      accountPlan: 'max',
    });
    expect(branch.tier).toBe('max');
  });

  // 档次读不出来时按「非 Max」走 —— 那是今天的行为(升级弹窗 + Pricing),
  // 不会因为一次读数失败就把人送去一个他可能没有的自动充值面板。
  it('档次读不出来时退回非 Max', () => {
    const branch = resolveAmrBalanceBranch({ context: context({ role: 'owner' }) });
    expect(branch.tier).toBe('below_max');
    expect(amrBalanceBlockedDialog(branch)).toBe('upgrade');
    // 读数失败不该把人送进一个他可能根本没有的自动充值面板。
    expect(amrBalanceDialogUpgradeIntent(branch)).toBe('pricing');
  });
});

// 红测 · **两处不许各说各话**。
//
// `resolveAmrBalanceAudience` 的注释逐字声称:判据是 `permissions.canManageBilling`,
// 「也就是 `workspaceUpgradeUrl` 用来决定『升级入口给不给』的同一个位。两处共用一个
// 位,分支和链接就不会各说各话。」
//
// 那句话是**错的**。这一支比链接那一支多两条兜底(没有上下文 → owner、非团队工作区
// → owner),链接那一支一条都没有。于是「个人工作区 + 没有账单权限」这一格上,分支说
// 「这个人自己付得了钱,给他会员转化弹窗」,链接说「这个人没权限,不给链接」——
// 弹窗如期弹出,主按钮如期落空,用户拿到一张只有「暂不需要」的弹窗。
//
// 真正的不变量是**存在性**,不是「共用某个字段」:凡是被判成 owner(会看到
// `AmrBalanceDialog`)的上下文,`workspaceUpgradeUrl` 就必须给得出落点。反过来,
// 被判成 member 的上下文走 `AmrOwnerTopUpDialog`,链接为 `null` 是对的。
describe('分支判定与升级链接必须对同一个人给出同一个答案', () => {
  const cases: Array<{ name: string; context: WorkspaceCollabContext }> = [
    { name: '团队 owner', context: context({ role: 'owner' }) },
    { name: '团队 admin', context: context({ role: 'admin' }) },
    { name: '团队 member', context: context({ role: 'member' }) },
    {
      name: '个人工作区 · 有账单权限',
      context: context({ role: 'owner', workspaceType: 'personal' }),
    },
    {
      // 真机上 daemon 就是这么回的一格,也正是死胡同发生的那一格。
      name: '个人工作区 · 没有账单权限',
      context: context({ role: 'member', workspaceType: 'personal' }),
    },
    { name: '个人工作区 · 受邀 Member', context: context({ role: 'member', workspaceType: 'personal', memberCount: 2 }) },
    { name: '个人工作区 · 受邀 Admin', context: context({ role: 'admin', workspaceType: 'personal', memberCount: 2 }) },
  ];

  it.each(cases)('$name', ({ context: ctx }) => {
    const audience = resolveAmrBalanceAudience(ctx);
    const url = workspaceUpgradeUrl(ctx, null, { fallbackProfile: 'prod' });
    if (audience === 'owner') {
      // 会看到会员转化弹窗的人,必须有一条走得通的路。
      expect(url).not.toBeNull();
    } else {
      // 看不到这张弹窗的人(走「找所有者充值」),不外跳才是对的。
      expect(url).toBeNull();
    }
  });
});


describe('F08 plan from the current validated funding observation', () => {
  function proof(ctx: WorkspaceCollabContext, tier: 'go' | 'plus' | 'pro' | 'max' | 'ultra' | null = 'max'): WorkspaceBillingPreflight {
    return { schemaVersion: 1, workspaceId: ctx.workspaceId, workspaceMemberId: ctx.workspaceMemberId,
      modelId: 'flash', generatedAt: new Date().toISOString(), balanceUsd: '0', modelCovered: true,
      funding: 'gateway', fundingCheck: 'insufficient', codingPlan: { workspaceId: ctx.workspaceId,
        generatedAt: new Date().toISOString(), eligible: tier !== null, tier, windows: [] } };
  }
  it.each(['owner', 'admin', 'member'] as const)('uses same-scope Max while preserving %s permissions', role => {
    const ctx = context({ role, planId: null });
    const branch = resolveAmrBalanceBranch({ context: ctx });
    const result = withAmrFundingPlan(branch, ctx, proof(ctx));
    expect(result).toEqual({ ...branch, tier: 'max' });
    expect(amrBalanceUpgradeIntent(result)).toBe(role === 'owner' ? 'auto_recharge' : 'ask_owner');
  });
  it.each(['owner', 'admin', 'member'] as const)('uses same-scope Ultra as top tier while preserving %s permissions', role => {
    const ctx = context({ role, planId: null });
    const branch = resolveAmrBalanceBranch({ context: ctx });
    const result = withAmrFundingPlan(branch, ctx, proof(ctx, 'ultra'));
    expect(result).toEqual({ ...branch, tier: 'max' });
    expect(amrBalanceUpgradeIntent(result)).toBe(role === 'owner' ? 'auto_recharge' : 'ask_owner');
    expect(resolveAmrConcurrencyPresentation({ context: ctx, preflight: proof(ctx, 'ultra') })).toEqual({
      branch: { audience: role === 'owner' ? 'owner' : 'member', tier: 'max' },
      upgradeAllowed: false,
    });
  });
  it.each(['workspace', 'member', 'plan-workspace', 'unsupported-tier', 'ineligible', 'missing'] as const)('does not adopt %s funding metadata', change => {
    const ctx = context({ role: 'owner', planId: 'team_pro' });
    const branch = resolveAmrBalanceBranch({ context: ctx });
    const preflight = proof(ctx);
    if (change === 'workspace') preflight.workspaceId = 'other';
    if (change === 'member') preflight.workspaceMemberId = 'other';
    if (change === 'plan-workspace') preflight.codingPlan.workspaceId = 'other';
    if (change === 'unsupported-tier') preflight.codingPlan.tier = 'future-plan' as 'max';
    if (change === 'ineligible') preflight.codingPlan.eligible = false;
    expect(withAmrFundingPlan(branch, ctx, change === 'missing' ? null : preflight)).toBe(branch);
  });
  it('keeps unknown concurrency plans distinct from a proven Free or paid tier', () => {
    const unknown = context({ role: 'owner', planId: null });
    expect(resolveAmrConcurrencyPresentation({ context: unknown, accountPlan: 'plus' }).upgradeAllowed).toBe(false);
    expect(resolveAmrConcurrencyPresentation({ context: { ...unknown, billingState: 'free' } }).upgradeAllowed).toBe(true);
    expect(resolveAmrConcurrencyPresentation({ context: unknown, preflight: proof(unknown, 'go') }).upgradeAllowed).toBe(true);
    expect(resolveAmrConcurrencyPresentation({ context: unknown, preflight: proof(unknown, 'max') })).toEqual({
      branch: { audience: 'owner', tier: 'max' }, upgradeAllowed: false,
    });
  });
  it('does not let another member or workspace enable an unknown concurrency upgrade', () => {
    const unknown = context({ role: 'owner', planId: null });
    const foreign = proof(unknown, 'go');
    foreign.workspaceMemberId = 'other';
    expect(resolveAmrConcurrencyPresentation({ context: unknown, preflight: foreign }).upgradeAllowed).toBe(false);
    foreign.workspaceMemberId = unknown.workspaceMemberId;
    foreign.codingPlan.workspaceId = 'other';
    expect(resolveAmrConcurrencyPresentation({ context: unknown, preflight: foreign }).upgradeAllowed).toBe(false);
    const member = context({ role: 'member', planId: null });
    expect(resolveAmrConcurrencyPresentation({ context: member, preflight: proof(member, 'go') }).upgradeAllowed).toBe(false);
  });
  it('keeps Free without guessing an account tier and accepts a proven lower plan', () => {
    const free = context({ role: 'owner', planId: null, billingState: 'free' });
    const freeBranch = resolveAmrBalanceBranch({ context: free, accountPlan: 'max' });
    expect(withAmrFundingPlan(freeBranch, free, proof(free, null))).toEqual({ audience: 'owner', tier: 'below_max' });
    const oldMax = resolveAmrBalanceBranch({ context: context({ role: 'owner', planId: 'team_max' }) });
    expect(withAmrFundingPlan(oldMax, free, proof(free, 'pro')).tier).toBe('below_max');
  });
});
