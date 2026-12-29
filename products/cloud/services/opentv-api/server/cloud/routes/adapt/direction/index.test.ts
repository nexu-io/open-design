import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { chooseProfile, directDraft } from './index.ts';
import { shootingShots, takePrompt } from '../workflow.ts';
import { orderedShots, planMissing, productionScript } from '../shots.ts';
import { readerWindows } from '../../../workers/media/ffmpeg.ts';

const option = { model: 'wan3.0-video-prime', label: 'Wan', ratios: ['9:16'], durations: [5, 10], audio: true, resolution: '720p' };
const actor = { id: 'a', name: '小安', visualPrompt: '长发', voiceStyle: '轻声', photoUrl: 'untrusted' };
const take = {
  takeId: 't', title: '拆信', sceneId: 's', characterIds: ['a'], durationSec: 5,
  camera: '跟拍', visualPrompt: '小安手握信封', motionPrompt: '小安拆开信封。',
  lines: [{ speakerName: '小安', text: '真有回信啊？', startSec: 1, endSec: 2.5 }],
};
const raw = { adaptedTitle: '回信', logline: '她终于收到回信。', characters: [actor],
  scenes: [{ id: 's', name: '门前', visualPrompt: '木门' }], shots: [take] };
const context = { analysis: { suggestions: [{ id: '1', title: '回信' }, { id: '2', title: '另一个方向' }] } };

it('selects only enabled compatible profiles and respects a fixed model', () => {
  const options = [option, { ...option, model: 'happywan', durations: [4, 8] }];
  assert.equal(chooseProfile(options, '9:16').model, option.model);
  assert.deepEqual(chooseProfile(options, '9:16', 'alibaba/happywan/image-to-video').times, [4, 8]);
  assert.throws(() => chooseProfile(options, '9:16', 'absent'));
  assert.throws(() => chooseProfile(options, '16:9'));
});

it('uses the bundled guides and selected direction, repairs timing once, reviews openings and strips fake cast links', async () => {
  const calls: string[] = [];
  const result = await directDraft(context, { suggestionId: '1' }, [option], 'writer', false, async (phase, system, user) => {
    calls.push(phase);
    assert.doesNotMatch(user, /另一个方向/);
    if (phase === 'review') return { starts: [{ index: 1, evidence: '拆开信封', action: '拆信', opening: '信封尚未拆开' }], edits: [] };
    assert.match(system, /短剧对白与排镜/);
    return phase === 'repair' ? raw : { ...raw, shots: [{ ...take, durationSec: 8 }] };
  });
  assert.deepEqual(calls, ['write', 'repair', 'review']);
  assert.equal(result.initialReview, 'revised');
  assert.equal(result.shots[0].visualPrompt, '信封尚未拆开');
  assert.equal('photoUrl' in result.characters[0], false);
});

it('keeps original timing after an unsupported review edit and never retries a provider failure', async () => {
  const result = await directDraft(context, {}, [option], 'writer', false, async phase =>
    phase === 'write' ? raw : { edits: [{ index: 1, evidence: '不存在', issue: '无依据', patch: { camera: '全景' } }] });
  assert.equal(result.initialReview, 'invalid');
  assert.equal(result.initialReviewReason, 'evidence');
  assert.equal(result.initialReviewShot, 1);
  assert.equal(result.shots[0].camera, '跟拍');
  let calls = 0;
  await assert.rejects(directDraft(context, {}, [option], 'writer', false, async () => {
    calls++;
    throw new Error('network');
  }));
  assert.equal(calls, 1);
});

