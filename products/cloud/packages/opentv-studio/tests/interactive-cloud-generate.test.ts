import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { InteractiveStoryDocument, StoryNode } from '../../opentv-shared/interactive-types.ts';
import type { CanvasDocument, CanvasNode, ModelDescriptor, WorkflowJob } from '../../opentv-shared/types.ts';
import type { CloudQuoteBatch, CloudQuoteCard } from '../web/src/api/cloudJobs.ts';
import { ApiError } from '../web/src/api/job-poll.ts';
import {
  buildInteractiveCanvasNodePatch,
  isUsableCloudAssetId,
  resolveCloudInteractiveModel,
  runCloudInteractiveBatchGeneration,
  runCloudInteractiveNodeGeneration,
  type CloudInteractiveGenerateDeps,
} from '../web/src/components/interactive/cloudInteractiveGenerate.ts';
import { cloudEn, cloudZh } from '../web/src/i18n/cloud.ts';

function makeModels(): ModelDescriptor[] {
  return [
    {
      id: 'opendesign:nano-banana-3',
      name: 'Nano Banana 3',
      displayName: 'Nano Banana 3',
      providerId: 'opendesign-account',
      providerKind: 'opendesign-account',
      modality: 'image',
      categories: ['IMAGE'],
      description: 'Fast cloud image model',
      supportedModes: ['text-to-image', 'image-to-image'],
      capabilities: {
        aspectRatios: ['16:9', '9:16', '1:1'],
        resolutions: ['1K', '2K'],
        defaultResolution: '1K',
        maxInputImages: 4,
      },
      available: true,
    },
    {
      id: 'opendesign:doubao-seedance-2-5-260628',
      name: 'Seedance 2.5',
      displayName: 'Seedance 2.5',
      providerId: 'opendesign-account',
      providerKind: 'opendesign-account',
      modality: 'video',
      categories: ['VIDEO'],
      description: 'Cloud video model',
      supportedModes: ['text-to-video', 'image-to-video'],
      supportsAudioOutput: true,
      capabilities: {
        aspectRatios: ['16:9', '9:16'],
        resolutions: ['720p', '1080p'],
        defaultResolution: '720p',
        durations: [4, 5, 8, 10],
        defaultDuration: 5,
      },
      available: true,
    },
    {
      id: 'opendesign:kling-4.5',
      name: 'Kling 4.5',
      displayName: 'Kling 4.5',
      providerId: 'opendesign-account',
      providerKind: 'opendesign-account',
      modality: 'video',
      categories: ['VIDEO'],
      description: 'Cloud video model',
      supportedModes: ['text-to-video', 'image-to-video'],
      capabilities: {
        aspectRatios: ['16:9', '9:16'],
        resolutions: ['720p', '1080p'],
        defaultResolution: '720p',
        durations: [5, 10],
        defaultDuration: 5,
      },
      available: true,
    },
  ];
}

function makeStory(nodes?: StoryNode[]): InteractiveStoryDocument {
  return {
    schemaVersion: 1,
    storyVersion: 1,
    id: 'story-1',
    projectId: 'proj-1',
    sourceCanvasId: 'canvas-1',
    title: 'Midnight Station',
    aspectRatio: '16:9',
    startNodeId: 's1',
    variables: [],
    cast: [
      {
        id: 'char-lin',
        name: 'Lin',
        referenceAssetPath: 'asset-cast-lin-01',
      },
      {
        id: 'char-svg',
        name: 'Placeholder',
        referenceAssetPath: 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E',
      },
    ],
    production: {
      stylePreset: 'cyberpunk_noir',
      defaultDurationSec: 5,
      generateAudio: true,
    },
    nodes: nodes ?? [
      {
        id: 's1',
        code: 'S1',
        title: 'Rainy Platform',
        role: 'main',
        visualPrompt: 'Neon rain reflects on wet station tracks',
        dialogue: 'The last train is arriving.',
        position: { x: 0, y: 0 },
        media: {
          kind: 'storyboard',
          url: 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E',
          durationMs: 5000,
        },
        nextNodeId: 's2',
        choices: [],
        events: [],
        characterIds: ['char-lin', 'char-svg'],
      },
      {
        id: 's2',
        code: 'S2',
        title: 'Boarding the Carriage',
        role: 'ending',
        visualPrompt: 'Warm interior carriage lights flicker',
        position: { x: 300, y: 0 },
        media: {
          kind: 'placeholder',
          durationMs: 6000,
        },
        choices: [],
        events: [],
        ending: { id: 'end-1', title: 'Departure', kind: 'neutral' },
      },
    ],
    createdAt: '2026-12-24T00:00:00Z',
    updatedAt: '2026-12-24T00:00:00Z',
  };
}

