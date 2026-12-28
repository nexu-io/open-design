import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  designHttp,
  designProjectsFor,
} from '../design-projects.ts';
import {
  clearCloudTrackingActorCacheForTests,
  getCloudTrackingBridge,
  installCloudTrackingBridgeHooks,
  runWithCloudTrackingActor,
} from '../gateway/cloud-tracking-context.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { pluginRoot } from '../hyperframes.ts';
import { Phase1Service } from '../phase1.ts';
import { designRoutes } from '../shared/design-project.ts';
import {
  designExportFormatToV2ExportFormat,
  type CloudBridgeExportFinishedEvent,
  type CloudTrackingBridgeActor,
  type CloudTrackingBridgeHooks,
} from '../shared/cloud-tracking-bridge.ts';
import { WorkspaceStore } from '../workspace.ts';

function createTestActor(overrides: Partial<CloudTrackingBridgeActor> = {}): CloudTrackingBridgeActor {
  return {
    accountId: 'acc_design_export_test',
    externalWorkspaceId: 'ws_design_export_test',
    workspaceType: 'personal',
    ...overrides,
  };
}

function createHooksRecorder() {
  const exports: Array<{ actor: CloudTrackingBridgeActor; event: CloudBridgeExportFinishedEvent }> = [];
  const hooks: CloudTrackingBridgeHooks = {
    onWorkCreated() {},
    onWorkUsableReached() {},
    async onTurnStarted() {
      return { isWorkUsableBeforeTurn: false };
    },
    onTurnFinished() {},
    onFeedbackSubmitted() {},
    onExportFinished(actor, event) {
      exports.push({ actor, event });
    },
  };
  return { hooks, exports };
}

function postJson(port: number, requestPath: string, payload: unknown): Promise<{ status: number; body: Buffer }> {
  const data = Buffer.from(JSON.stringify(payload), 'utf8');
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: requestPath,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': data.length,
          connection: 'close',
        },
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(Buffer.from(chunk)));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

test('designExportFormatToV2ExportFormat maps all Design Studio export formats to canonical v2 enums', () => {
  assert.equal(designExportFormatToV2ExportFormat('open-design'), 'source_zip');
  assert.equal(designExportFormatToV2ExportFormat('zip'), 'source_zip');
  assert.equal(designExportFormatToV2ExportFormat('html'), 'html_bundle');
  assert.equal(designExportFormatToV2ExportFormat('pdf'), 'pdf');
  assert.equal(designExportFormatToV2ExportFormat('png'), 'png');
  assert.equal(designExportFormatToV2ExportFormat('pptx'), 'pptx');
  assert.equal(designExportFormatToV2ExportFormat(undefined), 'source_zip');
});

