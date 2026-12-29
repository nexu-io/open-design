import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { isTrustedStripeCheckoutUrl } from '../../../packages/opentv-shared/link-billing.ts';
import { type PricingCheckoutMode } from '../../../packages/opentv-shared/prism-pricing.ts';
import { getOpenTvPricingConfig, resetPricingCmsCache } from './pricing-cms.ts';
import { createPendingRechargeStore, type PendingRechargeRecord } from './pending-recharge-store.ts';
import { getRechargeCredentials, resolveAmrProfile, fetchOpenDesignJson } from './providers/opendesign.ts';
import { readRechargeWallet } from './recharge-wallet.ts';
import { mediaType } from './request-guard.ts';
import {
  createRechargeOpTracker,
  deriveDesktopOperationId,
  directRechargeResponseSchema,
  hasTrustedOrigin,
  isTerminalRechargeStatus,
  mapCheckoutLocale,
  readNonNegativeIntField,
  readStringField,
  rechargeHttpError,
  rechargeStatusOperationSchema,
  requireExpectedUserHeaders,
  selectionSchema,
  toPendingOperationSummary,
  UUID_RE,
  type ReconcileOutcome,
} from './recharge-helpers.ts';

export { deriveDesktopOperationId };

const DIRECT_RECHARGE_TIMEOUT_MS = 15_000;
const STATUS_POLL_TIMEOUT_MS = 8_000;
const RECONCILE_TIMEOUT_MS = 5_000;
const RECONCILE_THROTTLE_MS = 30_000;

type AccountReader = (refresh?: boolean) => Promise<{
  signedIn: boolean;
  accountScope?: string;
  workspaceId?: string;
  workspaceConfirmationRequired?: boolean;
  userId?: string;
}>;

type CredentialsReader = (expectedScope: string) => Promise<{
  apiUrl: string;
  token: string;
  userId?: string;
}>;

type CheckoutModeReader = (locale?: string) => Promise<PricingCheckoutMode>;

export interface RechargeRoutesOptions {
  pendingStorePath?: string;
  reconcileThrottleMs?: number;
}

