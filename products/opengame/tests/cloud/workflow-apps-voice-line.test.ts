import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planDramaScript, splitDramaDialogue } from '../../shared/drama-ad-timeline.ts';

describe('Off-camera dialogue in the drama timeline', () => {
  it('keeps a single actor across on-camera speech and voice-over in both timing modes', () => {
    const script = '(1) 9s\n女孩：听听看。\n画外女孩：压下去咔嚓响。\n女孩（画外音）：里面是实的。\n女孩：多少钱？';
    for (const mode of ['original', 'smart'] as const) {
      const plan = planDramaScript(script, 6, mode);
      assert.deepEqual(plan.roles, ['女孩']);
      assert.deepEqual(plan.shots.flatMap(shot => shot.lines).map(({ startSec: _start, ...line }) => line), [
        { speaker: '女孩', text: '听听看。' },
        { speaker: '女孩', text: '压下去咔嚓响。', offscreen: true },
        { speaker: '女孩', text: '里面是实的。', offscreen: true },
        { speaker: '女孩', text: '多少钱？' },
      ]);
    }
  });

  it('retains voice-over on both sides of a scheduled cut and a shorter model retry', () => {
    const words = '清脆的声音来自哪里？把它送到镜头前，轻轻掰开，你看，里面的纹理非常清楚。'.repeat(2);
    const plan = planDramaScript('总时长：18秒\n店主（画外）：' + words);
    assert.deepEqual(plan.roles, []);
    assert.equal(plan.shots.length, 2);
    const fragments = plan.shots.flatMap(shot => splitDramaDialogue(shot.lines, shot.durationSec, 4).flat());
    assert.equal(fragments.length, 4);
    assert.ok(fragments.every(line => line.speaker === '店主' && line.offscreen === true));
    assert.equal(fragments.map(line => line.text).join(''), words);
  });

  it('marks narration without attributing it to another speaker or changing the timing', () => {
    const plan = planDramaScript('Mia (V.O.): Hello!\nMia: Welcome!\nNarrator: Good morning.');
    assert.deepEqual(plan.roles, ['Mia']);
    const lines = plan.shots.flatMap(shot => shot.lines);
    assert.deepEqual(lines.map(line => [line.speaker, line.offscreen]), [
      ['Mia', true], ['Mia', undefined], ['Narrator', true],
    ]);
    const spoken = planDramaScript('Mia: Hello!\nMia: Welcome!\nNarrator: Good morning.');
    assert.deepEqual(lines.map(line => line.startSec), spoken.shots.flatMap(shot => shot.lines.map(line => line.startSec)));
  });

  it('leaves legacy timing records and unmarked retry payloads unchanged', () => {
    for (const mode of ['legacy', 'smart-v1'] as const) {
      const lines = planDramaScript('店主（画外）：店里今天有新货，快过来看看。', 6, mode).shots[0].lines;
      assert.ok(lines.length > 0);
      assert.ok(lines.every(line => !('offscreen' in line)));
      assert.ok(splitDramaDialogue(lines, 8, 4).flat().every(line => !('offscreen' in line)));
    }
  });
});
