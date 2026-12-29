import { registerMediaQuoteCases } from './media-quote-api-cases.ts';
import { externalMediaTools } from '../../shared/external-media-mcp.ts';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { SESSION_COOKIE_NAME, createBrowserSession } from '../../src/auth/index.ts';
import { AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { generateDeterministicPng } from '../../src/services/mock-model-adapter.ts';
import { clearMediaBalanceCircuit, isMediaBalanceCircuitOpen, tripMediaBalanceCircuit } from '../../src/services/media-balance-circuit.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { accountPaths, phaseOneCallPath } from '../../gateway/account-paths.ts';
import { exerciseDesignImport } from './external-design-import-cases.ts';
import { registerAuthCacheCases } from './auth-cache-api-cases.ts';
import type { createApiFixture as createFixture } from './api-integration.test.ts';
import type { createLogger } from '../../src/infra/logger.ts';

export async function connectMcp(app: ReturnType<typeof createFixture>['app'], headers: Record<string, string>) {
  let id = 0;
  let sessionId: string | null = null;
  const request = (method: string, params: Record<string, unknown>) => app.request('/mcp', {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  const initialized = await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'read-ownership-test', version: '1.0.0' },
  });
  assert.equal(initialized.status, 200);
  sessionId = initialized.headers.get('mcp-session-id');
  assert.ok(sessionId);
  return async (name: string, args: Record<string, unknown>) => {
    const response = await request('tools/call', { name, arguments: args });
    assert.equal(response.status, 200, name);
    const payload = await response.json();
    assert.ok(payload.result, name);
    return payload.result;
  };
}

export function registerAccountApiCases(createApiFixture: typeof createFixture, logger: ReturnType<typeof createLogger>, product: string) {
  it('imports a pinned workspace image through hosted MCP and references it from Design HTML', async t => {
    await exerciseDesignImport(t, createApiFixture, product, connectMcp);
  });
  registerAuthCacheCases(createApiFixture, product);
  registerSignupGrantCases(createApiFixture, logger, product);
  registerMediaQuoteCases(createApiFixture, product, connectMcp);
}