it('forwards edited dialogue once, voice cues and action continuity only inside a continuous scene', () => {
  const shots = shootingShots([{ ...take, index: 1 }, { ...take, index: 2, handoff: 'reverse', motionPrompt: '她笑了。',
    dialogue: '小安：是你的信啊。' }]);
  const prompt = takePrompt(shots, 1, [actor]);
  assert.match(prompt, /同一时刻反打.*拆开信封/);
  assert.match(prompt, /1–2.5秒 小安.*轻声/);
  assert.doesNotMatch(prompt, /真有回信/);
  assert.equal(prompt.split('是你的信啊。').length, 2);
  for (const patch of [{ timeJump: true }, { sceneId: 'different' }, { handoff: 'reset' as const }]) {
    assert.doesNotMatch(takePrompt([shots[0], { ...shots[1], ...patch }], 1, [actor]), /拆开信封/);
  }
});

it('keeps the whole episode including the last seconds and overlaps long source windows', () => {
  assert.deepEqual(readerWindows(197), [{ start: 0, end: 197 }]);
  const long = readerWindows(1800);
  assert.equal(long.at(-1)?.end, 1800);
  assert.equal(long[1].start, long[0].end - 2);
});

it('keeps the second camera and shifts its cues on a continuous native take', async () => {
  const profile = { ...option, durations: [12, 24, 30] };
  assert.deepEqual(chooseProfile([profile], '9:16').times, [12, 24]);
  const a = { ...take, durationSec: 12 };
  const b = { ...a, takeId: 'b', camera: '侧面特写', handoff: 'reverse', motionPrompt: '小安放下信纸。',
    lines: [{ speakerName: '小安', text: '你等着，我马上到。', startSec: 1, endSec: 3 }] };
  const plan = { ...raw, shots: [a, b, { ...a, takeId: 'c', handoff: 'reset' }] };
  const result = await directDraft(context, {}, [profile], 'writer', false, async phase =>
    phase === 'write' ? plan : { edits: [{ index: 3, evidence: '拆开信封', issue: '仅拍手部', patch: { camera: '手部特写' } }] });
  assert.deepEqual(result.shots.map(s => [s.index, s.durationSec]), [[1, 24], [2, 12]]);
  assert.deepEqual(result.reviewChanges, [{ index: 2, issue: '仅拍手部' }]);
  const joined = result.shots[0];
  assert.deepEqual(joined.lines, [...a.lines, { ...b.lines[0], startSec: 13, endSec: 15 }]);
  assert.match(joined.motionPrompt, /全段第12–24秒.*侧面特写.*放下信纸/u);
  assert.equal(joined.dialogue, '小安：真有回信啊？\n小安：你等着，我马上到。');
});

it('keeps separate takes for unsupported durations, explicit counts, replans and discontinuities', async () => {
  const a = { ...take, durationSec: 12 };
  const b = { ...a, handoff: 'continue', takeId: 'b' };
  const plan = { ...raw, screenplay: 'inline', shots: [a,b] };
  const generate = (patch = {}, input = {}, durations = [12,24], replan = false) =>
    directDraft(context, input, [{ ...option, durations }], 'writer', replan, async phase =>
      phase === 'write' ? { ...plan, shots: [a, { ...b, ...patch }] } : { edits: [] });
  for (const data of [await generate({}, {}, [12]), await generate({}, { shotCount: 2 }),
    await generate({}, {}, [12,24], true), await generate({ timeJump: true }), await generate({ handoff: 'reset' })]) {
    assert.deepEqual(data.shots.map(s => s.durationSec), [12,12]);
  }
});

