import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isCanvasWorkflowRunning } from '../web/src/components/canvas/canvasRunState.ts';
import {
  cacheRemakePlatformImport,
  clearRemakePlatformImportCache,
  getCachedRemakePlatformImport,
  resolveRemakeCapabilitiesState,
} from '../web/src/components/remake/remakeCapabilities.ts';

describe('OPEND-8499: CanvasBottomBar isCanvasWorkflowRunning', () => {
  it('returns true when any node on canvas is running or queued', () => {
    assert.equal(
      isCanvasWorkflowRunning([{ data: { status: 'running' } }], [], 'p1', 'c1'),
      true,
    );
    assert.equal(
      isCanvasWorkflowRunning([{ data: { status: 'queued' } }], [], 'p1', 'c1'),
      true,
    );
    assert.equal(
      isCanvasWorkflowRunning([{ data: { status: 'idle' } }], [], 'p1', 'c1'),
      false,
    );
  });

  it('returns true when a cloud generation job for the active canvas is active even if node.data.status is still idle', () => {
    const jobs = [
      { id: 'j1', projectId: 'p1', canvasId: 'c1', kind: 'node', status: 'running' },
    ];
    assert.equal(
      isCanvasWorkflowRunning([{ data: { status: 'idle' } }], jobs, 'p1', 'c1'),
      true,
    );
    assert.equal(
      isCanvasWorkflowRunning([{ data: { status: 'idle' } }], jobs, 'p1', 'other-canvas'),
      false,
    );
  });

  it('ignores finished jobs and non-execution housekeeping jobs (exports, uploads, agent chat)', () => {
    const jobs = [
      { id: 'j-done', projectId: 'p1', canvasId: 'c1', kind: 'node', status: 'completed', finishedAt: '2026-12-22T00:00:00Z' },
      { id: 'j-upload', projectId: 'p1', canvasId: 'c1', kind: 'asset-upload', status: 'running' },
      { id: 'j-export', projectId: 'p1', canvasId: 'c1', kind: 'export', status: 'running' },
      { id: 'j-agent', projectId: 'p1', canvasId: 'c1', kind: 'agent-message', status: 'running' },
    ];
    assert.equal(
      isCanvasWorkflowRunning([{ data: { status: 'idle' } }], jobs, 'p1', 'c1'),
      false,
    );
  });
});

describe('OPEND-8516: AdaptStudio remake capabilities loading state', () => {
  it('stays neutral (directOnlyConfirmed=false, loading=true) while cloud capabilities are still loading', () => {
    const state = resolveRemakeCapabilitiesState({
      scrape: false,
      cloudGeneration: 1,
      resolved: null,
    });
    assert.equal(state.loading, true);
    assert.equal(state.platform, false);
    assert.equal(state.directOnlyConfirmed, false);
    assert.equal(state.validationMode, 'platform');
  });

  it('settles cleanly to platform mode when platformImport=true and direct-only when platformImport=false', () => {
    const supported = resolveRemakeCapabilitiesState({
      scrape: false,
      cloudGeneration: 2,
      resolved: { generation: 2, platformImport: true },
    });
    assert.equal(supported.loading, false);
    assert.equal(supported.platform, true);
    assert.equal(supported.directOnlyConfirmed, false);
    assert.equal(supported.validationMode, 'platform');

    const unsupported = resolveRemakeCapabilitiesState({
      scrape: false,
      cloudGeneration: 2,
      resolved: { generation: 2, platformImport: false },
    });
    assert.equal(unsupported.loading, false);
    assert.equal(unsupported.platform, false);
    assert.equal(unsupported.directOnlyConfirmed, true);
    assert.equal(unsupported.validationMode, 'direct');
  });

  it('re-enters loading state on workspace switch (generation bump) and caches per generation', () => {
    clearRemakePlatformImportCache();
    assert.equal(getCachedRemakePlatformImport(1), null);
    cacheRemakePlatformImport(1, true);
    assert.deepEqual(getCachedRemakePlatformImport(1), { generation: 1, platformImport: true });
    assert.equal(getCachedRemakePlatformImport(2), null);

    const switched = resolveRemakeCapabilitiesState({
      scrape: false,
      cloudGeneration: 2,
      resolved: { generation: 1, platformImport: true },
    });
    assert.equal(switched.loading, true);
    assert.equal(switched.directOnlyConfirmed, false);
  });
});
