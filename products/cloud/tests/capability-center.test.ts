import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { handler as serverHandler } from '../server.ts';
import { assetHash } from '../gateway/asset-library.ts';
import { superAgentConversations } from '../gateway/super-agent.ts';
import { fixture } from './fixtures.ts';
import { execute, pluginRoot } from '../hyperframes.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import { Phase1Service } from '../phase1.ts';
import { OpenDesignAccount } from '../gateway/account.ts';
import { ProviderError, readCappedBytes } from '../gateway/network.ts';
import { createTracker } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { cloudSpatialCatalog, productionApi } from '../gateway/opendesign.ts';
import { RuntimeEnv } from '../shared/runtime-env.ts';
import { DEFAULT_MODALITY_TIMEOUT_MS, gatewayFor } from '../gateway/service.ts';
import { clearOpenDesign3dDiscoveryCache, discoverOpenDesign3d, discoverOpenDesignSpatial, discoverOpenDesignWorld, normalizeTripoAnimation, resolveSpatialTaskTimeoutMs } from '../gateway/opendesign-3d.ts';
import { sortModelsWithinProviders } from '../shared/opendesign-models.ts';
import {
  capabilityRun,
  registerCapabilityQuoteEstimator,
  registerCapabilityScriptExecutor,
  saveCapabilityOverrides,
  setCapabilityRemoteConfigFetcher,
  syncCapabilityRemoteConfig,
  unregisterCapabilityScriptExecutor,
} from '../gateway/capability-center.ts';
import {
  buildCapabilityParameters,
  buildCapabilityPrompt,
  capabilityControlSchema,
  defaultCapabilities,
  findCapability,
  resolveCapabilityCatalog,
  resolveCapabilityOptions,
} from '../shared/capability-registry.ts';
import { findLandingScene } from '../shared/studio-catalog.ts';
import { isStandaloneSpaPath } from '../shared/spa-routes.ts';
import { imageFeatures, imageFeaturePrompt } from '../shared/image-features.ts';
import { videoFeatures, videoFeaturePrompt } from '../shared/video-features.ts';
import { generationOptions } from '../shared/generation-options.ts';

const service = (store: any, extra?: { budget3dCapUnits?: number }) =>
  new Phase1Service(store, pluginRoot, {
    origin: () => 'http://localhost:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async task => task(),
    cancel: async () => {},
    ...(extra?.budget3dCapUnits !== undefined ? { budget3dCapUnits: extra.budget3dCapUnits } : {}),
  });

async function makePng(directory: string, filename: string, color: string) {
  const file = path.join(directory, filename);
  const result = await execute(
    verificationBinaries().ffmpeg,
    ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=32x24`, '-frames:v', '1', '-y', file],
    directory,
    20_000,
  );
  assert.equal(result.code, 0, result.stderr);
  return file;
}

test('Unified Capability Registry drives shared image/video features and separates live vs coming-soon capabilities', () => {
  assert.deepEqual(imageFeatures['remove-background'].parameters, { background: 'transparent' });
  assert.equal(imageFeatures.relight.recommended, 'seedream-5.5');
  assert.equal(videoFeatures['multi-shot'].defaultDuration, 10);
  const nativeAudio = findCapability('native-audio');
  assert.ok(nativeAudio && nativeAudio.executor.kind === 'prompt-preset' && nativeAudio.executor.forceAudio === true);
  assert.equal(nativeAudio.channels.gui, false);
  assert.equal(nativeAudio.channels.mcp, true);
  assert.match(imageFeaturePrompt('relight', 'Sharp rim.', { direction: 'back', temperature: 'warm', mood: 'neon' }), /backlight.*3200K.*neon/i);
  assert.match(videoFeaturePrompt('camera-control', 'Mountain peak', { movement: 'orbit', pace: 'slow' }), /360-degree camera orbit.*Mountain peak/);

  assert.equal(defaultCapabilities.length, 35);
  const liveIds = defaultCapabilities.filter(c => c.status === 'live').map(c => c.id);
  assert.equal(liveIds.length, 17);
  for (const id of ['text-to-image', 'remove-background', 'image-blend', 'relight', 'camera-control', 'multi-shot', 'native-audio', 'music', 'sound-effects', 'speech', 'asr-transcribe', '3d-asset', '3d-world']) {
    assert.ok(liveIds.includes(id), `expected live capability ${id}`);
  }
  const deprecatedCharacter = defaultCapabilities.find(c => c.id === 'character');
  assert.equal(deprecatedCharacter?.status, 'deprecated');
  assert.equal(deprecatedCharacter?.replacementCapabilityId, 'image-blend');
  assert.equal(liveIds.includes('character'), false);
  const soonIds = defaultCapabilities.filter(c => c.status === 'coming_soon').map(c => c.id);
  assert.equal(soonIds.length, 17);
  for (const id of ['inpainting', 'expand-image', 'upscale-4k', 'omni-reference', 'lipsync', 'voice-changer', 'dubbing', 'digital-human']) {
    assert.ok(soonIds.includes(id), `expected coming_soon capability ${id}`);
  }
});

test('4 MCP meta-tools discover schemas, execute capabilities, manage jobs and persist capability provenance on AssetVersion', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ];
    gateway.options.codex = async () => readFile(await makePng(store.directory, 'generated.png', 'teal'));

    // 1. Discover live MCP capabilities (coming_soon excluded by default)
    const listed = await api.call('openmotion_capability_discover', { action: 'list' });
    assert.ok(listed.capabilities.some((c: any) => c.id === 'text-to-image' && c.available === true));
    assert.ok(listed.capabilities.some((c: any) => c.id === 'remove-background'));
    assert.ok(!listed.capabilities.some((c: any) => c.status === 'coming_soon'));

    const withSoon = await api.call('openmotion_capability_discover', { action: 'list', includeComingSoon: true });
    assert.ok(withSoon.capabilities.some((c: any) => c.id === 'lipsync' && c.status === 'coming_soon'));

    // 2. Describe capability options schema
    const relightMeta = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'relight' });
    assert.equal(relightMeta.capability.id, 'relight');
    assert.equal(relightMeta.capability.input.minReferences, 1);
    assert.deepEqual(relightMeta.capability.input.optionsSchema.properties.direction.enum, ['left', 'right', 'front', 'top', 'back']);

    // 3. Reject coming_soon capability execution cleanly
    await assert.rejects(
      api.call('openmotion_capability_run', { action: 'run', requestId: 'soon-1', capabilityId: 'lipsync' }),
      /CAPABILITY_COMING_SOON/,
    );

    // 4. Execute text-to-image through capability_run, poll via job_manage, inspect provenance via asset_manage
    const submitted = await api.call('openmotion_capability_run', {
      action: 'run',
      requestId: 'cap-t2i-1',
      capabilityId: 'text-to-image',
      prompt: 'Minimal ceramic mug',
      name: 'Ceramic Mug',
    });
    assert.equal(submitted.capabilityId, 'text-to-image');
    assert.equal(submitted.selectedModel, 'codex:image-generation');
    assert.equal(submitted.next.tool, 'openmotion_job_manage');

    // Idempotent replay with same requestId returns the exact same job without re-running
    const replayed = await api.call('openmotion_capability_run', {
      action: 'run',
      requestId: 'cap-t2i-1',
      capabilityId: 'text-to-image',
      prompt: 'Minimal ceramic mug',
      name: 'Ceramic Mug',
    });
    assert.equal(replayed.job.id, submitted.job.id);

    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));

    const jobState = await api.call('openmotion_job_manage', { action: 'status', jobId: submitted.job.id });
    assert.equal(jobState.job.state, 'completed');
    assert.equal(jobState.job.capabilityId, 'text-to-image');
    const createdRef = jobState.job.libraryAssets[0];
    assert.ok(createdRef?.assetId && createdRef?.versionId);

    const inspected = await api.call('openmotion_asset_manage', {
      action: 'get',
      assetId: createdRef.assetId,
      versionId: createdRef.versionId,
    });
    assert.equal(inspected.version.capabilityId, 'text-to-image');
    assert.equal(inspected.asset.name, 'Ceramic Mug');

    const preview = await api.call('openmotion_asset_manage', {
      action: 'read',
      assetId: createdRef.assetId,
      versionId: createdRef.versionId,
    });
    assert.equal(preview.versionId, createdRef.versionId);
    assert.ok(preview.content.some((block: any) => block.type === 'image'));
  }, false));

test('Unified Capability Center supports runtime hot-swapping to a local script executor and two-step soft deprecation', () =>
  fixture(async store => {
    const api = service(store);
    const scriptId = 'test-fast-matting-v1';

    // Import an initial source image asset
    const sourcePng = await makePng(store.directory, 'product-raw.png', 'orange');
    const imported = await api.call('openmotion_asset_manage', {
      action: 'import',
      requestId: 'import-raw-1',
      sourcePath: sourcePng,
      name: 'Raw Product',
    });
    const ref = { assetId: imported.asset.id, versionId: imported.asset.currentVersionId };

    registerCapabilityScriptExecutor(scriptId, async ctx => {
      assert.equal(ctx.references.length, 1);
      assert.equal(ctx.references[0].assetId, ref.assetId);
      const cutout = await makePng(store.directory, 'cutout.png', 'white');
      return { sourcePath: cutout, name: 'Cutout Product' };
    });

    try {
      // Hot-swap `remove-background` to the script executor AND soft-deprecate `relight` -> `image-edit`
      await saveCapabilityOverrides(store, [
        {
          id: 'remove-background',
          executor: { kind: 'script', scriptId },
        },
        {
          id: 'relight',
          status: 'deprecated',
          replacementCapabilityId: 'image-edit',
        },
      ]);

      // 1. Deprecated `relight` immediately disappears from active discovery list
      const discovered = await api.call('openmotion_capability_discover', { action: 'list' });
      assert.ok(!discovered.capabilities.some((c: any) => c.id === 'relight'));
      const rmBg = discovered.capabilities.find((c: any) => c.id === 'remove-background');
      assert.ok(rmBg);
      assert.equal(rmBg.executorKind, 'script');
      assert.equal(rmBg.available, true);

      // 2. Calling deprecated `relight` returns actionable replacement guidance
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'dep-relight-1',
          capabilityId: 'relight',
          references: [ref],
        }),
        /CAPABILITY_DEPRECATED: relight is no longer active; use image-edit instead/,
      );

      // 3. Calling hot-swapped `remove-background` runs the script and creates a linked v2 on the same asset
      const executed = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'script-rmbg-1',
        capabilityId: 'remove-background',
        assetId: imported.asset.id,
        parentVersionId: imported.asset.currentVersionId,
        references: [ref],
      });
      assert.equal(executed.executorKind, 'script');
      assert.equal(executed.version.capabilityId, 'remove-background');
      assert.equal(executed.version.parentVersionId, ref.versionId);
      assert.deepEqual(executed.version.references, [ref]);
      assert.equal(executed.asset.versions.length, 2);

      // 4. Standalone script execution deduplicates by requestId and rejects input conflicts
      const standalone = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'script-standalone-1',
        capabilityId: 'remove-background',
        references: [ref],
      });
      const standaloneReplay = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'script-standalone-1',
        capabilityId: 'remove-background',
        references: [ref],
      });
      assert.equal(standaloneReplay.asset.id, standalone.asset.id);
      assert.equal(standaloneReplay.version.id, standalone.version.id);
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'script-standalone-1',
          capabilityId: 'remove-background',
          prompt: 'Different note',
          references: [ref],
        }),
        /REQUEST_ID_CONFLICT/,
      );
    } finally {
      unregisterCapabilityScriptExecutor(scriptId);
    }
  }, false));

test('extension hooks cover dedicated-model structured parameter mapping, remote hot-config sync, spend quotes, and on-demand Library Skills', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ];

    try {
      // 1. Remote hot-config lights up `upscale-4k` as a `dedicated-model` with optionToParameter mapping
      setCapabilityRemoteConfigFetcher(async () => [
        {
          id: 'upscale-4k',
          status: 'live',
          channels: { gui: true, mcp: true },
          costTier: 'high',
          requiresExplicitApproval: true,
          executor: {
            kind: 'dedicated-model',
            providers: ['codex'],
            models: ['image-generation'],
            recommendedModel: 'image-generation',
            mode: 'text-to-image',
            defaultParameters: { format: 'png' },
            optionToParameter: { scale: 'upscale_factor' },
          },
        },
      ]);
      await syncCapabilityRemoteConfig(store);

      // 2. Custom cloud quote estimator plugs into both `action=quote` and `dryRun=true`
      registerCapabilityQuoteEstimator(async ({ capability, modality, options, model }) => ({
        capabilityId: capability?.id ?? 'raw-model',
        costTier: capability?.costTier ?? (modality === 'video' ? 'medium' : 'low'),
        requiresExplicitApproval: capability?.requiresExplicitApproval ?? modality === 'video',
        estimatedCredits: capability ? (options.scale === '4x' ? 12 : 6) : 3,
        currency: 'credits',
        quoteSource: 'cloud-quote',
        selectedModel: model?.id ?? null,
      }));

      const quoted = await api.call('openmotion_capability_discover', {
        action: 'quote',
        capabilityId: 'upscale-4k',
        options: { scale: '4x' },
      });
      assert.equal(quoted.quote.quoteSource, 'cloud-quote');
      assert.equal(quoted.quote.estimatedCredits, 12);
      assert.equal(quoted.quote.requiresExplicitApproval, true);

      const sourcePng = await makePng(store.directory, 'lowres.png', 'navy');
      const imported = await api.call('openmotion_asset_manage', {
        action: 'import',
        requestId: 'import-lowres-1',
        sourcePath: sourcePng,
        name: 'Lowres Shot',
      });
      const ref = { assetId: imported.asset.id, versionId: imported.asset.currentVersionId };

      const dryRun = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'dry-upscale-1',
        capabilityId: 'upscale-4k',
        options: { scale: '4x' },
        references: [ref],
        dryRun: true,
      });
      assert.equal(dryRun.dryRun, true);
      assert.equal(dryRun.executorKind, 'dedicated-model');
      assert.deepEqual(dryRun.effectiveParameters, { format: 'png', upscale_factor: '4x' });
      assert.equal(dryRun.quote.estimatedCredits, 12);
    } finally {
      setCapabilityRemoteConfigFetcher(undefined);
      registerCapabilityQuoteEstimator(undefined);
    }

    // 3. Progressive-disclosure Library Skills for digital-human & video-dubbing are indexed and readable
    const skillIndex = await api.call('openmotion_list_skills', {});
    const rows = (await readFile(skillIndex.indexPath, 'utf8'))
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    for (const id of ['openmotion-digital-human-presenter', 'openmotion-video-dubbing']) {
      assert.ok(rows.some(row => row.skillId === id), `missing library skill ${id}`);
      const detail = await api.call('openmotion_get_skill', { skillId: id });
      assert.match(detail.instructions, /openmotion_capability_discover/);
    }
  }, false));

test('dryRun blocks paid submission across raw model, unavailable explicit model, and ASR service paths; discover list validates pagination', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    let codexInvocations = 0;
    gateway.options.detect = async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ];
    gateway.options.codex = async () => {
      codexInvocations += 1;
      return readFile(await makePng(store.directory, 'should-not-run.png', 'red'));
    };

    try {
      // 1. Raw model fallback dryRun (no capabilityId, no requestId) must NEVER submit a job
      registerCapabilityQuoteEstimator(async ({ capability, modality, model }) => ({
        capabilityId: capability?.id ?? 'raw-model',
        costTier: modality === 'video' ? 'medium' : 'low',
        requiresExplicitApproval: modality === 'video',
        estimatedCredits: 4,
        currency: 'credits',
        quoteSource: 'cloud-quote',
        selectedModel: model?.id ?? null,
      }));

      const rawDry = await api.call('openmotion_capability_run', {
        model: 'codex:image-generation',
        modality: 'image',
        prompt: 'A quiet paper lantern at dusk',
        dryRun: true,
      });
      assert.equal(rawDry.dryRun, true);
      assert.equal(rawDry.executorKind, 'model');
      assert.equal(rawDry.selectedModel, 'codex:image-generation');
      assert.equal(rawDry.quote.quoteSource, 'cloud-quote');
      assert.equal(rawDry.quote.estimatedCredits, 4);
      assert.equal(codexInvocations, 0);
      assert.equal((await gateway.listJobs()).length, 0);

      // 2. Raw model fallback rejects mismatched modality and unavailable providers on dryRun
      await assert.rejects(
        api.call('openmotion_capability_run', {
          model: 'codex:image-generation',
          modality: 'video',
          prompt: 'Mismatched modality',
          dryRun: true,
        }),
        /CAPABILITY_MODEL_INCOMPATIBLE/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          model: 'fal:flux-pro',
          modality: 'image',
          prompt: 'Unconfigured provider',
          dryRun: true,
        }),
        /CAPABILITY_UNAVAILABLE/,
      );

      // 3. Explicit args.model for a capability cannot bypass provider availability on dryRun
      await assert.rejects(
        api.call('openmotion_capability_run', {
          capabilityId: 'remove-background',
          model: 'opendesign:gpt-image-2.6-sunburst',
          references: [{ assetId: '00000000-0000-4000-8000-000000000001', versionId: '00000000-0000-4000-8000-000000000002' }],
          dryRun: true,
        }),
        /CAPABILITY_UNAVAILABLE|CAPABILITY_MODEL_INCOMPATIBLE/,
      );

      // 4. Service executor (asr-transcribe) validates ASR availability and language format during dryRun
      await assert.rejects(
        api.call('openmotion_capability_run', {
          capabilityId: 'asr-transcribe',
          sourcePath: 'sample.wav',
          language: 'not-a-code',
          dryRun: true,
        }),
        /ISO language code/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          capabilityId: 'asr-transcribe',
          sourcePath: 'sample.wav',
          language: 'en',
          dryRun: true,
        }),
        /CAPABILITY_UNAVAILABLE/,
      );

      // 5. capabilityDiscover(action="list") supports offset/limit pagination and rejects invalid bounds
      const full = await api.call('openmotion_capability_discover', { action: 'list' });
      assert.equal(full.offset, 0);
      assert.equal(full.hasMore, false);
      assert.equal(full.capabilities.length, full.total);

      const page = await api.call('openmotion_capability_discover', { action: 'list', offset: 2, limit: 3 });
      assert.equal(page.total, full.total);
      assert.equal(page.offset, 2);
      assert.equal(page.limit, 3);
      assert.equal(page.capabilities.length, 3);
      assert.equal(page.hasMore, 2 + 3 < full.total);
      assert.deepEqual(
        page.capabilities.map((c: any) => c.id),
        full.capabilities.slice(2, 5).map((c: any) => c.id),
      );

      const pastEnd = await api.call('openmotion_capability_discover', { action: 'list', offset: 99, limit: 5 });
      assert.deepEqual(pastEnd.capabilities, []);
      assert.equal(pastEnd.total, full.total);
      assert.equal(pastEnd.hasMore, false);

      await assert.rejects(
        api.call('openmotion_capability_discover', { action: 'list', offset: -1 }),
        /offset|minimum/i,
      );
      await assert.rejects(
        api.call('openmotion_capability_discover', { action: 'list', limit: 0 }),
        /limit|minimum/i,
      );
    } finally {
      registerCapabilityQuoteEstimator(undefined);
    }
  }, false));

test('Studio assetOperation(generate) enforces capability preflight, findLandingScene excludes coming_soon, and multi-shot defaults to 3 shots', () =>
  fixture(async store => {
    // 1. multi-shot preserves defaultValue: '3' in schema and prompt builder
    const multiShot = findCapability('multi-shot')!;
    const schema = capabilityControlSchema(multiShot) as { properties: Record<string, { default?: string }> };
    assert.equal(schema.properties.shots.default, '3');
    assert.match(buildCapabilityPrompt('multi-shot', 'A lunar rover', {}), /a cohesive 3-shot narrative sequence/);

    // 2. findLandingScene and isStandaloneSpaPath exclude coming_soon capabilities by default and admit live overrides
    assert.equal(findLandingScene('inpainting'), undefined);
    assert.equal(findLandingScene('upscale-4k'), undefined);
    assert.equal(isStandaloneSpaPath('/create/inpainting'), false);
    assert.equal(isStandaloneSpaPath('/create/upscale-4k'), false);
    const withLiveUpscale = resolveCapabilityCatalog([
      { id: 'upscale-4k', status: 'live', channels: { gui: true, mcp: true } },
    ]);
    const liveScene = findLandingScene('upscale-4k', withLiveUpscale);
    assert.equal(liveScene?.id, 'upscale-4k');
    assert.equal(liveScene?.modality, 'image');
    assert.equal(isStandaloneSpaPath('/create/upscale-4k', '', '', withLiveUpscale), true);
    assert.equal(isStandaloneSpaPath('/create/inpainting', '', '', withLiveUpscale), false);

    // 3. openmotion_assets_use(action="generate") executes full capability preflight before gateway.submit
    const gateway = gatewayFor(store);
    let submitCalls = 0;
    const origSubmit = gateway.submit.bind(gateway);
    gateway.submit = (async (...args: Parameters<typeof gateway.submit>) => {
      submitCalls += 1;
      return origSubmit(...args);
    }) as typeof gateway.submit;

    (gateway as any).options.detect = async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ];
    (gateway as any).models = async () => [
      { id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', modality: 'image', source: 'builtin', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 5 },
      { id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'Sunburst', modality: 'image', source: 'live', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 16, generationOptions: { delivery: 'provider', fields: [{ key: 'background', label: 'Background', kind: 'choice', choices: [{ value: 'transparent', label: 'Transparent' }] }] } },
    ];

    const api = service(store);
    const ref1 = { assetId: '00000000-0000-4000-8000-000000000001', versionId: '00000000-0000-4000-8000-000000000002' };
    const ref2 = { assetId: '00000000-0000-4000-8000-000000000003', versionId: '00000000-0000-4000-8000-000000000004' };

    try {
      // 3a. coming_soon capability rejected before submit
      await assert.rejects(
        api.call('openmotion_assets_use', {
          action: 'generate',
          requestId: 'preflight-soon',
          modality: 'image',
          model: 'codex:image-generation',
          prompt: 'Inpaint sky',
          capabilityId: 'inpainting',
          references: [ref1],
        }),
        /CAPABILITY_COMING_SOON/,
      );

      // 3b. Channel enforcement distinguishes GUI vs MCP callers
      // shot-image is live with channels: { gui: false, mcp: true }: rejected on GUI, accepted on MCP
      await assert.rejects(
        api.call(
          'openmotion_assets_use',
          {
            action: 'generate',
            requestId: 'preflight-channel-gui',
            modality: 'image',
            model: 'codex:image-generation',
            prompt: 'First frame',
            capabilityId: 'shot-image',
          },
          undefined,
          { channel: 'gui' },
        ),
        /CAPABILITY_CHANNEL_DISABLED/,
      );
      await saveCapabilityOverrides(store, [
        { id: 'expand-image', status: 'live', channels: { gui: true, mcp: false } },
      ]);
      // expand-image overridden to GUI-only: rejected on MCP channel
      await assert.rejects(
        api.call('openmotion_assets_use', {
          action: 'generate',
          requestId: 'preflight-channel-mcp',
          modality: 'image',
          model: 'codex:image-generation',
          prompt: 'Expand borders',
          capabilityId: 'expand-image',
          references: [ref1],
        }),
        /CAPABILITY_CHANNEL_DISABLED/,
      );

      // 3c. Live script override rejected with CAPABILITY_EXECUTOR_UNSUPPORTED instead of running generic model
      await saveCapabilityOverrides(store, [
        { id: 'remove-background', status: 'live', channels: { gui: true, mcp: true }, executor: { kind: 'script', scriptId: 'local-rmbg' } },
        { id: 'upscale-4k', status: 'live', channels: { gui: true, mcp: true }, executor: { kind: 'dedicated-model', providers: ['codex'], models: ['real-esrgan-4k'], recommendedModel: 'real-esrgan-4k', mode: 'text-to-image' } },
      ]);
      await assert.rejects(
        api.call('openmotion_assets_use', {
          action: 'generate',
          requestId: 'preflight-script',
          modality: 'image',
          model: 'codex:image-generation',
          prompt: 'Cut out subject',
          capabilityId: 'remove-background',
          references: [ref1],
        }),
        /CAPABILITY_EXECUTOR_UNSUPPORTED/,
      );

      // 3d. Live dedicated-model override rejects incompatible generic model and out-of-range references
      await assert.rejects(
        api.call('openmotion_assets_use', {
          action: 'generate',
          requestId: 'preflight-refs',
          modality: 'image',
          model: 'codex:image-generation',
          prompt: 'Upscale',
          capabilityId: 'upscale-4k',
          references: [ref1, ref2],
        }),
        /references|out_of_range|0\.\.|1\.\.1/i,
      );
      await assert.rejects(
        api.call('openmotion_assets_use', {
          action: 'generate',
          requestId: 'preflight-model',
          modality: 'image',
          model: 'codex:image-generation',
          prompt: 'Upscale',
          capabilityId: 'upscale-4k',
          references: [ref1],
        }),
        /CAPABILITY_MODEL_INCOMPATIBLE/,
      );

      // 3e. Invalid capabilityOptions rejected before submit
      await assert.rejects(
        api.call('openmotion_assets_use', {
          action: 'generate',
          requestId: 'preflight-opt',
          modality: 'image',
          model: 'codex:image-generation',
          prompt: 'Relight',
          capabilityId: 'relight',
          capabilityOptions: { direction: 'nonexistent-angle' },
          references: [ref1],
        }),
        /invalid choice|invalid_enum/i,
      );

      assert.equal(submitCalls, 0, 'gateway.submit must never be invoked when capability preflight fails');

      // 3f. MCP-only live capability (shot-image) succeeds on default MCP channel
      const origRun = gateway.submit.bind(gateway);
      gateway.submit = (async (input: any) => {
        submitCalls += 1;
        return { id: '00000000-0000-4000-8000-000000000099', state: 'queued', modality: input.modality, capabilityId: input.capabilityId };
      }) as typeof gateway.submit;
      const mcpAccepted = await api.call('openmotion_assets_use', {
        action: 'generate',
        requestId: 'preflight-mcp-shot-image',
        modality: 'image',
        model: 'codex:image-generation',
        prompt: 'Opening shot frame',
        capabilityId: 'shot-image',
      });
      assert.equal(mcpAccepted.job.capabilityId, 'shot-image');
      assert.equal(submitCalls, 1);
      void origRun;
    } finally {
      gateway.submit = origSubmit;
    }
  }, false));

test('concurrent script requestId reservation, capability dryRun parameter validation, and default control option mapping', () =>
  fixture(async store => {
    const root = store.directory;
    const sampleImage = path.join(root, 'concurrent-sample.png');
    const api = service(store);
    const { writeFile } = await import('node:fs/promises');
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8X8AAAAASUVORK5CYII=',
      'base64',
    );
    await writeFile(sampleImage, tinyPng);

    // 1. Concurrent script requests share one execution and conflict on differing inputs
    let handlerCalls = 0;
    let releaseGate!: () => void;
    let enteredGate!: () => void;
    const gateEntered = new Promise<void>(resolve => { enteredGate = resolve; });
    const gate = new Promise<void>(resolve => { releaseGate = resolve; });

    registerCapabilityScriptExecutor('test-concurrent-script', async () => {
      handlerCalls += 1;
      enteredGate();
      await gate;
      const outPath = path.join(root, `concurrent-out-${handlerCalls}.png`);
      await writeFile(outPath, tinyPng);
      return { sourcePath: outPath, name: 'Concurrent Output' };
    });

    let failOnce = true;
    registerCapabilityScriptExecutor('test-retry-script', async () => {
      if (failOnce) {
        failOnce = false;
        throw new Error('TRANSIENT_SCRIPT_FAILURE');
      }
      const outPath = path.join(root, 'retry-out.png');
      await writeFile(outPath, tinyPng);
      return { sourcePath: outPath, name: 'Retry Output' };
    });

    const gateway = gatewayFor(store);
    let submitCalls = 0;
    const origSubmit = gateway.submit.bind(gateway);
    gateway.submit = (async (...args: Parameters<typeof gateway.submit>) => {
      submitCalls += 1;
      return origSubmit(...args);
    }) as typeof gateway.submit;
    (gateway as any).options.detect = async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ];
    (gateway as any).models = async () => [
      { id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', modality: 'image', source: 'builtin', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 5 },
      { id: 'codex:real-esrgan-4k', provider: 'codex', modelId: 'real-esrgan-4k', label: 'Real-ESRGAN 4K', modality: 'image', source: 'live', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 1 },
    ];

    try {
      await saveCapabilityOverrides(store, [
        {
          id: 'remove-background',
          status: 'live',
          channels: { gui: true, mcp: true },
          executor: { kind: 'script', scriptId: 'test-concurrent-script' },
          input: { promptRequired: false, minReferences: 0, maxReferences: 1 },
        },
        {
          id: 'expand-image',
          status: 'live',
          channels: { gui: true, mcp: true },
          executor: { kind: 'script', scriptId: 'test-retry-script' },
          input: { promptRequired: false, minReferences: 0, maxReferences: 1 },
        },
        {
          id: 'upscale-4k',
          status: 'live',
          channels: { gui: true, mcp: true },
          executor: {
            kind: 'dedicated-model',
            providers: ['codex'],
            models: ['real-esrgan-4k'],
            recommendedModel: 'real-esrgan-4k',
            mode: 'text-to-image',
            optionToParameter: { scale: 'upscale_factor' },
            defaultParameters: { face_enhance: false },
          },
        },
      ]);

      const firstPromise = capabilityRun(store, {
        capabilityId: 'remove-background',
        requestId: 'script-concurrent-req-1',
        prompt: 'Cut out subject',
      });
      await gateEntered;

      // Concurrent identical call waits on the reserved execution; conflicting input rejects immediately
      const secondPromise = capabilityRun(store, {
        capabilityId: 'remove-background',
        requestId: 'script-concurrent-req-1',
        prompt: 'Cut out subject',
      });
      await assert.rejects(
        capabilityRun(store, {
          capabilityId: 'remove-background',
          requestId: 'script-concurrent-req-1',
          prompt: 'Different conflicting prompt',
        }),
        /REQUEST_ID_CONFLICT/,
      );

      releaseGate();
      const [first, second] = await Promise.all([firstPromise, secondPromise]);
      assert.equal(handlerCalls, 1, 'concurrent identical script calls must invoke handler exactly once');
      assert.equal(first.asset.id, second.asset.id);
      assert.equal(first.version.id, second.version.id);
      assert.equal(Boolean(first.replayed || second.replayed), true);

      // Failed script execution releases pending receipt so the same requestId can be retried cleanly
      await assert.rejects(
        capabilityRun(store, {
          capabilityId: 'expand-image',
          requestId: 'script-retry-req-1',
          prompt: 'Retry me',
        }),
        /TRANSIENT_SCRIPT_FAILURE/,
      );
      const retried = await capabilityRun(store, {
        capabilityId: 'expand-image',
        requestId: 'script-retry-req-1',
        prompt: 'Retry me',
      });
      assert.equal(retried.executorKind, 'script');
      assert.ok(retried.asset.id);

      // 2. Registered-capability dryRun validates model parameters and mode just like real submission
      await assert.rejects(
        api.call('openmotion_capability_run', {
          capabilityId: 'text-to-image',
          model: 'codex:image-generation',
          prompt: 'Poster',
          parameters: { aspect_ratio: '99:1' },
          dryRun: true,
        }),
        /Invalid Aspect ratio: aspect_ratio/,
      );
      const validDryRun = await api.call('openmotion_capability_run', {
        capabilityId: 'text-to-image',
        model: 'codex:image-generation',
        prompt: 'Poster',
        parameters: { aspect_ratio: '16:9' },
        dryRun: true,
      });
      assert.equal(validDryRun.dryRun, true);
      assert.equal(validDryRun.effectiveParameters.aspect_ratio, '16:9');

      // 3. Dedicated-model option mapping applies control defaults when options are omitted
      const imported = await api.call('openmotion_asset_manage', {
        action: 'import',
        requestId: 'import-upscale-src',
        sourcePath: sampleImage,
        name: 'Upscale Src',
      });
      const srcRef = { assetId: imported.asset.id, versionId: imported.asset.currentVersionId };
      const liveCatalog = resolveCapabilityCatalog([
        {
          id: 'upscale-4k',
          status: 'live',
          channels: { gui: true, mcp: true },
          executor: {
            kind: 'dedicated-model',
            providers: ['codex'],
            models: ['real-esrgan-4k'],
            recommendedModel: 'real-esrgan-4k',
            mode: 'text-to-image',
            optionToParameter: { scale: 'upscale_factor' },
            defaultParameters: { face_enhance: false },
          },
        },
      ]);
      const upscaleCap = findCapability('upscale-4k', liveCatalog)!;
      assert.deepEqual(resolveCapabilityOptions(upscaleCap, {}), { scale: '4x' });
      assert.deepEqual(buildCapabilityParameters(upscaleCap, {}), { face_enhance: false, upscale_factor: '4x' });

      const upscaleDryRun = await api.call('openmotion_capability_run', {
        capabilityId: 'upscale-4k',
        references: [srcRef],
        dryRun: true,
      });
      assert.equal(upscaleDryRun.dryRun, true);
      assert.equal(upscaleDryRun.effectiveParameters.upscale_factor, '4x');
      assert.equal(upscaleDryRun.effectiveParameters.face_enhance, false);

      let capturedOptions: Record<string, unknown> | undefined;
      registerCapabilityQuoteEstimator(async input => {
        capturedOptions = input.options;
        return { currency: 'USD', estimatedCost: 0.04, source: 'test-default-options' };
      });
      await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'upscale-4k' });
      assert.deepEqual(capturedOptions, { scale: '4x' });
      assert.equal(submitCalls, 0, 'dryRun and quote checks must never invoke gateway.submit');
    } finally {
      registerCapabilityQuoteEstimator(undefined);
      unregisterCapabilityScriptExecutor('test-concurrent-script');
      unregisterCapabilityScriptExecutor('test-retry-script');
      gateway.submit = origSubmit;
    }
  }, false));

test('static-policy quotes require explicit approval for all billed media capabilities (image, music, speech) and raw models', () =>
  fixture(async store => {
    const api = service(store);
    const musicQuote = await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'music' });
    assert.equal(musicQuote.quote.requiresExplicitApproval, true);
    const imageQuote = await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'text-to-image' });
    assert.equal(imageQuote.quote.requiresExplicitApproval, true);
    const speechQuote = await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'speech' });
    assert.equal(speechQuote.quote.requiresExplicitApproval, true);
    const removeBgQuote = await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'remove-background' });
    assert.equal(removeBgQuote.quote.requiresExplicitApproval, true);
    const asrQuote = await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'asr-transcribe' });
    assert.equal(asrQuote.quote.requiresExplicitApproval, false);
  }, false));

test('capability_discover forwards modality to inspect so image-only providers do not hide missing audio sign-in or subscription handoffs', t =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ];
    let accountState: { state: 'signed-out' | 'signed-in'; plan?: 'free' | 'go' | 'plus'; billingUnavailable: boolean } = {
      state: 'signed-out',
      billingUnavailable: false,
    };
    t.mock.method(gateway.account, 'summary', async () => accountState);
    t.mock.method(gateway.account, 'mediaModels', async () => []);
    t.mock.method(gateway.account, 'upgradeLink', async (entryId: string) => ({
      url: `https://open-design.ai/cloud/dashboard?billing=plan&od_entry_id=opengame-${entryId}`,
    }));

    // 1. Signed out + Codex image-only: audio discovery MUST still return agent_media_signed_out
    const listAudioSignedOut = await api.call('openmotion_capability_discover', { action: 'list', modality: 'audio' });
    assert.deepEqual(listAudioSignedOut.settingsHandoff, {
      tool: 'openmotion_open_preview',
      arguments: { target: 'providers', entry: 'agent_media_signed_out' },
    });
    const providersAudioSignedOut = await api.call('openmotion_capability_discover', { action: 'providers', modality: 'audio' });
    assert.deepEqual(providersAudioSignedOut.settingsHandoff, {
      tool: 'openmotion_open_preview',
      arguments: { target: 'providers', entry: 'agent_media_signed_out' },
    });

    // Image discovery sees Codex as usable, so no sign-in handoff entry is needed for image
    const providersImageSignedOut = await api.call('openmotion_capability_discover', { action: 'providers', modality: 'image' });
    assert.deepEqual(providersImageSignedOut.settingsHandoff, {
      tool: 'openmotion_open_preview',
      arguments: { target: 'providers' },
    });

    // 2. Signed in on Free / Go + Codex image-only: audio discovery MUST return subscription upgrade handoff + link
    for (const plan of ['free', 'go'] as const) {
      accountState = { state: 'signed-in', plan, billingUnavailable: false };
      const listAudioUpgrade = await api.call('openmotion_capability_discover', { action: 'list', modality: 'audio' });
      assert.deepEqual(listAudioUpgrade.settingsHandoff, {
        tool: 'openmotion_open_preview',
        arguments: { target: 'providers', entry: `agent_media_upgrade_${plan}` },
      });
      assert.match(listAudioUpgrade.upgrade?.url ?? '', /billing=plan/);

      const providersAudioUpgrade = await api.call('openmotion_capability_discover', { action: 'providers', modality: 'audio' });
      assert.deepEqual(providersAudioUpgrade.settingsHandoff, {
        tool: 'openmotion_open_preview',
        arguments: { target: 'providers', entry: `agent_media_upgrade_${plan}` },
      });
      assert.match(providersAudioUpgrade.upgrade?.url ?? '', /billing=plan/);
    }

    // 3. 3D placeholder stays safely discoverable without throwing
    const models3d = await api.call('openmotion_capability_discover', { action: 'models', modality: '3d' });
    assert.deepEqual(models3d, { providers: [], catalogs: [], setupRequired: true });
  }, false));

