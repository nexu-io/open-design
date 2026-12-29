import assert from 'node:assert/strict';
import { it } from 'node:test';
import { type DirectorRequest, inlineDraft, readThrough } from './director.ts';
import { directDraft } from './index.ts';
import { parseScenes } from './scene-plan.ts';

const option = { model: 'wan', label: 'Wan', ratios: ['9:16'], durations: [8], audio: true, resolution: '720p' };
const line = (speakerName: string, text: string, startSec: number) => ({ speakerName, text, startSec, endSec: startSec + 1.3 });
const take = {
  sceneId: 's', characterIds: ['a', 'b'], durationSec: 8, camera: '跟拍', visualPrompt: '小安站在柜台边。',
  motionPrompt: '0–4秒：小安打开纸袋。4–8秒：老周点头。',
};
const raw = {
  adaptedTitle: '取件', logline: '她来取回一封旧信。', screenplay: 'inline',
  characters: [{ id: 'a', name: '小安', visualPrompt: '短发' }, { id: 'b', name: '老周', visualPrompt: '白发' }],
  scenes: [{ id: 's', name: '邮局', visualPrompt: '木柜台' }],
  shots: [
    { ...take, title: '取件', takeId: 'one', lines: [
      line('小安', '有人吗？', 0.3), line('老周', '等会儿。', 2), line('小安', '来取信。', 3.5), line('老周', '谁的信？', 5.1),
    ] },
    { ...take, title: '认出', takeId: 'two', motionPrompt: '0–8秒：老周递给她一封信。', lines: [
      line('小安', '我爸的。', 0.3), line('老周', '老钱？', 2), line('小安', '您认识他？', 3.5), line('老周', '战友。', 5.1),
    ] },
  ],
};
const action = (name: 'revise' | 'approve', args: unknown = {}) => ({
  finish_reason: 'tool_calls', message: { tool_calls: [
    { id: 'tool-1', type: 'function', function: { name, arguments: JSON.stringify(args) } },
  ] },
});
const approve = () => action('approve');
const revise = (...changes: object[]) => action('revise', { changes });
const write: Parameters<typeof directDraft>[5] = async phase => phase === 'review' ? { edits: [] } : structuredClone(raw);
const direct = (director: DirectorRequest, ask = write, replan = false) =>
  directDraft({ analysis: {}, draft: raw }, { shotCount: 2 }, [option], 'writer', replan, ask, director);

it('reads individual structured turns at their scheduled length, including punctuation and compound speaker labels', () => {
  const data = structuredClone(raw);
  data.shots[0].lines[0] = line('小安（电话里）', '有人吗？／喂？', 0.3);
  const plan = parseScenes(data, [8]).value;
  assert.ok(plan);
  const { takes } = readThrough(plan);
  assert.deepEqual(takes.map(t => t.map(l => l.units)), [[4, 3, 3, 3], [3, 2, 4, 2]]);
  assert.deepEqual(takes.flat().map(l => [l.speaker, l.text, l.seconds]),
    data.shots.flatMap(s => s.lines.map(l => [l.speakerName, l.text, 1.3])));
});

it('normalizes prose transcripts only on fresh inline drafts and avoids unnecessary repair calls', async () => {
  for (const screenplay of ['《取件》\n小安：有人吗？', '场一 柜台\n小安（抬头）：有人吗？', '小安：有人吗？／老周：等会儿。']) {
    const source = { ...structuredClone(raw), screenplay };
    assert.match(parseScenes(source, [8]).error ?? '', /不一致/);
    assert.deepEqual(inlineDraft(source), raw);
    const phases: string[] = [];
    const result = await direct(async (turn, { messages }) => {
      phases.push('director');
      assert.equal(turn, 1);
      const body = JSON.parse((messages[1] as { content: string }).content);
      assert.deepEqual(body.draft, raw);
      assert.deepEqual(body.rehearsal.takes.map((t: unknown[]) => t.length), [4, 4]);
      return approve();
    }, async phase => {
      phases.push(phase);
      return phase === 'write' ? source : { edits: [{ index: 2, evidence: '一封信', issue: '道具看不清', patch: { camera: '特写' } }] };
    });
    assert.deepEqual(phases, ['write', 'director', 'review']);
    assert.equal(source.screenplay, screenplay);
    assert.equal(result.directorStatus, 'approved');
    assert.equal(result.initialReview, 'revised');
    assert.equal(result.shots[1].camera, '特写');
    assert.deepEqual(result.shots.map(s => s.lines), raw.shots.map(s => s.lines));
  }
});

