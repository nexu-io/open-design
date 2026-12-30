import test from 'node:test';
import assert from 'node:assert/strict';
import { upgradeAgentLinks } from '../../opentv-shared/agent-canvas-links.ts';
import type { CanvasDocument } from '../../opentv-shared/types.ts';

test('repair only once without reimporting media, moving nodes or undoing user deletions', () => {
  const doc = {
    nodes: ['image', 'video'].map(type => ({ id: type, type, position: { x: 10, y: 20 },
      data: { outputAssets: [{ relativePath: type }] } })),
    agentMedia: ['image', 'video'].map(key => ({ key, nodeId: key, relativePath: key })),
    edges: [],
  } as unknown as CanvasDocument;
  const links = [{ key: 'video', inputs: ['image'] }];
  const fixed = upgradeAgentLinks(doc, links);
  assert.equal(fixed.edges.length, 1);
  assert.equal(fixed.edges[0].source, 'image');
  assert.equal(fixed.edges[0].target, 'video');
  assert.equal(fixed.nodes[1].data.mode, 'image-to-video');
  assert.equal(fixed.nodes[1].data.outputAssets, doc.nodes[1].data.outputAssets);
  assert.deepEqual(fixed.nodes[1].position, doc.nodes[1].position);
  const disconnected = { ...fixed, edges: [] };
  assert.equal(upgradeAgentLinks(disconnected, links), disconnected);
  const removed = { ...doc, nodes: doc.nodes.slice(1) };
  assert.equal(upgradeAgentLinks(removed, links), removed);
  const manual = { ...doc, edges: fixed.edges };
  assert.equal(upgradeAgentLinks(manual, links), manual);
});
