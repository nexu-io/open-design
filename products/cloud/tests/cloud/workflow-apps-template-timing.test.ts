import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { commerceSampleScript, commerceSchedule, templateTimeline } from '../../shared/drama-ad-template.ts';
import { replayCommerceTimeline } from '../../src/services/workflow-app-drama-legacy-timeline.ts';
import sample from '../../shared/drama-ad-example.json' with { type: 'json' };
import { dialogueFromBeatLines, verifyDramaSourceTimeline } from '../../src/services/workflow-app-drama-director.ts';
import reference from './fixtures/commerce-dialogue-authored.json' with { type: 'json' };

// The second turn starts at exactly 6.625 seconds, a round-to-even case.
const tie = [
  '甲：' + '甲'.repeat(12) + '。' + '甲。'.repeat(10),
  '乙：乙乙乙乙乙。',
  ...Array(4).fill('甲：' + ('甲'.repeat(19) + '，').repeat(2)),
].join('\n');
const unicode = [
  '“【动作】',
  '甲对着乙说道：' + '𠮷'.repeat(23) + '🤣好，3秒！\\',
  '乙: ' + '好，好!?'.repeat(8),
  '画外甲：' + '甲'.repeat(26),
  '旁白：' + '乙，乙。'.repeat(6) + '”',
].join('\n');

const pouchScript = [
  '顾客：你这伞套还真能把水兜住呀？',
  '店员：您看，收伞后往里一放，拉上就行。',
  '顾客：湿伞放包里，也不会弄湿文件吗？',
  '店员：对，里面能吸水，外面还能防水。',
  '顾客：两个，车里也放一个。',
].join('\n');

describe('Feed ad pacing', () => {
  it('keeps both sides of the former one-character timing cliff on the same speech clock', () => {
    const longer = pouchScript.replace('两个', '拿两个');
    assert.equal(replayCommerceTimeline(pouchScript), undefined);
    const old = replayCommerceTimeline(longer)!;
    assert.equal(old.shots.reduce((sum, s) => sum + s.durationSec, 0), 45);
    const saved = old.shots.map((shot, i) => ({ ...shot, index: i + 1, dialogue: dialogueFromBeatLines(shot.lines) }));
    verifyDramaSourceTimeline(longer, 6, saved, 'smart', 'commerce-dialogue');
    assert.throws(() => verifyDramaSourceTimeline(longer, 6, saved, 'smart', 'commerce-dialogue/feed'));
    for (const script of [pouchScript, longer]) {
      const base = commerceSchedule(script)!;
      const short = commerceSchedule(script, 6, 'smart', undefined, 5)!;
      assert.deepEqual(base.timeline.shots.map(s => s.durationSec), [7, 6]);
      assert.deepEqual(short.timeline.shots.map(s => s.durationSec), [4, 4, 5]);
      for (const { templateId, timeline, maxClipSec } of [base, short]) {
        const words = timeline.shots.flatMap(s => s.lines.map(l => l.text)).join('');
        assert.equal(words, script.split('\n').map(line => line.split('：')[1]).join(''));
        const beats = timeline.shots.map((s, i) => ({ ...s, index: i + 1, dialogue: dialogueFromBeatLines(s.lines) }));
        verifyDramaSourceTimeline(script, 6, beats, 'smart', templateId, maxClipSec);
      }
    }
  });

  it('keeps the user target ahead of the author total and inferred pace', () => {
    const script = '总时长：35秒\n' + pouchScript;
    const authored = commerceSchedule(script)!;
    assert.equal(authored.timeline.timingMode, 'original');
    assert.equal(authored.timeline.shots.reduce((sum, s) => sum + s.durationSec, 0), 35);
    const override = commerceSchedule(script, 6, 'smart', undefined, undefined, [8, 8])!;
    assert.deepEqual(override.timeline.shots.map(s => s.durationSec), [8, 8]);
    assert.equal(override.templateId, 'commerce-dialogue/locked');
    assert.equal(override.timeline.timingMode, 'smart');
    assert.deepEqual(templateTimeline('画面：商品转动。\n（灯亮。）'), undefined);
    assert.deepEqual(templateTimeline('A: Can I see it?\nB: Sure!'), undefined);
    assert.deepEqual(templateTimeline(pouchScript + '\nThe clerk nods.'), undefined);
  });

  it('honors the full delivery capacity and never silently compresses a long script into a short tier', () => {
    const seconds = (script: string, cap?: number) => {
      const plan = commerceSchedule(script, 6, 'smart', undefined, cap)!.timeline;
      assert.equal(plan.warnings.length, 0);
      return plan.shots.reduce((sum, s) => sum + s.durationSec, 0);
    };
    const speech = '旁白：' + '这里有一个随身携带的小物件。'.repeat(30);
    const runtime = seconds(speech);
    assert.ok(runtime > 60 && runtime < 120);
    assert.equal(seconds(speech, 5), runtime);
    assert.ok(templateTimeline(speech, 5)!.shots.some(s => s.durationSec > 5));
    const action = '（展示物品）\n';
    assert.ok(seconds(action.repeat(10) + speech) <= runtime + 1);
    assert.deepEqual(templateTimeline(speech + speech)!.warnings, ['overflow', 'dense']);
  });
});

