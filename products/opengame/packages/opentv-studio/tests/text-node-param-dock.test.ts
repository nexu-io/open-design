import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CanvasDocument, NodeType } from '../../opentv-shared/types.ts';
import { projectDocument } from '../web/src/api/cloudCanvas.ts';
import {
  canNodeCarryProjectAspectRatio,
  defaultNodeMediaSpecs,
  formatTextNodeTakeButtonLabel,
  isTextOnlyNodeType,
  resolveNodeDockControlVisibility,
} from '../web/src/utils/nodeParamVisibility.ts';

describe('OPEND-8389: text/script node dock visibility & default media spec hygiene', () => {
  it('omits unused aspectRatio and 720p resolution on newly created text, script, and audio nodes', () => {
    for (const nodeType of ['text', 'script', 'audio'] as const) {
      const specs = defaultNodeMediaSpecs(nodeType, '9:16');
      assert.deepEqual(specs, {});
      assert.equal('aspectRatio' in specs, false);
      assert.equal('resolution' in specs, false);
    }

    // Director keeps frame aspectRatio for shot breakdown without bogus 720p video resolution.
    assert.deepEqual(defaultNodeMediaSpecs('director', '16:9'), { aspectRatio: '16:9' });

    // Visual & stage nodes preserve their existing defaults.
    assert.deepEqual(defaultNodeMediaSpecs('image', '9:16'), {
      aspectRatio: '9:16',
      resolution: '1K',
    });
    assert.deepEqual(defaultNodeMediaSpecs('video', '16:9'), {
      aspectRatio: '16:9',
      resolution: '720p',
    });
    assert.deepEqual(defaultNodeMediaSpecs('editor', '16:9'), {
      aspectRatio: '16:9',
      resolution: '720p',
    });
  });

  it('hides spec popover and negative/seed controls on single-take text/script/director nodes', () => {
    for (const nodeType of ['text', 'script', 'director'] as const) {
      assert.equal(isTextOnlyNodeType(nodeType), true);

      const single = resolveNodeDockControlVisibility(nodeType, 1);
      assert.equal(single.isTextOnly, true);
      assert.equal(single.showParamsButton, false);
      assert.equal(single.showNegativeAndSeed, false);

      const zero = resolveNodeDockControlVisibility(nodeType, 0);
      assert.equal(zero.showParamsButton, false);
      assert.equal(zero.showNegativeAndSeed, false);

      // Multi-take text/script nodes expose version switching without image specs or negative/seed controls.
      const multi = resolveNodeDockControlVisibility(nodeType, 3);
      assert.equal(multi.showParamsButton, true);
      assert.equal(multi.showNegativeAndSeed, false);
    }

    assert.equal(formatTextNodeTakeButtonLabel(0, 3, true), '版本 v1/3');
    assert.equal(formatTextNodeTakeButtonLabel(2, 3, false), 'Take v3/3');
  });

  it('preserves full parameter & negative/seed controls for image, video, and audio nodes', () => {
    for (const nodeType of ['image', 'video', 'audio'] as NodeType[]) {
      const vis = resolveNodeDockControlVisibility(nodeType, 0);
      assert.equal(vis.isTextOnly, false);
      assert.equal(vis.showParamsButton, true);
      assert.equal(vis.showNegativeAndSeed, true);
    }
  });

  it('ignores legacy aspectRatio fields on text/script/audio nodes when inferring project aspectRatio', () => {
    assert.equal(canNodeCarryProjectAspectRatio('text'), false);
    assert.equal(canNodeCarryProjectAspectRatio('script'), false);
    assert.equal(canNodeCarryProjectAspectRatio('audio'), false);
    assert.equal(canNodeCarryProjectAspectRatio('video'), true);
    assert.equal(canNodeCarryProjectAspectRatio('image'), true);
    assert.equal(canNodeCarryProjectAspectRatio('director'), true);

    const legacyDoc: CanvasDocument = {
      id: 'c-legacy',
      projectId: 'p-legacy',
      name: 'Main',
      nodes: [
        {
          id: 'n-text',
          type: 'text',
          position: { x: 0, y: 0 },
          data: { label: 'Text', aspectRatio: '9:16', resolution: '720p' },
        },
        {
          id: 'n-video',
          type: 'video',
          position: { x: 400, y: 0 },
          data: { label: 'Shot 1', aspectRatio: '16:9', resolution: '720p' },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      updatedAt: '2026-12-22T00:00:00.000Z',
    };

    const inferredProject = projectDocument({ id: 'p-legacy', name: 'Legacy' }, [legacyDoc]);
    assert.equal(inferredProject.aspectRatio, '16:9');
  });
});
