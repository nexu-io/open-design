import assert from 'node:assert/strict';
import { it } from 'node:test';
import { orderedShots, planMissing, productionScript } from './shots.ts';
import { bindCast, shootingGraph, stagedPrompt, takePrompt } from './workflow.ts';
import { planQuotedSteps } from '../../pilot/quotes.ts';
import { planSteps } from '../../workers/gen/plan.ts';
import { mediaUrl } from './store.ts';

const first = { index: 1, sceneId: 'station', durationSec: 12, dialogue: '老宋：怎么是你？' };
const next = { index: 2, sceneId: 'station', durationSec: 12, handoff: 'reverse' as const,
  motionPrompt: '0–2秒：她朝另一侧走去。', dialogue: '小钱：车要开了。' };

it('keeps cut order and visible cast through Agent quoting without importing other locations or angles', () => {
  const draft = {
    analysisId: 'demo', visualStyle: 'live action',
    characters: [{ id: 'a', name: 'Lin', visualPrompt: 'red coat' }, { id: 'b', name: 'Jo', visualPrompt: 'green scarf' }],
    scenes: [{ id: 's1', visualPrompt: 'wooden bench' }, { id: 's2', visualPrompt: 'blue ferry' }],
    shots: [
      { index: 1, durationSec: 20, sceneId: 's1', characterIds: ['a'], motionPrompt: 'Lin drops the key.' },
      { index: 2, durationSec: 10, sceneId: 's1', characterIds: ['a'], handoff: 'continue' as const, motionPrompt: 'Lin reaches down.' },
      { index: 3, durationSec: 10, sceneId: 's2', characterIds: ['b'], handoff: 'continue' as const, motionPrompt: 'Jo waves.' },
      { index: 4, durationSec: 20, sceneId: 's1', characterIds: ['a'], handoff: 'reset' as const, motionPrompt: 'Lin turns.' },
    ],
  };
  const graph = shootingGraph(draft, draft.shots, 'video-model', '16:9');
  const ids = new Set(graph.nodes.map(n => n.id));
  const steps = planQuotedSteps(graph, ids);
  assert.deepEqual(steps.map(s => s.parents), [[], ['shot-1'], ['shot-2'], ['shot-3']]);
  assert.deepEqual(steps.map(s => s.mediaInputs?.map(m => m.sourceNodeId) ?? []), [[], ['shot-1'], [], []]);
  assert.deepEqual(planSteps(graph).map(s => s.mediaInputs), steps.map(s => s.mediaInputs));
  assert.deepEqual(steps.map(s => JSON.parse(s.body).duration), [20, 10, 10, 20]);
  const prompts = steps.map(s => JSON.parse(s.body).prompt);
  assert.match(prompts[1], /drops the key/);
  assert.match(prompts[2], /live action.*blue ferry.*green scarf/s);
  assert.doesNotMatch(prompts[2], /red coat|wooden bench|reaches down/);
  assert.match(prompts[3], /wooden bench.*red coat/s);
  assert.doesNotMatch(prompts[3], /green scarf|blue ferry|waves/);
  const script = productionScript.parse({ ...draft, projectId: 'p', canvasId: 'c', runId: 'r' });
  assert.equal(orderedShots(script, graph)[3].prompt.match(/red coat/g)?.length, 1);
  for (const change of [{ handoff: 'reverse' as const }, { timeJump: true }, { handoff: 'reset' as const }]) {
    const other = shootingGraph(draft, [draft.shots[0], { ...draft.shots[1], ...change }], 'video-model', '16:9');
    const [retake] = planQuotedSteps(other, new Set(['shot-2']));
    assert.equal(retake.mediaInputs, undefined);
    assert.equal(JSON.parse(retake.body).prompt.includes('drops the key'), change.handoff === 'reverse');
  }
  const ordinary = { ...graph, edges: graph.edges.map(({ id, source, target }) => ({ id, source, target })) };
  assert.equal(planQuotedSteps(ordinary, ids).filter(s => s.mediaInputs?.[0]?.role === 'video_ref').length, 3);
});

function requestAfter(motionPrompt: string) {
  const shots = [{ ...first, motionPrompt }, next];
  const script = productionScript.parse({ projectId: 'p', canvasId: 'c', runId: 'r', shots });
  const nodes = shots.map((shot, index) => ({
    id: 'shot-' + shot.index, type: 'video',
    data: { model: 'm', prompt: takePrompt(shots, index, []), durationSec: 12, aspectRatio: '9:16' },
  }));
  const option = { model: 'm', label: 'm', ratios: ['9:16'], durations: [12], resolution: '720p', audio: true };
  return JSON.parse(planMissing(orderedShots(script, { nodes }), option, false)[1].body).prompt as string;
}

