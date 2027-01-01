import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assetLibraryTool as localAssetLibraryTool, assetUseTool as localAssetUseTool, workspaceAssetUseTool as localWorkspaceAssetUseTool } from '../../shared/asset-tools.ts';
import { capabilityRunTool } from '../../shared/capability-tools.ts';
import { assetLibraryTool as cloudAssetLibraryTool, assetUseTool as cloudAssetUseTool, workspaceAssetUseTool as cloudWorkspaceAssetUseTool } from '../../shared/cloud-asset-tools.ts';
import { OPENDESIGN_KERNEL_TOOLS } from '../../shared/opendesign-kernel-tools.ts';
import { phase1Tools } from '../../shared/phase1-tools.ts';
import { resolveGenerationModeAndModel, serializeJob, serializeListedJob } from '../../src/entrypoints/media-job-response.ts';
import { parseMediaGenerationInput } from '../../src/workers/media-claim-lifecycle.ts';

const web = { entry: 'web', workspaceId: 'workspace', userId: 'local-id', appUserId: 'account-id' } as const;
const failure: Parameters<typeof serializeJob>[0] = {
  id: 'job', kind: 'media_generate', workspaceId: web.workspaceId, state: 'failed',
  errorCode: 'insufficient_balance', createdAt: new Date(0), updatedAt: new Date(1),
  inputPayload: { caller: 'external_client', accountId: web.appUserId, modality: 'video' },
  stage: 'failed', failureStage: 'generate', progress: 0, resultJson: null, errorMessage: null,
  projectId: null, requestId: null, idempotencyKey: null, requestHash: null, versionId: null,
  revision: null, workId: null, remoteId: null, remoteTerminal: false, savePending: false,
  workerId: null, claimToken: null, deadlineAt: null, startedAt: null, terminalAt: null, deletedAt: null,
};

test('failed validation jobs retain the actionable message and cannot resume the same request', () => {
  const errorMessage = 'Prompt must be at most 5200 characters.';
  for (const errorCode of ['invalid_request', 'string_too_long', 'http_422']) {
    const job = serializeJob({ ...failure, errorCode, errorMessage });
    assert.equal(job.error, errorMessage);
    assert.equal(job.retryable, false);
  }
  assert.equal(serializeJob({ ...failure, errorCode: 'provider_error' }).retryable, undefined);
});

test('Studio can identify its own fast external failures without disclosing the actor', () => {
  const job = serializeListedJob(failure, web);
  assert.partialDeepStrictEqual(job, { jobId: failure.id, state: 'failed', errorCode: 'insufficient_balance', ownExternalMcpJob: true });
  assert.deepEqual(Object.keys(job).sort(), [...Object.keys(serializeJob(failure)), 'ownExternalMcpJob'].sort());
  assert.ok(!JSON.stringify(job).includes(web.appUserId));
  assert.equal(serializeListedJob(failure, { ...web, appUserId: web.userId }).ownExternalMcpJob, false);
  assert.equal(serializeListedJob(failure, { ...web, workspaceId: 'different' }).ownExternalMcpJob, false);
  const legacy = { ...failure, inputPayload: { caller: 'external_client' } };
  assert.equal(serializeListedJob(legacy, web).ownExternalMcpJob, false);
  const local = { ...failure, inputPayload: { caller: 'external_client', accountId: web.userId } };
  assert.equal(serializeListedJob(local, { ...web, appUserId: null }).ownExternalMcpJob, true);
});

test('MCP and non-external list entries retain their existing job shape', () => {
  assert.deepEqual(Object.keys(serializeListedJob(failure, { ...web, entry: 'mcp' })), Object.keys(serializeJob(failure)));
  for (const caller of ['own_agent', 'user', undefined]) {
    const row = { ...failure, inputPayload: { ...failure.inputPayload, caller } };
    assert.deepEqual(Object.keys(serializeListedJob(row, web)), Object.keys(serializeJob(row)));
  }
});

