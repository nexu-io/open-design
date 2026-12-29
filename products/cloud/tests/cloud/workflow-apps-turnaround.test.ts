import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileDramaAdVideoPrompt } from '../../src/services/workflow-app-drama-director.ts';
import type { WorkflowAppDramaPlan } from '../../shared/workflow-apps.ts';
import {
  buildDramaAdTurnaroundPrompt,
  DEFAULT_DRAMA_AD_CONFIG,
} from '../../src/services/workflow-app-runner-helpers.ts';

function makePlan(overrides: Partial<WorkflowAppDramaPlan> = {}): WorkflowAppDramaPlan {
  return {
    title: 'Street interview',
    visualStyle: '9:16 vertical Documentary photography',
    characters: [
      { name: '主持人', appearance: '短发', wardrobe: '棕色西装' },
      { name: '路人', appearance: '卷发', wardrobe: '蓝色外套' },
    ],
    beats: [],
    srt: '',
    ...overrides,
  };
}

describe('drama ad turnaround references', () => {
  it('keeps the structured cast and separate object views alongside the planner and reroll notes', () => {
    const prompt = buildDramaAdTurnaroundPrompt({
      config: DEFAULT_DRAMA_AD_CONFIG,
      plan: makePlan({
        turnaroundPrompt: '自然的表情，平视站姿。',
        productProp: '红白喇叭',
        continuityNote: '两人站在路口。道具：红白喇叭；黑色智能手机。主持人语速较快。',
      }),
      adaptationNote: '自然妆容',
      feedback: '皮鞋改成白色',
    });
    assert.match(prompt, /自然的表情/);
    assert.match(prompt, /主持人.*短发.*棕色西装/);
    assert.match(prompt, /路人.*卷发.*蓝色外套/);
    assert.match(prompt, /full-body front, strict 90-degree side and back/);
    assert.match(prompt, /Below the cast[\s\S]*红白喇叭.*黑色智能手机/);
    assert.equal(prompt.match(/红白喇叭/g)?.length, 1);
    assert.doesNotMatch(prompt, /路口|语速/);
    assert.match(prompt, /自然妆容[\s\S]*皮鞋改成白色/);
    assert.match(prompt, /landscape 3:2/);
    assert.match(prompt, /no speech bubbles.*no watermarks/i);
  });

  it('includes props from a later shot without copying dialogue or camera instructions', () => {
    const prompt = buildDramaAdTurnaroundPrompt({
      config: DEFAULT_DRAMA_AD_CONFIG,
      plan: makePlan({
        beats: [{
          index: 1,
          durationSec: 4,
          camera: 'Cut to a close-up.',
          action: 'She opens the case. Props: silver compass.',
          dialogue: 'Remember the map?',
          visualPrompt: 'Pan away.',
        }],
      }),
    });
    assert.match(prompt, /silver compass/);
    assert.doesNotMatch(prompt, /map|close-up|opens the case|Pan away/);
  });

  it('preserves the physical product and front of its pack for a cast-free reference', () => {
    const prompt = buildDramaAdTurnaroundPrompt({
      config: DEFAULT_DRAMA_AD_CONFIG,
      plan: makePlan({
        turnaroundPrompt: 'Ceramic tray with tea leaves',
        characters: [],
        productProp: 'Green tea leaves and their blue tin',
      }),
    });
    assert.match(prompt, /Ceramic tray/);
    assert.match(prompt, /front of the pack beside the actual item/);
    assert.match(prompt, /blue tin/);
    assert.doesNotMatch(prompt, /full-body|Below the cast/);
  });

  it('uses the uploaded photo for product details even without a planner-supplied prop', () => {
    const plan = makePlan();
    const config = DEFAULT_DRAMA_AD_CONFIG;
    const shot = { visualPrompt: '特写，展示商品。', dialogue: '欢迎试用。', durationSec: 3 };
    assert.match(buildDramaAdTurnaroundPrompt({ config, plan, hasProductReference: true }), /authoritative product reference/);
    assert.doesNotMatch(buildDramaAdTurnaroundPrompt({ config, plan }), /uploaded photo/);
    const solo = buildDramaAdTurnaroundPrompt({ config, plan: makePlan({ characters: [] }), hasProductReference: true });
    assert.match(solo, /without people.*original printing/s);
    assert.doesNotMatch(solo, /below the cast|no Chinese or English text labels|strictly no text|character design/);
    assert.match(compileDramaAdVideoPrompt({ plan, shot, hasProductReference: true }), /图1.*图2是商品原图/);
    assert.doesNotMatch(compileDramaAdVideoPrompt({ plan, shot }), /图2是商品原图/);
    const english = { visualPrompt: 'Close-up of product.', dialogue: 'Try this.', durationSec: 4 };
    assert.match(compileDramaAdVideoPrompt({ plan, shot: english, hasProductReference: true }), /Image 2 is authoritative/);
  });

  it('does not invent goods for services without visible props', () => {
    const prompt = buildDramaAdTurnaroundPrompt({
      config: DEFAULT_DRAMA_AD_CONFIG,
      plan: makePlan({ productProp: 'None', continuityNote: 'Voiceover mentions a phone. Props: None.' }),
    });
    assert.match(prompt, /Documentary photography/);
    assert.doesNotMatch(prompt, /still life|packaging|phone|None|9:16/);
  });
});
