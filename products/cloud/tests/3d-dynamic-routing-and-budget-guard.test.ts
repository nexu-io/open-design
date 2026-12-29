import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceStore } from '../workspace.ts';
import { Phase1Service } from '../phase1.ts';
import { dispatchKernelTool } from '../kernel-dispatcher.ts';
import { rpc } from '../mcp.ts';
import { handler as serverHandler } from '../server.ts';
import { gatewayFor } from '../gateway/service.ts';
import { cloudSpatialCatalog, productionApi, type Cloud3dModelEntry } from '../gateway/opendesign.ts';
import type { Fetcher } from '../gateway/network.ts';
import {
  clearOpenDesign3dDiscoveryCache,
  preflightOpenDesign3dRequest,
  runOpenDesign3dScript,
  selectCompatible3dModel,
} from '../gateway/opendesign-3d.ts';
import {
  capabilityDiscover,
  capabilityRun,
  compute3dSpendWeight,
  get3dSpendUsage,
  is3dSpendSlotCommitted,
  registerCapabilityScriptExecutor,
  reset3dSpendLedger,
  resolve3dBudgetCapUnits,
  unregisterCapabilityScriptExecutor,
} from '../gateway/capability-center.ts';
import { assetHash } from '../gateway/asset-library.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { defaultCapabilities, asset3dCapabilityControls } from '../shared/capability-registry.ts';
import { gameAssetInstructions } from '../shared/game-contract.ts';
import { ToolInputError } from '../shared/tool-input-error.ts';

function makeTinyGlb(): Buffer {
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: 44 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 6, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
  };
  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  while (jsonBuf.length % 4 !== 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.from([0x20])]);
  const binBuf = Buffer.alloc(44);
  binBuf.writeFloatLE(0, 0);
  binBuf.writeFloatLE(1, 12);
  binBuf.writeFloatLE(1, 28);
  binBuf.writeUInt16LE(0, 36);
  binBuf.writeUInt16LE(1, 38);
  binBuf.writeUInt16LE(2, 40);
  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuf.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
}

async function createFixture(t: test.TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opengame-3d-routing-'));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, process.cwd(), {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  t.after(async () => {
    clearOpenDesign3dDiscoveryCache();
    reset3dSpendLedger(dir);
    await gatewayFor(store).close().catch(() => {});
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });
  return { dir, store, phase1 };
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, label: string, timeoutMs = 8_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test('selectCompatible3dModel filters by GLB capability first, then honors server order and explicit defaultRank', () => {
  const hyNonRigGlb: Cloud3dModelEntry = {
    modelId: 'hy-3d-3.6',
    label: 'Hunyuan 3D 3.6',
    operations: ['text_to_model', 'image_to_model', 'multiview_to_model', 'rig', 'motion', 'retopology'],
    parameters: [
      { key: 'result_format', type: 'string', enum: ['GLB', 'FBX', 'OBJ'] },
    ],
  };
  const tripo: Cloud3dModelEntry = {
    modelId: 'tripo-3.0',
    label: 'Tripo 3D v3',
    operations: ['text_to_model', 'image_to_model', 'multiview_to_model', 'rig', 'retarget'],
  };
  const futureGlbRig: Cloud3dModelEntry = {
    modelId: 'nextgen-rig-3d',
    label: 'NextGen Rig 3D',
    operations: ['text_to_model', 'image_to_model', 'rig', 'retarget', 'rig_retarget'],
    parameters: [
      { key: 'out_format', type: 'string', enum: ['glb', 'fbx'] },
    ],
  };
  const separateRigRetargetNonTripo: Cloud3dModelEntry = {
    modelId: 'split-rig-3d',
    label: 'Split Rig 3D',
    operations: ['text_to_model', 'image_to_model', 'rig', 'retarget'],
    parameters: [
      { key: 'out_format', type: 'string', enum: ['glb', 'fbx'] },
    ],
  };
  const nonGlbOnly: Cloud3dModelEntry = {
    modelId: 'fbx-only-3d',
    label: 'FBX Only 3D',
    operations: ['text_to_model'],
    parameters: [
      { key: 'result_format', type: 'string', enum: ['FBX', 'OBJ'] },
    ],
  };

  // 1) Static ops pick index-0 enabled GLB model in server order (no hardcoded tripo-3.0 bias)
  assert.equal(selectCompatible3dModel([hyNonRigGlb, tripo], { operation: 'text_to_model' })?.modelId, 'hy-3d-3.6');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, tripo], { operation: 'image_to_model', referencesCount: 1 })?.modelId, 'hy-3d-3.6');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, tripo], { operation: 'auto' })?.modelId, 'hy-3d-3.6');

  // 2) rig_retarget / retarget / rig / rigPreset filter out non-GLB-rig index-0 model and pick Tripo
  assert.equal(selectCompatible3dModel([hyNonRigGlb, tripo], { operation: 'rig_retarget' })?.modelId, 'tripo-3.0');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, tripo], { operation: 'retarget' })?.modelId, 'tripo-3.0');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, tripo], { operation: 'rig' })?.modelId, 'tripo-3.0');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, tripo], { rigPreset: 'mixamo-combat' })?.modelId, 'tripo-3.0');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, tripo], { options: { rigPreset: 'mixamo-locomotion' } })?.modelId, 'tripo-3.0');
  // Explicit parameters.operation=text_to_model/image_to_model combined with animation or rigPreset upgrades to rig_retarget/rig and selects a GLB-rigging model
  assert.equal(
    selectCompatible3dModel([hyNonRigGlb, tripo], { parameters: { operation: 'text_to_model', animation: 'preset:idle' } })?.modelId,
    'tripo-3.0',
  );
  assert.equal(
    selectCompatible3dModel([hyNonRigGlb, tripo], { parameters: { operation: 'image_to_model' }, options: { rigPreset: 'mixamo-combat' }, referencesCount: 1 })?.modelId,
    'tripo-3.0',
  );
  assert.equal(
    selectCompatible3dModel([hyNonRigGlb, tripo], { parameters: { operation: 'text_to_model' }, options: { rigPreset: 'mixamo-only' } })?.modelId,
    'tripo-3.0',
  );

  // 3) Future non-Tripo model explicitly advertising single-step GLB `rig_retarget` wins over Tripo for raw rig_retarget/retarget/rig,
  //    whereas a non-Tripo model advertising only separate `rig` + `retarget` (without `rig_retarget`) does NOT qualify for `rig_retarget`.
  assert.equal(selectCompatible3dModel([hyNonRigGlb, futureGlbRig, tripo], { operation: 'rig_retarget' })?.modelId, 'nextgen-rig-3d');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, futureGlbRig, tripo], { operation: 'retarget' })?.modelId, 'nextgen-rig-3d');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, separateRigRetargetNonTripo, tripo], { operation: 'rig_retarget' })?.modelId, 'tripo-3.0');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, separateRigRetargetNonTripo], { operation: 'rig_retarget' }), undefined);
  assert.equal(selectCompatible3dModel([hyNonRigGlb, separateRigRetargetNonTripo, tripo], { operation: 'rig' })?.modelId, 'split-rig-3d');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, separateRigRetargetNonTripo, tripo], { operation: 'retarget' })?.modelId, 'split-rig-3d');
  // Tripo-only intents (`rigPreset`, implicit `auto` + `original_model_task_id`, and implicit base/rig -> `rig_retarget` animation upgrades)
  // strictly filter to Tripo so selection never diverges from `resolve3dOperationPlan`.
  assert.equal(selectCompatible3dModel([hyNonRigGlb, futureGlbRig, tripo], { rigPreset: 'mixamo-combat' })?.modelId, 'tripo-3.0');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, futureGlbRig, tripo], { rigPreset: 'mixamo-only' })?.modelId, 'tripo-3.0');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, futureGlbRig], { rigPreset: 'mixamo-combat' }), undefined);
  assert.equal(selectCompatible3dModel([hyNonRigGlb, futureGlbRig], { rigPreset: 'mixamo-only' }), undefined);
  assert.equal(
    selectCompatible3dModel([hyNonRigGlb, futureGlbRig, tripo], { operation: 'auto', parameters: { original_model_task_id: 'base_1' } })?.modelId,
    'tripo-3.0',
  );
  assert.equal(
    selectCompatible3dModel([hyNonRigGlb, futureGlbRig], { operation: 'auto', parameters: { original_model_task_id: 'base_1' } }),
    undefined,
  );
  assert.equal(
    selectCompatible3dModel([hyNonRigGlb, futureGlbRig, tripo], { parameters: { operation: 'text_to_model', animation: 'preset:idle' } })?.modelId,
    'tripo-3.0',
  );
  assert.equal(
    selectCompatible3dModel([hyNonRigGlb, futureGlbRig], { parameters: { operation: 'text_to_model', animation: 'preset:idle' } }),
    undefined,
  );

  // 4) Explicit defaultRank overrides server order ONLY among capability-qualified models
  const rankedStatic: Cloud3dModelEntry = { ...hyNonRigGlb, defaultRank: 0 };
  const rankedTripo: Cloud3dModelEntry = { ...tripo, defaultRank: 1 };
  const rankedFast: Cloud3dModelEntry = { modelId: 'fast-mesh-3d', label: 'Fast Mesh', defaultRank: 0 };
  assert.equal(selectCompatible3dModel([hyNonRigGlb, rankedFast, tripo], { operation: 'text_to_model' })?.modelId, 'fast-mesh-3d');
  assert.equal(selectCompatible3dModel([hyNonRigGlb, rankedTripo], { operation: 'text_to_model' })?.modelId, 'tripo-3.0');
  // Even with defaultRank: 0 on non-rig hy-3d-3.6, capability filter runs FIRST so rig_retarget selects tripo-3.0
  assert.equal(selectCompatible3dModel([rankedStatic, rankedTripo], { operation: 'rig_retarget' })?.modelId, 'tripo-3.0');

  // 5) Non-GLB models and disabled models are excluded; 6-view multiview skips 4-view-capped tripo-3.0
  assert.equal(selectCompatible3dModel([nonGlbOnly, hyNonRigGlb], { operation: 'text_to_model' })?.modelId, 'hy-3d-3.6');
  assert.equal(
    selectCompatible3dModel([{ ...hyNonRigGlb, enabled: false } as Cloud3dModelEntry, tripo], { operation: 'text_to_model' })?.modelId,
    'tripo-3.0',
  );
  assert.equal(selectCompatible3dModel([tripo, hyNonRigGlb], { operation: 'multiview_to_model', referencesCount: 6 })?.modelId, 'hy-3d-3.6');

  // 6) Incompatible operation returns undefined when no live model supports it
  assert.equal(selectCompatible3dModel([hyNonRigGlb], { operation: 'rig_retarget' }), undefined);
  assert.equal(selectCompatible3dModel([hyNonRigGlb], { rigPreset: 'mixamo-idle' }), undefined);
});