test('OPEND-8654: video generation promotes text-to-video mode to image-to-video when image inputs are present', () => {
  const catalogSeedance = {
    id: 'opendesign:doubao-seedance-2-6-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-261215',
    label: 'Seedance 2.6',
    modality: 'video' as const,
    mode: 'text-to-video',
    source: 'live' as const,
  };
  const withFirstFrame = resolveGenerationModeAndModel({
    modality: 'video',
    requestedMode: 'text-to-video',
    modelId: catalogSeedance.modelId,
    matchedCatalogModel: catalogSeedance,
    hasImageInputs: true,
  });
  assert.equal(withFirstFrame.mode, 'image-to-video');
  assert.equal(withFirstFrame.modelForValidation, catalogSeedance);

  const explicitI2V = resolveGenerationModeAndModel({
    modality: 'video',
    requestedMode: 'image-to-video',
    modelId: catalogSeedance.modelId,
    matchedCatalogModel: catalogSeedance,
    hasImageInputs: true,
  });
  assert.equal(explicitI2V.mode, 'image-to-video');

  const textOnly = resolveGenerationModeAndModel({
    modality: 'video',
    requestedMode: 'text-to-video',
    modelId: catalogSeedance.modelId,
    matchedCatalogModel: catalogSeedance,
    hasImageInputs: false,
  });
  assert.equal(textOnly.mode, 'text-to-video');

  const serialized = serializeJob({
    ...failure,
    inputPayload: { ...failure.inputPayload, mode: withFirstFrame.mode, modelId: catalogSeedance.modelId },
  });
  assert.equal(serialized.mode, 'image-to-video');
  assert.equal((serialized.model as { mode: string }).mode, 'image-to-video');

  const parsed = parseMediaGenerationInput({
    modality: 'video',
    mode: withFirstFrame.mode,
    modelId: catalogSeedance.modelId,
    prompt: 'first frame test',
  });
  assert.equal(parsed.mode, 'image-to-video');

  const toolSchemas = [
    localAssetLibraryTool,
    localAssetUseTool,
    localWorkspaceAssetUseTool,
    cloudAssetLibraryTool,
    cloudAssetUseTool,
    cloudWorkspaceAssetUseTool,
    capabilityRunTool,
    ...phase1Tools,
    ...OPENDESIGN_KERNEL_TOOLS,
  ];
  const videoModeTools = toolSchemas.filter((tool) => {
    const props = (tool.inputSchema as { properties?: Record<string, { enum?: readonly string[] }> })?.properties;
    return props?.mode?.enum?.includes('text-to-video');
  });
  assert.ok(videoModeTools.length >= 6);
  for (const tool of videoModeTools) {
    const modeEnum = (tool.inputSchema as { properties: { mode: { enum: readonly string[] } } }).properties.mode.enum;
    assert.ok(modeEnum.includes('image-to-video'), `${tool.name} mode enum must allow image-to-video`);
  }
});

test('media history returns ordered frame IDs without storage details or non-image inputs', () => {
  const frames = [
    { assetId: 'a', versionId: '1', role: 'first_frame' },
    { assetId: 'b', versionId: '2', role: 'last_frame' },
  ];
  const references = [
    ...frames.map(frame => ({ ...frame, modality: 'image', s3Key: 'private-key', filename: 'private-file' })),
    { assetId: 'music', versionId: '3', modality: 'audio' },
  ];
  const job = serializeJob({ ...failure, inputPayload: { modality: 'video', references } });
  assert.deepEqual(job.imageReferences, frames);
  assert.ok(!JSON.stringify(job).includes('private-'));
});

test('video conversation history includes the reference clip without internal storage metadata', () => {
  const ref = { assetId: 'clip', versionId: '1', role: 'reference' };
  const references = [{ ...ref, modality: 'video', s3Key: 'private-key' }];
  const job = serializeJob({ ...failure, inputPayload: { modality: 'video', references } });
  assert.deepEqual(job.imageReferences, [{ ...ref, isVideo: true }]);
});
