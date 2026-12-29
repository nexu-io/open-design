import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  extractPilotMediaGenerationEvent,
  extractPilotMediaGenerationEvents,
} from '../../gateway/cloud/pilot/media-tracking.ts';
import {
  designScenarioToV2WorkSubCategory,
  designScenarioToV2WorkType,
  type CloudBridgeGenerationFinishedEvent,
} from '../../shared/cloud-tracking-bridge.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { agentChatProjects } from '../../src/db/schema/agent-conversations.ts';
import { designProjects } from '../../src/db/schema/design-projects.ts';
import { workspaceGames } from '../../src/db/schema/games.ts';
import { projects } from '../../src/db/schema/projects.ts';
import {
  resolveCloudProjectMediaAttribution,
  resolveMediaGenerateTrackingAttribution,
} from '../../src/services/media-tracking-attribution.ts';
import {
  trackingTurnRuns,
  trackingWorks,
  workFeedback,
  workUsableMilestones,
} from '../../src/db/schema/tracking-v2.ts';
import {
  enrichTurnArchiveRecordsForLabeling,
  runOfflineTurnLabelingBatch,
} from '../../src/services/turn-labeler.ts';
import {
  TurnColdArchiveService,
  type ColdArchiveStorageBackend,
  type TurnColdArchiveRecord,
} from '../../src/services/turn-cold-archive.ts';
import { WorkUsableMilestoneService } from '../../src/services/work-usable-milestones.ts';
import { deterministicV2EventId, validateV2Event } from '../../tracking/v2/contract.ts';

function createPosthogCapture() {
  const events: Array<{ event: string; uuid?: string; distinct_id?: string; properties: Record<string, unknown> }> = [];
  const fetchFn: typeof fetch = async (_url, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as {
      batch?: Array<{ event: string; uuid?: string; distinct_id?: string; properties: Record<string, unknown> }>;
    };
    if (Array.isArray(parsed.batch)) {
      events.push(...parsed.batch);
    }
    return new Response(JSON.stringify({ status: 1 }), { status: 200 });
  };
  return { events, fetchFn };
}

function createFakeProjectDb(fixtures: {
  chatProjects?: Array<{ studio: string }>;
  designs?: Array<{ data: Record<string, unknown> }>;
  games?: Array<{ gameId: string }>;
  motionProjects?: Array<{ id: string }>;
}) {
  return {
    select() {
      return {
        from(table: unknown) {
          return {
            where() {
              return {
                async limit() {
                  if (table === agentChatProjects) return fixtures.chatProjects ?? [];
                  if (table === designProjects) return fixtures.designs ?? [];
                  if (table === workspaceGames) return fixtures.games ?? [];
                  if (table === projects) return fixtures.motionProjects ?? [];
                  return [];
                },
              };
            },
          };
        },
      };
    },
  };
}

describe('OpenDesign Tracking v2 — Design work types & milestone dedup', () => {
  it('maps every Design Studio scenario to its canonical v2 work_type', () => {
    assert.equal(designScenarioToV2WorkType('deck'), 'ppt');
    assert.equal(designScenarioToV2WorkType('slides'), 'ppt');
    assert.equal(designScenarioToV2WorkType('ppt'), 'ppt');
    assert.equal(designScenarioToV2WorkType('web-clone'), 'website');
    assert.equal(designScenarioToV2WorkType('website'), 'website');
    assert.equal(designScenarioToV2WorkType('prototype'), 'prototype');
    assert.equal(designScenarioToV2WorkType('mobile-app'), 'prototype');
    assert.equal(designScenarioToV2WorkType('live-artifact'), 'prototype');
    assert.equal(designScenarioToV2WorkType('webgl'), 'prototype');
    assert.equal(designScenarioToV2WorkType('document'), 'design');
    assert.equal(designScenarioToV2WorkType('poster'), 'design');
    assert.equal(designScenarioToV2WorkType(undefined), 'design');
  });

  it('deduplicates work_usable_reached per design revision across verify() and delivery', async () => {
    const milestones = new WorkUsableMilestoneService(null);
    await milestones.recordWorkCreated({
      workId: 'design-work-1',
      workType: 'ppt',
      studio: 'design',
      createMode: 'brief',
    });

    const first = await milestones.recordUsableReached({
      workId: 'design-work-1',
      workType: 'ppt',
      dedupKey: 'design:rev-abc',
      verification: 'preview_verified',
      hasManualEdit: false,
      chatId: 'chat-1',
      turnId: 'turn-1',
    });
    const duplicate = await milestones.recordUsableReached({
      workId: 'design-work-1',
      workType: 'ppt',
      dedupKey: 'design:rev-abc',
      verification: 'preview_verified',
      hasManualEdit: false,
      chatId: 'chat-1',
      turnId: 'turn-1',
    });
    const nextRevision = await milestones.recordUsableReached({
      workId: 'design-work-1',
      workType: 'ppt',
      dedupKey: 'design:rev-def',
      verification: 'preview_verified',
      hasManualEdit: false,
      chatId: 'chat-1',
      turnId: 'turn-2',
    });

    assert.equal(first.inserted, true);
    assert.equal(first.usableSeq, 1);
    assert.equal(duplicate.inserted, false);
    assert.equal(duplicate.usableSeq, 1);
    assert.equal(nextRevision.inserted, true);
    assert.equal(nextRevision.usableSeq, 2);
  });
});

