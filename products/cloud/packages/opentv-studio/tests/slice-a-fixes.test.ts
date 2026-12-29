import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  getNodeInputPorts,
  getNodeOutputPorts,
} from '../../opentv-shared/canvas-port-specs.ts';
import {
  canConnectPorts,
  canNodesConnect,
  canvasPortMode,
  getEdgeSemanticBadge,
  reconcileEdgesForNodeMode,
  resolveConnectionPlan,
} from '../../opentv-shared/canvas-ports.ts';
import { CURATED_MODELS } from '../../opentv-shared/model-presets.ts';
import type { CanvasEdge, CanvasNode, NodeType } from '../../opentv-shared/types.ts';
import {
  canvasDocument,
  normalizeCanvasNode,
  projectDocument,
} from '../web/src/api/cloudCanvas.ts';
import { productMediaUrl } from '../web/src/api/transport.ts';
import {
  buildSeedanceBannerNodeData,
  isSeedance25FallbackModel,
  resolveSeedanceBannerModel,
} from '../web/src/components/home/seedanceBannerHelper.ts';
import {
  buildSuperAgentMessage,
  mapExecutionModeForSuperAgent,
} from '../web/src/components/home/superAgentHandoff.ts';
import {
  formatModelLabel,
  sanitizeTemplateNodeLabel,
} from '../web/src/components/home/templateHelpers.ts';
import {
  filterSupportedComposerFiles,
  isSupportedComposerFile,
} from '../web/src/utils/composerFiles.ts';
import { formatUserError } from '../web/src/utils/errorDisplay.ts';

describe('T1-01: Canvas port & graph crash defense', () => {
  it('returns empty port arrays instead of undefined for unknown or empty node types', () => {
    const unknownTypes = ['character', 'scene', 'shot', 'note', '', undefined] as unknown as NodeType[];
    for (const type of unknownTypes) {
      assert.deepEqual(getNodeInputPorts(type), []);
      assert.deepEqual(getNodeOutputPorts(type), []);
      assert.equal(canNodesConnect(type, 'video'), false);
      assert.equal(canNodesConnect('image', type), false);
    }
  });

  it('safely handles unknown node types and missing data in canvas-ports helpers', () => {
    const unknownNode = {
      id: 'n-unknown',
      type: 'character' as unknown as NodeType,
      position: { x: 0, y: 0 },
      data: undefined as unknown as CanvasNode['data'],
    };
    const videoNode: CanvasNode = {
      id: 'n-video',
      type: 'video',
      position: { x: 100, y: 0 },
      data: { label: 'Shot 1' },
    };

    assert.equal(canvasPortMode(unknownNode), undefined);
    assert.equal(canvasPortMode(null), undefined);

    const check = canConnectPorts(unknownNode.type, null, 'video', null);
    assert.equal(check.valid, false);

    const edge: CanvasEdge = { id: 'e1', source: 'n-unknown', target: 'n-video' };
    const map = new Map<string, CanvasNode>([
      [unknownNode.id, unknownNode],
      [videoNode.id, videoNode],
    ]);
    assert.deepEqual(getEdgeSemanticBadge(edge, map, true), { label: undefined, channel: 'text' });

    const plan = resolveConnectionPlan([], unknownNode, videoNode, null, null, map);
    assert.equal(plan.status, 'invalid');

    const reconciled = reconcileEdgesForNodeMode(unknownNode, [edge], map);
    assert.equal(reconciled.edges.length, 1);
  });

  it('normalizes malformed cloud canvas nodes missing position, data, or valid scriptShots', () => {
    const malformed = {
      id: 'n-1',
      type: 'script',
      position: { x: Number.NaN, y: undefined } as unknown as { x: number; y: number },
      data: { label: 'Broken', scriptShots: 'not-an-array' } as unknown as CanvasNode['data'],
    } as CanvasNode;

    const normalized = normalizeCanvasNode(malformed);
    assert.deepEqual(normalized.position, { x: 0, y: 0 });
    assert.equal(normalized.data.scriptShots, undefined);

    const doc = canvasDocument('proj-1', {
      id: '7d5d1bc8-8a7e-4b3a-9c5a-2a7a1a8a3d91',
      revision: 1,
      graph: {
        nodes: [{ id: 'n-2', type: 'character' } as unknown as CanvasNode],
        edges: [],
      },
      nodePositions: {},
    });
    assert.equal(doc.name, 'Canvas 1');
    assert.deepEqual(doc.nodes[0].position, { x: 0, y: 0 });
    assert.deepEqual(doc.nodes[0].data, {});
  });
});

