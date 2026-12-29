import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { McpToolDispatcher, type McpDomainPorts } from '../../src/mcp/tool-dispatcher.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { GatewayError } from '../../src/services/model-gateway.ts';
import type { V2ToolCallFinishedProps } from '../../tracking/v2/contract.ts';
import { InMemoryAuthStore, createPat } from '../../src/auth/index.ts';
import { InMemoryMcpSessionStore, createMcpHttpRoutes } from '../../src/mcp/index.ts';
import { callTool, makeConfig } from './mcp-pilot-turn.fixture.ts';

const auth: AuthContext = {
  authMode: 'oidc', authMethod: 'oauth_bearer', entry: 'mcp', role: 'editor',
  userId: 'user-1', workspaceId: 'workspace-1', scopes: ['mcp:tools', 'assets:read', 'media:generate'],
};
const jobId = '00000000-0000-4000-8000-000000000001';
const status = { action: 'status', jobId };
const generate = {
  action: 'generate', requestId: 'test-request', model: 'opendesign:magi-2',
  modality: 'video', mode: 'text-to-video', prompt: 'A cloudy sunrise',
};
const failed = { jobId, state: 'failed', errorCode: 'insufficient_balance', error: 'Not enough credits' };

function setup(handleAssetsUse: NonNullable<McpDomainPorts['assets']>['handleAssetsUse']) {
  const reports: V2ToolCallFinishedProps[] = [];
  const cloudTracking = createCloudTracking('test', { NODE_ENV: 'test' });
  cloudTracking.trackToolCallFinished = (_actor, props) => { reports.push(props); return true; };
  const dispatcher = new McpToolDispatcher(makeConfig(), { assets: { handleAssetsUse } }, { cloudTracking });
  return {
    reports,
    call: (args: Record<string, unknown>, actor = auth) =>
      dispatcher.dispatch('openmotion_assets_use', args, { auth: actor, supportsMcpAppsUi: false }),
  };
}

