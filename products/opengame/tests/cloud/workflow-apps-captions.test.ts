import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { timedCaptionCues } from '../../src/services/workflow-app-captions.ts';
import { buildSrtFromBeats } from '../../src/services/workflow-app-runner-helpers.ts';

describe('Portrait dialogue captions', () => {
  it('fits long continuous speech into short cues while keeping the complete source text and time window', () => {
    const text = '周末准备去海边旅行，我们要带上相机和水壶，记得出发以前再检查一遍行李哦。';
    const cues = timedCaptionCues(text, 0.1, 9, []);
    assert.equal(cues.map(cue => cue.phrase).join(''), text);
    assert.ok(cues.length >= 4);
    assert.equal(cues[0].start, 0.1);
    assert.equal(cues.at(-1)?.end, 9);
    for (const [i, cue] of cues.entries()) {
      assert.ok(cue.phrase.length <= 11);
      assert.doesNotMatch(cue.phrase, /^[，。！？]/u);
      assert.ok(cue.end - cue.start >= 1);
      if (i > 0) assert.equal(cue.start, cues[i - 1].end);
    }
  });

  it('keeps protected keywords, decimal amounts, currencies and English words intact where they fit', () => {
    for (const [text, brand, price] of [
      ['今天想去西边的银月书屋选书，热门小说只要39块9，先到先得。', '银月书屋', '39块9'],
      ['Grab a new Sun Cafe mug today for $19.99 with your order.', 'Sun Cafe', '$19.99'],
      ['选购花园茶社的新茶，限时优惠29.90元。', '花园茶社', '29.90元'],
    ]) {
      const phrases = timedCaptionCues(text, 0.1, 9, [brand]).flatMap(cue => cue.phrase.split('\n'));
      assert.equal(phrases.join('').replace(/\s+/g, ''), text.replace(/\s+/g, ''));
      assert.ok(phrases.some(phrase => phrase.includes(brand)));
      assert.ok(phrases.some(phrase => phrase.includes(price)));
      if (text.startsWith('Grab')) assert.equal(phrases.join(' '), text);
    }
  });

  it('pairs short rows without changing speaker transitions, resetting cue numbers or filling silent shots', () => {
    const beat = { camera: 'Close up', action: 'Smile', dialogue: '', visualPrompt: 'Smile', durationSec: 4 };
    const srt = buildSrtFromBeats([
      { ...beat, index: 1, lines: [] },
      { ...beat, index: 2, lines: [
        { speaker: 'A', startSec: 0.1, text: '明天是个晴天，我们去公园吧。' },
        { speaker: 'B', startSec: 2, text: '好呀！' },
      ] },
    ]);
    assert.match(srt, /^1\n00:00:04,100 --> 00:00:06,000\n明天是个晴天，\n我们去公园吧。/);
    assert.match(srt, /\n\n2\n00:00:06,000 --> 00:00:08,000\n好呀！\n$/);
    assert.doesNotMatch(srt, /Smile|A:|B:/);
  });

  it('wraps oversized tokens without breaking grapheme clusters or dropping punctuation', () => {
    const text = '👩🏽‍💻'.repeat(25);
    const cues = timedCaptionCues(text, 0, 7, []);
    assert.equal(cues.map(cue => cue.phrase).join(''), text);
    for (const cue of cues) assert.match(cue.phrase, /^(?:👩🏽‍💻){1,11}$/u);
  });
});