it('keeps an opened parcel open across a reaction cut and a single-shot revision', () => {
  const draft = { analysisId: 'parcel', scenes: [
    { id: 'shop', name: 'workshop', visualPrompt: 'sealed parcel', description: 'Lin walks in' },
  ], shots: [
    { index: 1, durationSec: 5, sceneId: 'shop', motionPrompt: 'Lin opens the parcel.' },
    { index: 2, durationSec: 5, sceneId: 'shop', handoff: 'reverse' as const,
      visualPrompt: 'warm sidelight, open parcel on the oak counter', motionPrompt: 'Jo reads the letter.' },
  ] };
  const graph = shootingGraph(draft, draft.shots, 'video-model', '16:9');
  const script = productionScript.parse({ ...draft, projectId: 'p', canvasId: 'c', runId: 'r' });
  assert.match(graph.nodes[0].data.prompt, /sealed parcel/);
  for (const prompt of [graph.nodes[1].data.prompt, orderedShots(script, graph)[1].prompt,
    stagedPrompt(draft, [draft.shots[0], { ...draft.shots[1], motionPrompt: 'Jo gasps.' }], 1)]) {
    assert.match(prompt, /workshop.*warm sidelight, open parcel on the oak counter/s);
    assert.doesNotMatch(prompt, /sealed parcel|Lin walks in/);
  }
});

it('carries a prop transfer across a reaction cut without replaying the old clock or dialogue', () => {
  const motion = '0–2秒：她走进车站。2–6秒：她在柱边停下。6–8.2秒：箱子落在座椅下。8.2–11秒：她蹲下伸手，9.5秒起开口。11–12秒：她抬头。';
  const prompt = requestAfter(motion);
  assert.match(prompt, /反打.*勿重演.*柱边.*座椅下.*蹲下.*抬头/);
  assert.doesNotMatch(prompt, /走进车站|怎么是你|8\.2|9\.5|11–12/);
  assert.equal(prompt.match(/车要开了/g)?.length, 1);
  assert.match(prompt, /0–2秒：她朝另一侧走去/);
  assert.equal(requestAfter(motion.replace('座椅下', '窗台上')), prompt.replace('座椅下', '窗台上'));
});

it('strips English time ranges and retains the latest physical state in order', () => {
  const prompt = requestAfter('0–5s: He grips the railing. 5.1s-10s: He drops the key. 10-12s: She looks down.');
  assert.match(prompt, /grips the railing.*drops the key.*looks down/);
  assert.doesNotMatch(prompt, /5\.1s|12s/);
});

it('leaves old camera setup and sub-shot clocks behind when continuing a grouped take', () => {
  const motionPrompt = '全段第0–6秒（以下动作从本小节0秒算起）：0–6秒：她向后退。\n' +
    '全段第6–12秒（以下动作从本小节0秒算起）：远景。换机位，状态接前一刻：背对车门。0–5秒：她把钥匙递给老宋。5–6秒：他点头。';
  const prompt = takePrompt([{ ...first, motionPrompt }, { ...next, handoff: 'continue' }], 1, []);
  assert.match(prompt, /同机位.*钥匙递给老宋.*他点头/);
  assert.doesNotMatch(prompt, /全段第|远景|背对车门|5–6秒|反打/);
});

it('keeps legacy prose bounded and drops prior state at discontinuities', () => {
  const shot = { ...first, motionPrompt: '很长'.repeat(500) + '。雨伞留在墙边。她转身。\n' };
  const prompt = takePrompt([shot, next], 1, []);
  assert.match(prompt, /雨伞留在墙边.*她转身/);
  assert.ok(prompt.length < 320);
  for (const boundary of [{ handoff: 'reset' as const }, { timeJump: true }, { sceneId: 'park' }, { sceneId: undefined }]) {
    assert.doesNotMatch(takePrompt([shot, { ...next, ...boundary }], 1, []), /雨伞|勿重演/);
  }
});