describe('External MCP generation balance refusal', () => {
  it('distinguishes queued submission from failed status and replay, preserving job details', async () => {
    const { call, reports } = setup(async (_actor, args) => {
      if (args.action === 'status') return { job: failed };
      return args.requestId === generate.requestId
        ? { job: { jobId, state: 'queued' }, replayed: false }
        : { job: failed, replayed: true };
    });
    assert.equal((await call(generate)).isError, undefined);
    for (const args of [status, { ...generate, requestId: 'failed-request' }]) {
      const result = await call(args);
      assert.equal(result.isError, true);
      assert.deepEqual(result.structuredContent?.job, failed);
      if (args.action === 'generate') assert.equal(result.structuredContent?.replayed, true);
      assert.partialDeepStrictEqual(result.structuredContent, {
        error: { code: 'insufficient_balance', status: 402, retryable: false, stopBatch: true },
      });
      const text = result.content[0];
      assert.equal(text.type, 'text');
      assert.deepEqual(JSON.parse(text.text), result.structuredContent);
      assert.match(text.text, /insufficient_balance.*Stop submitting.*check available credits.*confirmation/);
    }
    assert.deepEqual(reports.map(r => [r.outcome, r.failure_code, r.failure_category]), [
      ['success', undefined, undefined],
      ['failure', 'insufficient_balance', 'user'],
      ['failure', 'insufficient_balance', 'user'],
    ]);
  });

  it('returns the stop signal through the HTTP MCP endpoint with a personal access token', async () => {
    const config = makeConfig();
    const store = new InMemoryAuthStore();
    const { user, workspace } = store.seedWorkspace({ displayName: 'Media tester' });
    const pat = await createPat(store, {
      ...auth, userId: user.id, workspaceId: workspace.id, role: 'owner', entry: 'web', authMethod: 'session_cookie',
    }, { name: 'Check media', scopes: ['mcp:tools', 'assets:read', 'media:generate'] });
    const dispatcher = new McpToolDispatcher(config, { assets: {
      async handleAssetsUse(actor, args) {
        assert.equal(actor.authMethod, 'pat');
        if (args.action === 'status') return { job: failed };
        throw new GatewayError('insufficient_balance', undefined, { status: 402 });
      },
    } });
    const app = createMcpHttpRoutes({
      config, dispatcher, sessionStore: new InMemoryMcpSessionStore(), auth: { config, store },
    });
    for (const args of [status, generate]) {
      const { result } = await callTool(app, pat.token, 'openmotion_assets_use', args, null);
      assert.equal(result.isError, true);
      assert.partialDeepStrictEqual(result.structuredContent, {
        error: { code: 'insufficient_balance', retryable: false, stopBatch: true },
      });
    }
  });

  it('stops on confirmed remote failures while keeping uncertain or recoverable jobs unchanged', async () => {
    const remote = { ...failed, remoteId: 'upstream-id', remoteTerminal: true };
    const lookup = (job: object) => setup(async () => ({ job })).call;
    for (const args of [status, generate]) {
      const job = { ...remote, result: { error: { retryable: false, outcomeUnknown: false } } };
      const result = await lookup(job)(args);
      assert.equal(result.isError, true);
      assert.partialDeepStrictEqual(result.structuredContent, { job, error: { stopBatch: true, retryable: false } });
    }
    for (const flags of [
      { savePending: true }, { outcomeUnknown: true }, { retryable: true },
      { result: { error: { retryable: true } } },
      { remoteTerminal: false, result: { error: { outcomeUnknown: true } } },
    ]) {
      assert.equal((await lookup({ ...remote, ...flags })(status)).isError, undefined);
    }
  });

  it('stops pre-enqueue refusals without reflecting upstream text', async () => {
    const { call, reports } = setup(async () => {
      throw new GatewayError('insufficient_balance', 'PRIVATE', { status: 402 });
    });
    const result = await call(generate);
    assert.equal(result.isError, true);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
    const text = result.content[0];
    assert.equal(text.type, 'text');
    assert.deepEqual(JSON.parse(text.text), result.structuredContent);
    assert.partialDeepStrictEqual(result.structuredContent, {
      error: { code: 'insufficient_balance', status: 402, applied: false, outcomeUnknown: false, retryable: false, stopBatch: true },
    });
    assert.equal(reports.length, 1);
    assert.equal(reports[0].failure_category, 'user');
  });

  it('keeps the billing handoff from a synchronous cloud refusal and ignores unrelated 402s', async () => {
    const refuse = (reason: string) => setup(async () => {
      throw new CloudError('FORBIDDEN', 'Check billing', {
        status: 402, applied: false, retryable: false,
        details: { reason, topupUrl: 'https://example.test/billing' },
      });
    }).call(generate);
    const result = await refuse('insufficient_balance');
    assert.equal(result.isError, true);
    assert.partialDeepStrictEqual(result.structuredContent, {
      error: { stopBatch: true, retryable: false, details: { topupUrl: 'https://example.test/billing' } },
    });
    assert.doesNotMatch(JSON.stringify(await refuse('quota_exceeded')), /stopBatch/);
  });

  it('leaves non-balance failures, other callers, uncertain outcomes and missing scopes alone', async () => {
    const { call } = setup(async () => ({ job: failed }));
    assert.equal((await call(status, { ...auth, entry: 'web', authMethod: 'session_cookie' })).isError, undefined);
    const denied = await call(status, { ...auth, scopes: ['mcp:tools'] });
    assert.partialDeepStrictEqual(denied.structuredContent, { error: { status: 403 } });
    const other = setup(async () => ({ job: { ...failed, errorCode: 'invalid_request' } }));
    assert.equal((await other.call(status)).isError, undefined);
    const pending = setup(async () => ({ job: { ...failed, result: { error: { outcomeUnknown: true } } } }));
    assert.equal((await pending.call(status)).isError, undefined);
    const outage = setup(async () => { throw new GatewayError('insufficient_balance', 'Unavailable', { status: 503 }); });
    const unavailable = await outage.call(generate);
    assert.partialDeepStrictEqual(unavailable.structuredContent, { error: { status: 503 } });
    assert.doesNotMatch(JSON.stringify(unavailable), /stopBatch/);
    const unknown = setup(async () => { throw new GatewayError('insufficient_balance', 'Unknown', { outcomeUnknown: true }); });
    const result = await unknown.call(generate);
    assert.partialDeepStrictEqual(result.structuredContent, { error: { applied: 'unknown', outcomeUnknown: true } });
    assert.doesNotMatch(JSON.stringify(result), /stopBatch/);
  });
});