test('live AMR routing honors capability-first selection, default_rank, generic unavailable text, and checkpoint resume', async t => {
  const { store } = await createFixture(t);
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];
  gateway.options.pollMs = 1;

  const glbBytes = makeTinyGlb();
  let catalogMode: 'hy-first' | 'rank-override' | 'empty' = 'hy-first';
  let failPollForTaskId: string | null = null;
  const submitted: Array<{ model: string; operation: string }> = [];

  const mockFetch = (async (input: string | URL, init: RequestInit = {}) => {
    const target = String(input);
    if (target.includes('/api/v1/media/models')) {
      if (catalogMode === 'empty') return Response.json({ models: [] });
      return Response.json({
        models: [
          {
            model: 'hy-3d-3.6',
            display_name: 'Hunyuan 3D 3.6',
            kind: '3d_generations',
            ...(catalogMode === 'rank-override' ? { default_rank: 5 } : {}),
            capabilities: { operations: ['text_to_model', 'image_to_model', 'multiview_to_model', 'rig'] },
          },
          {
            model: 'tripo-3.0',
            display_name: 'Tripo 3D v3',
            kind: '3d_generations',
            ...(catalogMode === 'rank-override' ? { default_rank: 1 } : {}),
            capabilities: { operations: ['text_to_model', 'image_to_model', 'rig', 'retarget'] },
          },
        ],
      });
    }
    if (target.endsWith('/api/v1/media/3d/tasks') && init.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}'));
      submitted.push({ model: body.model, operation: body.operation });
      return Response.json({ task_id: `task_${submitted.length}` });
    }
    if (target.includes('/api/v1/media/3d/tasks/task_')) {
      const taskId = target.split('/').pop()!;
      if (failPollForTaskId === taskId) {
        return new Response(JSON.stringify({ error: { code: 'internal_error' } }), { status: 500 });
      }
      return Response.json({
        status: 'succeeded',
        artifacts: [{ name: 'model', format: 'glb', content_path: '/api/v1/media/3d/content/out.glb' }],
      });
    }
    if (target.includes('/api/v1/media/3d/content/out.glb')) {
      return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
    }
    return new Response('Not Found', { status: 404 });
  }) as Fetcher;

  gateway.options.fetcher = mockFetch;
  await gateway.configureProvider('opendesign', { apiKey: 'od_routing_key', baseUrl: productionApi });

  // 1) cloudSpatialCatalog parses default_rank
  catalogMode = 'rank-override';
  const parsedCat = await cloudSpatialCatalog(productionApi, 'od_routing_key', mockFetch);
  assert.equal(parsedCat.models3d.find(m => m.modelId === 'hy-3d-3.6')?.defaultRank, 5);
  assert.equal(parsedCat.models3d.find(m => m.modelId === 'tripo-3.0')?.defaultRank, 1);

  const rankedPreflight = await preflightOpenDesign3dRequest({
    store,
    prompt: 'Treasure chest',
    referencesCount: 0,
    options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: {},
  });
  assert.equal(rankedPreflight.modelId, 'tripo-3.0', 'explicit default_rank=1 overrides index 0 when qualified');

  // 2) Without default_rank, static routes to index-0 (hy-3d-3.6) and rig_retarget routes to tripo-3.0
  catalogMode = 'hy-first';
  clearOpenDesign3dDiscoveryCache();
  const staticPreflight = await preflightOpenDesign3dRequest({
    store,
    prompt: 'Sci-fi crate',
    referencesCount: 0,
    options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: {},
  });
  assert.equal(staticPreflight.modelId, 'hy-3d-3.6');

  const rigPreflight = await preflightOpenDesign3dRequest({
    store,
    prompt: 'Armored knight hero',
    referencesCount: 0,
    options: { operation: 'rig_retarget', quality: 'hero-balanced', rigPreset: 'mixamo-combat' },
    parameters: {},
  });
  assert.equal(rigPreflight.modelId, 'tripo-3.0');

  // 3) Unavailable error text does NOT hardcode tripo-3.0
  catalogMode = 'empty';
  clearOpenDesign3dDiscoveryCache();
  await assert.rejects(
    preflightOpenDesign3dRequest({
      store,
      prompt: 'Crate',
      referencesCount: 0,
      options: { operation: 'auto' },
      parameters: {},
    }),
    err => {
      assert.match(String(err), /CAPABILITY_UNAVAILABLE/);
      assert.doesNotMatch(String(err), /tripo-3\.0/i);
      return true;
    },
  );

  // 4) Checkpoint resume compatibility: in-flight tripo-3.0 task resumes cleanly even when hy-3d-3.6 is index 0
  catalogMode = 'hy-first';
  clearOpenDesign3dDiscoveryCache();
  const reqDir = path.join(store.directory, 'assets', 'requests');
  await mkdir(reqDir, { recursive: true });
  const legacyStable = (v: unknown): string => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(legacyStable).join(',')}]`;
    return `{${Object.entries(v as Record<string, unknown>).filter(([, val]) => val !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, val]) => `${JSON.stringify(k)}:${legacyStable(val)}`).join(',')}}`;
  };
  const legacyFp = createHash('sha256').update(legacyStable({
    domain: '3d',
    provider: 'opendesign',
    modelId: 'tripo-3.0',
    operation: 'text_to_model',
    prompt: 'In-flight knight statue',
    references: [],
    options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: { slim: false },
  })).digest('hex');
  await writeFile(
    path.join(reqDir, `spatial-3d-${assetHash('resume-inflight-tripo')}.json`),
    JSON.stringify({ inputFingerprint: legacyFp, baseTaskId: 'task_99' }),
  );
  // Add mock handler support for task_99 by verifying submit count stays 0 on resume
  const resumedOutput = await runOpenDesign3dScript({
    store,
    capability: { id: '3d-asset' } as any,
    requestId: 'resume-inflight-tripo',
    prompt: 'In-flight knight statue',
    options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: { slim: false },
    references: [],
  });
  await resumedOutput.cleanup?.();
  assert.equal(resumedOutput.result?.model, 'tripo-3.0', 'checkpoint resume preserves in-flight tripo-3.0 model');
  assert.equal(resumedOutput.result?.taskId, 'task_99');
  assert.equal(submitted.length, 0, 'checkpoint resume must not submit a duplicate task');

  // 5) Fresh run with hy-3d-3.6 at index 0 submits to hy-3d-3.6 and resumes on retry after transient poll failure
  failPollForTaskId = 'task_1';
  await assert.rejects(
    runOpenDesign3dScript({
      store,
      capability: { id: '3d-asset' } as any,
      requestId: 'fresh-hy-resume',
      prompt: 'Low-poly crystal',
      options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
      parameters: { slim: false },
      references: [],
    }),
    /HTTP 500/,
  );
  failPollForTaskId = null;
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].model, 'hy-3d-3.6');

  const resumedHy = await runOpenDesign3dScript({
    store,
    capability: { id: '3d-asset' } as any,
    requestId: 'fresh-hy-resume',
    prompt: 'Low-poly crystal',
    options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: { slim: false },
    references: [],
  });
  await resumedHy.cleanup?.();
  assert.equal(resumedHy.result?.model, 'hy-3d-3.6');
  assert.equal(resumedHy.result?.taskId, 'task_1');
  assert.equal(submitted.length, 1, 'resuming fresh hy-3d-3.6 checkpoint must not re-submit');
});

test('multi-model preflightOpenDesign3dRequest stays 100% aligned with selectCompatible3dModel without selection/execution mismatch', async t => {
  const { store } = await createFixture(t);
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];

  let catalogModels: Record<string, unknown>[] = [];
  gateway.options.fetcher = (async (input: string | URL) => {
    const target = String(input);
    if (target.includes('/api/v1/media/models')) {
      return Response.json({ models: catalogModels });
    }
    return new Response('Not Found', { status: 404 });
  }) as Fetcher;
  await gateway.configureProvider('opendesign', { apiKey: 'od_preflight_parity_key', baseUrl: productionApi });

  const hyRow = {
    model: 'hy-3d-3.6',
    display_name: 'Hunyuan 3D 3.6',
    kind: '3d_generations',
    capabilities: { operations: ['text_to_model', 'image_to_model', 'multiview_to_model', 'rig', 'retopology'] },
  };
  const splitRigRow = {
    model: 'split-rig-3d',
    display_name: 'Split Rig 3D',
    kind: '3d_generations',
    capabilities: { operations: ['text_to_model', 'image_to_model', 'rig', 'retarget'], glb_rig: true },
  };
  const nativeRigRetargetRow = {
    model: 'nextgen-rig-3d',
    display_name: 'NextGen Rig 3D',
    kind: '3d_generations',
    capabilities: { operations: ['text_to_model', 'image_to_model', 'rig', 'retarget', 'rig_retarget'], rig_out_format: 'glb' },
  };
  const tripoRow = {
    model: 'tripo-3.0',
    display_name: 'Tripo 3D v3',
    kind: '3d_generations',
    capabilities: { operations: ['text_to_model', 'image_to_model', 'multiview_to_model', 'rig', 'retarget'] },
  };

  // A) Catalog with [hy-3d-3.6, split-rig-3d (rig+retarget only, no rig_retarget), tripo-3.0]:
  //    raw rig_retarget MUST skip split-rig-3d and route to tripo-3.0 instead of crashing in validateGeneric3dSchemaPreflight.
  catalogModels = [hyRow, splitRigRow, tripoRow];
  clearOpenDesign3dDiscoveryCache();
  const splitRigRetarget = await preflightOpenDesign3dRequest({
    store,
    prompt: 'Hero knight',
    referencesCount: 0,
    options: { operation: 'rig_retarget', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: { animation: 'preset:idle' },
  });
  assert.equal(splitRigRetarget.modelId, 'tripo-3.0');
  assert.equal(splitRigRetarget.operation, 'rig_retarget');

  // Explicit single-step `rig` and `retarget` without rigPreset pick split-rig-3d and pass generic preflight cleanly.
  const splitRigOnly = await preflightOpenDesign3dRequest({
    store,
    prompt: 'Hero knight',
    referencesCount: 0,
    options: { operation: 'rig', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: {},
  });
  assert.equal(splitRigOnly.modelId, 'split-rig-3d');
  assert.equal(splitRigOnly.operation, 'rig');

  const splitRetargetOnly = await preflightOpenDesign3dRequest({
    store,
    prompt: '',
    referencesCount: 0,
    options: { operation: 'retarget', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: { original_model_task_id: 'rig_task_1', animation: 'walk' },
  });
  assert.equal(splitRetargetOnly.modelId, 'split-rig-3d');
  assert.equal(splitRetargetOnly.operation, 'retarget');

  // B) Catalog with [hy-3d-3.6, nextgen-rig-3d (explicit rig_retarget), tripo-3.0]:
  catalogModels = [hyRow, nativeRigRetargetRow, tripoRow];
  clearOpenDesign3dDiscoveryCache();
  // Raw rig_retarget (no rigPreset) selects nextgen-rig-3d and passes generic preflight.
  const nativeRigRetarget = await preflightOpenDesign3dRequest({
    store,
    prompt: 'Armored hero',
    referencesCount: 0,
    options: { operation: 'rig_retarget', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: { animation: 'walk' },
  });
  assert.equal(nativeRigRetarget.modelId, 'nextgen-rig-3d');
  assert.equal(nativeRigRetarget.operation, 'rig_retarget');

  // Tripo-only intents (`rigPreset`, `auto` + `original_model_task_id`, `text_to_model` + `animation`) route to tripo-3.0 and pass preflight.
  const presetPreflight = await preflightOpenDesign3dRequest({
    store,
    prompt: 'Armored hero',
    referencesCount: 0,
    options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'mixamo-combat' },
    parameters: {},
  });
  assert.equal(presetPreflight.modelId, 'tripo-3.0');
  assert.equal(presetPreflight.operation, 'rig_retarget');

  const autoOriginalTaskPreflight = await preflightOpenDesign3dRequest({
    store,
    prompt: '',
    referencesCount: 0,
    options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: { original_model_task_id: 'base_task_42' },
  });
  assert.equal(autoOriginalTaskPreflight.modelId, 'tripo-3.0');
  assert.equal(autoOriginalTaskPreflight.operation, 'rig');

  const implicitUpgradePreflight = await preflightOpenDesign3dRequest({
    store,
    prompt: 'Armored hero',
    referencesCount: 0,
    options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
    parameters: { operation: 'text_to_model', animation: 'preset:idle' },
  });
  assert.equal(implicitUpgradePreflight.modelId, 'tripo-3.0');
  assert.equal(implicitUpgradePreflight.operation, 'rig_retarget');

  // C) Catalog WITHOUT Tripo ([hy-3d-3.6, nextgen-rig-3d]): Tripo-only intents fail cleanly with CAPABILITY_MODEL_INCOMPATIBLE
  //    instead of selecting nextgen-rig-3d and throwing inside resolve3dOperationPlan.
  catalogModels = [hyRow, nativeRigRetargetRow];
  clearOpenDesign3dDiscoveryCache();
  await assert.rejects(
    preflightOpenDesign3dRequest({
      store,
      prompt: 'Armored hero',
      referencesCount: 0,
      options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'mixamo-combat' },
      parameters: {},
    }),
    /CAPABILITY_MODEL_INCOMPATIBLE/,
  );
  await assert.rejects(
    preflightOpenDesign3dRequest({
      store,
      prompt: '',
      referencesCount: 0,
      options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
      parameters: { original_model_task_id: 'base_task_42' },
    }),
    /CAPABILITY_MODEL_INCOMPATIBLE/,
  );
});

test('atomic weighted 3D spend slot guard prevents concurrent races, weights rig_retarget=3, dedupes requestId, skips dryRun, and rolls back preflight failures', async t => {
  const { dir, store, phase1 } = await createFixture(t);

  // 1) Pure weight calculation checks
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', options: { operation: 'rig_retarget', rigPreset: 'mixamo-combat' } }).units, 3);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', options: { rigPreset: 'mixamo-locomotion' } }).units, 3);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', options: { operation: 'rig' }, parameters: { animation: 'preset:idle' } }).units, 3);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', parameters: { operation: 'text_to_model', animation: 'preset:idle' } }).units, 3);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', parameters: { operation: 'image_to_model' }, options: { rigPreset: 'mixamo-combat' } }).units, 3);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', parameters: { operation: 'text_to_model' }, options: { rigPreset: 'mixamo-only' } }).operation, 'rig');
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', options: { operation: 'rig', rigPreset: 'mixamo-only' } }).units, 1);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', options: { operation: 'retarget' } }).units, 1);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', options: { operation: 'text_to_model' } }).units, 1);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', prompt: 'crate' }).units, 1);
  assert.equal(compute3dSpendWeight({ capabilityId: '3d-asset', prompt: 'crate', dryRun: true }).units, 0);
  assert.equal(compute3dSpendWeight({ capabilityId: 'text-to-image', prompt: 'hero' }).units, 0);

  // 2) Concurrent parallel race via dispatchKernelTool(opendesign_capability_run): 5 parallel calls -> strictly 3 execute, 2 get budget-cap fallback
  let executedCount = 0;
  const slowExecutor: any = async (_store: WorkspaceStore, args: any) => {
    executedCount++;
    await new Promise(resolve => setTimeout(resolve, 40));
    return { ok: true, requestId: args.requestId, capabilityId: args.capabilityId };
  };

  const parallelResults = await Promise.all(
    ['race-1', 'race-2', 'race-3', 'race-4', 'race-5'].map(requestId =>
      dispatchKernelTool(
        phase1,
        'opendesign_capability_run',
        { requestId, capabilityId: '3d-asset', prompt: `Prop ${requestId}` },
        { sessionId: 'race-session-1', capabilityRunExecutor: slowExecutor },
      ) as Promise<any>,
    ),
  );
  assert.equal(executedCount, 3, 'concurrent 3D calls must never race past the 3-unit cap');
  const allowed = parallelResults.filter(r => r.ok === true);
  const blocked = parallelResults.filter(r => r.status === 'budget_cap_reached');
  assert.equal(allowed.length, 3);
  assert.equal(blocked.length, 2);
  for (const item of blocked) {
    assert.equal(item.recoverable, true);
    assert.equal(item.code, 'BUDGET_3D_CAP_REACHED');
    assert.deepEqual(item.fallback.recommended, ['opengame-kits', 'procedural-pbr']);
    assert.match(item.message, /opendesign_catalog\(kind="models_3d", action="search", query="opengame-kits"\)/);
    assert.match(item.message, /opendesign_asset_write\(action="acquire_catalog", catalogId="opengame-kits:<id>"\)/);
    assert.match(item.message, /procedural/i);
  }

  // 3) Idempotent requestId dedupe: re-invoking race-1 does NOT consume another unit or trigger cap
  const deduped = await dispatchKernelTool(
    phase1,
    'opendesign_capability_run',
    { requestId: 'race-1', capabilityId: '3d-asset', prompt: 'Prop race-1' },
    { sessionId: 'race-session-1', capabilityRunExecutor: slowExecutor },
  ) as any;
  assert.equal(deduped.ok, true);
  assert.equal(get3dSpendUsage(dir, 'session:race-session-1').usedUnits, 3);

  // 4) dryRun: true is completely skipped even after cap is reached
  const dryAfterCap = await dispatchKernelTool(
    phase1,
    'opendesign_capability_run',
    { capabilityId: '3d-asset', prompt: 'Preview prop', dryRun: true },
    { sessionId: 'race-session-1', capabilityRunExecutor: async () => ({ dryRun: true, selectedModel: 'opendesign:hy-3d-3.6' }) as any },
  ) as any;
  assert.equal(dryAfterCap.dryRun, true);
  assert.equal(get3dSpendUsage(dir, 'session:race-session-1').usedUnits, 3);

  // 5) rig_retarget weighting = 3 units: 1 rig_retarget fills full 3/3 cap, next static 3D immediately hits cap
  let rigExecCount = 0;
  const rigExecutor: any = async (_store: WorkspaceStore, args: any) => {
    rigExecCount++;
    await new Promise(resolve => setTimeout(resolve, 25));
    return { ok: true, requestId: args.requestId };
  };
  const [rigRes, extraStaticRes] = await Promise.all([
    dispatchKernelTool(
      phase1,
      'opendesign_capability_run',
      { requestId: 'rig-hero-1', capabilityId: '3d-asset', prompt: 'Hero', options: { operation: 'rig_retarget', rigPreset: 'mixamo-combat' } },
      { sessionId: 'rig-weight-session', capabilityRunExecutor: rigExecutor },
    ) as Promise<any>,
    dispatchKernelTool(
      phase1,
      'opendesign_capability_run',
      { requestId: 'static-prop-2', capabilityId: '3d-asset', prompt: 'Crate' },
      { sessionId: 'rig-weight-session', capabilityRunExecutor: rigExecutor },
    ) as Promise<any>,
  ]);
  assert.equal(rigExecCount, 1);
  assert.equal(rigRes.ok, true);
  assert.equal(extraStaticRes.status, 'budget_cap_reached');
  assert.equal(extraStaticRes.budget.usedUnits, 3);
  assert.equal(extraStaticRes.budget.requestedUnits, 1);
  assert.equal(extraStaticRes.budget.projectedUnits, 4);

  // 5b) rig (1) + retarget (1) + static 3D (1) fills 3/3 exactly; 4th call returns budget-cap fallback
  let mixExecCount = 0;
  const mixExecutor: any = async (_store: WorkspaceStore, args: any) => {
    mixExecCount++;
    return { ok: true, requestId: args.requestId };
  };
  const mix1 = await dispatchKernelTool(
    phase1,
    'opendesign_capability_run',
    { requestId: 'mix-rig-1', capabilityId: '3d-asset', prompt: 'Hero', options: { operation: 'rig', rigPreset: 'mixamo-only' } },
    { sessionId: 'mix-weight-session', capabilityRunExecutor: mixExecutor },
  ) as any;
  const mix2 = await dispatchKernelTool(
    phase1,
    'opendesign_capability_run',
    { requestId: 'mix-retarget-2', capabilityId: '3d-asset', options: { operation: 'retarget' }, parameters: { original_model_task_id: 'rig_1', animation: 'preset:idle' } },
    { sessionId: 'mix-weight-session', capabilityRunExecutor: mixExecutor },
  ) as any;
  const mix3 = await dispatchKernelTool(
    phase1,
    'opendesign_capability_run',
    { requestId: 'mix-static-3', capabilityId: '3d-asset', prompt: 'Shield', options: { operation: 'text_to_model' } },
    { sessionId: 'mix-weight-session', capabilityRunExecutor: mixExecutor },
  ) as any;
  const mix4 = await dispatchKernelTool(
    phase1,
    'opendesign_capability_run',
    { requestId: 'mix-extra-4', capabilityId: '3d-asset', prompt: 'Barrel', options: { operation: 'text_to_model' } },
    { sessionId: 'mix-weight-session', capabilityRunExecutor: mixExecutor },
  ) as any;
  assert.equal(mixExecCount, 3);
  assert.equal(mix1.ok, true);
  assert.equal(mix2.ok, true);
  assert.equal(mix3.ok, true);
  assert.equal(mix4.status, 'budget_cap_reached');
  assert.equal(mix4.budget.usedUnits, 3);
  assert.equal(mix4.budget.requestedUnits, 1);

  // 6) Preflight error rollback vs post-submit retention
  const preflightFailExec: any = async () => {
    throw new ToolInputError('prompt is required', 'prompt', 'missing');
  };
  await assert.rejects(
    dispatchKernelTool(
      phase1,
      'opendesign_capability_run',
      { requestId: 'preflight-fail-1', capabilityId: '3d-asset', prompt: '' },
      { sessionId: 'rollback-session', capabilityRunExecutor: preflightFailExec },
    ),
    /prompt is required/,
  );
  assert.equal(get3dSpendUsage(dir, 'session:rollback-session').usedUnits, 0, 'preflight error before submission must roll back reserved slot');

  // Post-submit uncertain failure keeps slot reserved (cannot re-spend past cap)
  const postSubmitFailExec: any = async () => {
    throw Object.assign(new Error('UPSTREAM_TIMEOUT: remote task state unknown'), { code: 'UPSTREAM_TIMEOUT' });
  };
  await assert.rejects(
    dispatchKernelTool(
      phase1,
      'opendesign_capability_run',
      { requestId: 'post-submit-fail-1', capabilityId: '3d-asset', prompt: 'Dragon', options: { operation: 'rig_retarget', rigPreset: 'mixamo-combat' } },
      { sessionId: 'rollback-session', capabilityRunExecutor: postSubmitFailExec },
    ),
    /UPSTREAM_TIMEOUT/,
  );
  assert.equal(get3dSpendUsage(dir, 'session:rollback-session').usedUnits, 3, 'post-submit failure must NOT roll back reserved slot');

  // 7) Direct capabilityRun preflight rollback (no live 3D provider -> CAPABILITY_UNAVAILABLE rolls back slot)
  await assert.rejects(
    capabilityRun(
      store,
      { action: 'run', requestId: 'cap-preflight-1', capabilityId: '3d-asset', prompt: 'Shield', conversationId: '00000000-0000-4000-8000-000000000101' },
      undefined,
      'mcp',
    ),
    /CAPABILITY_UNAVAILABLE/,
  );
  assert.equal(get3dSpendUsage(dir, 'conv:00000000-0000-4000-8000-000000000101').usedUnits, 0);

  // 8) Configurable cap via env var
  assert.equal(resolve3dBudgetCapUnits(undefined, { APP_3D_BUDGET_CAP_UNITS: '5' }), 5);
  assert.equal(resolve3dBudgetCapUnits(2, { APP_3D_BUDGET_CAP_UNITS: '5' }), 2);
});

test('interactive Studio forces approval card over 3D cap even when autoMultimodalGeneration and generationAutoApproved (Always allow) are true', async t => {
  const { dir, store, phase1 } = await createFixture(t);
  const glbPath = path.join(dir, 'mock-3d.glb');
  await writeFile(glbPath, makeTinyGlb());

  let scriptRuns = 0;
  registerCapabilityScriptExecutor('opendesign-3d', async ctx => {
    scriptRuns++;
    ctx.reportStage?.('submitting', { provider: 'opendesign', modelId: 'hy-3d-3.6' });
    return {
      sourcePath: glbPath,
      name: ctx.prompt || '3D prop',
      result: { model: 'hy-3d-3.6', operation: 'text_to_model' },
    };
  });
  t.after(() => unregisterCapabilityScriptExecutor('opendesign-3d'));

  let forcedCardObserved = false;
  let secondForcedCardObserved = false;
  let overCapDeclineObserved = false;

  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    budget3dCapUnits: 3,
    runClaude: async ({ mcpConfigPath, onEvent }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const server = cfg.mcpServers.openmotion;
      const call3d = (id: number, args: Record<string, unknown>) =>
        fetch(server.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...server.headers },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name: 'opendesign_capability_run', arguments: { capabilityId: '3d-asset', ...args } },
          }),
        });

      // 1) rig_retarget consumes all 3/3 units automatically (autoMultimodalGeneration=true + generationAutoApproved=true)
      const first = await (await call3d(1, {
        requestId: 'studio-rig-1',
        prompt: 'Armored hero',
        options: { operation: 'rig_retarget', rigPreset: 'mixamo-combat' },
      })).json() as any;
      assert.equal(first.result.isError, false);
      assert.equal(scriptRuns, 1);

      // 2) Next static 3D call (projected 4/3) MUST force approval card even though both autoMultimodalGeneration=true AND generationAutoApproved=true
      const secondPromise = call3d(2, { requestId: 'studio-prop-2', prompt: 'Extra treasure chest' });
      const pendingFirstOverCap = await waitFor(async () => {
        const current = await service.get(chat.id);
        return current.state === 'waiting' && current.approvals.length > 0 ? current : null;
      }, 'forced 3D budget cap approval card');
      forcedCardObserved = true;
      assert.equal(pendingFirstOverCap.approvals[0].kind, 'generation');
      assert.match(pendingFirstOverCap.approvals[0].title, /3D budget cap/i);
      assert.equal(scriptRuns, 1, 'over-cap call must not run before approval');

      // Re-enabling autoMultimodalGeneration via preferences MUST NOT unblock a forced budget-cap approval card
      await service.updatePreferences({ autoMultimodalGeneration: true });
      const stillWaiting = await service.get(chat.id);
      assert.equal(stillWaiting.state, 'waiting');
      assert.equal(stillWaiting.approvals.length, 1);

      // Approve WITH alwaysAllow=true -> allows THIS call, but must NOT bypass future over-cap calls
      await service.answer(chat.id, pendingFirstOverCap.approvals[0].id, true, true);
      const secondBody = await (await secondPromise).json() as any;
      assert.equal(secondBody.result.isError, false);
      assert.equal(scriptRuns, 2);

      // 3) Third 3D call (projected 5/3) STILL forces an approval card even after alwaysAllow=true!
      const thirdPromise = call3d(3, { requestId: 'studio-prop-3', prompt: 'Another extra prop' });
      const pendingSecondOverCap = await waitFor(async () => {
        const current = await service.get(chat.id);
        return current.state === 'waiting' && current.approvals.length > 0 ? current : null;
      }, 'second forced 3D budget cap approval card');
      secondForcedCardObserved = true;
      await service.answer(chat.id, pendingSecondOverCap.approvals[0].id, false, false);
      const thirdBody = await (await thirdPromise).json() as any;
      assert.equal(thirdBody.result.isError, true);
      overCapDeclineObserved = true;
      assert.equal(scriptRuns, 2, 'declined over-cap call must never run underlying 3D script');

      // 4) Switching workspace paidGenerationPolicy to "forbid" immediately rejects a waiting forced 3D budget-cap card
      const fourthPromise = call3d(4, { requestId: 'studio-prop-4', prompt: 'Blocked by forbid kill switch' });
      await waitFor(async () => {
        const current = await service.get(chat.id);
        return current.state === 'waiting' && current.approvals.length > 0 ? current : null;
      }, 'fourth forced 3D budget cap approval card');
      await service.updatePreferences({ paidGenerationPolicy: 'forbid' });
      const fourthBody = await (await fourthPromise).json() as any;
      assert.equal(fourthBody.result.isError, true);
      assert.match(fourthBody.result.content[0].text, /PAID_GENERATION_FORBIDDEN/i);
      const afterForbid = await service.get(chat.id);
      assert.equal(afterForbid.approvals.length, 0, 'forbid policy must clear waiting forced 3D budget-cap approval cards');
      assert.equal(scriptRuns, 2, 'forbid-rejected over-cap call must never invoke underlying 3D script');

      await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } });
    },
  });
  t.after(() => service.close());

  await service.updatePreferences({ autoMultimodalGeneration: true });
  const chat = await service.create({ engine: 'claude', permissionMode: 'auto' });
  // Simulate a chat where the user previously clicked "Always allow" for generation
  const chatFile = await service.file(chat.id);
  const persisted = JSON.parse(await readFile(chatFile, 'utf8'));
  persisted.generationAutoApproved = true;
  await writeFile(chatFile, JSON.stringify(persisted, null, 2));

  await service.start(
    chat.id,
    { requestId: 'turn-interactive-3d-cap', text: 'Build a 3D action game' },
    { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
  );
  const finished = await service.waitForChat(chat.id, AbortSignal.timeout(15_000));
  assert.equal(finished.state, 'idle');
  assert.equal(forcedCardObserved, true);
  assert.equal(secondForcedCardObserved, true);
  assert.equal(overCapDeclineObserved, true);
  assert.equal(scriptRuns, 2);
});

test('non-interactive failFastOnApproval / eval and external MCP sessions never hang in waiting and return recoverable budget-cap fallback', async t => {
  const { dir, store, phase1 } = await createFixture(t);
  const glbPath = path.join(dir, 'eval-3d.glb');
  await writeFile(glbPath, makeTinyGlb());

  let scriptRuns = 0;
  registerCapabilityScriptExecutor('opendesign-3d', async ctx => {
    scriptRuns++;
    ctx.reportStage?.('submitting', { provider: 'opendesign', modelId: 'hy-3d-3.6' });
    await new Promise(resolve => setTimeout(resolve, 25));
    return {
      sourcePath: glbPath,
      name: ctx.prompt || '3D prop',
      result: { model: 'hy-3d-3.6', operation: 'text_to_model' },
    };
  });
  t.after(() => unregisterCapabilityScriptExecutor('opendesign-3d'));

  // 1) SuperAgentConversations with failFastOnApproval=true + autoMultimodalGeneration=true (eval mode)
  let evalResults: any[] = [];
  const evalService = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    failFastOnApproval: true,
    budget3dCapUnits: 3,
    runClaude: async ({ mcpConfigPath, onEvent }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const server = cfg.mcpServers.openmotion;
      const call3d = (id: number, requestId: string) =>
        fetch(server.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...server.headers },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name: 'opendesign_capability_run', arguments: { requestId, capabilityId: '3d-asset', prompt: `Prop ${requestId}` } },
          }),
        }).then(r => r.json());

      evalResults = await Promise.all([
        call3d(1, 'eval-1'),
        call3d(2, 'eval-2'),
        call3d(3, 'eval-3'),
        call3d(4, 'eval-4'),
        call3d(5, 'eval-5'),
      ]);
      const midChat = await evalService.get(evalChat.id);
      assert.notEqual(midChat.state, 'waiting', 'failFastOnApproval session must never enter waiting state');
      assert.equal(midChat.approvals.length, 0, 'failFastOnApproval session must never queue pending approval cards');

      await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Fell back to white-box kits.' }] } });
    },
  });
  t.after(() => evalService.close());

  await evalService.updatePreferences({ autoMultimodalGeneration: true });
  const evalChat = await evalService.create({ engine: 'claude', permissionMode: 'auto' });
  await evalService.start(
    evalChat.id,
    { requestId: 'turn-eval-3d-cap', text: 'Build a 3D racing game' },
    { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
  );
  const doneEval = await evalService.waitForChat(evalChat.id, AbortSignal.timeout(15_000));
  assert.equal(doneEval.state, 'idle');
  assert.equal(doneEval.approvals.length, 0);
  assert.equal(scriptRuns, 3, 'exactly 3 within-cap calls must execute in parallel eval burst');

  const parsedEvalPayloads = evalResults.map(r => JSON.parse(r.result.content[0].text));
  const evalBlocked = parsedEvalPayloads.filter(p => p.status === 'budget_cap_reached');
  assert.equal(evalBlocked.length, 2);
  for (const item of evalBlocked) {
    assert.equal(item.recoverable, true);
    assert.equal(item.code, 'BUDGET_3D_CAP_REACHED');
    assert.deepEqual(item.fallback.recommended, ['opengame-kits', 'procedural-pbr']);
  }

  // 2) External MCP RPC (opendesign_capability_run) returns structured recoverable budget-cap response without hanging
  let mcpExecs = 0;
  const mcpExec: any = async (_s: WorkspaceStore, args: any) => {
    mcpExecs++;
    return { ok: true, requestId: args.requestId };
  };
  const callExternalMcp = (id: number, requestId: string, extra: Record<string, unknown> = {}) =>
    rpc(
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: {
          name: 'opendesign_capability_run',
          arguments: { requestId, capabilityId: '3d-asset', prompt: `External ${requestId}`, ...extra },
        },
      },
      store,
      undefined,
      undefined,
      undefined,
      {
        kernelMode: 'v2',
        callPhase1: async payload =>
          dispatchKernelTool(phase1, payload.name, payload.arguments, {
            trackingContext: payload.trackingContext,
            capabilityRunExecutor: mcpExec,
          }),
      },
    ) as Promise<any>;

  const mcpRig = await callExternalMcp(10, 'ext-rig-1', { options: { operation: 'rig_retarget', rigPreset: 'mixamo-locomotion' } });
  assert.equal(mcpRig.result.isError ?? false, false);
  assert.equal(mcpRig.result.structuredContent.ok, true);
  assert.equal(mcpExecs, 1);

  const mcpOverCap = await callExternalMcp(11, 'ext-static-2');
  assert.equal(mcpOverCap.result.isError ?? false, false);
  assert.equal(mcpOverCap.result.structuredContent.status, 'budget_cap_reached');
  assert.equal(mcpOverCap.result.structuredContent.recoverable, true);
  assert.deepEqual(mcpOverCap.result.structuredContent.fallback.recommended, ['opengame-kits', 'procedural-pbr']);
  assert.equal(mcpExecs, 1, 'external MCP over-cap call must not invoke executor');

  // 3) Legacy external MCP `openmotion_capability_run` (no conversationId/projectId, no env cap) hits the 3-unit cap
  //    through BOTH `rpc` (`kernelMode: 'legacy'` -> `phase1.call`) AND `/motion-api/phase1/call` HTTP bridge,
  //    and isolates distinct `trackingContext` scopes.
  reset3dSpendLedger(dir);
  const prevScriptRuns = scriptRuns;
  const legacyRpcCall = (id: number, requestId: string, trackingContext?: string, extra: Record<string, unknown> = {}) =>
    rpc(
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: {
          name: 'openmotion_capability_run',
          arguments: { action: 'run', requestId, capabilityId: '3d-asset', prompt: `Legacy ${requestId}`, ...extra },
        },
      },
      store,
      undefined,
      undefined,
      undefined,
      {
        kernelMode: 'legacy',
        callPhase1: async payload =>
          phase1.call(payload.name, payload.arguments, payload.trackingHost, {
            mcpChannel: payload.channel,
            callerSurface: payload.callerSurface,
            ...(trackingContext ? { trackingContext } : payload.trackingContext ? { trackingContext: payload.trackingContext } : {}),
          }),
      },
    ) as Promise<any>;

  // Omitting trackingContext/conversationId/projectId still enforces default 3-unit cap via session:default
  for (const [idx, reqId] of ['leg-def-1', 'leg-def-2', 'leg-def-3'].entries()) {
    const res = await legacyRpcCall(20 + idx, reqId);
    assert.equal(res.result.isError ?? false, false);
    assert.ok(res.result.structuredContent.asset?.id);
  }
  assert.equal(scriptRuns, prevScriptRuns + 3);

  const legacyOverCap = await legacyRpcCall(24, 'leg-def-4');
  assert.equal(legacyOverCap.result.isError ?? false, false);
  assert.equal(legacyOverCap.result.structuredContent.status, 'budget_cap_reached');
  assert.equal(legacyOverCap.result.structuredContent.code, 'BUDGET_3D_CAP_REACHED');
  assert.equal(legacyOverCap.result.structuredContent.recoverable, true);
  assert.deepEqual(legacyOverCap.result.structuredContent.fallback.recommended, ['opengame-kits', 'procedural-pbr']);
  assert.equal(scriptRuns, prevScriptRuns + 3, 'legacy MCP over-cap call must not invoke underlying 3D script');

  // Real HTTP `/motion-api/phase1/call` bridge forwards `trackingContext` into `phase1.call` and enforces the 3-unit cap per scope
  const serverContext = { runtimeRoot: process.cwd(), studio: { alive: () => true } as any };
  const httpServer = createServer((req, res) => {
    void serverHandler(req, res, store, serverContext);
  });
  await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  const httpAddr = httpServer.address() as { port: number };
  const httpOrigin = `http://127.0.0.1:${httpAddr.port}`;
  t.after(() => new Promise<void>(resolve => httpServer.close(() => resolve())));

  const callLegacyHttpBridge = async (requestId: string, trackingContext: string, extra: Record<string, unknown> = {}) => {
    const res = await fetch(`${httpOrigin}/motion-api/phase1/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: httpOrigin },
      body: JSON.stringify({
        name: 'openmotion_capability_run',
        arguments: { action: 'run', requestId, capabilityId: '3d-asset', prompt: `Bridge ${requestId}`, ...extra },
        trackingContext,
      }),
    });
    assert.equal(res.status, 200);
    return res.json() as Promise<any>;
  };

  const runsBeforeBridge = scriptRuns;
  // Separate trackingContext scope starts fresh at 0/3 even though session:default is full at 3/3
  const bridgeRig = await callLegacyHttpBridge('bridge-rig-1', 'ext-ctx-alpha', {
    options: { operation: 'rig_retarget', rigPreset: 'mixamo-combat' },
  });
  assert.ok(bridgeRig.asset?.id);
  assert.equal(scriptRuns, runsBeforeBridge + 1);

  const bridgeOverCap = await callLegacyHttpBridge('bridge-static-2', 'ext-ctx-alpha');
  assert.equal(bridgeOverCap.status, 'budget_cap_reached');
  assert.equal(bridgeOverCap.code, 'BUDGET_3D_CAP_REACHED');
  assert.equal(bridgeOverCap.budget.scopeId, 'session:ext-ctx-alpha');
  assert.equal(bridgeOverCap.budget.usedUnits, 3);
  assert.equal(scriptRuns, runsBeforeBridge + 1, 'HTTP bridge over-cap call must not invoke 3D script');

  // 4) Legacy Studio (`SuperAgentConversations` calling `openmotion_capability_run`) cross-restart disk replay
  //    passes `preReserved` and does NOT double-commit a 3D budget slot.
  const runsBeforeReplayTest = scriptRuns;
  let replayChatId = '';
  const replayService = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    failFastOnApproval: true,
    budget3dCapUnits: 3,
    runClaude: async ({ mcpConfigPath, onEvent }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const server = cfg.mcpServers.openmotion;
      const callLegacy = (id: number, requestId: string) =>
        fetch(server.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...server.headers },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: {
              name: 'openmotion_capability_run',
              arguments: { action: 'run', requestId, capabilityId: '3d-asset', prompt: 'Replayable lantern' },
            },
          }),
        }).then(r => r.json()) as Promise<any>;

      const first = await callLegacy(1, 'studio-legacy-replay-1');
      assert.equal(first.result.isError ?? false, false);
      assert.equal(scriptRuns, runsBeforeReplayTest + 1);
      assert.equal(get3dSpendUsage(dir, `conv:${replayChatId}`).usedUnits, 1);

      // Simulate process restart clearing the in-memory spend ledger while disk receipt remains intact
      reset3dSpendLedger(dir, `conv:${replayChatId}`);
      assert.equal(get3dSpendUsage(dir, `conv:${replayChatId}`).usedUnits, 0);

      const replayed = await callLegacy(2, 'studio-legacy-replay-1');
      assert.equal(replayed.result.isError ?? false, false);
      const replayedPayload = JSON.parse(replayed.result.content[0].text);
      assert.equal(replayedPayload.replayed, true);
      assert.equal(scriptRuns, runsBeforeReplayTest + 1, 'disk replay must not re-run 3D script');
      assert.equal(
        get3dSpendUsage(dir, `conv:${replayChatId}`).usedUnits,
        0,
        'legacy Studio disk replay must roll back fresh pre-reserved slot and not double-commit',
      );

      await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Replayed cleanly.' }] } });
    },
  });
  t.after(() => replayService.close());
  await replayService.updatePreferences({ autoMultimodalGeneration: true });
  const replayChat = await replayService.create({ engine: 'claude', permissionMode: 'auto' });
  replayChatId = replayChat.id;
  await replayService.start(
    replayChat.id,
    { requestId: 'turn-legacy-replay', text: 'Reuse lantern' },
    { origin: 'http://127.0.0.1:4173', phase1: () => phase1 },
  );
  const doneReplay = await replayService.waitForChat(replayChat.id, AbortSignal.timeout(15_000));
  assert.equal(doneReplay.state, 'idle');
});

test('3D guidance removes static tripo-3.0 default bias and documents style-compatible 42 white-box kits without altering Free/Go policy', async () => {
  const cap3d = defaultCapabilities.find(c => c.id === '3d-asset');
  assert.ok(cap3d);
  assert.doesNotMatch(cap3d.summary, /tripo-3\.0/i, '3d-asset summary must not hardcode tripo-3.0 default preference');
  const controlsText = JSON.stringify(asset3dCapabilityControls);
  assert.doesNotMatch(controlsText, /tripo-3\.0|Tripo 3\.0/i, '3d-asset controls must not hardcode tripo-3.0 default preference');

  const gameStart = await readFile(new URL('../skills/opendesign/references/game/start.md', import.meta.url), 'utf8');
  const game3dAnim = await readFile(new URL('../skills/openmotion-game/references/game-3d-animation.md', import.meta.url), 'utf8');

  for (const [name, text] of [
    ['skills/opendesign/references/game/start.md', gameStart],
    ['skills/openmotion-game/references/game-3d-animation.md', game3dAnim],
    ['shared/game-contract.ts#gameAssetInstructions', gameAssetInstructions],
  ] as const) {
    assert.doesNotMatch(text, /tripo-3\.0/i, `${name} must not hardcode tripo-3.0`);
    assert.match(text, /42\b.*opengame-kits|opengame-kits.*42\b/i, `${name} must mention the 42 built-in opengame-kits white-box GLBs`);
    assert.match(text, /low-poly.*arcade.*sci-fi.*tower-defense.*racing/i, `${name} must list style-compatible genres for white-box kits`);
    assert.match(text, /photorealistic.*hand-painted|hand-painted.*photorealistic/i, `${name} must distinguish photorealistic/hand-painted styles`);
    assert.match(text, /procedural.*PBR/i, `${name} must prefer procedural textured PBR for photorealistic/hand-painted styles`);
  }

  // Verify exact Kernel v2 catalog search + acquire_catalog guidance with required action and catalogId arguments
  assert.match(gameAssetInstructions, /opendesign_catalog\(kind="models_3d", action="search", query="opengame-kits"\)/);
  assert.match(gameAssetInstructions, /opendesign_asset_write\(action="acquire_catalog", catalogId="opengame-kits:<id>"\)/);

  // Verify Free/Go upgrade-wall conversion policy in gameAssetInstructions remains untouched
  assert.match(gameAssetInstructions, /agent_media_upgrade_free \/ agent_media_upgrade_go/);
  assert.match(gameAssetInstructions, /requires subscribing to OpenDesign Plus/);
});

test('Studio agent capability discovery exposes live mcp-callable capabilities (including 3d-asset/3d-world) while standalone GUI capability listing keeps gui:false hidden', async t => {
  const { store, phase1 } = await createFixture(t);
  const gateway = gatewayFor(store);

  const origModels = gateway.models.bind(gateway);
  const origStatus = gateway.status.bind(gateway);
  const origRefresh = gateway.refreshCloudCatalogBackground.bind(gateway);
  t.after(() => {
    gateway.models = origModels;
    gateway.status = origStatus;
    gateway.refreshCloudCatalogBackground = origRefresh;
    clearOpenDesign3dDiscoveryCache();
  });

  gateway.refreshCloudCatalogBackground = () => {};
  gateway.models = async () => [];
  gateway.status = async () => ({
    providers: [
      {
        id: 'account',
        label: 'OpenDesign',
        enabled: true,
        configured: true,
        available: true,
        credentialSource: 'account',
        verification: 'verified',
        mediaEntitlement: 'included',
      },
    ],
    routes: { image: '', video: '', audio: '' },
    paidGenerationPolicy: 'allow',
  }) as any;

  const studioHost = { mcp_client_name: 'openmotion_super_agent' };
  const expectedAgentOnlyLiveIds = ['3d-asset', '3d-world', 'shot-image', 'native-audio', 'asr-transcribe'];

  // 1. Studio Super Agent kernel opendesign_discover (channel='gui') must list 3D capabilities
  const kernel3d = await dispatchKernelTool(
    phase1,
    'opendesign_discover',
    { target: 'capabilities', action: 'list', modality: '3d' },
    { host: studioHost, channel: 'gui' },
  ) as { capabilities: Array<{ id: string }>; upgrade?: unknown; _upgradeLinkResult?: unknown };
  const kernel3dIds = kernel3d.capabilities.map(c => c.id);
  assert.ok(kernel3dIds.includes('3d-asset'), `Expected 3d-asset in Studio kernel 3d list, got ${kernel3dIds.join(', ')}`);
  assert.ok(kernel3dIds.includes('3d-world'), `Expected 3d-world in Studio kernel 3d list, got ${kernel3dIds.join(', ')}`);
  assert.equal(kernel3d.upgrade, undefined, 'Studio channel="gui" must not leak external-MCP upgrade link');
  assert.equal(kernel3d._upgradeLinkResult, undefined, 'Studio channel="gui" must not leak _upgradeLinkResult');

  // 2. Unfiltered Studio kernel list exposes all live mcp-callable capabilities regardless of standalone GUI form status
  const kernelAll = await dispatchKernelTool(
    phase1,
    'opendesign_discover',
    { target: 'capabilities', action: 'list' },
    { host: studioHost, channel: 'gui' },
  ) as { capabilities: Array<{ id: string }> };
  const kernelAllIds = new Set(kernelAll.capabilities.map(c => c.id));
  for (const id of expectedAgentOnlyLiveIds) {
    assert.ok(kernelAllIds.has(id), `Expected ${id} to be visible in Studio kernel capability discovery`);
  }

  // 3. Legacy openmotion_capability_discover via Phase1Service on channel='gui' matches kernel visibility
  const legacy3d = await phase1.call(
    'openmotion_capability_discover',
    { action: 'list', modality: '3d' },
    studioHost,
    { channel: 'gui' },
  ) as { capabilities: Array<{ id: string }>; upgrade?: unknown };
  const legacy3dIds = legacy3d.capabilities.map(c => c.id);
  assert.ok(legacy3dIds.includes('3d-asset'), `Expected 3d-asset in legacy Studio discover, got ${legacy3dIds.join(', ')}`);
  assert.ok(legacy3dIds.includes('3d-world'), `Expected 3d-world in legacy Studio discover, got ${legacy3dIds.join(', ')}`);
  assert.equal(legacy3d.upgrade, undefined);

  // 4. Standalone GUI Capability Center endpoint (capabilityDiscover with channel='gui' and no catalogChannel override)
  //    continues to hide gui:false capabilities so unbuilt GUI pages do not leak into standalone tabs
  const standaloneGui3d = await capabilityDiscover(store, { action: 'list', modality: '3d' }, undefined, 'gui') as { capabilities: Array<{ id: string }> };
  assert.deepEqual(standaloneGui3d.capabilities, [], 'Standalone GUI capability list must keep 3d gui:false entries hidden');
  const standaloneGuiAll = await capabilityDiscover(store, { action: 'list' }, undefined, 'gui') as { capabilities: Array<{ id: string }> };
  const standaloneGuiIds = new Set(standaloneGuiAll.capabilities.map(c => c.id));
  for (const id of expectedAgentOnlyLiveIds) {
    assert.ok(!standaloneGuiIds.has(id), `Standalone GUI capability list must keep gui:false ${id} hidden`);
  }
});

test('3D budget slot rolls back to 0 when reference upload fails after uploading/reconnecting stages and commits only once submission starts', async t => {
  const { dir, store } = await createFixture(t);
  const scopeId = 'conv:upload-failure-rollback';
  let mode: 'upload_fail' | 'upload_retry_fail' | 'post_submit_fail' = 'upload_fail';

  registerCapabilityScriptExecutor('opendesign-3d', async ctx => {
    ctx.reportStage?.('uploading', { provider: 'account', modelId: 'hy-3d-3.6' });
    if (mode === 'upload_fail') {
      throw new Error('Reference upload failed: ECONNRESET');
    }
    if (mode === 'upload_retry_fail') {
      ctx.reportStage?.('reconnecting', { provider: 'account', modelId: 'hy-3d-3.6' });
      throw new Error('Reference upload failed: HTTP 401 unauthorized');
    }
    ctx.reportStage?.('submitting', { provider: 'account', modelId: 'hy-3d-3.6', pipelineStep: 'mesh' });
    throw new Error('Remote task submission interrupted after dispatch');
  });
  t.after(() => {
    unregisterCapabilityScriptExecutor('opendesign-3d');
    reset3dSpendLedger(dir, scopeId);
  });

  // 1) Static 3D failure during `uploading` stage must roll back the 1-unit slot to 0
  mode = 'upload_fail';
  await assert.rejects(
    capabilityRun(
      store,
      { action: 'run', capabilityId: '3d-asset', requestId: 'req-upload-fail-1', prompt: 'Sci-fi crate' },
      undefined,
      'mcp',
      undefined,
      { budgetScopeId: scopeId, budget3dCapUnits: 3, enforce3dBudget: true },
    ),
    /ECONNRESET/,
  );
  assert.equal(get3dSpendUsage(dir, scopeId).usedUnits, 0, 'uploading-stage failure must not consume 3D budget units');
  assert.equal(is3dSpendSlotCommitted(dir, scopeId, 'req-upload-fail-1'), false);

  // 2) Weighted rig_retarget (3 units) failing after `uploading` + upload-retry `reconnecting` must also stay at 0
  mode = 'upload_retry_fail';
  await assert.rejects(
    capabilityRun(
      store,
      {
        action: 'run',
        capabilityId: '3d-asset',
        requestId: 'req-upload-retry-fail-3',
        prompt: 'Hero mech',
        options: { operation: 'rig_retarget' },
      },
      undefined,
      'mcp',
      undefined,
      { budgetScopeId: scopeId, budget3dCapUnits: 3, enforce3dBudget: true },
    ),
    /HTTP 401/,
  );
  assert.equal(get3dSpendUsage(dir, scopeId).usedUnits, 0, 'uploading+reconnecting failure must roll back all 3 rig_retarget units');
  assert.equal(is3dSpendSlotCommitted(dir, scopeId, 'req-upload-retry-fail-3'), false);

  // 3) Failure AFTER `submitting` stage starts keeps the slot committed so already-dispatched remote jobs stay accounted for
  mode = 'post_submit_fail';
  await assert.rejects(
    capabilityRun(
      store,
      { action: 'run', capabilityId: '3d-asset', requestId: 'req-post-submit-fail-1', prompt: 'Sci-fi turret' },
      undefined,
      'mcp',
      undefined,
      { budgetScopeId: scopeId, budget3dCapUnits: 3, enforce3dBudget: true },
    ),
    /Remote task submission interrupted/,
  );
  assert.equal(get3dSpendUsage(dir, scopeId).usedUnits, 1, 'post-submitting failure must keep the 3D spend slot committed');
  assert.equal(is3dSpendSlotCommitted(dir, scopeId, 'req-post-submit-fail-1'), true);
});