it('carries the completed action through both explicit and automatic joins without shifting dialogue', async () => {
  const a = { ...take, durationSec: 6, motionPrompt: '0–3秒：小安走近柜台。3–6秒：小安放下车票。' };
  for (const takeId of [a.takeId, 'b']) {
    const b = { ...a, takeId, handoff: 'reverse', camera: '侧面近景', visualPrompt: '小安站在柜台前',
      motionPrompt: '0–2秒：小安放下车票。2–6秒：小安转身看向门外。',
      lines: [{ speakerName: '小安', text: '车到了。', startSec: 2, endSec: 4 }] };
    const result = await directDraft(context, {}, [{ ...option, durations: [6, 12] }], 'writer', false,
      async phase => phase === 'write' ? { ...raw, shots: [a,b] } : { edits: [] });
    assert.deepEqual(result.shots.map(s => s.durationSec), [12]);
    const [joined] = shootingShots(result.shots);
    const script = productionScript.parse({ projectId: 'p', canvasId: 'c', runId: 'r', shots: [joined] });
    const shots = orderedShots(script, { nodes: [{ id: 'shot-1', type: 'video', data: {
      model: option.model, prompt: takePrompt([joined], 0, []), durationSec: joined.durationSec, aspectRatio: '9:16',
    } }] });
    const [order] = planMissing(shots, { ...option, durations: [6, 12] }, false);
    const { prompt, duration, model } = JSON.parse(order.body);
    assert.equal(duration, 12);
    assert.equal(model, option.model);
    assert.equal(prompt.match(/小安放下车票/g)?.length, 1);
    assert.match(prompt, /全段第6–12秒.*侧面近景.*0–2秒：承接.*2–6秒：小安转身看向门外/u);
    assert.deepEqual(joined.lines?.[1], { ...b.lines[0], startSec: 8, endSec: 10 });
  }
});

it('plans an exact runtime from the live model durations, retaining fixed model and shot count constraints', async () => {
  const sparse = { ...option, durations: [4,9] };
  assert.deepEqual(chooseProfile([sparse], '9:16', undefined, 30).plan, [4,4,4,9,9]);
  assert.deepEqual(chooseProfile([{ ...option, durations: [5,10,30] }], '9:16', undefined, 30, 1).plan, [30]);
  const limited = { ...option, durations: [4,8] };
  const alternate = { ...option, model: 'alternate' };
  assert.equal(chooseProfile([limited, alternate], '9:16', undefined, 30).model, 'alternate');
  for (const input of [{ videoModelMode: 'fixed', videoModel: limited.model }, { shotCount: 2 }]) {
    await assert.rejects(directDraft(context, { targetDurationSec: 30, ...input }, [limited, alternate],
      'writer', false, async () => assert.fail('no paid request for an impossible combination')),
    { message: 'ADAPT_TARGET_DURATION_UNSUPPORTED' });
  }
});

function draftSeconds(...seconds: number[]) {
  return { ...raw, shots: seconds.map((durationSec, i) => ({ ...take, takeId: 't' + i, handoff: 'reset', durationSec })) };
}

it('rewrites a 60-second proposal for a 30-second request without scaling shots or treating source runtime as the target', async () => {
  const calls: string[] = [];
  const generated = draftSeconds(10,10,10,10,10,10);
  const result = await directDraft({ analysis: { durationSec: 197 } }, { targetDurationSec: 30 },
    [{ ...option, durations: [7,10,11,12] }], 'writer', false, async (phase, system, user) => {
      calls.push(phase);
      if (phase === 'review') return { edits: [] };
      if (phase === 'repair') {
        assert.match(system, /初稿合计 60 秒.*恰好 30 秒/);
        assert.match(system, /10\+10\+10=30/);
        return draftSeconds(7,11,12);
      }
      assert.doesNotMatch(system, /全片合计不超过 60|无需拍满/);
      const data = JSON.parse(user);
      assert.equal(data.referenceAnalysis.durationSec, 197);
      assert.equal(data.productionBudget.targetDurationSec, 30);
      assert.equal(data.productionBudget.maxTotalSeconds, 30);
      assert.deepEqual(data.productionBudget.suggestedTakeSeconds, [10,10,10]);
      return generated;
    });
  assert.deepEqual(calls, ['write','repair','review']);
  assert.equal(result.targetDurationSec, 30);
  assert.deepEqual(result.shots.map(s => s.durationSec), [7,11,12]);
  assert.deepEqual(generated.shots.map(s => s.durationSec), [10,10,10,10,10,10]);
});

