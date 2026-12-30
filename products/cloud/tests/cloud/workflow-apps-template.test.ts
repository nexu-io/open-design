import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { commerceSchedule, commerceSampleScript } from '../../shared/drama-ad-template.ts';
import { compileDramaAdVideoPrompt, verifyDramaSourceTimeline } from '../../src/services/workflow-app-drama-director.ts';
import { commercePlanner } from '../../src/services/workflow-app-drama-template.ts';
import { buildDramaAdTurnaroundPrompt, DEFAULT_DRAMA_AD_CONFIG as config, parseMediaJobPayload } from '../../src/services/workflow-app-runner-helpers.ts';

const script = '(1) 8s\n店主：这是我原来用的。\n客人：换这只试试！\n(2) 5s\n店主（画外）：看，水滴落在桌上。';
const output = {
  title: '换杯', characters: ['店主', '客人'], cast: '店主与客人三视图和两个杯子。',
  continuity: '店主站在客人左侧。窗边的榆木桌，右侧自然光。',
  keywords: ['水滴', '赠品'], shots: [
    { name: '换杯', camera: '0–4秒 店主放下旧杯。4–8秒 客人把新杯递过来，杯底轻响。' },
    { name: '水滴', camera: '0–2秒 同一张榆木桌上的手指近景。2–5秒 侧逆光，水滴沿着杯壁落到桌面，滴答声。' },
  ],
};

async function prepare(source: string, adaptationNote?: string) {
  return commercePlanner({
    title: '测试', requestId: 'test', config, script: source, adaptationNote,
    commerce: commerceSchedule(source, 6, undefined, adaptationNote),
  });
}

