import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { templateTimeline } from '../../shared/drama-ad-template.ts';
import {
  dramaSpeakerName,
  isDramaVoiceOnly,
  planDramaScript,
  splitDramaDialogue,
  type DramaScriptPlan,
} from '../../shared/drama-ad-timeline.ts';

function dialogue(plan: DramaScriptPlan): string {
  return plan.shots.flatMap(shot => shot.lines).map(line => line.text).join('');
}

describe('Dialogue in paired provider clips', () => {
  const line = (text: string, startSec = 0.1, speaker = '旁白') => ({ text, startSec, speaker });

  it('balances continuous speech at 4+4, 4+5 and 5+5 without losing spaces', () => {
    const words = 'one two three four five six seven eight nine ten'.split(' ');
    for (const [first, second] of [[4, 4], [4, 5], [5, 5]]) {
      const text = words.slice(0, first + second).join(' ');
      assert.deepEqual(splitDramaDialogue([line(text)], first + second, first), [
        [line(words.slice(0, first).join(' ') + ' ')],
        [line(words.slice(first, first + second).join(' '))],
      ]);
    }
  });

  it('uses a nearby clause boundary and preserves prices, punctuation and the voice source', () => {
    const first = '这款新鲜出炉的山药片今天只要19块9，';
    const second = '马上下单还送一整箱低糖零食和新口味试吃装！';
    assert.deepEqual(splitDramaDialogue([line(first + second)], 9, 4), [[line(first)], [line(second)]]);
    for (const amount of ['￥1,299.99元', '1元购', '39块9', '20%']) {
      const text = '今天的价格是' + amount + '你觉得怎么样？';
      const fragments = splitDramaDialogue([line(text)], 8, 4).flat().map(part => part.text);
      assert.equal(fragments.length, 2);
      assert.ok(fragments.some(fragment => fragment.includes(amount)));
      assert.equal(fragments.join(''), text);
    }
  });

  it('keeps English compounds, contractions and every original space intact', () => {
    const first = "  Don't miss this limited-time offer!  ";
    const second = "It's only $19.99 today! ";
    assert.deepEqual(splitDramaDialogue([line(first + second)], 8, 4), [[line(first)], [line(second)]]);
    const text = 'buy this limited-time deal today';
    assert.ok(splitDramaDialogue([line(text)], 8, 4).flat().some(part => part.text.includes('limited-time')));
  });

  it('keeps speaker turns together and schedules each clip on its own local clock', () => {
    const lines = [
      line('一份多少钱？', 0.1, '顾客'), line('一份只要19块9！', 2, '老板'),
      line('那就来一份。', 5.2, '顾客'), line('马上为你下单！', 7.5, '画外音'),
    ];
    const clips = splitDramaDialogue(lines, 10, 5);
    for (const [i, clip] of clips.entries()) {
      assert.deepEqual(clip.map(({ speaker, text }) => [speaker, text]),
        lines.slice(i * 2, i * 2 + 2).map(({ speaker, text }) => [speaker, text]));
      assert.equal(clip[0].startSec, 0.1);
      assert.ok(clip[1].startSec > clip[0].startSec && clip[1].startSec < 5);
    }
    assert.deepEqual(lines.map(part => part.startSec), [0.1, 2, 5.2, 7.5]);
  });

  it('preserves silence and does not duplicate an indivisible utterance', () => {
    assert.deepEqual(splitDramaDialogue([], 8, 4), [[], []]);
    assert.deepEqual(splitDramaDialogue([line(' \n\t ')], 9, 4), [[], []]);
    assert.deepEqual(splitDramaDialogue([line('19块9！')], 8, 4), [[line('19块9！')], []]);
    assert.deepEqual(splitDramaDialogue([line('新品上市！', 5.2)], 10, 5), [[], [line('新品上市！')]]);
    assert.throws(() => splitDramaDialogue([], 9, 9), RangeError);
  });
});