it('never publishes a wrong runtime, an unsupported take or a wrong explicit take count after a failed repair', async () => {
  for (const durations of [[10,10], [8,12,10], [10,10,5,5]]) {
    const calls: string[] = [];
    await assert.rejects(directDraft(context, { targetDurationSec: 30, shotCount: 3 }, [option], 'writer', true, async phase => {
      calls.push(phase);
      return draftSeconds(...durations);
    }), { message: 'ADAPT_TARGET_DURATION_MISMATCH' });
    assert.deepEqual(calls, ['write','repair']);
  }
});

it('keeps the 60-second ceiling and flexible pacing when no duration was requested', async () => {
  for (const seconds of [[10,5], [10,10,10,10,10,10]]) {
    const result = await directDraft(context, {}, [option], 'writer', false, async (phase, _system, user) => {
      if (phase === 'review') return { edits: [] };
      assert.equal(phase, 'write');
      assert.deepEqual(JSON.parse(user).productionBudget, { allowedTakeSeconds: [5,10], maxTotalSeconds: 60 });
      return draftSeconds(...seconds);
    });
    assert.equal(result.targetDurationSec, undefined);
    assert.deepEqual(result.shots.map(s => s.durationSec), seconds);
  }
  await assert.rejects(directDraft(context, {}, [option], 'writer', false,
    async () => draftSeconds(10,10,10,10,10,10,5)), /Invalid shooting plan/);
});

it('borrows silence for the last exchange without speeding up speech, changing words or adding a repair call', async () => {
  const draft = draftSeconds(10,10,10,10,10,10);
  const lines = [
    { speakerName: '小安', text: '等等。', startSec: 1, endSec: 2 },
    { speakerName: '小安', text: '这信是谁写的？', startSec: 6, endSec: 7.9 },
    { speakerName: '来客', text: '你要找的人就在门外。', startSec: 8.1, endSec: 9.9 },
  ];
  draft.characters = [...draft.characters, { ...actor, id: 'b', name: '来客' }];
  draft.shots[5].characterIds = ['a','b'];
  draft.shots[5].lines = lines;
  const calls: string[] = [];
  const result = await directDraft(context, { targetDurationSec: 60, shotCount: 6 }, [option], 'writer', false, async phase => {
    calls.push(phase);
    return phase === 'review' ? { edits: [] } : draft;
  });
  assert.deepEqual(calls, ['write','review']);
  assert.deepEqual(result.shots.map(s => s.durationSec), [10,10,10,10,10,10]);
  const last = result.shots[5];
  assert.deepEqual(last.lines[0], lines[0]);
  assert.equal(last.lines[2].endSec, 9);
  for (const [i, line] of last.lines.entries()) {
    assert.equal(line.speakerName, lines[i].speakerName);
    assert.equal(line.text, lines[i].text);
    assert.ok(line.startSec >= (last.lines[i - 1]?.endSec ?? 0));
    assert.ok(Math.abs(line.endSec - line.startSec - (lines[i].endSec - lines[i].startSec)) < 1e-8);
  }
  assert.match(takePrompt(shootingShots(result.shots), 5, []), /7\.2–9秒 来客.*你要找的人就在门外/);
});

it('keeps the first camera setup intact and reserves the correct tail for returning speakers', async () => {
  for (const [text, startSec, endSec] of [['等等。', 7.6, 9.6], ['真正的回信就在门外。', 7.2, 9.2]] as const) {
    const first = { speakerName: '小安', text: '到了。', startSec: 4, endSec: 5 };
    const shots = [{ ...take, lines: [first] },
      { ...take, lines: [{ speakerName: '小安', text, startSec: 3, endSec: 5 }] }];
    const result = await directDraft(context, {}, [option], 'writer', false, async phase =>
      phase === 'write' ? { ...raw, shots } : { edits: [] });
    assert.equal(result.shots.length, 1);
    assert.equal(result.shots[0].durationSec, 10);
    assert.deepEqual(result.shots[0].lines, [first,
      { speakerName: '小安', text, startSec, endSec }]);
  }
});

