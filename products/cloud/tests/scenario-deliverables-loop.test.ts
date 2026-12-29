import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildScenarioBundle } from '../gateway/scenario-bundle.ts';
import { signScenarioBundleDownload, verifyScenarioBundleDownload } from '../gateway/scenario-bundle-auth.ts';
import { ScenarioRuns, type ScenarioHost } from '../gateway/scenario-runs.ts';
import { readProjectZip } from '../shared/project-zip.ts';
import { buildScenarioRunProgress } from '../shared/scenario-delivery.ts';
import { findScenario } from '../shared/scenarios.ts';
import { fixture } from './fixtures.ts';
import { transport } from './http.ts';
import type { Service } from '../server.ts';
import { pluginRoot } from '../hyperframes.ts';

test('buildScenarioRunProgress distinguishes draft, saved, queued, running, partial, failed, and completed honestly', () =>
  fixture(async store => {
    const scenario = findScenario('black-friday')!;
    const runs = new ScenarioRuns(store.directory, store);

    // 1. Unsaved draft (no runId)
    const draftSnap = buildScenarioRunProgress(null, scenario);
    assert.equal(draftSnap.lifecycle, 'draft');
    assert.equal(draftSnap.runId, null);
    assert.equal(draftSnap.hasActivity, false);

    // 2. Persisted run with no jobs or outputs -> saved
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'progress-test-create',
      brief: { productName: 'AeroBottle' },
    });
    const savedSnap = buildScenarioRunProgress(run, scenario);
    assert.equal(savedSnap.lifecycle, 'saved');
    assert.equal(savedSnap.runId, run.id);
    assert.equal(savedSnap.counts.deliverableCount, 0);

    // 3. Queued job -> queued
    run.steps['product-images'].iterations = [{
      id: 'iter-q',
      number: 1,
      source: 'generated',
      createdAt: 1,
      inputs: [],
      outputs: [],
      job: { jobId: 'job-q', state: 'queued', phase: 'waiting_slot', modality: 'image', model: 'test-img' },
    }];
    run.steps['product-images'].activeIterationId = 'iter-q';
    const queuedSnap = buildScenarioRunProgress(run, scenario);
    assert.equal(queuedSnap.lifecycle, 'queued');
    assert.equal(queuedSnap.steps.find(s => s.stepId === 'product-images')?.state, 'queued');
    assert.equal(queuedSnap.steps.find(s => s.stepId === 'product-images')?.phase, 'waiting_slot');

    // 4. Running job -> running
    run.steps['product-images'].iterations[0].job!.state = 'running';
    run.steps['product-images'].iterations[0].job!.phase = 'rendering';
    const runningSnap = buildScenarioRunProgress(run, scenario);
    assert.equal(runningSnap.lifecycle, 'running');
    assert.equal(runningSnap.steps.find(s => s.stepId === 'product-images')?.state, 'running');

    // 5. Failed with 0 outputs -> failed + retryable
    run.steps['product-images'].iterations[0].job!.state = 'failed';
    run.steps['product-images'].iterations[0].job!.error = 'Provider timeout';
    const failedSnap = buildScenarioRunProgress(run, scenario);
    assert.equal(failedSnap.lifecycle, 'failed');
    const failedStep = failedSnap.steps.find(s => s.stepId === 'product-images')!;
    assert.equal(failedStep.state, 'failed');
    assert.equal(failedStep.error, 'Provider timeout');
    assert.equal(failedStep.retryable, true);
    assert.equal(failedStep.retryKind, 'job');

    // 5b. Completed job with 0 saved deliverables while step status stays in-progress -> missing + retryable + failed
    run.steps['product-images'].status = 'in-progress';
    run.steps['product-images'].iterations[0].job = {
      jobId: 'job-empty',
      state: 'completed',
      modality: 'image',
      model: 'test-img',
    };
    run.steps['product-images'].iterations[0].outputs = [];
    const emptyCompletedSnap = buildScenarioRunProgress(run, scenario);
    assert.equal(emptyCompletedSnap.lifecycle, 'failed');
    assert.equal(emptyCompletedSnap.hasActivity, true);
    assert.equal(emptyCompletedSnap.counts.missingSteps, 1);
    const emptyCompletedStep = emptyCompletedSnap.steps.find(s => s.stepId === 'product-images')!;
    assert.equal(emptyCompletedStep.state, 'missing');
    assert.equal(emptyCompletedStep.retryable, true);
    assert.equal(emptyCompletedStep.retryKind, 'job');

    // 6. Partial: 1 step succeeded while another failed
    run.pool.push({
      id: 'pool-img-1',
      kind: 'image',
      ref: { type: 'asset', assetId: '00000000-0000-4000-8000-000000000001', versionId: '00000000-0000-4000-8000-000000000002' },
      label: 'Hero Shot',
      source: 'generated',
      stepId: 'product-images',
      tags: [],
      pinned: false,
      addedAt: 2,
    });
    run.steps['product-images'].iterations[0].job!.state = 'completed';
    run.steps['product-images'].iterations[0].outputs = [{ type: 'pool', poolItemId: 'pool-img-1' }];
    run.steps['sales-film'].iterations = [{
      id: 'iter-vid-fail',
      number: 1,
      source: 'generated',
      createdAt: 3,
      inputs: [],
      outputs: [],
      job: { jobId: 'job-v', state: 'failed', modality: 'video', model: 'test-vid', error: 'Quota exceeded' },
    }];
    run.steps['sales-film'].activeIterationId = 'iter-vid-fail';
    const partialSnap = buildScenarioRunProgress(run, scenario);
    assert.equal(partialSnap.lifecycle, 'partial');
    assert.equal(partialSnap.counts.succeededSteps, 1);
    assert.equal(partialSnap.counts.failedSteps, 1);
    assert.equal(partialSnap.counts.deliverableCount, 1);

    // 7. Completed: all non-skipped steps have verified outputs
    run.steps['detail-page'].status = 'skipped';
    run.steps['sales-film'].status = 'skipped';
    run.steps['social'].iterations = [{
      id: 'iter-social-ok',
      number: 1,
      source: 'local',
      createdAt: 4,
      inputs: [],
      outputs: [{
        type: 'social',
        posts: [{
          id: 'post-1',
          platform: 'instagram',
          title: 'Launch Post',
          text: 'Verified product copy',
          hashtags: ['#launch'],
          mediaPoolItemIds: [],
          aspect: '4:5',
        }],
      }],
    }];
    run.steps['social'].activeIterationId = 'iter-social-ok';
    const completedSnap = buildScenarioRunProgress(run, scenario);
    assert.equal(completedSnap.lifecycle, 'completed');
    assert.equal(completedSnap.counts.succeededSteps, 2);
    assert.equal(completedSnap.counts.totalSteps, 2);
    assert.equal(completedSnap.issues.length, 0);
  }));