it('does not restage quoted dialogue or a duplicate title across a reverse angle', () => {
  const prev = { ...first, motionPrompt: '他伸手说“我来拿。”。箱子已在他右手。',
    lines: [{ startSec: 1, endSec: 2, speakerName: '老宋', text: '我来拿。' }] };
  const prompt = takePrompt([prev, { ...next, title: '她朝另一侧走去。',
    lines: [{ startSec: 1, endSec: 2, speakerName: '小钱', text: '车要开了。' }] }], 1, []);
  assert.match(prompt, /反打.*箱子已在他右手.*色温.*只演剩余部分/);
  assert.match(prompt, /1–2秒 小钱.*车要开了/);
  assert.doesNotMatch(prompt, /我来拿/);
  assert.equal(prompt.match(/她朝另一侧走去/g)?.length, 1);
});

it('retains distinct legacy direction while omitting repeated actions and dialogue in titles', () => {
  const shot = { ...next, dialogue: '小钱：快上车！' };
  const prompt = (title: string) => takePrompt([{ ...shot, title }], 0, []);
  assert.equal(prompt('她压低声音'), [shot.motionPrompt, shot.dialogue, '她压低声音'].join('\n'));
  for (const title of ['她朝另一侧走去。', '快上车！', shot.dialogue]) {
    assert.equal(prompt(title), [shot.motionPrompt, shot.dialogue].join('\n'));
  }
});

it('resolves uploads only from the current source cast bindings', () => {
  const cast = bindCast({ version: 1, analysis: { id: 'ours', sourceKind: 'upload', sourceTitle: 'source', aspectRatio: '9:16' },
    runs: {}, updatedAt: '', media: { 'cast-a': 'sha', 'contact.jpg': 'sha' } },
  [{ photoUrl: mediaUrl('ours', 'cast-a') }, { photoUrl: mediaUrl('other', 'cast-a') },
    { photoUrl: mediaUrl('ours', 'contact.jpg') }, { libraryItemId: 'cast-b' }]);
  assert.deepEqual(cast.map(c => c.libraryItemId), ['cast-a', undefined, undefined, 'cast-b']);
});

it('takes the result of a repeated first beat without retiming the reaction, reset or explicit repeats', () => {
  const prev = { ...first, motionPrompt: '0–6秒：她抬头。6–12秒：老宋把箱子放在脚边。' };
  const shot = { ...next, motionPrompt: '0–2秒：老宋把箱子放在脚边。2–12秒：小钱伸手接过钥匙。' };
  for (const handoff of ['continue', 'reverse'] as const) {
    const prompt = takePrompt([prev, { ...shot, handoff }], 1, []);
    assert.equal(prompt.match(/老宋把箱子放在脚边/g)?.length, 1);
    assert.match(prompt, /0–2秒：承接.*2–12秒：小钱伸手接过钥匙/);
  }
  assert.ok(takePrompt([prev, { ...shot, timeJump: true }], 1, []).includes(shot.motionPrompt));
  const repeated = { ...shot, motionPrompt: shot.motionPrompt.replace('把箱子', '再次把箱子') };
  const prevRepeated = { ...prev, motionPrompt: prev.motionPrompt.replace('把箱子', '再次把箱子') };
  assert.ok(takePrompt([prevRepeated, repeated], 1, []).includes(repeated.motionPrompt));
});

it('continues into the first section of a grouped take without editing later sections', () => {
  const prev = { ...first, motionPrompt: '0–5秒：她进站。5–12秒：小钱放下车票。' };
  const header = '全段第0–6秒（以下动作从本小节0秒算起）：';
  const later = '\n全段第6–12秒（以下动作从本小节0秒算起）：侧面特写。换机位，状态接前一刻：她已背对车门。0–6秒：她伸手拿起车票。';
  const motionPrompt = header + '0–2秒：小钱放下车票。2–6秒：她抬头。' + later;
  const grouped = { ...next, motionPrompt, joinedDurations: [6, 6] };
  const prompt = takePrompt([prev, grouped], 1, []);
  assert.equal(prompt.match(/小钱放下车票/g)?.length, 1);
  assert.match(prompt, /全段第0–6秒.*0–2秒：承接.*2–6秒：她抬头。/u);
  assert.ok(prompt.includes(later));
  const single = header + '0–6秒：小钱放下车票。' + later;
  assert.ok(takePrompt([prev, { ...next, motionPrompt: single }], 1, []).includes(single));
  assert.ok(takePrompt([prev, { ...next, motionPrompt, timeJump: true }], 1, []).includes(motionPrompt));
});