it('rehearses a valid revision, forwards the latest plan for review and limits the loop to two calls', async () => {
  const lines = [...raw.shots[1].lines.slice(0, 3), line('老周', '老战友了。', 5.1)];
  const turns: number[] = [];
  let reviewed = '';
  const result = await direct(async (turn, { messages }) => {
    turns.push(turn);
    if (turn === 1) return revise({ index: 2, lines, motionPrompt: '0–8秒：老周笑着递出信。' });
    const last = messages.at(-1) as { role: string; tool_call_id: string; content: string };
    assert.equal(last.role, 'tool');
    assert.equal(last.tool_call_id, 'tool-1');
    const feedback = JSON.parse(last.content);
    assert.ok(feedback.accepted);
    assert.deepEqual(feedback.rehearsal.takes[1][3], { speaker: '老周', text: '老战友了。', seconds: 1.3, units: 4 });
    return revise({ index: 3, camera: '远景' });
  }, async (phase, system, user) => {
    if (phase === 'review') reviewed = user;
    return write(phase, system, user);
  });
  assert.deepEqual(turns, [1, 2]);
  assert.equal(result.directorStatus, 'revised');
  assert.equal(result.initialReview, 'passed');
  assert.match(reviewed, /老战友了/);
  assert.match(reviewed, /笑着递出信/);
  assert.deepEqual(result.shots[1].lines, lines);
  assert.equal(result.shots[0].camera, take.camera);
});

it('rejects invalid or partial batches without changing the valid original', async () => {
  const valid = { index: 1, camera: '近景' };
  for (const bad of [
    { index: 0, camera: '全景' }, { index: 3, camera: '全景' }, { index: 2, durationSec: 10 },
    { index: 2 }, { index: 1, camera: '全景' }, { index: 2, lines: [] }, { index: 2, lines: [line('老周', '信'.repeat(500), 0)] },
  ]) {
    const result = await direct(async () => revise(valid, bad));
    assert.equal(result.directorStatus, 'rejected', JSON.stringify(bad));
    assert.deepEqual(result.shots.map(s => [s.camera, s.lines]), raw.shots.map(s => [s.camera, s.lines]));
    assert.equal(result.initialReview, 'passed');
  }
});

it('does not invoke creative tools when replanning or when the original transcript uses numbered turns', async () => {
  const forbidden = async () => assert.fail('director must not run');
  const replanned = await direct(forbidden, write, true);
  assert.equal(replanned.directorStatus, undefined);
  assert.equal(replanned.initialReview, 'passed');
  let number = 0;
  const numbered = {
    ...raw, screenplay: raw.shots.flatMap(s => s.lines.map(({ speakerName, text }) => ({ speakerName, text }))),
    shots: raw.shots.map(s => ({ ...s, lines: s.lines.map(({ startSec, endSec }) => ({ lineNumber: ++number, startSec, endSec })) })),
  };
  assert.equal(inlineDraft(numbered), numbered);
  const result = await direct(forbidden, async phase => phase === 'write' ? numbered : { edits: [] });
  assert.equal(result.directorStatus, undefined);
  assert.deepEqual(result.shots.map(s => s.lines), raw.shots.map(s => s.lines));
});

it('does not treat malformed approval arguments as approval', async () => {
  const result = await direct(async () => action('approve', { changes: [{ index: 1, durationSec: 60 }] }));
  assert.notEqual(result.directorStatus, 'approved');
  assert.equal(result.initialReview, 'passed');
});

it('does not introduce an unknown speaker in a dialogue revision', async () => {
  const lines = [...raw.shots[1].lines.slice(0, 3), line('陌生人', '不认识。', 5.1)];
  const result = await direct(async () => revise({ index: 2, lines }));
  assert.deepEqual(result.shots[1].lines, raw.shots[1].lines);
});

for (const reason of ['length', 'max_tokens']) {
  it('sends the last validated draft to independent review when a tool response ends with ' + reason, async () => {
    for (const interrupted of [1, 2]) {
      const phases: string[] = [];
      let reviewed = '';
      const result = await direct(async turn => {
        phases.push('director');
        if (turn < interrupted) return revise({ index: 1, camera: '双人中景' });
        // A truncated response may still contain an apparently complete call.
        return { ...revise({ index: 1, camera: '丢弃的镜头' }), finish_reason: reason };
      }, async (phase, system, user) => {
        phases.push(phase);
        if (phase === 'review') reviewed = user;
        return write(phase, system, user);
      });
      const expected = interrupted === 1 ? take.camera : '双人中景';
      assert.deepEqual(phases, ['write', ...Array(interrupted).fill('director'), 'review']);
      assert.ok(reviewed.includes(expected));
      assert.doesNotMatch(reviewed, /丢弃的镜头/);
      assert.equal(result.initialReview, 'passed');
      assert.equal(result.shots[0].camera, expected);
      assert.deepEqual(result.shots.map(s => s.lines), raw.shots.map(s => s.lines));
    }
  });
}