test('short-lived signed download URLs enforce signature, owner scope, run binding, and TTL expiry', () => {
  const now = 1_700_000_000_000;
  const signed = signScenarioBundleDownload({
    bundleId: '11111111-1111-4111-8111-111111111111',
    runId: '22222222-2222-4222-8222-222222222222',
    ownerScope: 'ws-a:user-a',
    ttlSec: 300,
    nowMs: now,
  });
  const parsed = new URL(`http://127.0.0.1${signed.signedDownloadUrl}`);
  const expiresParam = parsed.searchParams.get('expires');
  const sigParam = parsed.searchParams.get('sig');

  assert.deepEqual(
    verifyScenarioBundleDownload({
      bundleId: '11111111-1111-4111-8111-111111111111',
      runId: '22222222-2222-4222-8222-222222222222',
      ownerScope: 'ws-a:user-a',
      expiresParam,
      sigParam,
      nowMs: now + 60_000,
    }),
    { ok: true, expiresAt: now + 300_000 },
  );

  // Tampered signature -> 403
  assert.deepEqual(
    verifyScenarioBundleDownload({
      bundleId: '11111111-1111-4111-8111-111111111111',
      runId: '22222222-2222-4222-8222-222222222222',
      ownerScope: 'ws-a:user-a',
      expiresParam,
      sigParam: `${sigParam}x`,
      nowMs: now + 60_000,
    }),
    { ok: false, code: 'INVALID_DOWNLOAD_TOKEN', status: 403 },
  );

  // Wrong owner scope -> 403
  assert.deepEqual(
    verifyScenarioBundleDownload({
      bundleId: '11111111-1111-4111-8111-111111111111',
      runId: '22222222-2222-4222-8222-222222222222',
      ownerScope: 'ws-b:user-b',
      expiresParam,
      sigParam,
      nowMs: now + 60_000,
    }),
    { ok: false, code: 'INVALID_DOWNLOAD_TOKEN', status: 403 },
  );

  // Expired link -> 410
  assert.deepEqual(
    verifyScenarioBundleDownload({
      bundleId: '11111111-1111-4111-8111-111111111111',
      runId: '22222222-2222-4222-8222-222222222222',
      ownerScope: 'ws-a:user-a',
      expiresParam,
      sigParam,
      nowMs: now + 301_000,
    }),
    { ok: false, code: 'DOWNLOAD_LINK_EXPIRED', status: 410 },
  );

  // Explicit multi-replica secret (e.g. cloud SESSION_SECRET) is honored consistently across replicas
  const replicaSigned = signScenarioBundleDownload({
    bundleId: '11111111-1111-4111-8111-111111111111',
    runId: '22222222-2222-4222-8222-222222222222',
    ownerScope: 'ws-a:user-a',
    ttlSec: 300,
    nowMs: now,
    secret: 'shared-eks-session-secret',
  });
  const replicaUrl = new URL(`http://127.0.0.1${replicaSigned.signedDownloadUrl}`);
  assert.deepEqual(
    verifyScenarioBundleDownload({
      bundleId: '11111111-1111-4111-8111-111111111111',
      runId: '22222222-2222-4222-8222-222222222222',
      ownerScope: 'ws-a:user-a',
      expiresParam: replicaUrl.searchParams.get('expires'),
      sigParam: replicaUrl.searchParams.get('sig'),
      nowMs: now + 10_000,
      secret: 'shared-eks-session-secret',
    }),
    { ok: true, expiresAt: now + 300_000 },
  );
  assert.deepEqual(
    verifyScenarioBundleDownload({
      bundleId: '11111111-1111-4111-8111-111111111111',
      runId: '22222222-2222-4222-8222-222222222222',
      ownerScope: 'ws-a:user-a',
      expiresParam: replicaUrl.searchParams.get('expires'),
      sigParam: replicaUrl.searchParams.get('sig'),
      nowMs: now + 10_000,
      secret: 'different-secret',
    }),
    { ok: false, code: 'INVALID_DOWNLOAD_TOKEN', status: 403 },
  );
});

