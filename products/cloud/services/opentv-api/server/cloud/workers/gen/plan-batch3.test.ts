import assert from 'node:assert/strict';
import test from 'node:test';
import type { CanvasEdge, CanvasNode } from '../../../../../../packages/opentv-shared/types.ts';
import { planSteps, sanitizeSpokenTtsText } from './plan.ts';
import { normalizeAuthorGraph } from '../../routes/internal-canvas-normalize.ts';

function makeNode(
  id: string,
  type: CanvasNode['type'],
  data: Record<string, unknown>,
): CanvasNode {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: data as CanvasNode['data'],
  };
}

test('OPEND-8741: script edge does not pollute anchor image prompt & canvas 16:9 aspectRatio is inherited by image/video nodes', () => {
  const nodes: CanvasNode[] = [
    makeNode('script_ep1', 'script', { prompt: '第一集完整剧本：六格连环画，女娃落海，海神咆哮，精卫衔石填海...' }),
    makeNode('char_nvwa', 'image', { model: 'nano-banana-3', prompt: '女娃三视图：白衣蓝裙少女，无字幕无分格' }),
    makeNode('vid_ep1_v1', 'video', { model: 'doubao-seedance-2-0', prompt: '女娃在东海木舟上缓缓抬头', durationSec: 5 }),
  ];
  const edges: CanvasEdge[] = [
    { id: 'e1', source: 'script_ep1', target: 'char_nvwa' },
    { id: 'e2', source: 'script_ep1', target: 'vid_ep1_v1' },
  ];

  // Author normalization inherits graph aspectRatio=16:9 onto visual nodes missing aspectRatio.
  const normalized = normalizeAuthorGraph({
    aspectRatio: '16:9',
    nodes: nodes.map(n => ({ id: n.id, type: n.type, data: { ...(n.data as Record<string, unknown>) } })),
    edges: edges.map(e => ({ id: e.id, source: e.source, target: e.target })),
  });
  assert.equal(normalized.nodes.find(n => n.id === 'char_nvwa')?.data.aspectRatio, '16:9');
  assert.equal(normalized.nodes.find(n => n.id === 'vid_ep1_v1')?.data.aspectRatio, '16:9');

  // Even without author normalization, planSteps inherits graph.aspectRatio and isolates script narrative from char_nvwa & vid_ep1_v1.
  const steps = planSteps({ nodes, edges, aspectRatio: '16:9' });
  const imgStep = steps.find(s => s.nodeId === 'char_nvwa');
  assert.ok(imgStep);
  const imgBody = JSON.parse(imgStep.body) as { prompt: string; output?: { aspect_ratio?: string } };
  assert.equal(imgBody.prompt, '女娃三视图：白衣蓝裙少女，无字幕无分格');
  assert.ok(!imgBody.prompt.includes('六格连环画'));
  assert.equal(imgBody.output?.aspect_ratio, '16:9');

  const vidStep = steps.find(s => s.nodeId === 'vid_ep1_v1');
  assert.ok(vidStep);
  const vidBody = JSON.parse(vidStep.body) as { prompt: string; ratio?: string };
  assert.equal(vidBody.prompt, '女娃在东海木舟上缓缓抬头');
  assert.equal(vidBody.ratio, '16:9');
});

test('OPEND-8742: sanitizeSpokenTtsText strips stage/voice directions while preserving spoken dialogue', () => {
  assert.equal(
    sanitizeSpokenTtsText('【苍老男声说书，语速缓慢，气口留白，古韵不播音腔】炎帝之少女，名曰女娃。'),
    '炎帝之少女，名曰女娃。',
  );
  assert.equal(
    sanitizeSpokenTtsText('（极低频男声，冷酷低语）我不认！'),
    '我不认！',
  );
  assert.equal(
    sanitizeSpokenTtsText('音色：苍老男声说书\n情绪：悲壮\n台词：女娃游于东海，溺而不返。'),
    '女娃游于东海，溺而不返。',
  );
  assert.equal(
    sanitizeSpokenTtsText('苍老男声说书，语速缓慢：常衔西山之木石，以堙于东海。'),
    '常衔西山之木石，以堙于东海。',
  );
  assert.equal(
    sanitizeSpokenTtsText('纯正文台词不被误删。'),
    '纯正文台词不被误删。',
  );
});

test('OPEND-8875: planSteps speechVoice preserves male/female traits on semantic aliases, stale voice IDs, and speakerVoice fallback', () => {
  const catalog = [
    {
      id: 'opendesign:byteplus-tts-2',
      name: 'BytePlus TTS 2',
      displayName: 'BytePlus TTS 2',
      providerId: 'opendesign-account' as const,
      providerKind: 'opendesign-account' as const,
      modality: 'audio' as const,
      audioSubKind: 'tts' as const,
      voices: ['zh_female_vv_uranus_bigtts', 'zh_male_m191_uranus_bigtts', 'en_male_tim_uranus_bigtts'],
      defaultVoice: 'zh_female_vv_uranus_bigtts',
      categories: ['Audio'],
      description: '',
      supportedModes: ['text-to-speech'],
      source: 'live' as const,
    },
  ];
  const nodes: CanvasNode[] = [
    makeNode('tts-semantic-male', 'audio', { model: 'opendesign:byteplus-tts-2', mode: 'text-to-speech', voiceId: 'male_deep', prompt: '你好' }),
    makeNode('tts-stale-male', 'audio', { model: 'opendesign:byteplus-tts-2', mode: 'text-to-speech', voiceId: 'zh_male_retired_uranus_bigtts', prompt: '你好' }),
    makeNode('tts-speaker-fallback', 'audio', { model: 'opendesign:byteplus-tts-2', mode: 'text-to-speech', speakerVoice: 'en_male_tim_uranus_bigtts', prompt: 'Hello' }),
  ];
  const steps = planSteps({ nodes, edges: [] }, undefined, catalog);
  const byId = new Map(steps.map(s => [s.nodeId, JSON.parse(s.body) as { voice: string }]));
  assert.equal(byId.get('tts-semantic-male')?.voice, 'zh_male_m191_uranus_bigtts');
  assert.equal(byId.get('tts-stale-male')?.voice, 'zh_male_m191_uranus_bigtts');
  assert.equal(byId.get('tts-speaker-fallback')?.voice, 'en_male_tim_uranus_bigtts');
});
