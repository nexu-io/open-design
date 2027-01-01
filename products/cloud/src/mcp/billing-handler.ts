/**
 * Isolated MCP in-chat billing handler.
 *
 * Keeps `McpToolDispatcher` focused on core dispatch while owning:
 * - `get_balance_and_plans` and `create_topup_checkout` tool execution
 * - `openmotion_media_use(action="inspect")` and failed media job billing enrichment
 * - Cross-pod job-scoped billing guidance deduplication (Redis `authCache` + bounded local fallback)
 * - `mcp_billing_wall_shown` telemetry emission
 */

import {
  DEFAULT_MCP_TOPUP_AMOUNT_USD,
  externalBillingTools,
} from '../../shared/external-media-mcp.ts';
import { isModelRunnableOnProvider, type GatewayStatus, type Model } from '../../shared/gateway.ts';
import { isFailedBalanceJob, standardMediaJobErrors } from './media-balance-result.ts';
import type { AuthKeyValueCache } from '../auth/store.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { hasScope, resolveAuthClientAppRaw, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { AppConfig } from '../infra/config.ts';
import {
  MCP_BILLING_UNKNOWN,
  mcpBillingQuoteHint,
  MCP_BILLING_TOKEN_TTL_SECONDS,
  MCP_PLAN_OPTIONS,
  MCP_TOPUP_PACKS,
  assembleMcpBillingGuidance,
  buildMcpBillingGuidanceAsync,
  prepareMcpBillingCheckout,
  classifyMcpBillingErrorCode,
  normalizeMcpBillingLocale,
  normalizeMcpClientSegment,
  normalizeModalitySegment,
  resolveMcpBillingManagementBlock,
  resolveNextUpgradePlan,
  type McpBillingGuidance,
  type McpBillingPlanTier,
  type McpBillingReason,
  type McpBillingTargetKind,
} from '../services/mcp-billing.ts';
import {
  gatewayCallContextFromAuth,
  isWalletBalanceDepleted,
  type GatewayBillingSummary,
  type PlatformModelGateway,
} from '../services/model-gateway.ts';

export type McpBillingCache = Pick<AuthKeyValueCache, 'set'> & Partial<Pick<AuthKeyValueCache, 'get'>>;

export interface McpBillingDispatchContext {
  readonly auth: AuthContext;
  readonly clientName?: string;
  readonly clientInfo?: { readonly name?: string; readonly version?: string };
}

export interface McpBillingToolResponse {
  readonly [key: string]: unknown;
  readonly isError?: boolean;
  readonly content: Array<{ type: 'text'; text: string }>;
  readonly structuredContent?: Record<string, unknown>;
}

const JOB_GUIDANCE_CACHE_PREFIX = 'om:mcp-billing:job-guidance:v3:';
const JOB_GUIDANCE_MIN_REMAINING_MS = 60_000;
const LOCAL_JOB_GUIDANCE_LIMIT = 500;

export function billingTitle(guidance: McpBillingGuidance): string {
  return guidance.cardText.split('\n', 1)[0]!.replaceAll('**', '');
}

export function billingAction(guidance: McpBillingGuidance): Record<string, unknown> {
  if (guidance.billingManagementBlocked || !guidance.checkoutUrl) {
    return {};
  }
  const action = {
    url: guidance.checkoutUrl,
    entryId: guidance.entryId,
    instruction: guidance.instruction,
  };
  return guidance.recommendedKind === 'upgrade'
    ? { upgrade: { ...action, plan: guidance.recommendedPlan } }
    : { topup: action };
}

function requireAssetsReadScope(auth: AuthContext): void {
  if (!hasScope(auth, 'assets:read')) {
    throw new CloudError('FORBIDDEN', "Missing required scope 'assets:read'", {
      status: 403,
      applied: false,
    });
  }
}