function makeCanvas(nodes: CanvasNode[], revision = 'rev-1'): CanvasDocument {
  return {
    id: 'canvas-1',
    projectId: 'proj-1',
    name: 'Canvas 1',
    revision,
    nodes,
    edges: [],
    createdAt: '2026-12-24T00:00:00Z',
    updatedAt: '2026-12-24T00:00:00Z',
  };
}

function makeValidation() {
  return {
    valid: true,
    publishable: false,
    budgetExceeded: false,
    exploredStates: 2,
    maxStatesBudget: 1000,
    issues: [],
    edgeDiagnostics: [],
    reachableNodeIds: ['s1', 's2'],
    endingRanges: [],
    stats: { totalNodes: 2, endingCount: 1, choiceCount: 0, sharedMediaAssets: [] },
  };
}

describe('OPEND-8892: Cloud interactive generation quote-confirm loop', () => {
  it('resolves cloud models dynamically and ignores dead desktop defaults', () => {
    const models = makeModels();

    const img = resolveCloudInteractiveModel('image', undefined, 'fal-ai/flux-pro', models, {
      aspectRatio: '16:9',
    });
    assert.equal(img?.modelId, 'opendesign:nano-banana-3');

    const vid = resolveCloudInteractiveModel('video', 'kling-4.5', undefined, models, {
      aspectRatio: '16:9',
      hasFirstFrame: false,
    });
    assert.equal(vid?.modelId, 'opendesign:kling-4.5');

    const defaultVid = resolveCloudInteractiveModel('video', undefined, undefined, models, {
      aspectRatio: '16:9',
      hasFirstFrame: true,
    });
    assert.equal(defaultVid?.modelId, 'opendesign:doubao-seedance-2-5-260628');

    assert.equal(isUsableCloudAssetId('data:image/svg+xml;charset=utf-8,abc'), undefined);
    assert.equal(isUsableCloudAssetId('https://example.com/a.png'), undefined);
    assert.equal(isUsableCloudAssetId('asset-cast-lin-01'), 'asset-cast-lin-01');
  });

  it('strips video 720p resolution on image nodes and wires cast references + first frames cleanly', () => {
    const models = makeModels();
    const story = makeStory();
    const existingCanvasNode: CanvasNode = {
      id: 'cn-s1',
      type: 'image',
      position: { x: 0, y: 0 },
      data: { label: 'Rainy Platform', resolution: '720p' },
    };

    const imgModel = resolveCloudInteractiveModel('image', undefined, undefined, models)!;
    const imgPatch = buildInteractiveCanvasNodePatch(story, story.nodes[0], existingCanvasNode, {
      target: 'image',
      resolvedModel: imgModel,
      useCastReferences: true,
    });
    assert.equal(imgPatch.node.type, 'image');
    assert.equal(imgPatch.node.data.model, 'opendesign:nano-banana-3');
    assert.equal(imgPatch.node.data.resolution, '1K');
    assert.equal(imgPatch.node.data.mode, 'image-to-image');
    assert.deepEqual(imgPatch.node.data.inputAssets, [
      { id: 'asset-cast-lin-01', name: 'asset-cast-lin-01', relativePath: 'asset-cast-lin-01', kind: 'image', role: 'reference', createdAt: '' },
    ]);

    // Video generation on a node that already has a cloud image attaches it as first_frame
    story.nodes[0].media = {
      kind: 'image',
      assetPath: 'asset-s1-frame-01',
      durationMs: 5000,
      sourceCanvasId: 'canvas-1',
      sourceCanvasNodeId: 'cn-s1',
    };
    const vidModel = resolveCloudInteractiveModel('video', 'opendesign:kling-4.5', undefined, models, {
      hasFirstFrame: true,
    })!;
    const vidPatch = buildInteractiveCanvasNodePatch(story, story.nodes[0], imgPatch.node, {
      target: 'video',
      resolvedModel: vidModel,
      durationSec: 6,
      inheritParentLastFrame: false,
    });
    assert.equal(vidPatch.node.type, 'video');
    assert.equal(vidPatch.node.data.resolution, '720p');
    assert.equal(vidPatch.node.data.durationSec, 5); // Kling 4.5 supports [5, 10]; 6 rounds to 5
    assert.equal(vidPatch.node.data.mode, 'image-to-video');
    assert.equal(vidPatch.usedParentLastFrame, false);
    assert.deepEqual(vidPatch.node.data.inputAssets, [
      { id: 'asset-s1-frame-01', name: 'asset-s1-frame-01', relativePath: 'asset-s1-frame-01', kind: 'image', role: 'first_frame', createdAt: '' },
    ]);

    // Child node inherits parent image as first_frame when inheritParentLastFrame is enabled
    const childCanvasNode: CanvasNode = {
      id: 'cn-s2',
      type: 'video',
      position: { x: 300, y: 0 },
      data: { label: 'Boarding the Carriage', resolution: '720p' },
    };
    const childPatch = buildInteractiveCanvasNodePatch(story, story.nodes[1], childCanvasNode, {
      target: 'video',
      resolvedModel: vidModel,
      durationSec: 5,
      inheritParentLastFrame: true,
    });
    assert.equal(childPatch.usedParentLastFrame, true);
    assert.equal(childPatch.parentNodeId, 's1');
    assert.deepEqual(childPatch.node.data.inputAssets, [
      { id: 'asset-s1-frame-01', name: 'asset-s1-frame-01', relativePath: 'asset-s1-frame-01', kind: 'image', role: 'first_frame', createdAt: '' },
    ]);
  });

  it('runs single-node cloud quote confirmation, polls run jobs, and syncs generated media back to story', async () => {
    const models = makeModels();
    const story = makeStory();
    let canvas = makeCanvas([]);
    const calls: string[] = [];
    const confirmationPrompts: string[] = [];
    let pollCount = 0;

    const deps: CloudInteractiveGenerateDeps = {
      locale: 'zh-CN',
      copy: cloudZh,
      signal: new AbortController().signal,
      getModels: () => [],
      refreshModels: async () => {
        calls.push('refreshModels');
        deps.getModels = () => models;
        return true;
      },
      linkNodeToCanvas: async (_pid, _sid, req) => {
        calls.push(`link:${req.nodeId}:${req.nodeType}`);
        const cnId = `cn-${req.nodeId}`;
        canvas = {
          ...canvas,
          nodes: [
            ...canvas.nodes,
            { id: cnId, type: req.nodeType ?? 'video', position: { x: 0, y: 0 }, data: { label: 'Rainy Platform', resolution: '720p' } },
          ],
        };
        const updatedStory: InteractiveStoryDocument = {
          ...story,
          nodes: story.nodes.map((n) =>
            n.id === req.nodeId
              ? { ...n, media: { ...n.media, sourceCanvasId: 'canvas-1', sourceCanvasNodeId: cnId } }
              : n,
          ),
        };
        return { story: updatedStory, validation: makeValidation(), nodeId: req.nodeId, canvasId: 'canvas-1', canvasNodeId: cnId, created: true };
      },
      getCanvas: async () => {
        calls.push('getCanvas');
        return canvas;
      },
      rememberCanvasBase: () => {
        calls.push('rememberCanvasBase');
      },
      saveCanvas: async (_pid, doc) => {
        calls.push(`saveCanvas:${doc.nodes[0].data.model}:${doc.nodes[0].data.resolution}`);
        canvas = { ...doc, revision: 'rev-2' };
        return canvas;
      },
      quoteBatch: async (_pid, batch: CloudQuoteBatch, _signal, approve) => {
        calls.push(`quote:${batch.expectedRevision}:${batch.nodeId}`);
        const card: CloudQuoteCard = {
          quoteId: 'q-123',
          baselineCost: '4000',
          retakeCap: '800',
          nodeId: batch.nodeId,
          pricedNodeIds: batch.nodeId ? [batch.nodeId] : [],
        };
        const ok = await approve(card);
        if (!ok) return undefined;
        calls.push('confirm:q-123');
        return { executedRunId: 'run-42' };
      },
      requestConfirmation: async (msg) => {
        confirmationPrompts.push(msg);
        return true;
      },
      listJobs: async () => {
        pollCount += 1;
        const job: WorkflowJob & { runId: string } = {
          id: 'job-1',
          projectId: 'proj-1',
          canvasId: 'canvas-1',
          nodeId: 'cn-s1',
          runId: 'run-42',
          status: pollCount >= 2 ? 'completed' : 'running',
          progress: pollCount >= 2 ? 100 : 40,
          startedAt: '2026-12-24T00:00:00Z',
        };
        return [job];
      },
      syncNodeFromCanvas: async (_pid, _sid, req) => {
        calls.push(`sync:${req.nodeId}`);
        const syncedStory: InteractiveStoryDocument = {
          ...story,
          nodes: story.nodes.map((n) =>
            n.id === req.nodeId
              ? { ...n, media: { ...n.media, kind: 'image', assetPath: 'asset-new-img-1' } }
              : n,
          ),
        };
        return {
          story: syncedStory,
          validation: makeValidation(),
          nodeId: req.nodeId,
          canvasId: 'canvas-1',
          canvasNodeId: 'cn-s1',
          synced: true,
          mediaKind: 'image',
          report: {
            nodeId: req.nodeId,
            affectedNodeIds: [req.nodeId],
            previousDurationMs: 5000,
            nextDurationMs: 5000,
            outOfBoundsEvents: [],
          },
        };
      },
      pushToast: () => {
        calls.push('toast');
      },
      pollIntervalMs: 1,
    };

    const result = await runCloudInteractiveNodeGeneration(deps, {
      projectId: 'proj-1',
      story,
      request: { nodeId: 's1', target: 'image', useCastReferences: true },
    });

    assert.equal(result.cancelled, false);
    assert.equal(result.failedMessage, undefined);
    assert.equal(result.story.nodes[0].media.assetPath, 'asset-new-img-1');
    assert.equal(confirmationPrompts.length, 1);
    assert.match(confirmationPrompts[0], /\$0\.40/);
    assert.doesNotMatch(confirmationPrompts[0], /\d+\s*点|积分/);
    assert.match(confirmationPrompts[0], /S1 · Rainy Platform/);
    assert.deepEqual(calls, [
      'refreshModels',
      'link:s1:image',
      'getCanvas',
      'rememberCanvasBase',
      'saveCanvas:opendesign:nano-banana-3:1K',
      'quote:rev-2:cn-s1',
      'confirm:q-123',
      'sync:s1',
    ]);
  });

  it('cancels cleanly with 0 spend and 0 error toasts when user declines quote confirmation', async () => {
    const models = makeModels();
    const story = makeStory();
    let canvas = makeCanvas([]);
    const toasts: Array<{ msg: string; tone: string }> = [];
    let confirmCalled = false;
    let pollCalled = false;

    const deps: CloudInteractiveGenerateDeps = {
      locale: 'en-US',
      copy: cloudEn,
      signal: new AbortController().signal,
      getModels: () => models,
      refreshModels: async () => true,
      linkNodeToCanvas: async (_pid, _sid, req) => {
        canvas = makeCanvas([
          { id: 'cn-s1', type: 'video', position: { x: 0, y: 0 }, data: { label: 'S1', resolution: '720p' } },
        ]);
        return { story, validation: makeValidation(), nodeId: req.nodeId, canvasId: 'canvas-1', canvasNodeId: 'cn-s1', created: true };
      },
      getCanvas: async () => canvas,
      rememberCanvasBase: () => {},
      saveCanvas: async (_pid, doc) => ({ ...doc, revision: 'rev-2' }),
      quoteBatch: async (_pid, batch, _signal, approve) => {
        const ok = await approve({
          quoteId: 'q-cancel',
          baselineCost: '120',
          retakeCap: '24',
          nodeId: batch.nodeId,
          pricedNodeIds: batch.nodeId ? [batch.nodeId] : [],
        });
        if (!ok) return undefined;
        confirmCalled = true;
        return { executedRunId: 'run-should-not-happen' };
      },
      requestConfirmation: async () => false,
      listJobs: async () => {
        pollCalled = true;
        return [];
      },
      syncNodeFromCanvas: async () => {
        throw new Error('syncNodeFromCanvas must not be called on cancel');
      },
      pushToast: (msg, tone) => toasts.push({ msg, tone }),
      pollIntervalMs: 1,
    };

    const result = await runCloudInteractiveNodeGeneration(deps, {
      projectId: 'proj-1',
      story,
      request: { nodeId: 's1', target: 'video', durationSec: 5 },
    });

    assert.equal(result.cancelled, true);
    assert.equal(confirmCalled, false);
    assert.equal(pollCalled, false);
    assert.equal(toasts.length, 0);
  });

  it('batches all missing nodes in a single quoteBatch call and handles mixed success/failure', async () => {
    const models = makeModels();
    const story = makeStory();
    // Mark s1 as already having a video so only s2 needs video generation when onlyMissing=true,
    // and add s3 so batch sends 2 nodes in ONE quoteBatch call.
    story.nodes[0].media = { kind: 'video', assetPath: 'asset-existing-vid', durationMs: 5000 };
    story.nodes.push({
      id: 's3',
      code: 'S3',
      title: 'Platform Dawn',
      role: 'ending',
      visualPrompt: 'Golden sunrise over empty rails',
      position: { x: 600, y: 0 },
      media: { kind: 'placeholder', durationMs: 5000 },
      choices: [],
      events: [],
      ending: { id: 'end-2', title: 'Dawn', kind: 'good' },
    });

    let canvas = makeCanvas([]);
    const quotedBatches: CloudQuoteBatch[] = [];

    const deps: CloudInteractiveGenerateDeps = {
      locale: 'en-US',
      copy: cloudEn,
      signal: new AbortController().signal,
      getModels: () => models,
      refreshModels: async () => true,
      linkNodeToCanvas: async (_pid, _sid, req) => {
        const cnId = `cn-${req.nodeId}`;
        canvas = {
          ...canvas,
          nodes: [
            ...canvas.nodes,
            { id: cnId, type: 'video', position: { x: 0, y: 0 }, data: { label: req.nodeId, resolution: '720p' } },
          ],
        };
        return { story, validation: makeValidation(), nodeId: req.nodeId, canvasId: 'canvas-1', canvasNodeId: cnId, created: true };
      },
      getCanvas: async () => canvas,
      rememberCanvasBase: () => {},
      saveCanvas: async (_pid, doc) => ({ ...doc, revision: 'rev-batch-2' }),
      quoteBatch: async (_pid, batch, _signal, approve) => {
        quotedBatches.push(batch);
        const ok = await approve({
          quoteId: 'q-batch',
          baselineCost: '240',
          retakeCap: '48',
          nodeIds: batch.nodeIds,
          pricedNodeIds: batch.nodeIds,
        });
        return ok ? { executedRunId: 'run-batch-1' } : undefined;
      },
      requestConfirmation: async () => true,
      listJobs: async () => [
        {
          id: 'job-s2',
          projectId: 'proj-1',
          canvasId: 'canvas-1',
          nodeId: 'cn-s2',
          runId: 'run-batch-1',
          status: 'completed',
          progress: 100,
          startedAt: '2026-12-24T00:00:00Z',
        } as WorkflowJob,
        {
          id: 'job-s3',
          projectId: 'proj-1',
          canvasId: 'canvas-1',
          nodeId: 'cn-s3',
          runId: 'run-batch-1',
          status: 'error',
          progress: 0,
          error: 'CONTENT_POLICY_VIOLATION',
          startedAt: '2026-12-24T00:00:00Z',
        } as WorkflowJob,
      ],
      syncNodeFromCanvas: async (_pid, _sid, req) => ({
        story,
        validation: makeValidation(),
        nodeId: req.nodeId,
        canvasId: 'canvas-1',
        canvasNodeId: `cn-${req.nodeId}`,
        synced: true,
        mediaKind: 'video',
      }),
      pushToast: () => {},
      pollIntervalMs: 1,
    };

    const result = await runCloudInteractiveBatchGeneration(deps, {
      projectId: 'proj-1',
      story,
      request: { target: 'video', onlyMissing: true },
    });

    assert.equal(result.cancelled, false);
    assert.equal(quotedBatches.length, 1);
    assert.deepEqual(quotedBatches[0].nodeIds, ['cn-s2', 'cn-s3']);
    assert.deepEqual(result.skippedNodeIds, ['s1']);
    assert.deepEqual(result.generatedNodeIds, ['s2']);
    assert.deepEqual(result.failedNodes, [{ nodeId: 's3', message: 'CONTENT_POLICY_VIOLATION' }]);
  });

  it('surfaces confirmUncertain warning instead of retryable failure when confirm returns 503', async () => {
    const models = makeModels();
    const story = makeStory();
    let canvas = makeCanvas([]);
    const toasts: Array<{ msg: string; tone: string }> = [];

    const deps: CloudInteractiveGenerateDeps = {
      locale: 'en-US',
      copy: cloudEn,
      signal: new AbortController().signal,
      getModels: () => models,
      refreshModels: async () => true,
      linkNodeToCanvas: async (_pid, _sid, req) => {
        canvas = makeCanvas([
          { id: 'cn-s1', type: 'image', position: { x: 0, y: 0 }, data: { label: 'S1' } },
        ]);
        return { story, validation: makeValidation(), nodeId: req.nodeId, canvasId: 'canvas-1', canvasNodeId: 'cn-s1', created: true };
      },
      getCanvas: async () => canvas,
      rememberCanvasBase: () => {},
      saveCanvas: async (_pid, doc) => ({ ...doc, revision: 'rev-2' }),
      quoteBatch: async (_pid, batch, _signal, approve) => {
        const ok = await approve({
          quoteId: 'q-503',
          baselineCost: '30',
          retakeCap: '6',
          nodeId: batch.nodeId,
          pricedNodeIds: batch.nodeId ? [batch.nodeId] : [],
        });
        assert.equal(ok, true);
        throw new ApiError('Service Unavailable', 503);
      },
      requestConfirmation: async () => true,
      listJobs: async () => [],
      syncNodeFromCanvas: async () => {
        throw new Error('should not sync');
      },
      pushToast: (msg, tone) => toasts.push({ msg, tone }),
      pollIntervalMs: 1,
    };

    const result = await runCloudInteractiveNodeGeneration(deps, {
      projectId: 'proj-1',
      story,
      request: { nodeId: 's1', target: 'image' },
    });

    assert.equal(result.cancelled, true);
    assert.deepEqual(toasts, [{ msg: cloudEn.confirmUncertain, tone: 'warning' }]);
  });
});