it('never moves dialogue across joined camera sections or squeezes a full take to fake a safe cut', async () => {
  const line = { speakerName: '小安', text: '真正的回信就在门外。', startSec: 0, endSec: 5 };
  for (const opening of [[], [{ ...take, lines: [] }]]) {
    const calls: string[] = [];
    const shots = [...opening, { ...take, lines: [line] }];
    await assert.rejects(directDraft(context, {}, [option], 'writer', false, async phase => {
      calls.push(phase);
      return { ...raw, shots };
    }), { message: 'ADAPT_DIALOGUE_TIMING_CONFLICT' });
    assert.deepEqual(calls, ['write','repair']);
  }
});

it('realigns a shared action and dialogue boundary before spending a repair call', async () => {
  const calls: string[] = [];
  const lines = [
    { speakerName: '小安', text: '这封信到底是谁写的？', startSec: 0, endSec: 1 },
    { speakerName: '小安', text: '是你？', startSec: 1, endSec: 4 },
  ];
  const shot = { ...take, lines, motionPrompt: '0–1秒：小安拆信。1–4秒：小安抬眼。4–5秒：小安攥紧信纸。' };
  const result = await directDraft(context, {}, [option], 'writer', false, async phase => {
    calls.push(phase);
    return phase === 'write' ? { ...raw, shots: [shot] } : { edits: [] };
  });
  assert.deepEqual(calls, ['write', 'review']);
  const [saved] = result.shots;
  assert.deepEqual(saved.lines.map(l => l.text), lines.map(l => l.text));
  const boundary = saved.lines[0].endSec;
  assert.ok(boundary > 1 && boundary === saved.lines[1].startSec);
  assert.equal(saved.motionPrompt, '0–' + boundary + '秒：小安拆信。' + boundary + '–4秒：小安抬眼。4–5秒：小安攥紧信纸。');
});

const rushed = { ...take, takeId: 'second', title: '质问', lines: [
  { speakerName: '小安', text: '这些天你为什么躲着我？', startSec: 0, endSec: 1 },
  { speakerName: '小安', text: '难道你从来没有读过这封信吗？', startSec: 1.5, endSec: 3 },
  { speakerName: '小安', text: '等等。', startSec: 3.2, endSec: 4 },
] };
const patch = [{ shot: 2, line: 1, text: '干吗躲我？' }, { shot: 2, line: 2, text: '你没读过信？' }];

it('repairs only overlong lines in one scoped call and sends the complete plan to review', async () => {
  const calls: string[] = [];
  const source = { ...raw, shots: [take, rushed] };
  const before = structuredClone(source);
  const result = await directDraft(context, { targetDurationSec: 10, shotCount: 2 }, [option], 'writer', false,
    async (phase, system, user) => {
      calls.push(phase);
      if (phase === 'write') return source;
      if (phase === 'repair') {
        const { targets, affected } = JSON.parse(user);
        assert.deepEqual(targets, [{ shot: 2, line: 1, maxUnits: 7 }, { shot: 2, line: 2, maxUnits: 10 }]);
        assert.equal(affected.length, 1);
        assert.doesNotMatch(user, /真有回信啊|referenceAnalysis/);
        assert.doesNotMatch(system, /重写完整剧本/);
        return { changes: [...patch].reverse() };
      }
      assert.match(user, /真有回信啊/);
      assert.match(user, /干吗躲我/);
      return { edits: [] };
    });
  assert.deepEqual(calls, ['write', 'repair', 'review']);
  assert.deepEqual(source, before);
  assert.deepEqual(result.shots.map(s => s.durationSec), [5, 5]);
  assert.deepEqual(result.shots[0].lines, take.lines);
  assert.deepEqual(result.shots[1].lines, rushed.lines.map((line, i) => ({ ...line, text: patch[i]?.text ?? line.text })));
  assert.equal(result.shots[1].motionPrompt, rushed.motionPrompt);
});