test('HTTP POST /api/design/projects/:id/export emits export_finished on success and failure', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-design-export-track-'));
  const { hooks, exports } = createHooksRecorder();
  installCloudTrackingBridgeHooks(hooks);
  clearCloudTrackingActorCacheForTests();

  try {
    const service = designProjectsFor(dir);
    const created = await service.create(
      { requestId: 'req-http-export-1', scenario: 'prototype', title: 'Export Tracking Demo' },
      'http://127.0.0.1:4100',
    );

    const server = http.createServer((req, res) => {
      const url = new URL((req.url ?? '/').replace(/^\/motion-/, '/'), 'http://127.0.0.1');
      const actor = createTestActor({ caller: 'user', traceId: 'trace-http-export' });
      void runWithCloudTrackingActor(actor, dir, async () => {
        const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', async r => {
          const chunks: Buffer[] = [];
          for await (const chunk of r) chunks.push(Buffer.from(chunk));
          return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        });
        if (!handled) {
          res.writeHead(404);
          res.end();
        }
      });
    });

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');

    try {
      const okRes = await postJson(addr.port, designRoutes.exportProject(created.id), { format: 'html' });
      assert.equal(okRes.status, 200);

      assert.equal(exports.length, 1);
      assert.equal(exports[0].event.studio, 'design');
      assert.equal(exports[0].event.workType, 'prototype');
      assert.equal(exports[0].event.workId, created.id);
      assert.equal(exports[0].event.format, 'html_bundle');
      assert.equal(exports[0].event.caller, 'user');
      assert.equal(exports[0].event.outcome, 'success');
      assert.equal(exports[0].event.attemptNo, 1);
      assert(exports[0].event.exportId.length > 0);
      assert(exports[0].event.durationMs >= 0);

      const failRes = await postJson(addr.port, designRoutes.exportProject(created.id), {
        format: 'invalid-format',
      });
      assert.equal(failRes.status, 400);

      assert.equal(exports.length, 2);
      assert.equal(exports[1].event.studio, 'design');
      assert.equal(exports[1].event.workType, 'prototype');
      assert.equal(exports[1].event.workId, created.id);
      assert.equal(exports[1].event.outcome, 'failure');
      assert.equal(exports[1].event.failureStage, 'validation');
      assert.equal(exports[1].event.failureCode, 'invalid_project');
      assert.equal(exports[1].event.failureCategory, 'user');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  } finally {
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Super Agent opendesign_studio_action design export attributes own_agent, chat_id, turn_id, and trace_id under ambient browser owner actor', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-design-tool-export-track-'));
  const { hooks, exports } = createHooksRecorder();
  installCloudTrackingBridgeHooks(hooks);
  clearCloudTrackingActorCacheForTests();

  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4100',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  const superAgent = new SuperAgentConversations(store, () => phase1, {
    origin: () => 'http://127.0.0.1:4100',
  });

  try {
    const service = designProjectsFor(dir);
    const created = await service.create(
      { requestId: 'req-tool-export-1', scenario: 'deck', title: 'Pitch Deck' },
      'http://127.0.0.1:4100',
    );
    const chat = await superAgent.create({ title: 'Design Export Attribution', engine: 'codex' });
    // Ambient owner actor installed by guardedCloudBridge has no caller and no chatId.
    const ownerActor = createTestActor({ traceId: 'trace-browser-owner' });
    const active = {
      chat: await superAgent.get(chat.id),
      stopped: false,
      deleted: false,
      writes: Promise.resolve(),
      listeners: new Set(),
      inFlightTools: new Set(),
      attachedDesignComments: [],
      v2Actor: ownerActor,
      v2TurnId: 'turn-design-export-1',
      v2TraceId: 'trace-design-export-1',
    };
    const runtime = { origin: 'http://127.0.0.1:4100', phase1: () => phase1 };

    const exported = await runWithCloudTrackingActor(ownerActor, dir, () =>
      (superAgent as unknown as {
        executeToolCall: (
          activeChat: typeof active,
          toolName: string,
          rawArgs: Record<string, unknown>,
          callId: string,
          rt: typeof runtime,
        ) => Promise<{ exportId: string }>;
      }).executeToolCall(
        active,
        'opendesign_studio_action',
        {
          studio: 'design',
          action: 'export',
          projectId: created.id,
          params: { format: 'open-design' },
        },
        'call-design-export-ok',
        runtime,
      ),
    );

    assert.equal(exports.length, 1);
    assert.equal(exports[0].event.exportId, exported.exportId);
    assert.equal(exports[0].event.studio, 'design');
    assert.equal(exports[0].event.workType, 'ppt');
    assert.equal(exports[0].event.workId, created.id);
    assert.equal(exports[0].event.format, 'source_zip');
    assert.equal(exports[0].event.caller, 'own_agent');
    assert.equal(exports[0].event.chatId, chat.id);
    assert.equal(exports[0].event.outcome, 'success');
    assert.equal(exports[0].actor.caller, 'own_agent');
    assert.equal(exports[0].actor.chatId, chat.id);
    assert.equal(exports[0].actor.turnId, 'turn-design-export-1');
    assert.equal(exports[0].actor.traceId, 'trace-design-export-1');

    // Directory cache retains clean owner actor without own_agent/chatId leakage.
    const cachedAfter = getCloudTrackingBridge(dir);
    assert.equal(cachedAfter?.actor.caller, undefined);
    assert.equal(cachedAfter?.actor.chatId, undefined);

    await assert.rejects(
      () =>
        runWithCloudTrackingActor(ownerActor, dir, () =>
          (superAgent as unknown as {
            executeToolCall: (
              activeChat: typeof active,
              toolName: string,
              rawArgs: Record<string, unknown>,
              callId: string,
              rt: typeof runtime,
            ) => Promise<unknown>;
          }).executeToolCall(
            active,
            'opendesign_studio_action',
            {
              studio: 'design',
              action: 'export',
              projectId: created.id,
              params: { format: 'bogus' },
            },
            'call-design-export-fail',
            runtime,
          ),
        ),
      /Unsupported export format|invalid|format/i,
    );

    assert.equal(exports.length, 2);
    assert.equal(exports[1].event.outcome, 'failure');
    assert.equal(exports[1].event.workType, 'ppt');
    assert.equal(exports[1].event.caller, 'own_agent');
    assert.equal(exports[1].event.chatId, chat.id);
    assert.equal(exports[1].event.failureStage, 'validation');
    assert.equal(exports[1].event.failureCode, 'invalid_project');
    assert.equal(exports[1].event.failureCategory, 'user');
    assert.equal(exports[1].actor.turnId, 'turn-design-export-1');
    assert.equal(exports[1].actor.traceId, 'trace-design-export-1');
  } finally {
    await superAgent.close();
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
    await rm(dir, { recursive: true, force: true });
  }
});