describe('OpenDesign Tracking v2 — 3-bucket media generation attribution', () => {
  it('resolves in-project media attribution across Game, Design, and Motion stores for user, external_client, and Pilot callers', async () => {
    const wsId = '11111111-1111-4111-8111-111111111111';
    const userId = '22222222-2222-4222-8222-222222222222';
    const gameUuid = '33333333-3333-4333-8333-333333333333';
    const deckUuid = '44444444-4444-4444-8444-444444444444';
    const protoUuid = '55555555-5555-4555-8555-555555555555';
    const motionUuid = '66666666-6666-4666-8666-666666666666';

    // Direct user / external_client call with a Game projectId (no chatId, no explicit studio/workType)
    const userGameDb = createFakeProjectDb({ games: [{ gameId: gameUuid }] });
    const resolvedUserGame = await resolveCloudProjectMediaAttribution(userGameDb, {
      workspaceId: wsId,
      userId,
      projectId: gameUuid,
    });
    assert.deepEqual(resolvedUserGame, { studio: 'game', workType: 'game' });
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: gameUuid,
        resolvedProject: resolvedUserGame,
      }),
      { studio: 'game', workType: 'game' },
    );

    // Direct external_client call with a non-UUID Game slug
    const slugGameDb = createFakeProjectDb({ games: [{ gameId: 'neon-runner' }] });
    const resolvedSlugGame = await resolveCloudProjectMediaAttribution(slugGameDb, {
      workspaceId: wsId,
      userId,
      projectId: 'neon-runner',
    });
    assert.deepEqual(resolvedSlugGame, { studio: 'game', workType: 'game' });
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'external_client',
        isPilotTurn: false,
        projectId: 'neon-runner',
        resolvedProject: resolvedSlugGame,
      }),
      { studio: 'game', workType: 'game' },
    );

    // External MCP / direct user call with a Design PPT projectId (no chatId)
    const externalDeckDb = createFakeProjectDb({ designs: [{ data: { scenario: 'deck' } }] });
    const resolvedExternalDeck = await resolveCloudProjectMediaAttribution(externalDeckDb, {
      workspaceId: wsId,
      userId,
      projectId: deckUuid,
    });
    assert.deepEqual(resolvedExternalDeck, { studio: 'design', workType: 'ppt' });
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'external_client',
        isPilotTurn: false,
        projectId: deckUuid,
        resolvedProject: resolvedExternalDeck,
      }),
      { studio: 'design', workType: 'ppt' },
    );

    // Direct user call with a Design Prototype projectId
    const userProtoDb = createFakeProjectDb({ designs: [{ data: { scenario: 'prototype' } }] });
    const resolvedUserProto = await resolveCloudProjectMediaAttribution(userProtoDb, {
      workspaceId: wsId,
      userId,
      projectId: protoUuid,
    });
    assert.deepEqual(resolvedUserProto, { studio: 'design', workType: 'prototype' });
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: protoUuid,
        resolvedProject: resolvedUserProto,
      }),
      { studio: 'design', workType: 'prototype' },
    );

    // Direct user call with a Motion projectId
    const motionDb = createFakeProjectDb({ motionProjects: [{ id: motionUuid }] });
    const resolvedMotion = await resolveCloudProjectMediaAttribution(motionDb, {
      workspaceId: wsId,
      userId,
      projectId: motionUuid,
    });
    assert.deepEqual(resolvedMotion, { studio: 'motion', workType: 'motion' });

    // Pilot turn with chat binding resolves chat-bound Design project scenario
    const pilotChatDb = createFakeProjectDb({
      chatProjects: [{ studio: 'design' }],
      designs: [{ data: { scenario: 'web-clone' } }],
    });
    const resolvedPilotWeb = await resolveCloudProjectMediaAttribution(pilotChatDb, {
      workspaceId: wsId,
      userId,
      projectId: deckUuid,
      chatId: 'chat-pilot-web',
    });
    assert.deepEqual(resolvedPilotWeb, { studio: 'design', workType: 'website' });
  });

  it('separates /api/media/generate across UI/API standalone, Pilot standalone, and in-project media', () => {
    // Bucket 1: Direct UI / API standalone image generation (no projectId)
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: null,
      }),
      { studio: 'none', workType: 'none' },
    );

    // Bucket 1: External MCP standalone image generation (no projectId)
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'external_client',
        isPilotTurn: false,
        projectId: null,
      }),
      { studio: 'none', workType: 'none' },
    );

    // Bucket 3: Direct UI Motion project asset generation (fallback when resolvedProject absent)
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: 'motion-proj-1',
      }),
      { studio: 'motion', workType: 'motion' },
    );

    // Bucket 3: Direct UI call with explicit studio='game' and no explicit workType
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: 'game-proj-1',
        explicitStudio: 'game',
      }),
      { studio: 'game', workType: 'game' },
    );

    // Bucket 2: Cloud SuperAgent (Pilot) standalone image/audio generation (NO projectId) — must NOT default to game
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'own_agent',
        isPilotTurn: true,
        projectId: null,
      }),
      { studio: 'super_agent', workType: 'none' },
    );

    // Bucket 3: Cloud SuperAgent (Pilot) generating assets for a bound Game or PPT project
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'own_agent',
        isPilotTurn: true,
        projectId: 'game-proj-1',
        resolvedProject: { studio: 'game', workType: 'game' },
      }),
      { studio: 'game', workType: 'game' },
    );
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'own_agent',
        isPilotTurn: true,
        projectId: 'ppt-proj-1',
        resolvedProject: { studio: 'design', workType: 'ppt' },
      }),
      { studio: 'design', workType: 'ppt' },
    );

    // Explicit caller overrides remain authoritative
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'own_agent',
        isPilotTurn: true,
        projectId: null,
        explicitStudio: 'design',
        explicitWorkType: 'prototype',
      }),
      { studio: 'design', workType: 'prototype' },
    );
  });

  it('extracts Pilot built-in generate_media and Kernel v2 media tools across standalone vs in-project and error buckets', async () => {
    // Bucket 2: Standalone SuperAgent image generation (no bound project)
    const standaloneImage = extractPilotMediaGenerationEvent({
      callId: 'call-img-1',
      tool: 'generate_media',
      args: { kind: 'image', model: 'google/imagen-4', prompt: 'snowy mountain climber with secret sk_live_abc123' },
      output: { path: 'exports/mountain.png', bytes: 42000, mimeType: 'image/png', format: 'png', kind: 'image', model: 'google/imagen-4' },
      ok: true,
      durationMs: 3200,
      chatId: 'chat-standalone',
      turnId: 'og-turn:chat-standalone:req-1',
      traceId: 'trace-img-1',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.ok(standaloneImage);
    assert.equal(standaloneImage.caller, 'own_agent');
    assert.equal(standaloneImage.modality, 'image');
    assert.equal(standaloneImage.modelProvider, 'google');
    assert.equal(standaloneImage.modelId, 'google/imagen-4');
    assert.equal(standaloneImage.workId, undefined);
    assert.equal(standaloneImage.workType, 'none');
    assert.equal(standaloneImage.studio, 'super_agent');
    assert.equal(standaloneImage.outcome, 'success');
    assert.equal(standaloneImage.generationId, 'pilot:call-img-1');

    // Bucket 3: Pilot generating BGM audio while building a Game
    const gameAudio = extractPilotMediaGenerationEvent({
      callId: 'call-bgm-1',
      tool: 'generate_media',
      args: { kind: 'audio_music', model: 'elevenlabs/music-v1', path: 'assets/bgm.mp3' },
      output: { path: 'assets/bgm.mp3', bytes: 88000, mimeType: 'audio/mpeg', format: 'mp3', kind: 'audio_music', model: 'elevenlabs/music-v1' },
      ok: true,
      durationMs: 5400,
      chatId: 'chat-game-1',
      turnId: 'og-turn:chat-game-1:req-2',
      boundProjects: [{ projectId: 'game-42', studio: 'game', access: 'rw' }],
      activeArtifacts: [],
    });
    assert.ok(gameAudio);
    assert.equal(gameAudio.modality, 'audio');
    assert.equal(gameAudio.capabilityId, 'audio_music');
    assert.equal(gameAudio.workId, 'game-42');
    assert.equal(gameAudio.workType, 'game');
    assert.equal(gameAudio.studio, 'game');

    // Bucket 3: Pilot writing image into mounted PPT project directory
    const pptImage = extractPilotMediaGenerationEvent({
      callId: 'call-ppt-1',
      tool: 'generate_media',
      args: { kind: 'image', model: 'flux-pro', path: '/workspace/projects/deck-7/assets/cover.webp' },
      output: { path: '/workspace/projects/deck-7/assets/cover.webp', bytes: 12000, mimeType: 'image/webp', format: 'webp', kind: 'image', model: 'flux-pro' },
      ok: true,
      durationMs: 2100,
      chatId: 'chat-multi',
      turnId: 'og-turn:chat-multi:req-3',
      boundProjects: [
        { projectId: 'game-42', studio: 'game', access: 'ro' },
        { projectId: 'deck-7', studio: 'design', scenario: 'deck', access: 'rw' },
      ],
      activeArtifacts: [],
    });
    assert.ok(pptImage);
    assert.equal(pptImage.workId, 'deck-7');
    assert.equal(pptImage.workType, 'ppt');
    assert.equal(pptImage.studio, 'design');

    // Bucket 2 override: Explicit /workspace/exports path stays standalone even if a game was mounted earlier
    const exportStandalone = extractPilotMediaGenerationEvent({
      callId: 'call-exp-1',
      tool: 'generate_media',
      args: { kind: 'image', model: 'google/imagen-4', path: '/workspace/exports/standalone.png' },
      output: { path: '/workspace/exports/standalone.png', bytes: 9000, mimeType: 'image/png', format: 'png', kind: 'image', model: 'google/imagen-4' },
      ok: true,
      durationMs: 1800,
      chatId: 'chat-multi',
      boundProjects: [{ projectId: 'game-42', studio: 'game', access: 'rw' }],
      activeArtifacts: [],
    });
    assert.ok(exportStandalone);
    assert.equal(exportStandalone.workId, undefined);
    assert.equal(exportStandalone.workType, 'none');
    assert.equal(exportStandalone.studio, 'super_agent');

    // Failure classifications (storage save crash, quota, policy, validation, cancellation)
    const storageFail = extractPilotMediaGenerationEvent({
      callId: 'call-err-save',
      tool: 'generate_media',
      args: { kind: 'image', model: 'google/imagen-4' },
      output: '[media_error:other] Failed to create assets directory in project (EACCES).',
      ok: false,
      durationMs: 900,
      chatId: 'chat-standalone',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(storageFail?.outcome, 'failure');
    assert.equal(storageFail?.failureStage, 'save');
    assert.equal(storageFail?.failureCode, 'storage_failed');
    assert.equal(storageFail?.failureCategory, 'infra');

    const quotaFail = extractPilotMediaGenerationEvent({
      callId: 'call-err-quota',
      tool: 'generate_media',
      args: { kind: 'audio_sound_effects', model: 'elevenlabs/sfx' },
      output: '[media_error:insufficient_quota] Not enough credits.',
      ok: false,
      durationMs: 400,
      chatId: 'chat-standalone',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(quotaFail?.modality, 'audio');
    assert.equal(quotaFail?.capabilityId, 'audio_sound_effects');
    assert.equal(quotaFail?.failureCode, 'insufficient_balance');
    assert.equal(quotaFail?.failureCategory, 'user');

    const policyFail = extractPilotMediaGenerationEvent({
      callId: 'call-err-policy',
      tool: 'generate_media',
      args: { kind: 'image', model: 'google/imagen-4' },
      output: '[media_error:content_policy_violation] Blocked by safety policy.',
      ok: false,
      durationMs: 1100,
      chatId: 'chat-standalone',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(policyFail?.failureCode, 'policy_blocked');
    assert.equal(policyFail?.failureCategory, 'policy');

    // Kernel v2 Pilot built-in tools: dryRun, queued submission, and asr-transcribe emit nothing
    assert.deepEqual(
      extractPilotMediaGenerationEvents({
        callId: 'call-k2-dry',
        tool: 'opendesign_capability_run',
        args: { dryRun: true, modality: 'image', capabilityId: 'text-to-image' },
        output: { ok: true, dryRun: true, estimatedCostUsd: 0.04 },
        ok: true,
        durationMs: 80,
        chatId: 'chat-standalone',
        boundProjects: [],
        activeArtifacts: [],
      }),
      [],
    );
    assert.deepEqual(
      extractPilotMediaGenerationEvents({
        callId: 'call-k2-queued',
        tool: 'opendesign_capability_run',
        args: { requestId: 'req-img-1', modality: 'image', capabilityId: 'text-to-image', filename: 'assets/hero.png' },
        output: { ok: true, job: { id: 'job-img-1', state: 'queued', modality: 'image', capabilityId: 'text-to-image' } },
        ok: true,
        durationMs: 150,
        chatId: 'chat-game-1',
        boundProjects: [{ projectId: 'game-42', studio: 'game', access: 'rw' }],
        activeArtifacts: [],
      }),
      [],
    );
    assert.deepEqual(
      extractPilotMediaGenerationEvents({
        callId: 'call-k2-asr',
        tool: 'opendesign_job_read',
        args: { action: 'wait_all', jobIds: ['job-asr-1'] },
        output: { ok: true, jobs: [{ id: 'job-asr-1', state: 'completed', capabilityId: 'asr-transcribe', modality: 'audio' }] },
        ok: true,
        durationMs: 500,
        chatId: 'chat-standalone',
        boundProjects: [],
        activeArtifacts: [],
      }),
      [],
    );

    // Kernel v2 Pilot built-in wait_all batch emits 1 deterministic event per completed job (image + audio)
    const batchEvents = extractPilotMediaGenerationEvents({
      callId: 'call-k2-wait',
      tool: 'opendesign_job_read',
      args: { action: 'wait_all', jobIds: ['job-img-1', 'job-bgm-1'] },
      output: {
        ok: true,
        jobs: [
          {
            id: 'job-img-1',
            requestId: 'req-img-1',
            state: 'completed',
            modality: 'image',
            capabilityId: 'text-to-image',
            model: 'google/imagen-4',
            path: 'assets/hero.png',
            mimeType: 'image/png',
            createdAt: 1000,
            updatedAt: 4200,
          },
          {
            id: 'job-bgm-1',
            requestId: 'req-bgm-1',
            state: 'completed',
            modality: 'audio',
            capabilityId: 'music',
            model: 'elevenlabs/music-v1',
            path: 'assets/bgm.mp3',
            mimeType: 'audio/mpeg',
            createdAt: 1000,
            updatedAt: 6500,
          },
        ],
      },
      ok: true,
      durationMs: 5500,
      chatId: 'chat-game-1',
      turnId: 'og-turn:chat-game-1:req-k2',
      boundProjects: [{ projectId: 'game-42', studio: 'game', access: 'rw' }],
      activeArtifacts: [],
    });
    assert.equal(batchEvents.length, 2);
    assert.equal(batchEvents[0]!.generationId, 'pilot:job:job-img-1');
    assert.equal(batchEvents[0]!.modality, 'image');
    assert.equal(batchEvents[0]!.capabilityId, 'text-to-image');
    assert.equal(batchEvents[0]!.durationMs, 3200);
    assert.equal(batchEvents[0]!.workType, 'game');
    assert.equal(batchEvents[0]!.studio, 'game');
    assert.equal(batchEvents[0]!.workId, 'game-42');

    assert.equal(batchEvents[1]!.generationId, 'pilot:job:job-bgm-1');
    assert.equal(batchEvents[1]!.modality, 'audio');
    assert.equal(batchEvents[1]!.capabilityId, 'music');
    assert.equal(batchEvents[1]!.durationMs, 5500);
    assert.equal(batchEvents[1]!.workType, 'game');

    // Kernel v2 Pilot built-in immediate submission failure (PAID_GENERATION_FORBIDDEN)
    const forbiddenEvents = extractPilotMediaGenerationEvents({
      callId: 'call-k2-forbidden',
      tool: 'opendesign_capability_run',
      args: { requestId: 'req-forbid-1', modality: 'image', capabilityId: 'text-to-image' },
      output: { ok: false, code: 'PAID_GENERATION_FORBIDDEN', error: 'Paid media generation is forbidden for this turn.' },
      ok: false,
      durationMs: 90,
      chatId: 'chat-standalone',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(forbiddenEvents.length, 1);
    assert.equal(forbiddenEvents[0]!.generationId, 'pilot:job:req-forbid-1');
    assert.equal(forbiddenEvents[0]!.outcome, 'failure');
    assert.equal(forbiddenEvents[0]!.failureCode, 'entitlement_required');
    assert.equal(forbiddenEvents[0]!.workType, 'none');
    assert.equal(forbiddenEvents[0]!.studio, 'super_agent');

    // Kernel v2 Pilot built-in cancel via opendesign_job_write
    const cancelEvents = extractPilotMediaGenerationEvents({
      callId: 'call-k2-cancel',
      tool: 'opendesign_job_write',
      args: { action: 'cancel', jobId: 'job-cancel-1' },
      output: { ok: true, job: { id: 'job-cancel-1', state: 'cancelled', modality: 'image', capabilityId: 'text-to-image' } },
      ok: true,
      durationMs: 120,
      chatId: 'chat-standalone',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(cancelEvents.length, 1);
    assert.equal(cancelEvents[0]!.generationId, 'pilot:job:job-cancel-1');
    assert.equal(cancelEvents[0]!.outcome, 'cancelled');

    // Unrelated workspace tools must emit nothing (zero double-counting)
    assert.deepEqual(
      extractPilotMediaGenerationEvents({
        callId: 'call-other-1',
        tool: 'opendesign_asset_write',
        args: { action: 'import', modality: 'image' },
        output: { ok: true },
        ok: true,
        durationMs: 100,
        chatId: 'chat-standalone',
        boundProjects: [],
        activeArtifacts: [],
      }),
      [],
    );

    // End-to-end validation through real createCloudTracking & validateV2Event (L1 server envelope + dedup)
    const capture = createPosthogCapture();
    const tracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_TRACKING_ENV: 'test',
        APP_POSTHOG_TOKEN: ['phc', 'testtoken123456'].join('_'),
      },
      { posthogFetch: capture.fetchFn },
    );

    const emit = (ev: CloudBridgeGenerationFinishedEvent) =>
      tracking.trackGenerationFinished(
        {
          accountId: 'acc-media-1',
          workspaceId: 'ws-media-1',
          workspaceType: 'personal',
          studio: ev.studio,
          workType: ev.workType,
          surface: ev.surface ?? 'cloud_web',
          traceId: ev.traceId ?? ev.generationId,
        },
        {
          generation_id: ev.generationId,
          attempt_no: ev.attemptNo,
          modality: ev.modality,
          model_id: ev.modelId,
          model_provider: ev.modelProvider,
          ...(ev.capabilityId ? { capability_id: ev.capabilityId } : {}),
          billing_route: ev.billingRoute,
          caller: ev.caller,
          outcome: ev.outcome,
          ...(ev.failureStage ? { failure_stage: ev.failureStage } : {}),
          ...(ev.failureCode ? { failure_code: ev.failureCode } : {}),
          ...(ev.failureCategory ? { failure_category: ev.failureCategory } : {}),
          duration_ms: ev.durationMs,
          ...(ev.workId ? { work_id: ev.workId } : {}),
          ...(ev.chatId ? { chat_id: ev.chatId } : {}),
          ...(ev.turnId ? { turn_id: ev.turnId } : {}),
        },
      );

    assert.equal(emit(standaloneImage), true);
    assert.equal(emit(gameAudio), true);
    assert.equal(emit(storageFail!), true);
    assert.equal(emit(batchEvents[0]!), true);
    await tracking.shutdown({ timeoutMs: 2000 });

    assert.equal(capture.events.length, 4);
    for (const captured of capture.events) {
      assert.equal(captured.event, 'generation_finished');
      assert.equal(captured.properties.emitter, 'server');
      assert.equal(captured.properties.schema_version, 2);
      assert.equal(captured.properties.is_bot, false);
      assert.equal(captured.properties.country, null);
      assert.equal(captured.properties.browser, null);
      assert.ok(typeof captured.properties.trace_id === 'string' && captured.properties.trace_id.length > 0);
      // Zero prompt/secret/cost leaks
      assert.equal(JSON.stringify(captured.properties).includes('sk_live_'), false);
      assert.equal(JSON.stringify(captured.properties).includes('snowy mountain'), false);
      assert.equal(captured.properties.amount_usd, undefined);
      assert.equal(captured.properties.$insert_id, captured.uuid);
      assert.equal(captured.properties.$geoip_disable, true);
      const flatEvent = Object.fromEntries(
        Object.entries(captured.properties).filter(([k]) => !k.startsWith('$')),
      );
      const check = validateV2Event({
        ...flatEvent,
        event_id: captured.uuid!,
        event_name: captured.event,
        distinct_id: captured.distinct_id!,
      });
      assert.equal(check.ok, true, `v2 contract validation failed: ${check.errors.join('; ')}`);
    }

    assert.equal(
      capture.events[0]!.uuid,
      deterministicV2EventId('generation_finished', 'pilot:call-img-1', 1),
    );
    assert.equal(capture.events[0]!.properties.work_type, 'none');
    assert.equal(capture.events[0]!.properties.studio, 'super_agent');
    assert.equal(capture.events[0]!.properties.capability_id, undefined);
    assert.equal(capture.events[1]!.properties.work_type, 'game');
    assert.equal(capture.events[1]!.properties.work_id, 'game-42');
    assert.equal(capture.events[1]!.properties.capability_id, 'audio_music');
    assert.equal(
      capture.events[3]!.uuid,
      deterministicV2EventId('generation_finished', 'pilot:job:job-img-1', 1),
    );
    assert.equal(capture.events[3]!.properties.capability_id, 'text_to_image');
  });

  it('aligns Pilot media failure classification and forwards upstream_error_code without leaking internal codes', async () => {
    // 1. Numeric "429" inside message/ID must NOT trigger rate_limited/user
    const fake429Text = extractPilotMediaGenerationEvents({
      callId: 'call-k2-fake429',
      tool: 'opendesign_capability_run',
      args: { requestId: 'req-429-1', modality: '3d', capabilityId: 'text-to-3d', model: 'hunyuan/hy-3d-3.6' },
      output: {
        ok: false,
        code: 'capability_run_failed',
        error: 'Job mit_429001 failed after 429ms in local capability runner',
      },
      ok: false,
      durationMs: 429,
      chatId: 'chat-3d',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(fake429Text.length, 1);
    assert.equal(fake429Text[0]!.failureCode, 'unknown_error');
    assert.equal(fake429Text[0]!.failureCategory, 'product');
    assert.equal(fake429Text[0]!.upstreamErrorCode, undefined);

    // 2. Explicit tier_limit_exceeded -> user; provider_concurrency_exceeded & httpStatus 429 -> upstream
    const tierLimit = extractPilotMediaGenerationEvents({
      callId: 'call-k2-tier',
      tool: 'opendesign_job_read',
      args: { action: 'wait_all', jobIds: ['job-tier-1'] },
      output: {
        ok: true,
        jobs: [{
          id: 'job-tier-1',
          state: 'failed',
          modality: 'image',
          model: 'google/nano-banana-3-lite',
          errorCode: 'tier_limit_exceeded',
          remoteTaskId: 'mit_tier_001',
          error: 'Tier limit reached',
        }],
      },
      ok: true,
      durationMs: 300,
      chatId: 'chat-img',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(tierLimit[0]!.failureCode, 'rate_limited');
    assert.equal(tierLimit[0]!.failureCategory, 'user');
    assert.equal(tierLimit[0]!.upstreamErrorCode, 'tier_limit_exceeded');

    const upstream429 = extractPilotMediaGenerationEvents({
      callId: 'call-k2-up429',
      tool: 'opendesign_capability_run',
      args: { requestId: 'req-up429', modality: 'image', capabilityId: 'text-to-image', model: 'google/nano-banana-3-lite' },
      output: { ok: false, httpStatus: 429, error: 'Too many upstream requests' },
      ok: false,
      durationMs: 250,
      chatId: 'chat-img',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(upstream429[0]!.failureCode, 'rate_limited');
    assert.equal(upstream429[0]!.failureCategory, 'upstream');
    assert.equal(upstream429[0]!.upstreamErrorCode, 'http_429');

    // 3. Download failure -> infra; media_api_disabled -> internal_error/infra; upstream 502 -> upstream_error/upstream + http_502
    const downloadFail = extractPilotMediaGenerationEvent({
      callId: 'call-dl-1',
      tool: 'generate_media',
      args: { kind: 'image', model: 'bytedance/seedream-5.0-flash' },
      output: { error: 'Download failed from upstream CDN', taskId: 'mit_dl_001' },
      ok: false,
      durationMs: 800,
      chatId: 'chat-dl',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(downloadFail?.failureStage, 'download');
    assert.equal(downloadFail?.failureCode, 'download_failed');
    assert.equal(downloadFail?.failureCategory, 'infra');

    const disabledFail = extractPilotMediaGenerationEvent({
      callId: 'call-disabled-1',
      tool: 'generate_media',
      args: { kind: 'video', model: 'happywan/happywan-lite' },
      output: { errorCategory: 'media_api_disabled', code: 'media_api_disabled', error: 'Media API disabled' },
      ok: false,
      durationMs: 50,
      chatId: 'chat-vid',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(disabledFail?.failureCode, 'internal_error');
    assert.equal(disabledFail?.failureCategory, 'infra');
    assert.equal(disabledFail?.upstreamErrorCode, undefined);

    const upstream502 = extractPilotMediaGenerationEvents({
      callId: 'call-502-1',
      tool: 'opendesign_capability_run',
      args: { requestId: 'req-502', modality: 'video', capabilityId: 'text-to-video', model: 'happywan/happywan-lite' },
      output: { ok: false, httpStatus: 502, error: 'Bad Gateway' },
      ok: false,
      durationMs: 600,
      chatId: 'chat-vid',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(upstream502[0]!.failureCode, 'upstream_error');
    assert.equal(upstream502[0]!.failureCategory, 'upstream');
    assert.equal(upstream502[0]!.upstreamErrorCode, 'http_502');

    // 4. Success events omit upstreamErrorCode
    const okJob = extractPilotMediaGenerationEvents({
      callId: 'call-ok-1',
      tool: 'opendesign_job_read',
      args: { action: 'wait_all', jobIds: ['job-ok-1'] },
      output: {
        ok: true,
        jobs: [{
          id: 'job-ok-1',
          state: 'completed',
          modality: '3d',
          model: 'hunyuan/hy-3d-3.6',
          remoteTaskId: 'm3d_ok_001',
        }],
      },
      ok: true,
      durationMs: 1200,
      chatId: 'chat-3d',
      boundProjects: [],
      activeArtifacts: [],
    });
    assert.equal(okJob[0]!.outcome, 'success');
    assert.equal(okJob[0]!.upstreamErrorCode, undefined);

    // 5. Full contract validation through createCloudTracking
    const capture = createPosthogCapture();
    const tracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_TRACKING_ENV: 'test',
        APP_POSTHOG_TOKEN: ['phc', 'testtoken123456'].join('_'),
      },
      { posthogFetch: capture.fetchFn },
    );
    const ev = tierLimit[0]!;
    const emitted = tracking.trackGenerationFinished(
      {
        accountId: 'acc-pilot-1',
        workspaceId: 'ws-pilot-1',
        workspaceType: 'personal',
        studio: ev.studio,
        workType: ev.workType,
        surface: 'cloud_web',
        traceId: ev.traceId ?? ev.generationId,
      },
      {
        generation_id: ev.generationId,
        attempt_no: ev.attemptNo,
        modality: ev.modality,
        model_id: ev.modelId,
        model_provider: ev.modelProvider,
        billing_route: ev.billingRoute,
        caller: ev.caller,
        outcome: ev.outcome,
        failure_stage: ev.failureStage,
        failure_code: ev.failureCode,
        failure_category: ev.failureCategory,
        upstream_error_code: ev.upstreamErrorCode,
        duration_ms: ev.durationMs,
      },
    );
    assert.equal(emitted, true);
    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]!.properties.upstream_error_code, 'tier_limit_exceeded');
    assert.equal(capture.events[0]!.properties.$insert_id, capture.events[0]!.uuid);
  });

  it('normalizes kebab-case and mixed-case capability_id values through trackGenerationFinished', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_TRACKING_ENV: 'test',
        APP_POSTHOG_TOKEN: ['phc', 'testtoken123456'].join('_'),
      },
      { posthogFetch: capture.fetchFn },
    );

    const baseActor = {
      accountId: 'acc-cap-norm',
      workspaceId: 'ws-cap-norm',
      workspaceType: 'personal' as const,
      studio: 'game' as const,
      workType: 'game' as const,
      surface: 'cloud_web' as const,
    };

    const cases: Array<{ id: string; modality: 'image' | '3d' | 'audio'; raw?: string; expected?: string }> = [
      { id: 'gen-cap-1', modality: 'image', raw: 'text-to-image', expected: 'text_to_image' },
      { id: 'gen-cap-2', modality: '3d', raw: '3d-asset', expected: '3d_asset' },
      { id: 'gen-cap-3', modality: 'audio', raw: 'Sound-Effects', expected: 'sound_effects' },
      { id: 'gen-cap-4', modality: 'image', raw: undefined, expected: undefined },
    ];

    for (const entry of cases) {
      assert.equal(
        tracking.trackGenerationFinished(baseActor, {
          generation_id: entry.id,
          attempt_no: 1,
          modality: entry.modality,
          model_id: 'model-test',
          model_provider: 'provider-test',
          ...(entry.raw !== undefined ? { capability_id: entry.raw } : {}),
          billing_route: 'platform',
          caller: 'own_agent',
          outcome: 'success',
          duration_ms: 500,
        }),
        true,
      );
    }

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, cases.length);

    for (let i = 0; i < cases.length; i += 1) {
      const captured = capture.events[i]!;
      assert.equal(captured.properties.capability_id, cases[i]!.expected);
      assert.equal(captured.properties.$insert_id, captured.uuid);
    }
  });

  it('maps every Design Studio task to its canonical v2 work_sub_category and threads it through DesignProjectService + offline labeling', async () => {
    assert.equal(designScenarioToV2WorkSubCategory('prototype'), 'prototype');
    assert.equal(designScenarioToV2WorkSubCategory('mobile-app'), 'mobile_app');
    assert.equal(designScenarioToV2WorkSubCategory('deck'), 'deck');
    assert.equal(designScenarioToV2WorkSubCategory('slides'), 'deck');
    assert.equal(designScenarioToV2WorkSubCategory('document'), 'document');
    assert.equal(designScenarioToV2WorkSubCategory('web-clone'), 'web_clone');
    assert.equal(designScenarioToV2WorkSubCategory('website'), 'landing_page');
    assert.equal(designScenarioToV2WorkSubCategory('live-artifact'), 'live_artifact');
    assert.equal(designScenarioToV2WorkSubCategory('webgl'), 'webgl');
    assert.equal(designScenarioToV2WorkSubCategory('image'), 'image_design');
    assert.equal(designScenarioToV2WorkSubCategory('poster'), 'poster_banner');
    assert.equal(designScenarioToV2WorkSubCategory('unknown-custom'), 'other');

    const milestones = new WorkUsableMilestoneService(null);
    await milestones.recordWorkCreated({
      workId: 'design-sub-1',
      workType: 'prototype',
      workSubCategory: 'mobile_app',
      studio: 'design',
      createMode: 'brief',
    });
    assert.equal(milestones.getMemoryWorkSubCategory('design-sub-1'), 'mobile_app');

    // Backfills workSubCategory on recordUsableReached if creation did not populate one
    await milestones.recordWorkCreated({
      workId: 'design-sub-2',
      workType: 'prototype',
      studio: 'design',
      createMode: 'blank',
    });
    assert.equal(milestones.getMemoryWorkSubCategory('design-sub-2'), null);
    await milestones.recordUsableReached({
      workId: 'design-sub-2',
      workType: 'prototype',
      workSubCategory: 'webgl',
      dedupKey: 'design:rev-1',
      verification: 'preview_verified',
    });
    assert.equal(milestones.getMemoryWorkSubCategory('design-sub-2'), 'webgl');

    // Offline turn_labeled classifier populates work_sub_category for Design Studio tasks
    const capture = createPosthogCapture();
    const tracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_TRACKING_ENV: 'test',
        APP_POSTHOG_TOKEN: ['phc', 'testtoken123456'].join('_'),
      },
      { posthogFetch: capture.fetchFn },
    );
    const labelSamples: Array<{
      turnId: string;
      workId: string | null;
      workType: 'ppt' | 'website' | 'prototype' | 'design' | 'none';
      studio: 'design';
      workSubCategory?: 'mobile_app' | 'webgl' | 'image_design';
      userText: string;
      expected: string;
    }> = [
      { turnId: randomUUID(), workId: 'work-label-0', workType: 'ppt', studio: 'design', userText: 'Create a 10-slide investor deck', expected: 'deck' },
      { turnId: randomUUID(), workId: 'work-label-1', workType: 'website', studio: 'design', userText: 'Clone https://linear.app homepage', expected: 'web_clone' },
      { turnId: randomUUID(), workId: 'work-label-2', workType: 'prototype', studio: 'design', userText: 'Design an iOS mobile app for fitness', expected: 'mobile_app' },
      { turnId: randomUUID(), workId: 'work-label-3', workType: 'prototype', studio: 'design', userText: 'Build an interactive WebGL particle hero', expected: 'webgl' },
      { turnId: randomUUID(), workId: 'work-label-4', workType: 'prototype', studio: 'design', userText: 'Build a clickable CRM prototype', expected: 'prototype' },
      { turnId: randomUUID(), workId: 'work-label-5', workType: 'design', studio: 'design', userText: 'Format a two-page resume document', expected: 'document' },
      { turnId: randomUUID(), workId: 'work-label-6', workType: 'design', studio: 'design', userText: 'Design a vertical 3:4 launch poster', expected: 'poster_banner' },
      { turnId: randomUUID(), workId: null, workType: 'none', studio: 'design', userText: 'Generate a minimalist product illustration', expected: 'image_design' },
      // Authoritative work_sub_category from cold archive or tracking_works overrides generic prompts without keywords
      { turnId: randomUUID(), workId: 'work-label-8', workType: 'prototype', studio: 'design', workSubCategory: 'webgl', userText: 'Make the hero section feel snappier', expected: 'webgl' },
      { turnId: randomUUID(), workId: 'work-label-db', workType: 'prototype', studio: 'design', userText: 'Add a login form to the start screen', expected: 'mobile_app' },
      // Explicit turn-level work_sub_category (e.g. Image Artwork turn in a chat with an earlier deck work) must not be overwritten by tracking_works
      { turnId: randomUUID(), workId: 'work-label-deck', workType: 'ppt', studio: 'design', workSubCategory: 'image_design', userText: 'Generate a minimalist geometric icon', expected: 'image_design' },
    ];
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const archiveRecords: TurnColdArchiveRecord[] = labelSamples.map((sample, idx) => ({
      turn_id: sample.turnId,
      chat_id: `chat-label-${idx}`,
      anon_session_key: `anon_design_label_${idx}`,
      work_id: sample.workId,
      work_type: sample.workType,
      ...(sample.workSubCategory ? { work_sub_category: sample.workSubCategory } : {}),
      studio: sample.studio,
      turn_index: 1,
      occurred_at: nowIso,
      expires_at: expiresIso,
      workspace_type: 'personal',
      outcome: 'failure',
      failure_stage: 'model',
      is_work_modified: false,
      is_usable_after_turn: false,
      is_work_usable_before_turn: false,
      tool_sequence: [],
      attachment_kinds: [],
      redacted_user_intent: sample.userText,
      redacted_assistant_summary: '',
    }));

    // Verify enrichTurnArchiveRecordsForLabeling joins authoritative work_sub_category from tracking_works
    const fakeEnrichDb = {
      select() {
        return {
          from(table: unknown) {
            const rows =
              table === trackingWorks
                ? [
                    { workId: 'work-label-db', workSubCategory: 'mobile_app' },
                    { workId: 'work-label-deck', workSubCategory: 'deck' },
                  ]
                : table === workFeedback || table === trackingTurnRuns || table === workUsableMilestones
                  ? []
                  : [];
            return {
              where() {
                const result = Promise.resolve(rows) as Promise<typeof rows> & {
                  orderBy: () => Promise<typeof rows>;
                };
                result.orderBy = () => Promise.resolve(rows);
                return result;
              },
            };
          },
        };
      },
    };
    const enrichedRecords = await enrichTurnArchiveRecordsForLabeling({
      db: fakeEnrichDb as never,
      records: archiveRecords,
    });

    // Verify TurnColdArchiveService persists structured work_sub_category without PII
    const storedObjects = new Map<string, string>();
    const memoryBackend: ColdArchiveStorageBackend = {
      async putObject(key, body) { storedObjects.set(key, body); },
      async listKeys() { return [...storedObjects.keys()]; },
      async getObject(key) { return storedObjects.get(key) ?? null; },
      async deleteObject(key) { storedObjects.delete(key); },
    };
    const coldArchive = new TurnColdArchiveService({ enabled: true, backend: memoryBackend });
    const written = await coldArchive.writeTurnRecord({
      turnId: 'turn-cold-subcat',
      chatId: 'chat-cold-subcat',
      workId: null,
      workType: 'none',
      workSubCategory: 'image_design',
      studio: 'design',
      turnIndex: 1,
      occurredAt: nowIso,
      accountId: 'acc-cold-1',
      workspaceType: 'personal',
      outcome: 'success',
      isWorkModified: false,
      isUsableAfterTurn: false,
      isWorkUsableBeforeTurn: false,
      toolSequence: [],
      attachmentKinds: [],
      userText: 'Create a minimalist hero visual',
      assistantText: 'Generated image',
    });
    assert.equal(written?.work_sub_category, 'image_design');

    const batchRes = await runOfflineTurnLabelingBatch({
      records: enrichedRecords,
      cloudTracking: tracking,
      labelVersion: 'v2.1-design-subcat',
    });
    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(batchRes.emitted, labelSamples.length);
    for (const sample of labelSamples) {
      const ev = capture.events.find(item => item.event === 'turn_labeled' && item.properties.turn_id === sample.turnId);
      assert.ok(ev, `expected turn_labeled for ${sample.expected}`);
      assert.equal(ev.properties.work_sub_category, sample.expected);
    }
  });
});