test('ZIP packaging records unreadable asset files as missing issues and serves short-lived signed downloads over HTTP', () =>
  fixture(async store => {
    const scenario = findScenario('black-friday')!;
    const runs = new ScenarioRuns(store.directory, store);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'zip-loop-create',
      brief: { productName: 'HydroCup', idea: 'Vacuum insulated cup' },
    });

    const goodAssetId = '00000000-0000-4000-8000-000000000010';
    const goodVerId = '00000000-0000-4000-8000-000000000011';
    const badAssetId = '00000000-0000-4000-8000-000000000020';
    const badVerId = '00000000-0000-4000-8000-000000000021';

    run.pool.push(
      {
        id: 'pool-good',
        kind: 'image',
        ref: { type: 'asset', assetId: goodAssetId, versionId: goodVerId },
        label: 'Good Shot',
        source: 'generated',
        stepId: 'product-images',
        tags: [],
        pinned: false,
        addedAt: 1,
      },
      {
        id: 'pool-missing-file',
        kind: 'video',
        ref: { type: 'asset', assetId: badAssetId, versionId: badVerId },
        label: 'Missing Clip',
        source: 'generated',
        stepId: 'sales-film',
        tags: [],
        pinned: false,
        addedAt: 2,
      },
    );

    const pngStub = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const host = {
      origin: () => 'http://127.0.0.1:5173',
      readAssetBytes: async ({ assetId }: { assetId: string; versionId: string }) => {
        if (assetId === goodAssetId) return { data: pngStub, filename: 'good.png' };
        throw new Error('ENOENT: storage object deleted');
      },
    } as unknown as ScenarioHost;

    const receipt = await buildScenarioBundle(store.directory, host, run, scenario, {
      requestId: 'zip-loop-export',
      activeOnly: false,
    });

    assert.equal(receipt.runId, run.id);
    assert.equal(receipt.partial, true);
    assert.ok(receipt.signedDownloadUrl?.includes('expires='));
    assert.ok(receipt.signedDownloadUrl?.includes('sig='));
    assert.ok(typeof receipt.downloadExpiresAt === 'number' && receipt.downloadExpiresAt > Date.now());
    assert.ok(receipt.issues?.some(issue => issue.stepId === 'sales-film' && issue.state === 'missing'));
    assert.match(receipt.issues?.map(issue => issue.message ?? '').join('\n') ?? '', /ENOENT: storage object deleted/);

    const zipEntries = readProjectZip(await readFile(receipt.archivePath));
    const manifestKey = [...zipEntries.keys()].find(k => k.endsWith('/manifest.json'))!;
    const statusKey = [...zipEntries.keys()].find(k => k.endsWith('/DELIVERY-STATUS.md'))!;
    assert.ok(manifestKey && statusKey);
    const manifest = JSON.parse(zipEntries.get(manifestKey)!.toString('utf8'));
    assert.equal(manifest.delivery.partial, true);
    assert.match(manifest.delivery.issues.map((i: { message?: string }) => i.message ?? '').join('\n'), /ENOENT: storage object deleted/);
    assert.ok([...zipEntries.keys()].some(k => k.includes('/media/images/')));

    // Verify local HTTP routes: download-link minting, signed GET, unsigned 403, tampered 403, expired 410
    const api = transport(store, { runtimeRoot: pluginRoot } as Service);
    const bundleFileUrl = receipt.downloadUrl;
    const downloadLinkUrl = bundleFileUrl.replace(/\/file$/, '/download-link');

    const unsignedRes = await api(bundleFileUrl, { method: 'GET' });
    assert.equal(unsignedRes.status, 403);
    assert.equal((await unsignedRes.json()).error, 'INVALID_DOWNLOAD_TOKEN');

    const linkRes = await api(downloadLinkUrl, { method: 'POST' });
    assert.equal(linkRes.status, 200);
    const minted = await linkRes.json();
    assert.equal(minted.runId, run.id);
    assert.ok(minted.signedDownloadUrl.includes('sig='));

    const okDownload = await api(minted.signedDownloadUrl, { method: 'GET' });
    assert.equal(okDownload.status, 200);
    assert.equal(okDownload.headers.get('content-type'), 'application/zip');

    const badSig = await api(`${minted.signedDownloadUrl}tampered`, { method: 'GET' });
    assert.equal(badSig.status, 403);

    const expiredLink = signScenarioBundleDownload({
      bundleId: receipt.bundleId,
      runId: run.id,
      ownerScope: 'local',
      ttlSec: 30,
      nowMs: Date.now() - 120_000,
    });
    const expiredRes = await api(expiredLink.signedDownloadUrl, { method: 'GET' });
    assert.equal(expiredRes.status, 410);

    // Partial query params (missing sig or missing expires) must be rejected with 403
    const missingSigRes = await api(`${bundleFileUrl}?expires=${Date.now() + 60_000}`, { method: 'GET' });
    assert.equal(missingSigRes.status, 403);
    const missingExpRes = await api(`${bundleFileUrl}?sig=fake`, { method: 'GET' });
    assert.equal(missingExpRes.status, 403);

    // Cross-run download-link request must be rejected with 403 RUN_BUNDLE_MISMATCH
    const wrongRunLink = await api(downloadLinkUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId: '99999999-9999-4999-8999-999999999999' }),
    });
    assert.equal(wrongRunLink.status, 403);
    assert.equal((await wrongRunLink.json()).error, 'RUN_BUNDLE_MISMATCH');
  }));

