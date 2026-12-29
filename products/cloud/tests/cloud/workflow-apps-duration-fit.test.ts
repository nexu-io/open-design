import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fitDramaTimeline } from '../../shared/drama-ad-duration-fit.ts';
import { commerceSchedule } from '../../shared/drama-ad-template.ts';
import { planDramaScript, type DramaScriptPlan } from '../../shared/drama-ad-timeline.ts';

const story = [
  '场景：图书馆旁的旧书摊。',
  '甲、乙、丙，三人齐声说：好久不见！',
  '甲：隔壁新开了家书店，今天我们一起过去看看吧。',
  '乙：我昨天去了一趟，发现了我们小时候经常看的那套漫画书！',
  '丙：听说老板每周都请作者过来做分享。',
  '旁白：顺着小路进去，绕过两棵大树，在前面的石桥旁边有一盏灯。推开绿色的木门，你就会看到一排排熟悉的书架，还有那些令人怀念的小摆件。',
  '乙：带上两本旧书吧，说不定还能换到喜欢的绘本呢！',
  '备注：三个人都穿运动服。',
].join('\n');

function cues(plan: DramaScriptPlan) {
  return plan.shots.flatMap(shot => shot.lines.flatMap(line =>
    Array.from(line.text, char => [line.speaker, line.offscreen, char])));
}

describe('Fitting untimed drama dialogue to the selected duration grid', () => {
  it('preserves every spoken character, its delivery, all roles and total seconds across new cuts', () => {
    const original = commerceSchedule(story)!.timeline;
    const before = structuredClone(original);
    assert.equal(fitDramaTimeline(original, [8, 9, 10]), original);
    const fitted = fitDramaTimeline(original, [4, 5])!;
    assert.deepEqual(fitted.shots.map(shot => shot.durationSec), [5, 5, 4, 5, 5, 4]);
    assert.deepEqual(cues(fitted), cues(original));
    assert.deepEqual(fitted.roles, ['甲', '乙', '丙']);
    assert.equal(fitted.turns, 6);
    assert.equal(fitted.shots[0].lines[0].speaker, '甲、乙、丙（齐声）');
    for (const shot of fitted.shots) {
      assert.ok(shot.lines.length);
      assert.match(shot.lines.at(-1)!.text, /[，。！]$/u);
      for (const [i, line] of shot.lines.entries()) {
        assert.ok(line.startSec > (shot.lines[i - 1]?.startSec ?? 0) && line.startSec < shot.durationSec);
      }
    }
    assert.deepEqual(fitDramaTimeline(original, [5, 4, 4]), fitted);
    assert.deepEqual(original, before);
  });

  it('chooses the nearest whole runtime on discrete grids and declines excessive drift', () => {
    const original = commerceSchedule(story)!.timeline;
    const fitted = fitDramaTimeline(original, [6, 9])!;
    assert.equal(fitted.shots.length, 3);
    assert.equal(fitted.shots.reduce((sum, shot) => sum + shot.durationSec, 0), 27);
    assert.ok(fitted.shots.every(shot => [6, 9].includes(shot.durationSec)));
    assert.deepEqual(cues(fitted), cues(original));
    assert.equal(fitDramaTimeline(original, [8]), undefined);
    assert.equal(fitDramaTimeline(original, [NaN, 4.5, -1]), undefined);
  });

  it('respects locked durations, visual shots, overflow limits and unpronounceable lines', () => {
    const script = '(1) 9s\n甲：你也看过这本书吗？\n(2) 8s\n乙：当然啦！';
    assert.equal(fitDramaTimeline(planDramaScript(script), [5]), undefined);
    assert.equal(fitDramaTimeline(planDramaScript(script, 6, 'smart'), [5]), undefined);
    const original = commerceSchedule(story)!.timeline;
    assert.equal(fitDramaTimeline({ ...original, shots: [{ durationSec: 8, lines: [] }] }, [4]), undefined);
    assert.equal(fitDramaTimeline({ ...original, shots: Array(7).fill(original.shots.at(-1)) }, [4]), undefined);
    const line = { speaker: 'Guest', text: '…', startSec: 0.1 };
    assert.equal(fitDramaTimeline({ ...original, shots: [{ durationSec: 8, lines: [line] }] }, [4]), undefined);
  });

  it('keeps prices intact and preserves spaces and offscreen delivery when a sentence needs a cut', () => {
    const line = { speaker: 'Guest', text: 'Yesterday we paid $12.50 for these books and today we only paid $10.25 for the whole set!', startSec: 0.1, offscreen: true as const };
    const plan: DramaScriptPlan = {
      timingMode: 'smart', canUseOriginal: false, roles: [], turns: 1, warnings: [],
      shots: [{ durationSec: 10, lines: [line] }],
    };
    const fit = fitDramaTimeline(plan, [5])!;
    assert.equal(fit.shots.length, 2);
    assert.ok(fit.shots[0].lines[0].text.includes('$12.50'));
    assert.ok(fit.shots[1].lines[0].text.includes('$10.25'));
    assert.deepEqual(cues(fit), cues(plan));
  });

  it('reconstructs names and quantities that the old cut bisected before selecting new boundaries', () => {
    const speaker = '林小墨';
    for (const [first, second, token] of [['林小', '墨', speaker], ['￥1,2', '99.50元', '￥1,299.50元']]) {
      const plan: DramaScriptPlan = {
        timingMode: 'smart', canUseOriginal: false, roles: [speaker], turns: 1, warnings: [],
        shots: [
          { durationSec: 6, lines: [{ speaker, text: '大家都在等你介绍' + first, startSec: 0.08 }] },
          { durationSec: 4, lines: [{ speaker, text: second + '今天的分享就要开始啦', startSec: 0.08 }] },
        ],
      };
      const fitted = fitDramaTimeline(plan, [5])!;
      assert.ok(fitted.shots.some(shot => shot.lines[0].text.includes(token)));
      assert.deepEqual(cues(fitted), cues(plan));
    }
  });

  it('declines input beyond the feasible speech budget before exploring cuts', () => {
    const original = commerceSchedule(story)!.timeline;
    original.shots[0].lines[0].text = '读'.repeat(29_000);
    assert.equal(fitDramaTimeline(original, [4, 6, 7, 8, 9]), undefined);
  });
});
