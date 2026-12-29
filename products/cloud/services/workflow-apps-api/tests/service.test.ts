import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  createAmrClient,
  createDevSessionResolver,
  createHostSessionResolver,
  createMockAmrClient,
  detectMediaMimeType,
  verifySameOriginCsrf,
} from '@open-design/cloud-amr-kit';
import { WORKFLOW_APPS_API_PREFIX, WORKFLOW_APPS_UI_PREFIX } from '@open-design/workflow-apps-contracts';
import { createWorkflowAppsHttpApp } from '../src/app.ts';
import { createMemoryWorkflowAppsStore, createPgWorkflowAppsStore } from '../src/db/store.ts';
import { createReadinessProbes } from '../src/health.ts';
import { buildSafeMediaEnv, buildSubtitleBurnCommand, createStandaloneStitcher, pickCjkFontFamily } from '../src/media/stitcher.ts';
import { StandaloneWorkflowRunner } from '../src/orchestrator/runner.ts';
import { buildAttachmentDisposition, sanitizeArchiveSegment } from '../src/routes/apps.ts';
import { createMemoryObjectStorage } from '../src/storage/s3.ts';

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
    assert.equal(seenUrls.length, 7);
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
      const stitcher = createStandaloneStitcher(storage);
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
});