test('saved brief, uploaded product photo, done flag without outputs, and dangling pool refs never report completion', () =>
  fixture(async store => {
    const scenario = findScenario('black-friday')!;
    const runs = new ScenarioRuns(store.directory, store);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'false-positive-guard',
      brief: { productName: 'Real Serum', idea: 'Verified barrier repair' },
    });

    // Save brief iteration + unattached user upload photo + fake done flag + dangling pool ref + empty completed job
    run.steps['brief'].status = 'done';
    run.steps['brief'].iterations = [{
      id: 'brief-v1',
      number: 1,
      source: 'manual',
      createdAt: 1,
      inputs: [],
      outputs: [{ type: 'brief', values: run.brief }],
    }];
    run.pool.push({
      id: 'user-ref-photo',
      kind: 'image',
      ref: { type: 'asset', assetId: '00000000-0000-4000-8000-000000000091', versionId: '00000000-0000-4000-8000-000000000092' },
      label: 'Uploaded Product Photo',
      source: 'upload',
      stepId: null,
      tags: ['product'],
      pinned: true,
      addedAt: 1,
    });
    run.steps['product-images'].status = 'done';
    run.steps['product-images'].iterations = [{
      id: 'dangling-iter',
      number: 1,
      source: 'generated',
      createdAt: 2,
      inputs: [],
      outputs: [{ type: 'pool', poolItemId: 'nonexistent-pool-id' }],
      job: { jobId: 'job-empty', state: 'completed', modality: 'image', model: 'test-img' },
    }];
    run.steps['product-images'].activeIterationId = 'dangling-iter';

    const snap = buildScenarioRunProgress(run, scenario);
    assert.notEqual(snap.lifecycle, 'completed');
    assert.equal(snap.counts.deliverableCount, 0);
    assert.equal(snap.counts.succeededSteps, 0);
    const imgStep = snap.steps.find(s => s.stepId === 'product-images')!;
    assert.equal(imgStep.state, 'missing');
    assert.equal(imgStep.retryable, true);
  }));