function makeTinyWav(): Buffer {
  const sampleRate = 8000;
  const numSamples = 800; // 0.1s silence
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

function makeTinyGlb(names = ['Idle']): Buffer {
  const json = JSON.stringify({
    asset: { version: '2.0' },
    meshes: [{ name: 'HeroMesh', primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36 }],
    nodes: [{ name: 'mixamorigRightHand' }],
    skins: [{ joints: [0] }],
    animations: names.map(name => ({ name, channels: [], samplers: [] })),
  });
  let jsonBuf = Buffer.from(json, 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binBuf = Buffer.alloc(36);
  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.write('JSON', 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuf.length, 0);
  binHeader.write('BIN\0', 4);
  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
}

test('present_asset binds pinned clips and scoped workspace files to a durable conversation', () => fixture(async store => {
  const api = service(store);
  const chats = superAgentConversations(store);
  const chat = await chats.create();
  const other = await chats.create();
  const cwd = path.join(store.directory, 'super-agent', 'work', chat.id);
  await mkdir(cwd, { recursive: true });
  const model = path.join(cwd, 'hero.glb');
  await writeFile(model, makeTinyGlb(['Idle', 'Run']));
  await writeFile(path.join(cwd, 'unknown.dat'), 'opaque');
  const imported = await api.call('openmotion_asset_manage', { action: 'import', sourcePath: model, requestId: 'hero-glb' });
  const ref = { assetId: imported.asset.id, versionId: imported.asset.currentVersionId };
  const present = (source: Record<string, unknown>) => api.call('openmotion_asset_manage', { action: 'present_asset', conversationId: chat.id, ...source });
  const [idle, run] = await Promise.all(['Idle', 'Run'].map(animation => present({ ...ref, animation })));
  assert.equal(idle.artifact.kind, 'asset-3d');
  assert.notEqual(idle.artifact.id, run.artifact.id);
  const replay = await present({ ...ref, animation: 'Idle' });
  assert.equal(replay.artifact.id, idle.artifact.id);
  assert.ok(replay.artifact.presentedAt > idle.artifact.presentedAt);
  const file = await present({ path: 'hero.glb', animation: 'Run' });
  assert.equal(file.artifact.kind, 'workspace-file');
  assert.equal(file.artifact.filePath, 'hero.glb');
  assert.equal(new URL(file.artifact.url, 'http://localhost').searchParams.get('chatId'), chat.id);
  for (const source of [{ ...ref, animation: 'missing' }, { path: 'hero.glb', animation: 'missing' }]) {
    await assert.rejects(present(source), { availableAnimations: ['Idle', 'Run'], applied: false });
  }
  for (const source of [{ ...ref, path: 'hero.glb' }, { path: model }, { path: 'https://example.com/file.glb' }, { path: '../hero.glb' },
    { path: 'unknown.dat' }, { path: 'hero.glb', conversationId: other.id }, { ...ref, versionId: chat.id }, { ...ref, conversationId: ref.assetId },
    { ...ref, url: '/fake' }, { assetId: ref.assetId }, { ...ref, conversationId: undefined }]) await assert.rejects(present(source));
  const saved = JSON.parse(await readFile(await chats.file(chat.id), 'utf8'));
  assert.deepEqual(new Set(saved.messages.flatMap((message: { artifactIds: string[] }) => message.artifactIds)), new Set([idle.artifact.id, run.artifact.id, file.artifact.id]));
  assert.equal(saved.messages.length, 3);
  assert.equal(saved.activeArtifactId, file.artifact.id);
  assert.equal((await chats.get(other.id)).artifacts.length, 0);
}, false));

test('sound-effects capability gates honestly on AMR audio_sound_effects and submits exact AMR #1161 contract', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    const wavBytes = makeTinyWav();
    let sfxEnabled = false;
    const submittedRequests: { url: string; body: any }[] = [];

    gateway.options.pollMs = 10;
    gateway.options.download = async () => wavBytes;
    gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) {
        assert.match(url, /include_audio=true/);
        const models: any[] = [
          { model: 'elevenlabs-music-v2', kind: 'audio_music' },
        ];
        if (sfxEnabled) {
          models.push({ model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects' });
        }
        return new Response(JSON.stringify({ models }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/media/audio/sound-effects') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        submittedRequests.push({ url, body });
        return new Response(JSON.stringify({ task_id: 'sfx_task_01', status: 'queued' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/media/audio/tasks/sfx_task_01')) {
        return new Response(JSON.stringify({
          task_id: 'sfx_task_01',
          status: 'succeeded',
          assets: [{ url: 'https://cdn.example.invalid/coin.wav' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: `unexpected ${url}` }), { status: 404 });
    }) as typeof fetch;

    await gateway.configureProvider('opendesign', { apiKey: 'sk-test-opendesign', baseUrl: 'https://amr-mock.example.com', enabled: true });
    await gateway.listModels({ provider: 'opendesign', refresh: true });

    const listBefore = await api.call('openmotion_capability_discover', { action: 'list', modality: 'audio' });
    const sfxBefore = listBefore.capabilities.find((c: any) => c.id === 'sound-effects');
    const musicBefore = listBefore.capabilities.find((c: any) => c.id === 'music');
    assert.equal(sfxBefore?.available, false);
    assert.equal(sfxBefore?.compatibleModelCount, 0);
    assert.equal(musicBefore?.available, true);

    sfxEnabled = true;
    await gateway.listModels({ provider: 'opendesign', refresh: true });

    const listAfter = await api.call('openmotion_capability_discover', { action: 'list', modality: 'audio' });
    const sfxAfter = listAfter.capabilities.find((c: any) => c.id === 'sound-effects');
    assert.equal(sfxAfter?.available, true);
    assert.equal(sfxAfter?.recommendedModel, 'opendesign:elevenlabs-sound-v3');

    const musicDesc = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'music' });
    assert.ok(!musicDesc.capability.compatibleModels.some((m: any) => m.modelId === 'elevenlabs-sound-v3'));

    const submitted = await api.call('openmotion_capability_run', {
      action: 'run',
      requestId: 'sfx-amr-1',
      capabilityId: 'sound-effects',
      prompt: 'Crisp metallic coin chime',
      parameters: { duration_seconds: 1.5, loop: false, prompt_influence: 0.6 },
    });
    assert.equal(submitted.selectedModel, 'opendesign:elevenlabs-sound-v3');

    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));

    assert.equal(submittedRequests.length, 1);
    assert.deepEqual(submittedRequests[0].body, {
      model: 'elevenlabs-sound-v3',
      parameters: {
        text: 'Crisp metallic coin chime',
        duration_seconds: 1.5,
        loop: false,
        prompt_influence: 0.6,
      },
    });
    assert.equal('voice' in submittedRequests[0].body, false);

    const jobState = await api.call('openmotion_job_manage', { action: 'status', jobId: submitted.job.id });
    assert.equal(jobState.job.state, 'completed');
    const ref = jobState.job.libraryAssets[0];
    const inspected = await api.call('openmotion_asset_manage', { action: 'get', assetId: ref.assetId, versionId: ref.versionId });
    assert.equal(inspected.asset.modality, 'audio');
    assert.equal(inspected.version.audioKind, 'sfx');
    assert.equal(inspected.version.capabilityId, 'sound-effects');
  }, false));

test('3d-asset capability gates honestly on AMR 3d_generations and executes Tripo 3D v3 image_to_model + rig + retarget + GLB asset inspection', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store, { budget3dCapUnits: 100 });
    const gateway = gatewayFor(store);
    const glbBytes = makeTinyGlb();
    let threeDEnabled = false;
    let uploadPutCount = 0;
    const submitted3dTasks: any[] = [];

    gateway.options.pollMs = 10;
    gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) {
        assert.match(url, /include_audio=true/, 'spatial discovery must pass include_audio=true so AMR exposes 3d_generations');
        const models: any[] = [{ model: 'gpt-image-2.6-flare', kind: 'image' }];
        if (threeDEnabled) {
          models.push({ model: 'tripo-3.0', kind: '3d_generations', capabilities: { operations: ['text_to_model', 'image_to_model', 'rig', 'retarget'] } });
        }
        return new Response(JSON.stringify({ models }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/media/uploads') && init?.method === 'POST') {
        return new Response(JSON.stringify({
          asset_id: 'upload_img_01',
          upload_url: 'https://storage.example.invalid/put-img-01',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === 'https://storage.example.invalid/put-img-01' && init?.method === 'PUT') {
        uploadPutCount += 1;
        return new Response('', { status: 200 });
      }
      if (url.endsWith('/api/v1/media/uploads/upload_img_01/commit') && init?.method === 'POST') {
        return new Response(JSON.stringify({ status: 'ready' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/media/3d/tasks') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        submitted3dTasks.push(body);
        const taskId = `tripo_${body.operation}_${submitted3dTasks.length}`;
        return new Response(JSON.stringify({ task_id: taskId, status: 'queued' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/artifacts/model.glb')) {
        return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
      }
      if (url.includes('/api/v1/media/3d/tasks/tripo_')) {
        const taskId = url.split('/').pop()!;
        return new Response(JSON.stringify({
          task_id: taskId,
          status: 'succeeded',
          artifacts: [{ name: 'model.glb', content_type: 'model/gltf-binary', content_path: `/api/v1/media/3d/tasks/${taskId}/artifacts/model.glb` }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: `unexpected ${url}` }), { status: 404 });
    }) as typeof fetch;

    await gateway.configureProvider('opendesign', { apiKey: 'sk-test-opendesign', baseUrl: 'https://amr-mock.example.com', enabled: true });

    try {
      const listBefore = await api.call('openmotion_capability_discover', { action: 'list', modality: '3d', refresh: true });
      const capBefore = listBefore.capabilities.find((c: any) => c.id === '3d-asset');
      assert.equal(capBefore?.available, false);
      assert.equal(capBefore?.compatibleModelCount, 0);
      const modelsBefore = await api.call('openmotion_capability_discover', { action: 'models', modality: '3d', refresh: true });
      assert.equal(modelsBefore.setupRequired, true);
      await assert.rejects(
        api.call('openmotion_capability_run', { action: 'run', capabilityId: '3d-asset', dryRun: true, prompt: 'Low-poly mecha knight' }),
        /CAPABILITY_UNAVAILABLE/,
      );

      threeDEnabled = true;
      const listAfter = await api.call('openmotion_capability_discover', { action: 'list', modality: '3d', refresh: true });
      const capAfter = listAfter.capabilities.find((c: any) => c.id === '3d-asset');
      assert.equal(capAfter?.available, true);
      assert.equal(capAfter?.compatibleModelCount, 1);
      assert.equal(capAfter?.recommendedModel, 'opendesign:tripo-3.0');

      const modelsAfter = await api.call('openmotion_capability_discover', { action: 'models', modality: '3d', refresh: true });
      assert.equal(modelsAfter.setupRequired, false);
      assert.equal(modelsAfter.catalogs[0].models[0].modelId, 'tripo-3.0');
      assert.equal(modelsAfter.catalogs[0].models[0].capabilityId, '3d-asset');

      const refPng = await makePng(store.directory, 'hero-ref.png', 'navy');
      const importedRef = await api.call('openmotion_asset_manage', {
        action: 'import',
        requestId: 'import-3d-ref-1',
        sourcePath: refPng,
        name: 'Hero Concept',
      });

      // Explicit provider selection must be respected (account is not configured -> rejects cleanly)
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          capabilityId: '3d-asset',
          model: 'account:tripo-3.0',
          dryRun: true,
          prompt: 'Stylized knight hero',
        }),
        /CAPABILITY_UNAVAILABLE/,
      );

      const runResult = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-hero-1',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        prompt: 'Stylized knight hero',
        options: { operation: 'image_to_model', quality: 'prop-low', rigPreset: 'mixamo-idle' },
        references: [{ assetId: importedRef.asset.id, versionId: importedRef.asset.currentVersionId }],
        parameters: { slim: false, quad: true },
        name: 'Knight Hero GLB',
      });

      assert.equal(uploadPutCount, 1);
      assert.equal(submitted3dTasks.length, 3);
      assert.equal(submitted3dTasks[0].model, 'tripo-3.0');
      assert.equal(submitted3dTasks[0].operation, 'image_to_model');
      assert.deepEqual(submitted3dTasks[0].image_asset_ids, ['upload_img_01']);
      assert.equal(submitted3dTasks[0].parameters.face_limit, 5000);
      assert.equal('quad' in submitted3dTasks[0].parameters, false);
      assert.equal(submitted3dTasks[1].operation, 'rig');
      assert.equal(submitted3dTasks[1].parameters.model_version, 'v1.0-20240301');
      assert.equal(submitted3dTasks[1].parameters.original_model_task_id, 'tripo_image_to_model_1');
      assert.equal(submitted3dTasks[2].operation, 'retarget');
      assert.equal(submitted3dTasks[2].parameters.animation, 'preset:idle');
      assert.equal(submitted3dTasks[2].parameters.animate_in_place, true);
      assert.equal(submitted3dTasks[2].parameters.original_model_task_id, 'tripo_rig_2');

      assert.equal(runResult.asset.modality, '3d');
      assert.equal(runResult.version.mimeType, 'model/gltf-binary');
      assert.match(runResult.mediaUrl, /^\/motion-api\/assets\/[^/]+\/versions\/[^/]+\/file$/);
      assert.equal(runResult.result.triangles, 1);
      assert.equal(runResult.result.skins, 1);
      assert.deepEqual(runResult.result.animationNames, ['Idle']);

      const replayed = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-hero-1',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        prompt: 'Stylized knight hero',
        options: { operation: 'image_to_model', quality: 'prop-low', rigPreset: 'mixamo-idle' },
        references: [{ assetId: importedRef.asset.id, versionId: importedRef.asset.currentVersionId }],
        parameters: { slim: false, quad: true },
        name: 'Knight Hero GLB',
      });
      assert.equal(replayed.replayed, true);
      assert.equal(replayed.mediaUrl, runResult.mediaUrl);
      assert.equal(submitted3dTasks.length, 3);

      const listed3d = await api.call('openmotion_asset_manage', { action: 'list', modality: '3d' });
      assert.equal(listed3d.assets.length, 1);
      assert.equal(listed3d.assets[0].id, runResult.asset.id);

      const read3d = await api.call('openmotion_asset_manage', {
        action: 'read',
        assetId: runResult.asset.id,
        versionId: runResult.version.id,
      });
      assert.equal(read3d.modality, '3d');
      assert.ok(read3d.content.some((block: any) => block.type === 'text' && /"triangleCount":\s*1\b/.test(block.text)));
      assert.equal(runResult.result.rigTaskId, 'tripo_rig_2');
      assert.ok(Array.isArray(runResult.result.boneNames) && runResult.result.boneNames.length >= 1);

      // 2-step mixamo-only rig submits image_to_model -> rig without an extra retarget task, and returns rigTaskId for reuse.
      const beforeRigOnly = submitted3dTasks.length;
      const rigOnly = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-hero-rig-only',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        options: { operation: 'image_to_model', quality: 'hero-balanced', rigPreset: 'mixamo-only' },
        references: [{ assetId: importedRef.asset.id, versionId: importedRef.asset.currentVersionId }],
        parameters: { slim: false },
        name: 'Knight Rigged Skeleton',
      });
      assert.equal(submitted3dTasks.length - beforeRigOnly, 2);
      assert.equal(submitted3dTasks[beforeRigOnly].operation, 'image_to_model');
      assert.equal(submitted3dTasks[beforeRigOnly + 1].operation, 'rig');
      assert.equal(rigOnly.result.operation, 'rig');
      assert.ok(rigOnly.result.rigTaskId);

      // Reusing rigTaskId via operation="retarget" with multi-clip parameters.animations skips mesh & rig tasks.
      const beforeRetarget = submitted3dTasks.length;
      const retargeted = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-hero-retarget-multi',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        options: { operation: 'retarget' },
        parameters: {
          slim: false,
          original_model_task_id: rigOnly.result.rigTaskId,
          animations: ['preset:idle', 'preset:walk', 'preset:slash'],
        },
        name: 'Knight Retargeted Clips',
      });
      assert.equal(submitted3dTasks.length - beforeRetarget, 1);
      assert.equal(submitted3dTasks[beforeRetarget].operation, 'retarget');
      assert.equal(submitted3dTasks[beforeRetarget].parameters.original_model_task_id, rigOnly.result.rigTaskId);
      assert.deepEqual(submitted3dTasks[beforeRetarget].parameters.animations, ['preset:idle', 'preset:walk', 'preset:slash']);
      assert.deepEqual(retargeted.result.requestedAnimations, ['preset:idle', 'preset:walk', 'preset:slash']);
      assert.equal(retargeted.result.animations, 1);

      // Default operation="auto" with only parameters.original_model_task_id infers "rig" instead of paying for a fresh text_to_model mesh.
      const described3d = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: '3d-asset' });
      assert.equal(described3d.capability.input.controls[0]?.defaultValue, 'auto');
      const beforeAutoOriginal = submitted3dTasks.length;
      const autoRig = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-auto-reuse-task',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        parameters: {
          slim: false,
          original_model_task_id: rigOnly.result.baseTaskId,
        },
        name: 'Knight Auto Reused Rig',
      });
      assert.equal(submitted3dTasks.length - beforeAutoOriginal, 1);
      assert.equal(submitted3dTasks[beforeAutoOriginal].operation, 'rig');
      assert.equal(submitted3dTasks[beforeAutoOriginal].parameters.original_model_task_id, rigOnly.result.baseTaskId);
      assert.equal(autoRig.result.operation, 'rig');
      assert.equal(autoRig.result.animation, undefined);
      assert.equal(autoRig.result.requestedAnimations, undefined);

      // Combining operation="rig" with an animation rigPreset promotes to rig_retarget so provenance matches actual retarget execution.
      const beforeRigWithPreset = submitted3dTasks.length;
      const rigPromoted = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-rig-with-walk-preset',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        options: { operation: 'rig', rigPreset: 'mixamo-walk' },
        parameters: {
          slim: false,
          original_model_task_id: rigOnly.result.baseTaskId,
        },
        name: 'Knight Rig Walk Promoted',
      });
      assert.equal(submitted3dTasks.length - beforeRigWithPreset, 2);
      assert.equal(submitted3dTasks[beforeRigWithPreset].operation, 'rig');
      assert.equal(submitted3dTasks[beforeRigWithPreset + 1].operation, 'retarget');
      assert.equal(rigPromoted.result.operation, 'rig_retarget');
      assert.equal(rigPromoted.result.animation, 'preset:walk');

      // Multi-clip rigPreset ("mixamo-combat") packs 5 presets into one retarget step, and 1-step operation="retarget" supports multi-clip presets ("mixamo-locomotion") with animate_in_place=true.
      const beforeCombatPack = submitted3dTasks.length;
      const combatPack = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-rig-combat-pack',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        options: { operation: 'rig_retarget', rigPreset: 'mixamo-combat' },
        parameters: { slim: false, original_model_task_id: rigOnly.result.baseTaskId },
        name: 'Knight Combat Pack',
      });
      assert.equal(submitted3dTasks.length - beforeCombatPack, 2);
      assert.equal(submitted3dTasks[beforeCombatPack + 1].operation, 'retarget');
      assert.deepEqual(
        submitted3dTasks[beforeCombatPack + 1].parameters.animations,
        ['preset:idle', 'preset:run', 'preset:slash', 'preset:hurt', 'preset:fall'],
      );
      assert.equal(submitted3dTasks[beforeCombatPack + 1].parameters.animate_in_place, true);
      assert.deepEqual(
        combatPack.result.requestedAnimations,
        ['preset:idle', 'preset:run', 'preset:slash', 'preset:hurt', 'preset:fall'],
      );

      const beforeLocoRetarget = submitted3dTasks.length;
      const locoRetarget = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-retarget-locomotion-pack',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        options: { operation: 'retarget', rigPreset: 'mixamo-locomotion' },
        parameters: { slim: false, original_model_task_id: rigOnly.result.rigTaskId },
        name: 'Knight Locomotion Pack',
      });
      assert.equal(submitted3dTasks.length - beforeLocoRetarget, 1);
      assert.equal(submitted3dTasks[beforeLocoRetarget].operation, 'retarget');
      assert.deepEqual(
        submitted3dTasks[beforeLocoRetarget].parameters.animations,
        ['preset:idle', 'preset:walk', 'preset:run', 'preset:jump'],
      );
      assert.equal(submitted3dTasks[beforeLocoRetarget].parameters.animate_in_place, true);
      assert.deepEqual(
        locoRetarget.result.requestedAnimations,
        ['preset:idle', 'preset:walk', 'preset:run', 'preset:jump'],
      );

      // Explicit operation="rig_retarget" with default rigPreset="none" and no animation fails fast with 0 paid submissions.
      const beforeInvalidRigRetarget = submitted3dTasks.length;
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-rig-retarget-missing-anim',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          options: { operation: 'rig_retarget' },
          prompt: 'Knight without animation',
        }),
        /rig_retarget requires an animation/,
      );
      assert.equal(submitted3dTasks.length, beforeInvalidRigRetarget);

      // Corrupt checkpoint JSON must surface an error instead of silently restarting a paid 3D task.
      const corruptReqId = 'tripo-corrupt-checkpoint-1';
      const requestsDir = path.join(store.directory, 'assets', 'requests');
      await mkdir(requestsDir, { recursive: true });
      await writeFile(path.join(requestsDir, `spatial-3d-${assetHash(corruptReqId)}.json`), '{corrupt-json', 'utf8');
      const beforeCorrupt = submitted3dTasks.length;
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: corruptReqId,
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          prompt: 'Should refuse to re-bill on corrupt checkpoint',
        }),
        /checkpoint is unreadable/i,
      );
      assert.equal(submitted3dTasks.length, beforeCorrupt);

      // Reusing a failed requestId's checkpoint with different inputs must fail with REQUEST_ID_CONFLICT and 0 paid submissions.
      const mismatchReqId = 'tripo-checkpoint-input-mismatch-1';
      await writeFile(
        path.join(requestsDir, `spatial-3d-${assetHash(mismatchReqId)}.json`),
        JSON.stringify({ inputFingerprint: 'different-input-fingerprint', baseTaskId: 'tripo_prior_paid_task' }),
        'utf8',
      );
      const beforeMismatch = submitted3dTasks.length;
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: mismatchReqId,
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          prompt: 'Changed prompt reusing prior requestId',
        }),
        /REQUEST_ID_CONFLICT/,
      );
      assert.equal(submitted3dTasks.length, beforeMismatch);

      // Any OpenDesign audio model matching isSfxModel (by modelId or label) exposes duration_seconds, loop, and prompt_influence.
      const customSfxOpts = generationOptions({
        id: 'opendesign:custom-audio-v2',
        provider: 'opendesign',
        modelId: 'custom-audio-v2',
        label: 'Custom Foley SFX v2',
        modality: 'audio',
        mode: 'text-to-audio',
        source: 'discovered',
        enabled: true,
      });
      assert.deepEqual(
        customSfxOpts?.fields.map(field => field.key),
        ['duration_seconds', 'loop', 'prompt_influence'],
      );
    } finally {
      clearOpenDesign3dDiscoveryCache();
    }
  }, false));