it('rejects incomplete, duplicate, out-of-scope and unsafe patches without a second repair', async () => {
  for (const changes of [
    [patch[0]], [patch[0], patch[0]], [{ ...patch[0], shot: 1 }, patch[1]],
    [{ ...patch[0], speakerName: '陌生人' }, patch[1]], [{ ...patch[0], text: '（沉默）' }, patch[1]],
    [{ ...patch[0], text: rushed.lines[0].text }, patch[1]],
  ]) {
    const calls: string[] = [];
    await assert.rejects(directDraft(context, {}, [option], 'writer', false, async phase => {
      calls.push(phase);
      return phase === 'write' ? { ...raw, shots: [take, rushed] } : { changes };
    }), { message: 'ADAPT_DIALOGUE_TIMING_CONFLICT' });
    assert.deepEqual(calls, ['write', 'repair']);
  }
});

it('does not request text-only edits for a user replan or a take-count conflict', async () => {
  for (const replan of [true, false]) {
    const result = await directDraft(context, { shotCount: 1 }, [option], 'writer', replan, async (phase, system) => {
      if (phase === 'write') return { ...raw, screenplay: 'inline', shots: replan ? [rushed] : [take, rushed] };
      if (phase === 'repair') {
        assert.doesNotMatch(system, /targets/);
        return { ...raw, shots: [{ ...rushed, durationSec: 10, lines: rushed.lines.map((l, i) =>
          ({ ...l, startSec: i * 3, endSec: i * 3 + 2.8 })) }] };
      }
      return { edits: [] };
    });
    assert.deepEqual(result.shots[0].lines.map(l => l.text), rushed.lines.map(l => l.text));
  }
});

it('absorbs a one-unit patch overrun at a shared action cut without moving later cues', async () => {
  const lines = [
    { speakerName: '小安', text: '这个方案是我们团队熬了三个通宵做的。', startSec: 0.2, endSec: 1.8 },
    { speakerName: '小林', text: '赵主管，我的名字怎么变成你的了？', startSec: 1.8, endSec: 3.2 },
    { speakerName: '小安', text: '少插嘴。', startSec: 3.2, endSec: 4.2 },
  ];
  const motionPrompt = '0–1.8秒：小安指屏幕。1.8–3.2秒：小林抬头。3.2–4.2秒：小安抬手。4.2–4.5秒：停住。4.5–5秒：放下手。';
  const changes = [{ shot: 1, line: 1, text: '这方案，我带队熬的。' }, { shot: 1, line: 2, text: '赵主管，名字怎么成你的？' }];
  const write = (motionPrompt: string) => directDraft(context, {}, [option], 'writer', false, async phase =>
    phase === 'write' ? { ...raw, shots: [{ ...take, lines, motionPrompt }] } : phase === 'repair' ? { changes } : { edits: [] });
  const [shot] = (await write(motionPrompt)).shots;
  assert.equal(shot.lines[0].endSec, 1.533);
  assert.equal(shot.lines[1].startSec, 1.533);
  assert.equal(shot.motionPrompt, motionPrompt.replaceAll('1.8', '1.533'));
  assert.deepEqual(shot.lines[2], lines[2]);
  for (const ambiguous of [motionPrompt.replaceAll('1.8', '1.9'), motionPrompt.replace('0–1.8秒', '0–1.7秒'),
    motionPrompt.replace('0–1.8秒：小安指屏幕。', '0–1.6秒：停。1.6–1.8秒：小安指屏幕。')]) {
    await assert.rejects(write(ambiguous), { message: 'ADAPT_DIALOGUE_TIMING_CONFLICT' });
  }
});
