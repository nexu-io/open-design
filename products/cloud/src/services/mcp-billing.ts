import {
  DEFAULT_MCP_TOPUP_AMOUNT_USD,
  MCP_PLAN_MONTHLY_PRICES,
  MCP_TOPUP_AMOUNTS,
  nextMcpSubscription,
  normalizeMcpPlanBaseTier,
  type McpBillingPlanTier,
  type McpTopupAmountUsd,
} from '../../shared/external-media-mcp.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  buildPlacementId,
  directAttributedBillingUrl,
  type MonetizationModality,
  type ProductId,
} from '../../shared/product-identity.ts';
import {
  signSignedTokenEnvelope,
  verifySignedTokenEnvelope,
  type SignedTokenEnvelopeFormat,
} from '../auth/signed-token-envelope.ts';
import type { AuthKeyValueCache } from '../auth/store.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import type { AppConfig } from '../infra/config.ts';
import {
  isWalletBalanceDepleted,
  type GatewayBillingSummary,
} from './model-gateway.ts';

// ---------------------------------------------------------------------------
// Constants & Pricing Catalog
// ---------------------------------------------------------------------------

export const MCP_BILLING_TOKEN_TTL_SECONDS = 15 * 60;
export const MCP_BILLING_SHORT_CODE_PREFIX = 's_';
const MCP_BILLING_SHORT_CODE_RE = /^s_[A-Za-z0-9_-]{10,16}$/;

export function mcpBillingShortCodeCacheKey(code: string): string {
  return `om:mcp-billing:link:${code}`;
}

export function isMcpBillingShortCode(value: string | null | undefined): value is string {
  return typeof value === 'string' && MCP_BILLING_SHORT_CODE_RE.test(value);
}

export const MCP_BILLING_TOKEN_FORMAT: SignedTokenEnvelopeFormat = {
  prefix: 'om_mb_',
  keyDomain: 'mcp-billing-shortlink:v1',
  maxLength: 2048,
};

export type McpBillingReason =
  | 'insufficient_balance'
  | 'quota_exceeded'
  | 'tier_model_not_entitled'
  | 'billing_past_due'
  | 'proactive_checkout';

export type McpBillingTargetKind = 'topup' | 'upgrade';
export type { McpBillingPlanTier, McpTopupAmountUsd };
export type McpBillingLocale = 'en' | 'zh' | 'ja' | 'ko';
export type McpBillingHookId =
  | 'insufficient_balance_gate'
  | 'plan_tier_gate'
  | 'recharge_prompt'
  | 'free_limit_gate';
export type McpBillingEntrySource =
  | 'agent_media_balance_low'
  | 'agent_media_upgrade_free'
  | 'agent_media_upgrade_go'
  | 'agent_media_upgrade_plus'
  | 'agent_media_upgrade_pro'
  | 'balance_gate_topup';

export interface McpTopupPackOption {
  readonly kind: 'topup';
  readonly id: 'topup_10' | 'topup_20' | 'topup_50';
  readonly label: string;
  readonly amountUsd: 10 | 20 | 50;
  readonly payAsYouGoOnly: true;
  readonly approxImages: number;
  readonly approxVideos: number;
  readonly recommended?: boolean;
}

export interface McpPlanOption {
  readonly kind: 'upgrade';
  readonly plan: McpBillingPlanTier;
  readonly label: string;
  readonly monthlyPriceUsd: number;
  readonly includesMultimodal: true;
  readonly summary: string;
  readonly recommended?: boolean;
}

export const MCP_TOPUP_PACKS: readonly McpTopupPackOption[] = [
  {
    kind: 'topup',
    id: 'topup_10',
    label: '$10 Pay-As-You-Go Top-Up',
    amountUsd: 10,
    payAsYouGoOnly: true,
    approxImages: 125,
    approxVideos: 16,
    recommended: true,
  },
  {
    kind: 'topup',
    id: 'topup_20',
    label: '$20 Pay-As-You-Go Top-Up',
    amountUsd: 20,
    payAsYouGoOnly: true,
    approxImages: 250,
    approxVideos: 33,
  },
  {
    kind: 'topup',
    id: 'topup_50',
    label: '$50 Pay-As-You-Go Top-Up',
    amountUsd: 50,
    payAsYouGoOnly: true,
    approxImages: 625,
    approxVideos: 83,
  },
] as const;

export const MCP_PLAN_OPTIONS: readonly McpPlanOption[] = [
  {
    kind: 'upgrade',
    plan: 'plus',
    label: `Plus ($${MCP_PLAN_MONTHLY_PRICES.plus}/mo)`,
    monthlyPriceUsd: MCP_PLAN_MONTHLY_PRICES.plus,
    includesMultimodal: true,
    summary: 'Unlocks all multimodal image, video, speech & music models in MCP + monthly usage allowance',
    recommended: true,
  },
  {
    kind: 'upgrade',
    plan: 'pro',
    label: `Pro ($${MCP_PLAN_MONTHLY_PRICES.pro}/mo)`,
    monthlyPriceUsd: MCP_PLAN_MONTHLY_PRICES.pro,
    includesMultimodal: true,
    summary: 'Higher monthly usage allowance for frequent video & creative production',
  },
  {
    kind: 'upgrade',
    plan: 'max',
    label: `Max ($${MCP_PLAN_MONTHLY_PRICES.max}/mo)`,
    monthlyPriceUsd: MCP_PLAN_MONTHLY_PRICES.max,
    includesMultimodal: true,
    summary: 'Maximum monthly usage allowance for high-volume studio & team workloads',
  },
] as const;

export const MCP_BILLING_UNKNOWN = { en: 'Unknown', zh: '未知', ja: '不明', ko: '알 수 없음' };

export function mcpBillingQuoteHint(product: ProductId | undefined, auth: AuthContext, locale: McpBillingLocale) {
  if (product !== 'opengame' || auth.authMethod === 'pilot_turn' || !hasScope(auth, 'media:generate')) return '';
  const action = 'openmotion_media_use(action=estimate)';
  return {
    en: `Use ${action} with the model and settings for request pricing.`,
    zh: `请使用 ${action} 按具体模型和规格询价。`,
    ja: `モデルと設定を指定して ${action} で料金を確認してください。`,
    ko: `모델과 설정을 지정하고 ${action}로 가격을 확인하세요.`,
  }[locale];
}