test('3d-world capability gates honestly on AMR world_generations and follows World Labs Atlas v2 contract (atlasTextToImage PNG, validation guardrails, and GLB mesh selection)', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store, { budget3dCapUnits: 100 });
    const gateway = gatewayFor(store);
    const glbBytes = makeTinyGlb();
    const pngBytes = await readFile(await makePng(store.directory, 'atlas-frame.png', '0x3b82f6'));
    let worldEnabled = false;
    const worldPosts: any[] = [];

    gateway.options.pollMs = 10;
    gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) {
        assert.match(url, /include_audio=true/, 'world discovery must pass include_audio=true so AMR exposes world_generations');
        const models: any[] = [{ model: 'gpt-image-2.6-flare', kind: 'image' }];
        if (worldEnabled) {
          models.push({ model: 'worldlabs-atlas', kind: 'world_generations' });
        }
        return new Response(JSON.stringify({ models }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/media/uploads') && init?.method === 'POST') {
        return new Response(JSON.stringify({
          asset_id: 'world_upload_ref_1',
          upload_url: 'https://amr-mock.example.com/upload/world-ref-1',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === 'https://amr-mock.example.com/upload/world-ref-1' && init?.method === 'PUT') {
        return new Response(null, { status: 200 });
      }
      if (url.endsWith('/api/v1/media/uploads/world_upload_ref_1/commit') && init?.method === 'POST') {
        return new Response(JSON.stringify({ asset_id: 'world_upload_ref_1', status: 'ready' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/media/worlds/tasks') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        worldPosts.push(body);
        const taskId = body.operation === 'atlasTextToImage' || body.operation === 'images2PosedRGBD' || body.operation === 'atlasGenerate'
          ? 'world_task_t2i'
          : body.operation === 'posedImages2Splats'
            ? 'world_task_splats'
            : 'world_task_mesh';
        return new Response(JSON.stringify({ task_id: taskId, status: 'queued' }), { status: 202, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/v1/media/worlds/tasks/world_task_t2i/content')) {
        assert.match(url, /artifact=frames_0_image/);
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      if (url.endsWith('/api/v1/media/worlds/tasks/world_task_t2i')) {
        return new Response(JSON.stringify({
          task_id: 'world_task_t2i',
          status: 'succeeded',
          model: 'atlas-v2',
          artifacts: [
            { name: 'frames_0_image', asset_id: 'asset_frame_0', content_path: '/api/v1/media/worlds/tasks/world_task_t2i/content?artifact=frames_0_image' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/v1/media/worlds/tasks/world_task_mesh/content')) {
        assert.match(url, /artifact=colliderMesh/);
        return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (url.endsWith('/api/v1/media/worlds/tasks/world_task_mesh')) {
        return new Response(JSON.stringify({
          task_id: 'world_task_mesh',
          status: 'succeeded',
          artifacts: [
            { name: 'splats', format: 'spz', asset_id: 'a1', content_path: '/api/v1/media/worlds/tasks/world_task_mesh/content?artifact=splats' },
            { name: 'colliderMesh', format: 'glb', asset_id: 'a2', content_path: '/api/v1/media/worlds/tasks/world_task_mesh/content?artifact=colliderMesh' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/v1/media/worlds/tasks/world_task_splats/content')) {
        return new Response(Buffer.from('SPZ_RAW_DATA'), { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (url.endsWith('/api/v1/media/worlds/tasks/world_task_splats')) {
        return new Response(JSON.stringify({
          task_id: 'world_task_splats',
          status: 'succeeded',
          artifacts: [
            { name: 'splats', format: 'spz', asset_id: 'a3', content_path: '/api/v1/media/worlds/tasks/world_task_splats/content?artifact=splats' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: `unexpected ${url}` }), { status: 404 });
    }) as typeof fetch;

    await gateway.configureProvider('opendesign', { apiKey: 'sk-test-opendesign', baseUrl: 'https://amr-mock.example.com', enabled: true });

    try {
      const before = await api.call('openmotion_capability_discover', { action: 'list', modality: '3d', refresh: true });
      const capBefore = before.capabilities.find((c: any) => c.id === '3d-world');
      assert.equal(capBefore?.available, false);
      await assert.rejects(
        api.call('openmotion_capability_run', { action: 'run', capabilityId: '3d-world', dryRun: true, prompt: 'Floating sky temple courtyard' }),
        /CAPABILITY_UNAVAILABLE/,
      );

      worldEnabled = true;
      const after = await api.call('openmotion_capability_discover', { action: 'list', modality: '3d', refresh: true });
      const capAfter = after.capabilities.find((c: any) => c.id === '3d-world');
      assert.equal(capAfter?.available, true);
      assert.equal(capAfter?.recommendedModel, 'opendesign:worldlabs-atlas');

      const described = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: '3d-world' });
      assert.equal(described.capability.input.controls[0]?.key, 'operation');
      assert.equal(described.capability.input.controls[0]?.defaultValue, 'auto');

      const models3d = await api.call('openmotion_capability_discover', { action: 'models', modality: '3d', refresh: true });
      assert.equal(models3d.setupRequired, false);
      assert.equal(models3d.catalogs[0].models[0].modelId, 'worldlabs-atlas');
      assert.equal(models3d.catalogs[0].models[0].capabilityId, '3d-world');

      // 1) Guardrail: atlasGenerate without contextFrames/targetCameras fails fast locally with 0 submissions
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'world-atlas-invalid-gen',
          capabilityId: '3d-world',
          options: { operation: 'atlasGenerate' },
          prompt: 'Floating sky temple courtyard',
        }),
        /contextFrames.*targetCameras/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'world-atlas-invalid-rgbd',
          capabilityId: '3d-world',
          options: { operation: 'images2PosedRGBD' },
          prompt: 'Missing reference image',
        }),
        /requires at least 1 reference image/,
      );
      assert.equal(worldPosts.length, 0);

      // 2) Pure text default submits atlasTextToImage and imports the returned PNG frame cleanly
      const t2i = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'world-atlas-t2i-1',
        capabilityId: '3d-world',
        prompt: 'Floating sky temple courtyard',
        name: 'Sky Temple Concept Frame',
      });
      assert.equal(worldPosts.length, 1);
      assert.deepEqual(worldPosts[0], {
        model: 'worldlabs-atlas',
        operation: 'atlasTextToImage',
        prompt: 'Floating sky temple courtyard',
      });
      assert.equal(t2i.asset.modality, 'image');
      assert.equal(t2i.version.width, 32);
      assert.equal(t2i.version.height, 24);
      assert.equal(t2i.result.operation, 'atlasTextToImage');
      assert.equal(t2i.result.selectedArtifact, 'frames_0_image');
      assert.equal(t2i.result.artifactFormat, 'png');
      assert.equal(t2i.result.mimeType, 'image/png');
      assert.equal(t2i.result.artifacts.length, 1);
      assert.match(t2i.mediaUrl, /^\/motion-api\/assets\/[^/]+\/versions\/[^/]+\/file$/);

      // 3) Multi-artifact mesh operation (splats2Mesh) selects colliderMesh GLB and preserves splats descriptor
      const meshRes = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'world-atlas-mesh-1',
        capabilityId: '3d-world',
        options: { operation: 'splats2Mesh' },
        parameters: { splatAssetId: 'a1', slim: false },
        name: 'Sky Temple Mesh',
      });
      assert.equal(worldPosts.length, 2);
      assert.deepEqual(worldPosts[1], {
        model: 'worldlabs-atlas',
        operation: 'splats2Mesh',
        parameters: { splatAssetId: 'a1' },
      });
      assert.equal(meshRes.asset.modality, '3d');
      assert.equal(meshRes.result.selectedArtifact, 'colliderMesh');
      assert.equal(meshRes.result.artifactFormat, 'glb');
      assert.equal(meshRes.result.artifacts.length, 2);
      assert.equal(meshRes.result.artifacts[0].name, 'splats');
      assert.equal(meshRes.result.triangles, 1);

      // 4) Non-library .spz-only output surfaces clear guidance instead of raw binary GLB parse failure
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'world-atlas-splats-only',
          capabilityId: '3d-world',
          options: { operation: 'posedImages2Splats' },
          parameters: { posedFrames: [{ id: 'f0' }] },
        }),
        /splats2Mesh/,
      );

      // 5) Default operation="auto" stays reachable through openmotion_capability_run:
      //    (a) pinned reference image + empty prompt auto-infers images2PosedRGBD
      const refPngPath = await makePng(store.directory, 'world-ref-input.png', '0x10b981');
      const refAsset = await api.call('openmotion_asset_manage', {
        action: 'import',
        requestId: 'import-world-ref-1',
        sourcePath: refPngPath,
        name: 'World Input Ref',
      });
      const beforeAutoRgbd = worldPosts.length;
      const autoRgbd = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'world-atlas-auto-rgbd',
        capabilityId: '3d-world',
        references: [{ assetId: refAsset.asset.id, versionId: refAsset.asset.currentVersionId }],
        name: 'Auto Posed RGBD',
      });
      assert.equal(worldPosts.length - beforeAutoRgbd, 1);
      assert.equal(worldPosts[beforeAutoRgbd].operation, 'images2PosedRGBD');
      assert.deepEqual(worldPosts[beforeAutoRgbd].image_asset_ids, ['world_upload_ref_1']);
      assert.equal(autoRgbd.result.operation, 'images2PosedRGBD');

      //    (b) contextFrames + targetCameras alone auto-infers atlasGenerate (following OD Cloud API schema)
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'world-atlas-malformed-frames',
          capabilityId: '3d-world',
          parameters: {
            contextFrames: [{ frameId: 'f0' }],
            targetCameras: [{ pose: [0, 0, 1] }],
          },
        }),
        /imageAsset.*camera.*extrinsics.*intrinsics/i,
      );
      const beforeAutoGen = worldPosts.length;
      const autoGen = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'world-atlas-auto-gen',
        capabilityId: '3d-world',
        parameters: {
          contextFrames: [{
            imageAsset: { assetId: 'asset_frame_0' },
            depth: { depthAsset: { assetId: 'asset_depth_0' } },
            camera: {
              extrinsics: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
              intrinsics: { fx: 900, fy: 900, cx: 640, cy: 360, width: 1280, height: 720 },
            },
          }],
          targetCameras: [{
            extrinsics: { position: [0.5, 0, 0], quaternion: [0, 0, 0, 1] },
            intrinsics: { fx: 900, fy: 900, cx: 640, cy: 360, width: 1280, height: 720 },
          }],
          returnDepth: false,
        },
        name: 'Auto Atlas Generate',
      });
      assert.equal(worldPosts.length - beforeAutoGen, 1);
      assert.equal(worldPosts[beforeAutoGen].operation, 'atlasGenerate');
      assert.equal(autoGen.result.operation, 'atlasGenerate');
    } finally {
      clearOpenDesign3dDiscoveryCache();
    }
  }, false));

test('3d-asset production AMR submissions send canonical UUID X-OpenMotion-Job-Id and matching Idempotency-Key', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store);
    const gateway = gatewayFor(store);
    const glbBytes = makeTinyGlb();
    const seenHeaders: Array<{ sourceProduct: string | null; jobId: string | null; idempotencyKey: string | null }> = [];
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

    gateway.options.pollMs = 10;
    gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) {
        return new Response(JSON.stringify({
          models: [{ model: 'tripo-3.0', kind: '3d_generations' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/media/3d/tasks') && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        seenHeaders.push({
          sourceProduct: headers.get('X-Source-Product'),
          jobId: headers.get('X-OpenMotion-Job-Id'),
          idempotencyKey: headers.get('Idempotency-Key'),
        });
        return new Response(JSON.stringify({ task_id: 'tripo_prod_01', status: 'queued' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/artifacts/model.glb')) {
        return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
      }
      if (url.endsWith('/api/v1/media/3d/tasks/tripo_prod_01')) {
        return new Response(JSON.stringify({
          task_id: 'tripo_prod_01',
          status: 'succeeded',
          artifacts: [{ name: 'model.glb', content_type: 'model/gltf-binary', content_path: '/api/v1/media/3d/tasks/tripo_prod_01/artifacts/model.glb' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: `unexpected ${url}` }), { status: 404 });
    }) as typeof fetch;

    await gateway.configureProvider('opendesign', {
      apiKey: 'sk-test-opendesign',
      baseUrl: 'https://amr-api.open-design.ai',
      enabled: true,
    });

    try {
      const res = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'courtyard_hero_3d_req_1',
        capabilityId: '3d-asset',
        prompt: 'Wuxia swordsman in dark indigo robes',
        parameters: { slim: false },
        name: 'Wuxia Swordsman',
      });
      assert.equal(res.asset.modality, '3d');
      assert.equal(seenHeaders.length, 1);
      assert.equal(seenHeaders[0].sourceProduct, 'openmotion');
      assert.ok(seenHeaders[0].jobId && uuidPattern.test(seenHeaders[0].jobId), `expected UUID X-OpenMotion-Job-Id, got ${seenHeaders[0].jobId}`);
      assert.equal(seenHeaders[0].idempotencyKey, seenHeaders[0].jobId);
    } finally {
      clearOpenDesign3dDiscoveryCache();
    }
  }, false));

test('capabilityRun resolves bare modelId without provider prefix against compatible models', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    const wavBytes = makeTinyWav();
    gateway.options.pollMs = 10;
    gateway.options.download = async () => wavBytes;
    gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) {
        return new Response(JSON.stringify({
          models: [{ model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/api/v1/media/audio/sound-effects') && init?.method === 'POST') {
        return new Response(JSON.stringify({ task_id: 'sfx_bare_01', status: 'queued' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/media/audio/tasks/sfx_bare_01')) {
        return new Response(JSON.stringify({
          task_id: 'sfx_bare_01',
          status: 'succeeded',
          assets: [{ url: 'https://cdn.example.invalid/whoosh.wav' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: `unexpected ${url}` }), { status: 404 });
    }) as typeof fetch;

    await gateway.configureProvider('opendesign', { apiKey: 'sk-test-opendesign', baseUrl: 'https://amr-mock.example.com', enabled: true });
    await gateway.listModels({ provider: 'opendesign', refresh: true });

    const submitted = await api.call('openmotion_capability_run', {
      action: 'run',
      requestId: 'sfx-bare-model-1',
      capabilityId: 'sound-effects',
      model: 'elevenlabs-sound-v3',
      prompt: 'Heavy bronze gong impact',
      parameters: { duration_seconds: 2 },
    });
    assert.equal(submitted.selectedModel, 'opendesign:elevenlabs-sound-v3');
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    const jobState = await api.call('openmotion_job_manage', { action: 'status', jobId: submitted.job.id });
    assert.equal(jobState.job.state, 'completed');
  }, false));

test('capabilityDiscover skips spatial probes for non-3D modalities and shares one catalogue fetch for unfiltered discovery', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store);
    const gateway = gatewayFor(store);
    let modelListRequests = 0;

    gateway.options.fetcher = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) {
        modelListRequests += 1;
        return new Response(JSON.stringify({
          models: [
            { model: 'tripo-3.0', kind: '3d_generations' },
            { model: 'worldlabs-atlas', kind: 'world_generations' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: `unexpected ${url}` }), { status: 404 });
    }) as typeof fetch;

    await gateway.configureProvider('opendesign', { apiKey: 'sk-test-opendesign', baseUrl: 'https://amr-mock.example.com', enabled: true });

    try {
      modelListRequests = 0;
      await api.call('openmotion_capability_discover', { action: 'list', modality: 'image' });
      await api.call('openmotion_capability_discover', { action: 'list', modality: 'audio' });
      await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'sound-effects' });
      assert.equal(modelListRequests, 0, 'non-3D capability discovery must not probe 3D/world catalogues');

      // Unfiltered list shares one spatial catalogue fetch across 3d-asset and 3d-world.
      const unfiltered = await api.call('openmotion_capability_discover', { action: 'list', refresh: true });
      assert.equal(modelListRequests, 1);
      assert.equal(unfiltered.capabilities.find((c: any) => c.id === '3d-asset')?.available, true);
      assert.equal(unfiltered.capabilities.find((c: any) => c.id === '3d-world')?.available, true);
    } finally {
      clearOpenDesign3dDiscoveryCache();
    }
  }, false));

test('3d-asset rejects non-image references locally before calling AMR upload endpoints', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store);
    const gateway = gatewayFor(store);
    let uploadRequests = 0;

    gateway.options.fetcher = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) {
        return new Response(JSON.stringify({
          models: [{ model: 'tripo-3.0', kind: '3d_generations' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/v1/media/uploads') || url.includes('/api/v1/media/3d/tasks')) {
        uploadRequests += 1;
      }
      return new Response(JSON.stringify({ error: `unexpected ${url}` }), { status: 404 });
    }) as typeof fetch;

    await gateway.configureProvider('opendesign', { apiKey: 'sk-test-opendesign', baseUrl: 'https://amr-mock.example.com', enabled: true });

    const wavFile = path.join(store.directory, 'not-an-image.wav');
    await writeFile(wavFile, makeTinyWav());
    const wavAsset = await api.call('openmotion_asset_manage', {
      action: 'import',
      requestId: 'import-wav-for-3d-guard',
      sourcePath: wavFile,
      name: 'Not An Image',
    });

    try {
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-reject-non-image-ref',
          capabilityId: '3d-asset',
          references: [{ assetId: wavAsset.asset.id, versionId: wavAsset.asset.currentVersionId }],
        }),
        /PNG, JPEG, or WebP image/,
      );
      assert.equal(uploadRequests, 0, 'non-image 3D reference must fail before calling /uploads or /3d/tasks');
    } finally {
      clearOpenDesign3dDiscoveryCache();
    }
  }, false));