describe('commerce dialogue offline estimate', () => {
  it('retains the original six-shot reference and its spoken price pronunciations as test data', () => {
    const cast = readFileSync(new URL('./fixtures/commerce-dialogue-cast.txt', import.meta.url), 'utf8').trim();
    const cues = sample.turns.flatMap(turn => turn.cues.map(cue => ({ speaker: turn.speaker, ...cue })));
    const pronunciations: Record<string, string> = reference.pronunciations;
    assert.equal(sample.scenes.length, reference.shots.length);
    const prompts = reference.shots.map(({ camera }, i) => {
      const { lineCount } = sample.scenes[i];
      const lines = cues.splice(0, lineCount);
      assert.equal(lines.length, lineCount);
      const timed = lines.map(({ speaker, startSec, text }) =>
        `${startSec}秒 ${speaker}：“${pronunciations[text] ?? text}”`);
      return [reference.guide, reference.continuity, camera, '对白时间表：' + timed.join(' ')].join('\n');
    });
    assert.equal(cues.length, 0);
    assert.deepEqual(sample.scenes.map(s => s.durationSec), [9, 9, 8, 9, 10, 10]);
    // Golden digest of the approved ZIP director's cast and all six compiled prompts.
    assert.equal(createHash('sha256').update(JSON.stringify([cast, ...prompts])).digest('hex'),
      '6a9f126abbc5790a648a41c575df4a7ed064039008a5a6a714c5d642737f40cb');
  });

  it('uses the same dialogue timing for the example, a reformatted copy and an adaptation', () => {
    const copy = commerceSampleScript.split('\n').map(line => '  ' + line + '  ').join('\r\n\r\n');
    const plan = commerceSchedule(commerceSampleScript)?.timeline;
    assert.ok(plan);
    assert.deepEqual(commerceSchedule(copy)?.timeline, plan);
    assert.deepEqual(commerceSchedule(commerceSampleScript, 6, 'smart', '改编')?.timeline, plan);
    assert.deepEqual(plan.roles, ['女孩', '外星人']);
    assert.equal(plan.turns, 14);
    assert.deepEqual(plan.shots.map(s => s.durationSec), [8, 10, 9, 9, 10]);
    assert.equal(plan.shots.flatMap(s => s.lines.map(l => l.text)).join(''),
      commerceSampleScript.split('\n').map(line => line.split('：')[1]).join(''));
    const edited = commerceSampleScript.replace('！', '。');
    assert.deepEqual(commerceSchedule(edited)?.timeline.shots.map(s => s.durationSec), [8, 10, 9, 9, 10]);
  });

  it('validates the historic cut only for persisted v1 jobs and rejects changed dialogue or timings', () => {
    const cues = sample.turns.flatMap(({ speaker, cues }) => cues.map(cue => ({
      ...cue, ...(speaker === '画外女孩' ? { speaker: '女孩', offscreen: true as const } : { speaker }),
    })));
    const shots = sample.scenes.map(({ lineCount, durationSec }, i) => {
      const lines = cues.splice(0, lineCount);
      const dialogue = lines.map(line => line.speaker + ': ' + line.text).join('\n');
      return { index: i + 1, durationSec, lines, dialogue };
    });
    const legacy = 'commerce-dialogue/yam-v1';
    const source = commerceSampleScript.replaceAll('\n', '\r\n\r\n');
    verifyDramaSourceTimeline(source, 6, shots, 'smart', legacy);
    assert.throws(() => verifyDramaSourceTimeline(source, 6, shots, 'smart', 'commerce-dialogue'), /mismatch/);
    assert.throws(() => verifyDramaSourceTimeline(source + '改', 6, shots, 'smart', legacy), /script/);
    const edited = structuredClone(shots);
    edited[0].lines[0].text += '改';
    edited[0].dialogue = edited[0].lines.map(line => line.speaker + ': ' + line.text).join('\n');
    assert.throws(() => verifyDramaSourceTimeline(source, 6, edited, 'smart', legacy), /mismatch/);
    shots[1].lines[0].startSec += 0.01;
    assert.throws(() => verifyDramaSourceTimeline(source, 6, shots, 'smart', legacy), /mismatch/);
  });

  it('replays legacy rounding of exact ties to even and gives the first equally dense scene the extra second', () => {
    const plan = replayCommerceTimeline(tie);
    assert.ok(plan);
    assert.deepEqual(plan.shots.map(s => s.durationSec), [8, 10, 9, 9, 9]);
    assert.equal(plan.shots[0].lines[1].startSec, 6.62);
  });

  it('replays legacy actors, offscreen turns, trailing escapes and supplementary code points', () => {
    const plan = replayCommerceTimeline(unicode);
    assert.ok(plan);
    assert.equal(plan.turns, 4);
    assert.deepEqual(plan.roles, ['甲', '乙']);
    const lines = plan.shots.flatMap(s => s.lines);
    assert.equal(lines[0].text, '𠮷'.repeat(23) + '🤣');
    assert.ok(lines.some(l => l.offscreen && l.speaker === '甲'));
    assert.ok(lines.some(l => l.offscreen && l.speaker === '旁白'));
    assert.ok(lines.every(l => !l.text.includes('\\')));
  });

  it('recognizes only the legacy planner support range for historical verification', () => {
    for (const header of ['(1) 9s', '第2段：8秒', '预估时长：55秒', '（9秒）', '【总时长：55秒】', '说明']) {
      assert.equal(replayCommerceTimeline(header + '\n' + commerceSampleScript), undefined, header);
    }
    for (const script of [
      '甲：短。', '甲：' + '好'.repeat(72), '甲：' + '好'.repeat(312), '甲：' + '好。'.repeat(230),
      '甲：' + 'hello!'.repeat(20), '甲：' + '日本語です。'.repeat(15),
    ]) assert.equal(replayCommerceTimeline(script), undefined);
  });

  it('locks explicit timings and uses the same feed schedule for short and long Chinese scripts', () => {
    assert.equal(commerceSchedule(commerceSampleScript)?.templateId, 'commerce-dialogue/feed');
    assert.equal(commerceSchedule(commerceSampleScript, 6, 'smart', '改编')?.templateId, 'commerce-dialogue/feed');
    const short = commerceSampleScript.split('\n')[0];
    assert.equal(commerceSchedule(short)?.templateId, 'commerce-dialogue/feed');
    const timed = '(1) 8s\n' + short + '\n(2) 10s\n' + short;
    const schedule = commerceSchedule(timed);
    assert.equal(schedule?.templateId, 'commerce-dialogue/locked');
    assert.equal(schedule.timeline.timingMode, 'original');
    assert.deepEqual(schedule.timeline.shots.map(shot => shot.durationSec), [8, 10]);
    assert.equal(commerceSchedule(timed, 6, 'smart')?.timeline.timingMode, 'smart');
    assert.equal(commerceSchedule('甲：Hello!\n乙：Hello!'), undefined);
    assert.equal(commerceSchedule('甲：日本語です。日本語です。'), undefined);
    assert.equal(commerceSchedule('没有明确分行的自由文本。'), undefined);
  });

  it('preserves the former common planner timing, role order and text across every cut', () => {
    // Captured from the Python planner before removing its second pass over the script.
    for (const [script, digest] of [
      [commerceSampleScript, '2b214e4fe2cb7c3b07172fe73147f104072e9191818cbb6e28f0260d8bd97b07'],
      [tie, 'f6c5d01fd6734395987268cdc85bf6b2199e063a928485215864db2bdf84824b'],
      [unicode, 'ef2fd5bd0846549ad6bbb87cbea992177218b3f4d985d130228f148829f60749'],
    ]) {
      const plan = replayCommerceTimeline(script);
      assert.ok(plan);
      const snapshot = plan.shots.map(s => [s.durationSec,
        s.lines.map(l => [l.startSec, l.speaker, l.text, Boolean(l.offscreen)])]);
      assert.equal(createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'), digest);
    }
  });

  it('requires a locked timeline even for the sample and preserves prices in unrelated scripts', {
    skip: spawnSync('python3', ['-V']).status !== 0,
  }, () => {
    const path = fileURLToPath(new URL('../../src/services/commerce-dialogue/bridge.py', import.meta.url));
    const invoke = (data: object) => JSON.parse(execFileSync('python3', ['-I', '-B', '-X', 'utf8', path], {
      encoding: 'utf8', input: JSON.stringify(data),
    }));
    assert.match(invoke({ script: commerceSampleScript, example: true }).error, /timeline/i);
    const text = '这套茶杯39块9，重380克，整箱89块9。';
    const line = { speaker: '店员', text, start: 0.1, actors: ['店员'], offscreen: false };
    const request = { script: '店员：' + text, locked: [{ duration: 5, lines: [line] }] };
    const payload = JSON.parse(invoke(request).text);
    assert.equal(payload.source, request.script);
    assert.equal(payload.scenes[0].lines[0].text, text);
    const answer = {
      title: '茶杯', cast: '店员', continuity: '店员站在柜台后。', keywords: [],
      shots: [{ name: '介绍', camera: '指向柜台。' }],
    };
    const result = invoke({ ...request, answer });
    assert.ok(result.videos[0].prompt.includes(text));
    assert.deepEqual(result.scenes[0].lines.map(({ text, start }: { text: string; start: number }) => [text, start]), [[text, 0.1]]);
  });
});
