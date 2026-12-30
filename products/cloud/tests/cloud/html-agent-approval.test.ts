import { runtimeEnv } from '../../shared/runtime-env.ts';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Hono } from 'hono';
import { Redis } from 'ioredis';
import { sha256Canonical } from '../../shared/idempotency-key.ts';
import { LocalPublishApprovalStore, PublishApprovals, publishApprovalPath } from '../../shared/publish-approval.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { publishApprovalRoutes } from '../../src/routes/publish-approval.ts';
import { createHtmlApprovalGate, type HtmlApprovalRequest } from '../../src/services/html-community/agent-approval.ts';
import { createCloudHtmlArtifactPublisher } from '../../src/services/html-community/cloud-publisher.ts';
import { HtmlCommunityService } from '../../src/services/html-community/service.ts';
import { RedisPublishApprovalStore, requireCloudPublishApproval } from '../../src/services/publish-approval.ts';
import { createInMemoryHtmlCommunityStore } from './html-community-test-store.ts';

const origin = 'https://studio.example.test';
const auth: AuthContext = {
  userId: 'owner', appUserId: 'author', workspaceId: 'workspace', authMode: 'oidc', authMethod: 'oauth_bearer',
  scopes: ['projects:write', 'mcp:tools'], role: 'editor',
};
const browser: AuthContext = { ...auth, authMethod: 'session_cookie' };
const htmlContent = '<!doctype html><title>Orbit</title><main>Orbit</main>';
const request: HtmlApprovalRequest = {
  auth, action: 'publish', submissionId: 'upload-1', title: 'Orbit', visibility: 'public',
  contentHash: sha256Canonical(htmlContent),
};
const navigation = {
  Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1',
};

function harness(approvals = new PublishApprovals(new LocalPublishApprovalStore())) {
  const gate = createHtmlApprovalGate(approvals, origin);
  const app = (actor: AuthContext) => new Hono<AuthEnv>().route(publishApprovalPath,
    publishApprovalRoutes(approvals, async (c, next) => {
      c.set('auth', actor);
      await next();
    }, origin));
  const decide = (url: string, actor = browser, headers: Record<string, string> = {}, decision = 'approve') =>
    app(actor).request(url, { method: 'POST', headers: { ...navigation, ...headers }, body: new URLSearchParams({ decision }) });
  async function pending(input = request) {
    const response = await gate(input);
    assert.equal(response.status, 'required');
    assert.equal(response.result.applied, false);
    assert.equal(response.result.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.equal(response.result.approvalUrl, origin + publishApprovalPath + '/' + response.result.approvalId);
    return response.result;
  }
  return { app, decide, gate, pending };
}

test('HTML approval precedes submission, snapshot and quota changes', async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'html-approval-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = createInMemoryHtmlCommunityStore();
  const publisher = createCloudHtmlArtifactPublisher({ dataDir, shareOrigin: 'https://share.example.test' });
  const service = new HtmlCommunityService({ store, publisher });
  const writes = t.mock.method(store, 'upsertSubmission');
  const snapshots = t.mock.method(publisher, 'publishBundle');
  const stats = t.mock.method(store, 'incrementStats');
  const viewer = { signedIn: true, userId: auth.appUserId!, handle: 'owner', displayName: 'Owner' };
  const { gate, decide } = harness();
  const publish = async (approvalId?: string) => {
    const check = await gate({ ...request, approvalId });
    if (check.status === 'approved') {
      await service.uploadAndDeploy(viewer, { title: request.title, htmlContent, visibility: request.visibility });
    }
    return check;
  };
  const first = await publish();
  assert.equal(first.status, 'required');
  const { approvalId, approvalUrl } = first.result;
  assert.deepEqual(await publish(approvalId), first);
  assert.equal((await decide(approvalUrl)).status, 200);
  assert.deepEqual([writes.mock.callCount(), snapshots.mock.callCount(), stats.mock.callCount()], [0, 0, 0]);
  assert.deepEqual(await readdir(dataDir), []);
  assert.equal(await store.countAuthorDailyDeploys(viewer.userId, 0), 0);
  assert.equal(await store.countAuthorPublicLinks(viewer.userId), 0);
  const results = await Promise.all(Array.from({ length: 8 }, () => publish(approvalId)));
  assert.equal(results.filter(result => result.status === 'approved').length, 1);
  assert.equal((await publish(approvalId)).status, 'required');
  assert.equal(writes.mock.callCount(), 1);
  assert.equal(snapshots.mock.callCount(), 1);
  assert.equal(await store.countAuthorDailyDeploys(viewer.userId, 0), 1);
  assert.equal(await store.countAuthorPublicLinks(viewer.userId), 1);
});

