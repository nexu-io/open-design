import assert from 'node:assert/strict';
import { it } from 'node:test';
import { reviewScript } from './script-review.ts';

type Input = Parameters<typeof reviewScript>[0];
function draft(generate: Input['generate']): Input {
  const lines = [{ speakerName: '小安', text: '你还留着？', startSec: 1, endSec: 2.5 }];
  const common = {
    sceneId: 's', characterIds: ['a'], durationSec: 5, camera: '近景',
    visualPrompt: '小安摊开手掌', dialogue: '小安：你还留着？', lines,
  };
  return {
    shots: [
      { ...common, index: 1, title: '找回', motionPrompt: '0–3秒：小安拾起铜铃。3–5秒：她握紧铜铃。' },
      { ...common, index: 2, title: '相认', handoff: 'reverse', motionPrompt: '0–3秒：小安又拾起铜铃。3–5秒：她点头。' },
    ],
    stageOpenings: true, models: ['writer'], userPrompt: '{}', generate, logline: '旧物重逢。',
    scenes: [{ id: 's', name: '门廊', description: '雨', visualPrompt: '木门' }],
    characters: ['小安', '阿远'].map((name, i) =>
      ({ id: i ? 'b' : 'a', name, role: '邻居', description: '青年', voiceStyle: '自然', visualPrompt: '长发' })),
  };
}
const starts = [
  { index: 1, evidence: '拾起铜铃', opening: '小安俯身看向地上的铜铃。' },
  { index: 2, evidence: '又拾起铜铃', opening: '小安手握铜铃。' },
];
const edit = { index: 2, evidence: '又拾起铜铃', issue: '重复拾取', patch: { replaceAction: '松开手指，露出铜铃' } };

it('stages a compact review and corrects a repeated action without rewriting the other cues', async () => {
  const input = draft(async ([system, user]) => {
    assert.match(system.content, /遮住.*看懂/);
    assert.match(system.content, /已完成的动作不重演/);
    assert.match(system.content, /replaceAction/);
    assert.doesNotMatch(system.content, /"action":/);
    assert.match(user.content, /"handoff":"reverse"/);
    assert.doesNotMatch(user.content, /小安摊开手掌/);
    return { data: { starts, edits: [edit] } };
  });
  const original = structuredClone(input.shots);
  assert.equal((await reviewScript(input)).status, 'revised');
  assert.deepEqual(input.shots, [
    { ...original[0], visualPrompt: starts[0].opening },
    { ...original[1], visualPrompt: starts[1].opening, motionPrompt: '0–3秒：小安松开手指，露出铜铃。3–5秒：她点头。' },
  ]);
});

it('fails the whole transaction on ambiguous, ungrounded, conflicting, out-of-cast or retimed corrections', async () => {
  const changes = [
    { ...edit, index: 1, evidence: '铜铃' },
    { ...edit, evidence: '相认' },
    { ...edit, patch: { ...edit.patch, motionPrompt: '0–5秒：小安抬手。' } },
    { ...edit, patch: { replaceAction: '向阿远招手' } },
    { ...edit, evidence: '0–3', patch: { replaceAction: '0–2' } },
    { ...edit, patch: { replaceAction: '抬手。1–2秒：放下' } },
    { ...edit, patch: { replaceAction: '松开手指', dialogue: '小安：等等！' } },
  ];
  for (const change of changes) {
    const input = draft(async () => ({ data: { starts, edits: [change] } }));
    const original = structuredClone(input.shots);
    assert.equal((await reviewScript(input)).status, 'invalid', JSON.stringify(change));
    assert.deepEqual(input.shots, original);
  }
});

it('continues to accept the original start action and complete-field response', async () => {
  const motionPrompt = '0–3秒：小安侧头。3–5秒：她点头。';
  const input = draft(async () => ({ data: {
    starts: starts.map(start => ({ ...start, action: '拾取后握紧' })), edits: [{ ...edit, patch: { motionPrompt } }],
  } }));
  assert.equal((await reviewScript(input)).status, 'revised');
  assert.equal(input.shots[1].motionPrompt, motionPrompt);
});

it('does not issue another review or misclassify a truncated JSON response as malformed', async () => {
  for (const meta of [{ finishReason: 'length' }, { finish_reason: 'max_tokens' }]) {
    let calls = 0;
    const input = draft(async () => {
      calls++;
      throw Object.assign(new SyntaxError('Unexpected end of JSON'), meta);
    });
    const original = structuredClone(input.shots);
    assert.deepEqual(await reviewScript(input), { status: 'unavailable', reason: 'truncated' });
    assert.equal(calls, 1);
    assert.deepEqual(input.shots, original);
  }
});