const VALID_TOPUP_AMOUNTS = new Set<number>(MCP_TOPUP_AMOUNTS);
const VALID_PLANS = new Set<string>(['plus', 'pro', 'max']);

export interface McpBillingTokenPayload {
  readonly v: 1;
  readonly uid: string;
  readonly aid: string | null;
  readonly wid: string;
  readonly ewid: string | null;
  readonly wt?: 'personal' | 'team';
  readonly k: McpBillingTargetKind;
  readonly amt?: McpTopupAmountUsd;
  readonly plan?: McpBillingPlanTier;
  readonly iv?: 'month' | 'year';
  readonly eid: string;
  readonly hk: McpBillingHookId;
  readonly src: McpBillingEntrySource;
  readonly cl: string;
  readonly st: string;
  readonly mod: MonetizationModality;
  readonly iat: number;
  readonly exp: number;
}

export interface McpBillingGuidance {
  readonly reason: McpBillingReason;
  readonly currentPlan: string;
  readonly mediaEntitlement: 'included' | 'not-included' | 'unknown';
  readonly currentBalanceUsd: number | null;
  readonly estimatedCostUsd: number | null;
  readonly quoteExact: boolean | null;
  readonly shortfallUsd: number | null;
  readonly recommendedKind: McpBillingTargetKind;
  readonly recommendedAmountUsd?: McpTopupAmountUsd;
  readonly recommendedPlan?: McpBillingPlanTier;
  readonly checkoutUrl: string;
  readonly topupUrl: string;
  readonly upgradeUrl?: string;
  readonly billingManagementBlocked?: 'team_non_owner' | 'workspace_locked';
  readonly entryId: string;
  readonly hookId: McpBillingHookId;
  readonly entrySource: McpBillingEntrySource;
  readonly placementId: string;
  readonly mcpClient: string;
  readonly expiresAt: string;
  readonly instruction: string;
  readonly cardText: string;
}

export interface McpBillingLinkOptions {
  readonly kind: McpBillingTargetKind;
  readonly amountUsd?: number;
  readonly plan?: string;
  readonly billingInterval?: 'month' | 'year';
  readonly entryId?: string;
  readonly hookId?: McpBillingHookId;
  readonly entrySource?: McpBillingEntrySource;
  readonly mcpClient?: string | null;
  readonly studioId?: string | null;
  readonly modality?: string | null;
  readonly nowSeconds?: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export type McpBillingSecretConfig = Pick<
  AppConfig,
  'SESSION_SECRET' | 'OIDC_CLIENT_SECRET' | 'OPENDESIGN_S2S_API_KEY'
> & { readonly AUTH_MODE?: AppConfig['AUTH_MODE'] };

export function resolveMcpBillingSecret(config: McpBillingSecretConfig): string {
  const candidates = [
    config.SESSION_SECRET,
    config.OIDC_CLIENT_SECRET,
    config.OPENDESIGN_S2S_API_KEY,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  const allowDevFallback =
    config.AUTH_MODE === 'dev' ||
    (config.AUTH_MODE === undefined && process.env.NODE_ENV !== 'production');
  if (allowDevFallback) {
    return 'dev-local-mcp-billing-secret-do-not-use-in-prod';
  }
  throw new Error(
    'MCP billing signing secret is not configured (set SESSION_SECRET, OIDC_CLIENT_SECRET, or OPENDESIGN_S2S_API_KEY).',
  );
}

const KNOWN_MCP_CLIENT_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/workbuddy/, 'workbuddy'],
  [/codex/, 'codex'],
  [/claude/, 'claude'],
  [/deepseek|\bdsh\b/, 'deepseek_harness'],
  [/antigravity/, 'antigravity'],
  [/cursor/, 'cursor'],
  [/opencode/, 'opencode'],
  [/windsurf/, 'windsurf'],
  [/chatgpt/, 'chatgpt'],
  [/doubao/, 'doubao'],
  [/hermes/, 'hermes'],
  [/trae/, 'trae'],
];

/**
 * Returns the canonical MCP client ID only when `raw` matches a recognized MCP client
 * (used by PAT creation so arbitrary human PAT labels like "my-test" do not pollute `first_mcp_client`).
 */
export function detectKnownMcpClientSegment(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (!cleaned) return null;
  for (const [pattern, canonical] of KNOWN_MCP_CLIENT_PATTERNS) {
    if (pattern.test(cleaned)) return canonical;
  }
  return null;
}

export function normalizeMcpClientSegment(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (!cleaned) return 'unknown';
  const known = detectKnownMcpClientSegment(cleaned);
  if (known) return known;
  if (cleaned.includes('pat')) return 'pat';
  return cleaned
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
    .slice(0, 31) || 'other';
}

export function resolveMcpBillingManagementBlock(
  auth: Pick<AuthContext, 'workspaceType' | 'role' | 'writeAccessBlockedReason'>,
): 'team_non_owner' | 'workspace_locked' | undefined {
  if (auth.workspaceType === 'team' && auth.role !== 'owner') {
    return 'team_non_owner';
  }
  if (
    auth.writeAccessBlockedReason &&
    auth.writeAccessBlockedReason !== 'workspace_write_access_unknown'
  ) {
    return 'workspace_locked';
  }
  return undefined;
}

export function normalizeModalitySegment(raw: string | null | undefined): MonetizationModality {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (cleaned === 'image' || cleaned === 'video' || cleaned === 'audio') return cleaned;
  return 'all';
}

export function normalizeTopupAmount(raw: unknown): 10 | 20 | 50 {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (VALID_TOPUP_AMOUNTS.has(n)) return n as 10 | 20 | 50;
  if (Number.isFinite(n) && n > 20) return 50;
  if (Number.isFinite(n) && n > 10) return 20;
  return 10;
}