test('HTML approval binds the owner, workspace, action, work, version and audience', async () => {
  const { decide, pending, gate } = harness();
  const { approvalId, approvalUrl } = await pending();
  assert.equal((await decide(approvalUrl)).status, 200);
  const changes: Partial<HtmlApprovalRequest>[] = [
    { auth: { ...auth, userId: 'other' } }, { auth: { ...auth, workspaceId: 'other' } },
    { auth: { ...auth, appUserId: 'other' } }, { action: 'submit' }, { action: 'withdraw' }, { submissionId: 'upload-2' },
    { title: 'New title' }, { contentHash: sha256Canonical('changed') },
    { visibility: 'private' }, { visibility: 'unlisted' },
  ];
  for (const change of changes) {
    assert.notEqual((await pending({ ...request, ...change, approvalId })).approvalId, approvalId);
  }
  assert.deepEqual(await gate({ ...request, approvalId }), { status: 'approved' });
  assert.notEqual((await pending({ ...request, approvalId })).approvalId, approvalId);
});

test('Only the owner’s signed-in browser can decide an HTML request', async () => {
  const { app, pending, decide } = harness();
  const { approvalId, approvalUrl } = await pending();
  for (const authMethod of ['pat', 'oauth_bearer', 'oidc_jwt', 'pilot_turn', 'preview_token', 'dev_bypass'] as const) {
    const actor = { ...auth, authMethod, authMode: authMethod === 'dev_bypass' ? 'dev' as const : auth.authMode };
    assert.equal((await app(actor).request(approvalUrl)).status, 401);
    assert.equal((await decide(approvalUrl, actor)).status, 401);
  }
  assert.equal((await decide(approvalUrl, browser, { Authorization: 'Bearer fixture' })).status, 401);
  for (const actor of [
    { ...browser, userId: 'other' }, { ...browser, workspaceId: 'other' }, { ...browser, appUserId: 'other' },
  ]) {
    assert.equal((await app(actor).request(approvalUrl)).status, 404);
    assert.equal((await decide(approvalUrl, actor)).status, 404);
  }
  assert.equal((await decide(approvalUrl, browser, { Origin: 'https://other.example.test' })).status, 403);
  assert.equal((await decide(approvalUrl, browser, { 'Sec-Fetch-User': '' })).status, 403);
  assert.equal((await pending({ ...request, approvalId })).approvalId, approvalId);
  const outcomes = await Promise.all([decide(approvalUrl), decide(approvalUrl)]);
  assert.deepEqual(outcomes.map(response => response.status).sort(), [200, 409]);
});

test('Expired and declined HTML requests require a new decision', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const { pending, decide, app } = harness();
  const declined = await pending();
  const response = await decide(declined.approvalUrl, browser, { 'Accept-Language': 'zh' }, 'decline');
  assert.match(await response.text(), /已拒绝/);
  const fresh = await pending({ ...request, approvalId: declined.approvalId });
  assert.notEqual(fresh.approvalId, declined.approvalId);
  assert.equal((await decide(declined.approvalUrl)).status, 404);
  assert.equal((await decide(fresh.approvalUrl)).status, 200);
  t.mock.timers.tick(fresh.expiresAt - Date.now());
  assert.equal((await app(browser).request(fresh.approvalUrl)).status, 404);
  assert.notEqual((await pending({ ...request, approvalId: fresh.approvalId })).approvalId, fresh.approvalId);
});

