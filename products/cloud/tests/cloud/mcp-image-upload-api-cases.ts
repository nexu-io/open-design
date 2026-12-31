import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { imageUploadPath } from '../../src/mcp/image-upload.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { createPat } from '../../src/auth/pat.ts';
import { generatePkcePair } from '../../src/auth/oidc.ts';
import {
  buildOAuth21Config, exchangeOAuthToken, issueAuthorizationCode, registerOAuthClient, validateAuthorizeRequest,
} from '../../src/auth/oauth21.ts';
import type { createApiFixture } from './api-integration.test.ts';
import { connectMcp } from './signup-grant-api-cases.ts';

export function registerImageUploadCases(fixture: typeof createApiFixture) {
  it('rejects unsigned PUT requests without logging the upload address or authorization', async () => {
    const logs: string[] = [];
    const logger = createLogger({ sink: (_, line) => logs.push(line) });
    const { app } = fixture({ config: { APP_PRODUCT: 'opengame' }, deps: { logger } });
    const res = await app.request(imageUploadPath, { method: 'PUT' });
    assert.equal(res.status, 403);
    assert.ok(logs.some(line => line.includes('mcp_image_upload')));
    assert.ok(logs.every(line => !line.includes(imageUploadPath)));
  });

  it('keeps old MCP grants usable through refresh and enables only image uploads after fresh consent', async () => {
    const { app, authStore, config, enqueued } = fixture({ config: { APP_PRODUCT: 'opengame' } });
    const cfg = buildOAuth21Config(config);
    const workspaceId = config.DEV_WORKSPACE_ID;
    const userId = config.DEV_USER_ID;
    authStore.seedWorkspace({ workspaceId, userId, role: 'editor', slug: 'media', name: 'Media' });
    const redirectUri = 'http://127.0.0.1:43491/callback';
    const { client_id: clientId } = await registerOAuthClient(authStore, {
      redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', client_name: 'Image uploader',
    });
    const grant = async (scope?: string) => {
      const { codeVerifier, codeChallenge } = generatePkcePair();
      const validated = await validateAuthorizeRequest(authStore, cfg, {
        clientId, redirectUri, codeChallenge, codeChallengeMethod: 'S256', responseType: 'code', scope,
      });
      const { code } = await issueAuthorizationCode(authStore, {
        workspaceId, userId, role: 'editor', authMethod: 'session_cookie', authMode: 'dev', scopes: cfg.supportedScopes,
      }, validated);
      return exchangeOAuthToken(authStore, cfg, { grantType: 'authorization_code', clientId, code, redirectUri, codeVerifier });
    };
    const previous = 'mcp:tools assets:read media:generate projects:read projects:write';
    const old = await grant(previous);
    const name = 'openmotion_assets_use';
    const args = { action: 'confirm_upload', requestId: 'image', uploadId: randomUUID() };
    const checkOld = async (token: string) => {
      const call = await connectMcp(app, { Authorization: 'Bearer ' + token });
      assert.deepEqual((await call(name, { action: 'jobs' })).structuredContent.jobs, []);
      const denied = (await call(name, args)).structuredContent.error;
      assert.equal(denied.code, 'INSUFFICIENT_SCOPE');
      assert.match(denied.message, /Reauthorize.*assets:write/);
    };
    const pat = await createPat(authStore, {
      workspaceId, userId, role: 'editor', authMethod: 'session_cookie', authMode: 'dev', scopes: cfg.supportedScopes,
    }, { name: 'Old media client', scopes: previous.split(' ') });
    await checkOld(pat.token);
    await checkOld(old.access_token);
    const rotated = await exchangeOAuthToken(authStore, cfg, {
      grantType: 'refresh_token', refreshToken: old.refresh_token, clientId,
    });
    assert.equal(rotated.scope, previous);
    await checkOld(rotated.access_token);
    const upgraded = await grant();
    assert.equal(upgraded.scope, previous + ' assets:write');
    const call = await connectMcp(app, { Authorization: 'Bearer ' + upgraded.access_token });
    assert.deepEqual((await call(name, { action: 'jobs' })).structuredContent.jobs, []);
    const wrongOwner = (await call(name, args)).structuredContent.error;
    assert.equal(wrongOwner.code, 'FORBIDDEN');
    assert.match(wrongOwner.message, /workspace/);
    for (const extra of [{ workspaceId }, { sourcePath: 'cover.png' }, { targetAssetId: randomUUID() }]) {
      assert.equal((await call(name, { ...args, ...extra })).isError, true);
    }
    await checkOld(rotated.access_token);
    await checkOld(pat.token);
    assert.equal(enqueued.length, 0);
  });
}
