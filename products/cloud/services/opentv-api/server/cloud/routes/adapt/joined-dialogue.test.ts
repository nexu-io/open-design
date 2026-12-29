import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dialogueSections, dialogueText } from '../../../../../../packages/opentv-shared/scene-dialogue.ts';
import { shootingShots, takePrompt } from './workflow.ts';

const first = [
  { speakerName: '小林', text: '上班又迟到，怎么回事？', startSec: 0.3, endSec: 3.1 },
  { speakerName: '阿泽', text: '对不起。', startSec: 4.5, endSec: 5.9 },
];
const second = [
  { speakerName: '小林', text: '你晚上在医院陪护？', startSec: 12.3, endSec: 14.5 },
  { speakerName: '阿泽', text: '我妈刚做完手术。', startSec: 14.7, endSec: 17.7 },
];
const original = [...first, ...second];
const shot = {
  index: 1, durationSec: 24, joinedDurations: [12, 12], lines: original,
  motionPrompt: '全段第0–12秒（以下动作从本小节0秒算起）：小林捡起单据。\n' +
    '全段第12–24秒（以下动作从本小节0秒算起）：小林举着单据发问。',
};

function edit(lines: typeof original) {
  // The editor changes dialogue text only. The saved lines still have the original clock.
  const dialogue = dialogueText(lines);
  const input = structuredClone({ ...shot, dialogue });
  const [take] = shootingShots([input]);
  assert.deepEqual(input.lines, original);
  assert.equal(take.dialogue, dialogue);
  assert.equal(take.durationSec, 24);
  assert.equal(take.motionPrompt, shot.motionPrompt);
  return take;
}

it('keeps the original schedule on a joined take with no dialogue edits', () => {
  assert.deepEqual(edit(original).lines, original);
  assert.deepEqual(shootingShots([shot])[0].lines, original);
});

it('keeps the reveal after the cut when the preceding reply is deleted', () => {
  const take = edit([first[0], ...second]);
  assert.deepEqual(take.lines?.slice(1), second);
  const prompt = takePrompt([take], 0, []);
  assert.match(prompt, /12\.3–14\.5秒 小林：“你晚上在医院陪护？”/);
  assert.doesNotMatch(prompt, /对不起/);
});

it('fits a longer reply inside its own section without moving the next exchange', () => {
  const reply = { ...first[1], text: '对不起，我今天从医院出来的时候没赶上公交。' };
  const { lines } = edit([first[0], reply, ...second]);
  assert.ok(lines);
  assert.equal(lines[1].text, reply.text);
  assert.ok(lines[1].startSec >= lines[0].endSec && lines[1].endSec <= 12);
  assert.ok(lines[1].endSec - lines[1].startSec > reply.endSec - reply.startSec);
  assert.deepEqual(lines.slice(2), second);
});

it('rejects a section overrun even when the complete take has spare speech time', () => {
  const dialogue = dialogueText([first[0], { ...first[1], text: '慢'.repeat(70) }, ...second]);
  const single = { index: 1, durationSec: 24, lines: original, dialogue };
  assert.doesNotThrow(() => shootingShots([single]));
  assert.throws(() => shootingShots([{ ...shot, dialogue }]), { status: 400, message: 'INVALID_DIALOGUE_TIMING' });
});

it('allows a silent first section, a silent second section and a fully silent take', () => {
  assert.deepEqual(edit(second).lines, second);
  assert.deepEqual(edit(first).lines, first);
  assert.deepEqual(edit([]).lines, []);
});

it('recovers boundaries only from complete headers of a previously saved joined shot', () => {
  const legacy = { ...shot, joinedDurations: undefined, dialogue: dialogueText([first[0], ...second]) };
  assert.deepEqual(dialogueSections(legacy), [12, 12]);
  assert.deepEqual(shootingShots([legacy])[0].lines?.slice(1), second);
  assert.equal(dialogueSections({ ...legacy, durationSec: 30 }), undefined);
  assert.equal(dialogueSections({ ...legacy, motionPrompt: legacy.motionPrompt.replace('12–24', '13–24') }), undefined);
});

it('keeps the other side of a cut intact when an extra reply fits', () => {
  const reply = { ...first[1], text: '等一下，您听我说。' };
  assert.deepEqual(edit([...first, reply, ...second]).lines?.slice(-2), second);
});