test('direct account sound-effects discovers via control-key probe, enforces 450-char cap, and completes /audio/sound-effects jobs', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    const wavBytes = makeTinyWav();
    const sfxPosts: any[] = [];
    const accountFetch = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${productionApi}/api/v1/billing/summary`) {
        return Response.json({ membershipTier: 'plus', balanceUsd: '10.00', totalAvailableCreditsUsd: '10.00' });
      }
      if (url === `${productionApi}/api/v1/media/models?include_audio=true`) {
        assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer acct-sfx-control');
        return Response.json({
          models: [{ model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects' }],
        });
      }
      if (url === `${productionApi}/api/v1/media/audio/sound-effects` && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        sfxPosts.push(body);
        const taskId = sfxPosts.length === 1 ? 'acct_sfx_task_1' : 'acct_sfx_task_nosize';
        return Response.json({ task_id: taskId, status: 'queued' });
      }
      if (url === `${productionApi}/api/v1/media/audio/tasks/acct_sfx_task_1`) {
        return Response.json({
          task_id: 'acct_sfx_task_1',
          model: 'elevenlabs-sound-v3',
          status: 'succeeded',
          assets: [{ asset_id: 'acct_sfx_asset_1', size_bytes: wavBytes.length, mime_type: 'audio/wav', url: 'https://cdn.example.invalid/acct-gong.wav' }],
        });
      }
      if (url === `${productionApi}/api/v1/media/audio/tasks/acct_sfx_task_nosize`) {
        return Response.json({
          task_id: 'acct_sfx_task_nosize',
          model: 'elevenlabs-sound-v3',
          status: 'succeeded',
          assets: [{ asset_id: 'acct_sfx_asset_nosize', mime_type: 'audio/wav', url: 'https://cdn.example.invalid/acct-rain.wav' }],
        });
      }
      return new Response(JSON.stringify({ error: `unexpected ${url}` }), { status: 404 });
    }) as typeof fetch;

    const account = gateway.account = new OpenDesignAccount(store.directory, {
      pollMs: 10,
      fetcher: accountFetch,
      download: async () => new Response(wavBytes, {
        status: 200,
        headers: { etag: '"acct-sfx-1"', 'content-type': 'audio/wav', 'content-length': String(wavBytes.length) },
      }),
      run: async args => {
        if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [] });
        // Simulate an older CLI release that omits audio_sound_effects from `media models --json`.
        if (args[0] === 'media') return JSON.stringify({ models: [{ model: 'gpt-image-2.6-flare', kind: 'image' }] });
        return '{}';
      },
    });
    gateway.options.pollMs = 10;

    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'acct-sfx-session' }));
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
      profiles: {
        prod: {
          apiUrl: productionApi,
          user: { id: 'acct-sfx-user' },
          controlKey: 'acct-sfx-control',
          controlKeyId: 'acct-sfx-key-id',
          runtimeKey: 'acct-sfx-runtime',
        },
      },
    }));

    try {
      const models = await account.models(true);
      assert.ok(models.some(m => m.id === 'account:elevenlabs-sound-v3' && m.kind === 'audio' && m.mode === 'text-to-audio'));

      // >450-char prompt must reject pre-queue with OPTIONS_INVALID before creating or submitting any account SFX job.
      await assert.rejects(
        () => api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'acct-sfx-too-long',
          capabilityId: 'sound-effects',
          model: 'account:elevenlabs-sound-v3',
          prompt: 'x'.repeat(451),
        }),
        /450/,
      );
      assert.equal(sfxPosts.length, 0);

      // Valid prompt posts expected payload, polls /audio/tasks/{id}, and completes cleanly.
      const submitted = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'acct-sfx-ok-1',
        capabilityId: 'sound-effects',
        model: 'account:elevenlabs-sound-v3',
        prompt: 'Rain hitting temple bronze bell',
        parameters: { duration_seconds: 3, loop: true, prompt_influence: 0.4 },
      });
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(task => task.done));
      const completedState = await api.call('openmotion_job_manage', { action: 'status', jobId: submitted.job.id });
      assert.equal(completedState.job.state, 'completed', completedState.job.error);
      assert.equal(sfxPosts.length, 1);
      assert.deepEqual(sfxPosts[0], {
        model: 'elevenlabs-sound-v3',
        parameters: { duration_seconds: 3, loop: true, prompt_influence: 0.4, text: 'Rain hitting temple bronze bell' },
      });

      // Fallback streaming download when AMR omits assets[0].size_bytes completes cleanly and enforces a streaming cap.
      const noSizeSubmitted = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'acct-sfx-ok-nosize',
        capabilityId: 'sound-effects',
        model: 'account:elevenlabs-sound-v3',
        prompt: 'Soft rain on temple roof tiles',
      });
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(task => task.done));
      const noSizeState = await api.call('openmotion_job_manage', { action: 'status', jobId: noSizeSubmitted.job.id });
      assert.equal(noSizeState.job.state, 'completed', noSizeState.job.error);

      let chunksPulled = 0;
      let streamCancelled = false;
      const endless = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksPulled += 1;
          controller.enqueue(new Uint8Array(64));
        },
        cancel() {
          streamCancelled = true;
        },
      });
      await assert.rejects(
        () => readCappedBytes(new Response(endless, { status: 200 }), 128),
        /exceeds/i,
      );
      assert.equal(streamCancelled, true);
      assert.ok(chunksPulled <= 4, `expected early stream abort, pulled ${chunksPulled} chunks`);
    } finally {
      account.close();
      await gateway.close();
    }
  }, false));

test('3d-asset aligns with OpenDesign Cloud API + Tripo v3 contract: preset normalization, mutual exclusion, v3 rig defaults, seeds, and extended ops', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    assert.equal(normalizeTripoAnimation('idle'), 'preset:idle');
    assert.equal(normalizeTripoAnimation('mixamo-slash'), 'preset:slash');
    assert.equal(normalizeTripoAnimation('preset:run'), 'preset:run');
    assert.equal(normalizeTripoAnimation('quadruped:walk'), 'preset:quadruped:walk');
    assert.throws(() => normalizeTripoAnimation('custom_unrecognized_flip'), /preset:\*/);

    const api = service(store, { budget3dCapUnits: 100 });
    const gateway = gatewayFor(store);
    const glbBytes = makeTinyGlb();
    const submitted: any[] = [];
    const downloadedArtifacts: string[] = [];

    gateway.options.pollMs = 10;
    gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) {
        return Response.json({ models: [{ model: 'tripo-3.0', kind: '3d_generations', capabilities: {} }] });
      }
      if (url.endsWith('/api/v1/media/3d/tasks') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        submitted.push(body);
        return Response.json({ task_id: `tripo_${submitted.length}`, status: 'queued' }, { status: 202 });
      }
      if (url.includes('/api/v1/media/3d/tasks/') && url.includes('/content')) {
        downloadedArtifacts.push(url);
        return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
      }
      if (url.includes('/api/v1/media/3d/tasks/tripo_')) {
        const id = url.split('/').pop()!;
        return Response.json({
          task_id: id,
          status: 'succeeded',
          artifacts: [
            { name: 'base_model', format: 'glb', content_path: `/api/v1/media/3d/tasks/${id}/content?artifact=base_model` },
            { name: 'pbr_model', format: 'glb', content_path: `/api/v1/media/3d/tasks/${id}/content?artifact=pbr_model` },
          ],
        });
      }
      return Response.json({ error: `unexpected ${url}` }, { status: 404 });
    }) as typeof fetch;

    await gateway.configureProvider('opendesign', { apiKey: 'sk-test-opendesign', baseUrl: 'https://amr-mock.example.com', enabled: true });

    try {
      // 1) Bare short names ["idle","run","slash"] normalize to preset:* AND omit conflicting `animation` even when rigPreset is set.
      await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-retarget-bare-names',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        options: { operation: 'retarget', rigPreset: 'mixamo-idle' },
        parameters: {
          slim: false,
          original_model_task_id: 'rig_task_prior',
          animations: ['idle', 'run', 'slash'],
        },
      });
      assert.equal(submitted.length, 1);
      assert.deepEqual(submitted[0].parameters.animations, ['preset:idle', 'preset:run', 'preset:slash']);
      assert.equal('animation' in submitted[0].parameters, false);
      assert.match(downloadedArtifacts[0], /artifact=pbr_model/);

      // 2) Missing animation or invalid animation on retarget fails fast locally with 0 submissions.
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-retarget-no-anim',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          options: { operation: 'retarget' },
          parameters: { original_model_task_id: 'rig_task_prior' },
        }),
        /requires an animation/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-retarget-bad-anim',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          options: { operation: 'retarget' },
          parameters: { original_model_task_id: 'rig_task_prior', animations: ['somersault_xyz'] },
        }),
        /preset:\*/,
      );
      assert.equal(submitted.length, 1);

      // 3) Quadruped rig auto-selects Tripo v3 model_version; mesh forwards model_seed & texture_seed;
      //    OD-documented GLB ops are discoverable and accepted via options.operation, while non-GLB ops fail fast with 0 submissions.
      const described3d = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: '3d-asset' });
      const opChoices = described3d.capability.input.controls
        .find((c: any) => c.key === 'operation')
        ?.choices.map((c: any) => c.value);
      for (const expectedOp of ['multiview_to_model', 'decimate', 'texture', 'convert', 'segment', 'smartsegment', 'complete', 'uv', 'edit']) {
        assert.ok(opChoices?.includes(expectedOp), `expected 3d-asset discovery to expose operation=${expectedOp}`);
      }

      await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-quadruped-seeds',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        prompt: 'Armored battle wolf',
        options: { operation: 'rig' },
        parameters: { slim: false, rig_type: 'quadruped', model_seed: 123, texture_seed: 456 },
      });
      assert.equal(submitted[1].parameters.model_seed, 123);
      assert.equal(submitted[1].parameters.texture_seed, 456);
      assert.equal(submitted[2].operation, 'rig');
      assert.equal(submitted[2].parameters.rig_type, 'quadruped');
      assert.equal(submitted[2].parameters.model_version, 'v3.0-20260909');

      await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-segment-op',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        options: { operation: 'segment' },
        parameters: { slim: false, original_model_task_id: 'tripo_2' },
      });
      assert.equal(submitted[3].operation, 'segment');

      const submittedBeforeRejects = submitted.length;
      for (const nonGlbOp of ['image_to_splat', 'text_to_image', 'rig-check', '/v3/custom']) {
        await assert.rejects(
          api.call('openmotion_capability_run', {
            action: 'run',
            requestId: `tripo-reject-${nonGlbOp.replace(/[^a-z0-9]/gi, '_')}`,
            capabilityId: '3d-asset',
            model: 'opendesign:tripo-3.0',
            parameters: { operation: nonGlbOp, original_model_task_id: 'tripo_2' },
          }),
          /Unsupported 3d-asset operation/,
        );
      }
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-reject-non-glb-format',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          options: { operation: 'convert' },
          parameters: { original_model_task_id: 'tripo_2', out_format: 'fbx' },
        }),
        /GLB outputs/i,
      );

      // 4) Per-operation reference count guards prevent silently dropping pinned images after maxReferences was raised to 4.
      const refA = await api.call('openmotion_asset_manage', {
        action: 'import',
        requestId: 'tripo-ref-guard-a',
        sourcePath: await makePng(store.directory, 'tripo-ref-a.png', '0x2563eb'),
        name: 'Tripo Ref A',
      });
      const refB = await api.call('openmotion_asset_manage', {
        action: 'import',
        requestId: 'tripo-ref-guard-b',
        sourcePath: await makePng(store.directory, 'tripo-ref-b.png', '0xdc2626'),
        name: 'Tripo Ref B',
      });
      const twoRefs = [
        { assetId: refA.asset.id, versionId: refA.asset.currentVersionId },
        { assetId: refB.asset.id, versionId: refB.asset.currentVersionId },
      ];
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-reject-t2m-multi-ref',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          options: { operation: 'text_to_model' },
          prompt: 'Armored battle wolf',
          references: twoRefs,
        }),
        /text_to_model does not accept reference images/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-reject-rig-multi-ref',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          options: { operation: 'rig' },
          prompt: 'Armored battle wolf',
          references: twoRefs,
        }),
        /accepts at most 1 reference image/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-reject-chain-ref',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          options: { operation: 'segment' },
          parameters: { original_model_task_id: 'tripo_2' },
          references: [twoRefs[0]],
        }),
        /does not accept reference images/,
      );
      assert.equal(submitted.length, submittedBeforeRejects, 'non-GLB operations, formats, and mismatched reference counts must fail fast before submitting paid tasks');
    } finally {
      await gateway.close();
    }
  }));

test('capability discovery and execution unlock live AMR-entitled account models on Go while keeping un-entitled capabilities gated', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];

    const accountFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url === `${productionApi}/api/v1/workspaces`) return Response.json({ items: [] });
      if (url === `${productionApi}/api/v1/billing/summary`) {
        return Response.json({ membershipTier: 'go', balanceUsd: '0.00' });
      }
      if (url === `${productionApi}/api/v1/media/models?include_audio=true`) {
        return Response.json({
          models: [{
            model: 'magi-2',
            kind: 'video',
            enabled: true,
            capabilities: { max_input_images: 1, ratios: { values: ['16:9', '9:16', '1:1', 'adaptive'], default: '16:9' } },
          }],
        });
      }
      return new Response(`unexpected ${url}`, { status: 404 });
    }) as typeof fetch;

    const account = gateway.account = new OpenDesignAccount(store.directory, {
      fetcher: accountFetch,
      run: async args => {
        if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [{ id: 'language-one' }] });
        return '{}';
      },
    });

    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'acct-go-session' }));
    await writeFile(path.join(account.root, 'models.json'), '[]');
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
      profiles: {
        prod: {
          apiUrl: productionApi,
          user: { id: 'acct-go-user' },
          controlKey: 'acct-go-control',
          controlKeyId: 'acct-go-key-id',
          runtimeKey: 'acct-go-runtime',
        },
      },
    }));

    try {
      await gateway.status(false, { refreshAccount: true });

      const listed = await api.call('openmotion_capability_discover', { action: 'list' });
      const t2v = listed.capabilities.find((c: any) => c.id === 'text-to-video');
      const i2v = listed.capabilities.find((c: any) => c.id === 'image-to-video');
      const t2i = listed.capabilities.find((c: any) => c.id === 'text-to-image');
      const music = listed.capabilities.find((c: any) => c.id === 'music');
      assert.equal(t2v?.available, true);
      assert.equal(t2v?.recommendedModel, 'account:magi-2');
      assert.equal(i2v?.available, true);
      assert.equal(i2v?.recommendedModel, 'account:magi-2');
      assert.equal(t2i?.available, false);
      assert.equal(t2i?.compatibleModelCount, 0);
      assert.equal(music?.available, false);
      assert.equal(music?.compatibleModelCount, 0);

      const described = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'text-to-video' });
      assert.deepEqual(described.capability.compatibleModels.map((m: any) => m.id), ['account:magi-2']);

      const videoDryRun = await api.call('openmotion_capability_run', {
        action: 'run',
        capabilityId: 'text-to-video',
        prompt: 'Sunset over neon harbor',
        dryRun: true,
      });
      assert.equal(videoDryRun.dryRun, true);
      assert.equal(videoDryRun.selectedModel, 'account:magi-2');

      const rawDryRun = await api.call('openmotion_capability_run', {
        action: 'run',
        modality: 'video',
        model: 'account:magi-2',
        prompt: 'Sunset over neon harbor',
        dryRun: true,
      });
      assert.equal(rawDryRun.dryRun, true);
      assert.equal(rawDryRun.selectedModel, 'account:magi-2');

      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          capabilityId: 'text-to-image',
          prompt: 'Porcelain cup',
          dryRun: true,
        }),
        /CAPABILITY_UNAVAILABLE/,
      );
    } finally {
      await gateway.close();
    }
  }));

test('cloudSpatialCatalog excludes disabled 3D and world models', async () => {
  const fetcher = (async () => Response.json({
    models: [
      { model: 'tripo-3.0', kind: '3d_generations', enabled: false },
      { model: 'tripo-3.1', kind: '3d_generations', enabled: true },
      { model: 'worldlabs-atlas', kind: 'world_generations', enabled: false },
      { model: 'worldlabs-atlas-pro', kind: 'world_generations' },
    ],
  })) as typeof fetch;

  const catalog = await cloudSpatialCatalog(productionApi, 'test-token', fetcher);
  assert.deepEqual(catalog.models3d.map(m => m.modelId), ['tripo-3.1']);
  assert.deepEqual(catalog.modelsWorld.map(m => m.modelId), ['worldlabs-atlas-pro']);
});

test('spatial discovery cache is scoped to active credentials and drops stale results on account switch or sign-out', () => fixture(async store => {
  clearOpenDesign3dDiscoveryCache();
  const seenAuthHeaders: string[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    seenAuthHeaders.push(auth);
    if (url.endsWith('/api/v1/billing/summary')) {
      return Response.json({ membershipTier: auth.includes('key-a') ? 'pro' : 'free', balanceUsd: '10.00' });
    }
    if (url.includes('/api/v1/media/models')) {
      if (auth === 'Bearer key-a') {
        return Response.json({
          models: [
            { model: 'tripo-3.0', kind: '3d_generations', enabled: true },
            { model: 'worldlabs-atlas', kind: 'world_generations', enabled: true },
          ],
        });
      }
      return Response.json({ models: [] });
    }
    return new Response(`unexpected ${url}`, { status: 404 });
  }) as typeof fetch;

  const gateway = gatewayFor(store);
  gateway.options.fetcher = fetcher;
  const account = gateway.account = new OpenDesignAccount(store.directory, {
    fetcher,
    run: async args => {
      if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [{ id: 'language-one' }] });
      return '{}';
    },
  });

  await mkdir(account.home, { recursive: true });
  const writeAccountProfile = async (sessionId: string, controlKey: string, keyId: string) => {
    await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: sessionId }));
    await writeFile(path.join(account.root, 'models.json'), '[]');
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
      profiles: {
        prod: {
          apiUrl: productionApi,
          user: { id: `${sessionId}-user` },
          controlKey,
          controlKeyId: keyId,
          runtimeKey: `${controlKey}-runtime`,
        },
      },
    }));
  };

  try {
    let statusCalls = 0;
    const origStatus = gateway.status.bind(gateway);
    gateway.status = (async (...args: Parameters<typeof gateway.status>) => {
      statusCalls += 1;
      return origStatus(...args);
    }) as typeof gateway.status;

    await writeAccountProfile('session-a', 'key-a', 'key-id-a');
    const first = await discoverOpenDesignSpatial(store, false);
    assert.equal(first.live3d.available, true);
    assert.equal(first.liveWorld.available, true);

    // Cache hit must not re-run aggregate gateway.status() or re-fetch /api/v1/media/models.
    const statusCallsAfterFirst = statusCalls;
    const authCountAfterFirst = seenAuthHeaders.length;
    const cachedHit = await discoverOpenDesignSpatial(store, false);
    assert.equal(cachedHit.live3d.available, true);
    assert.equal(cachedHit.liveWorld.available, true);
    assert.equal(statusCalls, statusCallsAfterFirst);
    assert.equal(seenAuthHeaders.length, authCountAfterFirst);

    // Switch to account B without clearing the discovery cache; must not reuse account A's 60s cache
    // and must evict account A's cached endpoint/key from the map.
    await writeAccountProfile('session-b', 'key-b', 'key-id-b');
    const switched = await discoverOpenDesignSpatial(store, false);
    assert.equal(switched.live3d.available, false);
    assert.equal(switched.liveWorld.available, false);

    // Switching back to account A must re-probe rather than hitting a retained entry for account A.
    const authCountBeforeReturn = seenAuthHeaders.length;
    await writeAccountProfile('session-a', 'key-a', 'key-id-a');
    const returned = await discoverOpenDesignSpatial(store, false);
    assert.equal(returned.live3d.available, true);
    assert.ok(seenAuthHeaders.slice(authCountBeforeReturn).includes('Bearer key-a'));

    // Sign out without clearing the discovery cache; must immediately report unavailable.
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: {} }));
    const signedOut = await discoverOpenDesign3d(store, false);
    assert.equal(signedOut.available, false);
    assert.ok(seenAuthHeaders.includes('Bearer key-a'));
    assert.ok(seenAuthHeaders.includes('Bearer key-b'));
  } finally {
    clearOpenDesign3dDiscoveryCache();
    await gateway.close();
  }
}));

test('capabilityRun native-audio omits generate_audio on always-on audio models and dryRun enforces media request guards', () => fixture(async store => {
  const gateway = gatewayFor(store);
  gateway.options.fetcher = (async (input: any) => {
    const url = String(input);
    if (url.endsWith('/api/v1/media/models?include_audio=true')) {
      return Response.json({
        models: [
          {
            model: 'wan-2.7', kind: 'video',
            capabilities: { durations: { values: [5, 2, 15], default: 5 }, resolutions: { values: ['720p', '1080p'], default: '720p' }, ratios: { values: ['16:9', '9:16'], default: '16:9' } },
          },
          {
            model: 'doubao-seedance-2-5-260628', kind: 'video',
            capabilities: { durations: { values: [5, 4, 10], default: 5 }, resolutions: { values: ['720p', '1080p'], default: '720p' }, ratios: { values: ['16:9', '9:16'], default: '16:9' } },
          },
          { model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects', capabilities: {} },
          { model: 'elevenlabs-music-v2', kind: 'audio_music', capabilities: {} },
        ],
      });
    }
    throw new Error(`unexpected HTTP call: ${url}`);
  }) as typeof fetch;
  try {
    await gateway.configureProvider('opendesign', { apiKey: 'fixture-key', baseUrl: 'https://cloud.example' });
    await gateway.listModels({ provider: 'opendesign', refresh: true });

    // native-audio on always-on wan-2.7 must NOT inject undeclared generate_audio=true.
    const wanDry = await capabilityRun(store, {
      action: 'run',
      capabilityId: 'native-audio',
      model: 'opendesign:wan-2.7',
      prompt: 'Rain on rooftop',
      dryRun: true,
    }) as any;
    assert.equal(wanDry.effectiveParameters.generate_audio, undefined);

    // native-audio on toggleable Seedance 2.5 still sets generate_audio=true.
    const seedanceDry = await capabilityRun(store, {
      action: 'run',
      capabilityId: 'native-audio',
      model: 'opendesign:doubao-seedance-2-5-260628',
      prompt: 'Rain on rooftop',
      dryRun: true,
    }) as any;
    assert.equal(seedanceDry.effectiveParameters.generate_audio, true);

    // dryRun must reject request-level guards identically to real submit (SFX >450 chars, wrong duration keys, music voice, video aspect_ratio).
    await assert.rejects(
      capabilityRun(store, {
        action: 'run',
        capabilityId: 'sound-effects',
        model: 'opendesign:elevenlabs-sound-v3',
        prompt: 'a'.repeat(451),
        dryRun: true,
      }),
      /at most 450 characters/,
    );
    await assert.rejects(
      capabilityRun(store, {
        action: 'run',
        capabilityId: 'sound-effects',
        model: 'opendesign:elevenlabs-sound-v3',
        prompt: 'Laser pew',
        parameters: { duration: 2 },
        dryRun: true,
      }),
      /uses parameters\.duration_seconds/,
    );
    await assert.rejects(
      capabilityRun(store, {
        action: 'run',
        capabilityId: 'music',
        model: 'opendesign:elevenlabs-music-v2',
        prompt: 'Synth loop',
        parameters: { voice: 'narrator' },
        dryRun: true,
      }),
      /voice is only supported for speech models/,
    );
    await assert.rejects(
      capabilityRun(store, {
        action: 'run',
        modality: 'video',
        model: 'opendesign:wan-2.7',
        prompt: 'Ocean waves',
        parameters: { aspect_ratio: '16:9' },
        dryRun: true,
      }),
      /use parameters\.ratio \(not aspect_ratio\)/,
    );
  } finally {
    await gateway.close();
  }
}));

test('gateway default model ranking (Plan A) prioritizes speed/stability/cost over lexicographical sort while preserving user Settings defaults and preset recommendations', () => fixture(async store => {
  const api = service(store);
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];
  const fullCatalog = [
    { model: 'gpt-image-2', kind: 'image', llm_description: 'Legacy general image generation.', recommended_capabilities: ['text_to_image', 'image_editing'], capabilities: { edits: true, max_input_images: 5 } },
    { model: 'gpt-image-2.6-flare', kind: 'image', llm_description: 'Fast, cost-effective image generation and editing supporting up to 16 reference images.', recommended_capabilities: ['text_to_image', 'image_editing', 'multi_reference', 'fast'], capabilities: { edits: true, max_input_images: 16 } },
    { model: 'gpt-image-2.6-sunburst', kind: 'image', llm_description: 'High-fidelity image generation and editing supporting up to 16 reference images.', recommended_capabilities: ['text_to_image', 'image_editing', 'multi_reference', 'high_quality'], capabilities: { edits: true, max_input_images: 16 } },
    { model: 'nano-banana-2', kind: 'image', llm_description: 'High-detail image generation and editing.', recommended_capabilities: ['text_to_image', 'image_editing', 'high_quality'], capabilities: { edits: true, max_input_images: 5 } },
    { model: 'nano-banana-2-lite', kind: 'image', llm_description: 'Fast, lower-cost 1K image generation and editing.', recommended_capabilities: ['text_to_image', 'image_editing', 'fast', 'budget'], capabilities: { edits: true, max_input_images: 5 } },
    { model: 'seedream-5.0', kind: 'image', llm_description: 'Balanced 2K image generation and editing.', recommended_capabilities: ['text_to_image', 'image_editing', 'balanced'], capabilities: { edits: true, max_input_images: 5 } },
    { model: 'seedream-5.0-flash', kind: 'image', llm_description: 'Ultra-fast, low-cost image generation and editing (up to 10 reference images).', recommended_capabilities: ['text_to_image', 'image_editing', 'fast', 'budget'], capabilities: { edits: true, max_input_images: 10 } },
    { model: 'seedream-5.0-pro', kind: 'image', llm_description: 'Premium 1K/2K image generation for higher visual fidelity.', recommended_capabilities: ['text_to_image', 'image_editing', 'high_quality'], capabilities: { edits: true, max_input_images: 5 } },
    { model: 'seedream-5.5', kind: 'image', llm_description: 'Latest-generation low-cost 1K/2K image generation, up to 1 reference image.', recommended_capabilities: ['text_to_image', 'image_editing', 'budget'], capabilities: { edits: true, max_input_images: 1 } },
    { model: 'seedream-6.0-future', kind: 'image', llm_description: 'Next-gen 4K studio image synthesis with ultra-sharp typography.', recommended_capabilities: ['text_to_image', 'image_editing', '4k', 'typography'], capabilities: { edits: true, max_input_images: 4 } },
    { model: 'gpt-image-2-6-flare', kind: 'image', capabilities: { edits: true, max_input_images: 16 } },
    { model: 'doubao-seedance-2-5-260628', kind: 'video', llm_description: 'High-quality 480p/720p/1080p video (4-30s).', recommended_capabilities: ['text_to_video', 'image_to_video', 'long_duration', 'high_quality'], capabilities: { max_input_images: 1, durations: { values: [5, 10], default: 5 }, resolutions: { values: ['720p', '1080p'], default: '720p' }, ratios: { values: ['16:9'], default: '16:9' } } },
    { model: 'doubao-seedance-2-5-flash-261115', kind: 'video', llm_description: 'Fast, budget-friendly 480p/720p video (4-30s).', recommended_capabilities: ['text_to_video', 'image_to_video', 'fast', 'budget'], capabilities: { max_input_images: 1, durations: { values: [5, 10], default: 5 }, resolutions: { values: ['480p', '720p'], default: '720p' }, ratios: { values: ['16:9'], default: '16:9' } } },
    { model: 'magi-2', kind: 'video', llm_description: 'Native 1080p video generation (4-5s).', recommended_capabilities: ['text_to_video', 'image_to_video', '1080p'], capabilities: { max_input_images: 5, durations: { values: [4, 5], default: 4 }, resolutions: { values: ['1080p'], default: '1080p' }, ratios: { values: ['16:9'], default: '16:9' } } },
    { model: 'wan-2.7', kind: 'video', llm_description: 'Versatile 720p/1080p video (2-15s).', recommended_capabilities: ['text_to_video', 'image_to_video', '1080p'], capabilities: { max_input_images: 1, durations: { values: [5, 10], default: 5 }, resolutions: { values: ['720p', '1080p'], default: '720p' }, ratios: { values: ['16:9'], default: '16:9' } } },
    { model: 'byteplus-tts-2', kind: 'audio_speech', llm_description: 'Low-cost, fast multilingual TTS.', recommended_capabilities: ['text_to_speech', 'budget', 'fast'] },
    { model: 'elevenlabs-v3', kind: 'audio_speech', llm_description: 'Expressive, high-naturalness multilingual TTS.', recommended_capabilities: ['text_to_speech', 'high_quality', 'multilingual'] },
    { model: 'elevenlabs-music-v2', kind: 'audio_music', llm_description: 'Text-to-music generation for background scores.', recommended_capabilities: ['text_to_music'] },
  ];

  gateway.options.fetcher = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) {
      return Response.json({ models: fullCatalog });
    }
    return Response.json({ error: `unexpected ${url}` }, { status: 404 });
  }) as typeof fetch;

  await gateway.configureProvider('opendesign', { apiKey: 'sk-test-plan-a', baseUrl: 'https://amr-mock.example.com', enabled: true });
  await gateway.listModels({ provider: 'opendesign', refresh: true });

  try {
    // 1. Discover list & describe follow Plan A instead of lexicographical gpt-image-2 / byteplus-tts-2
    const listed = await api.call('openmotion_capability_discover', { action: 'list' });
    const byId = new Map<string, any>(listed.capabilities.map((c: any) => [c.id, c]));
    assert.equal(byId.get('text-to-image')?.recommendedModel, 'opendesign:seedream-5.0-flash');
    assert.equal(byId.get('image-edit')?.recommendedModel, 'opendesign:seedream-5.0-flash');
    assert.equal(byId.get('text-to-video')?.recommendedModel, 'opendesign:doubao-seedance-2-5-flash-261115');
    assert.equal(byId.get('image-to-video')?.recommendedModel, 'opendesign:doubao-seedance-2-5-flash-261115');
    assert.equal(byId.get('speech')?.recommendedModel, 'opendesign:elevenlabs-v3');
    // Prompt-preset capabilities filter dynamically via modelRequires and share the unified top-3 fallback
    assert.equal(byId.get('remove-background')?.recommendedModel, 'opendesign:gpt-image-2.6-flare');
    assert.equal(byId.get('image-blend')?.recommendedModel, 'opendesign:seedream-5.0-flash');
    assert.equal(byId.get('relight')?.recommendedModel, 'opendesign:seedream-5.0-flash');
    assert.equal(byId.get('camera-control')?.recommendedModel, 'opendesign:doubao-seedance-2-5-flash-261115');

    const t2iDesc = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'text-to-image' });
    const t2iIds = t2iDesc.capability.compatibleModels.map((m: any) => m.modelId);
    // Top 3 workhorse defaults come first; all remaining models stay discoverable for agent choice
    assert.deepEqual(t2iIds.slice(0, 3), ['seedream-5.0-flash', 'seedream-5.5', 'gpt-image-2.6-flare']);
    assert.ok(t2iIds.includes('seedream-6.0-future'));
    assert.ok(t2iIds.includes('gpt-image-2'));
    // Server-published llm_description, recommended_capabilities and maxInputImages flow through to agents
    const futureModel = t2iDesc.capability.compatibleModels.find((m: any) => m.modelId === 'seedream-6.0-future');
    assert.equal(futureModel?.description, 'Next-gen 4K studio image synthesis with ultra-sharp typography.');
    assert.deepEqual(futureModel?.recommendedCapabilities, ['text_to_image', 'image_editing', '4k', 'typography']);
    assert.equal(futureModel?.maxInputImages, 4);

    const editDesc = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'image-edit' });
    const editIds = editDesc.capability.compatibleModels.map((m: any) => m.modelId);
    assert.deepEqual(editIds.slice(0, 3), ['seedream-5.0-flash', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']);
    const sunburstEdit = editDesc.capability.compatibleModels.find((m: any) => m.modelId === 'gpt-image-2.6-sunburst');
    assert.equal(sunburstEdit?.maxInputImages, 16);
    assert.ok(sunburstEdit?.recommendedCapabilities?.includes('multi_reference'));

    // listModels search matches server-published recommended_capabilities tags
    const typographySearch = await gateway.listModels({ provider: 'opendesign', query: 'typography' });
    assert.deepEqual(typographySearch.models.map(m => m.modelId), ['seedream-6.0-future']);

    const vidDesc = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'text-to-video' });
    assert.deepEqual(
      vidDesc.capability.compatibleModels.map((m: any) => m.modelId),
      ['doubao-seedance-2-5-flash-261115', 'magi-2', 'doubao-seedance-2-5-260628', 'wan-2.7'],
    );

    const speechDesc = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'speech' });
    assert.deepEqual(
      speechDesc.capability.compatibleModels.map((m: any) => m.modelId),
      ['elevenlabs-v3', 'byteplus-tts-2'],
    );

    // 2. status().capabilities & listModels() follow Plan A within each provider and keep audio speech ahead of music
    const status = await gateway.status();
    assert.equal(status.capabilities.find(c => c.modality === 'image')?.selectedModelId, 'opendesign:seedream-5.0-flash');
    assert.equal(status.capabilities.find(c => c.modality === 'video')?.selectedModelId, 'opendesign:doubao-seedance-2-5-flash-261115');
    assert.equal(status.capabilities.find(c => c.modality === 'audio')?.selectedModelId, 'opendesign:elevenlabs-v3');
    const listedImages = await gateway.listModels({ provider: 'opendesign', modality: 'image' });
    assert.deepEqual(listedImages.models.slice(0, 3).map(m => m.modelId), ['seedream-5.0-flash', 'seedream-5.5', 'gpt-image-2.6-flare']);

    // 3. Dry-run & quote without explicit model default to Plan A #1, and parameter-constrained video skips incompatible Flash
    const dryDefault = await api.call('openmotion_capability_run', {
      action: 'run',
      capabilityId: 'text-to-image',
      prompt: 'Fantasy treasure chest icon',
      dryRun: true,
    });
    assert.equal(dryDefault.selectedModel, 'opendesign:seedream-5.0-flash');

    const dryVideo1080p = await api.call('openmotion_capability_run', {
      action: 'run',
      capabilityId: 'text-to-video',
      prompt: 'Glowing crystal floating in cave',
      parameters: { resolution: '1080p' },
      dryRun: true,
    });
    assert.equal(dryVideo1080p.selectedModel, 'opendesign:magi-2');

    const dryVideo1080p10s = await api.call('openmotion_capability_run', {
      action: 'run',
      capabilityId: 'text-to-video',
      prompt: 'Glowing crystal floating in cave',
      parameters: { resolution: '1080p', duration: 10 },
      dryRun: true,
    });
    assert.equal(dryVideo1080p10s.selectedModel, 'opendesign:doubao-seedance-2-5-260628');

    const quoteDefault = await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'text-to-image' });
    assert.equal(quoteDefault.quote.selectedModel, 'opendesign:seedream-5.0-flash');
    const quoteVideo1080p = await api.call('openmotion_capability_discover', {
      action: 'quote',
      capabilityId: 'text-to-video',
      parameters: { resolution: '1080p' },
    });
    assert.equal(quoteVideo1080p.quote.selectedModel, 'opendesign:magi-2');
    await assert.rejects(
      api.call('openmotion_capability_discover', {
        action: 'quote',
        capabilityId: 'image-edit',
        model: 'opendesign:seedream-5.5',
        referenceCount: 2,
      }),
      /CAPABILITY_MODEL_INCOMPATIBLE/,
    );

    // 4. User Settings default route ALWAYS overrides Plan A for model capabilities, never presets, and quote honors referenceCount
    await gateway.setRoute('image', 'opendesign:seedream-5.5');
    const listedUserDefault = await api.call('openmotion_capability_discover', { action: 'list', modality: 'image' });
    assert.equal(
      listedUserDefault.capabilities.find((c: any) => c.id === 'text-to-image')?.recommendedModel,
      'opendesign:seedream-5.5',
    );
    assert.equal(
      listedUserDefault.capabilities.find((c: any) => c.id === 'remove-background')?.recommendedModel,
      'opendesign:gpt-image-2.6-flare',
    );
    const quoteUserDefault = await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'text-to-image' });
    assert.equal(quoteUserDefault.quote.selectedModel, 'opendesign:seedream-5.5');
    const quoteMultiRef = await api.call('openmotion_capability_discover', { action: 'quote', capabilityId: 'image-edit', referenceCount: 2 });
    assert.equal(quoteMultiRef.quote.selectedModel, 'opendesign:seedream-5.0-flash');
    const dryUserDefault = await api.call('openmotion_capability_run', {
      action: 'run',
      capabilityId: 'text-to-image',
      prompt: 'Fantasy treasure chest icon',
      dryRun: true,
    });
    assert.equal(dryUserDefault.selectedModel, 'opendesign:seedream-5.5');
    assert.equal(
      (await gateway.status()).capabilities.find(c => c.modality === 'image')?.selectedModelId,
      'opendesign:seedream-5.5',
    );

    // 5. Configured OpenDesign outranks local Codex in status().capabilities when no user route is set; explicit Codex route still works
    await gateway.setRoute('image', null);
    gateway.options.detect = async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ];
    await gateway.agents(true);
    assert.equal(
      (await gateway.status()).capabilities.find(c => c.modality === 'image')?.selectedModelId,
      'opendesign:seedream-5.0-flash',
    );
    await gateway.setRoute('image', 'codex:image-generation');
    assert.equal(
      (await gateway.status()).capabilities.find(c => c.modality === 'image')?.selectedModelId,
      'codex:image-generation',
    );
    await gateway.setRoute('image', null);

    // 6. sortModelsWithinProviders preserves exact cross-provider slot interleaving (prevents Super Agent 80-row pagination eviction)
    const interleaved = [
      { id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', modality: 'image', mode: 'text-to-image' },
      { id: 'atlascloud:a0', provider: 'atlascloud', modelId: 'a0', modality: 'image', mode: 'text-to-image' },
      { id: 'fal:fal-ai/kokoro/american-english', provider: 'fal', modelId: 'fal-ai/kokoro/american-english', modality: 'audio', mode: 'text-to-speech' },
      { id: 'opendesign:gpt-image-2', provider: 'opendesign', modelId: 'gpt-image-2', modality: 'image', mode: 'text-to-image' },
      ...Array.from({ length: 79 }, (_, i) => ({
        id: `atlascloud:cached-${i}`, provider: 'atlascloud', modelId: `cached-${i}`, modality: 'image', mode: 'text-to-image',
      })),
      { id: 'opendesign:seedream-5.0-flash', provider: 'opendesign', modelId: 'seedream-5.0-flash', modality: 'image', mode: 'text-to-image' },
    ];
    const sortedInterleaved = sortModelsWithinProviders(interleaved);
    assert.equal(sortedInterleaved[0].id, 'codex:image-generation');
    assert.equal(sortedInterleaved[2].id, 'fal:fal-ai/kokoro/american-english');
    assert.equal(sortedInterleaved[3].id, 'opendesign:seedream-5.0-flash');
    assert.equal(sortedInterleaved.at(-1)?.id, 'opendesign:gpt-image-2');

    // 7. Raw gateway.submit with explicit mode and omitted model swaps from default speech to matching music model
    const rawMusicJob = await gateway.submit({
      library: { title: 'Retro Loop' },
      modality: 'audio',
      mode: 'text-to-audio',
      prompt: 'Upbeat retro game loop',
      idempotencyKey: 'raw-audio-mode-swap-1',
    });
    assert.equal(rawMusicJob.model.id, 'opendesign:elevenlabs-music-v2');
  } finally {
    await gateway.close();
  }
}, false));

test('capabilityRun, Phase1 v1, and POST /motion-api/capabilities/run strictly reject non-boolean dryRun values without billing', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    let codexInvocations = 0;
    gateway.options.detect = async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ];
    gateway.options.codex = async () => {
      codexInvocations += 1;
      return readFile(await makePng(store.directory, 'should-not-bill.png', 'red'));
    };

    const invalidDryRuns: unknown[] = ['true', 'false', 1, 0, null, '', {}, []];
    let studioAlive = true;
    const server = createServer((req, res) => {
      void serverHandler(req, res, store, {
        studio: { alive: () => studioAlive } as any,
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // 1. Direct capabilityRun and Phase1 v1 call reject every non-boolean dryRun (including explicit null) with 0 jobs submitted
      for (const [index, badDryRun] of invalidDryRuns.entries()) {
        const basePayload = {
          model: 'codex:image-generation',
          modality: 'image',
          prompt: 'Strict dryRun check',
          requestId: `req-strict-dry-${index}`,
          dryRun: badDryRun,
        };
        await assert.rejects(
          capabilityRun(store, { action: 'run', ...basePayload }),
          (err: any) => err?.code === 'INVALID_ARGUMENT' && err?.invalid_field === 'dryRun' && err?.validation_rule === 'invalid_type',
          `capabilityRun must reject dryRun=${JSON.stringify(badDryRun)}`,
        );
        await assert.rejects(
          api.call('openmotion_capability_run', basePayload),
          (err: any) => err?.code === 'INVALID_ARGUMENT' && err?.invalid_field === 'dryRun' && err?.validation_rule === 'invalid_type',
          `openmotion_capability_run must reject dryRun=${JSON.stringify(badDryRun)}`,
        );
      }

      // 2. Studio HTTP POST /motion-api/capabilities/run rejects non-boolean dryRun with HTTP 400 (even with valid requestId)
      for (const [index, badDryRun] of invalidDryRuns.entries()) {
        const res = await fetch(`${baseUrl}/motion-api/capabilities/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: baseUrl },
          body: JSON.stringify({
            model: 'codex:image-generation',
            modality: 'image',
            prompt: 'HTTP strict dryRun check',
            requestId: `req-http-dry-${index}`,
            dryRun: badDryRun,
          }),
        });
        const body = await res.json();
        assert.equal(res.status, 400, `HTTP route must return 400 for dryRun=${JSON.stringify(badDryRun)}`);
        assert.equal(body.code, 'INVALID_ARGUMENT');
        assert.equal(body.invalid_field, 'dryRun');
        assert.equal(body.validation_rule, 'invalid_type');
      }

      // 3. Valid dryRun=true succeeds with HTTP 200 without requestId; dryRun=false without requestId fails on requestId
      const validDryRes = await fetch(`${baseUrl}/motion-api/capabilities/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({
          model: 'codex:image-generation',
          modality: 'image',
          prompt: 'Valid dry run',
          dryRun: true,
        }),
      });
      assert.equal(validDryRes.status, 200);
      assert.equal((await validDryRes.json()).dryRun, true);

      const explicitFalseNoReq = await fetch(`${baseUrl}/motion-api/capabilities/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({
          model: 'codex:image-generation',
          modality: 'image',
          prompt: 'Missing requestId',
          dryRun: false,
        }),
      });
      assert.equal(explicitFalseNoReq.status, 400);
      assert.equal((await explicitFalseNoReq.json()).invalid_field, 'requestId');

      // 4. When Studio is closed, non-boolean dryRun still returns HTTP 400 (not 503), while dryRun=true returns 200 and omitted dryRun returns 503
      studioAlive = false;
      for (const badDryRun of ['true', 1, null]) {
        const closedBad = await fetch(`${baseUrl}/motion-api/capabilities/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: baseUrl },
          body: JSON.stringify({
            model: 'codex:image-generation',
            modality: 'image',
            prompt: 'Closed studio invalid dryRun',
            requestId: 'req-closed-bad',
            dryRun: badDryRun,
          }),
        });
        const body = await closedBad.json();
        assert.equal(closedBad.status, 400, `Closed studio must return 400 for dryRun=${JSON.stringify(badDryRun)}`);
        assert.equal(body.code, 'INVALID_ARGUMENT');
        assert.equal(body.invalid_field, 'dryRun');
      }

      const closedDry = await fetch(`${baseUrl}/motion-api/capabilities/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({
          model: 'codex:image-generation',
          modality: 'image',
          prompt: 'Closed studio valid dryRun',
          dryRun: true,
        }),
      });
      assert.equal(closedDry.status, 200);
      assert.equal((await closedDry.json()).dryRun, true);

      const closedLive = await fetch(`${baseUrl}/motion-api/capabilities/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({
          model: 'codex:image-generation',
          modality: 'image',
          prompt: 'Closed studio live run',
          requestId: 'req-closed-live',
        }),
      });
      assert.equal(closedLive.status, 503);

      assert.equal(codexInvocations, 0, 'Non-boolean dryRun and dryRun=true must never invoke paid provider');
      assert.equal((await gateway.listJobs()).length, 0, 'Zero jobs must be created');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await gateway.close();
    }
  }, false));

test('signed-in account auto-refreshes stale pre-upgrade and TTL-expired media snapshots to expose live AMR metadata and new models', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];

    let mediaFetchCount = 0;
    let velaRunCount = 0;
    let serveNewModel = false;
    let failNextFetch = false;

    const accountFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/billing/summary')) {
        return Response.json({ membershipTier: 'plus', balanceUsd: '10.00' });
      }
      if (url.includes('/api/v1/media/models')) {
        mediaFetchCount += 1;
        if (failNextFetch) return new Response('upstream unavailable', { status: 503 });
        return Response.json({
          models: [
            {
              model: 'gpt-image-2.6-sunburst',
              kind: 'image',
              llm_description: 'High-fidelity image generation and editing supporting up to 16 reference images.',
              recommended_capabilities: ['text_to_image', 'image_editing', 'multi_reference', 'high_quality'],
              capabilities: { edits: true, max_input_images: 16 },
            },
            {
              model: 'seedream-5.0-flash',
              kind: 'image',
              llm_description: 'Ultra-fast, low-cost image generation and editing (up to 10 reference images).',
              recommended_capabilities: ['text_to_image', 'image_editing', 'fast', 'budget'],
              capabilities: { edits: true, max_input_images: 10 },
            },
            ...(serveNewModel ? [{
              model: 'seedream-6.0-new',
              kind: 'image',
              llm_description: 'Newly launched 4K model.',
              recommended_capabilities: ['text_to_image', '4k'],
              capabilities: { edits: true, max_input_images: 8 },
            }] : []),
          ],
        });
      }
      return new Response(`unexpected ${url}`, { status: 404 });
    }) as typeof fetch;

    const account = gateway.account = new OpenDesignAccount(store.directory, {
      fetcher: accountFetch,
      mediaCatalogTtlMs: 25,
      run: async () => {
        velaRunCount += 1;
        throw new Error('HTTP-only media catalog refresh should not spawn vela CLI');
      },
    });

    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.root, 'session.json'), JSON.stringify({
      id: 'acct-plus-upgrade',
      catalogPlan: 'plus',
      confirmedPlan: 'plus',
      catalogRevision: 'rev-pre-upgrade',
    }));
    // Seed a legacy pre-upgrade catalog-snapshot.json with NO mediaCatalogSchemaVersion / description / recommendedCapabilities.
    await writeFile(path.join(account.root, 'catalog-snapshot.json'), JSON.stringify({
      id: 'acct-plus-upgrade',
      catalogPlan: 'plus',
      catalogRevision: 'rev-pre-upgrade',
      models: [
        { id: 'account:claude-opus-5-5', provider: 'account', modelId: 'claude-opus-5-5', label: 'claude-opus-5-5', kind: 'text', enabled: true, source: 'live' },
        { id: 'account:seedream-5.0-flash', provider: 'account', modelId: 'seedream-5.0-flash', label: 'seedream-5.0-flash', kind: 'image', enabled: true, source: 'live', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 10 },
      ],
    }));
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
      profiles: {
        prod: {
          apiUrl: productionApi,
          user: { id: 'acct-plus-user' },
          controlKey: 'acct-plus-control',
          controlKeyId: 'acct-plus-key-id',
          runtimeKey: 'acct-plus-runtime',
        },
      },
    }));

    try {
      // 1. First describe call detects schema-stale pre-upgrade snapshot, refreshes via HTTP only, and returns live metadata immediately.
      const firstDescribe = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'text-to-image' });
      assert.equal(mediaFetchCount, 1);
      assert.equal(velaRunCount, 0);
      const sunburst = firstDescribe.capability.compatibleModels.find((m: any) => m.modelId === 'gpt-image-2.6-sunburst');
      assert.equal(sunburst?.description, 'High-fidelity image generation and editing supporting up to 16 reference images.');
      assert.deepEqual(sunburst?.recommendedCapabilities, ['text_to_image', 'image_editing', 'multi_reference', 'high_quality']);
      assert.equal(sunburst?.maxInputImages, 16);

      // Text models and verified catalogPlan are preserved across media-only refresh.
      const allAccountModels = await account.models();
      assert.ok(allAccountModels.some(m => m.id === 'account:claude-opus-5-5' && m.kind === 'text'));
      assert.equal(await account.catalogVerifiedForPlan('plus'), true);

      // 2. After TTL expires, summary(true) refreshes and picks up a newly launched AMR model automatically.
      serveNewModel = true;
      await new Promise(resolve => setTimeout(resolve, 40));
      await account.summary(true);
      assert.equal(mediaFetchCount, 2);
      const afterNew = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'text-to-image' });
      const newModel = afterNew.capability.compatibleModels.find((m: any) => m.modelId === 'seedream-6.0-new');
      assert.equal(newModel?.description, 'Newly launched 4K model.');
      assert.deepEqual(newModel?.recommendedCapabilities, ['text_to_image', '4k']);

      // 3. On transient failure after TTL expiry, cached models stay intact and cooldown prevents tight retry loops.
      failNextFetch = true;
      await new Promise(resolve => setTimeout(resolve, 40));
      await account.summary(true);
      const countAfterFailure = mediaFetchCount;
      await account.summary(true);
      assert.equal(mediaFetchCount, countAfterFailure, 'failure cooldown should prevent immediate retry');
      const stillCached = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'text-to-image' });
      assert.ok(stillCached.capability.compatibleModels.some((m: any) => m.modelId === 'seedream-6.0-new'));
    } finally {
      await gateway.close();
    }
  }));

test('media-only refresh never cancels an in-flight full account models(true) sync', () =>
  fixture(async store => {
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];

    let releaseFullSync!: () => void;
    const fullSyncGate = new Promise<void>(resolve => { releaseFullSync = resolve; });
    let mediaFetchCalls = 0;

    const account = gateway.account = new OpenDesignAccount(store.directory, {
      mediaCatalogTtlMs: 10,
      fetcher: (async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/media/models')) {
          mediaFetchCalls += 1;
          return Response.json({
            models: [
              {
                model: 'seedream-5.0-flash',
                kind: 'image',
                llm_description: 'Ultra-fast image model.',
                recommended_capabilities: ['text_to_image', 'fast'],
                capabilities: { edits: true, max_input_images: 10 },
              },
            ],
          });
        }
        return new Response(`unexpected ${url}`, { status: 404 });
      }) as typeof fetch,
      run: async () => {
        await fullSyncGate;
        return JSON.stringify({ source: 'remote', data: [{ id: 'fresh-llm-after-full-sync', label: 'Fresh LLM' }] });
      },
    });

    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.root, 'session.json'), JSON.stringify({
      id: 'acct-concurrent-sync',
      catalogPlan: 'plus',
      confirmedPlan: 'plus',
      catalogRevision: 'rev-old',
    }));
    await writeFile(path.join(account.root, 'catalog-snapshot.json'), JSON.stringify({
      id: 'acct-concurrent-sync',
      catalogPlan: 'plus',
      catalogRevision: 'rev-old',
      models: [
        { id: 'account:stale-llm', provider: 'account', modelId: 'stale-llm', label: 'Stale LLM', kind: 'text', enabled: true, source: 'live' },
      ],
    }));
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
      profiles: {
        prod: {
          apiUrl: productionApi,
          user: { id: 'acct-concurrent-user' },
          controlKey: 'acct-concurrent-control',
          controlKeyId: 'acct-concurrent-key-id',
          runtimeKey: 'acct-concurrent-runtime',
        },
      },
    }));

    try {
      // Start a slow full sync, then read mediaModels() while it is still unresolved.
      const fullSyncPromise = account.models(true);
      await account.mediaModels();
      releaseFullSync();
      await fullSyncPromise;

      const finalModels = await account.models();
      assert.ok(finalModels.some(m => m.id === 'account:fresh-llm-after-full-sync'), 'full sync text model must commit');
      const flash = finalModels.find(m => m.id === 'account:seedream-5.0-flash');
      assert.equal(flash?.description, 'Ultra-fast image model.');
      assert.equal(mediaFetchCalls, 1, 'mediaModels() should yield while full sync is already in flight');
    } finally {
      await gateway.close();
    }
  }));

test('3d-asset terminal failure prevents double-counted failure retries, rig/legacy checkpoints resume safely, official AMR retries submit/PUT/commit with credential recheck, and 404 asset_not_found preserves fingerprint while invalidating upload', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const events: any[] = [];
    const tracking = createTracker({
      registry: omEvents,
      entrypoint: 'mcp',
      enabled: true,
      flushIntervalMs: 0,
      send: async batch => { events.push(...batch); return 'accepted'; },
    });
    const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=', 'base64');
    const jsonChunk = Buffer.from('{"asset":{"version":"2.0"}} ');
    const minimalGlb = Buffer.alloc(12 + 8 + jsonChunk.length);
    minimalGlb.writeUInt32LE(0x46546c67, 0);
    minimalGlb.writeUInt32LE(2, 4);
    minimalGlb.writeUInt32LE(minimalGlb.length, 8);
    minimalGlb.writeUInt32LE(jsonChunk.length, 12);
    minimalGlb.writeUInt32LE(0x4e4f534a, 16);
    jsonChunk.copy(minimalGlb, 20);

    const gateway = gatewayFor(store, tracking);
    gateway.options.detect = async () => [];
    gateway.options.pollMs = 1;

    // 1. Terminal remote failure records checkpoint.terminalFailure so same-requestId retry fails locally with NOT_RESUMABLE (0 network calls, 0 duplicate media_generation_result)
    let t2mPosts = 0;
    let t2mPolls = 0;
    gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/v1/media/models')) {
        return Response.json({ models: [{ model: 'tripo-3.0', kind: '3d_generations', enabled: true }] });
      }
      if (url.endsWith('/api/v1/media/3d/tasks') && method === 'POST') {
        t2mPosts++;
        return Response.json({ task_id: 'tripo_dead_1', status: 'queued' }, { status: 202 });
      }
      if (url.endsWith('/api/v1/media/3d/tasks/tripo_dead_1')) {
        t2mPolls++;
        return Response.json({ status: 'failed', error: { code: 'upstream_error', message: 'mesh failed' } });
      }
      return new Response(`unexpected ${method} ${url}`, { status: 404 });
    }) as typeof fetch;

    try {
      await gateway.configureProvider('opendesign', { apiKey: 'od-3d-key', baseUrl: productionApi, enabled: true });

      await assert.rejects(
        capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-term-1', prompt: 'broken statue', parameters: { slim: false } }, tracking, 'mcp'),
        /terminal/i,
      );
      assert.equal(t2mPosts, 1);
      assert.equal(t2mPolls, 1);

      // Reusing same requestId must fail fast locally with NOT_RESUMABLE and make ZERO HTTP requests
      await assert.rejects(
        capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-term-1', prompt: 'broken statue', parameters: { slim: false } }, tracking, 'mcp'),
        (err: any) => err?.code === 'NOT_RESUMABLE' && /already ended in terminal state/i.test(err.message),
      );
      assert.equal(t2mPosts, 1, 'terminal checkpoint must not resubmit');
      assert.equal(t2mPolls, 1, 'terminal checkpoint must not re-poll dead remote task');

      while (tracking.pending() > 0) await tracking.flush();
      const termResults = events.filter(e => e.event === 'media_generation_result' && e.properties.executor_kind === 'script');
      const termRejects = events.filter(e => e.event === 'media_generation_rejected' && e.properties.rejection_reason === 'NOT_RESUMABLE');
      assert.equal(termResults.length, 1, 'dead remote 3D task must emit exactly 1 media_generation_result failure');
      assert.equal(termRejects.length, 1, 'same-requestId retry after terminal failure must emit NOT_RESUMABLE rejection');

      // 2. Rig with existing uncompleted checkpoint.baseTaskId must poll baseTaskId first and NEVER launch rig if base fails
      let rigSubmitted = false;
      let failAllPolls = true;
      gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/api/v1/media/models')) {
          return Response.json({ models: [{ model: 'tripo-3.0', kind: '3d_generations', enabled: true }] });
        }
        if (url.endsWith('/api/v1/media/3d/tasks') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}'));
          if (body.operation === 'rig') {
            rigSubmitted = true;
            return Response.json({ task_id: 'tripo_rig_bad', status: 'queued' }, { status: 202 });
          }
          return Response.json({ task_id: 'tripo_base_unfin', status: 'queued' }, { status: 202 });
        }
        if (url.endsWith('/api/v1/media/3d/tasks/tripo_base_unfin')) {
          if (failAllPolls) throw new TypeError('terminated');
          return Response.json({ status: 'failed', error: { code: 'upstream_error', message: 'base died' } });
        }
        return new Response(`unexpected ${method} ${url}`, { status: 404 });
      }) as typeof fetch;

      await assert.rejects(
        capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-rig-guard', options: { operation: 'rig' }, prompt: 'knight', parameters: { slim: false } }, tracking, 'mcp'),
        /terminated/,
      );
      failAllPolls = false;
      await assert.rejects(
        capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-rig-guard', options: { operation: 'rig' }, prompt: 'knight', parameters: { slim: false } }, tracking, 'mcp'),
        /terminal/i,
      );
      assert.equal(rigSubmitted, false, 'rig must never be submitted for an uncompleted/failed baseTaskId');

      // 3. Legacy upgrade checkpoint with { baseTaskId, rigTaskId, retargetTaskId } (no completion flags) resumes retarget directly even if baseTaskId already expired (404)
      let legacyStep = 0;
      let polledExpiredBase = false;
      gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/api/v1/media/models')) {
          return Response.json({ models: [{ model: 'tripo-3.0', kind: '3d_generations', enabled: true }] });
        }
        if (url.endsWith('/api/v1/media/3d/tasks') && method === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}'));
          if (body.operation === 'text_to_model') return Response.json({ task_id: 'legacy_base_1', status: 'queued' }, { status: 202 });
          if (body.operation === 'rig') return Response.json({ task_id: 'legacy_rig_1', status: 'queued' }, { status: 202 });
          if (body.operation === 'retarget') return Response.json({ task_id: 'legacy_retarget_1', status: 'queued' }, { status: 202 });
        }
        if (url.endsWith('/api/v1/media/3d/tasks/legacy_base_1')) {
          if (legacyStep === 1) {
            polledExpiredBase = true;
            return new Response(JSON.stringify({ error: { code: '3d_task_not_found' } }), { status: 404, headers: { 'Content-Type': 'application/json' } });
          }
          return Response.json({ status: 'succeeded', artifacts: [] });
        }
        if (url.endsWith('/api/v1/media/3d/tasks/legacy_rig_1')) {
          return Response.json({ status: 'succeeded', artifacts: [] });
        }
        if (url.endsWith('/api/v1/media/3d/tasks/legacy_retarget_1')) {
          if (legacyStep === 0) throw new TypeError('terminated');
          return Response.json({ status: 'succeeded', artifacts: [{ name: 'model', format: 'glb', content_path: '/api/v1/media/3d/content/legacy.glb' }] });
        }
        if (url.endsWith('/api/v1/media/3d/content/legacy.glb')) {
          return new Response(minimalGlb, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
        }
        return new Response(`unexpected ${method} ${url}`, { status: 404 });
      }) as typeof fetch;

      await assert.rejects(
        capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-legacy-rt', options: { rigPreset: 'mixamo-idle' }, prompt: 'hero', parameters: { slim: false } }, tracking, 'mcp'),
        /terminated/,
      );
      // Strip completion flags to simulate a pre-upgrade checkpoint containing all 3 task IDs
      const legacyCpPath = path.join(store.directory, 'assets', 'requests', `spatial-3d-${assetHash('tripo-legacy-rt')}.json`);
      const legacyCp = JSON.parse(await readFile(legacyCpPath, 'utf8'));
      delete legacyCp.baseCompleted;
      delete legacyCp.rigCompleted;
      await writeFile(legacyCpPath, JSON.stringify(legacyCp));

      legacyStep = 1;
      const legacyRes = await capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-legacy-rt', options: { rigPreset: 'mixamo-idle' }, prompt: 'hero', parameters: { slim: false } }, tracking, 'mcp');
      assert.equal(legacyRes.executorKind, 'script');
      assert.equal(polledExpiredBase, false, 'legacy checkpoint with retargetTaskId must resume retarget without failing on expired baseTaskId');

      // 4. Official productionApi retries POST /3d/tasks on network drop + 503 server_busy, retries PUT + /commit,
      //    invalidates uploadAssetIds on 404 asset_not_found while preserving inputFingerprint, and aborts retry if credentials rotate.
      const refPath = path.join(store.directory, 'ref-3d.png');
      await writeFile(refPath, png1x1);
      const { AssetLibrary } = await import('../gateway/asset-library.ts');
      const library = new AssetLibrary(store);
      const imported = await library.importFile(refPath, { requestId: 'import-ref-3d', name: 'ref-3d' });
      const refArg = [{ assetId: imported.id, versionId: imported.currentVersionId }];

      let uploadCreateCalls = 0;
      let uploadPutCalls = 0;
      let uploadCommitCalls = 0;
      let taskSubmitCalls = 0;
      const submittedAssetIds: string[] = [];
      const submitKeys = new Set<string>();
      let force404AssetNotFound = true;
      gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/api/v1/media/models')) {
          return Response.json({ models: [{ model: 'tripo-3.0', kind: '3d_generations', enabled: true }] });
        }
        if (url.endsWith('/api/v1/media/uploads') && method === 'POST') {
          uploadCreateCalls++;
          return Response.json({ asset_id: `3d_asset_${uploadCreateCalls}`, upload_url: 'https://storage.example/3d-put' }, { status: 201 });
        }
        if (url === 'https://storage.example/3d-put' && method === 'PUT') {
          uploadPutCalls++;
          if (uploadPutCalls === 1) throw new TypeError('fetch failed');
          return new Response(null, { status: 200 });
        }
        if (url.includes('/api/v1/media/uploads/') && url.endsWith('/commit')) {
          uploadCommitCalls++;
          if (uploadCommitCalls === 1) throw new TypeError('terminated');
          return Response.json({ status: 'ready' });
        }
        if (url.endsWith('/api/v1/media/3d/tasks') && method === 'POST') {
          taskSubmitCalls++;
          const body = JSON.parse(String(init?.body ?? '{}'));
          if (Array.isArray(body.image_asset_ids)) submittedAssetIds.push(body.image_asset_ids[0]);
          submitKeys.add(new Headers(init?.headers).get('idempotency-key') ?? '');
          if (force404AssetNotFound) {
            force404AssetNotFound = false;
            return new Response(JSON.stringify({ error: { code: 'asset_not_found' } }), { status: 404, headers: { 'Content-Type': 'application/json' } });
          }
          if (taskSubmitCalls === 2) throw new TypeError('fetch failed');
          if (taskSubmitCalls === 3) {
            return new Response(JSON.stringify({ error: { code: 'server_busy', message: 'try later' } }), {
              status: 503,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
            });
          }
          return Response.json({ task_id: 'tripo_ok_retry', status: 'queued' }, { status: 202 });
        }
        if (url.endsWith('/api/v1/media/3d/tasks/tripo_ok_retry')) {
          return Response.json({
            status: 'succeeded',
            artifacts: [{ name: 'model', format: 'glb', content_path: '/api/v1/media/3d/content/ok.glb' }],
          });
        }
        if (url.endsWith('/api/v1/media/3d/content/ok.glb')) {
          return new Response(minimalGlb, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
        }
        return new Response(`unexpected ${method} ${url}`, { status: 404 });
      }) as typeof fetch;

      // Run 1: upload succeeds (with PUT + commit retries), POST /tasks returns 404 asset_not_found -> clears uploadAssetIds but keeps inputFingerprint!
      await assert.rejects(
        capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-404-retry', prompt: 'shield', references: refArg, parameters: { slim: false } }, tracking, 'mcp'),
        /HTTP 404/,
      );
      // Different prompt with same requestId must still be rejected as REQUEST_ID_CONFLICT even after uploadAssetIds was invalidated!
      await assert.rejects(
        capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-404-retry', prompt: 'different sword', references: refArg, parameters: { slim: false } }, tracking, 'mcp'),
        /REQUEST_ID_CONFLICT/,
      );
      // Run 2 with original prompt re-uploads fresh asset (3d_asset_2), retries network drop + 503 server_busy with same Idempotency-Key, and succeeds!
      const okRes = await capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-404-retry', prompt: 'shield', references: refArg, parameters: { slim: false } }, tracking, 'mcp');
      assert.equal(okRes.executorKind, 'script');
      assert.equal(uploadCreateCalls, 2, '404 asset_not_found must invalidate cached uploadAssetIds and re-upload on retry');
      assert.equal(submittedAssetIds[0], '3d_asset_1');
      assert.equal(submittedAssetIds.at(-1), '3d_asset_2');
      assert.equal(uploadPutCalls, 3, '3D presigned PUT must retry transient drop');
      assert.equal(uploadCommitCalls, 3, '3D /commit must retry transient drop on productionApi');
      assert.equal(taskSubmitCalls, 4, '3D POST /tasks must retry transient network drop and 503 server_busy');
      assert.equal(submitKeys.size, 1, 'all 3D submit retries must share one Idempotency-Key');

      // 5. Rotating Cloud API key during 503 backoff aborts before sending a paid retry under the old key
      let rotatedSubmitCalls = 0;
      gateway.options.fetcher = (async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/api/v1/media/models')) {
          return Response.json({ models: [{ model: 'tripo-3.0', kind: '3d_generations', enabled: true }] });
        }
        if (url.endsWith('/api/v1/media/3d/tasks') && method === 'POST') {
          rotatedSubmitCalls++;
          await gateway.configureProvider('opendesign', { apiKey: 'od-3d-key-rotated', baseUrl: productionApi, enabled: true });
          return new Response(JSON.stringify({ error: { code: 'server_busy' } }), { status: 503, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(`unexpected ${method} ${url}`, { status: 404 });
      }) as typeof fetch;
      await assert.rejects(
        capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'tripo-key-rotate', prompt: 'helmet', parameters: { slim: false } }, tracking, 'mcp'),
        /credentials changed/i,
      );
      assert.equal(rotatedSubmitCalls, 1, 'rotated credential must abort before retransmitting with old key');
    } finally {
      await gateway.close();
    }
  }));

test('AMR audio row.kind drives capability matching and endpoint routing without name heuristics', () =>
  fixture(async store => {
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];
    gateway.options.pollMs = 1;
    gateway.options.download = async () => makeTinyWav();
    const submitted: { url: string; body: any }[] = [];

    gateway.options.fetcher = (async (url, init = {}) => {
      const target = String(url);
      if (target.includes('/api/v1/media/models')) {
        return Response.json({
          models: [
            { model: 'mmaudio-v2', kind: 'audio_sound_effects', enabled: true, capabilities: {} },
            { model: 'foley-symphony-1', kind: 'audio_music', enabled: true, capabilities: {} },
          ],
        });
      }
      if (init.method === 'POST' && (target.endsWith('/audio/sound-effects') || target.endsWith('/audio/music'))) {
        submitted.push({ url: target, body: JSON.parse(String(init.body ?? '{}')) });
        return Response.json({ task_id: `audio_task_${submitted.length}` });
      }
      if (target.includes('/audio/tasks/audio_task_')) {
        return Response.json({ status: 'succeeded', assets: [{ url: 'https://cdn.example/out.wav' }] });
      }
      return new Response('Not Found', { status: 404 });
    }) as Fetcher;

    try {
      await gateway.configureProvider('opendesign', { apiKey: 'od_audio_kind_key', baseUrl: productionApi });
      await gateway.listModels({ provider: 'opendesign', refresh: true });

      const sfxDesc = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'sound-effects' });
      const sfxIds = (sfxDesc.capability.compatibleModels as { id: string }[]).map(m => m.id);
      assert.ok(sfxIds.includes('opendesign:mmaudio-v2'), `expected mmaudio-v2 in sound-effects, got ${sfxIds.join(', ')}`);
      assert.ok(!sfxIds.includes('opendesign:foley-symphony-1'), 'audio_music model must not be classified as sound-effects by name');

      const musicDesc = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: 'music' });
      const musicIds = (musicDesc.capability.compatibleModels as { id: string }[]).map(m => m.id);
      assert.ok(musicIds.includes('opendesign:foley-symphony-1'), `expected foley-symphony-1 in music, got ${musicIds.join(', ')}`);
      assert.ok(!musicIds.includes('opendesign:mmaudio-v2'), 'audio_sound_effects model must not be listed in music');

      await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'audio-kind-sfx-run',
        capabilityId: 'sound-effects',
        model: 'opendesign:mmaudio-v2',
        prompt: 'Laser door hiss',
        parameters: { duration_seconds: 2 },
      });
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(task => task.done));

      await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'audio-kind-music-run',
        capabilityId: 'music',
        model: 'opendesign:foley-symphony-1',
        prompt: 'Orchestral adventure theme',
        parameters: { duration: 15 },
      });
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(task => task.done));

      assert.equal(submitted.length, 2);
      assert.ok(submitted[0].url.endsWith('/audio/sound-effects'));
      assert.equal(submitted[0].body.model, 'mmaudio-v2');
      assert.equal(submitted[0].body.parameters.text, 'Laser door hiss');
      assert.equal(submitted[0].body.parameters.duration_seconds, 2);

      assert.ok(submitted[1].url.endsWith('/audio/music'));
      assert.equal(submitted[1].body.model, 'foley-symphony-1');
      assert.equal(submitted[1].body.parameters.prompt, 'Orchestral adventure theme');
      assert.equal(submitted[1].body.parameters.music_length_ms, 15000);
    } finally {
      await gateway.close();
    }
  }));

test('concurrent inFlightScriptRuns waiter emits REQUEST_IN_PROGRESS when primary fails after submission (including HTTP 415/500)', () =>
  fixture(async store => {
    const events: any[] = [];
    const tracking = createTracker({
      registry: omEvents,
      entrypoint: 'mcp',
      enabled: true,
      flushIntervalMs: 0,
      send: async batch => { events.push(...batch); return 'accepted'; },
    });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });

    registerCapabilityScriptExecutor('opendesign-3d', async ctx => {
      // Mark primary as submitted (e.g. entered uploading), then fail with HTTP 415 so naive classifyRejectionError would mislabel waiter as REFERENCE_INVALID_FORMAT.
      ctx.reportStage?.('uploading');
      entered();
      await gate;
      throw new ProviderError('3D gateway HTTP 415 on /api/v1/media/uploads/x/commit', 415, 'unsupported_media_type', 'api');
    });
    const origLock = store.lock.bind(store);
    let lockReleases = 0;
    let waiterAttached!: () => void;
    const waiterAttachedPromise = new Promise<void>(resolve => { waiterAttached = resolve; });
    store.lock = (async (fn: any) => {
      try { return await origLock(fn); }
      finally {
        lockReleases++;
        if (lockReleases === 2) waiterAttached();
      }
    }) as typeof store.lock;
    try {
      const p1 = capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'waiter-fail-req', prompt: 'dragon' }, tracking, 'mcp');
      await enteredPromise;
      const p2 = capabilityRun(store, { action: 'run', capabilityId: '3d-asset', requestId: 'waiter-fail-req', prompt: 'dragon' }, tracking, 'mcp');
      await waiterAttachedPromise;
      release();
      const [r1, r2] = await Promise.allSettled([p1, p2]);
      assert.equal(r1.status, 'rejected');
      assert.equal(r2.status, 'rejected');

      while (tracking.pending() > 0) await tracking.flush();
      assert.equal(events.filter(e => e.event === 'media_generation_result').length, 1, 'only primary run emits media_generation_result');
      const rejected = events.filter(e => e.event === 'media_generation_rejected');
      assert.equal(rejected.length, 1);
      assert.equal(rejected[0].properties.rejection_reason, 'REQUEST_IN_PROGRESS');
      assert.equal(rejected[0].properties.rejection_category, 'client_validation');
    } finally {
      store.lock = origLock;
      unregisterCapabilityScriptExecutor('opendesign-3d');
    }
  }));

test('non-Tripo 3D models use minimal safe operations, honor capabilities.operations, and select explicit GLB artifacts', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store, { budget3dCapUnits: 100 });
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];
    gateway.options.pollMs = 1;
    const submitted: any[] = [];
    const glbBytes = makeTinyGlb();
    let artifactScenario: 'mixed-obj-first' | 'non-glb-only' = 'mixed-obj-first';

    gateway.options.fetcher = (async (url, init = {}) => {
      const target = String(url);
      if (target.includes('/api/v1/media/models')) {
        return Response.json({
          models: [
            { model: 'hy-3d-3.6', kind: '3d_generations', capabilities: { operations: ['retopology'] } },
            { model: 'tripo-4.0', kind: '3d_generations', capabilities: {} },
            { model: 'tripo-3.0', kind: '3d_generations', capabilities: {} },
          ],
        });
      }
      if (target.endsWith('/api/v1/media/3d/tasks') && init.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        submitted.push(body);
        return Response.json({ task_id: `hy_task_${submitted.length}` });
      }
      if (target.includes('/api/v1/media/3d/tasks/hy_task_')) {
        if (artifactScenario === 'non-glb-only') {
          return Response.json({
            status: 'succeeded',
            artifacts: [
              { name: 'model', format: 'obj', content_path: '/api/v1/media/3d/content/model.obj' },
              { name: 'preview', format: 'png', content_path: '/api/v1/media/3d/content/preview.png' },
            ],
          });
        }
        return Response.json({
          status: 'succeeded',
          artifacts: [
            { name: 'model', format: 'obj', content_path: '/api/v1/media/3d/content/model.obj' },
            { name: 'result', format: 'glb', content_path: '/api/v1/media/3d/content/result.glb' },
          ],
        });
      }
      if (target.includes('/api/v1/media/3d/content/result.glb')) {
        return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
      }
      if (target.includes('/api/v1/media/3d/content/model.obj')) {
        throw new Error('must never download OBJ artifact when GLB is required');
      }
      return new Response('Not Found', { status: 404 });
    }) as Fetcher;

    try {
      await gateway.configureProvider('opendesign', { apiKey: 'od_hy3d_key', baseUrl: productionApi });

      // 1) Non-Tripo text_to_model preserves native params, skips Tripo defaults, and picks explicit GLB over OBJ named "model"
      const baseRun = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-t2m-passthrough',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        prompt: 'Stylized ceramic teapot',
        parameters: { slim: false, enable_pbr: true, face_count: 500000, generate_type: 'Normal', face_limit: true },
      });
      assert.equal(baseRun.result.model, 'hy-3d-3.6');
      assert.equal(baseRun.result.faceLimit, 30000);
      assert.deepEqual(submitted[0], {
        model: 'hy-3d-3.6',
        operation: 'text_to_model',
        prompt: 'Stylized ceramic teapot',
        parameters: { enable_pbr: true, face_count: 30000, generate_type: 'Normal', face_limit: true },
      });

      // 2) Server-advertised capabilities.operations ("retopology") is allowed and passes native params through
      const retopoRun = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-retopo-advertised',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        parameters: { operation: 'retopology', slim: false, original_model_task_id: 'hy_task_1', target_faces: 12000 },
      });
      assert.equal(retopoRun.result.operation, 'retopology');
      assert.deepEqual(submitted[1], {
        model: 'hy-3d-3.6',
        operation: 'retopology',
        parameters: { original_model_task_id: 'hy_task_1', target_faces: 12000 },
      });

      // 3) Unverified future Tripo major version (tripo-4.0) does NOT silently inherit Tripo v3 hardcoding
      await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo4-native-passthrough',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-4.0',
        prompt: 'Futuristic lantern',
        parameters: { slim: false, v4_mode: 'ultra' },
      });
      assert.deepEqual(submitted[2], {
        model: 'tripo-4.0',
        operation: 'text_to_model',
        prompt: 'Futuristic lantern',
        parameters: { v4_mode: 'ultra' },
      });

      // 4) Unadvertised operations (motion, rig, rig_retarget, /v3/custom) are rejected locally before submitting
      const submittedBeforeRejects = submitted.length;
      for (const badOp of ['motion', 'rig', 'rig_retarget', '/v3/custom']) {
        await assert.rejects(
          api.call('openmotion_capability_run', {
            action: 'run',
            requestId: `hy3d-reject-${badOp.replace(/[^a-z0-9]/gi, '_')}`,
            capabilityId: '3d-asset',
            model: 'opendesign:hy-3d-3.6',
            parameters: { operation: badOp, original_model_task_id: 'hy_task_1', slim: false },
          }),
          /Unsupported 3d-asset operation/,
        );
      }
      assert.equal(submitted.length, submittedBeforeRejects, 'rejected operations must never submit paid tasks');

      // 5) Tripo-only rigPreset and implicit original_model_task_id auto-rig fail fast on non-Tripo models
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-reject-rig-preset',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Knight',
          options: { rigPreset: 'mixamo-idle' },
          parameters: { slim: false },
        }),
        /only supported on Tripo models/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-reject-auto-task-id',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          parameters: { original_model_task_id: 'hy_task_1', slim: false },
        }),
        /requires an explicit parameters\.operation/,
      );

      // 6) Non-Tripo response containing only OBJ/PNG fails clearly without downloading non-GLB artifacts
      artifactScenario = 'non-glb-only';
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-non-glb-only',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'OBJ only asset',
          parameters: { slim: false },
        }),
        /without a downloadable GLB model artifact.*model\(obj\).*preview\(png\)/,
      );
    } finally {
      clearOpenDesign3dDiscoveryCache();
      await gateway.close();
    }
  }));

test('Native ADR 0005 spatial catalog (no expand=schema) unlocks 3D operations/parameters/8-view multiview with face_count cap, GLB preflight, S3 302 redirects, and origin-bound resume', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store, { budget3dCapUnits: 100 });
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];
    gateway.options.pollMs = 1;
    const { AssetLibrary } = await import('../gateway/asset-library.ts');
    const library = new AssetLibrary(store);
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const pngBytes = Buffer.from(pngBase64, 'base64');
    const refs: { assetId: string; versionId: string }[] = [];
    for (let i = 0; i < 6; i++) {
      const refPath = path.join(store.directory, `view-${i}.png`);
      await writeFile(refPath, pngBytes);
      const saved = await library.importFile(refPath, {
        requestId: `import-mv-view-${i}`,
        name: `view-${i}`,
      });
      refs.push({ assetId: saved.id, versionId: saved.currentVersionId });
    }

    const hy3dLongDesc =
      'Tencent Hunyuan Hy3D 3.6 flagship 3D generation and post-processing suite (1,000-2,000,000 faces, 2K/4K/8K PBR textures, de-lighting, GLB/OBJ/FBX/STL/USDZ). '
      + 'Supported operations: text_to_model (prompt <=1024 Unicode chars), image_to_model (128-5000px image), multiview_to_model (1 front + up to 7 extra views, default view_types order: back, left, right, top, bottom, left_front, right_front), '
      + 'retopology (PolyGen 2.0, uses file_3d or original_model_task_id), component (PartGen 2.0, uses file or original_model_task_id), '
      + 'texture (uses file_3d or original_model_task_id, optional image and texture_size), uv (AutoUV, uses file or original_model_task_id), '
      + 'rig (uses file_3d or original_model_task_id), motion (text-to-motion, prompt <=128 chars), format (uses file or original_model_task_id + uppercase format).';
    assert.ok(hy3dLongDesc.length > 600, 'fixture description must exceed the old 500-char cap');

    const submitted: { body: any; contentType: string | null }[] = [];
    const submittedWorlds: any[] = [];
    const glbBytes = makeTinyGlb();
    let uploadSeq = 0;
    let fbxOnlyOutput = false;
    let redirectDownloads = false;
    let hideHy3dFromCatalog = false;
    let emptyEntireCatalog = false;
    let failPollForTaskId: string | null = null;
    let failWorldPollForTaskId: string | null = null;
    let sawExpandSchemaQuery = false;
    let s3RedirectRequests = 0;

    gateway.options.fetcher = (async (url, init = {}) => {
      const target = String(url);
      if (target.includes('/api/v1/media/models')) {
        if (target.includes('expand=schema')) sawExpandSchemaQuery = true;
        if (emptyEntireCatalog) {
          return Response.json({ models: [] });
        }
        return Response.json({
          models: [
            ...(hideHy3dFromCatalog ? [] : [{
              model: 'hy-3d-3.6',
              display_name: 'Hunyuan 3D 3.6',
              kind: '3d_generations',
              capabilities: {},
              description: hy3dLongDesc,
              llm_description: hy3dLongDesc,
              recommended_capabilities: ['text_to_3d', 'image_to_3d', 'multiview_to_3d', 'high_quality'],
            }]),
            {
              model: 'tripo-3.0',
              kind: '3d_generations',
              capabilities: {},
            },
            {
              model: 'worldlabs-atlas',
              kind: 'world_generations',
              capabilities: {},
            },
            {
              model: 'future-world-v2',
              display_name: 'Future World v2',
              kind: 'world_generations',
              capabilities: { operations: ['scene_generate', 'scene_mesh'] },
            },
          ],
        });
      }
      if (target.endsWith('/api/v1/media/uploads') && init.method === 'POST') {
        uploadSeq++;
        return Response.json({ asset_id: `up_${uploadSeq}`, upload_url: `https://storage.example/put/${uploadSeq}` });
      }
      if (target.startsWith('https://storage.example/put/') && init.method === 'PUT') {
        return new Response(null, { status: 200 });
      }
      if (/\/api\/v1\/media\/uploads\/up_\d+\/commit$/.test(target) && init.method === 'POST') {
        return Response.json({ committed: true });
      }
      if (target.endsWith('/api/v1/media/3d/tasks') && init.method === 'POST') {
        const headers = new Headers(init.headers);
        submitted.push({ body: JSON.parse(String(init.body ?? '{}')), contentType: headers.get('content-type') });
        return Response.json({ task_id: `hy_schema_task_${submitted.length}` });
      }
      if (target.includes('/api/v1/media/3d/tasks/hy_schema_task_')) {
        const taskId = target.split('/').pop()!;
        if (failPollForTaskId === taskId) {
          return new Response(JSON.stringify({ error: { code: 'internal_error' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
        }
        if (fbxOnlyOutput) {
          return Response.json({
            status: 'succeeded',
            artifacts: [{ name: 'fbx', format: 'fbx', content_path: '/api/v1/media/3d/content/out.fbx' }],
          });
        }
        return Response.json({
          status: 'succeeded',
          artifacts: [{ name: 'glb', format: 'glb', content_path: '/api/v1/media/3d/content/out.glb' }],
        });
      }
      if (target.endsWith('/api/v1/media/worlds/tasks') && init.method === 'POST') {
        submittedWorlds.push(JSON.parse(String(init.body ?? '{}')));
        return Response.json({ task_id: `world_redirect_task_${submittedWorlds.length}` });
      }
      if (target.includes('/api/v1/media/worlds/tasks/world_redirect_task_')) {
        const taskId = target.split('/').pop()!;
        if (failWorldPollForTaskId === taskId) {
          return new Response(JSON.stringify({ error: { code: 'internal_error' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
        }
        return Response.json({
          status: 'succeeded',
          artifacts: [{ name: 'preview', format: 'png', content_type: 'image/png', content_path: '/api/v1/media/worlds/content/world.png' }],
        });
      }
      if (target.includes('/api/v1/media/3d/content/out.glb')) {
        if (redirectDownloads) {
          return new Response(null, { status: 302, headers: { Location: 'https://s3-archive.example/assets/out.glb?sig=ok' } });
        }
        return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
      }
      if (target.includes('/api/v1/media/worlds/content/world.png')) {
        return new Response(null, { status: 302, headers: { Location: 'https://s3-archive.example/worlds/world.png?sig=ok' } });
      }
      if (target.startsWith('https://s3-archive.example/')) {
        const headers = new Headers(init.headers);
        assert.equal(headers.get('authorization'), null, 'signed S3 redirect download must never forward Authorization header');
        s3RedirectRequests++;
        if (target.includes('/assets/out.glb')) {
          return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
        }
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      if (target.includes('/api/v1/media/3d/content/out.fbx')) {
        throw new Error('must never download FBX artifact when GLB is required');
      }
      return new Response('Not Found', { status: 404 });
    }) as Fetcher;

    try {
      await gateway.configureProvider('opendesign', { apiKey: 'od_expand_schema_key', baseUrl: productionApi });

      // 1) action=models modality=3d surfaces GLB-compatible operations, full >500-char description, limits, display_name, parameters, and filtering/pagination
      const models3d = await api.call('openmotion_capability_discover', { action: 'models', modality: '3d', refresh: true });
      assert.equal(sawExpandSchemaQuery, false, 'spatial discovery must NOT request retired expand=schema');
      const discovered = models3d.catalogs[0].models as any[];
      const hy = discovered.find(m => m.modelId === 'hy-3d-3.6');
      assert.ok(hy);
      assert.equal(hy.label, 'Hunyuan 3D 3.6');
      assert.equal(hy.description, hy3dLongDesc, 'description >500 chars must not be truncated before post-processing docs');
      assert.deepEqual(hy.recommendedCapabilities, ['text_to_3d', 'image_to_3d', 'multiview_to_3d', 'high_quality']);
      assert.deepEqual(hy.operations, ['text_to_model', 'image_to_model', 'multiview_to_model', 'retopology', 'component', 'texture', 'uv', 'format']);
      assert.equal(hy.operations.includes('motion'), false, 'non-GLB motion must not be advertised under 3d-asset');
      assert.equal(hy.operations.includes('rig'), false, 'non-GLB rig must not be advertised under 3d-asset');
      assert.equal(hy.limits.max_prompt_length, 1024);
      assert.equal(hy.limits.motion_max_prompt_length, 128);
      const faceParam = hy.parameters.find((p: any) => p.key === 'face_count');
      assert.equal(faceParam?.default, 2000000);
      assert.equal(faceParam?.min, 1000);
      assert.equal(faceParam?.max, 2000000);
      assert.equal(hy.parameters.find((p: any) => p.key === 'enable_pbr')?.default, false);

      // Query, provider filter, and pagination on action=models modality=3d
      const queried3d = await api.call('openmotion_capability_discover', {
        action: 'models',
        modality: '3d',
        provider: 'opendesign',
        query: 'hunyuan',
        offset: 0,
        limit: 1,
      });
      assert.equal(queried3d.catalogs[0].total, 1);
      assert.equal(queried3d.catalogs[0].nextOffset, null);
      assert.equal(queried3d.catalogs[0].models[0].modelId, 'hy-3d-3.6');
      const paged3d = await api.call('openmotion_capability_discover', {
        action: 'models',
        modality: '3d',
        offset: 1,
        limit: 2,
      });
      assert.equal(paged3d.catalogs[0].total, 4);
      assert.equal(paged3d.catalogs[0].models.length, 2);
      assert.equal(paged3d.catalogs[0].nextOffset, 3);
      const wrongProvider3d = await api.call('openmotion_capability_discover', {
        action: 'models',
        modality: '3d',
        provider: 'account',
      });
      assert.equal(wrongProvider3d.setupRequired, true);

      // worldlabs-atlas exposes Atlas v2 operations from shared/amr-media-contract.ts; future world models surface native capabilities.operations
      const worldAtlas = discovered.find(m => m.modelId === 'worldlabs-atlas');
      assert.equal(worldAtlas.parameters, undefined);
      assert.ok(worldAtlas.operations.includes('splats2Mesh'));
      const futureWorld = discovered.find(m => m.modelId === 'future-world-v2');
      assert.equal(futureWorld.label, 'Future World v2');
      assert.deepEqual(futureWorld.operations, ['scene_generate', 'scene_mesh']);
      assert.equal(futureWorld.parameters, undefined);

      // 2) action=describe exposes maxReferences=8, GLB-compatible operations, and parameterKeys
      const described3d = await api.call('openmotion_capability_discover', { action: 'describe', capabilityId: '3d-asset' });
      assert.equal(described3d.capability.input.maxReferences, 8);
      const hyCompat = described3d.capability.compatibleModels.find((m: any) => m.modelId === 'hy-3d-3.6');
      assert.ok(hyCompat.operations.includes('retopology'));
      assert.equal(hyCompat.operations.includes('motion'), false);
      assert.ok(hyCompat.parameterKeys.includes('face_count'));
      assert.ok(hyCompat.parameterKeys.includes('original_model_task_id'));

      // 3) dryRun routes capability-first: static generation picks index-0 GLB model (hy-3d-3.6), while rig_retarget / rigPreset filters out non-GLB rig models and selects tripo-3.0
      const defaultDry = await api.call('openmotion_capability_run', {
        action: 'run',
        capabilityId: '3d-asset',
        prompt: 'Low-poly lantern',
        dryRun: true,
      });
      assert.equal(defaultDry.selectedModel, 'opendesign:hy-3d-3.6');
      const rigDry = await api.call('openmotion_capability_run', {
        action: 'run',
        capabilityId: '3d-asset',
        prompt: 'Armored hero knight',
        options: { operation: 'rig_retarget', rigPreset: 'mixamo-combat' },
        dryRun: true,
      });
      assert.equal(rigDry.selectedModel, 'opendesign:tripo-3.0');
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          dryRun: true,
          parameters: { operation: 'format', original_model_task_id: 'hy_base_1', format: 'STL' },
        }),
        /only imports binary \.glb meshes/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          dryRun: true,
          parameters: { operation: 'retopology' },
        }),
        /requires parameters\.file_3d or parameters\.original_model_task_id/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          dryRun: true,
          parameters: {
            operation: 'image_to_model',
            image_url: 'https://cdn.example/front.png',
            image_base64: pngBase64,
          },
        }),
        /image_url and parameters\.image_base64 are mutually exclusive/,
      );
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          dryRun: true,
          parameters: {
            operation: 'multiview_to_model',
            multi_view_images: [{ view_type: 'back', view_image_url: 'https://cdn.example/back.png' }],
          },
        }),
        /requires a front image/,
      );
      const validInlineMvDry = await api.call('openmotion_capability_run', {
        action: 'run',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        dryRun: true,
        parameters: {
          operation: 'multiview_to_model',
          image_url: 'https://cdn.example/front.png',
          multi_view_images: [{ view_type: 'back', view_image_url: 'https://cdn.example/back.png' }],
        },
      });
      assert.equal(validInlineMvDry.selectedModel, 'opendesign:hy-3d-3.6');
      assert.equal(submitted.length, 0, 'dryRun must never submit paid tasks');

      // 4) Pre-submit GLB & schema allOf guards block guaranteed failures with ZERO paid POSTs
      const preflightRejectCases: Array<{ requestId: string; prompt?: string; references?: typeof refs; parameters: Record<string, unknown>; expected: RegExp }> = [
        { requestId: 'hy-bad-result-fmt', prompt: 'Teapot', parameters: { result_format: 'FBX', slim: false }, expected: /result_format="FBX"/ },
        { requestId: 'hy-bad-format-stl', parameters: { operation: 'format', original_model_task_id: 'hy_base_1', format: 'STL', slim: false }, expected: /only imports binary \.glb/ },
        { requestId: 'hy-bad-format-missing', parameters: { operation: 'format', original_model_task_id: 'hy_base_1', slim: false }, expected: /requires parameters\.format/ },
        { requestId: 'hy-bad-retopo-missing', parameters: { operation: 'retopology', slim: false }, expected: /parameters\.file_3d or parameters\.original_model_task_id/ },
        { requestId: 'hy-bad-rig', parameters: { operation: 'rig', original_model_task_id: 'hy_base_1', slim: false }, expected: /does not advertise binary \.glb/ },
        { requestId: 'hy-bad-motion-long', prompt: 'a'.repeat(129), parameters: { operation: 'motion', slim: false }, expected: /maximum length of 128/ },
        { requestId: 'hy-bad-motion-non-glb', prompt: 'wave hello', parameters: { operation: 'motion', slim: false }, expected: /non-GLB motion\/skeleton/ },
        { requestId: 'hy-bad-mixed-refs', references: refs.slice(0, 2), parameters: { multi_view_images: [{ view_type: 'back', view_image_url: 'https://cdn.example/b.png' }], slim: false }, expected: /cannot combine pinned references with parameters\.multi_view_images/ },
        { requestId: 'hy-bad-dual-inline-img', parameters: { operation: 'image_to_model', image_url: 'https://cdn.example/front.png', image_base64: pngBase64, slim: false }, expected: /image_url and parameters\.image_base64 are mutually exclusive/ },
        { requestId: 'hy-bad-mv-no-front', parameters: { operation: 'multiview_to_model', multi_view_images: [{ view_type: 'back', view_image_url: 'https://cdn.example/back.png' }], slim: false }, expected: /requires a front image/ },
      ];
      for (const tc of preflightRejectCases) {
        await assert.rejects(
          api.call('openmotion_capability_run', {
            action: 'run',
            requestId: tc.requestId,
            capabilityId: '3d-asset',
            model: 'opendesign:hy-3d-3.6',
            ...(tc.prompt !== undefined ? { prompt: tc.prompt } : {}),
            ...(tc.references !== undefined ? { references: tc.references } : {}),
            parameters: tc.parameters,
          }),
          tc.expected,
        );
      }
      assert.equal(submitted.length, 0, 'all preflight rejections must happen before submitting paid 3D tasks');
      assert.equal(uploadSeq, 0, 'conflicting pinned references must fail before uploading reference assets');

      // 5) Browser-safe face_count default injection (hero-balanced -> 10000) and cap (2000000 -> 30000) + signed 302 S3 redirect download!
      redirectDownloads = true;
      const defaultFaceRun = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-default-face-redirect',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        prompt: 'Stylized lantern',
        parameters: { slim: false },
      });
      assert.equal(submitted[0].body.parameters.face_count, 10000, 'omitted face_count must default to game-safe preset instead of 2,000,000');
      assert.equal(defaultFaceRun.result.faceLimit, 10000);
      assert.equal(s3RedirectRequests, 1, '3D downloader must follow signed 302 archive redirect without Authorization');

      const clampedFaceRun = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-clamped-face',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        prompt: 'High poly dragon',
        parameters: { face_count: 2000000, slim: false },
      });
      assert.equal(submitted[1].body.parameters.face_count, 30000, 'explicit oversized face_count must clamp to browser-safe 30,000 cap');
      assert.equal(clampedFaceRun.result.faceLimit, 30000);
      redirectDownloads = false;

      // Signed 302 S3 redirect download on 3d-world as well (no Authorization leaked to S3)
      const worldRedirectRun = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'world-302-redirect',
        capabilityId: '3d-world',
        model: 'opendesign:worldlabs-atlas',
        prompt: 'Sunlit courtyard',
      });
      assert.equal(worldRedirectRun.asset.modality, 'image');
      assert.equal(s3RedirectRequests, 3, 'world downloader must follow signed 302 archive redirect without Authorization');

      // 6) Empty capabilities={} unlocks retopology via input_schema.properties.operation.enum, with UTF-8 header
      const retopo = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-schema-retopo',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        parameters: { operation: 'retopology', original_model_task_id: 'hy_base_1', polygon_type: 'quadrilateral', face_level: 'low', slim: false },
      });
      assert.equal(retopo.result.operation, 'retopology');
      assert.match(String(submitted[2].contentType), /application\/json;\s*charset=utf-8/i);
      assert.deepEqual(submitted[2].body, {
        model: 'hy-3d-3.6',
        operation: 'retopology',
        parameters: { original_model_task_id: 'hy_base_1', polygon_type: 'quadrilateral', face_level: 'low' },
      });

      // 7) 6-view multiview_to_model works on hy-3d-3.6 and preserves valid face_count=18000, while tripo-3.0 enforces its 4-image cap
      const mv6 = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-schema-mv6',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        references: refs,
        parameters: { enable_pbr: true, face_count: 18000, slim: false },
      });
      assert.equal(mv6.result.operation, 'multiview_to_model');
      assert.equal(mv6.result.faceLimit, 18000);
      assert.equal(submitted[3].body.image_asset_ids.length, 6);
      assert.equal(submitted[3].body.parameters.face_count, 18000);

      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-mv6-reject',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          references: refs,
          parameters: { slim: false },
        }),
        /tripo-3\.0 accepts at most 4 reference image assets/,
      );

      // 8) Checkpoint origin/credential binding & catalog-change-resilient resume
      const expectedResumeTaskId = `hy_schema_task_${submitted.length + 1}`;
      failPollForTaskId = expectedResumeTaskId;
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-catalog-change-resume',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          parameters: { operation: 'retopology', original_model_task_id: 'hy_base_1', slim: false },
        }),
        /HTTP 500/,
      );
      failPollForTaskId = null;
      const submittedAfterFirstAttempt = submitted.length;
      // Rotate API key -> same requestId must fail with REQUEST_ID_CONFLICT instead of polling under another account/key
      await gateway.configureProvider('opendesign', { apiKey: 'od_rotated_key', baseUrl: productionApi });
      clearOpenDesign3dDiscoveryCache();
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-catalog-change-resume',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          parameters: { operation: 'retopology', original_model_task_id: 'hy_base_1', slim: false },
        }),
        /REQUEST_ID_CONFLICT.*different credentials/,
      );
      // Restore original API key AND remove hy-3d-3.6 from live catalog -> paid checkpoint still resumes cleanly!
      await gateway.configureProvider('opendesign', { apiKey: 'od_expand_schema_key', baseUrl: productionApi });
      hideHy3dFromCatalog = true;
      clearOpenDesign3dDiscoveryCache();
      const resumedAfterRemoval = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-catalog-change-resume',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        parameters: { operation: 'retopology', original_model_task_id: 'hy_base_1', slim: false },
      });
      assert.equal(resumedAfterRemoval.result.taskId, expectedResumeTaskId);
      assert.equal(submitted.length, submittedAfterFirstAttempt, 'resuming paid task after catalog removal must not re-submit');
      hideHy3dFromCatalog = false;
      clearOpenDesign3dDiscoveryCache();

      // 8b) Already-paid 3D and World checkpoints ALSO recover when live discovery returns an EMPTY catalog ({ models: [] })!
      const expectedEmptyCat3dTaskId = `hy_schema_task_${submitted.length + 1}`;
      failPollForTaskId = expectedEmptyCat3dTaskId;
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-empty-catalog-resume',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Empty catalog recovery mesh',
          parameters: { slim: false },
        }),
        /HTTP 500/,
      );
      failPollForTaskId = null;
      const submittedBeforeEmptyResume = submitted.length;

      const expectedEmptyCatWorldTaskId = `world_redirect_task_${submittedWorlds.length + 1}`;
      failWorldPollForTaskId = expectedEmptyCatWorldTaskId;
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'world-empty-catalog-resume',
          capabilityId: '3d-world',
          model: 'opendesign:worldlabs-atlas',
          prompt: 'Empty catalog recovery courtyard',
        }),
        /HTTP 500/,
      );
      failWorldPollForTaskId = null;
      const worldsBeforeEmptyResume = submittedWorlds.length;

      emptyEntireCatalog = true;
      clearOpenDesign3dDiscoveryCache();
      // Fresh request with no checkpoint still fails with CAPABILITY_UNAVAILABLE
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'fresh-empty-cat-fail',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Fresh request when empty',
          parameters: { slim: false },
        }),
        /CAPABILITY_UNAVAILABLE/,
      );
      // Rotated API key under empty catalog still throws REQUEST_ID_CONFLICT on existing checkpoint
      await gateway.configureProvider('opendesign', { apiKey: 'od_rotated_key', baseUrl: productionApi });
      clearOpenDesign3dDiscoveryCache();
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-empty-catalog-resume',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Empty catalog recovery mesh',
          parameters: { slim: false },
        }),
        /REQUEST_ID_CONFLICT.*different credentials/,
      );
      // Original API key under empty catalog recovers BOTH paid 3D and World tasks with 0 duplicate POSTs!
      await gateway.configureProvider('opendesign', { apiKey: 'od_expand_schema_key', baseUrl: productionApi });
      clearOpenDesign3dDiscoveryCache();
      const resumed3dEmpty = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-empty-catalog-resume',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        prompt: 'Empty catalog recovery mesh',
        parameters: { slim: false },
      });
      assert.equal(resumed3dEmpty.result.taskId, expectedEmptyCat3dTaskId);
      assert.equal(submitted.length, submittedBeforeEmptyResume, 'empty-catalog 3D resume must not re-submit');

      const resumedWorldEmpty = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'world-empty-catalog-resume',
        capabilityId: '3d-world',
        model: 'opendesign:worldlabs-atlas',
        prompt: 'Empty catalog recovery courtyard',
      });
      assert.equal(resumedWorldEmpty.result.taskId, expectedEmptyCatWorldTaskId);
      assert.equal(submittedWorlds.length, worldsBeforeEmptyResume, 'empty-catalog World resume must not re-submit');
      emptyEntireCatalog = false;
      clearOpenDesign3dDiscoveryCache();

      // 9) Post-download safety net: if an upstream GLB-eligible op still returns FBX-only, fail clearly without downloading FBX
      fbxOnlyOutput = true;
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-post-fbx-only',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Unexpected FBX response',
          parameters: { slim: false },
        }),
        /without a downloadable GLB model artifact.*fbx\(fbx\).*binary \.glb mesh for Three\.js import/,
      );
    } finally {
      clearOpenDesign3dDiscoveryCache();
      await gateway.close();
    }
  }));