test('Pilot can request and retry HTML actions with the same account permissions', async () => {
  const approvals = new PublishApprovals(new LocalPublishApprovalStore());
  const { gate, pending, decide } = harness(approvals);
  const pilot = { ...auth, authMethod: 'pilot_turn' as const };
  for (const action of ['publish', 'submit', 'withdraw'] as const) {
    const input: HtmlApprovalRequest = { ...request, auth: pilot, action, visibility: action === 'withdraw' ? 'unlisted' : 'public' };
    const { approvalId, approvalUrl } = await pending(input);
    assert.equal((await decide(approvalUrl, pilot)).status, 401);
    assert.equal((await decide(approvalUrl)).status, 200);
    assert.deepEqual(await gate({ ...input, approvalId }), { status: 'approved' });
  }
  for (const kind of ['game', 'motion', 'design'] as const) {
    await assert.rejects(requireCloudPublishApproval(approvals, origin, pilot, kind, 'project', 'publish'), { code: 'FORBIDDEN' });
  }
  const restrictions: Partial<AuthContext>[] = [
    { role: 'viewer' }, { scopes: ['projects:read'] }, { effectiveWriteAccess: 'read_only' }, { authMethod: 'preview_token' },
  ];
  for (const change of restrictions) {
    await assert.rejects(gate({ ...request, auth: { ...auth, ...change } }), { code: 'FORBIDDEN' });
  }
  await assert.rejects(gate({ ...request, contentHash: '' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(createHtmlApprovalGate(undefined, origin)(request), { code: 'SERVICE_UNAVAILABLE' });
});

test('HTML confirmation shows the work, action and audience in each Studio locale', async () => {
  const { app, pending, decide } = harness();
  const session = app(browser);
  const labels = {
    en: 'Publish', 'zh-CN': '确认发布', ja: '公開する', ko: '게시', de: 'Veröffentlichen', fr: 'Publier',
    ru: 'Опубликовать', es: 'Publicar', 'pt-BR': 'Publicar', it: 'Pubblica', tr: 'Yayımla',
  };
  const { approvalUrl } = await pending({ ...request, title: '<Orbit & Moon>', submissionId: 'work<1>' });
  for (const [lang, label] of Object.entries(labels)) {
    const response = await session.request(approvalUrl, { headers: { 'Accept-Language': lang } });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(`<html lang="${lang}"`));
    assert.ok(html.includes(`value="approve">${label}</button>`));
    assert.ok(html.includes('&lt;Orbit &amp; Moon&gt;'));
    assert.ok(html.includes('work&lt;1&gt;'));
    assert.ok(html.includes(request.contentHash.slice(0, 12)));
  }
  for (const [action, visibility, button, audience] of [
    ['publish', 'private', '确认发布', '只有你'], ['submit', 'public', '确认投稿', '所有人'],
    ['withdraw', 'unlisted', '确认撤回', '任何持有链接的人'],
  ] as const) {
    const { approvalUrl: url } = await pending({ ...request, action, visibility });
    const headers = { 'Accept-Language': 'en;q=0.3,zh;q=0.9' };
    const page = await (await session.request(url, { headers })).text();
    assert.ok(page.includes(button) && page.includes(audience));
    const accepted = await (await decide(url, browser, headers)).text();
    assert.match(accepted, /已确认/);
    assert.doesNotMatch(accepted, /<form/);
  }
});

test('HTML requests are consumed once across two approval stores', { skip: !runtimeEnv.get('testRedisUrl') }, async () => {
  const one = new Redis(runtimeEnv.get('testRedisUrl')!);
  const two = one.duplicate();
  try {
    const a = harness(new PublishApprovals(new RedisPublishApprovalStore(one)));
    const b = harness(new PublishApprovals(new RedisPublishApprovalStore(two)));
    const { approvalUrl, approvalId } = await a.pending();
    assert.equal((await b.decide(approvalUrl)).status, 200);
    const retry = { ...request, approvalId };
    const results = await Promise.all([a.gate(retry), b.gate(retry)]);
    assert.deepEqual(results.map(result => result.status).sort(), ['approved', 'required']);
    for (const result of results) {
      if (result.status === 'required') await a.decide(result.result.approvalUrl, browser, {}, 'decline');
    }
  } finally {
    await Promise.all([one.quit(), two.quit()]);
  }
});
