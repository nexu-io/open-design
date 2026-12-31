import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLogger, extractRejectedField, isSensitiveKey, redactValue, sanitizeLogErrorMessage } from '../../src/infra/logger.ts';
import { createApiApp } from '../../src/entrypoints/api.ts';
import { InMemoryAuthCache, InMemoryAuthStore, createPat } from '../../src/auth/index.ts';
import { httpRequestDurationSeconds, mcpToolOutcomesTotal, oauthTokenRevocationsTotal, recordMcpToolOutcome,
  recordOAuthTokenRevocation, renderPrometheusMetrics, resolveMcpCallerSource } from '../../src/observability/metrics.ts';
import { InMemoryMcpSessionStore } from '../../src/mcp/http-transport.ts';
import { McpToolDispatcher } from '../../src/mcp/tool-dispatcher.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { DEFAULT_PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';

const apiRoute = (...segments: string[]) => ['', 'api', ...segments].join('/');
const testConfig = (overrides: Record<string, string | undefined> = {}) => parseConfig({
  NODE_ENV: 'test', AUTH_MODE: 'dev', APP_PRODUCT: 'opengame', MODEL_GATEWAY_MODE: 'mock', PAT_AUTH_ENABLED: 'true',
  APP_PUBLIC_ORIGIN: 'http://127.0.0.1:4173', DATABASE_URL: 'postgres://127.0.0.1:5432/openmotion',
  REDIS_URL: 'redis://127.0.0.1:6379', S3_ENDPOINT: 'http://127.0.0.1:9000',
  S3_BUCKET: 'openmotion-test', S3_ACCESS_KEY: 'test-access-key', S3_SECRET_KEY: 'test-secret-key', ...overrides,
});

const makeAuth = (authMethod: AuthContext['authMethod']): AuthContext => ({
  workspaceId: 'ws-8249', userId: 'user-8249', role: 'editor', scopes: [...DEFAULT_PAT_SCOPES],
  authMode: 'dev', authMethod, entry: 'mcp',
});