describe('T1-03: Home composer file allowlist & RT-B2 SuperAgent handoff contract', () => {
  it('blocks executable and unsupported files while allowing creative media and docs', () => {
    assert.equal(isSupportedComposerFile({ name: 'fake.exe', type: 'application/octet-stream' }), false);
    assert.equal(isSupportedComposerFile({ name: 'payload.exe', type: 'image/png' }), false);
    assert.equal(isSupportedComposerFile({ name: 'script.sh', type: 'text/plain' }), false);
    assert.equal(isSupportedComposerFile({ name: 'unknown.xyz', type: '' }), false);
    // Block XSS / markup vectors (svg, xml, html, extensionless text/html or image/svg+xml)
    assert.equal(isSupportedComposerFile({ name: 'vector.svg', type: 'image/svg+xml' }), false);
    assert.equal(isSupportedComposerFile({ name: 'feed.xml', type: 'application/xml' }), false);
    assert.equal(isSupportedComposerFile({ name: 'page.html', type: 'text/html' }), false);
    assert.equal(isSupportedComposerFile({ name: 'noext', type: 'text/html' }), false);
    assert.equal(isSupportedComposerFile({ name: 'noext', type: 'image/svg+xml' }), false);
    assert.equal(isSupportedComposerFile({ name: 'disguised.png', type: 'image/svg+xml' }), false);

    assert.equal(isSupportedComposerFile({ name: 'hero.png', type: 'image/png' }), true);
    assert.equal(isSupportedComposerFile({ name: 'clip.mp4', type: 'video/mp4' }), true);
    assert.equal(isSupportedComposerFile({ name: 'bgm.mp3', type: 'audio/mpeg' }), true);
    assert.equal(isSupportedComposerFile({ name: 'episode1.md', type: 'text/markdown' }), true);
    assert.equal(
      isSupportedComposerFile({
        name: 'script.docx',
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
      true,
      'standard .docx openxml MIME must be accepted',
    );
    assert.equal(isSupportedComposerFile({ name: 'stage.glb', type: '' }), true);

    const { accepted, rejected } = filterSupportedComposerFiles([
      { name: 'frame.webp', type: 'image/webp' },
      { name: 'malware.exe', type: '' },
      { name: 'dialogue.srt', type: 'text/plain' },
    ]);
    assert.deepEqual(
      accepted.map((f) => f.name),
      ['frame.webp', 'dialogue.srt'],
    );
    assert.deepEqual(
      rejected.map((f) => f.name),
      ['malware.exe'],
    );
  });

  it('builds locked RT-B2 postMessage payloads without projectId/canvasId on Home 0->1', () => {
    assert.equal(mapExecutionModeForSuperAgent('canvas-only'), 'canvas');
    assert.equal(mapExecutionModeForSuperAgent('plan'), 'plan');
    assert.equal(mapExecutionModeForSuperAgent('auto'), 'auto');

    const homeMsg = buildSuperAgentMessage({
      handoffId: 'hoff-1',
      prompt: 'Make a 15s cyber short drama',
      aspectRatio: '9:16',
      executionMode: mapExecutionModeForSuperAgent('canvas-only'),
      permissionMode: 'on-request',
    });
    assert.equal(homeMsg.type, 'opentv:super-agent');
    assert.equal(homeMsg.handoffId, 'hoff-1');
    assert.equal(homeMsg.prompt, 'Make a 15s cyber short drama');
    assert.equal(homeMsg.aspectRatio, '9:16');
    assert.equal(homeMsg.executionMode, 'canvas');
    assert.equal(homeMsg.permissionMode, 'on-request');
    assert.equal('projectId' in homeMsg, false);
    assert.equal('canvasId' in homeMsg, false);

    const canvasMsg = buildSuperAgentMessage({
      prompt: '',
      projectId: 'proj-1',
      canvasId: 'canvas-1',
    });
    assert.equal(canvasMsg.projectId, 'proj-1');
    assert.equal(canvasMsg.canvasId, 'canvas-1');
  });
});

describe('T1-08: Static asset base path resolution', () => {
  it('prefixes static media paths with BASE_URL without double-prefixing', () => {
    assert.equal(productMediaUrl('/covers/neon-rain.jpg', '/opentv-app/'), '/opentv-app/covers/neon-rain.jpg');
    assert.equal(productMediaUrl('/stills/project-studio.webp', '/opentv-app/'), '/opentv-app/stills/project-studio.webp');
    assert.equal(productMediaUrl('/campaigns/yearend-hero.webp', '/opentv-app/'), '/opentv-app/campaigns/yearend-hero.webp');
    assert.equal(productMediaUrl('/model-icons/seedance.svg', '/opentv-app/'), '/opentv-app/model-icons/seedance.svg');
    assert.equal(productMediaUrl('/covers/neon-rain.jpg', '/'), '/covers/neon-rain.jpg');
    assert.equal(productMediaUrl('https://cdn.example.com/a.jpg', '/opentv-app/'), 'https://cdn.example.com/a.jpg');
  });
});

describe('T1-09: Seedance banner, cloud project metadata, and archive error copy', () => {
  it('resolves Seedance model and preserves 16:9 HD specs instead of silently dropping to 9:16 720p', () => {
    const cloudCatalog = CURATED_MODELS.map((m) => ({
      ...m,
      providerKind: 'opendesign-account' as const,
      providerId: 'opendesign',
    }));
    const match = resolveSeedanceBannerModel(cloudCatalog);
    assert.ok(match.model, 'should match available Seedance model');
    assert.match(match.model.id, /seedance/i);
    assert.equal(match.tier, 'fallback-seedance');

    const nodeData = buildSeedanceBannerNodeData({
      label: 'Seedance',
      prompt: 'Rainy neon chase',
      aspectRatio: '16:9',
      model: match.model,
    });
    assert.equal(nodeData.aspectRatio, '16:9');
    assert.equal(nodeData.resolution, '1080p');
    assert.equal(nodeData.durationSec, 5);

    const fallbackData = buildSeedanceBannerNodeData({
      label: 'Seedance',
      prompt: 'Rainy neon chase',
      aspectRatio: '16:9',
    });
    assert.equal(fallbackData.aspectRatio, '16:9');
    assert.equal(fallbackData.resolution, '1080p');

    // Hyphenated cloud Seedance 2.5 model IDs (e.g. doubao-seedance-2-5-flash-261115) must be recognized as 2.5 fallback
    const hyphenatedCatalog = [
      {
        id: 'opendesign:doubao-seedance-2-5-flash-261115',
        name: 'Seedance Flash',
        displayName: 'Seedance Flash',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account' as const,
        modality: 'video' as const,
        categories: ['VIDEO'],
        description: '',
        supportedModes: ['text-to-video'],
      },
    ];
    const hyphenMatch = resolveSeedanceBannerModel(hyphenatedCatalog as never);
    assert.equal(hyphenMatch.tier, 'fallback-seedance');
    assert.equal(isSeedance25FallbackModel(hyphenMatch), true, 'hyphenated 2-5 cloud model ID must map to 2.5 display version');
  });

  it('reads real project aspectRatio and kind instead of unconditionally hardcoding short-drama 9:16', () => {
    const explicit = projectDocument({
      id: 'p1',
      name: 'Widescreen Film',
      createdAt: '2026-01-01T00:00:00Z',
      aspectRatio: '16:9',
      kind: 'comic-drama',
    });
    assert.equal(explicit.aspectRatio, '16:9');
    assert.equal(explicit.kind, 'comic-drama');

    const inferred = projectDocument(
      { id: 'p2', name: 'Inferred', createdAt: '2026-01-01T00:00:00Z' },
      [
        canvasDocument('p2', {
          id: 'c1',
          revision: 1,
          graph: {
            name: 'Canvas 1',
            nodes: [{ id: 'n1', type: 'video', position: { x: 0, y: 0 }, data: { aspectRatio: '16:9' } }],
            edges: [],
          },
          nodePositions: {},
        }),
      ],
    );
    assert.equal(inferred.aspectRatio, '16:9');
  });

  it('formats bare invalid_archive backend error code into friendly localized copy', () => {
    const zh = formatUserError('invalid_archive', 'zh-CN', { context: 'toast' });
    const en = formatUserError('invalid_archive', 'en-US', { context: 'toast' });
    assert.match(zh, /项目压缩包格式无效/);
    assert.match(en, /Project archive is invalid/i);
  });
});

describe('T1-10: Template model formatting and garbled node label sanitization', () => {
  it('cleans raw vendor-prefixed and slashless model IDs into readable labels', () => {
    assert.equal(formatModelLabel('tamar-google-gemini-pro'), 'Gemini Pro');
    assert.equal(formatModelLabel('MiniMax-Hailuo-2.3'), 'MiniMax Hailuo 2.3');
    assert.equal(formatModelLabel('midjourney-v7'), 'Midjourney V7');
    assert.equal(formatModelLabel('nano-banana'), 'Nano Banana');
    assert.equal(formatModelLabel('bytedance/seedance-2.5/image-to-video'), 'Seedance 2.5');
    assert.equal(
      formatModelLabel('opendesign:brand-new-v9', [
        { id: 'opendesign:brand-new-v9', name: 'Brand New V9', displayName: 'Brand New V9 Studio' },
      ]),
      'Brand New V9 Studio',
    );
  });

  it('replaces garbled auto-generated node names with clean indexed fallbacks', () => {
    assert.equal(sanitizeTemplateNodeLabel('im3713age', '图片', 2), '图片 3');
    assert.equal(sanitizeTemplateNodeLabel('1758448936999141_4', '视频', 0), '视频 1');
    assert.equal(sanitizeTemplateNodeLabel('33131', '文本', 1), '文本 2');
    assert.equal(sanitizeTemplateNodeLabel('aQvtTt', '图片', 4), '图片 5');
    assert.equal(sanitizeTemplateNodeLabel('_保持图一角色一致性', '图片', 0), '保持图一角色一致性');
    assert.equal(sanitizeTemplateNodeLabel('主角特写镜头', '图片', 0), '主角特写镜头');
  });
});