test('ZIP packaging records unreadable design project as missing instead of aborting available deliverables', () =>
  fixture(async store => {
    const scenario = findScenario('black-friday')!;
    const runs = new ScenarioRuns(store.directory, store);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'missing-design-zip',
      brief: { productName: 'Cica Balm', idea: 'Barrier balm' },
    });
    run.steps['detail-page'].links = { designProjectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
    run.steps['social'].iterations = [{
      id: 'social-ok',
      number: 1,
      source: 'agent',
      createdAt: 1,
      inputs: [],
      outputs: [{
        type: 'social',
        posts: [{ id: 'p1', platform: 'instagram', title: 'IG Post', text: 'Real post', hashtags: ['#balm'], mediaPoolItemIds: [], aspect: '4:5' }],
      }],
    }];
    run.steps['social'].activeIterationId = 'social-ok';

    const host = {
      origin: () => 'http://127.0.0.1:5173',
      design: {
        get: async () => { throw new Error('DESIGN_PROJECT_DELETED'); },
        exportProject: async () => { throw new Error('DESIGN_PROJECT_DELETED'); },
      },
    } as unknown as ScenarioHost;

    const receipt = await buildScenarioBundle(store.directory, host, run, scenario, { requestId: 'missing-design-export' });
    assert.equal(receipt.partial, true);
    const detailIssue = receipt.issues?.find(i => i.stepId === 'detail-page' && i.state === 'missing');
    assert.ok(detailIssue);
    assert.match(detailIssue.message ?? '', /DESIGN_PROJECT_DELETED/);
    const entries = readProjectZip(await readFile(receipt.archivePath));
    assert.ok([...entries.keys()].some(k => k.endsWith('/social/posts.json')));
    const statusMd = entries.get([...entries.keys()].find(k => k.endsWith('/DELIVERY-STATUS.md'))!)!.toString('utf8');
    assert.match(statusMd, /DESIGN_PROJECT_DELETED/);
  }));
