import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  AmrUpstreamError,
  createAmrClient,
  createDevSessionResolver,
  createHostSessionResolver,
  createMockAmrClient,
  detectMediaMimeType,
  verifySameOriginCsrf,
  type CloudAmrClient,
} from '@open-design/cloud-amr-kit';
import {
  WORKFLOW_APPS_API_PREFIX,
  WORKFLOW_APPS_UI_PREFIX,
  type WorkflowAppRunState,
  type WorkflowAppShotState,
} from '@open-design/workflow-apps-contracts';
import { createWorkflowAppsHttpApp } from '../src/app.ts';
import { createMemoryWorkflowAppsStore, createPgWorkflowAppsStore } from '../src/db/store.ts';
import { createReadinessProbes } from '../src/health.ts';
import { buildSafeMediaEnv, buildSubtitleBurnCommand, createStandaloneStitcher, pickCjkFontFamily } from '../src/media/stitcher.ts';
import { StandaloneWorkflowRunner } from '../src/orchestrator/runner.ts';
import { buildAttachmentDisposition, sanitizeArchiveSegment } from '../src/routes/apps.ts';
import { createMemoryObjectStorage } from '../src/storage/s3.ts';
import {
  buildStandaloneV2EventRecord,
  type StandaloneV2Actor,
  type StandaloneV2ServerEvent,
} from '../../../tracking/standalone-v2-node.ts';

describe('cloud-amr-kit: session resolver & direct AMR client', () => {
  it('coalesces concurrent Contract 1 session resolves and distinguishes 401 vs 503', async () => {
    let fetchCalls = 0;
    const resolver = createHostSessionResolver({
      baseUrl: 'http://host-api.internal:4173',
      serviceToken: 'test-internal-session-resolve-token-1234',
      cacheTtlMs: 2_000,
      fetchImpl: (async (_url, init) => {
        fetchCalls += 1;
        const headers = (init?.headers ?? {}) as Record<string, string>;
        assert.equal(headers['x-internal-service-token'], 'test-internal-session-resolve-token-1234');
        await new Promise((r) => setTimeout(r, 15));
        return Response.json({
          authenticated: true,
          mode: 'oidc',
          sessionId: 'sess_1',
          credentialRevision: 'rev_1',
          activeWorkspaceId: 'ws_alpha',
          user: { authUserId: 'auth_1', appUserId: 'app_u1', displayName: 'Alice', email: 'alice@test.dev' },
          workspaces: [
            {
              workspaceId: 'ws_alpha',
              workspaceName: 'Alpha Team',
              workspaceType: 'team',
              workspaceMemberId: 'mem_1',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          ],
        });
      }) as typeof fetch,
    });

    const [a, b, c] = await Promise.all([
      resolver.resolve({ cookie: 'om_session=abc' }),
      resolver.resolve({ cookie: 'om_session=abc' }),
      resolver.resolve({ cookie: 'om_session=abc' }),
    ]);
    assert.equal(fetchCalls, 1, 'Expected concurrent resolves for same cookie to coalesce');
    assert.equal(a?.workspaceId, 'ws_alpha');
    assert.equal(b?.memberId, 'mem_1');
    assert.equal(c?.writable, true);

    const unauthResolver = createHostSessionResolver({
      baseUrl: 'http://host-api.internal:4173',
      serviceToken: 'test-internal-session-resolve-token-1234',
      fetchImpl: (async () => new Response('unauthorized', { status: 401 })) as typeof fetch,
    });
    assert.equal(await unauthResolver.resolve({ cookie: 'om_session=expired' }), null);

    const downResolver = createHostSessionResolver({
      baseUrl: 'http://host-api.internal:4173',
      serviceToken: 'test-internal-session-resolve-token-1234',
      fetchImpl: (async () => new Response('bad gateway', { status: 502 })) as typeof fetch,
    });
    await assert.rejects(() => downResolver.resolve({ cookie: 'om_session=abc' }), /HTTP 502/);
  });

  it('sniffs binary MIME headers and completes 3-step AMR upload + chat completion', async () => {
    const jpegHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    assert.equal(detectMediaMimeType(jpegHeader, 'image/png'), 'image/jpeg');

    const seenUrls: string[] = [];
    const client = createAmrClient({
      apiInternalUrl: 'http://amr-api.internal:8080',
      linkInternalUrl: 'http://amr-link.internal:8080',
      internalToken: 'amr-secret-token',
      fetchImpl: (async (url, init) => {
        const href = String(url);
        seenUrls.push(`${init?.method ?? 'GET'} ${href}`);
        if (href.endsWith('/api/v1/media/uploads')) {
          const body = JSON.parse(String(init?.body)) as { mime_type: string };
          assert.equal(body.mime_type, 'image/jpeg', 'Must declare sniffed JPEG MIME, not mismatched PNG');
          return Response.json({ asset_id: 'amr_asset_99', upload_url: 'https://s3.test/presigned-put' });
        }
        if (href === 'https://s3.test/presigned-put') {
          return new Response('', { status: 200 });
        }
        if (href.endsWith('/commit')) {
          return Response.json({ ok: true });
        }
        if (href.endsWith('/v1/chat/completions')) {
          return Response.json({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] });
        }
        if (href.endsWith('/api/v1/media/videos/tasks/vid_nested')) {
          return Response.json({ task_id: 'vid_nested', status: 'succeeded', result: { video_url: 'https://cdn.test/v.mp4' } });
        }
        if (href.endsWith('/api/v1/media/videos/tasks/vid_stream/content')) {
          return new Response(null, { status: 302, headers: { location: 'https://cdn.test/redirected.mp4' } });
        }
        if (href === 'https://cdn.test/redirected.mp4') {
          return new Response(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]), {
            status: 200,
            headers: { 'content-type': 'video/mp4' },
          });
        }
        if (href.endsWith('/api/v1/media/videos/tasks/vid_cancel_9') && init?.method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        if (href.endsWith('/api/v1/media/images/tasks/img_cancel_9') && init?.method === 'DELETE') {
          return new Response(null, { status: 404 });
        }
        return Response.json({}, { status: 404 });
      }) as typeof fetch,
    });

    const actor = { workspaceId: 'ws_1', memberId: 'mem_1', role: 'owner' as const, appUserId: 'u_1' };
    const assetId = await client.uploadMedia(actor, jpegHeader, 'image/png', 'seed-1');
    assert.equal(assetId, 'amr_asset_99');
    const chat = await client.chatCompletion(actor, { model: 'gemini-3.8-flash', prompt: 'hi' });
    assert.equal(chat.text, '{"ok":true}');
    const nested = await client.inspectVideoTask(actor, 'vid_nested');
    assert.equal(nested.assetUrl, 'https://cdn.test/v.mp4');
    const downloaded = await client.downloadVideoContent(actor, 'vid_stream');
    assert.equal(downloaded.bytes.byteLength, 8);
    await client.cancelTask(actor, 'video', 'vid_cancel_9');
    await client.cancelTask(actor, 'image', 'img_cancel_9');
    assert.equal(seenUrls.length, 9);
    assert.ok(seenUrls.includes('DELETE http://amr-api.internal:8080/api/v1/media/videos/tasks/vid_cancel_9'));
    assert.ok(seenUrls.includes('DELETE http://amr-api.internal:8080/api/v1/media/images/tasks/img_cancel_9'));
  });
});

