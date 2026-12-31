import assert from 'node:assert/strict';
import test from 'node:test';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { dispatchPilotTvTool, type PilotTvPort } from '../../gateway/pilot/pilot-tv-kernel.ts';

function makeAuth(): AuthContext {
  return {
    authMode: 'oidc',
    userId: 'user-1',
    appUserId: 'user-1',
    workspaceId: 'ws-1',
    externalWorkspaceId: 'ws-1',
    amrWorkspaceMemberId: 'mem-1',
    amrWorkspaceRole: 'owner',
    role: 'editor',
    effectiveWriteAccess: 'writable',
    workspaceType: 'personal',
    authMethod: 'pilot_turn',
    scopes: ['mcp:tools', 'projects:read', 'projects:write', 'media:generate', 'assets:read'],
    pilotTurn: { chatId: 'chat-1', turnId: 'turn-1' },
  };
}

function makePort(stitchCalls: unknown[]): PilotTvPort {
  return {
    listProjects: async () => ({ projects: [] }),
    getCanvas: async () => ({
      projectId: 'proj-1',
      canvasId: 'canvas-1',
      name: 'Short Drama',
      revision: '7',
      embedPath: '/opentv-app/projects/proj-1/canvas/canvas-1?cloud=1&embed=studio',
      graph: {
        aspectRatio: '9:16',
        nodes: [
          { id: 'v1', type: 'video', data: { label: 'Shot 1', model: 'doubao-seedance-2-0', status: 'completed' } },
          { id: 'ed1', type: 'editor', data: { label: 'Final Cut' } },
        ],
        edges: [{ id: 'e1', source: 'v1', target: 'ed1' }],
      },
    }),
    createProject: async () => { throw new Error('unused'); },
    authorCanvas: async () => { throw new Error('unused'); },
    previewQuote: async () => { throw new Error('should not call previewQuote for 0-credit editor stitch'); },
    getQuoteStatus: async () => null,
    executeStageProduce: async () => { throw new Error('should not call paid executeStageProduce for 0-credit editor stitch'); },
    stitchEditor: async (_actor, input) => {
      stitchCalls.push(input);
      return {
        jobId: 'job-stitch-1',
        runId: 'run-stitch-1',
        projectId: input.projectId,
        canvasId: input.canvasId ?? 'canvas-1',
        nodeId: input.nodeId ?? 'ed1',
        revision: '8',
        status: 'queued',
        zeroCredit: true,
        embedPath: '/opentv-app/projects/proj-1/canvas/canvas-1?cloud=1&embed=studio',
      };
    },
  };
}

test('OPEND-8745: stage_produce subAction="stitch" dispatches 0-credit editor stitch with timeline & packaging without quoteId', async () => {
  const stitchCalls: unknown[] = [];
  const res = await dispatchPilotTvTool(
    'opendesign_studio_action',
    {
      studio: 'tv',
      action: 'stage_produce',
      projectId: 'proj-1',
      params: {
        subAction: 'stitch',
        nodeId: 'ed1',
        editorTimeline: {
          fps: 24,
          keepClipAudio: false,
          clips: [{ track: 'video', sourceNodeId: 'v1', startSec: 0 }],
        },
        packaging: {
          duckBgm: true,
          targetLufs: -14,
          titleCard: { title: '精卫·衔石', episode: '第 1 集', style: 'guofeng' },
        },
        subtitles: [{ startSec: 0.4, endSec: 2.5, text: '东海怒涛' }],
      },
    },
    makeAuth(),
    makePort(stitchCalls),
  );

  assert.equal(stitchCalls.length, 1);
  assert.equal(res.result.zeroCredit, true);
  assert.equal(res.result.confirmationRequired, false);
  assert.equal(res.result.jobId, 'job-stitch-1');
  assert.equal(res.result.nodeId, 'ed1');
});

test('OPEND-8745: stage_produce targeting only editor nodeId without quoteId auto-routes to 0-credit stitch', async () => {
  const stitchCalls: unknown[] = [];
  const res = await dispatchPilotTvTool(
    'opendesign_studio_action',
    {
      studio: 'tv',
      action: 'stage_produce',
      projectId: 'proj-1',
      params: {
        nodeId: 'ed1',
      },
    },
    makeAuth(),
    makePort(stitchCalls),
  );

  assert.equal(stitchCalls.length, 1);
  assert.equal(res.result.zeroCredit, true);
  assert.equal(res.result.confirmationRequired, false);
});

test('OPEND-8745: stage_produce dryRun=true on editor node returns 0-credit advisory instead of INVALID_BATCH', async () => {
  const stitchCalls: unknown[] = [];
  const res = await dispatchPilotTvTool(
    'opendesign_studio_action',
    {
      studio: 'tv',
      action: 'stage_produce',
      projectId: 'proj-1',
      params: {
        dryRun: true,
        stage: 'stitch',
        nodeId: 'ed1',
      },
    },
    makeAuth(),
    makePort(stitchCalls),
  );

  assert.equal(stitchCalls.length, 0);
  assert.equal(res.result.dryRun, true);
  assert.equal(res.result.zeroCredit, true);
  assert.equal(res.result.confirmationRequired, false);
  assert.equal(res.result.queuedJobs, 0);
});

test('OPEND-8745: paid video node without quoteId STILL enforces QUOTE_CONFIRMATION_REQUIRED', async () => {
  const stitchCalls: unknown[] = [];
  await assert.rejects(
    () => dispatchPilotTvTool(
      'opendesign_studio_action',
      {
        studio: 'tv',
        action: 'stage_produce',
        projectId: 'proj-1',
        canvasId: 'canvas-1',
        requestId: 'req-paid-1',
        params: {
          expectedRevision: '7',
          nodeId: 'v1',
        },
      },
      makeAuth(),
      makePort(stitchCalls),
    ),
    (err: unknown) =>
      err instanceof CloudError
      && err.status === 409
      && err.details?.legacyCode === 'QUOTE_CONFIRMATION_REQUIRED',
  );
  assert.equal(stitchCalls.length, 0);
});