export function rechargeRoutes(
  account: AccountReader,
  credentials: CredentialsReader = getRechargeCredentials,
  readCheckoutMode: CheckoutModeReader = async (locale) => (await getOpenTvPricingConfig({ locale, maxAgeMs: 2_000 })).checkoutMode,
  options?: RechargeRoutesOptions,
) {
  const routes = new Hono();
  const pendingStore = options?.pendingStorePath ? createPendingRechargeStore(options.pendingStorePath) : null;
  const inFlightCreates = new Map<string, number>();
  const beginInFlightCreate = (wsId: string) => {
    inFlightCreates.set(wsId, (inFlightCreates.get(wsId) ?? 0) + 1);
  };
  const endInFlightCreate = (wsId: string) => {
    const next = (inFlightCreates.get(wsId) ?? 1) - 1;
    if (next <= 0) inFlightCreates.delete(wsId);
    else inFlightCreates.set(wsId, next);
  };
  const {
    markRecentlyChecked,
    wasRecentlyChecked,
    clearRecentlyChecked,
    rememberClientOp,
    getRecentClientOp,
    rememberRotatedClientOp,
    getRotatedClientOp,
  } = createRechargeOpTracker(options?.reconcileThrottleMs ?? RECONCILE_THROTTLE_MS);

  routes.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.method !== 'OPTIONS') {
      const fetchSite = c.req.header('Sec-Fetch-Site')?.trim().toLowerCase();
      if (fetchSite === 'cross-site') {
        return c.json({ error: 'cross_origin_forbidden' }, 403);
      }
      const origin = c.req.header('Origin');
      if (origin !== undefined && !hasTrustedOrigin(origin, c.req.header('Host'), c.req.url)) {
        return c.json({ error: 'cross_origin_forbidden' }, 403);
      }
      if (mediaType(c.req.raw) !== 'application/json') {
        return c.json({ error: 'unsupported_media_type' }, 415);
      }
    }
    await next();
  });
  routes.onError((error, c) => {
    const status = 'status' in error ? error.status : 502;
    const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
    switch (status) {
      case 401: case 403: case 409: case 429: case 503: case 504:
        return c.json({ error: code ?? (status === 409 ? 'workspace_changed' : 'wallet_unavailable') }, status);
      default: return c.json({ error: 'wallet_unavailable' }, 502);
    }
  });

  async function readCredentials(scope: string) {
    try {
      return await credentials(scope);
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error
        ? (error as { status?: unknown }).status
        : undefined;
      if (status === 409) {
        throw rechargeHttpError(409, 'account_changed', 'Account changed');
      }
      throw error;
    }
  }

  async function verifyCredentials(scope: string, expectedUserId?: string) {
    const after = await readCredentials(scope);
    if (expectedUserId && after.userId && after.userId !== expectedUserId) {
      throw rechargeHttpError(409, 'account_changed', 'Account changed');
    }
    return after;
  }

  async function resolveSession(scope: string) {
    const validateAccount = (current: Awaited<ReturnType<AccountReader>>) => {
      if (!current.signedIn || !scope) throw rechargeHttpError(401, 'wallet_unavailable', 'Sign in required');
      if (current.workspaceConfirmationRequired || !current.workspaceId) {
        throw rechargeHttpError(409, 'workspace_changed', 'Workspace changed');
      }
      if (current.accountScope !== scope) {
        throw rechargeHttpError(409, 'account_changed', 'Account changed');
      }
      return current.workspaceId;
    };
    const current = await account();
    let workspaceId = validateAccount(current);
    let creds = await readCredentials(scope);
    let userId = creds.userId?.trim() || current.userId?.trim() || undefined;
    if (!userId) {
      const refreshed = await account(true);
      workspaceId = validateAccount(refreshed);
      creds = await readCredentials(scope);
      userId = creds.userId?.trim() || refreshed.userId?.trim() || undefined;
    }
    return { workspaceId, apiUrl: creds.apiUrl, token: creds.token, userId };
  }

  async function reconcilePendingRecharge(
    session: { workspaceId: string; apiUrl: string; token: string; userId?: string },
    opts?: { force?: boolean },
  ): Promise<ReconcileOutcome> {
    if (!pendingStore) return {};
    if ((inFlightCreates.get(session.workspaceId) ?? 0) > 0) return {};
    const trimmedUserId = session.userId?.trim();
    if (!trimmedUserId) return {};
    const pending = await pendingStore.read(session.workspaceId);
    if (!pending) return {};
    if (!opts?.force && wasRecentlyChecked(session.workspaceId, pending.operationId)) {
      return { pendingOperation: toPendingOperationSummary(pending) };
    }
    if (session.apiUrl !== resolveAmrProfile().apiUrl) return {};
    markRecentlyChecked(session.workspaceId, pending.operationId);
    try {
      const signal = AbortSignal.timeout(RECONCILE_TIMEOUT_MS);
      const response = await fetchOpenDesignJson(
        `${session.apiUrl}/api/v1/workspaces/${encodeURIComponent(session.workspaceId)}/billing/desktop-recharges/${encodeURIComponent(pending.operationId)}`,
        session.token,
        { method: 'GET', headers: { 'X-Expected-App-User-Id': trimmedUserId }, signal },
      );
      if (response.status === 404) {
        await pendingStore.clearIfMatches(session.workspaceId, pending.operationId);
        clearRecentlyChecked(session.workspaceId, pending.operationId);
        return {};
      }
      if (!response.ok) {
        return { pendingOperation: toPendingOperationSummary(pending) };
      }
      const rawOperation = response.data && typeof response.data === 'object' && 'operation' in response.data
        ? (response.data as { operation?: unknown }).operation
        : response.data;
      const parsedOp = rechargeStatusOperationSchema.safeParse(rawOperation);
      if (parsedOp.success && parsedOp.data.operationId.toLowerCase() === pending.operationId.toLowerCase()) {
        const entitlementStatus = parsedOp.data.entitlementStatus ?? 'pending';
        if (isTerminalRechargeStatus(parsedOp.data.paymentStatus, entitlementStatus)) {
          await pendingStore.clearIfMatches(session.workspaceId, pending.operationId);
          clearRecentlyChecked(session.workspaceId, pending.operationId);
          if (parsedOp.data.paymentStatus === 'paid' && entitlementStatus === 'applied') {
            return { settledCreditOperationId: pending.operationId };
          }
          return {};
        }
        return {
          pendingOperation: toPendingOperationSummary(pending, {
            paymentStatus: parsedOp.data.paymentStatus,
            entitlementStatus,
          }),
        };
      }
      return { pendingOperation: toPendingOperationSummary(pending) };
    } catch {
      // fail-open: startup pending-recharge reconciliation must never block balance reads.
      return { pendingOperation: toPendingOperationSummary(pending) };
    }
  }

  async function resolve(scope: string, opts?: { reconcilePending?: boolean; forceReconcile?: boolean }) {
    const session = await resolveSession(scope);
    const reconcile = opts?.reconcilePending
      ? await reconcilePendingRecharge(session, { force: opts.forceReconcile })
      : {};
    const wallet = await readRechargeWallet(session.apiUrl, session.token);
    if (wallet.workspaceId !== session.workspaceId) {
      throw rechargeHttpError(409, 'workspace_changed', 'Workspace changed');
    }
    const after = await verifyCredentials(scope, session.userId);
    return { wallet, reconcile, apiUrl: session.apiUrl, token: session.token, userId: after.userId ?? session.userId };
  }

  routes.get('/balance', async c => {
    const reconcileParam = c.req.query('reconcile')?.trim().toLowerCase();
    const forceReconcile = reconcileParam === '1' || reconcileParam === 'true';
    const { wallet, reconcile } = await resolve(c.req.header('X-OpenTV-Account-Scope') ?? '', {
      reconcilePending: true,
      forceReconcile,
    });
    return c.json({
      ...wallet,
      ...(reconcile.pendingOperation ? { pendingOperation: reconcile.pendingOperation } : {}),
      ...(reconcile.settledCreditOperationId ? { settledCreditOperationId: reconcile.settledCreditOperationId } : {}),
    });
  });

  routes.get('/recharge/:operationId', async c => {
    const operationId = c.req.param('operationId');
    if (!UUID_RE.test(operationId)) return c.json({ error: 'invalid_operation_id' }, 400);
    const scope = c.req.header('X-OpenTV-Account-Scope') ?? '';
    const { workspaceId, apiUrl, token, userId } = await resolveSession(scope);
    const activeProfile = resolveAmrProfile();
    if (apiUrl !== activeProfile.apiUrl) return c.json({ error: 'unknown_cloud_origin' }, 503);
    const cloudHeaders = requireExpectedUserHeaders(userId);
    markRecentlyChecked(workspaceId, operationId);
    const signal = AbortSignal.timeout(STATUS_POLL_TIMEOUT_MS);
    const response = await fetchOpenDesignJson(
      `${apiUrl}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/billing/desktop-recharges/${encodeURIComponent(operationId)}`,
      token,
      { method: 'GET', headers: cloudHeaders, signal },
    );
    if (!response.ok) {
      if (response.status === 404) {
        await pendingStore?.clearIfMatches(workspaceId, operationId);
        clearRecentlyChecked(workspaceId, operationId);
        return c.json({ error: 'not_found' }, 404);
      }
      if (response.status === 409) {
        if (readStringField(response.errorData, 'error') === 'account_changed') {
          return c.json({ error: 'account_changed' }, 409);
        }
        return c.json({ error: 'wallet_unavailable' }, 502);
      }
      if (response.networkError) {
        throw Object.assign(new Error('Recharge status unavailable'), { status: signal.aborted ? 504 : 502 });
      }
      throw Object.assign(new Error('Recharge status unavailable'), { status: response.status });
    }
    const rawOperation = response.data && typeof response.data === 'object' && 'operation' in response.data
      ? (response.data as { operation?: unknown }).operation
      : response.data;
    const parsedOp = rechargeStatusOperationSchema.safeParse(rawOperation);
    if (!parsedOp.success || parsedOp.data.operationId.toLowerCase() !== operationId.toLowerCase()) {
      return c.json({ error: 'wallet_unavailable' }, 502);
    }
    await verifyCredentials(scope, userId);
    const entitlementStatus = parsedOp.data.entitlementStatus ?? 'pending';
    if (isTerminalRechargeStatus(parsedOp.data.paymentStatus, entitlementStatus)) {
      await pendingStore?.clearIfMatches(workspaceId, parsedOp.data.operationId);
      clearRecentlyChecked(workspaceId, parsedOp.data.operationId);
    }
    return c.json({
      operationId: parsedOp.data.operationId,
      paymentStatus: parsedOp.data.paymentStatus,
      entitlementStatus,
    });
  });

  routes.post('/recharge', async c => {
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      return c.json({ error: 'invalid_selection' }, 400);
    }
    const parsed = selectionSchema.safeParse(input);
    if (!parsed.success) return c.json({ error: 'invalid_selection' }, 400);
    const scope = c.req.header('X-OpenTV-Account-Scope') ?? '';
    const { wallet, apiUrl, token, userId } = await resolve(scope);
    if (parsed.data.workspaceId !== wallet.workspaceId) return c.json({ error: 'workspace_changed' }, 409);
    if (!wallet.canRecharge) return c.json({ error: 'owner_required' }, 403);
    // Never forward a checkout request across AMR environments or to an untrusted origin.
    const activeProfile = resolveAmrProfile();
    if (apiUrl !== activeProfile.apiUrl) return c.json({ error: 'unknown_cloud_origin' }, 503);

    const createConsoleIntent = async () => {
      const query = new URLSearchParams({
        workspaceId: wallet.workspaceId, billing: 'recharge', rechargeAmount: String(parsed.data.amountUsd),
      });
      const response = await fetchOpenDesignJson(`${apiUrl}/api/v1/auth/intents`, token, {
        intent: { target: '/api-keys?' + query },
      });
      if (!response.ok) throw Object.assign(new Error('Intent unavailable'), { status: response.status });
      const intent = z.object({ intentId: z.string().trim().min(1) }).safeParse(response.data);
      if (!intent.success) return c.json({ error: 'invalid_intent' }, 502);
      await verifyCredentials(scope, userId);
      return c.json({
        mode: 'intent',
        intentId: intent.data.intentId,
        ...(activeProfile.profileName !== 'prod' ? { loginBaseUrl: activeProfile.loginUrl } : {}),
      });
    };

    const checkoutMode = await readCheckoutMode(parsed.data.locale).catch(() => {
      // fail-open: fall back to direct checkout when Pricing CMS config is unavailable.
      return 'direct' as const;
    });
    if (checkoutMode === 'console') {
      return createConsoleIntent();
    }

    const cloudHeaders = requireExpectedUserHeaders(userId);
    const wsSegment = encodeURIComponent(wallet.workspaceId);

    const persistedPending = await pendingStore?.read(wallet.workspaceId) ?? null;
    const requestedBonusCents = parsed.data.expectedBonusCents ?? 0;
    const requestedClientOpId = parsed.data.clientOperationId;
    const rotatedFromRequested = requestedClientOpId
      ? getRotatedClientOp(wallet.workspaceId, requestedClientOpId)
      : undefined;
    const requestedEffectiveId = rotatedFromRequested ?? requestedClientOpId;
    const samePersistedSelection = Boolean(
      persistedPending && (
        (persistedPending.clientOperationId && persistedPending.amountUsd !== undefined)
          ? (persistedPending.amountUsd === parsed.data.amountUsd &&
              (persistedPending.expectedBonusCents ?? 0) === requestedBonusCents)
          : (requestedEffectiveId &&
              (persistedPending.operationId.toLowerCase() === requestedEffectiveId.toLowerCase() ||
                getRecentClientOp(wallet.workspaceId, persistedPending.operationId) ===
                  requestedEffectiveId.toLowerCase()))
      ),
    );
    const persistedClientOp = persistedPending?.clientOperationId;
    const rotatedFromPersisted = persistedClientOp
      ? getRotatedClientOp(wallet.workspaceId, persistedClientOp)
      : undefined;
    const effectiveClientOpId = samePersistedSelection && persistedClientOp
      ? (rotatedFromPersisted ?? persistedClientOp)
      : (requestedEffectiveId ?? randomUUID());
    const prevOpId = persistedPending
      ? (!samePersistedSelection ? persistedPending.operationId : undefined)
      : parsed.data.previousOperationId;

    const buildPreservedPendingRecord = (
      targetOpId: string,
      fallback?: { clientOperationId: string; amountUsd: number; expectedBonusCents: number },
    ): PendingRechargeRecord => {
      const matchingPersisted =
        persistedPending && persistedPending.operationId.toLowerCase() === targetOpId.toLowerCase()
          ? persistedPending
          : null;
      const clientOpId = matchingPersisted?.clientOperationId ?? fallback?.clientOperationId;
      const amountUsd = matchingPersisted?.amountUsd ?? fallback?.amountUsd;
      const expectedBonusCents = matchingPersisted?.expectedBonusCents ?? fallback?.expectedBonusCents;
      return {
        workspaceId: wallet.workspaceId,
        operationId: targetOpId,
        ...(clientOpId ? { clientOperationId: clientOpId } : {}),
        ...(amountUsd !== undefined ? { amountUsd } : {}),
        ...(expectedBonusCents !== undefined ? { expectedBonusCents } : {}),
        updatedAt: Date.now(),
      };
    };

    const cancelOperation = async (targetOpId: string): Promise<{ kind: 'proceed' } | { kind: 'response'; res: Response }> => {
      const cancelSignal = AbortSignal.timeout(DIRECT_RECHARGE_TIMEOUT_MS);
      const cancelRes = await fetchOpenDesignJson(
        `${apiUrl}/api/v1/workspaces/${wsSegment}/billing/desktop-recharges/${encodeURIComponent(targetOpId)}/cancel`,
        token,
        { method: 'POST', body: {}, headers: cloudHeaders, signal: cancelSignal },
      );
      if (cancelRes.ok) {
        const cancelStatus = readStringField(cancelRes.data, 'status');
        if (cancelStatus === 'already_completed') {
          const rawOperation = cancelRes.data && typeof cancelRes.data === 'object' && 'operation' in cancelRes.data
            ? (cancelRes.data as { operation?: unknown }).operation
            : cancelRes.data;
          const paymentStatus = readStringField(rawOperation, 'paymentStatus');
          const entitlementStatus = readStringField(rawOperation, 'entitlementStatus') ?? 'pending';
          if (paymentStatus === 'failed' || paymentStatus === 'expired') {
            await pendingStore?.clearIfMatches(wallet.workspaceId, targetOpId);
            clearRecentlyChecked(wallet.workspaceId, targetOpId);
            return { kind: 'proceed' };
          }
          await verifyCredentials(scope, userId);
          if (isTerminalRechargeStatus(paymentStatus ?? 'paid', entitlementStatus)) {
            await pendingStore?.clearIfMatches(wallet.workspaceId, targetOpId);
            clearRecentlyChecked(wallet.workspaceId, targetOpId);
          } else {
            await pendingStore?.save(buildPreservedPendingRecord(targetOpId));
            markRecentlyChecked(wallet.workspaceId, targetOpId);
          }
          return {
            kind: 'response',
            res: c.json({
              mode: 'already_paid',
              operationId: targetOpId,
              paymentStatus: paymentStatus ?? 'paid',
              entitlementStatus,
            }),
          };
        }
        if (cancelStatus !== 'cancelled' && cancelStatus !== 'already_expired') {
          return { kind: 'response', res: c.json({ error: 'wallet_unavailable' }, 502) };
        }
        await pendingStore?.clearIfMatches(wallet.workspaceId, targetOpId);
        clearRecentlyChecked(wallet.workspaceId, targetOpId);
        return { kind: 'proceed' };
      }
      if (cancelRes.status === 404) {
        await pendingStore?.clearIfMatches(wallet.workspaceId, targetOpId);
        clearRecentlyChecked(wallet.workspaceId, targetOpId);
        return { kind: 'proceed' };
      }
      if (cancelRes.status === 409) {
        const cancelError = readStringField(cancelRes.errorData, 'error');
        if (cancelError === 'account_changed') {
          return { kind: 'response', res: c.json({ error: 'account_changed' }, 409) };
        }
        if (cancelError === 'checkout_payment_pending') {
          await verifyCredentials(scope, userId);
          await pendingStore?.save(buildPreservedPendingRecord(targetOpId));
          markRecentlyChecked(wallet.workspaceId, targetOpId);
          return {
            kind: 'response',
            res: c.json({
              mode: 'already_paid',
              operationId: targetOpId,
              paymentStatus: 'awaiting_payment',
              entitlementStatus: 'not_started',
            }),
          };
        }
        return { kind: 'response', res: c.json({ error: 'order_conflict' }, 409) };
      }
      if (cancelRes.status === 503 && readStringField(cancelRes.errorData, 'error') === 'desktop_recharge_disabled') {
        resetPricingCmsCache();
        throw rechargeHttpError(503, 'wallet_unavailable', 'Direct recharge disabled');
      }
      if (cancelRes.networkError) {
        throw Object.assign(new Error('Cancel unavailable'), { status: cancelSignal.aborted ? 504 : 502 });
      }
      throw Object.assign(new Error('Cancel unavailable'), { status: cancelRes.status });
    };

    const mappedLocale = mapCheckoutLocale(parsed.data.locale);
    const createDirectOrder = async (
      opClientId: string,
      skipWalPrewrite = false,
    ): Promise<
      | { kind: 'ok'; data: unknown; derivedOpId: string; walWritten: boolean }
      | { kind: 'terminal_unpaid'; operationId: string; derivedOpId: string; walWritten: boolean }
      | { kind: 'response'; res: Response }
    > => {
      const derivedOpId = deriveDesktopOperationId(wallet.workspaceId, opClientId);
      const walWritten = !skipWalPrewrite;
      if (walWritten) {
        await pendingStore?.save({
          workspaceId: wallet.workspaceId,
          operationId: derivedOpId,
          clientOperationId: opClientId,
          amountUsd: parsed.data.amountUsd,
          expectedBonusCents: requestedBonusCents,
          updatedAt: Date.now(),
        });
        rememberClientOp(wallet.workspaceId, derivedOpId, opClientId);
      }
      const clearPrewrittenWal = async () => {
        if (!walWritten) return;
        await pendingStore?.clearIfMatches(wallet.workspaceId, derivedOpId);
        clearRecentlyChecked(wallet.workspaceId, derivedOpId);
      };
      const createSignal = AbortSignal.timeout(DIRECT_RECHARGE_TIMEOUT_MS);
      const createRes = await fetchOpenDesignJson(
        `${apiUrl}/api/v1/workspaces/${wsSegment}/billing/desktop-recharges`,
        token,
        {
          method: 'POST',
          body: {
            amountUsd: String(parsed.data.amountUsd),
            clientOperationId: opClientId,
            ...(parsed.data.expectedBonusCents !== undefined ? { expectedBonusCents: parsed.data.expectedBonusCents } : {}),
            ...(mappedLocale ? { locale: mappedLocale } : {}),
            source: 'opentv',
            entry: 'desktop_pricing',
          },
          headers: cloudHeaders,
          signal: createSignal,
        },
      );
      if (createRes.ok) return { kind: 'ok', data: createRes.data, derivedOpId, walWritten };
      if (createRes.status === 409) {
        await clearPrewrittenWal();
        const errorCode = readStringField(createRes.errorData, 'error');
        if (errorCode === 'offer_changed') {
          const actualBonusCents = readNonNegativeIntField(createRes.errorData, 'actualBonusCents');
          return {
            kind: 'response',
            res: c.json({
              error: 'offer_changed',
              ...(actualBonusCents !== undefined ? { actualBonusCents } : {}),
            }, 409),
          };
        }
        if (errorCode === 'account_changed') {
          return { kind: 'response', res: c.json({ error: 'account_changed' }, 409) };
        }
        return { kind: 'response', res: c.json({ error: 'order_conflict' }, 409) };
      }
      if (createRes.status === 503) {
        if (readStringField(createRes.errorData, 'error') === 'desktop_recharge_disabled') {
          resetPricingCmsCache();
          await clearPrewrittenWal();
          throw rechargeHttpError(503, 'wallet_unavailable', 'Direct recharge disabled');
        }
        // Self-heal terminal creation failures (e.g. checkoutCreateState='failed' returning 503 with operation).
        const failedOp =
          createRes.errorData && typeof createRes.errorData === 'object' && 'operation' in createRes.errorData
            ? rechargeStatusOperationSchema.safeParse((createRes.errorData as { operation?: unknown }).operation)
            : null;
        if (failedOp?.success && (failedOp.data.paymentStatus === 'failed' || failedOp.data.paymentStatus === 'expired')) {
          return { kind: 'terminal_unpaid', operationId: failedOp.data.operationId, derivedOpId, walWritten };
        }
      }
      if (createRes.status === 400) {
        await clearPrewrittenWal();
        return { kind: 'response', res: c.json({ error: 'invalid_selection' }, 400) };
      }
      if (createRes.status === 401 || createRes.status === 403 || createRes.status === 429) {
        await clearPrewrittenWal();
      }
      if (createRes.networkError) {
        throw Object.assign(new Error('Direct recharge unavailable'), { status: createSignal.aborted ? 504 : 502 });
      }
      throw Object.assign(new Error('Direct recharge unavailable'), { status: createRes.status });
    };

    const finalizeDirectCheckout = async (data: unknown, opClientId: string, derivedOpId: string, walWritten: boolean) => {
      const direct = directRechargeResponseSchema.safeParse(data);
      if (!direct.success || !isTrustedStripeCheckoutUrl(direct.data.checkoutUrl)) {
        if (walWritten) {
          await pendingStore?.clearIfMatches(wallet.workspaceId, derivedOpId);
          clearRecentlyChecked(wallet.workspaceId, derivedOpId);
        }
        return c.json({ error: 'invalid_checkout_url' }, 502);
      }
      const normalizedCheckoutUrl = new URL(direct.data.checkoutUrl).href;
      await verifyCredentials(scope, userId);
      await pendingStore?.save({
        workspaceId: wallet.workspaceId,
        operationId: direct.data.operation.operationId,
        clientOperationId: opClientId,
        amountUsd: parsed.data.amountUsd,
        expectedBonusCents: requestedBonusCents,
        updatedAt: Date.now(),
      });
      rememberClientOp(wallet.workspaceId, direct.data.operation.operationId, opClientId);
      markRecentlyChecked(wallet.workspaceId, direct.data.operation.operationId);
      return c.json({
        mode: 'direct',
        operationId: direct.data.operation.operationId,
        checkoutUrl: normalizedCheckoutUrl,
      });
    };

    const rotateAndCreateDirectOrder = async (deadOpId: string, prevDerivedOpId: string) => {
      const cancelOutcome = await cancelOperation(deadOpId);
      if (cancelOutcome.kind === 'response') return cancelOutcome.res;
      if (prevDerivedOpId.toLowerCase() !== deadOpId.toLowerCase()) {
        await pendingStore?.clearIfMatches(wallet.workspaceId, prevDerivedOpId);
        clearRecentlyChecked(wallet.workspaceId, prevDerivedOpId);
      }
      const freshClientOperationId = randomUUID();
      if (requestedClientOpId) {
        rememberRotatedClientOp(wallet.workspaceId, requestedClientOpId, freshClientOperationId);
      }
      if (persistedClientOp && persistedClientOp.toLowerCase() !== requestedClientOpId?.toLowerCase()) {
        rememberRotatedClientOp(wallet.workspaceId, persistedClientOp, freshClientOperationId);
      }
      const retryOutcome = await createDirectOrder(freshClientOperationId, false);
      if (retryOutcome.kind === 'response') return retryOutcome.res;
      if (retryOutcome.kind === 'terminal_unpaid') {
        throw rechargeHttpError(503, 'wallet_unavailable', 'Direct recharge unavailable');
      }
      return finalizeDirectCheckout(retryOutcome.data, freshClientOperationId, retryOutcome.derivedOpId, retryOutcome.walWritten);
    };

    if (prevOpId) {
      const cancelOutcome = await cancelOperation(prevOpId);
      if (cancelOutcome.kind === 'response') return cancelOutcome.res;
    }

    const alreadyPersistedSameClientOp = Boolean(
      samePersistedSelection &&
      persistedClientOp &&
      persistedClientOp.toLowerCase() === effectiveClientOpId.toLowerCase(),
    );
    beginInFlightCreate(wallet.workspaceId);
    try {
      const createOutcome = await createDirectOrder(effectiveClientOpId, alreadyPersistedSameClientOp);
      if (createOutcome.kind === 'response') return createOutcome.res;
      if (createOutcome.kind === 'terminal_unpaid') {
        return await rotateAndCreateDirectOrder(createOutcome.operationId, createOutcome.derivedOpId);
      }

      // Security invariant: if checkoutUrl is present (non-nullish), strictly validate it as a Stripe URL.
      const rawCheckoutUrl =
        createOutcome.data && typeof createOutcome.data === 'object' && 'checkoutUrl' in createOutcome.data
          ? (createOutcome.data as { checkoutUrl?: unknown }).checkoutUrl
          : undefined;
      if (rawCheckoutUrl !== undefined && rawCheckoutUrl !== null) {
        return await finalizeDirectCheckout(createOutcome.data, effectiveClientOpId, createOutcome.derivedOpId, createOutcome.walWritten);
      }

      // Idempotent 200 without checkoutUrl: dispatch by operation.paymentStatus instead of failing with 502.
      const rawOp =
        createOutcome.data && typeof createOutcome.data === 'object' && 'operation' in createOutcome.data
          ? (createOutcome.data as { operation?: unknown }).operation
          : undefined;
      const parsedOp = rechargeStatusOperationSchema.safeParse(rawOp);
      if (!parsedOp.success) {
        if (createOutcome.walWritten) {
          await pendingStore?.clearIfMatches(wallet.workspaceId, createOutcome.derivedOpId);
          clearRecentlyChecked(wallet.workspaceId, createOutcome.derivedOpId);
        }
        return c.json({ error: 'invalid_checkout_url' }, 502);
      }
      const opId = parsedOp.data.operationId;
      const paymentStatus = parsedOp.data.paymentStatus;
      let entitlementStatus = parsedOp.data.entitlementStatus ?? 'pending';

      if (paymentStatus === 'paid') {
        if (entitlementStatus !== 'applied') {
          try {
            const reconcileSignal = AbortSignal.timeout(STATUS_POLL_TIMEOUT_MS);
            const reconcileRes = await fetchOpenDesignJson(
              `${apiUrl}/api/v1/workspaces/${wsSegment}/billing/desktop-recharges/${encodeURIComponent(opId)}`,
              token,
              { method: 'GET', headers: cloudHeaders, signal: reconcileSignal },
            );
            if (reconcileRes.ok) {
              const rawReconciled = reconcileRes.data && typeof reconcileRes.data === 'object' && 'operation' in reconcileRes.data
                ? (reconcileRes.data as { operation?: unknown }).operation
                : reconcileRes.data;
              const parsedReconciled = rechargeStatusOperationSchema.safeParse(rawReconciled);
              if (parsedReconciled.success && parsedReconciled.data.operationId.toLowerCase() === opId.toLowerCase()) {
                entitlementStatus = parsedReconciled.data.entitlementStatus ?? entitlementStatus;
              }
            }
          } catch {
            // fail-open: return already_paid with current entitlementStatus if best-effort reconcile fails.
          }
        }
        await verifyCredentials(scope, userId);
        if (isTerminalRechargeStatus('paid', entitlementStatus)) {
          await pendingStore?.clearIfMatches(wallet.workspaceId, opId);
          clearRecentlyChecked(wallet.workspaceId, opId);
          if (createOutcome.derivedOpId.toLowerCase() !== opId.toLowerCase()) {
            await pendingStore?.clearIfMatches(wallet.workspaceId, createOutcome.derivedOpId);
            clearRecentlyChecked(wallet.workspaceId, createOutcome.derivedOpId);
          }
        } else {
          await pendingStore?.save(buildPreservedPendingRecord(opId, {
            clientOperationId: effectiveClientOpId,
            amountUsd: parsed.data.amountUsd,
            expectedBonusCents: requestedBonusCents,
          }));
          markRecentlyChecked(wallet.workspaceId, opId);
        }
        return c.json({ mode: 'already_paid', operationId: opId, paymentStatus: 'paid', entitlementStatus });
      }

      if (paymentStatus === 'failed' || paymentStatus === 'expired') {
        return await rotateAndCreateDirectOrder(opId, createOutcome.derivedOpId);
      }

      if (paymentStatus === 'awaiting_payment' || paymentStatus === 'created' || paymentStatus === 'unknown') {
        await verifyCredentials(scope, userId);
        await pendingStore?.save(buildPreservedPendingRecord(opId, {
          clientOperationId: effectiveClientOpId,
          amountUsd: parsed.data.amountUsd,
          expectedBonusCents: requestedBonusCents,
        }));
        markRecentlyChecked(wallet.workspaceId, opId);
        return c.json({
          mode: 'already_paid',
          operationId: opId,
          paymentStatus,
          entitlementStatus: parsedOp.data.entitlementStatus ?? 'not_started',
        });
      }

      if (createOutcome.walWritten) {
        await pendingStore?.clearIfMatches(wallet.workspaceId, createOutcome.derivedOpId);
        clearRecentlyChecked(wallet.workspaceId, createOutcome.derivedOpId);
      }
      return c.json({ error: 'invalid_checkout_url' }, 502);
    } finally {
      endInFlightCreate(wallet.workspaceId);
    }
  });
  return routes;
}