test('paid spatial checkpoints recover across dual-provider empty account catalog and pre-upgrade legacy checkpoints under empty catalog', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store, { budget3dCapUnits: 100 });
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];
    gateway.options.pollMs = 1;

    const glbBytes = makeTinyGlb();
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    let accountCatalogEmpty = false;
    let cloudCatalogEmpty = false;
    let replacementOnlyCatalog = false;
    let splitNonDefaultCloudCatalog = false;
    let includeAccountRefreshedModels = false;
    let failTaskId: string | null = null;
    const submitted3d: Array<{ auth: string | null; body: any }> = [];
    const submittedWorld: Array<{ auth: string | null; body: any }> = [];
    const polledAuthByTask = new Map<string, string | null>();

    const mockFetch = (async (input: string | URL, init: RequestInit = {}) => {
      const target = String(input);
      const auth = new Headers(init.headers).get('authorization');
      if (target === `${productionApi}/api/v1/workspaces`) return Response.json({ items: [] });
      if (target === `${productionApi}/api/v1/billing/summary`) return Response.json({ membershipTier: 'plus', balanceUsd: '10.00' });
      if (target.includes('/api/v1/media/models')) {
        const isAccount = auth === 'Bearer acct-paid-control';
        if ((isAccount && accountCatalogEmpty) || (!isAccount && cloudCatalogEmpty)) {
          return Response.json({ models: [] });
        }
        if (splitNonDefaultCloudCatalog) {
          return Response.json({
            models: isAccount
              ? [
                  { model: 'tripo-3.0', kind: '3d_generations', capabilities: {} },
                  { model: 'worldlabs-atlas', kind: 'world_generations', capabilities: {} },
                  ...(includeAccountRefreshedModels
                    ? [
                        { model: 'acct-refreshed-3d', kind: '3d_generations', capabilities: {} },
                        { model: 'acct-refreshed-world', kind: 'world_generations', capabilities: {} },
                      ]
                    : []),
                ]
              : [
                  { model: 'cloud-custom-3d', kind: '3d_generations', capabilities: {} },
                  { model: 'cloud-custom-world', kind: 'world_generations', capabilities: {} },
                ],
          });
        }
        if (replacementOnlyCatalog) {
          return Response.json({
            models: [
              { model: 'hy-3d-3.6', kind: '3d_generations', capabilities: {} },
              { model: 'future-world-v2', kind: 'world_generations', capabilities: {} },
            ],
          });
        }
        return Response.json({
          models: [
            { model: 'hy-3d-3.6', kind: '3d_generations', capabilities: {} },
            { model: 'tripo-3.0', kind: '3d_generations', capabilities: {} },
            { model: 'worldlabs-atlas', kind: 'world_generations', capabilities: {} },
          ],
        });
      }
      if (target.endsWith('/api/v1/media/3d/tasks') && init.method === 'POST') {
        submitted3d.push({ auth, body: JSON.parse(String(init.body ?? '{}')) });
        return Response.json({ task_id: `dual_3d_${submitted3d.length}` });
      }
      if (target.includes('/api/v1/media/3d/tasks/dual_3d_')) {
        const taskId = target.split('/').pop()!;
        polledAuthByTask.set(taskId, auth);
        if (failTaskId === taskId) {
          return new Response(JSON.stringify({ error: { code: 'internal_error' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
        }
        return Response.json({
          status: 'succeeded',
          artifacts: [{ name: 'model', format: 'glb', content_path: '/api/v1/media/3d/content/dual.glb' }],
        });
      }
      if (target.endsWith('/api/v1/media/worlds/tasks') && init.method === 'POST') {
        submittedWorld.push({ auth, body: JSON.parse(String(init.body ?? '{}')) });
        return Response.json({ task_id: `dual_world_${submittedWorld.length}` });
      }
      if (target.includes('/api/v1/media/worlds/tasks/dual_world_')) {
        const taskId = target.split('/').pop()!;
        polledAuthByTask.set(taskId, auth);
        if (failTaskId === taskId) {
          return new Response(JSON.stringify({ error: { code: 'internal_error' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
        }
        return Response.json({
          status: 'succeeded',
          artifacts: [{ name: 'preview', format: 'png', content_type: 'image/png', content_path: '/api/v1/media/worlds/content/dual.png' }],
        });
      }
      if (target.includes('/api/v1/media/3d/content/dual.glb')) {
        return new Response(glbBytes, { status: 200, headers: { 'Content-Type': 'model/gltf-binary' } });
      }
      if (target.includes('/api/v1/media/worlds/content/dual.png')) {
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      return new Response(`unexpected ${target}`, { status: 404 });
    }) as Fetcher;

    gateway.options.fetcher = mockFetch;
    const account = gateway.account = new OpenDesignAccount(store.directory, {
      fetcher: mockFetch as typeof fetch,
      run: async () => JSON.stringify({ source: 'remote', data: [] }),
    });
    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'acct-dual-session' }));
    await writeFile(path.join(account.root, 'models.json'), '[]');
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
      profiles: {
        prod: {
          apiUrl: productionApi,
          user: { id: 'acct-dual-user' },
          controlKey: 'acct-paid-control',
          controlKeyId: 'acct-dual-key-id',
          runtimeKey: 'acct-dual-runtime',
        },
      },
    }));

    try {
      await gateway.configureProvider('opendesign', { apiKey: 'od-cloud-backup-key', baseUrl: productionApi });
      await gateway.status(false, { refreshAccount: true });

      // 1) Dual-provider: submit paid 3D and world tasks on signed-in account with automatic routing / bare model ID, then empty ONLY account catalog while Cloud still lists models
      failTaskId = 'dual_3d_1';
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'dual-acct-3d',
          capabilityId: '3d-asset',
          model: 'hy-3d-3.6',
          prompt: 'Dual-provider ceramic vase',
          parameters: { slim: false },
        }),
        /HTTP 500/,
      );
      assert.equal(submitted3d[0].auth, 'Bearer acct-paid-control');

      failTaskId = 'dual_world_1';
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'dual-acct-world',
          capabilityId: '3d-world',
          prompt: 'Dual-provider garden',
        }),
        /HTTP 500/,
      );
      assert.equal(submittedWorld[0].auth, 'Bearer acct-paid-control');
      failTaskId = null;

      accountCatalogEmpty = true;
      clearOpenDesign3dDiscoveryCache();

      const resumed3d = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'dual-acct-3d',
        capabilityId: '3d-asset',
        model: 'hy-3d-3.6',
        prompt: 'Dual-provider ceramic vase',
        parameters: { slim: false },
      });
      assert.equal(resumed3d.result.provider, 'account');
      assert.equal(resumed3d.result.taskId, 'dual_3d_1');
      assert.equal(submitted3d.length, 1, 'dual-provider 3D resume must not re-submit');
      assert.equal(polledAuthByTask.get('dual_3d_1'), 'Bearer acct-paid-control');

      const resumedWorld = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'dual-acct-world',
        capabilityId: '3d-world',
        prompt: 'Dual-provider garden',
      });
      assert.equal(resumedWorld.result.provider, 'account');
      assert.equal(resumedWorld.result.taskId, 'dual_world_1');
      assert.equal(submittedWorld.length, 1, 'dual-provider world resume must not re-submit');
      assert.equal(polledAuthByTask.get('dual_world_1'), 'Bearer acct-paid-control');

      // 2) Pre-upgrade origin/main legacy checkpoints (missing modelId/origin/credentialFingerprint/provider) with explicit models under an EMPTY catalog
      const legacyStableJson = (value: unknown): string => {
        if (value === null || typeof value !== 'object') return JSON.stringify(value);
        if (Array.isArray(value)) return `[${value.map(legacyStableJson).join(',')}]`;
        return `{${Object.entries(value as Record<string, unknown>)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${JSON.stringify(k)}:${legacyStableJson(v)}`)
          .join(',')}}`;
      };
      const reqDir = path.join(store.directory, 'assets', 'requests');
      await mkdir(reqDir, { recursive: true });

      const legacy3dFp = createHash('sha256').update(legacyStableJson({
        domain: '3d',
        provider: 'opendesign',
        modelId: 'hy-3d-3.6',
        operation: 'text_to_model',
        prompt: 'Legacy explicit 3D',
        references: [],
        options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
        parameters: { slim: false },
      })).digest('hex');
      await writeFile(
        path.join(reqDir, `spatial-3d-${assetHash('legacy-explicit-3d')}.json`),
        JSON.stringify({ inputFingerprint: legacy3dFp, baseTaskId: 'dual_3d_legacy' }),
      );

      const legacyWorldFp = createHash('sha256').update(legacyStableJson({
        domain: 'world',
        provider: 'opendesign',
        modelId: 'worldlabs-atlas',
        operation: 'atlasTextToImage',
        prompt: 'Legacy explicit world',
        references: [],
        options: { operation: 'auto' },
        parameters: {},
      })).digest('hex');
      await writeFile(
        path.join(reqDir, `spatial-world-${assetHash('legacy-explicit-world')}.json`),
        JSON.stringify({ inputFingerprint: legacyWorldFp, worldTaskId: 'dual_world_legacy' }),
      );

      accountCatalogEmpty = true;
      cloudCatalogEmpty = true;
      clearOpenDesign3dDiscoveryCache();

      // Mismatched explicit model must still reject via REQUEST_ID_CONFLICT
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'legacy-explicit-3d',
          capabilityId: '3d-asset',
          model: 'opendesign:wrong-model',
          prompt: 'Legacy explicit 3D',
          parameters: { slim: false },
        }),
        /REQUEST_ID_CONFLICT/,
      );

      const legacyResumed3d = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'legacy-explicit-3d',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        prompt: 'Legacy explicit 3D',
        parameters: { slim: false },
      });
      assert.equal(legacyResumed3d.result.taskId, 'dual_3d_legacy');
      assert.equal(submitted3d.length, 1, 'pre-upgrade explicit-model 3D resume must not re-submit');

      const legacyResumedWorld = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'legacy-explicit-world',
        capabilityId: '3d-world',
        model: 'opendesign:worldlabs-atlas',
        prompt: 'Legacy explicit world',
      });
      assert.equal(legacyResumedWorld.result.taskId, 'dual_world_legacy');
      assert.equal(submittedWorld.length, 1, 'pre-upgrade explicit-model world resume must not re-submit');

      // 3) Pre-upgrade omitted-model checkpoints recover even when the provider replaces tripo-3.0 / worldlabs-atlas with new models
      const legacyAuto3dFp = createHash('sha256').update(legacyStableJson({
        domain: '3d',
        provider: 'account',
        modelId: 'tripo-3.0',
        operation: 'text_to_model',
        prompt: 'Legacy omitted model 3D',
        references: [],
        options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
        parameters: { slim: false },
      })).digest('hex');
      await writeFile(
        path.join(reqDir, `spatial-3d-${assetHash('legacy-auto-3d-replaced')}.json`),
        JSON.stringify({ inputFingerprint: legacyAuto3dFp, baseTaskId: 'dual_3d_auto_legacy' }),
      );

      const legacyAutoWorldFp = createHash('sha256').update(legacyStableJson({
        domain: 'world',
        provider: 'account',
        modelId: 'worldlabs-atlas',
        operation: 'atlasTextToImage',
        prompt: 'Legacy omitted model world',
        references: [],
        options: { operation: 'auto' },
        parameters: {},
      })).digest('hex');
      await writeFile(
        path.join(reqDir, `spatial-world-${assetHash('legacy-auto-world-replaced')}.json`),
        JSON.stringify({ inputFingerprint: legacyAutoWorldFp, worldTaskId: 'dual_world_auto_legacy' }),
      );

      accountCatalogEmpty = false;
      cloudCatalogEmpty = false;
      replacementOnlyCatalog = true;
      clearOpenDesign3dDiscoveryCache();

      const legacyAutoResumed3d = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'legacy-auto-3d-replaced',
        capabilityId: '3d-asset',
        prompt: 'Legacy omitted model 3D',
        parameters: { slim: false },
      });
      assert.equal(legacyAutoResumed3d.result.taskId, 'dual_3d_auto_legacy');
      assert.equal(legacyAutoResumed3d.result.model, 'tripo-3.0');
      assert.equal(submitted3d.length, 1, 'pre-upgrade omitted-model 3D resume must not re-submit when default model is replaced');

      const legacyAutoResumedWorld = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'legacy-auto-world-replaced',
        capabilityId: '3d-world',
        prompt: 'Legacy omitted model world',
      });
      assert.equal(legacyAutoResumedWorld.result.taskId, 'dual_world_auto_legacy');
      assert.equal(legacyAutoResumedWorld.result.model, 'worldlabs-atlas');
      assert.equal(submittedWorld.length, 1, 'pre-upgrade omitted-model world resume must not re-submit when default model is replaced');

      // 4) Pre-upgrade omitted-model checkpoints for non-default Cloud models recover even after Account becomes preferred
      const legacyCloud3dFp = createHash('sha256').update(legacyStableJson({
        domain: '3d',
        provider: 'opendesign',
        modelId: 'cloud-custom-3d',
        operation: 'text_to_model',
        prompt: 'Legacy secondary provider 3D',
        references: [],
        options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
        parameters: { slim: false },
      })).digest('hex');
      await writeFile(
        path.join(reqDir, `spatial-3d-${assetHash('legacy-cloud-nondefault-3d')}.json`),
        JSON.stringify({ inputFingerprint: legacyCloud3dFp, baseTaskId: 'dual_3d_cloud_nondefault' }),
      );

      const legacyCloudWorldFp = createHash('sha256').update(legacyStableJson({
        domain: 'world',
        provider: 'opendesign',
        modelId: 'cloud-custom-world',
        operation: 'atlasTextToImage',
        prompt: 'Legacy secondary provider world',
        references: [],
        options: { operation: 'auto' },
        parameters: {},
      })).digest('hex');
      await writeFile(
        path.join(reqDir, `spatial-world-${assetHash('legacy-cloud-nondefault-world')}.json`),
        JSON.stringify({ inputFingerprint: legacyCloudWorldFp, worldTaskId: 'dual_world_cloud_nondefault' }),
      );

      replacementOnlyCatalog = false;
      splitNonDefaultCloudCatalog = true;
      clearOpenDesign3dDiscoveryCache();

      // Mismatched prompt on the secondary-provider legacy checkpoint must still fail with REQUEST_ID_CONFLICT
      await assert.rejects(
        api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'legacy-cloud-nondefault-3d',
          capabilityId: '3d-asset',
          prompt: 'Different prompt must conflict',
          parameters: { slim: false },
        }),
        /REQUEST_ID_CONFLICT/,
      );

      const legacyCloudResumed3d = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'legacy-cloud-nondefault-3d',
        capabilityId: '3d-asset',
        prompt: 'Legacy secondary provider 3D',
        parameters: { slim: false },
      });
      assert.equal(legacyCloudResumed3d.result.provider, 'opendesign');
      assert.equal(legacyCloudResumed3d.result.model, 'cloud-custom-3d');
      assert.equal(legacyCloudResumed3d.result.taskId, 'dual_3d_cloud_nondefault');
      assert.equal(polledAuthByTask.get('dual_3d_cloud_nondefault'), 'Bearer od-cloud-backup-key');
      assert.equal(submitted3d.length, 1, 'pre-upgrade secondary-provider 3D resume must not re-submit');

      const legacyCloudResumedWorld = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'legacy-cloud-nondefault-world',
        capabilityId: '3d-world',
        prompt: 'Legacy secondary provider world',
      });
      assert.equal(legacyCloudResumedWorld.result.provider, 'opendesign');
      assert.equal(legacyCloudResumedWorld.result.model, 'cloud-custom-world');
      assert.equal(legacyCloudResumedWorld.result.taskId, 'dual_world_cloud_nondefault');
      assert.equal(polledAuthByTask.get('dual_world_cloud_nondefault'), 'Bearer od-cloud-backup-key');
      assert.equal(submittedWorld.length, 1, 'pre-upgrade secondary-provider world resume must not re-submit');

      // 5) Provider-specific cache misses original non-default model while refreshed unfiltered discovery includes it
      clearOpenDesign3dDiscoveryCache();
      includeAccountRefreshedModels = false;
      await discoverOpenDesign3d(store, false, 'account');
      await discoverOpenDesignWorld(store, false, 'account');
      includeAccountRefreshedModels = true;
      await discoverOpenDesign3d(store, true);
      await discoverOpenDesignWorld(store, true);

      const legacyRefreshed3dFp = createHash('sha256').update(legacyStableJson({
        domain: '3d',
        provider: 'account',
        modelId: 'acct-refreshed-3d',
        operation: 'text_to_model',
        prompt: 'Legacy cache split 3D',
        references: [],
        options: { operation: 'auto', quality: 'hero-balanced', rigPreset: 'none' },
        parameters: { slim: false },
      })).digest('hex');
      await writeFile(
        path.join(reqDir, `spatial-3d-${assetHash('legacy-cache-split-3d')}.json`),
        JSON.stringify({ inputFingerprint: legacyRefreshed3dFp, baseTaskId: 'dual_3d_cache_split' }),
      );

      const legacyRefreshedWorldFp = createHash('sha256').update(legacyStableJson({
        domain: 'world',
        provider: 'account',
        modelId: 'acct-refreshed-world',
        operation: 'atlasTextToImage',
        prompt: 'Legacy cache split world',
        references: [],
        options: { operation: 'auto' },
        parameters: {},
      })).digest('hex');
      await writeFile(
        path.join(reqDir, `spatial-world-${assetHash('legacy-cache-split-world')}.json`),
        JSON.stringify({ inputFingerprint: legacyRefreshedWorldFp, worldTaskId: 'dual_world_cache_split' }),
      );

      const legacySplitResumed3d = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'legacy-cache-split-3d',
        capabilityId: '3d-asset',
        prompt: 'Legacy cache split 3D',
        parameters: { slim: false },
      });
      assert.equal(legacySplitResumed3d.result.provider, 'account');
      assert.equal(legacySplitResumed3d.result.model, 'acct-refreshed-3d');
      assert.equal(legacySplitResumed3d.result.taskId, 'dual_3d_cache_split');
      assert.equal(polledAuthByTask.get('dual_3d_cache_split'), 'Bearer acct-paid-control');
      assert.equal(submitted3d.length, 1, 'cache-split 3D resume must not re-submit');

      const legacySplitResumedWorld = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'legacy-cache-split-world',
        capabilityId: '3d-world',
        prompt: 'Legacy cache split world',
      });
      assert.equal(legacySplitResumedWorld.result.provider, 'account');
      assert.equal(legacySplitResumedWorld.result.model, 'acct-refreshed-world');
      assert.equal(legacySplitResumedWorld.result.taskId, 'dual_world_cache_split');
      assert.equal(polledAuthByTask.get('dual_world_cache_split'), 'Bearer acct-paid-control');
      assert.equal(submittedWorld.length, 1, 'cache-split world resume must not re-submit');
    } finally {
      clearOpenDesign3dDiscoveryCache();
      await gateway.close();
    }
  }));

test('resolveSpatialTaskTimeoutMs aligns with 3D timeout SSOT and ignores global image/audio timeout env', () => {
  assert.equal(resolveSpatialTaskTimeoutMs({}), DEFAULT_MODALITY_TIMEOUT_MS['3d']);
  assert.equal(resolveSpatialTaskTimeoutMs({}, undefined, 'world'), DEFAULT_MODALITY_TIMEOUT_MS.world);
  assert.equal(DEFAULT_MODALITY_TIMEOUT_MS['3d'], 15 * 60_000);

  // Global OPENMOTION_GENERATION_TIMEOUT_MS must NOT silently shrink 3D/World scripts.
  assert.equal(
    resolveSpatialTaskTimeoutMs({ OPENMOTION_GENERATION_TIMEOUT_MS: '45000' }),
    DEFAULT_MODALITY_TIMEOUT_MS['3d'],
  );

  // Modality-specific 3D env applies (>= 30s), while values below 30s are ignored.
  assert.equal(
    resolveSpatialTaskTimeoutMs({ OPENMOTION_GENERATION_TIMEOUT_3D_MS: '10000' }),
    DEFAULT_MODALITY_TIMEOUT_MS['3d'],
  );
  assert.equal(
    resolveSpatialTaskTimeoutMs({ OPENMOTION_GENERATION_TIMEOUT_3D_MS: '1020000' }),
    1_020_000,
  );

  // Legacy tripoTimeoutMs takes precedence over OPENMOTION_GENERATION_TIMEOUT_3D_MS.
  assert.equal(
    resolveSpatialTaskTimeoutMs({
      ...RuntimeEnv.childEnv({ tripoTimeoutMs: '1080000' }),
      OPENMOTION_GENERATION_TIMEOUT_3D_MS: '1020000',
    }),
    1_080_000,
  );
  // Invalid (< 30s) TRIPO override falls through to 3D modality env.
  assert.equal(
    resolveSpatialTaskTimeoutMs({
      ...RuntimeEnv.childEnv({ tripoTimeoutMs: '5000' }),
      OPENMOTION_GENERATION_TIMEOUT_3D_MS: '1020000',
    }),
    1_020_000,
  );

  // Explicit programmatic override wins (supports fast deterministic timeout tests).
  assert.equal(
    resolveSpatialTaskTimeoutMs(
      RuntimeEnv.childEnv({ tripoTimeoutMs: '1080000' }),
      { modalityTimeoutsMs: { '3d': 75 } },
    ),
    75,
  );
});

test('3D timeout returns structured GENERATION_TIMED_OUT with retrySafe=true and resumes same requestId without duplicate billing', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];
    gateway.options.pollMs = 10;
    gateway.options.modalityTimeoutsMs = { '3d': 45 };
    const glbBytes = makeTinyGlb();
    const submitted: any[] = [];
    let taskReady = false;

    gateway.options.fetcher = (async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('/api/v1/media/models')) {
        return new Response(JSON.stringify({
          models: [{ model: 'hy-3d-3.6', kind: '3d_generations', capabilities: {} }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (target.endsWith('/api/v1/media/3d/tasks') && init?.method === 'POST') {
        submitted.push(JSON.parse(String(init.body || '{}')));
        return new Response(JSON.stringify({ task_id: 'hy-3d-3.6~slow-task-1' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.includes('/api/v1/media/3d/tasks/hy-3d-3.6~slow-task-1/content')) {
        return new Response(new Uint8Array(glbBytes), {
          status: 200,
          headers: { 'Content-Type': 'model/gltf-binary' },
        });
      }
      if (target.includes('/api/v1/media/3d/tasks/hy-3d-3.6~slow-task-1')) {
        return new Response(JSON.stringify(taskReady
          ? {
              task_id: 'hy-3d-3.6~slow-task-1',
              status: 'succeeded',
              artifacts: [{ name: 'glb', format: 'glb', content_path: '/api/v1/media/3d/tasks/hy-3d-3.6~slow-task-1/content?artifact=glb' }],
            }
          : { task_id: 'hy-3d-3.6~slow-task-1', status: 'running' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as Fetcher;

    try {
      await gateway.configureProvider('opendesign', { apiKey: 'od_slow_hy3d', baseUrl: productionApi });

      let caught: any;
      try {
        await api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'slow-hy3d-timeout-resume',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Wooden crate',
          parameters: { slim: false },
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof Error, 'expected slow 3D run to time out');
      assert.equal(caught.code, 'GENERATION_TIMED_OUT');
      assert.equal(caught.retrySafe, true);
      assert.equal(caught.retryable, true);
      assert.match(caught.message, /same requestId.*checkpoint.*without duplicate billing/i);
      assert.equal(submitted.length, 1);

      // Remote finishes later; retrying with identical requestId resumes checkpoint without re-submitting.
      taskReady = true;
      gateway.options.modalityTimeoutsMs = { '3d': 5_000 };
      const resumed = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'slow-hy3d-timeout-resume',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        prompt: 'Wooden crate',
        parameters: { slim: false },
      });
      assert.equal(resumed.result.taskId, 'hy-3d-3.6~slow-task-1');
      assert.equal(submitted.length, 1, 'checkpoint resume after timeout must never submit a duplicate task');
    } finally {
      clearOpenDesign3dDiscoveryCache();
      await gateway.close();
    }
  }));

test('multi-step 3D rig_retarget shares one pipeline deadline and resumes cleanly at the next unsubmitted step', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];
    gateway.options.pollMs = 10;
    gateway.options.modalityTimeoutsMs = { '3d': 50 };
    const glbBytes = makeTinyGlb(['Idle']);
    const submittedOps: string[] = [];
    let basePolls = 0;

    gateway.options.fetcher = (async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('/api/v1/media/models')) {
        return new Response(JSON.stringify({
          models: [{ model: 'tripo-3.0', kind: '3d_generations', capabilities: {} }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (target.endsWith('/api/v1/media/3d/tasks') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        submittedOps.push(body.operation);
        return new Response(JSON.stringify({ task_id: `tripo_${body.operation}_1` }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.includes('/content')) {
        return new Response(new Uint8Array(glbBytes), {
          status: 200,
          headers: { 'Content-Type': 'model/gltf-binary' },
        });
      }
      if (target.includes('/api/v1/media/3d/tasks/tripo_text_to_model_1')) {
        basePolls++;
        // Hold base slightly past the 50ms total pipeline budget before succeeding so the shared deadline
        // is exhausted before rig can start.
        if (basePolls === 1) await new Promise(r => setTimeout(r, 70));
        return new Response(JSON.stringify({
          task_id: 'tripo_text_to_model_1',
          status: 'succeeded',
          artifacts: [{ name: 'pbr_model', format: 'glb', content_path: '/api/v1/media/3d/tasks/tripo_text_to_model_1/content?artifact=pbr_model' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (target.includes('/api/v1/media/3d/tasks/tripo_rig_1')) {
        return new Response(JSON.stringify({
          task_id: 'tripo_rig_1',
          status: 'succeeded',
          artifacts: [{ name: 'model', format: 'glb', content_path: '/api/v1/media/3d/tasks/tripo_rig_1/content?artifact=model' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (target.includes('/api/v1/media/3d/tasks/tripo_retarget_1')) {
        return new Response(JSON.stringify({
          task_id: 'tripo_retarget_1',
          status: 'succeeded',
          artifacts: [{ name: 'model', format: 'glb', content_path: '/api/v1/media/3d/tasks/tripo_retarget_1/content?artifact=model' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('Not Found', { status: 404 });
    }) as Fetcher;

    try {
      await gateway.configureProvider('opendesign', { apiKey: 'od_pipeline_deadline', baseUrl: productionApi });

      let caught: any;
      try {
        await api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'tripo-shared-deadline-1',
          capabilityId: '3d-asset',
          model: 'opendesign:tripo-3.0',
          prompt: 'Armored knight',
          options: { rigPreset: 'mixamo-idle' },
          parameters: { slim: false },
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof Error, 'expected pipeline deadline to halt before submitting rig');
      assert.equal(caught.code, 'GENERATION_TIMED_OUT');
      assert.equal(caught.retrySafe, true);
      assert.deepEqual(submittedOps, ['text_to_model'], 'must checkpoint completed base and stop before submitting rig once shared deadline expires');

      // Resuming with the same requestId skips base and finishes rig -> retarget cleanly.
      gateway.options.modalityTimeoutsMs = { '3d': 5_000 };
      const resumed = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'tripo-shared-deadline-1',
        capabilityId: '3d-asset',
        model: 'opendesign:tripo-3.0',
        prompt: 'Armored knight',
        options: { rigPreset: 'mixamo-idle' },
        parameters: { slim: false },
      });
      assert.equal(resumed.result.taskId, 'tripo_retarget_1');
      assert.deepEqual(submittedOps, ['text_to_model', 'rig', 'retarget'], 'resume must skip already-completed base step');
    } finally {
      clearOpenDesign3dDiscoveryCache();
      await gateway.close();
    }
  }));

test('hy-3d-3.6 discovery advertises only GLB formats accepted by preflight and chained base -> retopology clamps explicit face_count without injecting into retopology', () =>
  fixture(async store => {
    clearOpenDesign3dDiscoveryCache();
    const api = service(store);
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];
    gateway.options.pollMs = 1;
    const glbBytes = makeTinyGlb();
    const submitted: any[] = [];
    let taskSeq = 0;

    gateway.options.fetcher = (async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes('/api/v1/media/models')) {
        return new Response(JSON.stringify({
          models: [{ model: 'hy-3d-3.6', kind: '3d_generations', capabilities: {} }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (target.endsWith('/api/v1/media/3d/tasks') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        submitted.push(body);
        const taskId = `hy-3d-3.6~chain-${++taskSeq}`;
        return new Response(JSON.stringify({ task_id: taskId }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.includes('/content')) {
        return new Response(new Uint8Array(glbBytes), {
          status: 200,
          headers: { 'Content-Type': 'model/gltf-binary' },
        });
      }
      const match = /\/api\/v1\/media\/3d\/tasks\/([^/?]+)/.exec(target);
      if (match) {
        const id = decodeURIComponent(match[1]);
        return new Response(JSON.stringify({
          task_id: id,
          status: 'succeeded',
          artifacts: [{ name: 'glb', format: 'glb', content_path: `/api/v1/media/3d/tasks/${encodeURIComponent(id)}/content?artifact=glb` }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('Not Found', { status: 404 });
    }) as Fetcher;

    try {
      await gateway.configureProvider('opendesign', { apiKey: 'od_hy3d_chain', baseUrl: productionApi });

      // 1) Discovered format enums must only advertise values accepted by 3d-asset preflight (GLB only)
      const discovered = await api.call('openmotion_capability_discover', { action: 'models', modality: '3d' });
      const hy = discovered.catalogs[0].models.find((m: any) => m.modelId === 'hy-3d-3.6');
      assert.deepEqual(hy.parameters.find((p: any) => p.key === 'result_format')?.enum, ['GLB']);
      assert.deepEqual(hy.parameters.find((p: any) => p.key === 'format')?.enum, ['GLB']);
      assert.deepEqual(hy.parameters.find((p: any) => p.key === 'face_level')?.enum, ['low', 'medium', 'high']);

      // Every advertised result_format / format value succeeds in dryRun preflight
      for (const fmt of hy.parameters.find((p: any) => p.key === 'result_format').enum) {
        const dryBase = await api.call('openmotion_capability_run', {
          action: 'run',
          dryRun: true,
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Crate',
          parameters: { result_format: fmt },
        });
        assert.equal(dryBase.dryRun, true);
      }
      for (const fmt of hy.parameters.find((p: any) => p.key === 'format').enum) {
        const dryConvert = await api.call('openmotion_capability_run', {
          action: 'run',
          dryRun: true,
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          parameters: { operation: 'format', format: fmt, original_model_task_id: 'hy-3d-3.6~chain-1' },
        });
        assert.equal(dryConvert.dryRun, true);
      }

      // Invalid contract enum / boolean parameters must be rejected locally in dryRun with 0 upstream submissions
      await assert.rejects(
        () => api.call('openmotion_capability_run', {
          action: 'run',
          dryRun: true,
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Crate',
          parameters: { tex_res: '128000' },
        }),
        /parameters\.tex_res.*2k, 4k, 8k/,
      );
      await assert.rejects(
        () => api.call('openmotion_capability_run', {
          action: 'run',
          dryRun: true,
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          prompt: 'Crate',
          parameters: { enable_pbr: 'invalid' },
        }),
        /parameters\.enable_pbr.*boolean/,
      );
      await assert.rejects(
        () => api.call('openmotion_capability_run', {
          action: 'run',
          dryRun: true,
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          parameters: { operation: 'retopology', original_model_task_id: 'hy-3d-3.6~chain-1', face_level: 'ultra' },
        }),
        /parameters\.face_level.*low, medium, high/,
      );
      // Valid contract parameters + oversized face_count must echo the effective browser-clamped face_count in dryRun
      const dryClamped = await api.call('openmotion_capability_run', {
        action: 'run',
        dryRun: true,
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        prompt: 'Crate',
        parameters: { tex_res: '4k', enable_pbr: true, face_count: 999_999_999 },
      });
      assert.equal(dryClamped.dryRun, true);
      assert.equal(dryClamped.effectiveParameters?.operation, 'text_to_model');
      assert.equal(dryClamped.effectiveParameters?.face_count, 30000);
      assert.equal(dryClamped.effectiveParameters?.tex_res, '4k');
      assert.equal(dryClamped.effectiveParameters?.enable_pbr, true);
      assert.equal(submitted.length, 0, 'dryRun checks must never submit upstream tasks');

      // 2) Chained base -> retopology:
      //    - Base omits face_count -> injects browser-safe 10,000
      const baseRes = await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-chain-base-1',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        prompt: 'Low-poly lantern',
        parameters: { slim: false },
      });
      assert.equal(submitted[0].operation, 'text_to_model');
      assert.equal(submitted[0].parameters.face_count, 10000);

      //    - Chained retopology omits face_count -> does NOT inject bogus face_count into hy-3d-retopology
      await api.call('openmotion_capability_run', {
        action: 'run',
        requestId: 'hy3d-chain-retopo-clean',
        capabilityId: '3d-asset',
        model: 'opendesign:hy-3d-3.6',
        parameters: {
          operation: 'retopology',
          original_model_task_id: baseRes.result.taskId,
          face_level: 'low',
          slim: false,
        },
      });
      assert.equal(submitted[1].operation, 'retopology');
      assert.equal('face_count' in submitted[1].parameters, false, 'omitted face_count must not be injected into hy-3d-retopology');
      assert.equal(submitted[1].parameters.face_level, 'low');

      //    - Chained non-base ops (retopology / uv) with explicit face_count -> rejected locally before submitting upstream
      const submittedBeforeReject = submitted.length;
      await assert.rejects(
        () => api.call('openmotion_capability_run', {
          action: 'run',
          requestId: 'hy3d-chain-retopo-reject-face-count',
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          parameters: {
            operation: 'retopology',
            original_model_task_id: baseRes.result.taskId,
            face_count: 500000,
            slim: false,
          },
        }),
        /parameters\.face_count is only supported for base generation operations.*face_level/i,
      );
      await assert.rejects(
        () => api.call('openmotion_capability_run', {
          action: 'run',
          dryRun: true,
          capabilityId: '3d-asset',
          model: 'opendesign:hy-3d-3.6',
          parameters: {
            operation: 'uv',
            original_model_task_id: baseRes.result.taskId,
            face_count: 10000,
          },
        }),
        /parameters\.face_count is only supported for base generation operations.*operation=uv/i,
      );
      assert.equal(submitted.length, submittedBeforeReject, 'non-base ops with face_count must fail locally with zero upstream calls');
    } finally {
      clearOpenDesign3dDiscoveryCache();
      await gateway.close();
    }
  }));