type EstimateMedia = (auth: AuthContext, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
// The estimate allows 3 s upstream. The balance refresh runs in parallel, so 1.5 s adds little to the refusal.
const BILLING_QUOTE_TIMEOUT_MS = 1_500;

type BillingQuote = { estimatedCostUsd: number; quoteExact: boolean; expiresAt?: string };
type JobGuidance = Awaited<ReturnType<typeof prepareMcpBillingCheckout>> & { quote?: BillingQuote };

function currentQuote(quote?: BillingQuote) {
  return quote?.expiresAt === undefined || Date.parse(quote.expiresAt) > Date.now() ? quote : undefined;
}

export class McpBillingHandler {
  private readonly estimateMedia?: EstimateMedia;
  private readonly config: AppConfig;
  private readonly gateway?: Pick<PlatformModelGateway, 'getBillingSummary'>;
  private readonly cloudTracking?: CloudTrackingHandle;
  private readonly authCache?: McpBillingCache;
  private readonly billedJobGuidance = new Map<string, JobGuidance>();

  constructor(deps: {
    readonly config: AppConfig;
    readonly estimateMedia?: EstimateMedia;
    readonly gateway?: Pick<PlatformModelGateway, 'getBillingSummary'>;
    readonly cloudTracking?: CloudTrackingHandle;
    readonly authCache?: McpBillingCache;
  }) {
    this.config = deps.config;
    this.estimateMedia = deps.estimateMedia;
    this.gateway = deps.gateway;
    this.cloudTracking = deps.cloudTracking;
    this.authCache = deps.authCache;
  }

  async handleBillingTool(
    name: 'get_balance_and_plans' | 'create_topup_checkout',
    argsObj: Record<string, unknown>,
    ctx: McpBillingDispatchContext,
    hooks: {
      readonly validateInput: (schema: Record<string, unknown>, args: Record<string, unknown>) => void;
      readonly markAccepted: () => void;
      readonly emitSuccess: () => void;
    },
  ): Promise<McpBillingToolResponse> {
    requireAssetsReadScope(ctx.auth);
    const billingDef = externalBillingTools.find((tool) => tool.name === name)!;
    hooks.validateInput(billingDef.inputSchema as unknown as Record<string, unknown>, argsObj);
    hooks.markAccepted();

    const mcpClient = this.resolveMcpClient(ctx);
    const callCtx = gatewayCallContextFromAuth(ctx.auth);
    const billing = this.gateway?.getBillingSummary
      ? await this.gateway.getBillingSummary(callCtx, {
          refresh: name === 'create_topup_checkout' || argsObj.refresh === true,
        })
      : null;

    if (name === 'get_balance_and_plans') {
      const response = this.buildBalanceAndPlansResponse(ctx.auth, billing, argsObj);
      hooks.emitSuccess();
      return response;
    }

    const kindArg = argsObj.kind === 'topup' || argsObj.kind === 'upgrade'
      ? (argsObj.kind as McpBillingTargetKind)
      : undefined;
    const planArg =
      argsObj.plan === 'plus' || argsObj.plan === 'pro' || argsObj.plan === 'max'
        ? (argsObj.plan as McpBillingPlanTier)
        : undefined;
    const amountArg = typeof argsObj.amountUsd === 'number' ? argsObj.amountUsd : undefined;
    const modalityArg = typeof argsObj.modality === 'string' ? argsObj.modality : 'all';
    const studioArg = typeof argsObj.studioId === 'string' ? argsObj.studioId : 'assets';
    const localeArg = typeof argsObj.locale === 'string' ? argsObj.locale : undefined;

    const guidance = await buildMcpBillingGuidanceAsync({
      config: this.config,
      auth: ctx.auth,
      reason: 'proactive_checkout',
      billing,
      mcpClient,
      studioId: studioArg,
      modality: modalityArg,
      preferredKind: kindArg,
      preferredAmountUsd: amountArg,
      preferredPlan: planArg,
      locale: localeArg,
      cache: this.authCache,
    });
    this.emitWallShown(ctx.auth, guidance, { studio: studioArg, modality: modalityArg });
    hooks.emitSuccess();
    return {
      content: [{ type: 'text', text: guidance.cardText }],
      structuredContent: guidance as unknown as Record<string, unknown>,
    };
  }

  private buildBalanceAndPlansResponse(
    auth: AuthContext,
    billing: GatewayBillingSummary | null,
    argsObj: Record<string, unknown>,
  ): McpBillingToolResponse {
    const locale = normalizeMcpBillingLocale(typeof argsObj.locale === 'string' ? argsObj.locale : undefined);
    const modality = normalizeModalitySegment(typeof argsObj.modality === 'string' ? argsObj.modality : 'all');
    const billingUnavailable = Boolean(billing?.unavailable);
    const rawBalance =
      billing?.walletBalanceUsd !== null && billing?.walletBalanceUsd !== undefined
        ? billing.walletBalanceUsd
        : billing?.balanceUsd;
    const parsedBalance =
      !billingUnavailable && rawBalance !== null && rawBalance !== undefined
        ? Number(rawBalance)
        : NaN;
    const balanceUsd = Number.isFinite(parsedBalance) ? Math.max(0, Number(parsedBalance.toFixed(4))) : null;
    const quoteHint = mcpBillingQuoteHint(this.config.APP_PRODUCT, auth, locale);
    const mediaEntitlement = billing?.mediaEntitlement ?? 'unknown';
    const billingManagementBlocked = resolveMcpBillingManagementBlock(auth);
    const walletDepleted = isWalletBalanceDepleted(billing);
    const needsTopup = !billingUnavailable && (
      mediaEntitlement === 'not-included' || walletDepleted || parsedBalance === 0
    );
    const isYearlyPaid = billing?.billingInterval === 'year' && mediaEntitlement !== 'not-included';
    const baseNextPlan = resolveNextUpgradePlan(billing?.plan ?? 'unknown', undefined, mediaEntitlement);
    const nextPlan = isYearlyPaid ? null : baseNextPlan;
    const canUsePayAsYouGoTopup = mediaEntitlement !== 'not-included';
    const recommendation = MCP_PLAN_OPTIONS.find((option) => option.plan === nextPlan);

    const nextStep = billingUnavailable
      ? 'Billing summary is temporarily unavailable. Ask the user to retry shortly rather than assuming the account is ready or out of balance.'
      : billingManagementBlocked === 'team_non_owner'
        ? 'This is a Team workspace and only the workspace owner can upgrade or top up. Inform the user to ask their Team workspace owner.'
        : billingManagementBlocked === 'workspace_locked'
          ? 'This workspace is currently locked or read-only. Inform the user to contact their workspace administrator.'
          : needsTopup
            ? `Reply in the user's current conversation language using USD. If the user wants to proceed with ${recommendation ? `upgrading to ${recommendation.label}` : `a $${DEFAULT_MCP_TOPUP_AMOUNT_USD} pay-as-you-go top-up`}, call create_topup_checkout with matching locale and omit kind.`
            : 'No top-up requirement was detected.';

    const responseObj = {
      plan: billing?.plan ?? 'unknown',
      ...(billing?.billingInterval ? { billingInterval: billing.billingInterval } : {}),
      mediaEntitlement,
      hasBalance: billingUnavailable ? null : (billing?.hasWalletBalance ?? billing?.hasBalance ?? null),
      balanceUsd,
      ...(billingUnavailable ? { billingUnavailable: true } : {}),
      estimatedTaskCost: {
        modality,
        costUsd: null,
        shortfallUsd: null,
      },
      needsTopupOrUpgrade: needsTopup,
      ...(billingManagementBlocked ? { billingManagementBlocked } : {}),
      plans: MCP_PLAN_OPTIONS.map((option) => ({ ...option, recommended: !billingUnavailable && option.plan === nextPlan })),
      topupPacks: !billingUnavailable && canUsePayAsYouGoTopup
        ? MCP_TOPUP_PACKS.map((pack) => ({
            ...pack,
            recommended: !nextPlan && pack.amountUsd === DEFAULT_MCP_TOPUP_AMOUNT_USD,
          }))
        : [],
      nextStep: `${nextStep} The cost and shortfall are unknown. ${quoteHint}`.trim(),
    };

    const [title, balance, cost, plans, recharge, unavailable, unavailableNotice, teamNotice, lockedNotice] = {
      zh: [
        '余额与套餐', '当前余额', '预计消耗', '订阅套餐', '按量充值', '暂不可用',
        '计费服务暂时不可用，请稍后重试。',
        '当前为团队工作空间，仅所有者（Owner）可升级套餐或充值余额。',
        '当前工作空间处于锁定/只读状态，请联系管理员恢复。',
      ],
      ja: [
        '残高とプラン', '残高', '想定費用', '月額プラン', '従量課金のチャージ', '取得できません',
        '課金情報を一時的に取得できません。しばらくしてから再度お試しください。',
        'チームワークスペースの課金操作はオーナーのみ可能です。',
        'このワークスペースはロックされています。管理者へご連絡ください。',
      ],
      ko: [
        '잔액 및 요금제', '잔액', '예상 비용', '구독 요금제', '종량제 충전', '확인 불가',
        '결제 정보를 일시적으로 불러올 수 없습니다. 잠시 후 다시 시도해 주세요.',
        '팀 워크스페이스의 결제 관리는 소유자(Owner)만 가능합니다.',
        '현재 워크스페이스가 잠겨 있습니다. 관리자에게 문의해 주세요.',
      ],
      en: [
        'Balance & Pricing', 'Balance', 'Est. cost', 'Subscriptions', 'Pay-as-you-go top-up', 'Unavailable',
        'Billing summary is temporarily unavailable. Please retry shortly.',
        'Only the Team workspace owner can upgrade the plan or top up balance.',
        'This workspace is currently locked or read-only. Contact your workspace administrator.',
      ],
    }[locale];

    const summaryLines = [
      `**OpenDesign — ${title}**`,
      `- **${balance}**: ${balanceUsd !== null ? `$${balanceUsd.toFixed(2)}` : unavailable} (${responseObj.plan} · ${responseObj.mediaEntitlement})`,
      `- **${cost}** (${modality}): ${MCP_BILLING_UNKNOWN[locale]}`,
      ...(quoteHint ? [`  _${quoteHint}_`] : []),
      ...(billingUnavailable
        ? [`- ${unavailableNotice}`]
        : billingManagementBlocked
          ? [`- ${billingManagementBlocked === 'team_non_owner' ? teamNotice : lockedNotice}`]
          : recommendation
            ? [
                `- **${plans}: ${recommendation.label}**`,
                `- ${MCP_PLAN_OPTIONS.filter((option) => option !== recommendation).map((option) => option.label).join(' · ')}`,
                ...(canUsePayAsYouGoTopup ? [`_${recharge}: $${DEFAULT_MCP_TOPUP_AMOUNT_USD}_`] : []),
              ]
            : canUsePayAsYouGoTopup
              ? [`- **${recharge}: $${DEFAULT_MCP_TOPUP_AMOUNT_USD}**`]
              : []),
    ].join('\n');

    return {
      content: [{ type: 'text', text: summaryLines }],
      structuredContent: responseObj as unknown as Record<string, unknown>,
    };
  }

  async enrichInspectResult<T extends GatewayStatus>(
    auth: AuthContext,
    args: Record<string, unknown>,
    billing: GatewayBillingSummary | null,
    statusResult: T,
    models: readonly Model[],
    hostContext?: { readonly host_agent?: string | null },
  ): Promise<T & Record<string, unknown>> {
    if (
      auth.entry !== 'mcp' ||
      auth.authMethod === 'pilot_turn' ||
      !billing ||
      billing.unavailable ||
      (billing.mediaEntitlement !== 'not-included' && !isWalletBalanceDepleted(billing))
    ) {
      return statusResult;
    }

    const reason: McpBillingReason =
      billing.mediaEntitlement === 'not-included'
        ? 'tier_model_not_entitled'
        : 'insufficient_balance';
    if (reason === 'tier_model_not_entitled' && args.modality && models.some(model =>
      model.modality === args.modality && model.source === 'live' && isModelRunnableOnProvider(model, statusResult.providers)
    )) {
      return statusResult;
    }
    const guidance = await buildMcpBillingGuidanceAsync({
      config: this.config,
      auth,
      reason,
      billing,
      mcpClient: hostContext?.host_agent ?? auth.clientName,
      studioId: 'assets',
      modality: typeof args.modality === 'string' ? args.modality : 'all',
      cache: this.authCache,
    });
    this.emitWallShown(auth, guidance, {
      studio: 'assets',
      modality: typeof args.modality === 'string' ? args.modality : 'all',
    });
    return {
      ...statusResult,
      providers: statusResult.providers.map((provider) =>
        provider.available ? provider : { ...provider, reason: billingTitle(guidance) },
      ),
      billing: guidance,
      ...billingAction(guidance),
    };
  }

  private async lookupQuote(auth: AuthContext, request?: Record<string, unknown>) {
    if (!request || !this.estimateMedia || !hasScope(auth, 'media:generate')) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const quote = await Promise.race([
        this.estimateMedia(auth, request),
        new Promise<undefined>(resolve => {
          timer = setTimeout(() => resolve(undefined), BILLING_QUOTE_TIMEOUT_MS);
        }),
      ]);
      if (typeof quote?.exact !== 'boolean') return;
      const cost = quote.exact ? quote.totalUsd : quote.estimatedUsd;
      if (typeof cost !== 'number' || !Number.isFinite(cost) || cost <= 0) return;
      const price = { estimatedCostUsd: cost, quoteExact: quote.exact };
      if (quote.expiresAt === undefined) return price;
      if (typeof quote.expiresAt === 'string') return currentQuote({ ...price, expiresAt: quote.expiresAt });
    } catch {
      // fail-open: pricing must never suppress a billing refusal or its checkout link.
      return;
    } finally {
      clearTimeout(timer);
    }
  }

  async buildAndTrackGuidance(
    ctx: McpBillingDispatchContext,
    reason: McpBillingReason,
    options: { modality?: string; studioId?: string; jobId?: string; request?: Record<string, unknown> },
  ): Promise<McpBillingGuidance | null> {
    // Two grants for the same user and job can have different scopes.
    if (!hasScope(ctx.auth, 'assets:read')) return null;
    const cacheKey = options.jobId
      ? `${ctx.auth.workspaceId}:${ctx.auth.userId}:${hasScope(ctx.auth, 'media:generate')}:${options.jobId}`
      : null;
    if (cacheKey) {
      const cached = await this.readCachedJobGuidance(cacheKey);
      if (cached) {
        const fresh = currentQuote(cached.quote);
        if (fresh) return assembleMcpBillingGuidance(cached, fresh);
        const quote = await this.lookupQuote(ctx.auth, options.request);
        if (quote) await this.writeCachedJobGuidance(cacheKey, { ...cached, quote });
        return assembleMcpBillingGuidance(cached, currentQuote(quote));
      }
    }

    const mcpClient = this.resolveMcpClient(ctx);
    const [billing, quote] = await Promise.all([
      this.gateway?.getBillingSummary?.(gatewayCallContextFromAuth(ctx.auth), { refresh: true }).catch(() => {
        // fail-open: still emit actionable billing guidance when live balance lookup is transiently unavailable
        return null;
      }) ?? null,
      this.lookupQuote(ctx.auth, options.request),
    ]);
    const checkout = await prepareMcpBillingCheckout({
      config: this.config,
      auth: ctx.auth,
      reason,
      billing,
      mcpClient,
      studioId: options.studioId ?? 'assets',
      modality: options.modality ?? 'all',
      cache: this.authCache,
    });

    if (cacheKey) {
      await this.writeCachedJobGuidance(cacheKey, { ...checkout, quote });
    }
    const guidance = assembleMcpBillingGuidance(checkout, currentQuote(quote));
    this.emitWallShown(ctx.auth, guidance, {
      studio: options.studioId ?? 'assets',
      modality: options.modality ?? 'all',
      ...(options.jobId ? { jobId: options.jobId } : {}),
    });
    return guidance;
  }

  async maybeEnrichToolResult(
    name: string,
    args: Record<string, unknown>,
    ctx: McpBillingDispatchContext,
    normalized: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (ctx.auth.entry !== 'mcp' || ctx.auth.authMethod === 'pilot_turn') {
      return normalized;
    }
    if (name !== 'openmotion_assets_use' && name !== 'openmotion_assets' && name !== 'openmotion_media_use') {
      return normalized;
    }
    if (!hasScope(ctx.auth, 'assets:read')) return standardMediaJobErrors(normalized);
    if (args.action !== 'status' && args.action !== 'wait_all') return normalized;
    const candidateJobs: Array<Record<string, unknown>> = [];
    if (normalized.job && typeof normalized.job === 'object' && !Array.isArray(normalized.job)) {
      candidateJobs.push(normalized.job as Record<string, unknown>);
    }
    if (Array.isArray(normalized.jobs)) {
      for (const item of normalized.jobs) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          candidateJobs.push(item as Record<string, unknown>);
        }
      }
    }
    let matchedJob: Record<string, unknown> | null = null;
    let billingReason: McpBillingReason | null = null;
    for (const candidate of candidateJobs) {
      if (candidate.state !== 'failed') continue;
      const rawCode = typeof candidate.errorCode === 'string' ? candidate.errorCode : null;
      const reason = classifyMcpBillingErrorCode(rawCode);
      if (reason === 'insufficient_balance' && !isFailedBalanceJob(candidate)) continue;
      if (reason) {
        matchedJob = candidate;
        billingReason = reason;
        break;
      }
    }
    if (!matchedJob || !billingReason) {
      return normalized;
    }
    const jobId = typeof matchedJob.id === 'string' ? matchedJob.id : undefined;
    const modality = typeof matchedJob.modality === 'string' ? matchedJob.modality : 'all';
    const guidance = await this.buildAndTrackGuidance(ctx, billingReason, {
      modality,
      studioId: 'assets',
      request: matchedJob,
      ...(jobId ? { jobId } : {}),
    });
    if (!guidance) return normalized;
    return {
      ...normalized,
      billing: guidance,
      ...billingAction(guidance),
    };
  }

  emitWallShown(
    auth: AuthContext,
    guidance: McpBillingGuidance,
    extra: { studio?: string; modality?: string; jobId?: string },
  ): void {
    this.cloudTracking?.trackMcpBillingEvent?.(
      'mcp_billing_wall_shown',
      {
        accountId: auth.appUserId ?? auth.userId,
        workspaceId: auth.externalWorkspaceId ?? null,
        workspaceType: auth.workspaceType ?? 'personal',
        email: auth.email ?? null,
        surface: 'external_mcp',
      },
      {
        entry_id: guidance.entryId,
        hook_id: guidance.hookId,
        entry_source: guidance.entrySource,
        mcp_client: guidance.mcpClient,
        placement_id: guidance.placementId,
        target_kind: guidance.recommendedKind,
        reason: guidance.reason,
        ...(guidance.recommendedAmountUsd ? { amount_usd: guidance.recommendedAmountUsd } : {}),
        ...(guidance.recommendedPlan ? { plan: guidance.recommendedPlan } : {}),
        current_balance_usd: guidance.currentBalanceUsd,
        ...(guidance.estimatedCostUsd !== null ? { estimated_cost_usd: guidance.estimatedCostUsd } : {}),
        shortfall_usd: guidance.shortfallUsd,
        ...(extra.modality ? { modality: extra.modality } : {}),
        ...(extra.studio ? { studio: extra.studio } : {}),
        ...(extra.jobId ? { job_id: extra.jobId } : {}),
      },
    );
  }

  private resolveMcpClient(ctx: McpBillingDispatchContext): string {
    const explicitClientName =
      typeof ctx.clientName === 'string' && ctx.clientName.trim()
        ? ctx.clientName.trim()
        : ctx.clientInfo?.name;
    return normalizeMcpClientSegment(resolveAuthClientAppRaw(ctx.auth, explicitClientName));
  }

  private async readCachedJobGuidance(cacheKey: string): Promise<JobGuidance | null> {
    const now = Date.now();
    const local = this.billedJobGuidance.get(cacheKey);
    if (local && Date.parse(local.expiresAt) > now + JOB_GUIDANCE_MIN_REMAINING_MS) {
      return local;
    }
    if (!this.authCache?.get) return null;
    try {
      const raw = await this.authCache.get(`${JOB_GUIDANCE_CACHE_PREFIX}${cacheKey}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as JobGuidance;
      if (parsed && typeof parsed.expiresAt === 'string' && Date.parse(parsed.expiresAt) > now + JOB_GUIDANCE_MIN_REMAINING_MS) {
        this.rememberLocalJobGuidance(cacheKey, parsed);
        return parsed;
      }
    } catch {
      // fail-open: ignore cache read/parse failures and mint fresh billing guidance
    }
    return null;
  }

  private async writeCachedJobGuidance(cacheKey: string, guidance: JobGuidance): Promise<void> {
    this.rememberLocalJobGuidance(cacheKey, guidance);
    if (!this.authCache) return;
    try {
      await this.authCache.set(
        `${JOB_GUIDANCE_CACHE_PREFIX}${cacheKey}`,
        JSON.stringify(guidance),
        MCP_BILLING_TOKEN_TTL_SECONDS,
      );
    } catch {
      // fail-open: local in-memory cache remains active if Redis is temporarily unreachable
    }
  }

  private rememberLocalJobGuidance(cacheKey: string, guidance: JobGuidance): void {
    if (this.billedJobGuidance.size >= LOCAL_JOB_GUIDANCE_LIMIT) {
      const oldest = this.billedJobGuidance.keys().next().value;
      if (oldest !== undefined) this.billedJobGuidance.delete(oldest);
    }
    this.billedJobGuidance.set(cacheKey, guidance);
  }
}