describe('OPEND-8249 MCP caller_source metrics and structured invalid_input logs', () => {
  it('splits internal_pilot vs external_mcp on route-less counters without polluting HTTP histograms', async () => {
    assert.equal(resolveMcpCallerSource('pilot_turn'), 'internal_pilot');
    for (const auth of ['oauth_bearer', 'pat', { authMethod: 'oidc_jwt' }, { authMethod: 'dev_bypass' }]) assert.equal(resolveMcpCallerSource(auth), 'external_mcp');
    assert.deepEqual((httpRequestDurationSeconds as unknown as { labelNames: string[] }).labelNames, ['method', 'route', 'status']);
    assert.deepEqual((mcpToolOutcomesTotal as unknown as { labelNames: string[] }).labelNames, ['product', 'caller_source', 'outcome', 'failure_code']);
    assert.deepEqual((oauthTokenRevocationsTotal as unknown as { labelNames: string[] }).labelNames, ['reason']);
    recordMcpToolOutcome({ product: 'opengame', callerSource: 'external_mcp', outcome: 'error', failureCode: 'invalid_arguments' });
    recordMcpToolOutcome({ product: 'opengame', callerSource: 'internal_pilot', outcome: 'ok' });
    recordOAuthTokenRevocation('refresh_reuse');
    const body = await renderPrometheusMetrics();
    assert.match(body, /opengame_mcp_tool_outcomes_total\{product="opengame",caller_source="external_mcp",outcome="error",failure_code="invalid_input"\}\s+[1-9]/);
    assert.match(body, /opengame_mcp_tool_outcomes_total\{product="opengame",caller_source="internal_pilot",outcome="ok",failure_code="none"\}\s+[1-9]/);
    assert.match(body, /opengame_oauth_token_revocations_total\{reason="refresh_reuse"\}\s+[1-9]/);
    assert.equal(body.includes('rejected_field='), false);
    assert.equal(body.includes('error_message='), false);
  });

  it('extracts safe rejected_field, redacts native credentials, and honors skipMcpToolTracking', async () => {
    const err = new ToolInputError(`Bad field ${['Bearer ', 'tok12345678'].join('')} ${['og_ptt_', 'a1'].join('')} ${['om_gpt_', 'b2'].join('')} ${['sk-amr-', 'c3'].join('')}\nline2`, 'aspectRatio', 'invalid_enum');
    assert.equal(extractRejectedField(err), 'aspectRatio');
    for (const field of ['path', 'file.path', 'compositionPath']) assert.equal(extractRejectedField({ invalid_field: field }), field);
    for (const field of ['pat', 'client_secret', 'accessToken', 'api_key', 'password']) assert.equal(isSensitiveKey(field), true);
    for (const field of ['path', 'file.path', 'compositionPath']) assert.equal(isSensitiveKey(field), false);
    const allowlistedPath = apiRoute('projects', ':id', 'files', '*');
    assert.deepEqual(redactValue({ path: '/preview/secret-token', compositionPath: '/tmp/x', pat: 'x', rejected_field: 'file.path' }), { path: '[REDACTED]', compositionPath: '[REDACTED]', pat: '[REDACTED]', rejected_field: 'file.path' });
    assert.deepEqual(redactValue({ path: allowlistedPath }), { path: allowlistedPath });
    assert.equal(extractRejectedField({ invalid_field: 'client_secret' }), undefined);
    assert.equal(extractRejectedField({ invalid_field: ['og_ptt_', 'leaked'].join('') }), undefined);
    assert.doesNotMatch(sanitizeLogErrorMessage(err), /tok12345678|og_ptt_a1|om_gpt_b2|sk-amr-c3|\n/);
    const records: Array<Record<string, unknown>> = [];
    const logger = createLogger({ level: 'info', sink: (_lvl, line) => { records.push(JSON.parse(line) as Record<string, unknown>); } });
    const dispatcher = new McpToolDispatcher(testConfig(), {}, { logger });
    const skipped = await dispatcher.dispatch('openmotion_get_project', { unexpectedKey: 'bad' }, { auth: makeAuth('session_cookie'), supportsMcpAppsUi: false, skipMcpToolTracking: true });
    assert.equal(skipped.isError, true);
    assert.equal(records.some((entry) => entry.msg === 'mcp_tool_invalid_input'), false);
    const res = await dispatcher.dispatch('openmotion_get_project', { unexpectedKey: 'bad' }, { auth: makeAuth('oauth_bearer'), supportsMcpAppsUi: false, boundSessionId: '00000000-0000-4000-8000-000000008249' });
    assert.equal(res.isError, true);
    const warnLog = records.find((entry) => entry.msg === 'mcp_tool_invalid_input');
    assert.deepEqual({ event: warnLog?.event, caller_source: warnLog?.caller_source, route: warnLog?.route, failure_code: warnLog?.failure_code, session_id: warnLog?.session_id, duration: typeof warnLog?.duration_ms }, { event: 'invalid_input', caller_source: 'external_mcp', route: '/mcp', failure_code: 'invalid_input', session_id: '00000000-0000-4000-8000-000000008249', duration: 'number' });
  });

  it('gates caller_source to MCP error and access logs', async (t) => {
    const lines: Array<Record<string, unknown>> = [];
    const logger = createLogger({ level: 'info', sink: (_lvl, line) => { lines.push(JSON.parse(line) as Record<string, unknown>); } });
    const runtimeRoot = await mkdtemp(path.join(tmpdir(), 'og-8249-api-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));
    const authStore = new InMemoryAuthStore();
    const mcpSessionStore = new InMemoryMcpSessionStore();
    t.mock.method(mcpSessionStore, 'get', async () => { throw new Error('store down'); });
    const { app } = createApiApp({
      config: testConfig({ APP_PRODUCT: 'openmotion' }), db: {} as never, storage: {} as never, queues: {} as never,
      eventBus: { publish: async () => 0, subscribe: async () => async () => {}, checkHealth: async () => true } as never,
      authStore, authCache: new InMemoryAuthCache(),
      mcpSessionStore,
      runtimeRoot, disableWelcomeBootstrap: true, logger,
    });
    assert.equal((await app.request('https://motion.example.test/mcp', { method: 'DELETE', headers: { 'mcp-session-id': '00000000-0000-4000-8000-000000000824' } })).status, 500);
    const tenant = authStore.seedWorkspace({ displayName: 'Owner', role: 'owner' });
    const pat = await createPat(authStore, { workspaceId: tenant.workspace.id, userId: tenant.user.id, role: 'owner', scopes: [...DEFAULT_PAT_SCOPES], authMode: 'dev', authMethod: 'dev_bypass' }, { name: 'test', scopes: [...DEFAULT_PAT_SCOPES] });
    const integrationRoute = apiRoute('integration');
    assert.equal((await app.request(`https://motion.example.test${integrationRoute}`, { headers: { authorization: `Bearer ${pat.token}` } })).status, 200);
    const find = (msg: string, route: string) => lines.find(entry => entry.msg === msg && entry.route === route);
    assert.equal(find('Unhandled API error', '/mcp')?.caller_source, 'external_mcp');
    assert.equal(find('HTTP request completed', '/mcp')?.caller_source, 'external_mcp');
    assert.equal(find('HTTP request completed', integrationRoute)?.caller_source, undefined);
  });
});