describe('workflow-apps-api standalone end-to-end lifecycle & UI hosting', () => {
  it('runs drama-ad batch -> turnaround checkpoint -> confirm -> video + stitch -> Range streaming + ZIP + UI CSP', async () => {
    const tmpUiDir = await mkdtemp(path.join(os.tmpdir(), 'wf-ui-dist-'));
    try {
      await writeFile(path.join(tmpUiDir, 'index.html'), '<!doctype html><html><body>WF_UI_OK</body></html>', 'utf8');
      const store = createMemoryWorkflowAppsStore();
      const storage = createMemoryObjectStorage();
      const amr = createMockAmrClient();
      const stitcher = createStandaloneStitcher(storage, { allowMockFallback: true });
      const runner = new StandaloneWorkflowRunner({
        store,
        storage,
        amr,
        stitcher,
        mediaPollDelayMs: 5,
      });

      const { app, uiMounted } = createWorkflowAppsHttpApp({
        store,
        storage,
        amr,
        sessionResolver: createDevSessionResolver(),
        allowedOrigins: ['https://apps.open-design.test'],
        concurrencyLimit: 3,
        readiness: {
          async checkReady() {
            return { ok: true, checks: { postgres: true } };
          },
          async close() {},
        },
        webDistDir: tmpUiDir,
      });
      assert.equal(uiMounted, true);

      // 1. Health probes
      const liveRes = await app.request('/api/health/live');
      assert.equal(liveRes.status, 200);
      const readyRes = await app.request('/api/health/ready');
      assert.equal(readyRes.status, 200);

      // 2. Self-hosted independent SPA + frame-ancestors CSP
      const uiRes = await app.request(`${WORKFLOW_APPS_UI_PREFIX}/drama-ad`);
      assert.equal(uiRes.status, 200);
      assert.equal(uiRes.headers.get('content-security-policy'), "frame-ancestors 'self'");
      assert.match(await uiRes.text(), /WF_UI_OK/);

      // 3. Cross-origin CSRF rejected with 403
      const csrfRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        body: JSON.stringify({ items: [{ title: 'Blocked', script: 'Host: hi' }] }),
      });
      assert.equal(csrfRes.status, 403);

      // 4. Models catalog & bootstrap
      const modelsRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/models`);
      assert.equal(modelsRes.status, 200);
      const modelsJson = (await modelsRes.json()) as { models: Array<{ modality: string }> };
      assert.ok(modelsJson.models.some((m) => m.modality === 'video'));

      // 5. Submit batch in confirm_turnaround mode
      const submitRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
        method: 'POST',
        headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'confirm_turnaround',
          modelPresetId: 'seedance26',
          items: [{ title: '../../Campaign #1', script: 'Host: Ready for launch!' }],
        }),
      });
      assert.equal(submitRes.status, 201);
      const { runs } = (await submitRes.json()) as { runs: Array<{ runId: string }> };
      const runId = runs[0].runId;

      // 6. Worker runs plan + turnaround and pauses at checkpoint
      assert.equal(await runner.tickOnce(), true);
      const afterTurnaround = (await (await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}`)).json()) as {
        run: { status: string; state: { turnaround?: { status: string } } };
      };
      assert.equal(afterTurnaround.run.status, 'awaiting_confirmation');
      assert.equal(afterTurnaround.run.state.turnaround?.status, 'succeeded');

      // 7. Confirm turnaround -> worker renders video shots & stitches
      const confirmRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/confirm`, {
        method: 'POST',
        headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(confirmRes.status, 200);
      assert.equal(await runner.tickOnce(), true);

      const finalRunRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}`);
      const finalRunJson = (await finalRunRes.json()) as { run: { status: string; state: { outputs: Record<string, unknown> } } };
      assert.equal(finalRunJson.run.status, 'succeeded');
      assert.ok(finalRunJson.run.state.outputs.final);
      assert.ok(finalRunJson.run.state.outputs.clean);
      assert.ok(finalRunJson.run.state.outputs.subtitles);

      // 8. HTTP 206 Range streaming of final.mp4
      const rangeRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/artifacts/final`, {
        headers: { range: 'bytes=0-15' },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal((await rangeRes.arrayBuffer()).byteLength, 16);

      // 9. ZIP export strips path traversal segments
      assert.equal(sanitizeArchiveSegment('../../Campaign #1'), 'Campaign_1');
      const zipRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/export.zip`);
      assert.equal(zipRes.status, 200);
      assert.equal(zipRes.headers.get('content-type'), 'application/zip');
      const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
      assert.equal(zipBytes[0], 0x50);
      assert.equal(zipBytes[1], 0x4b);
    } finally {
      await rm(tmpUiDir, { recursive: true, force: true });
    }
  });

  it('selects preferred CJK font, wires fontsdir/FontName, and strips secrets from media subprocess env', () => {
    assert.equal(pickCjkFontFamily('DejaVu Sans\nNoto Sans CJK SC\n'), 'Noto Sans CJK SC');
    const args = buildSubtitleBurnCommand('/tmp/c.mp4', '/tmp/s.srt', '/tmp/f.mp4', {
      fontName: 'Noto Sans CJK SC',
      fontsDir: '/app/fonts/noto',
    });
    assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'file');
    const vf = args[args.indexOf('-vf') + 1];
    assert.match(vf, /:fontsdir='\/app\/fonts\/noto':/);
    assert.match(vf, /FontName=Noto Sans CJK SC,/);

    const safeEnv = buildSafeMediaEnv('/tmp/wf', {
      PATH: '/usr/bin',
      DATABASE_URL: 'postgres://secret',
      AMR_INTERNAL_TOKEN: 'secret-token',
      HOST_SESSION_RESOLVE_TOKEN: 'secret-session',
    });
    assert.equal(safeEnv.DATABASE_URL, undefined);
    assert.equal(safeEnv.AMR_INTERNAL_TOKEN, undefined);
    assert.equal(safeEnv.HOST_SESSION_RESOLVE_TOKEN, undefined);
    assert.equal(safeEnv.PATH, '/usr/bin');
  });

  it('enforces PAT scopes, session-owner tags, fail-closed CSRF, concurrency cap, and strict readiness', async () => {
    assert.equal(verifySameOriginCsrf('POST', { origin: 'https://apps.example.com' }, []), false);
    assert.equal(verifySameOriginCsrf('GET', {}, []), true);
    assert.equal(verifySameOriginCsrf('POST', { origin: 'https://apps.example.com' }, ['https://apps.example.com']), true);

    const prodReadiness = createReadinessProbes({ requirePostgres: true });
    const readyState = await prodReadiness.checkReady();
    assert.equal(readyState.ok, false);
    assert.equal(readyState.checks.postgres, false);

    const store = createMemoryWorkflowAppsStore();
    const storage = createMemoryObjectStorage();
    const amr = createMockAmrClient();
    const patOnlyProjects = createDevSessionResolver({
      authMethod: 'pat',
      scopes: ['projects:write'],
      writable: true,
    });
    const { app: patApp } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr,
      sessionResolver: patOnlyProjects,
      allowedOrigins: ['https://apps.example.com'],
      concurrencyLimit: 1,
    });

    const deniedRead = await patApp.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      headers: { authorization: 'Bearer pat_limited' },
    });
    assert.equal(deniedRead.status, 403);

    const deniedBillable = await patApp.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { authorization: 'Bearer pat_limited', 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ title: 'Blocked', script: 'A: hi' }] }),
    });
    assert.equal(deniedBillable.status, 403);

    const patAssetsOnly = createDevSessionResolver({
      authMethod: 'pat',
      scopes: ['assets:read', 'assets:write'],
      writable: true,
    });
    const { app: noMediaApp } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr,
      sessionResolver: patAssetsOnly,
      allowedOrigins: ['https://apps.example.com'],
      concurrencyLimit: 1,
    });
    const allowedRead = await noMediaApp.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      headers: { authorization: 'Bearer pat_assets' },
    });
    assert.equal(allowedRead.status, 200);
    const deniedNoMedia = await noMediaApp.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { authorization: 'Bearer pat_assets', 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ title: 'NoMediaScope', script: 'A: hi' }] }),
    });
    assert.equal(deniedNoMedia.status, 403);

    const { app: sessionApp } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr,
      sessionResolver: createDevSessionResolver({ userId: 'u_real', workspaceId: 'ws_real' }),
      allowedOrigins: ['https://apps.example.com'],
      concurrencyLimit: 1,
    });
    const ownerMismatch = await sessionApp.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: {
        origin: 'https://apps.example.com',
        'content-type': 'application/json',
        'x-studio-draft-state': 'owned',
        'x-studio-draft-user-id': 'u_stale',
        'x-studio-draft-workspace-id': 'ws_real',
      },
      body: JSON.stringify({ items: [{ title: 'StaleTab', script: 'A: hi' }] }),
    });
    assert.equal(ownerMismatch.status, 409);

    const queued = await sessionApp.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: {
        origin: 'https://apps.example.com',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        items: [
          { title: 'Job 1', script: 'A: one' },
          { title: 'Job 2', script: 'A: two' },
        ],
      }),
    });
    assert.equal(queued.status, 201);
    const firstClaim = await store.claimNextQueuedRun('w1', 60_000, 1);
    assert.ok(firstClaim);
    const secondBlocked = await store.claimNextQueuedRun('w2', 60_000, 1);
    assert.equal(secondBlocked, null, 'Second queued run must wait while workspace is at concurrencyLimit=1');

    // RFC 5987 Content-Disposition keeps HTTP headers ASCII-safe for non-ASCII titles
    const disposition = buildAttachmentDisposition('\u5e7f\u544a\u811a\u672c_01.zip');
    assert.match(disposition, /^attachment; filename="[A-Za-z0-9_.-]+"; filename\*=UTF-8''/);
  });

  it('persists updated input into the PG input column (never input_json) on shot reroll', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const nowIso = new Date().toISOString();
    const baseRow = {
      run_id: 'run_pg_1',
      batch_id: 'batch_pg_1',
      app_slug: 'drama-ad',
      workspace_id: 'ws_pg',
      user_id: 'user_pg',
      title: 'PG Reroll Test',
      mode: 'confirm_turnaround',
      status: 'succeeded',
      current_step: 'done',
      input: { title: 'PG Reroll Test', script: 'Host: hi', videoModel: 'magi-2' },
      state: { steps: [], outputs: {}, traces: [] },
      error_message: null,
      credits_charged: 0,
      created_at_ms: Date.now(),
      updated_at_ms: Date.now(),
      created_at: nowIso,
      updated_at: nowIso,
    };
    const fakePool = {
      async query(sql: string, params: unknown[] = []) {
        queries.push({ sql, params });
        if (/^SELECT\b/i.test(sql.trim())) {
          return { rows: [baseRow], rowCount: 1 };
        }
        return {
          rows: [{ ...baseRow, status: 'queued', current_step: 'shots', input: { ...baseRow.input, videoModel: 'seedance-2.6' } }],
          rowCount: 1,
        };
      },
    } as unknown as Parameters<typeof createPgWorkflowAppsStore>[0];

    const pgStore = createPgWorkflowAppsStore(fakePool);
    const updated = await pgStore.mutateRunForRequeue(
      { workspaceId: 'ws_pg', userId: 'user_pg' },
      'drama-ad',
      'run_pg_1',
      'shots',
      (run) => run.state,
      (run) => ({ ...run.input, videoModel: 'seedance-2.6' }),
    );
    assert.ok(updated);
    assert.equal(updated.input.videoModel, 'seedance-2.6');
    const updateQuery = queries.find((q) => /^UPDATE workflow_app_runs SET/i.test(q.sql.trim()));
    assert.ok(updateQuery, 'Expected UPDATE workflow_app_runs query');
    assert.match(updateQuery.sql, /\binput = \$\d+/);
    assert.doesNotMatch(updateQuery.sql, /\binput_json\b/);
  });

  it('cancels in-flight AMR tasks and fences worker writes without overwriting cancelled status', async () => {
    const store = createMemoryWorkflowAppsStore();
    const storage = createMemoryObjectStorage();
    const baseAmr = createMockAmrClient();
    const cancelledTasks: Array<{ kind: string; taskId: string }> = [];
    let submitVideoCount = 0;
    let videoSubmittedResolve: (() => void) | null = null;
    const videoSubmitted = new Promise<void>((resolve) => {
      videoSubmittedResolve = resolve;
    });

    const amr: CloudAmrClient = {
      ...baseAmr,
      async submitVideo() {
        submitVideoCount += 1;
        videoSubmittedResolve?.();
        return { taskId: 'vid_live_cancel_1', status: 'running', progress: 10 };
      },
      async inspectVideoTask(_actor, taskId) {
        return { taskId, status: 'running', progress: 25 };
      },
      async cancelTask(_actor, kind, taskId) {
        cancelledTasks.push({ kind, taskId });
      },
    };

    const runner = new StandaloneWorkflowRunner({
      store,
      storage,
      amr,
      stitcher: createStandaloneStitcher(storage, { allowMockFallback: true }),
      mediaPollDelayMs: 25,
    });
    const { app } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr,
      sessionResolver: createDevSessionResolver(),
      allowedOrigins: ['https://apps.open-design.test'],
      concurrencyLimit: 3,
      readiness: {
        async checkReady() {
          return { ok: true, checks: { postgres: true } };
        },
        async close() {},
      },
      onRunCancelled: (wsId, id) => runner.abortRun(wsId, id),
    });

    const submitRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'auto',
        items: [{ title: 'Cancel Mid-Flight', script: 'Host: Stop this render!' }],
      }),
    });
    assert.equal(submitRes.status, 201);
    const { runs } = (await submitRes.json()) as { runs: Array<{ runId: string; workspaceId: string; userId: string }> };
    const { runId, workspaceId, userId } = runs[0];

    const workerDone = runner.tickOnce();
    await videoSubmitted;
    // Allow persistChain to record mediaJobId before cancelling
    await new Promise((r) => setTimeout(r, 15));

    const cancelRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/cancel`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test' },
    });
    assert.equal(cancelRes.status, 200);
    await workerDone;

    assert.equal(submitVideoCount, 1);
    assert.ok(
      cancelledTasks.some((c) => c.kind === 'video' && c.taskId === 'vid_live_cancel_1'),
      'Expected DELETE cancelTask on in-flight AMR video job',
    );
    const after = (await (await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}`)).json()) as {
      run: { status: string; currentStep: string };
    };
    assert.equal(after.run.status, 'cancelled', 'Worker must not overwrite cancelled state');
  });

  it('prevents duplicate video charges after a lost/timed-out submit response and only falls back on 400/422 param rejection', async () => {
    const store = createMemoryWorkflowAppsStore();
    const storage = createMemoryObjectStorage();
    const baseAmr = createMockAmrClient();
    const submittedKeys: string[] = [];

    // Case 1: upstream accepts & bills, but HTTP response times out -> must NOT submit :fb duplicate!
    const timeoutAmr: CloudAmrClient = {
      ...baseAmr,
      async submitVideo(_actor, idempotencyKey) {
        submittedKeys.push(idempotencyKey);
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      },
    };
    const runner1 = new StandaloneWorkflowRunner({
      store,
      storage,
      amr: timeoutAmr,
      stitcher: createStandaloneStitcher(storage, { allowMockFallback: true }),
      mediaPollDelayMs: 5,
    });
    const { app: app1 } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr: timeoutAmr,
      sessionResolver: createDevSessionResolver(),
      allowedOrigins: ['https://apps.open-design.test'],
      concurrencyLimit: 3,
      readiness: { async checkReady() { return { ok: true, checks: { postgres: true } }; }, async close() {} },
    });

    const submitRes1 = await app1.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', items: [{ title: 'Timeout Test', script: 'Host: Hello' }] }),
    });
    const { runs: runs1 } = (await submitRes1.json()) as { runs: Array<{ runId: string }> };
    assert.equal(await runner1.tickOnce(), true);
    assert.equal(submittedKeys.length, 1, 'Lost response must not trigger a second paid submission with a new key');
    assert.doesNotMatch(submittedKeys[0], /:fb$/);
    const failed1 = (await (await app1.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runs1[0].runId}`)).json()) as {
      run: { status: string };
    };
    assert.equal(failed1.run.status, 'failed');

    // Case 2: definitive HTTP 400 rejecting reference role -> allowed to retry once as first_frame without ratio
    const fallbackPayloads: Array<{ key: string; payload: Record<string, unknown> }> = [];
    const rejectRefAmr: CloudAmrClient = {
      ...baseAmr,
      async submitVideo(_actor, idempotencyKey, payload) {
        fallbackPayloads.push({ key: idempotencyKey, payload });
        if (fallbackPayloads.length === 1) {
          throw new AmrUpstreamError(400, 'INVALID_PARAMETER', 'reference role is not supported for this model');
        }
        return { taskId: 'vid_fb_ok', status: 'succeeded', progress: 100, assetUrl: 'mock://video/fb', mimeType: 'video/mp4' };
      },
    };
    const store2 = createMemoryWorkflowAppsStore();
    const storage2 = createMemoryObjectStorage();
    const runner2 = new StandaloneWorkflowRunner({
      store: store2,
      storage: storage2,
      amr: rejectRefAmr,
      stitcher: createStandaloneStitcher(storage2, { allowMockFallback: true }),
      mediaPollDelayMs: 5,
    });
    const { app: app2 } = createWorkflowAppsHttpApp({
      store: store2,
      storage: storage2,
      amr: rejectRefAmr,
      sessionResolver: createDevSessionResolver(),
      allowedOrigins: ['https://apps.open-design.test'],
      concurrencyLimit: 3,
      readiness: { async checkReady() { return { ok: true, checks: { postgres: true } }; }, async close() {} },
    });
    const submitRes2 = await app2.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', items: [{ title: 'Fallback Test', script: 'Host: Hello' }] }),
    });
    const { runs: runs2 } = (await submitRes2.json()) as { runs: Array<{ runId: string }> };
    assert.equal(await runner2.tickOnce(), true);
    assert.equal(fallbackPayloads.length, 2);
    assert.equal((fallbackPayloads[1].payload.images as Array<{ role: string }>)[0].role, 'first_frame');
    assert.equal(fallbackPayloads[1].payload.ratio, undefined);
    const ok2 = (await (await app2.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runs2[0].runId}`)).json()) as {
      run: { status: string };
    };
    assert.equal(ok2.run.status, 'succeeded');
  });

  describe('paid shot recovery', () => {
    const plan = {
      language: 'en',
      characters: [],
      beats: [1, 2].map((index) => ({ index, durationSec: 5, camera: 'static', dialogue: 'Hi', visualPrompt: 'Desk' })),
      turnaroundPrompt: 'Host',
      srt: '',
    } as unknown as NonNullable<WorkflowAppRunState['plan']>;

    async function setup(
      overrides: Partial<CloudAmrClient>,
      shots: Array<Partial<WorkflowAppShotState>>,
      withReference = false,
    ) {
      const store = createMemoryWorkflowAppsStore();
      const storage = createMemoryObjectStorage();
      const submittedKeys: string[] = [];
      const amr: CloudAmrClient = {
        ...createMockAmrClient(),
        async submitVideo(_actor, key) {
          submittedKeys.push(key);
          return { taskId: `task_${submittedKeys.length}`, status: 'running' };
        },
        ...overrides,
      };
      const newRunner = () =>
        new StandaloneWorkflowRunner({
          store,
          storage,
          amr,
          stitcher: createStandaloneStitcher(storage, { allowMockFallback: true }),
          mediaPollDelayMs: 1,
        });
      const { app } = createWorkflowAppsHttpApp({
        store,
        storage,
        amr,
        sessionResolver: createDevSessionResolver(),
        allowedOrigins: ['https://apps.open-design.test'],
        concurrencyLimit: 3,
        readiness: { async checkReady() { return { ok: true, checks: { postgres: true } }; }, async close() {} },
      });
      const submit = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
        method: 'POST',
        headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'auto', items: [{ title: 'Paid', script: 'Host: Hi' }] }),
      });
      const { runs } = (await submit.json()) as { runs: Array<{ runId: string; workspaceId: string; userId: string }> };
      const { runId, workspaceId, userId } = runs[0];
      const read = async () => {
        const run = await store.getRun({ workspaceId, userId }, 'drama-ad', runId);
        assert.ok(run);
        return run;
      };
      const initial = await read();
      const outputs = { ...initial.state.outputs };
      if (withReference) {
        const storageKey = `workflow-apps/${workspaceId}/${runId}/turnaround.png`;
        await storage.putObject(storageKey, Buffer.from('sheet'), 'image/png');
        outputs.turnaround = { slot: 'turnaround', label: 'Sheet', kind: 'image', mimeType: 'image/png', storageKey, url: '', bytes: 5 };
      }
      await store.updateRunProgress(workspaceId, runId, {
        currentStep: 'shots',
        state: {
          ...initial.state,
          outputs,
          plan,
          turnaround: { version: 1, prompt: 'Host', status: 'succeeded' },
          shots: shots.map((shot, i) => ({
            index: i + 1,
            slot: `shot_0${i + 1}`,
            label: `Clip 0${i + 1}`,
            version: 1,
            durationSec: 5,
            dialogue: 'Hi',
            visualPrompt: 'Desk',
            status: 'pending',
            ...shot,
          })),
        },
      });
      const reroll = async (index: number, body: Record<string, unknown> = {}) => {
        const res = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/shots/${index}/reroll`, {
          method: 'POST',
          headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        assert.equal(res.status, 200);
      };
      const cancel = () => store.cancelRun({ workspaceId, userId }, 'drama-ad', runId);
      return { submittedKeys, newRunner, read, reroll, cancel };
    }

    it('keeps reading an accepted task through transient status failures', async () => {
      let reads = 0;
      const { submittedKeys, newRunner, read } = await setup(
        {
          async inspectVideoTask(_actor, taskId) {
            reads += 1;
            if (reads === 1) throw new TypeError('fetch failed');
            if (reads === 2) throw new AmrUpstreamError(503, 'HTTP_503', 'unavailable');
            return { taskId, status: 'succeeded', assetUrl: 'mock://video/ok', mimeType: 'video/mp4' };
          },
        },
        [{}],
      );
      assert.equal(await newRunner().tickOnce(), true);
      assert.equal((await read()).status, 'succeeded');
      assert.equal(submittedKeys.length, 1);
    });

    it('resumes the accepted task after a worker restart without another submission', async () => {
      const inspected: string[] = [];
      const { submittedKeys, newRunner, read } = await setup(
        {
          async inspectVideoTask(_actor, taskId) {
            inspected.push(taskId);
            return { taskId, status: 'succeeded', assetUrl: 'mock://video/ok', mimeType: 'video/mp4' };
          },
        },
        [{ status: 'running', mediaJobId: 'task_before_restart' }],
      );
      assert.equal(await newRunner().tickOnce(), true);
      const run = await read();
      assert.equal(run.status, 'succeeded');
      assert.equal(run.state.shots?.[0].mediaJobId, 'task_before_restart');
      assert.deepEqual(inspected, ['task_before_restart']);
      assert.deepEqual(submittedKeys, []);
    });

    it('checks an unresolved task on reroll and replaces it only after AMR reports a failure', async () => {
      let mode: 'unreadable' | 'failed' | 'ok' = 'unreadable';
      const { submittedKeys, newRunner, read, reroll } = await setup(
        {
          async inspectVideoTask(_actor, taskId) {
            if (mode === 'unreadable') throw new AmrUpstreamError(403, 'FORBIDDEN', 'cannot read task');
            if (mode === 'failed') return { taskId, status: 'failed', errorMessage: 'render failed' };
            return { taskId, status: 'succeeded', assetUrl: 'mock://video/ok', mimeType: 'video/mp4' };
          },
        },
        [{}],
      );
      await newRunner().tickOnce();
      let shot = (await read()).state.shots?.[0];
      assert.equal(shot?.status, 'failed');
      assert.equal(shot?.stage, 'request_state_unknown');
      assert.equal(shot?.mediaJobId, 'task_1');

      mode = 'failed';
      await reroll(1);
      await newRunner().tickOnce();
      shot = (await read()).state.shots?.[0];
      assert.equal(shot?.stage, 'failed');
      assert.equal(shot?.version, 1);
      assert.equal(submittedKeys.length, 1, 'Rechecking the original task must not submit a replacement');

      mode = 'ok';
      await reroll(1);
      await newRunner().tickOnce();
      const run = await read();
      assert.equal(run.status, 'succeeded');
      assert.equal(run.state.shots?.[0].version, 2);
      assert.equal(submittedKeys.length, 2);
    });

    it('keeps a finished render whose download failed and recovers it on reroll', async () => {
      let downloads = 0;
      const { submittedKeys, newRunner, read, reroll } = await setup(
        {
          async inspectVideoTask(_actor, taskId) {
            return { taskId, status: 'succeeded', assetUrl: 'mock://video/ok', mimeType: 'video/mp4' };
          },
          async downloadBinary() {
            downloads += 1;
            if (downloads === 1) throw new TypeError('fetch failed');
            return { bytes: Buffer.from('clip'), mimeType: 'video/mp4' };
          },
        },
        [{}],
      );
      await newRunner().tickOnce();
      assert.equal((await read()).state.shots?.[0].stage, 'request_state_unknown');
      await reroll(1);
      await newRunner().tickOnce();
      assert.equal((await read()).status, 'succeeded');
      assert.equal(submittedKeys.length, 1);
    });

    for (const [source, restarted] of [
      ['asset URL', false],
      ['content endpoint', false],
      ['asset URL', true],
    ] as const) {
      it(`checks the original task again when its ${source} returns 404${restarted ? ' first after a restart' : ''}`, async () => {
        let inspections = 0;
        let missing = true;
        const download = async () => {
          if (missing) throw new AmrUpstreamError(404, 'NOT_FOUND', 'link expired');
          return { bytes: Buffer.from('clip'), mimeType: 'video/mp4' };
        };
        const { submittedKeys, newRunner, read, reroll } = await setup(
          {
            async inspectVideoTask(_actor, taskId) {
              inspections += 1;
              return { taskId, status: 'succeeded', ...(source === 'asset URL' ? { assetUrl: 'https://cdn.test/x' } : {}) };
            },
            downloadBinary: download,
            downloadVideoContent: download,
          },
          [restarted ? { status: 'running', mediaJobId: 'task_before_restart' } : {}],
        );
        await newRunner().tickOnce();
        assert.equal((await read()).state.shots?.[0].stage, 'render_file_missing');
        missing = false;
        await reroll(1);
        await newRunner().tickOnce();
        assert.equal((await read()).status, 'succeeded');
        assert.equal(inspections, 2);
        assert.equal(submittedKeys.length, restarted ? 0 : 1);
      });
    }

    it('allows a replacement once the file is still missing after a second look', async () => {
      const { submittedKeys, newRunner, read, reroll } = await setup(
        {
          async inspectVideoTask(_actor, taskId) {
            return { taskId, status: 'succeeded', assetUrl: 'https://cdn.test/x' };
          },
          async downloadBinary() {
            throw new AmrUpstreamError(410, 'GONE', 'file deleted');
          },
        },
        [{}],
      );
      await newRunner().tickOnce();
      await reroll(1);
      await newRunner().tickOnce();
      assert.equal((await read()).state.shots?.[0].stage, 'failed');
      assert.equal(submittedKeys.length, 1);
      await reroll(1);
      await newRunner().tickOnce();
      assert.equal(submittedKeys.length, 2);
    });

    it('recovers an accepted clip without a reference upload and keeps its duration', async () => {
      const { submittedKeys, newRunner, read, reroll } = await setup(
        {
          async uploadMedia() {
            throw new AmrUpstreamError(503, 'HTTP_503', 'uploads unavailable');
          },
          async inspectVideoTask(_actor, taskId) {
            return { taskId, status: 'succeeded', assetUrl: 'mock://video/ok' };
          },
        },
        [{ status: 'failed', stage: 'request_state_unknown', mediaJobId: 'task_accepted', durationSec: 7 }, {}],
        true,
      );
      await newRunner().tickOnce();
      assert.equal((await read()).state.shots?.[1].error, 'uploads unavailable');
      await reroll(1, { retryAllFailed: true, videoModel: 'another-model' });
      await newRunner().tickOnce();
      const run = await read();
      assert.equal(run.state.shots?.[0].status, 'succeeded');
      assert.equal(run.state.shots?.[1].status, 'failed');
      assert.equal(run.state.shots?.[0].durationSec, 7);
      assert.deepEqual(submittedKeys, []);
    });

    it('submits nothing when the run is cancelled during the reference upload', async () => {
      const uploading = Promise.withResolvers<void>();
      const release = Promise.withResolvers<string>();
      const { submittedKeys, newRunner, read, cancel } = await setup(
        {
          async uploadMedia() {
            uploading.resolve();
            return release.promise;
          },
        },
        [{}, {}],
        true,
      );
      const tick = newRunner().tickOnce();
      await uploading.promise;
      await cancel();
      release.resolve('asset_1');
      await tick;
      assert.deepEqual(submittedKeys, []);
      assert.equal((await read()).status, 'cancelled');
    });

    it('rerolls one of two failed shots without submitting the other', async () => {
      const { submittedKeys, newRunner, read, reroll } = await setup(
        {
          async inspectVideoTask(_actor, taskId) {
            return { taskId, status: 'succeeded', assetUrl: 'mock://video/ok', mimeType: 'video/mp4' };
          },
        },
        [
          { status: 'failed', stage: 'failed', error: 'first failed' },
          { status: 'failed', stage: 'failed', error: 'second failed' },
        ],
      );
      const { runId } = await read();
      await newRunner().tickOnce();
      assert.deepEqual(submittedKeys, [], 'Failed shots must wait for a reroll');
      assert.equal((await read()).status, 'failed');

      await reroll(1);
      await newRunner().tickOnce();
      let run = await read();
      assert.deepEqual(submittedKeys, [`${runId}:shot_01:v2`]);
      assert.equal(run.state.shots?.[0].status, 'succeeded');
      assert.equal(run.state.shots?.[1].status, 'failed');
      assert.equal(run.state.shots?.[1].error, 'second failed');
      assert.equal(run.status, 'failed', 'A run with a failed shot must not be stitched');
      assert.equal(run.errorMessage, 'Clip 02: second failed');

      await reroll(2, { retryAllFailed: true });
      await newRunner().tickOnce();
      run = await read();
      assert.equal(run.status, 'succeeded');
      assert.equal(submittedKeys.length, 2);
    });
  });

  it('inserts a PostgreSQL batch in one statement and returns it in the submitted order', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    let fail = true;
    const pool = {
      async query(sql: string, params: unknown[]) {
        queries.push({ sql, params });
        if (fail) throw new Error('value too long for type character varying(64)');
        const rows = [];
        for (let i = 0; i < params.length; i += 11) {
          const [workspace_id, user_id, run_id, batch_id, app_slug, title, mode, input, state, , ms] = params.slice(i, i + 11);
          rows.unshift({
            workspace_id, user_id, run_id, batch_id, app_slug, title, mode, status: 'queued', current_step: 'queued',
            input: JSON.parse(String(input)), state: JSON.parse(String(state)), credits_charged: 0,
            created_at_ms: ms, updated_at_ms: ms, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          });
        }
        return { rows, rowCount: rows.length };
      },
    } as unknown as Parameters<typeof createPgWorkflowAppsStore>[0];
    const pgStore = createPgWorkflowAppsStore(pool);
    const entries = ['One', 'Two', 'Three'].map((title) => ({
      batchId: 'batch_1',
      appSlug: 'drama-ad',
      title,
      mode: 'auto' as const,
      input: { title },
      state: { steps: [], outputs: {}, traces: [] },
      actorSnapshot: {
        userId: 'u', authUserId: 'u', appUserId: 'u', workspaceId: 'ws',
        workspaceType: 'team' as const, memberId: 'm', role: 'owner' as const,
      },
    }));
    const owner = { workspaceId: 'ws', userId: 'u' };
    await assert.rejects(() => pgStore.createRuns(owner, entries), /value too long/);
    assert.equal(queries.length, 1, 'A failed batch must be one failed statement');
    fail = false;
    const created = await pgStore.createRuns(owner, entries);
    assert.equal(queries.length, 2);
    assert.deepEqual(created.map((run) => run.title), ['One', 'Two', 'Three']);
    assert.deepEqual(await pgStore.createRuns(owner, []), []);
    assert.equal(queries.length, 2);
  });

  it('requires turnaround approval before video generation and rejects restitch or invalid/active requeues', async () => {
    const store = createMemoryWorkflowAppsStore();
    const storage = createMemoryObjectStorage();
    const baseAmr = createMockAmrClient();
    let videoSubmitCount = 0;
    const amr: CloudAmrClient = {
      ...baseAmr,
      async submitVideo(actor, key, payload) {
        videoSubmitCount += 1;
        return baseAmr.submitVideo(actor, key, payload);
      },
    };
    const runner = new StandaloneWorkflowRunner({
      store,
      storage,
      amr,
      stitcher: createStandaloneStitcher(storage, { allowMockFallback: true }),
      mediaPollDelayMs: 5,
    });
    const { app } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr,
      sessionResolver: createDevSessionResolver(),
      allowedOrigins: ['https://apps.open-design.test'],
      concurrencyLimit: 3,
      readiness: { async checkReady() { return { ok: true, checks: { postgres: true } }; }, async close() {} },
    });

    const submitRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'confirm_turnaround', items: [{ title: 'Approval Gate', script: 'Host: Hi' }] }),
    });
    const { runs } = (await submitRes.json()) as { runs: Array<{ runId: string; workspaceId: string; userId: string }> };
    const { runId, workspaceId, userId } = runs[0];

    // Advance to awaiting_confirmation
    assert.equal(await runner.tickOnce(), true);

    // Reroll shot & retry-stitch MUST be rejected with 409 while awaiting confirmation
    const rerollBlocked = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/shots/1/reroll`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(rerollBlocked.status, 409);

    const restitchBlocked = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/retry-stitch`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(restitchBlocked.status, 409);

    // Even if DB row were forcefully queued at shots without confirmedAt, worker must pause without submitting video
    assert.ok(await store.updateRunProgress(workspaceId, runId, { status: 'queued', currentStep: 'shots' }));
    assert.equal(await runner.tickOnce(), true);
    assert.equal(videoSubmitCount, 0, 'Worker must never submit video jobs for unconfirmed confirm_turnaround run');
    const paused = (await (await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}`)).json()) as {
      run: { status: string };
    };
    assert.equal(paused.run.status, 'awaiting_confirmation');

    // Confirm and complete run, then verify non-existent shot index and missing-clip restitch are rejected
    const confirmRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/confirm`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(confirmRes.status, 200);
    // Requeue while actively queued must return 409
    const activeRequeue = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/reroll-cast`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(activeRequeue.status, 409);

    assert.equal(await runner.tickOnce(), true);
    assert.equal(videoSubmitCount, 1);

    // Non-existent shot index returns 409
    const missingShot = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/shots/9/reroll`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingShot.status, 409);

    // Simulate a failed shot and verify restitch is rejected with 409 and submits no videos
    const current = await store.getRun({ workspaceId, userId }, 'drama-ad', runId);
    assert.ok(current);
    assert.ok(
      await store.updateRunProgress(workspaceId, runId, {
        status: 'failed',
        currentStep: 'shots',
        state: {
          ...current.state,
          shots: (current.state.shots ?? []).map((s) => ({ ...s, status: 'failed' })),
        },
      }),
    );
    const restitchMissingClips = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/retry-stitch`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(restitchMissingClips.status, 409);
    assert.equal(videoSubmitCount, 1);

    // Real stitcher (default allowMockFallback=false) must fail on unprobeable stub bytes instead of publishing clip #1
    const strictStitcher = createStandaloneStitcher(storage);
    await assert.rejects(
      () =>
        strictStitcher.stitch({
          workspaceId,
          runId: 'strict_run',
          clips: [{ index: 1, buffer: Buffer.from('not-a-real-mp4') }],
          srt: '',
        }),
      /failed to probe media stream/,
    );
  });

  it('parses live ADR 0005 /api/v1/media/models rows (model, kind, capability envelope) for both UI and worker', async () => {
    const capturedVideoPayloads: Record<string, unknown>[] = [];
    const client = createAmrClient({
      apiInternalUrl: 'http://amr-api.internal:8080',
      linkInternalUrl: 'http://amr-link.internal:8080',
      internalToken: 'amr-secret-token',
      fetchImpl: (async (url, init) => {
        const href = String(url);
        if (href.endsWith('/api/v1/media/models')) {
          return Response.json({
            models: [
              {
                model: 'seedream-5.0-flash',
                kind: 'image',
                display_name: 'Seedream 5.0 Flash (Live)',
                enabled: true,
                capabilities: {
                  edits: true,
                  max_input_images: 10,
                  profiles: {
                    generations: {
                      profiles: [
                        { aspect_ratio: '3:2', resolution: '2K' },
                        { aspect_ratio: '9:16', resolution: '2K' },
                      ],
                      default: { aspect_ratio: '3:2', resolution: '2K' },
                    },
                  },
                },
              },
              {
                model: 'magi-2-live',
                kind: 'video',
                display_name: 'Magi 2 Live Flagship',
                enabled: true,
                capabilities: {
                  max_input_images: 4,
                  durations: { values: [5, 8], default: 5 },
                  ratios: { values: ['9:16', '16:9'], default: '9:16' },
                  audio: { values: ['on', 'off'], default: 'on' },
                },
              },
              {
                model: 'doubao-seedance-2-6-silent',
                kind: 'video',
                display_name: 'Seedance Silent',
                enabled: true,
                capabilities: {
                  max_input_images: 2,
                  durations: { values: [5], default: 5 },
                  ratios: { values: ['9:16'], default: '9:16' },
                  audio: false,
                },
              },
              {
                model: 'disabled-video',
                kind: 'video',
                display_name: 'Disabled Video',
                enabled: false,
                capabilities: { durations: { values: [5], default: 5 } },
              },
              {
                model: 'tripo-3.0',
                kind: '3d_generations',
                display_name: 'Tripo 3D',
                enabled: true,
                capabilities: {},
              },
            ],
          });
        }
        if (href.endsWith('/v1/chat/completions')) {
          return Response.json({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'Live Catalog Test',
                    visualStyle: 'Cinematic',
                    turnaroundPrompt: '3:2 studio turnaround',
                    characters: [{ name: 'Host', appearance: 'Young host', wardrobe: 'Jacket' }],
                    beats: [
                      {
                        index: 1,
                        durationSec: 7,
                        camera: 'MCU',
                        action: 'Speaks',
                        dialogue: 'Host: Testing live catalog!',
                        lines: [{ speaker: 'Host', text: 'Testing live catalog!', startSec: 0.1 }],
                        visualPrompt: 'MCU host speaking.',
                      },
                    ],
                  }),
                },
              },
            ],
          });
        }
        if (href.endsWith('/api/v1/media/images/generations')) {
          return Response.json({
            task_id: 'img_live_1',
            status: 'succeeded',
            b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          });
        }
        if (href.endsWith('/api/v1/media/uploads')) {
          return Response.json({ asset_id: 'amr_live_ref_1', upload_url: 'https://s3.test/live-put' });
        }
        if (href === 'https://s3.test/live-put') return new Response('', { status: 200 });
        if (href.endsWith('/commit')) return Response.json({ ok: true });
        if (href.endsWith('/api/v1/media/videos/tasks') && init?.method === 'POST') {
          capturedVideoPayloads.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return Response.json({ task_id: 'vid_live_1', status: 'succeeded', video_url: 'https://cdn.test/live.mp4' });
        }
        if (href === 'https://cdn.test/live.mp4') {
          return new Response(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]), {
            status: 200,
            headers: { 'content-type': 'video/mp4' },
          });
        }
        if (href.endsWith('/api/v1/media/videos/tasks/vid_cancel_9') && init?.method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        if (href.endsWith('/api/v1/media/images/tasks/img_cancel_9') && init?.method === 'DELETE') {
          return new Response(null, { status: 404 });
        }
        return Response.json({}, { status: 404 });
      }) as typeof fetch,
    });

    const store = createMemoryWorkflowAppsStore();
    const storage = createMemoryObjectStorage();
    const runner = new StandaloneWorkflowRunner({
      store,
      storage,
      amr: client,
      stitcher: createStandaloneStitcher(storage, { allowMockFallback: true }),
      mediaPollDelayMs: 5,
    });
    const { app } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr: client,
      sessionResolver: createDevSessionResolver(),
      allowedOrigins: ['https://apps.open-design.test'],
      concurrencyLimit: 3,
      readiness: { async checkReady() { return { ok: true, checks: { postgres: true } }; }, async close() {} },
    });

    // 1. UI route returns the live image & video models with parsed capabilities, excluding disabled & 3d models
    const modelsRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/models`);
    assert.equal(modelsRes.status, 200);
    const { models } = (await modelsRes.json()) as {
      models: Array<{
        modelId: string;
        label: string;
        modality: string;
        supportedDurations?: number[];
        supportedRatios?: string[];
        defaultDurationSec?: number;
        maxInputImages?: number;
        supportsAudioToggle?: boolean;
      }>;
    };
    assert.equal(models.length, 3);
    const liveImage = models.find((m) => m.modelId === 'seedream-5.0-flash');
    assert.ok(liveImage);
    assert.deepEqual(liveImage.supportedRatios, ['3:2', '9:16']);
    const liveVideo = models.find((m) => m.modelId === 'magi-2-live');
    assert.ok(liveVideo);
    assert.equal(liveVideo.label, 'Magi 2 Live Flagship');
    assert.equal(liveVideo.modality, 'video');
    assert.deepEqual(liveVideo.supportedDurations, [5, 8]);
    assert.equal(liveVideo.defaultDurationSec, 5);
    assert.deepEqual(liveVideo.supportedRatios, ['9:16', '16:9']);
    assert.equal(liveVideo.maxInputImages, 4);
    assert.equal(liveVideo.supportsAudioToggle, true);
    const silentVideo = models.find((m) => m.modelId === 'doubao-seedance-2-6-silent');
    assert.ok(silentVideo);
    assert.equal(silentVideo.supportsAudioToggle, false, 'Explicit capabilities.audio=false must override regex fallback');

    // 2. Worker snaps beat duration (7s -> 8s from advertised [5, 8]), uses reference role, and sends generate_audio
    const submitRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'auto',
        videoModel: 'magi-2-live',
        items: [{ title: 'Live Model Run', script: 'Host: Testing live catalog!' }],
      }),
    });
    assert.equal(submitRes.status, 201);
    assert.equal(await runner.tickOnce(), true);
    assert.equal(capturedVideoPayloads.length, 1);
    assert.equal(capturedVideoPayloads[0].model, 'magi-2-live');
    assert.equal(capturedVideoPayloads[0].duration, 8, 'Worker must snap 7s beat to advertised [5, 8] -> 8s');
    assert.equal(capturedVideoPayloads[0].generate_audio, true);
    assert.equal((capturedVideoPayloads[0].images as Array<{ role: string }>)[0].role, 'reference');
  });

  it('emits contract-valid Tracking v2 work_created, work_usable_reached, and export_finished with stream guards and fail-open isolation', async () => {
    const events: Array<{ actor: StandaloneV2Actor; event: StandaloneV2ServerEvent }> = [];
    const trackingSink = (actor: StandaloneV2Actor, event: StandaloneV2ServerEvent) => {
      events.push({ actor, event });
    };

    const store = createMemoryWorkflowAppsStore();
    const storage = createMemoryObjectStorage();
    const amr = createMockAmrClient();
    const runner = new StandaloneWorkflowRunner({
      store,
      storage,
      amr,
      stitcher: createStandaloneStitcher(storage, { allowMockFallback: true }),
      trackingSink,
      mediaPollDelayMs: 5,
    });
    const { app } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr,
      sessionResolver: createDevSessionResolver(),
      allowedOrigins: ['https://apps.open-design.test'],
      concurrencyLimit: 3,
      readiness: { async checkReady() { return { ok: true, checks: { postgres: true } }; }, async close() {} },
      trackingSink,
    });

    // 1. Create drama-ad run -> studio=tv work_created(brief)
    const createRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'auto',
        items: [{ title: 'Tracking Drama', script: 'Host: Hello!' }],
      }),
    });
    assert.equal(createRes.status, 201);
    const { runs: createdRuns } = (await createRes.json()) as { runs: Array<{ runId: string }> };
    const runId = createdRuns[0].runId;
    assert.equal(events.filter((e) => e.event.eventName === 'work_created').length, 1);
    assert.equal(events[0].actor.studio, 'tv');
    assert.equal(events[0].actor.workType, 'motion');

    // 2. Worker completion -> studio=tv work_usable_reached(usable_seq=1) persisted in run.state
    assert.equal(await runner.tickOnce(), true);
    const usableEvents = events.filter((e) => e.event.eventName === 'work_usable_reached');
    assert.equal(usableEvents.length, 1);
    assert.equal(usableEvents[0].actor.studio, 'tv');
    assert.equal(usableEvents[0].event.props.work_id, runId);
    assert.equal(usableEvents[0].event.props.usable_seq, 1);

    // 2b. Restart / second worker instance advances usable_seq to 2 after shot reroll + restitch
    const rerollRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/shots/1/reroll`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(rerollRes.status, 200);
    const freshWorkerAfterRestart = new StandaloneWorkflowRunner({
      store,
      storage,
      amr,
      stitcher: createStandaloneStitcher(storage, { allowMockFallback: true }),
      trackingSink,
      mediaPollDelayMs: 5,
    });
    assert.equal(await freshWorkerAfterRestart.tickOnce(), true);
    const usableAfterRestart = events.filter((e) => e.event.eventName === 'work_usable_reached');
    assert.equal(usableAfterRestart.length, 2);
    assert.equal(usableAfterRestart[1].event.props.usable_seq, 2);

    // 3. Inline preview & Range 206 do NOT emit export_finished; full ?download=1 on final & export.zip DO
    const inlinePreview = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/artifacts/final`);
    assert.equal(inlinePreview.status, 200);
    await inlinePreview.arrayBuffer();

    const rangeDownload = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/artifacts/final?download=1`, {
      headers: { range: 'bytes=0-3' },
    });
    assert.equal(rangeDownload.status, 206);
    await rangeDownload.arrayBuffer();
    assert.equal(events.filter((e) => e.event.eventName === 'export_finished').length, 0);

    const cancelledDownload = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/artifacts/final?download=1`);
    assert.equal(cancelledDownload.status, 200);
    await cancelledDownload.body?.cancel();
    assert.equal(events.filter((e) => e.event.eventName === 'export_finished').length, 0);

    const fullMp4 = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/artifacts/final?download=1`);
    assert.equal(fullMp4.status, 200);
    await fullMp4.arrayBuffer();

    const fullZip = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/export.zip`);
    assert.equal(fullZip.status, 200);
    await fullZip.arrayBuffer();

    const exportEvents = events.filter((e) => e.event.eventName === 'export_finished');
    assert.equal(exportEvents.length, 2);
    assert.equal(exportEvents[0].event.props.format, 'mp4');
    assert.equal(exportEvents[1].event.props.format, 'source_zip');

    // 4. Clone emits work_created(remix, source_work_id)
    const cloneRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs/${runId}/clone`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({ count: 1, mode: 'auto' }),
    });
    assert.equal(cloneRes.status, 201);
    const cloneCreated = events.filter((e) => e.event.eventName === 'work_created').at(-1);
    assert.ok(cloneCreated && cloneCreated.event.eventName === 'work_created');
    assert.equal(cloneCreated.event.props.create_mode, 'remix');
    assert.equal(cloneCreated.event.props.source_work_id, runId);

    // 5. Custom marketing app emits studio=marketing
    const customAppRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({
        slug: 'promo-banner-kit',
        name: 'Promo Banner Kit',
        orchestratorKind: 'atomic_chain',
        config: { steps: [{ id: 'hero', label: 'Hero Poster', kind: 'image', promptTemplate: 'Poster for {{brand}}' }] },
      }),
    });
    assert.equal(customAppRes.status, 201);
    const mktRunRes = await app.request(`${WORKFLOW_APPS_API_PREFIX}/promo-banner-kit/runs`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', items: [{ title: 'Summer Poster', values: { brand: 'OpenDesign' } }] }),
    });
    assert.equal(mktRunRes.status, 201);
    const mktCreated = events.at(-1);
    assert.ok(mktCreated && mktCreated.event.eventName === 'work_created');
    assert.equal(mktCreated.actor.studio, 'marketing');
    assert.equal(mktCreated.actor.workType, 'other');

    // Every captured event passes strict Tracking v2 contract validation
    for (const captured of events) {
      const built = buildStandaloneV2EventRecord(captured.actor, captured.event, {
        envName: 'test',
        testRunId: '33333333-3333-4333-8333-333333333333',
        appVersion: '2.0.0',
      });
      assert.equal(built.ok, true, `Invalid v2 event: ${captured.event.eventName}`);
    }

    // 6. Throwing sink never breaks persisted 201 run creation
    const { app: failingSinkApp } = createWorkflowAppsHttpApp({
      store,
      storage,
      amr,
      sessionResolver: createDevSessionResolver(),
      allowedOrigins: ['https://apps.open-design.test'],
      concurrencyLimit: 3,
      readiness: { async checkReady() { return { ok: true, checks: { postgres: true } }; }, async close() {} },
      trackingSink: () => {
        throw new Error('analytics outage');
      },
    });
    const resilientRes = await failingSinkApp.request(`${WORKFLOW_APPS_API_PREFIX}/drama-ad/runs`, {
      method: 'POST',
      headers: { origin: 'https://apps.open-design.test', 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', items: [{ title: 'Fail Open', script: 'Host: Resilient' }] }),
    });
    assert.equal(resilientRes.status, 201);
  });
});
