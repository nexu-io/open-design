import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CURATED_MODELS } from '../../../../packages/opentv-shared/model-presets.ts';
import { imageReferenceModelError } from '../../../../packages/opentv-shared/node-validation.ts';
import type { CanvasNode } from '../../../../packages/opentv-shared/types.ts';
import { extractProjectEntities } from '../projects/entities.ts';
import { ProjectStore } from '../projects/store.ts';
import { BUILTIN_WORKFLOW_TEMPLATES } from '../projects/templates.ts';
import { WorkflowExecutor, type ProviderGatewayLike } from './executor.ts';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b0AAAAASUVORK5CYII=',
  'base64',
);

const TINY_MP4 = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');

function makeDirectorCanvasNodes(prompt: string): CanvasNode[] {
  return [
    {
      id: 'n-premise',
      type: 'text',
      position: { x: 80, y: 240 },
      data: { label: '剧情梗概', nodeType: 'text', status: 'idle', prompt },
    },
    {
      id: 'n-director',
      type: 'director',
      position: { x: 560, y: 240 },
      data: {
        label: 'AI 导演台',
        nodeType: 'director',
        status: 'idle',
        aspectRatio: '9:16',
        autoCreateWorkflow: true,
        prompt,
      },
    },
  ];
}

describe('Director + character turnaround end-to-end auto-wiring and workflow execution', () => {
  it('Verification Case 1: extract characters (idle) -> director breakdown -> run workflow executes turnaround first and feeds keyframes without text-only model conflict', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-director-case1-'));
    try {
      const store = new ProjectStore(tmpDir);
      const created = await store.createProject({ name: 'Neon Rain Test', aspectRatio: '9:16' });
      const initialCanvas = await store.getCanvas(created.project.id, created.canvas.id);
      await store.updateCanvas(created.project.id, initialCanvas.id, {
        nodes: makeDirectorCanvasNodes('雨夜天台，黑风衣侦探林夜接到神秘线人电话，三分钟内赶往旧码头。'),
        edges: [{ id: 'e-prem-dir', source: 'n-premise', target: 'n-director' }],
      });

      const bindingRequests: Array<{ nodeType: string; mode?: string; hasReferenceImages?: boolean }> = [];
      const imageCalls: Array<{ prompt: string; mode?: string; model?: string; imagePaths?: string[] }> = [];
      const textPrompts: string[] = [];

      const providers: ProviderGatewayLike = {
        async resolveNodeModelBinding(input) {
          bindingRequests.push({
            nodeType: input.nodeType,
            mode: input.mode,
            hasReferenceImages: input.hasReferenceImages,
          });
          if (input.nodeType === 'image') {
            if (input.mode === 'image-to-image' || input.hasReferenceImages) {
              return { model: 'google/nano-banana-3/edit', providerId: 'atlascloud' };
            }
            return { model: 'google/nano-banana-3/text-to-image', providerId: 'atlascloud' };
          }
          if (input.nodeType === 'video') {
            return { model: 'minimax/h3-developer/image-to-video', providerId: 'atlascloud' };
          }
          if (input.nodeType === 'audio') {
            return { model: 'google/gemini-2.5-flash-tts', providerId: 'atlascloud' };
          }
          return {};
        },
        async validateMediaBindings(nodes, _signal, contexts) {
          for (const node of nodes) {
            if (node.type !== 'image') continue;
            const ctx = contexts?.get(node.id);
            if (!ctx?.hasReferenceImages || !node.data.model) continue;
            const descriptor = CURATED_MODELS.find(m => m.id === node.data.model);
            if (descriptor) {
              const conflict = imageReferenceModelError(descriptor, node.data.mode);
              if (conflict) throw new Error(`Unexpected text-only model conflict on ${node.id}: ${conflict}`);
            }
          }
        },
        async generateText(req) {
          textPrompts.push(req.prompt);
          if (req.prompt.includes('提取所有核心角色')) {
            return {
              text: JSON.stringify({
                entities: [
                  {
                    name: '林夜',
                    kind: 'character',
                    description: '黑风衣侦探',
                    visualPrompt: 'East Asian male detective Lin Ye, black trench coat, rain-damp hair',
                    voiceId: 'Fenrir',
                  },
                ],
              }),
              model: 'mock-text',
            };
          }
          return {
            text: JSON.stringify({
              title: '霓虹雨夜',
              shots: [
                {
                  index: 1,
                  title: '天台来电',
                  scene: '林夜站在雨夜天台接电话',
                  characters: ['林夜'],
                  visualPrompt: 'Detective Lin Ye in black trench coat on rainy rooftop',
                  motionPrompt: 'Slow dolly-in through rain',
                  durationSec: 5,
                },
                {
                  index: 2,
                  title: '急奔码头',
                  scene: '林夜冲向霓虹旧码头',
                  characters: ['林夜'],
                  visualPrompt: 'Detective Lin Ye running toward neon harbor dock',
                  motionPrompt: 'Dynamic tracking shot',
                  durationSec: 5,
                },
              ],
            }),
            model: 'mock-text',
          };
        },
        async generateImage(req) {
          imageCalls.push({
            prompt: req.prompt,
            mode: req.mode,
            model: req.model,
            imagePaths: req.imagePaths,
          });
          return {
            outputs: [{ buffer: TINY_PNG, mimeType: 'image/png', filename: 'frame.png' }],
            model: req.model ?? 'google/nano-banana-3/edit',
            costUsd: 0.01,
          };
        },
        async generateVideo(req) {
          return {
            outputs: [{ buffer: TINY_MP4, mimeType: 'video/mp4', filename: 'clip.mp4' }],
            model: req.model ?? 'minimax/h3-developer/image-to-video',
            costUsd: 0.05,
          };
        },
        async generateAudio(req) {
          return {
            outputs: [{ buffer: Buffer.from('ID3mock'), mimeType: 'audio/mpeg', filename: 'vo.mp3' }],
            model: req.model ?? 'google/gemini-2.5-flash-tts',
            costUsd: 0.01,
          };
        },
      };

      // Step 1: Extract characters -> creates idle turnaround node AND wires it upstream into n-director
      const extracted = await extractProjectEntities(store, providers, created.project.id, {
        canvasId: initialCanvas.id,
        sourceNodeId: 'n-director',
        createCharacterNodes: true,
        createMaterialPresets: false,
      });
      assert.equal(extracted.createdNodes.length, 1);
      const charNode = extracted.createdNodes[0];
      assert.equal(charNode.data.status, 'idle');
      assert.equal(charNode.data.role, 'character');
      assert.equal(extracted.createdEdges.length, 1);
      assert.deepEqual(extracted.createdEdges[0], {
        id: `edge-${charNode.id}-n-director-ref`,
        source: charNode.id,
        target: 'n-director',
        sourceHandle: 'out_image',
        targetHandle: 'ref_image',
      });

      // Step 2: Run Director while turnaround node is still idle (ungenerated)
      const executor = new WorkflowExecutor(store, providers);
      const dirRes = await executor.runNode(created.project.id, initialCanvas.id, 'n-director');
      const afterDir = dirRes.canvas;

      const shotImgNodes = afterDir.nodes.filter(n => n.id.startsWith('shot-img-'));
      const shotVidNodes = afterDir.nodes.filter(n => n.id.startsWith('shot-vid-'));
      assert.equal(shotImgNodes.length, 2);
      assert.equal(shotVidNodes.length, 2);

      // Director prompt received the idle turnaround ref note
      assert.match(textPrompts[1], /角色三视图 · 林夜（角色名：林夜）/);

      // Keyframes were wired from charNode with image-to-image mode and reference-capable edit model
      for (const kf of shotImgNodes) {
        assert.equal(kf.data.mode, 'image-to-image');
        assert.equal(kf.data.model, 'google/nano-banana-3/edit');
        const refEdge = afterDir.edges.find(
          e => e.source === charNode.id && e.target === kf.id && e.targetHandle === 'ref_image',
        );
        assert.ok(refEdge, `missing ref_image edge ${charNode.id} -> ${kf.id}`);
      }
      assert.ok(
        bindingRequests.some(r => r.nodeType === 'image' && r.mode === 'image-to-image' && r.hasReferenceImages === true),
        'autoWireDirectorShots must request an image-to-image reference-capable binding',
      );

      // Video nodes only connect from their keyframe (zero direct turnaround -> video edges)
      for (const vid of shotVidNodes) {
        const incoming = afterDir.edges.filter(e => e.target === vid.id);
        assert.equal(incoming.length, 1);
        assert.ok(incoming[0].source.startsWith('shot-img-'));
      }

      // Step 3: Run turnaround + shot keyframes in one workflow -> turnaround generates FIRST and feeds keyframes
      const runIds = [charNode.id, ...shotImgNodes.map(n => n.id)];
      const wfRes = await executor.runWorkflow(created.project.id, initialCanvas.id, { nodeIds: runIds });
      assert.equal(wfRes.job.status, 'completed', JSON.stringify(wfRes.job));

      assert.equal(imageCalls.length, 3);
      // First call MUST be the character turnaround (text-to-image, no upstream imagePaths)
      assert.equal(imageCalls[0].mode, 'text-to-image');
      assert.equal(imageCalls[0].model, 'google/nano-banana-3/text-to-image');
      assert.deepEqual(imageCalls[0].imagePaths, []);
      // Next two calls MUST be the shot keyframes receiving the generated turnaround file
      const savedTurnaround = wfRes.canvas.nodes.find(n => n.id === charNode.id)?.data.outputAssets?.[0];
      assert.ok(savedTurnaround?.relativePath);
      const expectedTurnaroundAbs = await store.resolveAssetAbsolutePath(created.project.id, savedTurnaround.relativePath);
      for (const kfCall of imageCalls.slice(1)) {
        assert.equal(kfCall.mode, 'image-to-image');
        assert.equal(kfCall.model, 'google/nano-banana-3/edit');
        assert.deepEqual(kfCall.imagePaths, [expectedTurnaroundAbs]);
      }
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('Verification Case 2: multi-character script (>= 2 characters) wires each solo shot only to its participating turnaround sheet and keeps establishing shots clean', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-director-case2-'));
    try {
      const store = new ProjectStore(tmpDir);
      const created = await store.createProject({ name: 'Dual Cast Drama', aspectRatio: '9:16' });
      const initialCanvas = await store.getCanvas(created.project.id, created.canvas.id);
      await store.updateCanvas(created.project.id, initialCanvas.id, {
        nodes: makeDirectorCanvasNodes('侦探林夜与黑客苏晚在雨夜码头联手夺回加密芯片。'),
        edges: [{ id: 'e-prem-dir', source: 'n-premise', target: 'n-director' }],
      });

      const providers: ProviderGatewayLike = {
        async resolveNodeModelBinding(input) {
          if (input.nodeType === 'image') {
            return {
              model: input.mode === 'image-to-image' || input.hasReferenceImages
                ? 'google/nano-banana-3/edit'
                : 'google/nano-banana-3/text-to-image',
              providerId: 'atlascloud',
            };
          }
          return {};
        },
        async generateText(req) {
          if (req.prompt.includes('提取所有核心角色')) {
            return {
              text: JSON.stringify({
                entities: [
                  { name: '林夜', kind: 'character', description: '黑风衣侦探', visualPrompt: 'male detective Lin Ye', voiceId: 'Fenrir' },
                  { name: '苏晚', kind: 'character', description: '短发黑客', visualPrompt: 'female hacker Su Wan', voiceId: 'Kore' },
                ],
              }),
              model: 'mock-text',
            };
          }
          return {
            text: JSON.stringify({
              title: '双主角对决',
              shots: [
                {
                  index: 1,
                  title: '林夜单人特写',
                  scene: '林夜独自在雨中举枪警戒',
                  characters: ['林夜'],
                  visualPrompt: 'Solo shot of male detective Lin Ye in rain',
                  dialogue: '苏晚还没到吗？',
                  durationSec: 5,
                },
                {
                  index: 2,
                  title: '苏晚单人潜入',
                  scene: '苏晚在机房破解终端锁',
                  characters: ['苏晚'],
                  visualPrompt: 'Solo shot of female hacker Su Wan at terminal',
                  dialogue: '防火墙还有十秒。',
                  durationSec: 5,
                },
                {
                  index: 3,
                  title: '双人汇合',
                  scene: '林夜与苏晚背靠背面对追兵',
                  characters: ['林夜', '苏晚'],
                  visualPrompt: 'Lin Ye and Su Wan standing back to back in rainy dock',
                  durationSec: 5,
                },
                {
                  index: 4,
                  title: '码头空镜',
                  scene: '暴雨中的空旷集装箱码头航拍',
                  characters: [],
                  visualPrompt: 'Aerial wide shot of empty rainy harbor dock',
                  durationSec: 4,
                },
              ],
            }),
            model: 'mock-text',
          };
        },
        async generateImage() {
          return { outputs: [{ buffer: TINY_PNG, mimeType: 'image/png' }], model: 'mock-image' };
        },
        async generateVideo() {
          return { outputs: [{ buffer: TINY_MP4, mimeType: 'video/mp4' }], model: 'mock-video' };
        },
        async generateAudio() {
          return { outputs: [{ buffer: Buffer.from('ID3'), mimeType: 'audio/mpeg' }], model: 'mock-audio' };
        },
      };

      const extracted = await extractProjectEntities(store, providers, created.project.id, {
        canvasId: initialCanvas.id,
        sourceNodeId: 'n-director',
        createCharacterNodes: true,
        createMaterialPresets: false,
      });
      assert.equal(extracted.createdNodes.length, 2);
      assert.equal(extracted.createdEdges.length, 2);

      const linEnt = extracted.entities.find(e => e.name === '林夜');
      const suEnt = extracted.entities.find(e => e.name === '苏晚');
      assert.ok(linEnt?.refNodeId);
      assert.ok(suEnt?.refNodeId);

      const executor = new WorkflowExecutor(store, providers);
      const dirRes = await executor.runNode(created.project.id, initialCanvas.id, 'n-director');
      const shots = dirRes.node.data.scriptShots ?? [];
      assert.equal(shots.length, 4);

      const refSourcesFor = (imgNodeId: string) =>
        dirRes.canvas.edges
          .filter(e => e.target === imgNodeId && e.targetHandle === 'ref_image')
          .map(e => e.source);
      const nodeOf = (id: string) => dirRes.canvas.nodes.find(n => n.id === id)!;

      // Shot 1: Lin Ye solo -> ONLY char-linye, image-to-image + edit model
      assert.deepEqual(refSourcesFor(shots[0].imageNodeId!), [linEnt.refNodeId]);
      assert.equal(nodeOf(shots[0].imageNodeId!).data.mode, 'image-to-image');
      assert.equal(nodeOf(shots[0].imageNodeId!).data.model, 'google/nano-banana-3/edit');

      // Shot 2: Su Wan solo -> ONLY char-suwan, image-to-image + edit model
      assert.deepEqual(refSourcesFor(shots[1].imageNodeId!), [suEnt.refNodeId]);
      assert.equal(nodeOf(shots[1].imageNodeId!).data.mode, 'image-to-image');
      assert.equal(nodeOf(shots[1].imageNodeId!).data.model, 'google/nano-banana-3/edit');

      // Shot 3: Two-shot -> BOTH turnarounds, image-to-image + edit model
      assert.deepEqual(refSourcesFor(shots[2].imageNodeId!).sort(), [linEnt.refNodeId, suEnt.refNodeId].sort());
      assert.equal(nodeOf(shots[2].imageNodeId!).data.mode, 'image-to-image');

      // Shot 4: Characterless establishing shot -> ZERO turnaround refs, stays text-to-image
      assert.deepEqual(refSourcesFor(shots[3].imageNodeId!), []);
      assert.equal(nodeOf(shots[3].imageNodeId!).data.mode, 'text-to-image');
      assert.equal(nodeOf(shots[3].imageNodeId!).data.model, 'google/nano-banana-3/text-to-image');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('reconnects already-existing disconnected character turnaround nodes to a newly targeted Director without duplicating nodes, and built-in drama/comic templates pass topological workflow execution', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-director-edge-'));
    try {
      const store = new ProjectStore(tmpDir);
      const created = await store.createProject({ name: 'Reconnect & Templates Test', aspectRatio: '9:16' });
      const initialCanvas = await store.getCanvas(created.project.id, created.canvas.id);

      // Existing disconnected turnaround node + entity, plus a Director node
      await store.updateProject(created.project.id, {
        entities: [
          {
            id: 'ent-lin',
            name: '林夜',
            kind: 'character',
            description: '黑风衣侦探',
            visualPrompt: 'East Asian male detective Lin Ye',
            refNodeId: 'char-existing',
          },
        ],
      });
      await store.updateCanvas(created.project.id, initialCanvas.id, {
        nodes: [
          {
            id: 'char-existing',
            type: 'image',
            position: { x: 80, y: -180 },
            data: { label: '角色三视图 · 林夜', nodeType: 'image', role: 'character', status: 'idle', prompt: 'Turnaround' },
          },
          ...makeDirectorCanvasNodes('侦探林夜在雨夜天台接电话'),
        ],
        edges: [{ id: 'e-prem-dir', source: 'n-premise', target: 'n-director' }],
      });

      const providers: ProviderGatewayLike = {
        async generateText() {
          return {
            text: JSON.stringify({
              entities: [
                { name: '林夜', kind: 'character', description: '黑风衣侦探', visualPrompt: 'East Asian male detective Lin Ye', voiceId: 'Fenrir' },
              ],
            }),
            model: 'mock-text',
          };
        },
        async generateImage(req) {
          return { outputs: [{ buffer: TINY_PNG, mimeType: 'image/png' }], model: req.model ?? 'google/nano-banana-3/edit' };
        },
        async generateVideo(req) {
          return { outputs: [{ buffer: TINY_MP4, mimeType: 'video/mp4' }], model: req.model ?? 'minimax/h3-developer/image-to-video' };
        },
        async generateAudio(req) {
          return { outputs: [{ buffer: Buffer.from('ID3'), mimeType: 'audio/mpeg' }], model: req.model ?? 'google/gemini-2.5-flash-tts' };
        },
      };

      const extracted = await extractProjectEntities(store, providers, created.project.id, {
        canvasId: initialCanvas.id,
        createCharacterNodes: true,
        createMaterialPresets: false,
      });
      assert.equal(extracted.createdNodes.length, 0, 'must not duplicate existing character turnaround node');
      assert.equal(extracted.createdEdges.length, 1, 'must wire existing disconnected turnaround node to single Director');
      assert.equal(extracted.createdEdges[0].source, 'char-existing');
      assert.equal(extracted.createdEdges[0].target, 'n-director');
      assert.equal(extracted.createdEdges[0].targetHandle, 'ref_image');

      // Built-in templates (9:16 short drama & 16:9 motion comic) execute turnaround -> keyframe/panel in order with edit model
      for (const templateId of ['tpl-short-drama-9x16', 'tpl-comic-changan-16x9'] as const) {
        const tpl = BUILTIN_WORKFLOW_TEMPLATES.find(t => t.id === templateId);
        assert.ok(tpl, `missing builtin template ${templateId}`);
        const tplProject = await store.createProject({ name: tpl.name, aspectRatio: tpl.aspectRatio });
        await store.updateCanvas(tplProject.project.id, tplProject.canvas.id, {
          nodes: structuredClone(tpl.nodes),
          edges: structuredClone(tpl.edges),
        });
        const imageOrder: Array<{ model?: string; mode?: string; imagePaths?: string[] }> = [];
        const tplProviders: ProviderGatewayLike = {
          ...providers,
          async generateImage(req) {
            imageOrder.push({ model: req.model, mode: req.mode, imagePaths: req.imagePaths });
            return { outputs: [{ buffer: TINY_PNG, mimeType: 'image/png' }], model: req.model ?? 'google/nano-banana-3/edit' };
          },
        };
        const imageNodeIds = tpl.nodes.filter(n => n.type === 'image').map(n => n.id);
        const executor = new WorkflowExecutor(store, tplProviders);
        const res = await executor.runWorkflow(tplProject.project.id, tplProject.canvas.id, { nodeIds: imageNodeIds });
        assert.equal(res.job.status, 'completed', `${templateId} workflow failed: ${JSON.stringify(res.job)}`);
        assert.ok(imageOrder.length >= 2, `${templateId} expected turnaround + >=1 keyframe`);
        assert.equal(imageOrder[0].mode, 'text-to-image', `${templateId} turnaround must execute first`);
        assert.deepEqual(imageOrder[0].imagePaths, []);
        for (const kfCall of imageOrder.slice(1)) {
          assert.equal(kfCall.mode, 'image-to-image', `${templateId} keyframe must execute in image-to-image mode`);
          assert.equal(kfCall.model, 'google/nano-banana-3/edit');
          assert.equal(kfCall.imagePaths?.length, 1, `${templateId} keyframe must receive turnaround image path`);
        }
      }

      // Built-in short drama template Director breakdown annotates character name even when project.entities is empty
      const shortTpl = BUILTIN_WORKFLOW_TEMPLATES.find(t => t.id === 'tpl-short-drama-9x16')!;
      const tplDirProj = await store.createProject({ name: 'Template Director Prompt Test', aspectRatio: '9:16' });
      await store.updateCanvas(tplDirProj.project.id, tplDirProj.canvas.id, {
        nodes: structuredClone(shortTpl.nodes),
        edges: structuredClone(shortTpl.edges),
      });
      const tplDirPrompts: string[] = [];
      const tplDirExecutor = new WorkflowExecutor(store, {
        ...providers,
        async generateText(req) {
          tplDirPrompts.push(req.prompt);
          return {
            text: JSON.stringify({
              title: '霓虹雨夜',
              shots: [{ index: 1, title: '开场', scene: '林夜立于天台', characters: ['林夜'], visualPrompt: 'Lin Ye on roof', durationSec: 5 }],
            }),
            model: 'mock-text',
          };
        },
      });
      await tplDirExecutor.runNode(tplDirProj.project.id, tplDirProj.canvas.id, 'n-director', { autoCreateWorkflow: false });
      assert.match(tplDirPrompts[0] ?? '', /角色三视图 · 林夜（角色名：林夜）/);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('scopes turnaround wiring per Director on multi-director canvases without cross-polluting unrelated directors', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-multi-director-'));
    try {
      const store = new ProjectStore(tmpDir);
      const created = await store.createProject({ name: 'Multi Director Test', aspectRatio: '9:16' });
      const canvas = await store.getCanvas(created.project.id, created.canvas.id);
      await store.updateCanvas(created.project.id, canvas.id, {
        nodes: [
          {
            id: 'dir-a',
            type: 'director',
            position: { x: 400, y: 0 },
            data: { label: 'Director A', nodeType: 'director', status: 'idle', prompt: '侦探林夜雨夜追凶' },
          },
          {
            id: 'dir-b',
            type: 'director',
            position: { x: 400, y: 400 },
            data: { label: 'Director B', nodeType: 'director', status: 'idle', prompt: '剑客陆沉御剑破云' },
          },
        ],
        edges: [],
      });

      let llmCalls = 0;
      const providers: ProviderGatewayLike = {
        async generateText(req) {
          llmCalls += 1;
          if (req.prompt.includes('陆沉')) {
            return {
              text: JSON.stringify({
                entities: [{ name: '陆沉', kind: 'character', description: '剑客', visualPrompt: 'swordsman Lu Chen', voiceId: 'Puck' }],
              }),
              model: 'mock-text',
            };
          }
          return {
            text: JSON.stringify({
              entities: [{ name: '林夜', kind: 'character', description: '侦探', visualPrompt: 'detective Lin Ye', voiceId: 'Fenrir' }],
            }),
            model: 'mock-text',
          };
        },
        async generateImage() {
          return { outputs: [{ buffer: TINY_PNG, mimeType: 'image/png' }], model: 'mock-image' };
        },
        async generateVideo() {
          return { outputs: [{ buffer: TINY_MP4, mimeType: 'video/mp4' }], model: 'mock-video' };
        },
        async generateAudio() {
          return { outputs: [{ buffer: Buffer.from('ID3'), mimeType: 'audio/mpeg' }], model: 'mock-audio' };
        },
      };

      const resA = await store.withUserDataScope(undefined, () =>
        extractProjectEntities(store, providers, created.project.id, {
          canvasId: canvas.id,
          sourceNodeId: 'dir-a',
          text: '侦探林夜雨夜追凶',
          createCharacterNodes: true,
          createMaterialPresets: false,
        }),
      );
      const resB = await store.withUserDataScope(undefined, () =>
        extractProjectEntities(store, providers, created.project.id, {
          canvasId: canvas.id,
          sourceNodeId: 'dir-b',
          text: '剑客陆沉御剑破云',
          createCharacterNodes: true,
          createMaterialPresets: false,
        }),
      );

      const linId = resA.entities.find(e => e.name === '林夜')?.refNodeId;
      const luId = resB.entities.find(e => e.name === '陆沉')?.refNodeId;
      assert.ok(linId);
      assert.ok(luId);

      const finalCanvas = await store.getCanvas(created.project.id, canvas.id);
      assert.deepEqual(
        finalCanvas.edges.filter(e => e.target === 'dir-a').map(e => e.source),
        [linId],
      );
      assert.deepEqual(
        finalCanvas.edges.filter(e => e.target === 'dir-b').map(e => e.source),
        [luId],
      );

      // Idempotent retry on dir-b (project-only / hosted receipt path) must reuse receipt without calling LLM again or wiring Lin Ye into dir-b
      const callsBeforeRetry = llmCalls;
      const retryB = await store.withUserDataScope(undefined, () =>
        extractProjectEntities(store, providers, created.project.id, {
          canvasId: canvas.id,
          sourceNodeId: 'dir-b',
          text: '剑客陆沉御剑破云',
          createCharacterNodes: true,
          createMaterialPresets: false,
        }),
      );
      assert.equal(llmCalls, callsBeforeRetry, 'idempotent retry on dir-b must hit receipt without re-invoking LLM');
      assert.equal(retryB.createdEdges.length, 0);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('does not cross-wire unrelated directors when extracting on a multi-director canvas without explicit text or sourceNodeId', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-multi-dir-default-'));
    try {
      const store = new ProjectStore(tmpDir);
      const created = await store.createProject({ name: 'Multi Director Default Extract', aspectRatio: '9:16' });
      const canvas = await store.getCanvas(created.project.id, created.canvas.id);
      await store.updateCanvas(created.project.id, canvas.id, {
        nodes: [
          {
            id: 'dir-a',
            type: 'director',
            position: { x: 400, y: 0 },
            data: { label: 'Director A', nodeType: 'director', status: 'idle', prompt: '侦探林夜雨夜追凶' },
          },
          {
            id: 'dir-b',
            type: 'director',
            position: { x: 400, y: 400 },
            data: { label: 'Director B', nodeType: 'director', status: 'idle', prompt: '剑客陆沉御剑破云' },
          },
        ],
        edges: [],
      });

      const providers: ProviderGatewayLike = {
        async generateText() {
          return {
            text: JSON.stringify({
              entities: [
                { name: '林夜', kind: 'character', description: '侦探', visualPrompt: 'detective Lin Ye', voiceId: 'Fenrir' },
                { name: '陆沉', kind: 'character', description: '剑客', visualPrompt: 'swordsman Lu Chen', voiceId: 'Puck' },
              ],
            }),
            model: 'mock-text',
          };
        },
        async generateImage() {
          return { outputs: [{ buffer: TINY_PNG, mimeType: 'image/png' }], model: 'mock-image' };
        },
        async generateVideo() {
          return { outputs: [{ buffer: TINY_MP4, mimeType: 'video/mp4' }], model: 'mock-video' };
        },
        async generateAudio() {
          return { outputs: [{ buffer: Buffer.from('ID3'), mimeType: 'audio/mpeg' }], model: 'mock-audio' };
        },
      };

      const extracted = await store.withUserDataScope(undefined, () =>
        extractProjectEntities(store, providers, created.project.id, {
          canvasId: canvas.id,
          createCharacterNodes: true,
          createMaterialPresets: false,
        }),
      );

      assert.equal(extracted.createdNodes.length, 2, 'must still create character turnaround nodes');
      assert.equal(
        extracted.createdEdges.length,
        0,
        'must not self-match aggregated canvas prompts to cross-wire characters into every director',
      );
      const afterCanvas = await store.getCanvas(created.project.id, canvas.id);
      assert.equal(afterCanvas.edges.length, 0);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