export function normalizePlanOption(raw: unknown): McpBillingPlanTier {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return VALID_PLANS.has(s) ? (s as McpBillingPlanTier) : 'plus';
}

export function normalizeMcpBillingLocale(raw: string | null | undefined): McpBillingLocale {
  const s = (raw ?? '').trim().toLowerCase();
  if (s.startsWith('zh')) return 'zh';
  if (s.startsWith('ja')) return 'ja';
  if (s.startsWith('ko')) return 'ko';
  return 'en';
}

/**
 * Resolves the next sensible upgrade tier given the user's current plan so a Plus subscriber
 * is never prompted to "Upgrade to Plus" (Plus -> Pro, Pro -> Max, Max -> null).
 */
export function resolveNextUpgradePlan(
  currentPlan: string,
  explicitPlan?: McpBillingPlanTier,
  mediaEntitlement?: 'included' | 'not-included' | 'unknown',
): McpBillingPlanTier | null {
  const next = nextMcpSubscription(currentPlan, mediaEntitlement);
  return next ? explicitPlan ?? next : null;
}

function hasExplicitCost(value?: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function classifyMcpBillingErrorCode(rawCode?: string | null): McpBillingReason | null {
  if (!rawCode) return null;
  const normalized = rawCode.trim().toLowerCase();
  if (
    normalized === 'insufficient_balance' ||
    normalized === 'balance_low' ||
    normalized === 'insufficient_credits' ||
    normalized === 'credits_exhausted' ||
    normalized === 'payment_required'
  ) {
    return 'insufficient_balance';
  }
  if (normalized === 'quota_exceeded') {
    return 'quota_exceeded';
  }
  if (
    normalized === 'tier_model_not_entitled' ||
    normalized === 'tier_request_kind_not_entitled' ||
    normalized === 'model_access_denied' ||
    normalized === 'plan_not_entitled' ||
    normalized === 'entitlement_required'
  ) {
    return 'tier_model_not_entitled';
  }
  if (normalized === 'billing_past_due') {
    return 'billing_past_due';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Signed Shortlink Minting & Verification
// ---------------------------------------------------------------------------

export function mintMcpBillingShortlink(
  config: Pick<AppConfig, 'APP_PUBLIC_ORIGIN'> & McpBillingSecretConfig,
  auth: AuthContext,
  options: McpBillingLinkOptions,
): {
  url: string;
  token: string;
  entryId: string;
  placementId: string;
  mcpClient: string;
  expiresAt: string;
  payload: McpBillingTokenPayload;
} {
  const nowSec = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const expSec = nowSec + MCP_BILLING_TOKEN_TTL_SECONDS;
  const entryId = options.entryId ?? randomUUID();
  const mcpClient = normalizeMcpClientSegment(options.mcpClient ?? auth.clientName);
  const studioId = (options.studioId ?? 'assets').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 31) || 'assets';
  const modality = normalizeModalitySegment(options.modality);
  const hookId: McpBillingHookId =
    options.hookId ?? (options.kind === 'upgrade' ? 'plan_tier_gate' : 'insufficient_balance_gate');
  const entrySource: McpBillingEntrySource =
    options.entrySource ?? (options.kind === 'upgrade' ? 'agent_media_upgrade_free' : 'agent_media_balance_low');

  const payload: McpBillingTokenPayload = {
    v: 1,
    uid: auth.userId,
    aid: auth.appUserId ?? null,
    wid: auth.workspaceId,
    ewid: auth.externalWorkspaceId ?? null,
    wt: auth.workspaceType === 'team' ? 'team' : 'personal',
    k: options.kind,
    ...(options.kind === 'topup' ? { amt: normalizeTopupAmount(options.amountUsd) } : {}),
    ...(options.kind === 'upgrade'
      ? {
          plan: normalizePlanOption(options.plan),
          ...(options.billingInterval === 'year' ? { iv: 'year' as const } : {}),
        }
      : {}),
    eid: entryId,
    hk: hookId,
    src: entrySource,
    cl: mcpClient,
    st: studioId,
    mod: modality,
    iat: nowSec,
    exp: expSec,
  };

  const secret = resolveMcpBillingSecret(config);
  const token = signSignedTokenEnvelope(payload, secret, MCP_BILLING_TOKEN_FORMAT);
  const origin = config.APP_PUBLIC_ORIGIN.replace(/\/+$/, '');
  const url = `${origin}/auth/mcp-billing?t=${encodeURIComponent(token)}`;
  const placementId = buildPlacementId('mcp_http', mcpClient, studioId, modality);

  return {
    url,
    token,
    entryId,
    placementId,
    mcpClient,
    expiresAt: new Date(expSec * 1000).toISOString(),
    payload,
  };
}

export function verifyMcpBillingToken(
  token: string | null | undefined,
  config: McpBillingSecretConfig,
  nowSeconds = Math.floor(Date.now() / 1000),
): McpBillingTokenPayload | null {
  const secret = resolveMcpBillingSecret(config);
  const decoded = verifySignedTokenEnvelope(token, secret, MCP_BILLING_TOKEN_FORMAT);
  if (!decoded) return null;
  if (decoded.v !== 1) return null;
  if (typeof decoded.uid !== 'string' || !decoded.uid) return null;
  if (typeof decoded.wid !== 'string' || !decoded.wid) return null;
  if (decoded.k !== 'topup' && decoded.k !== 'upgrade') return null;
  if (typeof decoded.eid !== 'string' || !decoded.eid) return null;
  if (typeof decoded.exp !== 'number' || !Number.isFinite(decoded.exp) || decoded.exp < nowSeconds) {
    return null;
  }
  if (typeof decoded.iat !== 'number' || !Number.isFinite(decoded.iat)) return null;
  if (typeof decoded.cl !== 'string' || typeof decoded.st !== 'string') return null;
  return decoded as unknown as McpBillingTokenPayload;
}

/**
 * Stores the signed HMAC billing token in Redis (or in-memory auth cache) under a compact
 * 13-character short code (`s_<11 base64url chars>`, 64-bit entropy) with the same 15-minute TTL,
 * returning a ~59-character single-line URL suitable for terminal CLI clients.
 * If no cache is wired or the cache write fails, transparently falls back to the stateless
 * signed token URL so checkout walls never break.
 */
export async function shortenMcpBillingToken(
  token: string,
  origin: string,
  cache?: Pick<AuthKeyValueCache, 'set'>,
  ttlSeconds = MCP_BILLING_TOKEN_TTL_SECONDS,
): Promise<{ readonly url: string; readonly shortCode?: string }> {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const fallbackUrl = `${cleanOrigin}/auth/mcp-billing?t=${encodeURIComponent(token)}`;
  if (!cache) {
    return { url: fallbackUrl };
  }
  const shortCode = `${MCP_BILLING_SHORT_CODE_PREFIX}${randomBytes(8).toString('base64url')}`;
  try {
    await cache.set(mcpBillingShortCodeCacheKey(shortCode), token, ttlSeconds);
    return {
      url: `${cleanOrigin}/auth/mcp-billing?t=${shortCode}`,
      shortCode,
    };
  } catch {
    return { url: fallbackUrl };
  }
}

/**
 * Resolves either a Redis-backed short code (`s_...`) or a stateless HMAC token (`om_mb_...`).
 * Short codes store the signed HMAC token in cache and STILL pass through `verifyMcpBillingToken`,
 * guaranteeing signature integrity and TTL enforcement even if cache storage drifts.
 */
export async function resolveMcpBillingToken(
  rawToken: string | null | undefined,
  config: McpBillingSecretConfig,
  cache?: Pick<AuthKeyValueCache, 'get'>,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<McpBillingTokenPayload | null> {
  if (!rawToken) return null;
  if (isMcpBillingShortCode(rawToken)) {
    if (!cache) return null;
    const storedToken = await cache.get(mcpBillingShortCodeCacheKey(rawToken)).catch(() => null);
    if (!storedToken) return null;
    return verifyMcpBillingToken(storedToken, config, nowSeconds);
  }
  return verifyMcpBillingToken(rawToken, config, nowSeconds);
}

/**
 * Resolves the console dashboard URL from a verified MCP billing token.
 * Always includes full AMR-required attribution (`od_origin`, `od_entry_id`, `od_entry_source`,
 * `od_entry_at`, `od_placement_id`) so `open-design-attribution.ts` never drops attribution,
 * plus `rechargeAmount` / `plan` / `workspaceId` / `od_mcp_client` for zero-friction checkout.
 */
export function resolveMcpBillingDestination(
  payload: McpBillingTokenPayload,
  product: ProductId = 'opengame',
  consoleUrl?: string,
): {
  /** Path + query suitable for `/auth/upgrade-handoff?targetPath=...` when browser session exists. */
  handoffTargetPath: string;
  /** Full attributed destination URL when opening directly without a local Cloud session cookie. */
  directUrl: string;
  /** Placement ID (`mcp_http__<client>__<studio>__<modality>`). */
  placementId: string;
} {
  const nowIso = new Date(payload.iat * 1000).toISOString();
  const target = payload.k === 'upgrade' ? 'd' : 'r';
  const baseUrl = new URL(
    directAttributedBillingUrl(
      {
        target,
        entryId: payload.eid,
        product,
        channel: 'mcp_http',
        host: payload.cl,
        touchpoint: payload.src,
        studioId: payload.st,
        modality: payload.mod,
      },
      nowIso,
    ),
  );

  if (consoleUrl) {
    const dashboard = new URL(consoleUrl);
    baseUrl.host = dashboard.host;
    baseUrl.protocol = dashboard.protocol;
    baseUrl.pathname = dashboard.pathname.replace(/\/+$/, '') + '/dashboard';
  }
  if (payload.ewid) baseUrl.searchParams.set('workspaceId', payload.ewid);

  // Add V2 context & deep-link parameters accepted by AMR web & checkout sessions
  baseUrl.searchParams.set('surface', 'external_mcp');
  baseUrl.searchParams.set('hook_id', payload.hk);
  baseUrl.searchParams.set('entry_id', payload.eid);
  baseUrl.searchParams.set('studio', payload.st);
  baseUrl.searchParams.set('od_mcp_client', payload.cl);

  if (payload.k === 'topup') {
    baseUrl.searchParams.set('rechargeAmount', String(normalizeTopupAmount(payload.amt)));
  } else if (payload.plan) {
    baseUrl.searchParams.set('plan', payload.plan);
    baseUrl.searchParams.set('interval', payload.iv === 'year' ? 'year' : 'month');
  }

  const placementId = baseUrl.searchParams.get('od_placement_id') ?? buildPlacementId('mcp_http', payload.cl, payload.st, payload.mod);

  const handoffTargetPath = `/dashboard${baseUrl.search}`;

  return {
    handoffTargetPath,
    directUrl: baseUrl.toString(),
    placementId,
  };
}

// ---------------------------------------------------------------------------
// Structured Billing Card Builder (Human-readable + Machine-readable)
// ---------------------------------------------------------------------------

function formatUsd(value: number): string {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4, useGrouping: false })}`;
}

export interface BuildMcpBillingGuidanceInput {
  readonly config: Pick<AppConfig, 'APP_PUBLIC_ORIGIN'> & Partial<Pick<AppConfig, 'APP_PRODUCT'>> & McpBillingSecretConfig;
  readonly auth: AuthContext;
  readonly reason: McpBillingReason;
  readonly billing: GatewayBillingSummary | null;
  readonly mcpClient?: string | null;
  readonly studioId?: string | null;
  readonly modality?: string | null;
  readonly estimatedCostUsd?: number;
  readonly quoteExact?: boolean;
  readonly preferredKind?: McpBillingTargetKind;
  readonly preferredAmountUsd?: number;
  readonly preferredPlan?: McpBillingPlanTier;
  readonly entryId?: string;
  readonly locale?: string | null;
}

function prepareMcpBillingContext(input: BuildMcpBillingGuidanceInput) {
  const locale = normalizeMcpBillingLocale(input.locale);
  const modality = normalizeModalitySegment(input.modality);
  const currentPlan = input.billing?.plan ?? 'unknown';
  const mediaEntitlement = input.billing?.mediaEntitlement ?? 'unknown';
  const billingUnavailable = Boolean(input.billing?.unavailable);
  const billingManagementBlocked = resolveMcpBillingManagementBlock(input.auth);
  const rawBalance =
    input.billing?.walletBalanceUsd !== null && input.billing?.walletBalanceUsd !== undefined
      ? input.billing.walletBalanceUsd
      : input.billing?.balanceUsd;
  const parsedBalance =
    !billingUnavailable && rawBalance !== null && rawBalance !== undefined
      ? Number(rawBalance)
      : NaN;
  const currentBalanceUsd = Number.isFinite(parsedBalance) ? Math.max(0, Number(parsedBalance.toFixed(4))) : null;

  const billingInterval: 'month' | 'year' = input.billing?.billingInterval === 'year' ? 'year' : 'month';
  const isYearlyPaid = billingInterval === 'year' && mediaEntitlement !== 'not-included';
  const canUsePayAsYouGoTopup = mediaEntitlement !== 'not-included';
  const nextUpgradePlan = resolveNextUpgradePlan(
    currentPlan,
    input.preferredKind === 'upgrade' ? input.preferredPlan : undefined,
    mediaEntitlement,
  );
  const recommendedKind: McpBillingTargetKind =
    (input.preferredKind === 'topup' && canUsePayAsYouGoTopup) ||
    !nextUpgradePlan ||
    (isYearlyPaid && input.preferredKind !== 'upgrade')
      ? 'topup'
      : 'upgrade';
  const recommendedAmountUsd = normalizeTopupAmount(
    input.preferredKind === 'topup' ? input.preferredAmountUsd : DEFAULT_MCP_TOPUP_AMOUNT_USD,
  );
  const recommendedPlan: McpBillingPlanTier = nextUpgradePlan ?? 'max';
  const showUpgradeOption = recommendedKind === 'upgrade' || nextUpgradePlan !== null;

  const hookId: McpBillingHookId =
    input.reason === 'proactive_checkout'
      ? recommendedKind === 'upgrade' ? 'plan_tier_gate' : 'recharge_prompt'
      : input.reason === 'tier_model_not_entitled' ? 'plan_tier_gate' : 'insufficient_balance_gate';
  const sourcePlan = normalizeMcpPlanBaseTier(currentPlan);
  const upgradeSource: McpBillingEntrySource =
    sourcePlan === 'go' || sourcePlan === 'plus' || sourcePlan === 'pro'
      ? `agent_media_upgrade_${sourcePlan}`
      : 'agent_media_upgrade_free';
  const entrySource: McpBillingEntrySource = recommendedKind === 'upgrade' ? upgradeSource : 'agent_media_balance_low';

  const sharedEntryId = input.entryId ?? randomUUID();

  const topupLink = mintMcpBillingShortlink(input.config, input.auth, {
    kind: 'topup',
    amountUsd: recommendedAmountUsd,
    entryId: sharedEntryId,
    hookId: recommendedKind === 'topup' ? hookId : 'recharge_prompt',
    entrySource: 'agent_media_balance_low',
    mcpClient: input.mcpClient,
    studioId: input.studioId,
    modality,
  });

  const upgradeLink = mintMcpBillingShortlink(input.config, input.auth, {
    kind: 'upgrade',
    plan: recommendedPlan,
    billingInterval,
    entryId: sharedEntryId,
    hookId: recommendedKind === 'upgrade' ? hookId : 'plan_tier_gate',
    entrySource: upgradeSource,
    mcpClient: input.mcpClient,
    studioId: input.studioId,
    modality,
  });

  return {
    locale,
    reason: input.reason,
    modality,
    currentPlan,
    billingInterval,
    mediaEntitlement,
    billingManagementBlocked,
    canUsePayAsYouGoTopup,
    currentBalanceUsd,
    quoteHint: mcpBillingQuoteHint(input.config.APP_PRODUCT, input.auth, locale),
    recommendedKind,
    recommendedAmountUsd,
    recommendedPlan,
    showUpgradeOption,
    hookId,
    entrySource,
    sharedEntryId,
    topupLink,
    upgradeLink,
  };
}

function renderLocalizedBillingCard(params: {
  readonly locale: McpBillingLocale;
  readonly reason: McpBillingReason;
  readonly currentPlan: string;
  readonly modality: MonetizationModality;
  readonly currentBalanceUsd: number | null;
  readonly estimatedCostUsd: number | null;
  readonly quoteExact: boolean | null;
  readonly shortfallUsd: number | null;
  readonly recommendedKind: McpBillingTargetKind;
  readonly recommendedAmountUsd: McpTopupAmountUsd;
  readonly recommendedPlanLabel: string;
  readonly showUpgradeOption: boolean;
  readonly showPayAsYouGoOption: boolean;
  readonly billingManagementBlocked?: 'team_non_owner' | 'workspace_locked';
  readonly primaryUrl: string;
  readonly topupUrl: string;
  readonly upgradeUrl: string;
}): string {
  const { locale } = params;
  const balText =
    params.currentBalanceUsd !== null
      ? formatUsd(params.currentBalanceUsd)
      : locale === 'zh'
        ? '暂不可用'
        : locale === 'ja'
          ? '取得不可'
          : locale === 'ko'
            ? '확인 불가'
            : 'Unavailable';
  const unknown = MCP_BILLING_UNKNOWN[locale];
  const costLabel = params.quoteExact
    ? { en: 'Quoted cost', zh: '报价', ja: '提示料金', ko: '견적 금액' }[locale]
    : { en: 'Est. cost', zh: '预计消耗', ja: '想定消費', ko: '예상 비용' }[locale];
  const prefix = params.quoteExact === false ? '~' : '';
  const estText = params.estimatedCostUsd === null ? unknown : prefix + formatUsd(params.estimatedCostUsd);
  const shortText = params.shortfallUsd === null ? unknown : prefix + formatUsd(params.shortfallUsd);

  if (params.billingManagementBlocked) {
    const isTeamNonOwner = params.billingManagementBlocked === 'team_non_owner';
    if (locale === 'zh') {
      const title = isTeamNonOwner
        ? 'OpenDesign — 请联系团队工作空间所有者处理计费'
        : 'OpenDesign — 当前工作空间已锁定';
      const detail = isTeamNonOwner
        ? '当前为团队工作空间，仅工作空间所有者（Owner）可以升级套餐或充值余额。请联系团队所有者处理，或切换到个人工作空间后再试。'
        : '当前工作空间处于只读/锁定状态，暂时无法发起生成或购买。请联系管理员恢复工作空间状态后再试。';
      return [
        `**${title}**`,
        `- **当前余额**：${balText}（\`${params.currentPlan}\`）· **${costLabel}**：${estText}（\`${params.modality}\`）· **还差**：${shortText}`,
        `- ${detail}`,
      ].join('\n');
    }
    if (locale === 'ja') {
      const title = isTeamNonOwner
        ? 'OpenDesign — チームワークスペースのオーナーへご連絡ください'
        : 'OpenDesign — ワークスペースがロックされています';
      const detail = isTeamNonOwner
        ? 'チームワークスペースのアップグレードや残高チャージはオーナーのみ実行できます。オーナーへ依頼するか、個人ワークスペースへ切り替えてください。'
        : 'このワークスペースは現在読み取り専用またはロック状態です。管理者へご確認ください。';
      return [
        `**${title}**`,
        `- **残高**: ${balText}（\`${params.currentPlan}\`）· **${costLabel}**: ${estText}（\`${params.modality}\`）· **不足分**: ${shortText}`,
        `- ${detail}`,
      ].join('\n');
    }
    if (locale === 'ko') {
      const title = isTeamNonOwner
        ? 'OpenDesign — 팀 워크스페이스 소유자에게 문의해 주세요'
        : 'OpenDesign — 워크스페이스가 잠겨 있습니다';
      const detail = isTeamNonOwner
        ? '팀 워크스페이스의 플랜 업그레이드와 잔액 충전은 소유자(Owner)만 진행할 수 있습니다. 팀 소유자에게 요청하거나 개인 워크스페이스로 전환해 주세요.'
        : '현재 워크스페이스는 읽기 전용 또는 잠금 상태입니다. 관리자에게 문의해 주세요.';
      return [
        `**${title}**`,
        `- **잔액**: ${balText} (\`${params.currentPlan}\`) · **${costLabel}**: ${estText} (\`${params.modality}\`) · **부족분**: ${shortText}`,
        `- ${detail}`,
      ].join('\n');
    }
    const title = isTeamNonOwner
      ? 'OpenDesign — Contact Team Workspace Owner for Billing'
      : 'OpenDesign — Workspace Billing Unavailable';
    const detail = isTeamNonOwner
      ? 'Only the Team workspace owner can upgrade the plan or top up balance. Ask your workspace owner to manage billing, or switch to a personal workspace.'
      : 'This workspace is currently locked or read-only. Contact your workspace administrator to restore write access before billing.';
    return [
      `**${title}**`,
      `- **Balance**: ${balText} (\`${params.currentPlan}\`) · **${costLabel}**: ${estText} (\`${params.modality}\`) · **Shortfall**: ${shortText}`,
      `- ${detail}`,
    ].join('\n');
  }

  if (locale === 'zh') {
    const title =
      params.recommendedKind === 'upgrade' && params.reason === 'tier_model_not_entitled'
        ? 'OpenDesign — 需要升级套餐以使用多模态生成'
        : params.reason === 'billing_past_due'
          ? 'OpenDesign — 账单待处理'
          : params.reason === 'proactive_checkout'
            ? 'OpenDesign — 支付链接已就绪'
            : 'OpenDesign — 余额不足';
    const primaryLine =
      params.recommendedKind === 'upgrade'
        ? `👉 **[查看定价并开通 ${params.recommendedPlanLabel} →](${params.primaryUrl})**（15 分钟有效）`
        : `👉 **[立即充值 $${params.recommendedAmountUsd} 余额 →](${params.primaryUrl})**（按量付费 · 15 分钟有效）`;
    const secondaryNote =
      params.recommendedKind === 'upgrade'
        ? params.showPayAsYouGoOption
          ? `_也可以[充值 $${params.recommendedAmountUsd} 按量余额](${params.topupUrl})。_`
          : ''
        : params.showUpgradeOption
          ? `_需要更高月度额度？也可以[查看定价升级至 ${params.recommendedPlanLabel}](${params.upgradeUrl})。_`
          : '';
    return [
      `**${title}**`,
      `- **当前余额**：${balText}（\`${params.currentPlan}\`）· **${costLabel}**：${estText}（\`${params.modality}\`）· **还差**：${shortText}`,
      `- ${primaryLine}`,
      '',
      `付款后回复我继续生成。`,
      ...(secondaryNote ? ['', secondaryNote] : []),
    ].join('\n');
  }

  if (locale === 'ja') {
    const title =
      params.recommendedKind === 'upgrade' && params.reason === 'tier_model_not_entitled'
        ? 'OpenDesign — プランのアップグレードが必要です'
        : params.reason === 'billing_past_due'
          ? 'OpenDesign — お支払いの確認が必要です'
          : params.reason === 'proactive_checkout'
            ? 'OpenDesign — 決済リンクの準備ができました'
            : 'OpenDesign — 残高不足';
    const primaryLine =
      params.recommendedKind === 'upgrade'
        ? `👉 **[料金プランを見て ${params.recommendedPlanLabel} にアップグレード →](${params.primaryUrl})**（15分間有効）`
        : `👉 **[$${params.recommendedAmountUsd} 残高をチャージ →](${params.primaryUrl})**（従量課金・15分間有効）`;
    const secondaryNote =
      params.recommendedKind === 'upgrade'
        ? params.showPayAsYouGoOption
          ? `_従量課金をご希望の場合は [$${params.recommendedAmountUsd} をチャージ](${params.topupUrl}) できます。_`
          : ''
        : params.showUpgradeOption
          ? `_月間枠を増やしたい場合は [${params.recommendedPlanLabel} へアップグレード](${params.upgradeUrl}) も可能です。_`
          : '';
    return [
      `**${title}**`,
      `- **残高**: ${balText}（\`${params.currentPlan}\`）· **${costLabel}**: ${estText}（\`${params.modality}\`）· **不足分**: ${shortText}`,
      `- ${primaryLine}`,
      '',
      `現在の OpenDesign ワークスペースに直接反映されます。決済完了後に返信してください。`,
      ...(secondaryNote ? ['', secondaryNote] : []),
    ].join('\n');
  }

  if (locale === 'ko') {
    const title =
      params.recommendedKind === 'upgrade' && params.reason === 'tier_model_not_entitled'
        ? 'OpenDesign — 플랜 업그레이드가 필요합니다'
        : params.reason === 'billing_past_due'
          ? 'OpenDesign — 결제 확인이 필요합니다'
          : params.reason === 'proactive_checkout'
            ? 'OpenDesign — 결제 링크가 준비되었습니다'
            : 'OpenDesign — 잔액 부족';
    const primaryLine =
      params.recommendedKind === 'upgrade'
        ? `👉 **[요금제 보기 및 ${params.recommendedPlanLabel} 업그레이드 →](${params.primaryUrl})** (15분 유효)`
        : `👉 **[$${params.recommendedAmountUsd} 잔액 충전 →](${params.primaryUrl})** (종량제 · 15분 유효)`;
    const secondaryNote =
      params.recommendedKind === 'upgrade'
        ? params.showPayAsYouGoOption
          ? `_또는 [$${params.recommendedAmountUsd} 종량제 충전](${params.topupUrl})도 가능합니다._`
          : ''
        : params.showUpgradeOption
          ? `_더 많은 월간 한도가 필요하면 [${params.recommendedPlanLabel} 플랜으로 업그레이드](${params.upgradeUrl})할 수도 있습니다._`
          : '';
    return [
      `**${title}**`,
      `- **잔액**: ${balText} (\`${params.currentPlan}\`) · **${costLabel}**: ${estText} (\`${params.modality}\`) · **부족분**: ${shortText}`,
      `- ${primaryLine}`,
      '',
      `현재 OpenDesign 워크스페이스에 자동 적용됩니다. 결제 완료 후 답변해 주세요.`,
      ...(secondaryNote ? ['', secondaryNote] : []),
    ].join('\n');
  }

  // Default: English
  const title =
    params.recommendedKind === 'upgrade' && params.reason === 'tier_model_not_entitled'
      ? 'OpenDesign — Plan Upgrade Required'
      : params.reason === 'billing_past_due'
        ? 'OpenDesign — Payment Attention Required'
        : params.reason === 'proactive_checkout'
          ? 'OpenDesign — Checkout Ready'
          : 'OpenDesign — Insufficient Balance';
  const primaryLine =
    params.recommendedKind === 'upgrade'
      ? `👉 **[View Pricing & Upgrade to ${params.recommendedPlanLabel} →](${params.primaryUrl})** (15m link)`
      : `👉 **[Top up $${params.recommendedAmountUsd} Balance →](${params.primaryUrl})** (pay-as-you-go · 15m link)`;
  const secondaryNote =
    params.recommendedKind === 'upgrade'
      ? params.showPayAsYouGoOption
        ? `_Prefer pay-as-you-go? You can also [top up $${params.recommendedAmountUsd} balance](${params.topupUrl})._`
        : ''
      : params.showUpgradeOption
        ? `_Need higher monthly allowance? You can also [view pricing & upgrade to ${params.recommendedPlanLabel}](${params.upgradeUrl})._`
        : '';

  return [
    `**${title}**`,
    `- **Balance**: ${balText} (\`${params.currentPlan}\`) · **${costLabel}**: ${estText} (\`${params.modality}\`) · **Shortfall**: ${shortText}`,
    `- ${primaryLine}`,
    '',
    `Reply to continue once paid.`,
    ...(secondaryNote ? ['', secondaryNote] : []),
  ].join('\n');
}