describe('Commerce director contract', () => {
  it('uses the complete packaged Skill, locked dialogue and original camera schema even for short timed scripts', async () => {
    const planner = (await prepare(script))!;
    const skill = readFileSync(new URL('../../src/services/commerce-dialogue/skills/commerce-dialogue/SKILL.md', import.meta.url), 'utf8');
    assert.equal(planner.instructions, skill.split('---').slice(2).join('---'));
    assert.equal(planner.model, 'deepseek-v4-flash');
    const payload = JSON.parse(planner.text);
    assert.deepEqual(Object.keys(payload), ['source', 'scenes', 'direction', 'aspectRatio']);
    assert.match(payload.scenes[0].pacing, /camera/);
    assert.equal(payload.scenes[1].lines[0].id, '2.1');
    assert.equal('speaker' in payload.scenes[1].lines[0], false);
    assert.equal(payload.source, script);
    const plan = await planner.complete(output, planner.model);
    assert.equal(plan.templateId, 'commerce-dialogue/locked');
    assert.deepEqual(plan.characters.map(ch => ch.name), output.characters);
    assert.equal(buildDramaAdTurnaroundPrompt({ plan, config }), output.cast);
    assert.deepEqual(plan.lockedKeywords, ['水滴']);
    verifyDramaSourceTimeline(script, 6, plan.beats, 'original', plan.templateId, plan.maxClipSec, plan.voiceReadings);
    assert.deepEqual(plan.beats.map(scene => scene.durationSec), [8, 5]);
    const [a, b] = plan.beats.map(shot => compileDramaAdVideoPrompt({ shot, plan, hasProductReference: true }));
    assert.equal(a.split('\n')[2], output.shots[0].camera);
    assert.match(b, /榆木桌/);
    assert.match(b, /画外店主/);
    assert.doesNotMatch(b, /图2|山药片|旧杯/);
    assert.match(plan.srt, /水滴落在桌上/);
  });

  it('keeps the director location independent of cast and dialogue across the Python bridge', async () => {
    const input = {
      title: '测试', requestId: 'test', config, script, commerce: commerceSchedule(script, 6),
      hasSceneReference: true, visualReferenceCount: 3,
    };
    const visualRequirements = '图1、图3只参考店铺环境。图2为店主肖像。';
    const planner = (await commercePlanner({ ...input, visualRequirements }))!;
    assert.match(planner.instructions, /scenePrompt.*空景/);
    assert.match(planner.instructions, /sceneReferenceIndices.*混合用途/);
    assert.equal(JSON.parse(planner.text).artDirection.requirements, visualRequirements);
    const scenePrompt = '水彩店铺，右窗暖光，后墙为原木色搁架。';
    const answer = { ...output, scenePrompt, sceneReferenceIndices: [3, 0, '2', 3, 1.5, 4, 1] };
    const plan = await planner.complete(answer, planner.model);
    assert.equal(plan.scenePrompt, scenePrompt);
    assert.deepEqual(plan.sceneReferenceIndices, [1, 3]);
    assert.equal(plan.continuityNote, output.continuity);
    const legacy = await planner.complete(output, planner.model);
    assert.equal(legacy.scenePrompt, undefined);
    assert.deepEqual(legacy.beats, plan.beats);
    assert.equal(legacy.srt, plan.srt);
    const unlabeled = (await commercePlanner(input))!;
    assert.deepEqual((await unlabeled.complete(answer, unlabeled.model)).sceneReferenceIndices, []);
  });

  it('guides long reads and carries a voice across cuts without changing the template or replayed shots', async () => {
    const read = '不用砍价，只要每天访问活动页面，完成简单任务参与抽奖，抽到就能1元带回家，';
    const sentence = read.slice(0, -1) + '。';
    const source = ['店主：' + read, '店主：' + read, '客人：' + sentence, '客人：' + sentence, '店主：' + sentence]
      .map((line, i) => '(' + (i + 1) + ') 9s\n' + line).join('\n');
    const planner = (await prepare(source, '轻松自然'))!;
    const { scenes, direction } = JSON.parse(planner.text);
    assert.equal(direction, '轻松自然');
    assert.deepEqual(scenes.map((s: { duration: number }) => s.duration), [9, 9, 9, 9, 9]);
    assert.deepEqual(scenes[0].lines, [{ id: '1.1', text: read, start: 0.1 }]);
    assert.match(scenes[0].pacing, /camera/);
    assert.ok(scenes[0].pacing.includes('0.10–2.81s, 2.81–4.71s, 4.71–6.43s'));
    assert.match(scenes[0].pacing, /下段接着说/);
    assert.match(scenes[1].pacing, /承接上段/);
    assert.doesNotMatch(scenes[1].pacing, /下段接着说/); // New speaker.
    assert.doesNotMatch(scenes[3].pacing, /承接上段/); // Same speaker, complete previous sentence.
    const shots = Array.from({ length: 5 }, () => ({ name: '口播', camera: '0秒 店主示范。' }));
    const plan = await planner.complete({ ...output, shots }, planner.model);
    verifyDramaSourceTimeline(source, 6, plan.beats, 'original', plan.templateId, plan.maxClipSec, plan.voiceReadings);
    assert.equal(plan.beats[0].camera, shots[0].camera);
    assert.doesNotMatch(plan.beats[0].visualPrompt, /承接上段|分组连读|下段接着说/);
    const prompts = plan.beats.map(shot => compileDramaAdVideoPrompt({ plan, shot }));
    assert.match(prompts[0], /0\.10–2\.81s.*下段接着说/);
    assert.match(prompts[1], /承接上段/);
    assert.doesNotMatch(prompts[2], /承接上段|下段接着说/);
    assert.equal(prompts[0].split(read).length, 2);
    const saved = { ...plan, beats: plan.beats.map(beat => ({ ...beat, deliveryGuide: undefined })) };
    assert.equal(compileDramaAdVideoPrompt({ plan: saved, shot: saved.beats[0] }), plan.beats[0].visualPrompt);
  });

  it('keeps unbroken lines intact and groups brief interjections', async () => {
    const plain = Array(5).fill('店主：这是真的可以带回家吗然后会一起包邮吗。').join('\n');
    const brief = Array(5).fill('店主：好，好，好，好，好，好，大家都可以一起带回家，一起拆开包装看看吧。').join('\n');
    assert.doesNotMatch(JSON.parse((await prepare(plain))!.text).scenes[0].pacing, /分组连读/);
    const { scenes } = JSON.parse((await prepare(brief))!.text);
    const ranges = [...scenes[0].pacing.matchAll(/([\d.]+)–([\d.]+)s/gu)];
    assert.ok(ranges.length >= 2 && ranges.length < 8);
    assert.ok(ranges.every(([, start, end]) => Number(end) - Number(start) >= 0.89));
  });

  it('keeps prices and quantities together for fixed and short scripts and adjusts direction for density', async () => {
    const price = '这只标价1,299.90元，现在只要39块9，三袋共380克，今天发货。';
    const fixed = `第1段 9秒\n店主：${price}\n第2段 4秒\n店主：${price}\n第3段 6秒\n客人：好。`;
    const planner = (await prepare(fixed))!;
    const plan = await planner.complete({ ...output, shots: [...output.shots, output.shots[0]] }, planner.model);
    verifyDramaSourceTimeline(fixed, 6, plan.beats, 'original', plan.templateId, plan.maxClipSec, plan.voiceReadings);
    assert.deepEqual(plan.beats.map(b => b.durationSec), [9, 4, 6]);
    const [regular, dense, sparse] = plan.beats.map(shot => compileDramaAdVideoPrompt({ plan, shot }));
    assert.match(regular, /0\.10–2\.92s, 2\.92–4\.64s, 4\.64–7\.03s/);
    assert.equal(regular.match(/1,299\.90元/gu)?.length, 1);
    assert.match(regular, /按语意连贯说完/);
    assert.match(dense, /台词密集.*避免吞字/);
    assert.match(sparse, /边说边做/);
    assert.doesNotMatch(sparse, /无声反应填补/);
    assert.doesNotMatch(sparse, /分组连读/);
    const short = (await prepare('店主：这个是39块9，今天就能发货，要不要试试？'))!;
    const shortPlan = await short.complete({ ...output, shots: output.shots.slice(0, 1) }, short.model);
    assert.equal(shortPlan.templateId, 'commerce-dialogue/feed');
    assert.match(compileDramaAdVideoPrompt({ plan: shortPlan, shot: shortPlan.beats[0] }), /分组连读/);
  });

  it('uses the director cast for ambiguous cues without treating speaker labels as compulsory names', async () => {
    const source = [
      '(1) 8s', '动作：小岚和阿航冲向电梯。', '走廊尽头传来一声：等一下！', '两人齐声：马上！',
      '(2) 5s', '小岚（画外）：门要关了。',
    ].join('\n');
    const planner = (await prepare(source))!;
    assert.equal(JSON.parse(planner.text).source, source);
    const cast = '红衣少女与背包青年，全身三视图。';
    const continuity = '两位乘客始终穿着同一套衣服。';
    const plan = await planner.complete({
      title: '赶电梯', characters: ['小岚', '阿航'], cast, continuity,
      shots: [{ name: '赶路', camera: '两人看向镜头外，一起回答。' }, { name: '关门', camera: '门缓缓合上。' }],
    }, planner.model);
    assert.deepEqual(plan.characters.map(ch => ch.name), ['小岚', '阿航']);
    assert.equal(plan.turnaroundPrompt, cast);
    assert.equal(plan.continuityNote, continuity);
    assert.deepEqual(plan.beats.flatMap(b => b.lines!.map(line => line.text)), ['等一下！', '马上！', '门要关了。']);
    verifyDramaSourceTimeline(source, 6, plan.beats, 'original', plan.templateId, plan.maxClipSec, plan.voiceReadings);
  });

  it('sends the example and its variants to the same planner and validates all required shot fields', async () => {
    const original = (await prepare(commerceSampleScript))!;
    const plain = JSON.parse(original.text);
    assert.equal(plain.source, commerceSampleScript);
    assert.equal(plain.direction, '');
    const planner = (await prepare(commerceSampleScript, '改成郊外露营'))!;
    const payload = JSON.parse(planner.text);
    assert.equal(payload.direction, '改成郊外露营');
    assert.deepEqual(payload.scenes, plain.scenes);
    assert.deepEqual(payload.scenes.map((s: { duration: number }) => s.duration), [8, 10, 9, 9, 10]);
    const shots = payload.scenes.map((_: unknown, i: number) => ({ name: String(i), camera: '0秒 户外露营，切手部近景。' }));
    const response = {
      ...output, characters: ['女孩', '外星人'], cast: '女孩和外星人三视图', continuity: '女孩和外星人在营地。', shots,
    };
    const plan = await planner.complete(response, planner.model);
    verifyDramaSourceTimeline(commerceSampleScript, 6, plan.beats, 'smart', plan.templateId, plan.maxClipSec, plan.voiceReadings);
    assert.equal(plan.templateId, 'commerce-dialogue/feed');
    assert.doesNotMatch(plan.beats[0].visualPrompt, /胡桃木|牛皮纸/);
    const legacy = await planner.complete({ ...response, characters: undefined }, planner.model);
    assert.equal(legacy.turnaroundPrompt, response.cast);
    await assert.rejects(planner.complete({ ...response, cast: ' ' }, planner.model), /分镜 JSON/);
    await assert.rejects(planner.complete({ ...response, continuity: '' }, planner.model), /分镜 JSON/);
    await assert.rejects(planner.complete({ ...response, shots: shots.slice(1) }, planner.model), /分镜 JSON/);
    await assert.rejects(planner.complete({ ...response, shots: [...shots, shots[0]] }, planner.model), /分镜 JSON/);
    await assert.rejects(planner.complete({ ...response, shots: shots.map(() => ({ name: '镜头', camera: '' })) }, planner.model), /分镜 JSON/);
    assert.equal(await prepare('Host: Welcome!'), undefined);
    assert.equal(await prepare('晨曦中的玻璃杯。'), undefined);
  });

  it('does not reject freeform scene prefixes or trailing 说/问 cues in director.py cast output', async () => {
    const newYearScript = [
      '年夜饭桌上，环境要求要新年氛围浓厚，朋友聚会2女1男，3人一起举杯：新年快乐！',
      '短发妹妹说：春晚播完了，咱们看会儿短剧啊，最近仙侠剧特别火！',
      '长发姐姐说：别提了，我入坑了好几部短剧都断更了，等更新太煎熬',
      '男生说：是啊，看不到大结局可太难受了！',
      '短发妹妹说：那你们用番茄免费小说，好多热门的短剧都是从这里改编的，想看大结局直接找到对应的原著就可以了啊！而且除了小说，它也可以看短剧，一集几分钟，正好咱们吃饱了消消食～',
      '长发姐姐说：那我赶紧把我断更的大结局给补上！',
    ].join('\n');
    const schedule = commerceSchedule(newYearScript, 6, undefined, undefined);
    assert.ok(schedule);
    assert.equal(schedule.timeline.shots[0].lines[0].speaker, '齐声');
    assert.ok(schedule.timeline.shots[0].lines[0].text.includes('新年快乐！'));
    assert.deepEqual(schedule.timeline.roles, ['短发妹妹', '长发姐姐', '男生']);
    const planner = (await commercePlanner({
      title: '年夜饭短剧', requestId: 'ny-test', config, script: newYearScript, commerce: schedule,
    }))!;
    const payload = JSON.parse(planner.text);
    const shots = payload.scenes.map((_: unknown, i: number) => ({ name: `镜头${i + 1}`, camera: '0秒 客厅团聚举杯。' }));
    const plan = await planner.complete({
      title: '年夜饭看短剧', characters: ['短发妹妹', '长发姐姐', '男生'],
      cast: '短发妹妹、长发姐姐、男生三视图及手机道具。',
      continuity: '温馨客厅餐桌，短发妹妹居中，长发姐姐在左，男生在右。',
      keywords: ['番茄免费小说'],
      shots,
    }, planner.model);
    verifyDramaSourceTimeline(newYearScript, 6, plan.beats, 'smart', plan.templateId, plan.maxClipSec, plan.voiceReadings);
    assert.equal(plan.beats.length, shots.length);
    assert.deepEqual(plan.characters.map(c => c.name), ['短发妹妹', '长发姐姐', '男生']);
    assert.equal(plan.beats[0].lines?.[0]?.speaker, '齐声');
    const alias = await planner.complete({
      title: '年夜饭看短剧', characters: ['短发妹妹', '长发姐姐', '阿健'],
      cast: '短发妹妹、长发姐姐、阿健三视图。', continuity: '阿健坐在两姐妹旁边。', shots,
    }, planner.model);
    assert.deepEqual(alias.characters.map(c => c.name), ['短发妹妹', '长发姐姐', '阿健']);
  });

  it('adapts commerce-dialogue schedule to a 5s tier/model duration cap and maps concurrency queueReason', async () => {
    const newYearScript = [
      '短发妹妹说：春晚播完了，咱们看会儿短剧啊，最近仙侠剧特别火！',
      '长发姐姐说：别提了，我入坑了好几部短剧都断更了，等更新太煎熬。',
      '男生说：是啊，看不到大结局可太难受了！',
      '短发妹妹说：那你们用番茄免费小说，好多热门的短剧都是从这里改编的，想看大结局直接找到对应的原著就可以了啊！',
      '长发姐姐说：那我赶紧把我断更的大结局给补上！',
    ].join('\n');
    const schedule = commerceSchedule(newYearScript, 6, undefined, undefined, 5);
    assert.ok(schedule);
    assert.equal(schedule.templateId, 'commerce-dialogue/feed');
    assert.equal(schedule.maxClipSec, 5);
    assert.ok(schedule.timeline.shots.every(s => s.durationSec >= 4 && s.durationSec <= 5));
    const planner = (await commercePlanner({
      title: '5s测试', requestId: 'cap5', config, script: newYearScript, commerce: schedule,
    }))!;
    const payload = JSON.parse(planner.text);
    const shots = payload.scenes.map((_: unknown, i: number) => ({ name: `段${i + 1}`, camera: '0秒 餐桌对话。' }));
    const plan = await planner.complete({
      title: '5s测试',
      cast: '短发妹妹、长发姐姐、男生三视图。',
      continuity: '短发妹妹、长发姐姐、男生在餐桌旁。',
      keywords: ['番茄免费小说'],
      shots,
    }, planner.model);
    assert.equal(plan.maxClipSec, 5);
    verifyDramaSourceTimeline(newYearScript, 6, plan.beats, 'smart', plan.templateId, plan.maxClipSec, plan.voiceReadings);

    const conc = parseMediaJobPayload({ job: { id: 'j1', state: 'queued', stage: 'queued_busy', queueReason: 'concurrency_limit', progress: 0 } });
    assert.equal(conc.stage, 'queued_concurrency');
    assert.equal(conc.queueReason, 'concurrency_limit');
    const busy = parseMediaJobPayload({ job: { id: 'j2', state: 'queued', stage: 'queued_busy', queueReason: 'server_busy', progress: 0 } });
    assert.equal(busy.stage, 'queued_busy');
    assert.equal(busy.queueReason, 'server_busy');
  });
});