function registerSignupGrantCases(createApiFixture: typeof createFixture, logger: ReturnType<typeof createLogger>, product: string) {
  it('replays the original MCP signup job after exhaustion and leaves reference edits on ordinary funding', async (t) => {
    const { app, queues, pgClient, gateway, library, config: { DEV_WORKSPACE_ID: workspaceId } } = createApiFixture();
    const enqueue = t.mock.method(queues, 'enqueueMediaGenerate', async () => undefined);
    const models = await gateway.listMediaModels({ workspaceId });
    t.mock.method(gateway, 'listMediaModels', async () => models.map(m => ({ ...m, source: 'live', maxInputImages: 1 })));
    let imageToImage = false;
    let exhausted = false;
    let included = false;
    let hasWalletBalance = false;
    let reads = 0;
    Object.assign(gateway, { getBillingSummary: async () => {
      reads++;
      return {
        plan: included ? 'plus' : 'free', mediaEntitlement: included ? 'included' : 'not-included', hasBalance: hasWalletBalance || !exhausted, hasWalletBalance,
        signupGrantUsage: {
          enabled: true, defaultImageModelId: 'mock-image-1',
          models: [{ publicModelId: 'mock-image-1', requestKind: 'image_generations',
            ...(imageToImage ? { imageToImage, maxInputImages: 1, maxOutputImages: 1 } : {}),
            parameters: { size: { defaultValue: '1K', allowedValues: ['1K'] } },
          }],
          status: exhausted ? 'exhausted' : 'active', balanceUsd: exhausted ? '0' : '0.02', expiresAt: null,
        },
      };
    } });
    const call = await connectMcp(app, {});
    const inspected = await call(externalMediaTools[0].name, { action: 'inspect' });
    const provider = inspected.structuredContent.providers[0];
    assert.equal(provider.signupGrantState, 'active');
    assert.equal(provider.signupGrantCoversLite, false);
    assert.deepEqual(provider.entitledModelIds, ['opendesign:mock-image-1']);
    assert.ok(!JSON.stringify(inspected).includes('0.02'));
    const generate = (extra = {}) => call(externalMediaTools[1].name, {
      action: 'generate', requestId: 'mcp-signup-once', model: 'opendesign:mock-image-1', modality: 'image', prompt: 'Yellow flower', ...extra,
    });
    const accepted = await generate();
    assert.ok(!accepted.isError, JSON.stringify(accepted));
    assert.equal((pgClient.rows('jobs')[0].input_payload as Record<string, unknown>).requireSignupGrant, true);
    exhausted = true;
    const beforeReplay = reads;
    const replay = await generate();
    assert.ok(!replay.isError, JSON.stringify(replay));
    assert.equal(replay.structuredContent.job.id, accepted.structuredContent.job.id);
    assert.equal(reads, beforeReplay);
    assert.equal((await generate({ prompt: 'New input' })).isError, true);
    assert.equal((await generate({ requestId: 'after-exhaustion' })).isError, true);
    assert.equal(enqueue.mock.callCount(), 1);
    exhausted = false;
    const assetId = randomUUID();
    const versionId = randomUUID();
    const bytes = generateDeterministicPng('flower.png');
    const shelf = library.seed('frames', 'flower.png', bytes, 'image/png');
    pgClient.seed('assets', {
      id: assetId, workspace_id: workspaceId, modality: 'image', current_version_id: versionId, trashed: false,
    });
    pgClient.seed('asset_versions', {
      id: versionId, asset_id: assetId, workspace_id: workspaceId, filename: 'flower.png', mime_type: 'image/png',
      sha256: createHash('sha256').update(bytes).digest('hex'), size_bytes: bytes.length,
      shelf_project_id: shelf.projectId, shelf_path: shelf.path, shelf_revision: shelf.revision, shelf_etag: shelf.etag,
    });
    const edit = await generate({ requestId: 'ordinary-edit', references: [{ assetId, versionId }] });
    assert.ok(!edit.isError, JSON.stringify(edit));
    assert.equal((pgClient.rows('jobs')[1].input_payload as Record<string, unknown>).requireSignupGrant, undefined);
    const larger = { requestId: 'ordinary-2k', parameters: { aspect_ratio: '16:9', resolution: '2K' } };
    const restricted = await generate({ ...larger, requireSignupGrant: true });
    assert.equal(restricted.isError, true);
    assert.equal(enqueue.mock.callCount(), 2);
    const ordinary = await generate(larger);
    assert.equal(ordinary.isError, true);
    assert.equal(ordinary.structuredContent.error.code, 'signup_grant_restricted');
    assert.equal(ordinary.structuredContent.error.retryable, false);
    assert.match(ordinary.content[0].text, /size: 1K .default: 1K/);
    assert.equal(enqueue.mock.callCount(), 2);
    included = true;
    hasWalletBalance = true;
    const paidLarge = await generate(larger);
    assert.ok(!paidLarge.isError, JSON.stringify(paidLarge));
    included = false;
    hasWalletBalance = false;
    assert.equal((pgClient.rows('jobs')[2].input_payload as Record<string, unknown>).requireSignupGrant, undefined);
    assert.equal(enqueue.mock.callCount(), 3);
    const versionEdit = { requestId: 'version-edit', assetId, parentVersionId: versionId };
    assert.equal((await generate({ ...versionEdit, requireSignupGrant: true })).isError, true);
    assert.equal(enqueue.mock.callCount(), 3);
    const nextVersion = await generate(versionEdit);
    assert.ok(!nextVersion.isError, JSON.stringify(nextVersion));
    const payload = pgClient.rows('jobs')[3].input_payload as Record<string, unknown>;
    assert.equal(payload.requireSignupGrant, undefined);
    assert.equal(payload.parentVersionId, versionId);
    assert.equal(enqueue.mock.callCount(), 4);
    included = true;
    hasWalletBalance = true;
    const paid = await generate({ requestId: 'paid-with-active-grant' });
    assert.ok(!paid.isError, JSON.stringify(paid));
    assert.equal((pgClient.rows('jobs')[4].input_payload as Record<string, unknown>).requireSignupGrant, undefined);
    const explicit = await generate({ requestId: 'explicit-grant-only', requireSignupGrant: true });
    assert.ok(!explicit.isError, JSON.stringify(explicit));
    assert.equal((pgClient.rows('jobs')[5].input_payload as Record<string, unknown>).requireSignupGrant, true);

    const references = [{ assetId, versionId }];
    const pinned = { requestId: 'pinned-grant', references, requireSignupGrant: true };
    assert.equal((await generate(pinned)).isError, true, 'legacy offers cannot fund pinned inputs');
    imageToImage = true;
    const ordinaryPaid = await generate({ requestId: 'paid-reference', references });
    assert.ok(!ordinaryPaid.isError, JSON.stringify(ordinaryPaid));
    assert.equal((pgClient.rows('jobs')[6].input_payload as Record<string, unknown>).requireSignupGrant, undefined);
    included = false;
    hasWalletBalance = false;
    for (const requireSignupGrant of [true, false]) {
      for (const extra of [{ parameters: { images: ['raw'] } }, { parameters: { n: 2 } },
        { references: [...references, ...references] }, { parameters: { resolution: '2K', aspect_ratio: '16:9' } }]) {
        const invalid = await generate({ ...pinned, requireSignupGrant, ...extra });
        assert.equal(invalid.isError, true, JSON.stringify(invalid));
      }
    }
    assert.equal(enqueue.mock.callCount(), 7);
    await tripMediaBalanceCircuit(workspaceId);
    t.after(() => clearMediaBalanceCircuit(workspaceId));
    const pinnedJob = await generate(pinned);
    assert.ok(!pinnedJob.isError, JSON.stringify(pinnedJob));
    const auto = await generate({ requestId: 'implicit-pinned', references });
    assert.ok(!auto.isError, JSON.stringify(auto));
    assert.equal(await isMediaBalanceCircuitOpen(workspaceId), true);
    included = true;
    const blockedPaid = await generate({ requestId: 'blocked-paid', references });
    assert.equal(blockedPaid.structuredContent.error.status, 402);
    included = false;
    await clearMediaBalanceCircuit(workspaceId);
    for (const row of pgClient.rows('jobs').slice(7)) {
      const job = row.input_payload as { requireSignupGrant: boolean; references: { versionId: string }[] };
      assert.equal(job.requireSignupGrant, true);
      assert.equal(job.references[0].versionId, versionId);
    }
    exhausted = true;
    const replayReads = reads;
    assert.equal((await generate(pinned)).structuredContent.job.id, pinnedJob.structuredContent.job.id);
    assert.equal(reads, replayReads);
    assert.equal((await generate({ ...pinned, references: [] })).isError, true);
    assert.equal((await generate({ ...pinned, requestId: 'exhausted-pinned' })).isError, true);
    assert.equal(enqueue.mock.callCount(), 9);
  });

  it('serves the hosted signup offer anonymously and refreshes the same AMR gift after an image job', async (t) => {
    const upstream = new Hono();
    const internalToken = randomUUID();
    const appUserId = 'signup-app-user';
    const authUserId = 'signup-auth-user';
    const externalWorkspaceId = 'signup-personal-workspace';
    const memberId = 'signup-workspace-member';
    const defaultModel = {
      publicModelId: 'public-signup-image',
      modelId: 'signup-image',
      requestKind: 'image_generations',
      parameters: { quality: { defaultValue: 'low', allowedValues: ['low'] } },
    };
    const textModel = { publicModelId: 'public-signup-text', requestKind: 'chat_completions' };
    const offer = { enabled: true, defaultImageModelId: defaultModel.publicModelId, models: [defaultModel, textModel] };
    const expiresAt = '2099-01-01T00:00:00.000Z';
    let balanceUsd = '0.1000';
    let billingReads = 0;
    let submitted = 0;
    let origin: string;
    const output = generateDeterministicPng('signup-image');

    upstream.get('/api/v1/media/signup-grant-usage', (c) => {
      assert.equal(c.req.header('authorization'), undefined);
      assert.equal(c.req.header('cookie'), undefined);
      assert.equal(c.req.header('x-internal-token'), undefined);
      return c.json({ ...offer, balanceUsd, grantId: 'private-gift-id' });
    });
    upstream.get('/api/internal/identity/:authUserId', (c) => {
      assert.equal(c.req.header('x-internal-token'), internalToken);
      assert.equal(c.req.param('authUserId'), authUserId);
      assert.equal(c.req.query('workspaceId'), externalWorkspaceId);
      return c.json({
        active: true, status: 'active', authUserId, appUserId,
        email: 'signup@example.test', name: 'Signup User', image: null,
        workspace: {
          workspaceId: externalWorkspaceId, workspaceMemberId: memberId,
          workspaceName: 'Personal', workspaceType: 'personal', role: 'owner',
          lifecycleState: 'active', effectiveWriteAccess: 'writable',
        },
      });
    });
    upstream.get('/api/internal/billing/summary/:appUserId', (c) => {
      billingReads++;
      assert.equal(c.req.header('x-internal-token'), internalToken);
      assert.equal(c.req.header('x-vela-workspace-id'), externalWorkspaceId);
      assert.equal(c.req.query('workspaceId'), externalWorkspaceId);
      assert.equal(c.req.param('appUserId'), appUserId);
      return c.json({
        membershipTier: null,
        balanceUsd,
        signupGrantUsage: { ...offer, status: 'active', balanceUsd, expiresAt, grantId: 'private-gift-id' },
      });
    });
    upstream.get('/api/v1/media/models', (c) => {
      assert.equal(c.req.header('x-internal-token'), internalToken);
      assert.equal(c.req.header('x-vela-workspace-id'), externalWorkspaceId);
      assert.equal(c.req.header('x-workspace-member-id'), memberId);
      assert.equal(c.req.header('x-vela-product-app-user-id'), appUserId);
      return c.json({
        models: [{
          model: defaultModel.modelId, kind: 'image', image_access: 'grant',
          capabilities: { quality: { values: ['low', 'high'], default: 'low' }, sizes: ['1024x1024'], edits: false, max_input_images: 0 },
        }],
      });
    });
    upstream.post('/api/v1/media/images/generations', async (c) => {
      assert.equal(c.req.header('x-internal-token'), internalToken);
      assert.equal(c.req.header('authorization'), undefined);
      assert.equal(c.req.header('x-workspace-team-id'), externalWorkspaceId);
      assert.equal(c.req.header('x-workspace-member-id'), memberId);
      assert.equal(c.req.header('x-vela-product-app-user-id'), appUserId);
      assert.equal(c.req.header('x-workspace-role'), 'owner');
      assert.equal(c.req.header('x-workspace-lifecycle-state'), 'active');
      assert.ok(c.req.header('idempotency-key'));
      const request = await c.req.json();
      assert.equal(c.req.header('x-vela-require-signup-grant'), 'true');
      assert.equal(request.model, defaultModel.modelId);
      assert.equal(request.size, '1024x1024');
      assert.equal(request.quality, 'low');
      if (submitted) {
        return c.json({ error: 'invalid_request', issues: [
          { path: 'quality', message: 'quality is not available for signup credit' },
        ] }, 403);
      }
      submitted++;
      return c.json({ task_id: 'trial-image-task' }, 202);
    });
    upstream.get('/api/v1/media/images/tasks/trial-image-task', (c) => {
      balanceUsd = '0.0850';
      return c.json({
        status: 'succeeded',
        assets: [{ asset_id: 'trial-output', url: `${origin}/trial-output.png`, mime_type: 'image/png' }],
      });
    });
    upstream.get('/trial-output.png', (c) => {
      assert.equal(c.req.header('x-internal-token'), undefined);
      return c.body(new Uint8Array(output), 200, { 'Content-Type': 'image/png' });
    });

    const amr = serve({ fetch: upstream.fetch, hostname: '127.0.0.1', port: 0 });
    t.after(() => new Promise<void>((resolve, reject) => {
      amr.close((error) => error ? reject(error) : resolve());
    }));
    await new Promise<void>((resolve, reject) => {
      amr.once('listening', resolve);
      amr.once('error', reject);
    });
    const address = amr.address();
    assert.ok(address && typeof address !== 'string');
    origin = `http://127.0.0.1:${address.port}`;

    const gateway = new OpenDesignModelGateway({
      apiUrl: origin, linkUrl: origin, internalToken, billingSyncEnabled: true, fetcher: fetch,
    });
    const amrIdentity = new AmrIdentityClient({ apiUrl: origin, internalToken });
    const { app, authStore, db, storage, library, eventBus, config, pgClient } = createApiFixture({
      config: { AUTH_MODE: 'oidc', APP_PRODUCT: product },
      deps: { gateway, amrIdentity },
    });

    const guest = await app.request(accountPaths.signupOffer, {
      headers: { Cookie: 'fake-cookie=untrusted' },
    });
    assert.equal(guest.status, 200);
    assert.equal(guest.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await guest.json(), { ...offer, models: [defaultModel] });
    assert.equal((await app.request(accountPaths.summary)).status, 401);
    assert.equal(billingReads, 0);

    const membership = await authStore.projectAmrUserAndWorkspace({
      appUserId, oidcSub: authUserId, email: 'signup@example.test', displayName: 'Signup User',
      avatarUrl: null, externalWorkspaceId, workspaceName: 'Personal', role: 'owner',
    });
    const workspaceId = membership.workspace.id;
    const session = await createBrowserSession(authStore, { userId: membership.user.id, workspaceId });
    const headers = { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` };

    const summary = await app.request(accountPaths.summary, { headers });
    assert.equal(summary.status, 200);
    assert.equal(summary.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual((await summary.json()).billing.signupGrantUsage, {
      ...offer, status: 'active', balanceUsd: '0.1000', expiresAt,
    });

    const worker = {
      db, storage, library, eventBus, gateway, logger: logger, workerId: 'signup-media-test',
      generateThumbnailBuffer: async () => null,
    };
    async function generate(quality: string, requestId = `signup-image-${quality}`, pinned = true) {
      const response = await app.request(phaseOneCallPath, {
        method: 'POST',
        headers: { ...headers, Origin: config.APP_PUBLIC_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: externalMediaTools[1].name, channel: 'gui', arguments: { action: 'generate',
          modality: 'image', model: `opendesign:${defaultModel.modelId}`, prompt: 'Yellow flower',
          requestId, ...(pinned ? { requireSignupGrant: true } : {}), parameters: { size: '1024x1024', quality },
        } }),
      });
      const body = await response.json();
      if (!pinned) {
        assert.equal(response.status, 403, JSON.stringify(body));
        assert.match(JSON.stringify(body), /signup_grant_restricted/);
        return { state: 'restricted' };
      }
      if (quality === 'high') {
        assert.equal(response.status, 403, JSON.stringify(body));
        assert.match(JSON.stringify(body), /quality: low .default: low/);
        assert.match(JSON.stringify(body), /signup_grant_restricted/);
        return { state: 'restricted' };
      }
      assert.equal(response.status, 200, JSON.stringify(body));
      return processMediaGenerateJob(worker, 'generate_media', { jobId: body.job.id, workspaceId });
    }

    assert.equal((await generate('low', 'missing-grant-pin', false)).state, 'restricted');
    assert.equal(pgClient.rows('jobs').length, 0);
    assert.equal(submitted, 0);
    assert.equal((await generate('low')).state, 'completed');
    const updated = await app.request(accountPaths.refreshSummary, { headers });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).billing.signupGrantUsage.balanceUsd, '0.0850');
    assert.equal(billingReads, 3);
    assert.equal((await generate('high')).state, 'restricted');
    assert.equal(pgClient.rows('jobs').length, 1);
    assert.equal(submitted, 1);
    assert.equal(balanceUsd, '0.0850');

    // The upstream rules may change after admission. Recover the public offer for legacy errors.
    await assert.rejects(generate('low', 'legacy-rejection'), /quality: low \(default: low\)/);
    assert.equal(pgClient.rows('jobs')[1].error_code, 'signup_grant_restricted');
  });

}