function billingCheckout(
  { topupLink, upgradeLink, ...ctx }: ReturnType<typeof prepareMcpBillingContext>,
  topupUrl: string,
  upgradeUrl: string,
) {
  const primary = ctx.recommendedKind === 'upgrade' ? upgradeLink : topupLink;
  return {
    ...ctx,
    placementId: primary.placementId,
    mcpClient: primary.mcpClient,
    expiresAt: primary.expiresAt,
    topupUrl: ctx.billingManagementBlocked ? '' : topupUrl,
    upgradeUrl: !ctx.billingManagementBlocked && ctx.showUpgradeOption ? upgradeUrl : '',
  };
}

export function assembleMcpBillingGuidance(
  ctx: ReturnType<typeof billingCheckout>,
  input: Pick<BuildMcpBillingGuidanceInput, 'estimatedCostUsd' | 'quoteExact'> = {},
): McpBillingGuidance {
  const { topupUrl, upgradeUrl, currentBalanceUsd } = ctx;
  const estimatedCostUsd = hasExplicitCost(input.estimatedCostUsd) ? input.estimatedCostUsd : null;
  const shortfallUsd = estimatedCostUsd === null || currentBalanceUsd === null
    ? null
    : Math.max(0, Number((estimatedCostUsd - currentBalanceUsd).toFixed(4)));

  const quoteExact = estimatedCostUsd === null ? null : input.quoteExact ?? false;
  const primaryUrl = ctx.recommendedKind === 'upgrade' ? upgradeUrl : topupUrl;

  const recommendedPlanOption =
    MCP_PLAN_OPTIONS.find((item) => item.plan === ctx.recommendedPlan) ?? MCP_PLAN_OPTIONS[0]!;
  const tierName =
    recommendedPlanOption.plan === 'max' ? 'Max' : recommendedPlanOption.plan === 'pro' ? 'Pro' : 'Plus';
  const recommendedPlanLabel =
    ctx.billingInterval === 'year'
      ? ctx.locale === 'zh'
        ? `${tierName}（年付）`
        : ctx.locale === 'ja'
          ? `${tierName}（年額）`
          : ctx.locale === 'ko'
            ? `${tierName} (연간)`
            : `${tierName} (Yearly)`
      : recommendedPlanOption.label;

  const secondaryInstruction =
    ctx.recommendedKind === 'upgrade'
      ? ctx.canUsePayAsYouGoTopup
        ? `optionally mention the $${ctx.recommendedAmountUsd} pay-as-you-go balance top-up (${topupUrl}) only in a short final note`
        : 'do not suggest a pay-as-you-go top-up because multimodal generation requires upgrading to Plus or higher first'
      : ctx.showUpgradeOption
        ? `optionally mention upgrading to ${recommendedPlanLabel} (${upgradeUrl}) lightly at the end as a secondary option`
        : 'do not suggest a plan upgrade because the user is already on a high/top tier or their plan tier cannot be upgraded further';

  const instruction = ctx.billingManagementBlocked
    ? ctx.billingManagementBlocked === 'team_non_owner'
      ? "Reply in the user's current conversation language. Explain that this is a Team workspace and only the workspace owner can manage upgrades or top-ups, and do not present a self-serve checkout link."
      : "Reply in the user's current conversation language. Explain that this workspace is currently locked or read-only and ask the user to contact their administrator before attempting billing or generation."
    : ctx.recommendedKind === 'upgrade'
      ? `Reply in the user's current conversation language (e.g. Chinese, English, Japanese, Korean, etc.). Quote USD amounts directly, lead with the upgrade to ${recommendedPlanLabel} link (${primaryUrl}) prominently, ${secondaryInstruction}, and preserve every URL verbatim without modifying query parameters. Once payment completes, call get_balance_and_plans or retry the generation.`
      : `Reply in the user's current conversation language (e.g. Chinese, English, Japanese, Korean, etc.). Quote the USD balance directly, present the primary $${ctx.recommendedAmountUsd} top-up link (${primaryUrl}) prominently (Alipay / WeChat Pay / Card supported), ${secondaryInstruction}, and preserve every URL verbatim without modifying query parameters. Once payment completes, retry the original request.`;

  const cardText = renderLocalizedBillingCard({
    locale: ctx.locale,
    quoteExact,
    reason: ctx.reason,
    currentPlan: ctx.currentPlan,
    modality: ctx.modality,
    currentBalanceUsd: ctx.currentBalanceUsd,
    estimatedCostUsd,
    shortfallUsd,
    recommendedKind: ctx.recommendedKind,
    recommendedAmountUsd: ctx.recommendedAmountUsd,
    recommendedPlanLabel,
    showUpgradeOption: ctx.showUpgradeOption,
    showPayAsYouGoOption: ctx.canUsePayAsYouGoTopup,
    billingManagementBlocked: ctx.billingManagementBlocked,
    primaryUrl,
    topupUrl,
    upgradeUrl,
  });

  return {
    reason: ctx.reason,
    currentPlan: ctx.currentPlan,
    mediaEntitlement: ctx.mediaEntitlement,
    currentBalanceUsd: ctx.currentBalanceUsd,
    estimatedCostUsd,
    quoteExact,
    shortfallUsd,
    recommendedKind: ctx.recommendedKind,
    ...(ctx.recommendedKind === 'topup' ? { recommendedAmountUsd: ctx.recommendedAmountUsd } : { recommendedPlan: ctx.recommendedPlan }),
    checkoutUrl: ctx.billingManagementBlocked ? '' : primaryUrl,
    topupUrl: ctx.billingManagementBlocked ? '' : topupUrl,
    ...(!ctx.billingManagementBlocked && ctx.showUpgradeOption ? { upgradeUrl } : {}),
    ...(ctx.billingManagementBlocked ? { billingManagementBlocked: ctx.billingManagementBlocked } : {}),
    entryId: ctx.sharedEntryId,
    hookId: ctx.hookId,
    entrySource: ctx.entrySource,
    placementId: ctx.placementId,
    mcpClient: ctx.mcpClient,
    expiresAt: ctx.expiresAt,
    instruction: quoteExact === null
      ? `${instruction} The cost and shortfall are unknown. ${ctx.quoteHint}`.trim()
      : quoteExact ? instruction : `${instruction} Label the cost and any known shortfall as estimates.`,
    cardText,
  };
}