describe('Drama ad dialogue timeline', () => {
  it('locks the original words in both planners even when the cue has no identifiable subject', () => {
    const rows = [
      ['前厅深处，跑得上气不接下气的小伙喘着气', '你先等等，咱们是不是忘记带车钥匙了？'],
      ['声音从远处接近'.repeat(12), '我来告诉你：它就在门口的收纳盒里！'],
      ['(V.O.)', 'It says: we will arrive by 18:30.'],
      ['（画外音）', '请大家带好随身物品（温馨提示：别落东西）'],
      ['店员（语气：轻声）', '柜台旁有把雨伞，也请带上吧。'],
      ['甲', '今天下午要下雨，带上雨伞挺好的。'],
    ];
    const script = ['【门厅（白天）】', '镜头：两人走到门口。', ...rows.map(([cue, text]) => cue + '：' + text)].join('\n');
    for (const plan of [templateTimeline(script), planDramaScript(script), planDramaScript(script, 6, 'smart', 5)]) {
      assert.ok(plan);
      assert.equal(plan.turns, rows.length);
      assert.equal(dialogue(plan), rows.map(r => r[1]).join(''));
      assert.deepEqual(plan.roles, ['店员', '甲']);
      const lines = plan.shots.flatMap(s => s.lines);
      assert.notEqual(lines[0].speaker, lines.find(l => l.text.startsWith('我来告诉你'))?.speaker);
      assert.equal(lines.filter(l => l.offscreen).map(l => l.text).join(''), rows[2][1] + rows[3][1]);
    }
    for (const mode of ['legacy', 'smart-v1'] as const) assert.deepEqual(planDramaScript(script, 6, mode).shots, []);
  });

  it('distinguishes top-level separators from times, links, nested cues and spoken colons', () => {
    const plan = planDramaScript([
      '(1) 8s', '09:30 门口传来声音：到了！', '售货员1：19块9，今天的口令是“快看：优惠来了”。',
      '(2) 6s', '[VO]: Visit https://example.org:8443/demo.', '甲（手写“注意：保密”）：真的？',
    ].join('\n'), 6, 'original');
    assert.deepEqual(plan.shots.map(s => s.durationSec), [8, 6]);
    assert.equal(dialogue(plan), '到了！19块9，今天的口令是“快看：优惠来了”。Visit https://example.org:8443/demo.真的？');
    assert.equal(plan.shots[1].lines[0].offscreen, true);
    for (const free of ['09:30 大厅集合', 'https://example.org:8443/demo', '窗外的灯光渐渐暗下去。']) {
      assert.deepEqual(planDramaScript(free).shots, []);
      assert.equal(templateTimeline(free), undefined);
    }
  });

  it('extracts the speaking subject without clothing, stage directions or listeners', () => {
    assert.equal(dramaSpeakerName('女记者（西装）大喊道'), '女记者');
    assert.equal(dramaSpeakerName('男生路人（蓝色外套）问道'), '男生路人');
    assert.equal(dramaSpeakerName('小蓝色调'), '小蓝色调');
    assert.equal(dramaSpeakerName('女记者看向镜头说道'), '女记者');
    assert.equal(dramaSpeakerName('女主角，穿着西装，看向镜头说道'), '女主角');
    assert.equal(dramaSpeakerName('周琳，手持书本，接着说'), '周琳');
    assert.equal(dramaSpeakerName('女记者笑着说'), '女记者');
    assert.equal(dramaSpeakerName('女记者说到'), '女记者');
    assert.equal(dramaSpeakerName('外婆对大灰狼和小红帽说'), '外婆');
    assert.equal(dramaSpeakerName('航天员老板'), '航天员老板');
    assert.equal(dramaSpeakerName('老大说'), '老大');
    assert.equal(dramaSpeakerName('向阳'), '向阳');
    assert.equal(dramaSpeakerName('Mia said to James'), 'Mia');
    assert.equal(dramaSpeakerName('镜头'), '');
  });

  it('defaults to supplied section lengths and can still reproduce earlier automatic plans', () => {
    const long = '清晨沿河散步，先去集市买花，再到图书馆读书。'.repeat(4);
    const script = [
      '（1）12S', '小明：明天去哪？', '阿青：想去河边。', '小明：那就这么定了！',
      '(2) 15s', '阿青：' + long,
      '（3）6秒', '小明：几点出发？', '阿青：七点！',
    ].join('\r\n');
    const current = planDramaScript(script);
    assert.equal(current.timingMode, 'original');
    assert.equal(current.canUseOriginal, true);
    assert.deepEqual(current, planDramaScript(script, 6, 'original'));
    assert.deepEqual(current.shots.map(s => s.durationSec), [7, 5, 8, 7, 6]);
    const automatic = planDramaScript(script, 6, 'smart');
    assert.equal(automatic.timingMode, 'smart');
    assert.equal(automatic.canUseOriginal, true);
    assert.deepEqual(automatic.shots.map(s => s.durationSec), [4, 7, 8, 4]);
    assert.equal(dialogue(automatic), dialogue(current));
    const plan = planDramaScript(script, 6, 'smart-v1');
    assert.deepEqual(plan.roles, ['小明', '阿青']);
    assert.equal(plan.turns, 6);
    assert.equal(plan.requestedSec, 33);
    assert.deepEqual(plan.requestedSections, [12, 15, 6]);
    assert.deepEqual(plan.warnings, []);
    assert.deepEqual(plan.shots.map(s => s.sectionIndex), [1, 2, 2, 3]);
    assert.deepEqual([1, 2, 3].map(i =>
      plan.shots.filter(s => s.sectionIndex === i).reduce((sum, s) => sum + s.durationSec, 0)), [5, 20, 6]);
    for (const shot of plan.shots) {
      assert.ok(shot.durationSec >= 4 && shot.durationSec <= 10);
      for (const [i, line] of shot.lines.entries()) {
        assert.ok(line.startSec > (shot.lines[i - 1]?.startSec ?? -1) && line.startSec < shot.durationSec);
      }
    }
    assert.equal(dialogue(plan), '明天去哪？想去河边。那就这么定了！' + long + '几点出发？七点！');
    assert.deepEqual(plan.shots.at(-1)?.lines.map(l => l.speaker), ['小明', '阿青']);

    const saved = planDramaScript(script, 6, 'legacy');
    assert.deepEqual(saved.shots.map(s => s.sectionIndex), [1, 1, 2, 2, 3]);
    assert.deepEqual(saved.warnings, ['dense']);
    assert.equal(dialogue(saved), dialogue(plan));
  });

  it('counts a group greeting and voice-over as turns while excluding scene and audio labels from the cast', () => {
    const script = [
      '年夜饭桌上，朋友聚会2女1男，3人一起举杯：新年快乐！',
      '小李说：要不要一起拍张合照？', '小周：等我一下。', '小吴：好啊。',
      '（画外音）：大家看镜头！',
    ].join('\n');
    for (const cap of [5, 10]) {
      const plan = planDramaScript(script, 6, 'smart', cap);
      const lines = plan.shots.flatMap(s => s.lines);
      assert.deepEqual(plan.roles, ['小李', '小周', '小吴']);
      assert.equal(plan.turns, 5);
      assert.equal(lines[0].speaker, '齐声');
      assert.equal(lines.at(-1)?.offscreen, true);
      assert.equal(dialogue(plan), '新年快乐！要不要一起拍张合照？等我一下。好啊。大家看镜头！');
    }
    const named = planDramaScript('小李、小周、小吴，三人一起挥手：再见！\n(VO): Goodbye!');
    assert.deepEqual(named.roles, ['小李', '小周', '小吴']);
    assert.equal(named.turns, 2);
    assert.equal(named.shots.at(-1)?.lines.at(-1)?.offscreen, true);
    assert.equal(dialogue(planDramaScript('（画外音）：出发（现在）')), '出发（现在）');
  });

  it('uses a standalone total or numbered sections, without treating spoken durations as instructions', () => {
    for (const header of ['总时长：18秒', '预计时长 18s', 'Duration: 18 seconds', '第1段：18秒']) {
      const plan = planDramaScript(header + '\n甲：今天出发！\n乙：好。');
      assert.equal(plan.timingMode, 'original');
      assert.deepEqual(plan.requestedSections, [18]);
      assert.equal(plan.shots.reduce((n, s) => n + s.durationSec, 0), 18);
    }
    const plan = planDramaScript('总时长：18秒\n(1) 10s\n甲：今天出发！\n(2) 8s\n乙：好。');
    assert.deepEqual(plan.requestedSections, [10, 8]);
    assert.equal(planDramaScript('甲：只要18秒就能完成！').timingMode, 'smart');
  });

  it('estimates untimed speech at ad pace including punctuation and turn changes', () => {
    const lengths = [11, 5, 7, 39, 75, 35];
    const script = lengths.map((n, i) => (i % 2 ? '乙' : '甲') + '：' +
      '快'.repeat(n - 1) + '看！').join('\n');
    const plan = planDramaScript(script);
    assert.equal(plan.timingMode, 'smart');
    assert.equal(plan.canUseOriginal, false);
    assert.equal(plan.shots.reduce((sum, shot) => sum + shot.durationSec, 0), 33);
    assert.equal(dialogue(plan), dialogue(planDramaScript(script, 6, 'smart-v1')));
    assert.equal(planDramaScript('甲：短句。').shots[0].durationSec, 4);
  });

  it('locks each original section without changing speaker detection, prices or turn order', () => {
    const script = [
      '（1）12秒', '记者身穿外套对着男生问道：你准备出发了吗？', '男生：准备好了。',
      '(2) 15s', '旁白：' + '集市里的新鲜水果只要1块钱，快来看看。'.repeat(5),
      '（3）6秒', '男生：我想去！', '记者：现在出发！',
    ].join('\n');
    const original = planDramaScript(script, 6, 'original');
    assert.deepEqual(original.roles, ['记者', '男生']);
    assert.deepEqual(original.shots.map(s => s.sectionIndex), [1, 1, 2, 2, 3]);
    assert.deepEqual([1, 2, 3].map(section =>
      original.shots.filter(s => s.sectionIndex === section).reduce((sum, s) => sum + s.durationSec, 0)), [12, 15, 6]);
    assert.ok(original.warnings.includes('dense'));
    assert.equal(dialogue(original), dialogue(planDramaScript(script)));
    assert.ok(original.shots.every(s => s.durationSec >= 4 && s.durationSec <= 10));
    assert.deepEqual(planDramaScript(script), original);
    assert.notDeepEqual(planDramaScript(script, 6, 'smart').shots, original.shots);
    assert.throws(() => planDramaScript(script, 4, 'original'), /Original timing/);
  });

  it('never silently substitutes a recommended duration for unsupported original timings', () => {
    for (const input of ['A: One', '(1) 3s\nA: One', '(1) 4.5s\nA: One', '(1) 70s\nA: One',
      'A: One\n(1) 6s\nB: Two', '(1) 6s\nA: One\n(2) 5s', '(1) 6s\nOne line\nB: Two']) {
      assert.throws(() => planDramaScript(input, 6, 'original'), /Original timing/);
    }
    const visual = planDramaScript('(1) 6s\n画面：空旷车站\n(2) 5s\n甲：车来了！', 6, 'original');
    assert.deepEqual(visual.shots.map(s => s.durationSec), [6, 5]);
    assert.equal(visual.shots[0].lines.length, 0);
  });

  it('schedules short dialogue without padding and treats voice-only roles as spoken lines', () => {
    const script = 'A (VO): Bonjour !\n女记者（画外音）：你好。\n旁白：出发。\nVO: Ready?\n小张：走！';
    const plan = planDramaScript(script);
    assert.deepEqual(plan.roles, ['小张']);
    assert.deepEqual(plan.shots.map(s => s.durationSec), [4]);
    assert.deepEqual(plan.shots[0].lines.map(l => l.speaker), ['A', '女记者', '旁白', 'VO', '小张']);
    assert.equal(dialogue(plan), 'Bonjour !你好。出发。Ready?走！');
    assert.ok(isDramaVoiceOnly('A (V.O.)'));
    assert.ok(isDramaVoiceOnly('女记者（画外音）'));
    assert.ok(!isDramaVoiceOnly('小张（激动）'));
    assert.ok(!isDramaVoiceOnly('Alex (nervous)'));
    assert.deepEqual(planDramaScript('A (VO): Hello.\nA: Yes!').roles, ['A']);
    const mixed = planDramaScript('画外女孩：你好。\n画外音男生：再见。\n女孩：走！');
    assert.deepEqual(mixed.roles, ['女孩']);
    assert.deepEqual(mixed.shots[0].lines.map(l => l.speaker), ['女孩', '男生', '女孩']);
  });

  it('reproduces the fixed timing and density checks on older saved storyboards', () => {
    const timed = (size: number) => planDramaScript('(1) 10s\n小明：' + '文'.repeat(size), 6, 'legacy');
    assert.deepEqual(timed(42).warnings, []);
    assert.deepEqual(timed(43).warnings, ['dense']);
    assert.deepEqual(timed(43).shots.map(s => s.durationSec), [10]);
  });

  it('keeps annotated offscreen narrators distinct from named speakers and speech cues', () => {
    const plan = planDramaScript([
      '画外音（女）：早安。', '旁白说：出发。', '画外音说道：等等。',
      '画外音-小李：你好。', 'VO Mia: Hello.', '小李：欢迎。', 'Mia: Thanks!',
    ].join('\n'));
    assert.deepEqual(plan.roles, ['小李', 'Mia']);
    assert.deepEqual(plan.shots.flatMap(s => s.lines.map(l => l.speaker)),
      ['画外音', '旁白', '画外音', '小李', 'Mia', '小李', 'Mia']);
  });

  it('prefers complete clauses and keeps prices and brands together when splitting a turn', () => {
    const first = '一二三四五六七八九十'.repeat(3) + '。';
    assert.equal(planDramaScript('甲：' + first + '乙'.repeat(32)).shots[0].lines[0].text, first);
    const opening = '甲'.repeat(18) + '，';
    const timed = planDramaScript('（1）12秒\n小张：' + opening + '乙'.repeat(34));
    assert.equal(timed.shots[0].lines[0].text, opening);
    assert.deepEqual(timed.shots.map(s => s.durationSec), [4, 8]);
    for (const token of ['￥9.9元', '39块9', '199', 'OpenTV', "won't"]) {
      const text = '甲'.repeat(28) + token + '乙'.repeat(28);
      const plan = planDramaScript('小张：' + text);
      assert.equal(plan.shots.length, 2);
      assert.ok(plan.shots.some(s => s.lines[0].text.includes(token)));
      assert.equal(dialogue(plan), text);
    }
    for (const token of ['3.5斤', '950克', '99元购', '2件', '1块钱']) {
      const text = '甲'.repeat(27) + token + '乙'.repeat(28);
      const plan = planDramaScript('小张：' + text);
      assert.equal(plan.shots.length, 2);
      assert.ok(plan.shots.some(s => s.lines[0].text.includes(token)), token);
      assert.equal(dialogue(plan), text);
    }
  });

  it('uses bounded automatic timing on impossible markers or when exceeding the shot budget', () => {
    const tooShort = planDramaScript('（1）3秒\n甲：别急。');
    assert.deepEqual(tooShort.warnings, ['timing']);
    assert.equal(tooShort.canUseOriginal, false);
    assert.equal(tooShort.shots[0].durationSec, 4);
    assert.equal(dialogue(tooShort), '别急。');
    const overflow = planDramaScript('（1）12秒\n甲：等等！\n（2）6秒\n乙：好。', 1);
    assert.deepEqual(overflow.warnings, ['timing', 'overflow']);
    assert.equal(overflow.requestedSec, 18);
    assert.equal(overflow.shots.length, 1);
    const roomy = planDramaScript('（1）90秒\n甲：等等！');
    assert.deepEqual(roomy.warnings, ['timing']);
    assert.deepEqual(roomy.shots.map(s => s.durationSec), [4]);
    assert.equal(dialogue(overflow), '等等！好。');
    const long = planDramaScript('张三：' + '文'.repeat(120), 2);
    assert.deepEqual(long.warnings, ['overflow', 'dense']);
    assert.deepEqual(long.shots.map(s => s.durationSec), [10, 10]);
    assert.equal(dialogue(long), '文'.repeat(120));
  });

  it('keeps marker totals finite and suitable for displaying with fractional timing hints', () => {
    const script = '(1) 4.1s\nA: Tea?\n(2) 4.2s\nB: Yes.';
    assert.equal(planDramaScript(script).requestedSec, 8.3);
    const bad = planDramaScript('(1) ' + '9'.repeat(400) + 's\nA: Hello!');
    assert.deepEqual(bad.warnings, ['timing']);
    assert.equal(bad.requestedSec, undefined);
    assert.equal(dialogue(bad), 'Hello!');
  });

  it('retains visual-only sections without adding spoken stage directions', () => {
    const plan = planDramaScript('(1) 6s\n画面：空旷车站\n(2) 3s\n甲：车来了！\n(3) 7s\n（挥手送别）');
    assert.deepEqual(plan.shots.map(s => s.durationSec), [6, 4, 7]);
    assert.deepEqual(plan.shots.map(s => s.lines.length), [0, 1, 0]);
    assert.equal(dialogue(plan), '车来了！');
  });

  it('accounts for prices, punctuation and speaker changes, and preserves the source text', () => {
    const total = (script: string) => planDramaScript(script).shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    assert.ok(total('甲：' + '199元。'.repeat(8)) > total('甲：' + '一百元。'.repeat(8)));
    assert.ok(total('甲：' + '快看！'.repeat(12)) > total('甲：' + '快看'.repeat(12)));
    assert.ok(total('A: Yes!\nB: Okay.\n'.repeat(8)) > total('A: ' + 'Yes! Okay. '.repeat(8)));
    const script = '(1) 4s\nA: ' + "I won't pay $19.99 for this! ".repeat(4).trim();
    const fixed = planDramaScript(script);
    assert.equal(fixed.shots[0].durationSec, 4);
    assert.deepEqual(fixed.warnings, ['dense']);
    const plan = planDramaScript(script, 6, 'smart');
    assert.equal(dialogue(plan), script.split('A: ')[1]);
    assert.equal(plan.shots.length, 2);
    assert.deepEqual(plan.warnings, []);
  });

  it('defers freeform, non-dialogue and ambiguous mixed input to the director', () => {
    for (const script of ['', '远处的灯亮了。', '画面：天空\n音效：风声', '甲：出发！\n还有一句未标说话人。']) {
      assert.deepEqual(planDramaScript(script).shots, []);
    }
  });

  it('respects a shorter model duration cap (e.g. 5s tier cap) in smart scheduling', () => {
    const script = [
      '短发妹妹说：春晚播完了，咱们看会儿短剧啊，最近仙侠剧特别火！',
      '长发姐姐说：别提了，我入坑了好几部短剧都断更了，等更新太煎熬。',
      '男生说：是啊，看不到大结局可太难受了！',
      '短发妹妹说：那你们用番茄免费小说，好多热门短剧都是从这里改编的，想看大结局直接找原著就行！',
    ].join('\n');
    const capped = planDramaScript(script, 6, 'smart', 5);
    assert.deepEqual(capped.roles, ['短发妹妹', '长发姐姐', '男生']);
    assert.ok(capped.shots.length >= 4 && capped.shots.length <= 12);
    assert.ok(capped.shots.every(s => s.durationSec >= 4 && s.durationSec <= 5));
    assert.ok(dialogue(capped).includes('番茄免费小说'));
  });
});
