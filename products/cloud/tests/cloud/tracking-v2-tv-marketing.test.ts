import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { workflowAppsApiPath } from '../../shared/workflow-apps.ts';
import { V2_STUDIOS } from '../../tracking/v2/enums.ts';
import { normalizeStudio } from '../../tracking/v2/contract.ts';
import { resolveMediaGenerateTrackingAttribution } from '../../src/services/media-tracking-attribution.ts';
import { parseWebMcpTrackingReport } from '../../src/routes/webmcp-tracking.ts';
import { resolveMcpToolWorkType } from '../../src/mcp/tool-dispatcher.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import {
  WorkflowAppRunner,
  buildInitialWorkflowRunState,
  emitWorkflowRunUsableReached,
  resolveWorkflowAppV2Studio,
  resolveWorkflowRunUsableOutputRevision,
} from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';
import { WorkUsableMilestoneService } from '../../src/services/work-usable-milestones.ts';
import type { CloudTrackingHandle } from '../../src/cloud-tracking.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { createFakeMediaJobs, createMemoryStorage, makeAuth } from './workflow-apps-fixtures.ts';

async function flushAsyncTasks(ms = 25): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Tracking v2 TV & Marketing studio attribution', () => {
  it('includes tv and marketing in V2_STUDIOS and splits normalizeStudio cleanly', () => {
    assert.ok(V2_STUDIOS.includes('tv'));
    assert.ok(V2_STUDIOS.includes('marketing'));

    for (const slug of ['tv', 'opentv', 'short-drama', 'shortdrama', 'short_drama', 'drama', 'drama-ad', 'drama_ad']) {
      assert.equal(normalizeStudio(slug), 'tv', `expected ${slug} -> tv`);
    }
    for (const slug of ['ads', 'openads', 'open_ads', 'marketing', 'ad_studio']) {
      assert.equal(normalizeStudio(slug), 'marketing', `expected ${slug} -> marketing`);
    }
    for (const slug of ['openmotion', 'video', 'cinema', 'sound', 'audio']) {
      assert.equal(normalizeStudio(slug), 'motion', `expected ${slug} -> motion`);
    }
  });

  it('preserves tv and marketing in media attribution, WebMCP parser, and MCP/WebMCP work_type alignment', () => {
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: 'run_drama_1',
        explicitStudio: 'tv',
      }),
      { studio: 'tv', workType: 'motion' },
    );
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: 'run_ads_1',
        explicitStudio: 'marketing',
        explicitWorkType: 'design',
      }),
      { studio: 'marketing', workType: 'design' },
    );

    const tvParsed = parseWebMcpTrackingReport({
      call_id: '11111111-1111-4111-8111-111111111111',
      tool_name: 'openmotion_studio_inspect',
      outcome: 'success',
      duration_ms: 42,
      studio: 'tv',
    });
    assert.equal(tvParsed?.studio, 'tv');

    const mktParsed = parseWebMcpTrackingReport({
      call_id: '22222222-2222-4222-8222-222222222222',
      tool_name: 'openmotion_studio_inspect',
      outcome: 'success',
      duration_ms: 19,
      studio: 'marketing',
    });
    assert.equal(mktParsed?.studio, 'marketing');

    const odiParsed = parseWebMcpTrackingReport({
      call_id: '33333333-3333-4333-8333-333333333333',
      tool_name: 'openmotion_studio_inspect',
      outcome: 'success',
      duration_ms: 15,
      work_id: 'work_odi_1',
      studio: 'odi',
    });
    assert.equal(odiParsed?.studio, 'odi');
    assert.equal(resolveMcpToolWorkType(odiParsed!.studio, odiParsed!.props.work_id), 'none');
    assert.equal(resolveMcpToolWorkType('super_agent', 'work_sa_1'), 'none');
    assert.equal(resolveMcpToolWorkType('odi', 'work_odi_1'), 'none');
    assert.equal(resolveMcpToolWorkType('tv', 'work_tv_1'), 'motion');
    assert.equal(resolveMcpToolWorkType('marketing', 'work_mkt_1'), 'other');
    assert.equal(resolveMcpToolWorkType('design', 'work_des_1'), 'design');
    assert.equal(resolveMcpToolWorkType('game', 'work_game_1'), 'game');
    assert.equal(resolveMcpToolWorkType('motion', undefined), 'none');
  });

  it('split-runner regression: API creates drama-ad run, stitch worker records one work_usable_reached, deduplicates retry, and advances usable_seq on shot reroll', async () => {
    const auth = makeAuth({ appUserId: 'app_u_split', externalWorkspaceId: 'ws_ext_split' });
    const store = createMemoryWorkflowAppsStore();
    const media = createFakeMediaJobs(0);
    const memStorage = createMemoryStorage();
    const milestones = new WorkUsableMilestoneService(null);

    const createdEvents: Array<{ actor: Record<string, unknown>; props: Record<string, unknown> }> = [];
    const usableEvents: Array<{ actor: Record<string, unknown>; props: Record<string, unknown> }> = [];
    const cloudTracking = {
      trackWorkCreated(actor: Record<string, unknown>, props: Record<string, unknown>) {
        createdEvents.push({ actor, props });
        return true;
      },
      trackWorkUsableReached(actor: Record<string, unknown>, props: Record<string, unknown>) {
        usableEvents.push({ actor, props });
        return true;
      },
      trackExportFinished() {
        return true;
      },
    } as unknown as CloudTrackingHandle;

    const apiRunner = new WorkflowAppRunner({
      store,
      mediaJobs: media.port,
      storage: memStorage.storage,
      cloudTracking,
      workUsableMilestones: milestones,
      excludeSteps: ['stitch'],
    });
    const workerStitchRunner = new WorkflowAppRunner({
      store,
      mediaJobs: {
        async submitGeneration() {
          throw new Error('stitch worker should not submit media jobs');
        },
        async getJob() {
          throw new Error('stitch worker should not poll media jobs');
        },
        async cancelJob() {
          return {};
        },
      },
      storage: memStorage.storage,
      readAssetBytes: async ({ assetId }) => Buffer.from(`clip-${assetId}`),
      stitcher: {
        async stitchDramaAd({ workspaceId, runId, clips }) {
          const cleanStorageKey = `workspaces/${workspaceId}/workflow-apps/${runId}/clean.mp4`;
          const finalStorageKey = `workspaces/${workspaceId}/workflow-apps/${runId}/final.mp4`;
          const cleanBuf = Buffer.concat(clips.map((c) => c.buffer));
          const finalBuf = Buffer.concat([Buffer.from('FINAL:'), cleanBuf]);
          await memStorage.storage.putObject(cleanStorageKey, cleanBuf, 'video/mp4', cleanBuf.byteLength);
          await memStorage.storage.putObject(finalStorageKey, finalBuf, 'video/mp4', finalBuf.byteLength);
          return {
            cleanStorageKey,
            cleanBytes: cleanBuf.byteLength,
            finalStorageKey,
            finalBytes: finalBuf.byteLength,
            usedFfmpeg: true,
          };
        },
      },
      cloudTracking,
      workUsableMilestones: milestones,
      onlySteps: ['stitch'],
    });

    const app = new Hono();
    app.route(
      workflowAppsApiPath(),
      createWorkflowAppRoutes({
        store,
        runner: apiRunner,
        storage: memStorage.storage,
        cloudTracking,
        workUsableMilestones: milestones,
        getAuth: () => auth,
      }),
    );

    const submitRes = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'auto',
        items: [
          {
            title: 'Split Runner Drama',
            script: '(1) 4s\nA: Line 1\n(2) 4s\nB: Line 2\n(3) 4s\nA: Line 3\n(4) 4s\nB: Line 4\n(5) 4s\nA: Line 5\n(6) 4s\nB: Line 6',
          },
        ],
      }),
    });
    assert.equal(submitRes.status, 201);
    const { runs } = (await submitRes.json()) as { runs: Array<{ runId: string }> };
    const runId = runs[0]!.runId;

    assert.equal(createdEvents.length, 1);
    assert.equal(createdEvents[0]!.actor.studio, 'tv');
    assert.equal(createdEvents[0]!.actor.workType, 'motion');
    assert.equal(createdEvents[0]!.props.work_id, runId);
    assert.equal(createdEvents[0]!.props.create_mode, 'brief');

    // API runner drives plan -> turnaround -> shots, stopping before stitch.
    for (let i = 0; i < 6; i++) {
      if (!(await apiRunner.tickOnce())) break;
    }
    await flushAsyncTasks();
    assert.equal(usableEvents.length, 0);

    // Worker stitch runner finishes stitch and emits exactly 1 work_usable_reached.
    assert.equal(await workerStitchRunner.tickOnce(), true);
    await flushAsyncTasks();
    assert.equal(usableEvents.length, 1);
    assert.equal(usableEvents[0]!.actor.studio, 'tv');
    assert.equal(usableEvents[0]!.actor.workType, 'motion');
    assert.equal(usableEvents[0]!.props.work_id, runId);
    assert.equal(usableEvents[0]!.props.usable_seq, 1);
    assert.equal(usableEvents[0]!.props.verification, 'preview_verified');

    // Replaying the exact same stitched output (retry-stitch with unchanged shots) must NOT double-emit.
    const retryRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/retry-stitch`), {
      method: 'POST',
    });
    assert.equal(retryRes.status, 200);
    assert.equal(await workerStitchRunner.tickOnce(), true);
    await flushAsyncTasks();
    assert.equal(usableEvents.length, 1);

    // Rerolling shot #3 advances shot version -> re-stitching produces a revised video -> usable_seq advances to 2.
    const rerollRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/shots/3/reroll`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adjustPrompt: 'Stronger close-up emotion' }),
    });
    assert.equal(rerollRes.status, 200);
    for (let i = 0; i < 4; i++) {
      if (!(await apiRunner.tickOnce())) break;
    }
    assert.equal(await workerStitchRunner.tickOnce(), true);
    await flushAsyncTasks();
    assert.equal(usableEvents.length, 2);
    assert.equal(usableEvents[1]!.props.usable_seq, 2);
  });

  it('isolates throwing trackers on run creation and downloads, and requires completed streams before emitting export_finished', async () => {
    const auth = makeAuth({ appUserId: 'app_u_iso', externalWorkspaceId: 'ws_ext_iso' });
    const store = createMemoryWorkflowAppsStore();
    const media = createFakeMediaJobs(0);
    const memStorage = createMemoryStorage();

    let nudgeCount = 0;
    const runner = new WorkflowAppRunner({ store, mediaJobs: media.port, storage: memStorage.storage });
    const origNudge = runner.nudge.bind(runner);
    runner.nudge = () => {
      nudgeCount += 1;
      origNudge();
    };

    const throwingTracking = {
      trackWorkCreated() {
        throw new Error('tracker exploded on create');
      },
      trackWorkUsableReached() {
        throw new Error('tracker exploded on usable');
      },
      trackExportFinished() {
        throw new Error('tracker exploded on export');
      },
    } as unknown as CloudTrackingHandle;
    const throwingMilestones = {
      recordWorkCreated() {
        throw new Error('milestone exploded on create');
      },
    } as unknown as WorkUsableMilestoneService;

    const app = new Hono();
    app.route(
      workflowAppsApiPath(),
      createWorkflowAppRoutes({
        store,
        runner,
        storage: memStorage.storage,
        cloudTracking: throwingTracking,
        workUsableMilestones: throwingMilestones,
        getAuth: () => auth,
      }),
    );

    const createRes = await app.request(workflowAppsApiPath('/drama-ad/runs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'auto',
        items: [
          { title: 'Batch 1', script: '(1) 4s\nA: hi\n(2) 4s\nB: yo' },
          { title: 'Batch 2', script: '(1) 4s\nA: hi\n(2) 4s\nB: yo' },
          { title: 'Batch 3', script: '(1) 4s\nA: hi\n(2) 4s\nB: yo' },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const { runs } = (await createRes.json()) as { runs: Array<{ runId: string }> };
    assert.equal(runs.length, 3);
    assert.equal(nudgeCount, 1);

    // Seed final MP4 artifact so ZIP and MP4 download endpoints serve real streams.
    const runId = runs[0]!.runId;
    const mp4Key = `workspaces/${auth.workspaceId}/workflow-apps/${runId}/final.mp4`;
    const mp4Bytes = Buffer.from('0123456789abcdef'.repeat(8));
    await memStorage.storage.putObject(mp4Key, mp4Bytes, 'video/mp4', mp4Bytes.byteLength);
    const seeded = await store.getRun({ workspaceId: auth.workspaceId, userId: auth.userId }, 'drama-ad', runId);
    await store.updateRunProgress(auth.workspaceId, runId, {
      status: 'succeeded',
      currentStep: 'completed',
      state: {
        ...seeded!.state,
        outputs: {
          final: {
            slot: 'final',
            label: 'Final Video',
            kind: 'video',
            mimeType: 'video/mp4',
            storageKey: mp4Key,
            bytes: mp4Bytes.byteLength,
          },
        },
      },
    });

    // Even with throwing tracker, ZIP and MP4 downloads return 200 with intact bodies.
    const zipThrowingRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/export.zip`));
    assert.equal(zipThrowingRes.status, 200);
    assert.ok((await zipThrowingRes.arrayBuffer()).byteLength > 0);
    const mp4ThrowingRes = await app.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/artifacts/final?download=1`));
    assert.equal(mp4ThrowingRes.status, 200);
    assert.equal((await mp4ThrowingRes.arrayBuffer()).byteLength, mp4Bytes.byteLength);

    // Now mount with an observing tracker & custom stream storage to verify completion/cancellation/error semantics.
    const exportEvents: Array<{ actor: Record<string, unknown>; props: Record<string, unknown> }> = [];
    const observingTracking = {
      trackWorkCreated: () => true,
      trackWorkUsableReached: () => true,
      trackExportFinished(actor: Record<string, unknown>, props: Record<string, unknown>) {
        exportEvents.push({ actor, props });
        return true;
      },
    } as unknown as CloudTrackingHandle;

    let failMidstream = false;
    const streamingStorage = {
      ...memStorage.storage,
      async getObjectStream(key: string) {
        if (failMidstream) {
          let sent = false;
          const broken = new Readable({
            read() {
              if (!sent) {
                sent = true;
                this.push(Buffer.from('partial-chunk'));
              } else {
                this.destroy(new Error('midstream S3 read failure'));
              }
            },
          });
          return { stream: broken, contentLength: mp4Bytes.byteLength, etag: '"etag-1"' };
        }
        const buf = await memStorage.storage.getObjectBuffer(key);
        const chunks = [buf.subarray(0, 16), buf.subarray(16)];
        let idx = 0;
        const okStream = new Readable({
          read() {
            if (idx < chunks.length) this.push(chunks[idx++]);
            else this.push(null);
          },
        });
        return { stream: okStream, contentLength: buf.byteLength, etag: '"etag-1"' };
      },
    };

    const obsApp = new Hono();
    obsApp.route(
      workflowAppsApiPath(),
      createWorkflowAppRoutes({
        store,
        runner,
        storage: streamingStorage,
        cloudTracking: observingTracking,
        getAuth: () => auth,
      }),
    );

    // Excluded paths: HEAD, inline preview (download=0), and 206 Range must emit 0 events.
    const headRes = await obsApp.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/export.zip`), { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    const inlineRes = await obsApp.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/artifacts/final`));
    assert.equal(inlineRes.status, 200);
    await inlineRes.arrayBuffer();
    assert.equal(exportEvents.length, 0);

    // Cancelled MP4 download emits 0 events.
    const cancelRes = await obsApp.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/artifacts/final?download=1`));
    assert.equal(cancelRes.status, 200);
    const cancelReader = cancelRes.body!.getReader();
    await cancelReader.read();
    await cancelReader.cancel('user aborted');
    assert.equal(exportEvents.length, 0);

    // Midstream read error emits 0 events.
    failMidstream = true;
    const errRes = await obsApp.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/artifacts/final?download=1`));
    assert.equal(errRes.status, 200);
    await assert.rejects(() => errRes.arrayBuffer());
    assert.equal(exportEvents.length, 0);

    // Completed MP4 download and completed ZIP download each emit 1 export_finished(outcome='success').
    failMidstream = false;
    const fullMp4 = await obsApp.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/artifacts/final?download=1`));
    assert.equal(fullMp4.status, 200);
    assert.equal((await fullMp4.arrayBuffer()).byteLength, mp4Bytes.byteLength);
    assert.equal(exportEvents.length, 1);
    assert.equal(exportEvents[0]!.actor.studio, 'tv');
    assert.equal(exportEvents[0]!.props.format, 'mp4');

    const fullZip = await obsApp.request(workflowAppsApiPath(`/drama-ad/runs/${runId}/export.zip`));
    assert.equal(fullZip.status, 200);
    assert.ok((await fullZip.arrayBuffer()).byteLength > 0);
    assert.equal(exportEvents.length, 2);
    assert.equal(exportEvents[1]!.actor.studio, 'tv');
    assert.equal(exportEvents[1]!.props.format, 'source_zip');
  });

  it('requires usable deliverable evidence (empty custom workflow emits zero work_usable_reached) and never stalls queue/shutdown on hung milestone writes', async () => {
    assert.equal(resolveWorkflowAppV2Studio('drama-ad'), 'tv');
    assert.equal(resolveWorkflowAppV2Studio('campaign-batch'), 'marketing');

    const auth = makeAuth();
    const store = createMemoryWorkflowAppsStore();
    const media = createFakeMediaJobs(0);
    const memStorage = createMemoryStorage();
    const emitted: Array<{ actor: unknown; props: unknown }> = [];
    const cloudTracking = {
      trackWorkUsableReached(actor: unknown, props: unknown) {
        emitted.push({ actor, props });
        return true;
      },
    } as unknown as CloudTrackingHandle;

    // 1. Empty custom workflow (0 steps, 0 outputs) must NOT emit preview_verified.
    await store.createApp({ workspaceId: auth.workspaceId, userId: auth.userId }, {
      slug: 'empty-custom',
      name: 'Empty Custom',
      headline: 'Empty Custom',
      visibility: 'workspace',
      uiMode: 'schema_form',
      orchestratorKind: 'atomic_chain',
      config: { steps: [] },
    });
    await store.createRuns({ workspaceId: auth.workspaceId, userId: auth.userId }, [
      {
        batchId: 'b_empty',
        appSlug: 'empty-custom',
        title: 'Empty Run',
        mode: 'auto',
        input: { title: 'Empty Run' },
        state: { steps: [], outputs: {}, traces: [] },
        actorSnapshot: null,
      },
    ]);

    const emptyRunner = new WorkflowAppRunner({
      store,
      mediaJobs: media.port,
      storage: memStorage.storage,
      cloudTracking,
      workUsableMilestones: new WorkUsableMilestoneService(null),
    });
    assert.equal(await emptyRunner.tickOnce(), true);
    await flushAsyncTasks();
    assert.equal(emitted.length, 0);

    // Also verify resolveWorkflowRunUsableOutputRevision returns null with no outputs.
    const emptyRecord = {
      appSlug: 'drama-ad',
      runId: 'run_empty',
      state: { steps: [], outputs: {}, traces: [] },
    } as unknown as WorkflowAppRunRecord;
    assert.equal(resolveWorkflowRunUsableOutputRevision(emptyRecord), null);
    await emitWorkflowRunUsableReached({ cloudTracking }, emptyRecord, auth);
    assert.equal(emitted.length, 0);

    // 2. Hung milestone write on 3 runs must not stall subsequent runs or stop() shutdown.
    const campaignApp = await store.createApp({ workspaceId: auth.workspaceId, userId: auth.userId }, {
      slug: 'campaign-batch',
      name: 'Campaign Batch',
      headline: 'Campaign Batch',
      visibility: 'workspace',
      uiMode: 'schema_form',
      orchestratorKind: 'atomic_chain',
      config: {
        steps: [
          { id: 'poster', label: 'Poster', kind: 'image', promptTemplate: '{{title}}' },
        ],
      },
    });
    const createdThree = await store.createRuns({ workspaceId: auth.workspaceId, userId: auth.userId }, [1, 2, 3].map((i) => ({
      batchId: 'b_slow',
      appSlug: 'campaign-batch',
      title: `Run ${i}`,
      mode: 'auto' as const,
      input: { title: `Run ${i}` },
      state: buildInitialWorkflowRunState(campaignApp, 'auto'),
      actorSnapshot: null,
    })));

    const hungMilestones = {
      recordUsableReached() {
        return new Promise(() => {}); // intentionally never resolves
      },
    } as unknown as WorkUsableMilestoneService;

    const slowRunner = new WorkflowAppRunner({
      store,
      mediaJobs: media.port,
      storage: memStorage.storage,
      cloudTracking,
      workUsableMilestones: hungMilestones,
      pollIntervalMs: 10,
      idleIntervalMs: 20,
    });
    const stop = slowRunner.startLoop();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const allRuns = await store.listRuns({ workspaceId: auth.workspaceId, userId: auth.userId }, 'campaign-batch', { limit: 10, scope: 'team' });
      if (allRuns.filter((r) => r.status === 'succeeded').length === createdThree.length) break;
      await flushAsyncTasks(15);
    }
    const finalRuns = await store.listRuns({ workspaceId: auth.workspaceId, userId: auth.userId }, 'campaign-batch', { limit: 10, scope: 'team' });
    assert.equal(
      finalRuns.filter((r) => r.status === 'succeeded').length,
      3,
      `expected 3 succeeded runs, got: ${JSON.stringify(finalRuns.map((r) => ({ id: r.runId, status: r.status, err: r.errorMessage })))}`,
    );
    // Shutdown must settle promptly even while milestone writes remain unresolved.
    await Promise.race([
      stop(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('stop() hung on slow milestone write')), 1000)),
    ]);
  });
});