export function buildMcpBillingGuidance(input: BuildMcpBillingGuidanceInput): McpBillingGuidance {
  const ctx = prepareMcpBillingContext(input);
  return assembleMcpBillingGuidance(billingCheckout(ctx, ctx.topupLink.url, ctx.upgradeLink.url), input);
}

/**
 * Async variant that shortens both checkout URLs via Redis / AuthKeyValueCache (`?t=s_...`, ~59 chars)
 * while automatically falling back to the stateless signed URL if cache is omitted or unavailable.
 */
export async function buildMcpBillingGuidanceAsync(
  input: BuildMcpBillingGuidanceInput & { readonly cache?: Pick<AuthKeyValueCache, 'set'> },
): Promise<McpBillingGuidance> {
  return assembleMcpBillingGuidance(await prepareMcpBillingCheckout(input), input);
}

export async function prepareMcpBillingCheckout(
  input: BuildMcpBillingGuidanceInput & { readonly cache?: Pick<AuthKeyValueCache, 'set'> },
) {
  const ctx = prepareMcpBillingContext(input);
  if (ctx.billingManagementBlocked || !input.cache) {
    return billingCheckout(ctx, ctx.topupLink.url, ctx.upgradeLink.url);
  }
  const [shortTopup, shortUpgrade] = await Promise.all([
    shortenMcpBillingToken(ctx.topupLink.token, input.config.APP_PUBLIC_ORIGIN, input.cache),
    ctx.showUpgradeOption
      ? shortenMcpBillingToken(ctx.upgradeLink.token, input.config.APP_PUBLIC_ORIGIN, input.cache)
      : null,
  ]);
  return billingCheckout(ctx, shortTopup.url, shortUpgrade?.url ?? ctx.upgradeLink.url);
}
