/**
 * Zero-dependency Fake AMR Billing & Model Gateway HTTP server for L0 self-tests.
 */

import { randomUUID } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  isPlainObject,
  nextUtcMidnightIso,
  type AmrBillingEvent,
  type AmrBillingLedgerEntry,
  type BillingPreflightResponse,
  type CapturedAmrRequest,
  type DailyQuotaSnapshot,
  type FakeAmrBillingServer,
  type FakeAmrScenarioConfig,
  type FakeAmrScenarioId,
  type FakeAmrState,
  type WorkspaceUsageSummaryResponse,
} from './fake-amr-billing-contracts.ts';

export * from './fake-amr-billing-contracts.ts';

const AMR_WORKSPACES_PREFIX = ['', 'api', 'v1', 'workspaces', ''].join('/');

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return null;
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch (err) {
    // fail-open: return raw string when request body is not JSON
    void err;
    return raw;
  }
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown, extraHeaders?: Record<string, string>): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(payload)),
    ...extraHeaders,
  });
  res.end(payload);
}

function normalizeHeaders(headers: IncomingMessage['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) out[key.toLowerCase()] = value.join(', ');
    else if (typeof value === 'string') out[key.toLowerCase()] = value;
  }
  return out;
}

export async function createFakeAmrBillingServer(options?: {
  port?: number;
  host?: string;
  initialScenario?: FakeAmrScenarioConfig;
}): Promise<FakeAmrBillingServer> {
  const host = options?.host ?? '127.0.0.1';
  const requestedPort = options?.port ?? 0;

  let defaultScenario: FakeAmrScenarioConfig = options?.initialScenario
    ? { ...options.initialScenario }
    : { scenario: 'B-1' };
  const workspaceScenarios = new Map<string, FakeAmrScenarioConfig>();

  let preflightCount = 0;
  let summaryCount = 0;
  let completionsCount = 0;
  let outboundTotal = 0;
  let replayedRequestIds = 0;

  const requests: CapturedAmrRequest[] = [];
  const ledgerByRequestId = new Map<string, AmrBillingLedgerEntry>();
  const cachedResponsesByRequestId = new Map<string, Record<string, unknown>>();
  const events: AmrBillingEvent[] = [];
  const headerViolations: FakeAmrState['headerViolations'] = [];
  const usageByWorkspace = new Map<
    string,
    {
      totalRequests: number;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      totalTokens: number;
      models: Set<string>;
    }
  >();

  const activeTimers = new Set<ReturnType<typeof setTimeout>>();

  const getUsage = (workspaceId: string) => {
    let rec = usageByWorkspace.get(workspaceId);
    if (!rec) {
      rec = {
        totalRequests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        models: new Set<string>(),
      };
      usageByWorkspace.set(workspaceId, rec);
    }
    return rec;
  };

  const resolveScenario = (workspaceId?: string): FakeAmrScenarioConfig => {
    if (workspaceId && workspaceScenarios.has(workspaceId)) {
      return workspaceScenarios.get(workspaceId)!;
    }
    return defaultScenario;
  };

  const buildDailyQuota = (workspaceId: string, cfg: FakeAmrScenarioConfig): DailyQuotaSnapshot => {
    const usage = getUsage(workspaceId);
    const defaultLimit = cfg.scenario === 'B-2' ? 10_000 : 1_000_000;
    const limitTokens = cfg.dailyQuota?.limitTokens ?? defaultLimit;
    const usedTokens = cfg.dailyQuota?.usedTokens
      ?? (cfg.scenario === 'B-2' ? limitTokens : usage.totalTokens);
    const remainingTokens = cfg.dailyQuota?.remainingTokens ?? Math.max(0, limitTokens - usedTokens);
    return {
      limitTokens,
      usedTokens,
      remainingTokens,
      resetsAt: cfg.dailyQuota?.resetsAt ?? nextUtcMidnightIso(),
      enforced: cfg.dailyQuota?.enforced ?? true,
    };
  };

  const buildExceededDailyQuota = (
    workspaceId: string,
    cfg: FakeAmrScenarioConfig,
    path: string,
  ): DailyQuotaSnapshot => {
    const limit = cfg.dailyQuota?.limitTokens ?? 10_000;
    const dailyQuota = buildDailyQuota(workspaceId, {
      ...cfg,
      dailyQuota: {
        limitTokens: limit,
        usedTokens: cfg.dailyQuota?.usedTokens ?? limit,
        remainingTokens: cfg.dailyQuota?.remainingTokens ?? 0,
        enforced: cfg.dailyQuota?.enforced ?? true,
        resetsAt: cfg.dailyQuota?.resetsAt ?? nextUtcMidnightIso(),
      },
    });
    events.push({
      type: 'usage_limit_exceeded',
      workspaceId,
      code: 'usage_limit_exceeded',
      timestamp: new Date().toISOString(),
      dailyQuota,
      path,
    });
    return dailyQuota;
  };

  const buildPaidPreflight = (
    workspaceId: string,
    workspaceMemberId: string,
    modelId: string | null,
    cfg: FakeAmrScenarioConfig,
  ): BillingPreflightResponse => {
    const now = new Date();
    const generatedAt = now.toISOString();
    const validUntil = new Date(now.getTime() + 60_000).toISOString();
    const tier = cfg.tier !== undefined ? cfg.tier : 'plus';
    const dailyQuota = buildDailyQuota(workspaceId, cfg);
    const limitByTier: Record<string, number> = { go: 10, plus: 20, pro: 30, max: 50 };
    const taskLimit = tier ? (limitByTier[tier] ?? 20) : 20;

    return {
      schemaVersion: 1,
      workspaceId,
      workspaceMemberId,
      modelId,
      generatedAt,
      fundingSnapshot: {
        observedAt: generatedAt,
        validUntil,
      },
      balanceUsd: cfg.balanceUsd ?? '125.50',
      codingPlan: {
        workspaceId,
        generatedAt,
        eligible: tier !== null,
        tier,
        windows: tier
          ? [
              {
                policyId: `policy-5h-${tier}`,
                durationSeconds: 18_000,
                resetMode: 'activity_triggered',
                usedCredits: '2500',
                limitCredits: '100000',
                remainingCredits: '97500',
                windowStart: new Date(now.getTime() - 3600_000).toISOString(),
                resetsAt: new Date(now.getTime() + 4 * 3600_000).toISOString(),
              },
            ]
          : [],
      },
      modelCovered: true,
      funding: tier ? 'coding_plan' : 'wallet',
      fundingCheck: 'available',
      billingMode: 'shared',
      taskCheck: 'ready',
      taskCapacity: {
        running: 0,
        limit: taskLimit,
        available: true,
      },
      dailyQuota,
    };
  };

  const recordRequest = (
    req: IncomingMessage,
    parsedUrl: URL,
    headers: Record<string, string>,
    body: unknown,
    statusCode: number,
    scenario: FakeAmrScenarioId,
  ): CapturedAmrRequest => {
    const authHeader = headers.authorization ?? '';
    const hasAuthorizationBearer = /^bearer\s+/i.test(authHeader.trim());
    const hasInternalToken = Boolean(headers['x-internal-token']?.trim());
    const id = randomUUID();
    const entry: CapturedAmrRequest = {
      id,
      timestamp: new Date().toISOString(),
      method: req.method ?? 'GET',
      path: parsedUrl.pathname,
      query: Object.fromEntries(parsedUrl.searchParams.entries()),
      headers,
      hasAuthorizationBearer,
      hasInternalToken,
      body,
      statusCode,
      scenario,
    };
    requests.push(entry);
    if (hasAuthorizationBearer && parsedUrl.pathname.startsWith(AMR_WORKSPACES_PREFIX)) {
      headerViolations.push({
        requestId: id,
        path: parsedUrl.pathname,
        timestamp: entry.timestamp,
        authorizationHeader: authHeader,
      });
    }
    return entry;
  };

  const setScenario = (config: FakeAmrScenarioConfig): void => {
    if (config.workspaceId) {
      workspaceScenarios.set(config.workspaceId, { ...config });
    } else {
      defaultScenario = { ...config };
    }
  };

  const reset = (): void => {
    defaultScenario = { scenario: 'B-1' };
    workspaceScenarios.clear();
    preflightCount = 0;
    summaryCount = 0;
    completionsCount = 0;
    outboundTotal = 0;
    replayedRequestIds = 0;
    requests.length = 0;
    ledgerByRequestId.clear();
    cachedResponsesByRequestId.clear();
    events.length = 0;
    headerViolations.length = 0;
    usageByWorkspace.clear();
  };

  const getState = (): FakeAmrState => {
    const usageRecord: FakeAmrState['usageByWorkspace'] = {};
    for (const [wsId, rec] of usageByWorkspace.entries()) {
      usageRecord[wsId] = {
        totalRequests: rec.totalRequests,
        inputTokens: rec.inputTokens,
        outputTokens: rec.outputTokens,
        cacheReadTokens: rec.cacheReadTokens,
        cacheWriteTokens: rec.cacheWriteTokens,
        totalTokens: rec.totalTokens,
        models: Array.from(rec.models),
      };
    }
    return {
      defaultScenario: { ...defaultScenario },
      workspaceScenarios: Object.fromEntries(
        Array.from(workspaceScenarios.entries()).map(([k, v]) => [k, { ...v }]),
      ),
      counts: {
        preflight: preflightCount,
        summary: summaryCount,
        completions: completionsCount,
        outboundTotal,
        chargedLedgerEntries: ledgerByRequestId.size,
        replayedRequestIds,
      },
      requests: requests.map((r) => ({ ...r, headers: { ...r.headers }, query: { ...r.query } })),
      ledger: Array.from(ledgerByRequestId.values()).map((e) => ({ ...e })),
      events: events.map((e) => ({ ...e, dailyQuota: { ...e.dailyQuota } })),
      headerViolations: headerViolations.map((v) => ({ ...v })),
      usageByWorkspace: usageRecord,
    };
  };

  const handleTransientFaultScenario = (
    targetKind: 'preflight' | 'completions',
    req: IncomingMessage,
    res: ServerResponse,
    parsedUrl: URL,
    headers: Record<string, string>,
    body: unknown,
    cfg: FakeAmrScenarioConfig,
  ): boolean => {
    const targetMatches = !cfg.target || cfg.target === 'all' || cfg.target === targetKind;
    if (!targetMatches) return false;

    if (cfg.scenario === 'B-6') {
      recordRequest(req, parsedUrl, headers, body, 504, cfg.scenario);
      if (cfg.destroySocket) {
        req.socket.destroy();
        return true;
      }
      const delayMs = Math.max(50, cfg.delayMs ?? 5000);
      const timer = setTimeout(() => {
        activeTimers.delete(timer);
        if (!res.writableEnded && !req.destroyed) {
          sendJson(res, 504, { error: { code: 'gateway_timeout', message: `Simulated ${targetKind} read timeout` } });
        }
      }, delayMs);
      if (typeof timer.unref === 'function') timer.unref();
      activeTimers.add(timer);
      req.once('close', () => {
        clearTimeout(timer);
        activeTimers.delete(timer);
      });
      return true;
    }

    if (cfg.scenario === 'B-5') {
      const status = cfg.statusCode === 504 ? 504 : 502;
      const retryAfterMs = cfg.retryAfterMs ?? 1500;
      recordRequest(req, parsedUrl, headers, body, status, cfg.scenario);
      sendJson(res, status, {
        error: {
          code: status === 504 ? 'upstream_timeout' : 'upstream_bad_gateway',
          message: `Simulated AMR ${targetKind} upstream failure`,
          retry_after_ms: retryAfterMs,
        },
        retry_after_ms: retryAfterMs,
      });
      return true;
    }

    return false;
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const parsedUrl = new URL(req.url ?? '/', `http://${host}`);
      const method = (req.method ?? 'GET').toUpperCase();
      const headers = normalizeHeaders(req.headers);

      if (method === 'POST' && parsedUrl.pathname === '/_control/scenario') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body) || typeof body.scenario !== 'string') {
          sendJson(res, 400, { error: 'scenario is required' });
          return;
        }
        setScenario(body as unknown as FakeAmrScenarioConfig);
        sendJson(res, 200, { ok: true, active: body });
        return;
      }

      if (method === 'GET' && parsedUrl.pathname === '/_control/state') {
        sendJson(res, 200, getState());
        return;
      }

      if (method === 'POST' && parsedUrl.pathname === '/_control/reset') {
        reset();
        sendJson(res, 200, { ok: true });
        return;
      }

      const preflightMatch = /^\/api\/v1\/workspaces\/([^/]+)\/billing\/(preflight|funding-check)$/.exec(
        parsedUrl.pathname,
      );
      if (method === 'GET' && preflightMatch) {
        const workspaceId = decodeURIComponent(preflightMatch[1]!);
        const workspaceMemberId = headers['x-workspace-member-id'] || 'wm-sim-owner';
        const modelId = parsedUrl.searchParams.get('modelId') ?? parsedUrl.searchParams.get('model') ?? null;
        const cfg = resolveScenario(workspaceId);
        preflightCount += 1;
        outboundTotal += 1;

        if (handleTransientFaultScenario('preflight', req, res, parsedUrl, headers, null, cfg)) {
          return;
        }

        if (cfg.scenario === 'B-2') {
          const dailyQuota = buildExceededDailyQuota(workspaceId, cfg, parsedUrl.pathname);
          const status = cfg.statusCode ?? 422;
          recordRequest(req, parsedUrl, headers, null, status, cfg.scenario);
          if (status === 200) {
            const payload = buildPaidPreflight(workspaceId, workspaceMemberId, modelId, cfg);
            payload.dailyQuota = dailyQuota;
            sendJson(res, 200, payload);
            return;
          }
          sendJson(res, status, {
            code: 'usage_limit_exceeded',
            error: {
              code: 'usage_limit_exceeded',
              message: 'Workspace daily token limit exceeded',
            },
            schemaVersion: 1,
            workspaceId,
            dailyQuota,
          });
          return;
        }

        if (cfg.scenario === 'B-3') {
          recordRequest(req, parsedUrl, headers, null, 402, cfg.scenario);
          sendJson(res, 402, {
            code: 'insufficient_balance',
            error: {
              code: 'insufficient_balance',
              message: 'Insufficient workspace wallet balance',
              retryable: false,
            },
            workspaceId,
            balanceUsd: cfg.balanceUsd ?? '0.00',
            fundingCheck: 'insufficient',
            taskCheck: 'insufficient',
          });
          return;
        }

        if (cfg.scenario === 'B-4') {
          recordRequest(req, parsedUrl, headers, null, 403, cfg.scenario);
          sendJson(res, 403, {
            code: 'free_workspace_not_eligible',
            error: {
              code: 'free_workspace_not_eligible',
              message: 'Free workspaces are not eligible for cloud channel execution',
              retryable: false,
            },
            workspaceId,
            taskCheck: 'model_denied',
            codingPlan: {
              workspaceId,
              generatedAt: new Date().toISOString(),
              eligible: false,
              tier: null,
              windows: [],
            },
          });
          return;
        }

        if (cfg.scenario === 'B-7') {
          recordRequest(req, parsedUrl, headers, null, 200, cfg.scenario);
          sendJson(res, 200, {
            workspace_id: workspaceId,
            balanceUsd: 125.5,
            funding: 'legacy_unrecognized_mode',
            unexpectedField: true,
          });
          return;
        }

        if (cfg.scenario === 'B-8') {
          const authHeader = headers.authorization ?? '';
          const hasBearer = /^bearer\s+/i.test(authHeader.trim());
          if (hasBearer && cfg.rejectBearer) {
            recordRequest(req, parsedUrl, headers, null, 400, cfg.scenario);
            sendJson(res, 400, {
              error: {
                code: 'forbidden_bearer_header',
                message: 'AMR internal billing requests must use x-internal-token, never Authorization: Bearer',
              },
            });
            return;
          }
        }

        const payload = buildPaidPreflight(workspaceId, workspaceMemberId, modelId, cfg);
        recordRequest(req, parsedUrl, headers, null, 200, cfg.scenario);
        sendJson(res, 200, payload);
        return;
      }

      const summaryMatch = /^\/api\/v1\/workspaces\/([^/]+)\/billing\/usage\/summary$/.exec(
        parsedUrl.pathname,
      );
      if (method === 'GET' && summaryMatch) {
        const workspaceId = decodeURIComponent(summaryMatch[1]!);
        const cfg = resolveScenario(workspaceId);
        summaryCount += 1;
        outboundTotal += 1;

        const usage = getUsage(workspaceId);
        const response: WorkspaceUsageSummaryResponse = {
          workspaceId,
          source: 'doris',
          summary: {
            totalRequests: usage.totalRequests,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            cacheReadTokens: usage.cacheReadTokens,
            cacheWriteTokens: usage.cacheWriteTokens,
            totalTokens: usage.totalTokens,
            activeModelsCount: usage.models.size,
          },
        };
        recordRequest(req, parsedUrl, headers, null, 200, cfg.scenario);
        sendJson(res, 200, response);
        return;
      }

      if (method === 'POST' && parsedUrl.pathname === '/v1/chat/completions') {
        const body = await readJsonBody(req);
        const bodyObj = isPlainObject(body) ? body : {};
        const metadata = isPlainObject(bodyObj.metadata) ? bodyObj.metadata : {};
        const workspaceId =
          headers['x-workspace-id']
          || (typeof metadata.workspaceId === 'string' ? metadata.workspaceId : '')
          || (typeof bodyObj.workspace_id === 'string' ? bodyObj.workspace_id : '')
          || 'ws-default';
        const requestId =
          headers['x-request-id']
          || headers['idempotency-key']
          || headers['x-idempotency-key']
          || (typeof bodyObj.request_id === 'string' ? bodyObj.request_id : '')
          || (typeof metadata.requestId === 'string' ? metadata.requestId : '')
          || `req-${randomUUID()}`;
        const model = typeof bodyObj.model === 'string' && bodyObj.model.trim() ? bodyObj.model.trim() : 'gpt-4.1-mini';

        const cfg = resolveScenario(workspaceId);
        completionsCount += 1;
        outboundTotal += 1;

        if (handleTransientFaultScenario('completions', req, res, parsedUrl, headers, body, cfg)) {
          return;
        }

        if (cfg.scenario === 'B-2') {
          const dailyQuota = buildExceededDailyQuota(workspaceId, cfg, parsedUrl.pathname);
          recordRequest(req, parsedUrl, headers, body, 422, cfg.scenario);
          sendJson(res, 422, {
            code: 'usage_limit_exceeded',
            error: { code: 'usage_limit_exceeded', message: 'Workspace daily token limit exceeded' },
            dailyQuota,
          });
          return;
        }

        if (cfg.scenario === 'B-3') {
          recordRequest(req, parsedUrl, headers, body, 402, cfg.scenario);
          sendJson(res, 402, {
            error: { code: 'insufficient_balance', message: 'Insufficient workspace balance', retryable: false },
          });
          return;
        }

        if (cfg.scenario === 'B-4') {
          recordRequest(req, parsedUrl, headers, body, 403, cfg.scenario);
          sendJson(res, 403, {
            error: { code: 'free_workspace_not_eligible', message: 'Free workspace denied', retryable: false },
          });
          return;
        }

        const existingLedger = ledgerByRequestId.get(requestId);
        if (existingLedger) {
          existingLedger.attempts += 1;
          replayedRequestIds += 1;
          const cached = cachedResponsesByRequestId.get(requestId)!;
          recordRequest(req, parsedUrl, headers, body, 200, cfg.scenario);
          sendJson(res, 200, cached, {
            'x-idempotent-replayed': 'true',
            'x-request-id': requestId,
          });
          return;
        }

        const promptTokens = cfg.completionTokens?.promptTokens ?? 120;
        const completionTokens = cfg.completionTokens?.completionTokens ?? 48;
        const totalTokens = promptTokens + completionTokens;
        const responseId = `chatcmpl-${randomUUID().slice(0, 12)}`;

        const usage = getUsage(workspaceId);
        usage.totalRequests += 1;
        usage.inputTokens += promptTokens;
        usage.outputTokens += completionTokens;
        usage.totalTokens += totalTokens;
        usage.models.add(model);

        ledgerByRequestId.set(requestId, {
          requestId,
          workspaceId,
          model,
          promptTokens,
          completionTokens,
          totalTokens,
          chargedAt: new Date().toISOString(),
          attempts: 1,
          responseId,
        });

        const replyContent = cfg.replyContent ?? `Fake AMR completion for ${workspaceId} (${requestId})`;
        const completionPayload = {
          id: responseId,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: replyContent,
              },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: totalTokens,
          },
        };
        cachedResponsesByRequestId.set(requestId, completionPayload);
        recordRequest(req, parsedUrl, headers, body, 200, cfg.scenario);
        sendJson(res, 200, completionPayload, {
          'x-idempotent-replayed': 'false',
          'x-request-id': requestId,
        });
        return;
      }

      sendJson(res, 404, { error: 'Not found', path: parsedUrl.pathname });
    })().catch((err) => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const port = addr.port;
  const baseUrl = `http://${host}:${port}`;

  return {
    port,
    baseUrl,
    setScenario,
    getState,
    reset,
    async close() {
      for (const timer of activeTimers) clearTimeout(timer);
      activeTimers.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
