import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { TriggerService } from '../gateway/triggers.ts';
import { startServer } from '../server.ts';
import { MCP_HTTP_PATH } from '../shared/mcp-http.ts';
import { TRIGGERS_API } from '../shared/triggers.ts';
import { fixture } from './fixtures.ts';

test('TriggerService webhook authentication, HMAC verification, and schedule tick execution', () =>
  fixture(async store => {
    const running = await startServer(store, 0, { editor: false });
    const port = (running.server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;

    try {
      // Create webhook trigger via HTTP API
      const createRes = await fetch(`${origin}${TRIGGERS_API}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'CI Project Create Webhook',
          kind: 'webhook',
          target: {
            kind: 'mcp-tool',
            tool: 'openmotion_create_project',
            arguments: {
              requestId: 'req-trg-{{payload.releaseTag}}',
              projectType: 'natural_language',
              title: 'Triggered: {{payload.releaseTag}}',
              requirements: 'Automated launch variant.',
              namingLanguage: 'en',
            },
          },
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as any;
      assert.match(created.webhookSecret, /^om_trg_/);
      const triggerId = created.trigger.id;

      // Raw webhook secret must not be saved plaintext on disk
      const storedRaw = await readFile(path.join(store.directory, 'triggers/registry.json'), 'utf8');
      assert.equal(storedRaw.includes(created.webhookSecret), false);

      // Unauthenticated request is rejected
      const unauthFire = await fetch(`${origin}${TRIGGERS_API}/${triggerId}/fire`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ releaseTag: 'v1' }),
      });
      assert.equal(unauthFire.status, 401); // No Origin and no webhook auth

      const badBearer = await fetch(`${origin}${TRIGGERS_API}/${triggerId}/fire`, {
        method: 'POST',
        headers: { Authorization: 'Bearer om_trg_wrong', 'Content-Type': 'application/json' },
        body: JSON.stringify({ releaseTag: 'v1' }),
      });
      assert.equal(badBearer.status, 401);

      // Bearer webhook authentication succeeds without Origin header
      const bearerFire = await fetch(`${origin}${TRIGGERS_API}/${triggerId}/fire`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${created.webhookSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ releaseTag: 'v2-0', wait: true }),
      });
      assert.equal(bearerFire.status, 200);
      const bearerResult = (await bearerFire.json()) as any;
      assert.equal(bearerResult.run.state, 'completed');
      assert.equal(bearerResult.run.source, 'webhook');

      // Signing uses a domain-separated key independent of the bearer verifier.
      const bodyStr = JSON.stringify({ releaseTag: 'v2-1', wait: true });
      const hmacKey = createHmac('sha256', created.webhookSecret).update('openmotion/webhook/v2').digest();
      const sig = createHmac('sha256', hmacKey).update(bodyStr, 'utf8').digest('hex');
      const hmacFire = await fetch(`${origin}${TRIGGERS_API}/${triggerId}/fire`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OpenMotion-Signature': `sha256=${sig}`,
        },
        body: bodyStr,
      });
      assert.equal(hmacFire.status, 200);
      const hmacResult = (await hmacFire.json()) as any;
      assert.equal(hmacResult.run.state, 'completed');
      assert.equal(hmacResult.run.source, 'webhook');
      // A registry restored without the new sidecar retains bearer access only.
      const keyFile = path.join(store.directory, 'triggers', triggerId + '.hmac');
      if (process.platform !== 'win32') assert.equal((await stat(keyFile)).mode & 0o777, 0o600);
      await rm(keyFile);
      const legacy = new TriggerService(store.directory);
      await assert.rejects(legacy.authenticateWebhook(triggerId, { signature: 'sha256=' + sig }, bodyStr));
      await legacy.authenticateWebhook(triggerId, { authorization: 'Bearer ' + created.webhookSecret }, bodyStr);
      await legacy.close();

      const { token } = await mcpHttpFor(store).tokenStore.create('Trigger administrator', 'admin', origin + MCP_HTTP_PATH);
      // Manage & execute schedule trigger via openmotion_assets_use action=trigger over /mcp
      const mcpCreate = await fetch(`${origin}${MCP_HTTP_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: {
            name: 'openmotion_assets_use',
            arguments: {
              action: 'trigger',
              trigger: {
                command: 'create',
                name: 'Manual Digest',
                kind: 'manual',
                target: {
                  kind: 'mcp-tool',
                  tool: 'openmotion_get_project',
                  arguments: {},
                },
              },
            },
          },
        }),
      });
      assert.equal(mcpCreate.status, 200);
      const mcpCreated = (await mcpCreate.json()) as any;
      const manualId = mcpCreated.result.structuredContent.trigger.id;

      const mcpFire = await fetch(`${origin}${MCP_HTTP_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: {
            name: 'openmotion_assets_use',
            arguments: {
              action: 'trigger',
              trigger: {
                command: 'fire',
                triggerId: manualId,
                wait: true,
              },
            },
          },
        }),
      });
      assert.equal(mcpFire.status, 200);
      const mcpFired = (await mcpFire.json()) as any;
      assert.equal(mcpFired.result.structuredContent.run.state, 'completed');

      // Direct unit verification of schedule tick()
      const schedService = new TriggerService(store.directory);
      const sched = await schedService.create({
        name: 'Hourly Tick',
        kind: 'schedule',
        intervalSeconds: 60,
        target: { kind: 'mcp-tool', tool: 'openmotion_get_project', arguments: {} },
      });
      const fakeHost = {
        callMcpTool: async () => ({ ok: true }),
        contentBatches: () => { throw new Error('unused'); },
        runSuperAgentTurn: async () => { throw new Error('unused'); },
      };
      assert.equal(await schedService.tick(fakeHost, Date.now()), 0);
      assert.equal(await schedService.tick(fakeHost, Date.now() + 120_000), 1);
      const updatedSched = await schedService.get(sched.trigger.id);
      assert.equal(updatedSched.runCount, 1);
      await schedService.close();
    } finally {
      await running.close();
    }
  }));

test('only authenticated webhooks and authorized manual requests can start a trigger', () =>
  fixture(async store => {
    const running = await startServer(store, 0, { editor: false, editorToken: 'fixture-editor' });
    const origin = 'http://127.0.0.1:' + (running.server.address() as { port: number }).port;
    const service = new TriggerService(store.directory);
    try {
      const { trigger, webhookSecret } = await service.create({
        name: 'Read project', kind: 'webhook', target: { kind: 'mcp-tool', tool: 'openmotion_get_project', arguments: {} },
      });
      const base = origin + TRIGGERS_API + '/' + trigger.id;
      const post = (action: string, headers: Record<string, string> = {}) => fetch(base + '/' + action, {
        method: 'POST', headers: { Origin: origin, ...headers }, body: '{}',
      });
      assert.equal((await post('fire')).status, 401);
      const verifier = createHash('sha256').update(webhookSecret!).digest('hex');
      const oldSignature = createHmac('sha256', verifier).update('{}').digest('hex');
      for (const signature of [oldSignature, '0'.repeat(64)]) {
        assert.equal((await post('fire', { 'X-OpenMotion-Signature': 'sha256=' + signature })).status, 401);
      }
      assert.equal((await post('manual')).status, 403);
      assert.equal((await post('manual', { Authorization: 'Bearer ' + webhookSecret })).status, 403);
      assert.equal((await service.runs(trigger.id)).runs.length, 0);
      const editor = await post('manual', { Authorization: 'Bearer fixture-editor' });
      assert.equal(editor.status, 200);
      assert.equal((await editor.json()).run.source, 'manual');
      const list = await fetch(origin + TRIGGERS_API, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
      const token = list.headers.get('X-OpenMotion-Manual-Token');
      assert.ok(token);
      assert.equal((await post('manual', { 'X-OpenMotion-Manual-Token': token, Via: 'proxy' })).status, 403);
      const studio = await post('manual', { 'X-OpenMotion-Manual-Token': token });
      assert.equal(studio.status, 200);
      assert.equal((await studio.json()).run.state, 'completed');
      await service.delete(trigger.id);
      await assert.rejects(stat(path.join(service.root, trigger.id + '.hmac')), { code: 'ENOENT' });
    } finally {
      await service.close();
      await running.close();
    }
  }));

test('webhook payloads cannot authorize paid agent turns or generation tools', () =>
  fixture(async store => {
    const service = new TriggerService(store.directory);
    const host = {
      callMcpTool: async () => ({ ok: true }),
      contentBatches: () => { throw new Error('unused'); },
      runAgentOptimization: async () => { throw new Error('unused'); },
      runSuperAgentTurn: async (_target: unknown, _payload: unknown, paidRunApproved?: boolean) => {
        assert.equal(paidRunApproved, false);
        return { chatId: 'fixture' };
      },
    };
    try {
      const agent = await service.create({ name: 'Agent', kind: 'webhook', target: { kind: 'super-agent', prompt: 'Hello' } });
      const result = await service.fire(agent.trigger.id, { paidRunApproved: true }, host, 'webhook');
      assert.equal(result.run.state, 'completed', result.run.error);
      const media = await service.create({
        name: 'Media', kind: 'webhook',
        target: { kind: 'mcp-tool', tool: 'openmotion_media_use', arguments: { action: 'generate' } },
      });
      assert.equal((await service.fire(media.trigger.id, {}, host, 'webhook')).run.state, 'failed');
      assert.equal((await service.fire(media.trigger.id, {}, host, 'manual')).run.state, 'completed');
    } finally {
      await service.close();
    }
  }));
