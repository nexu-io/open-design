import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mapPrismPublicationToTemplates,
  resolveTemplateLocalization,
  type PrismTemplatePublicationDoc,
} from './prism-templates.ts';
import { getLocalizedInteractiveTemplates } from './interactive-templates.ts';
import { getMaterialPresetPromptSnippet, OFFICIAL_MATERIAL_PRESETS } from './material-presets.ts';
import { BUILTIN_WORKFLOW_TEMPLATES } from './builtin-workflow-templates.ts';
import { reconcileSpeechVoiceForCatalog, speechVoices } from './speech-voices.ts';

test('resolveTemplateLocalization maps all 11 UI locales onto Prism keys and never leaks zh-CN to non-zh locales (OPEND-8765)', () => {
  const pub: PrismTemplatePublicationDoc = {
    resourceId: 'res-1',
    environment: 'prod',
    channel: 'default',
    publicationId: 'pub-1',
    defaultLocale: 'zh-CN',
    content: {
      'zh-CN': {
        pageId: 'templates.opentv',
        templates: [{
          id: 'tpl-hero',
          name: '霸王别姬',
          summary: '中文简介',
          badge: '完整画布',
          tags: ['短剧'],
          category: 'short-drama',
          aspectRatio: '9:16',
        }],
      },
      en: {
        pageId: 'templates.opentv',
        templates: [{
          id: 'tpl-hero',
          name: 'Farewell My Concubine',
          summary: 'English summary',
          badge: 'Full Canvas',
          tags: ['Short Drama'],
          category: 'short-drama',
          aspectRatio: '9:16',
        }],
      },
      de: {
        pageId: 'templates.opentv',
        templates: [{
          id: 'tpl-hero',
          name: 'Lebwohl, meine Konkubine',
          summary: 'Deutsche Zusammenfassung',
          badge: 'Vollständige Leinwand',
          tags: ['Kurzdrama'],
          category: 'short-drama',
          aspectRatio: '9:16',
        }],
      },
      'pt-br': {
        pageId: 'templates.opentv',
        templates: [{
          id: 'tpl-hero',
          name: 'Adeus, Minha Concubina',
          summary: 'Resumo em português',
          badge: 'Tela Completa',
          tags: ['Drama curto'],
          category: 'short-drama',
          aspectRatio: '9:16',
        }],
      },
      ja: {
        pageId: 'templates.opentv',
        templates: [{
          id: 'tpl-hero',
          name: 'さらば、わが愛',
          summary: '日本語の概要',
          badge: 'フルキャンバス',
          tags: ['ショートドラマ'],
          category: 'short-drama',
          aspectRatio: '9:16',
        }],
      },
    },
  };

  const [tpl] = mapPrismPublicationToTemplates(pub, 'zh-CN');
  assert.ok(tpl?.i18n);
  // English UI (`en-US` or `en`) must match Prism's `en` key instead of falling back to Chinese `tpl.name`.
  assert.equal(resolveTemplateLocalization(tpl.i18n, 'en-US')?.name, 'Farewell My Concubine');
  assert.equal(resolveTemplateLocalization(tpl.i18n, 'en')?.tags?.[0], 'Short Drama');
  // German (`de-DE` / `de`) matches `de`.
  assert.equal(resolveTemplateLocalization(tpl.i18n, 'de-DE')?.name, 'Lebwohl, meine Konkubine');
  // Brazilian Portuguese (`pt-BR`) matches case-insensitively to Prism's `pt-br`.
  assert.equal(resolveTemplateLocalization(tpl.i18n, 'pt-BR')?.name, 'Adeus, Minha Concubina');
  // Japanese (`ja-JP`) matches `ja`.
  assert.equal(resolveTemplateLocalization(tpl.i18n, 'ja-JP')?.name, 'さらば、わが愛');
  // Missing non-Chinese locale (`fr-FR`) falls back to English, never Chinese.
  assert.equal(resolveTemplateLocalization(tpl.i18n, 'fr-FR')?.name, 'Farewell My Concubine');
  // Chinese (`zh-CN`) matches `zh-CN`.
  assert.equal(resolveTemplateLocalization(tpl.i18n, 'zh-CN')?.name, '霸王别姬');
});

test('OPEND-8765: interactive templates & categories localize cleanly to English with zero CJK bleed', () => {
  const enTemplates = getLocalizedInteractiveTemplates('en-US');
  assert.equal(enTemplates.length, 7);
  const cjk = /[\u4e00-\u9fff]/;
  for (const item of enTemplates) {
    assert.equal(cjk.test(item.title), false, `title leaked CJK: ${item.title}`);
    assert.equal(cjk.test(item.description), false, `description leaked CJK: ${item.description}`);
    assert.equal(cjk.test(item.category ?? ''), false, `category leaked CJK: ${item.category}`);
    for (const tag of item.tags) {
      assert.equal(cjk.test(tag), false, `tag leaked CJK: ${tag}`);
    }
  }
  const zhTemplates = getLocalizedInteractiveTemplates('zh-CN');
  assert.equal(zhTemplates.find(t => t.id === 'midnight-station')?.title, '午夜末班车');
});

test('OPEND-8859: material presets return Chinese prompts in zh-CN locale and English prompts in en-US locale', () => {
  const linYe = OFFICIAL_MATERIAL_PRESETS.find(p => p.id === 'char-linye-detective')!;
  assert.ok(linYe);
  assert.match(getMaterialPresetPromptSnippet(linYe, 'zh-CN'), /[\u4e00-\u9fff]/);
  assert.doesNotMatch(getMaterialPresetPromptSnippet(linYe, 'en-US'), /[\u4e00-\u9fff]/);
  for (const preset of OFFICIAL_MATERIAL_PRESETS) {
    assert.match(
      getMaterialPresetPromptSnippet(preset, 'zh-CN'),
      /[\u4e00-\u9fff]/,
      `Official preset ${preset.id} missing Chinese promptSnippetZh`,
    );
  }
});

test('OPEND-8875: built-in short-drama & comic-changan workflow templates expose story keywords and cloud-compatible models/voices', () => {
  const shortDrama = BUILTIN_WORKFLOW_TEMPLATES.find(t => t.id === 'tpl-short-drama-9x16')!;
  const changan = BUILTIN_WORKFLOW_TEMPLATES.find(t => t.id === 'tpl-comic-changan-16x9')!;
  assert.ok(shortDrama && changan);
  assert.ok(shortDrama.name.includes('霓虹雨夜') && shortDrama.tags.includes('霓虹雨夜'));
  assert.ok(changan.name.includes('赛博长安') && changan.tags.includes('赛博长安'));
  for (const tpl of BUILTIN_WORKFLOW_TEMPLATES) {
    assert.doesNotMatch(tpl.name, /\bH3\b|MiniMax H3/i, `${tpl.id} name must not expose legacy MiniMax H3`);
    assert.doesNotMatch(tpl.description, /\bH3\b|MiniMax H3/i, `${tpl.id} description must not expose legacy MiniMax H3`);
    for (const node of tpl.nodes) {
      const model = String((node.data as Record<string, unknown>)?.model ?? '');
      assert.equal(model.includes('minimax/h3'), false, `${tpl.id}/${node.id} must not default to unavailable MiniMax H3`);
      assert.equal(model.includes('gemini-2.5-flash-tts'), false, `${tpl.id}/${node.id} must not default to English Gemini TTS`);
    }
  }
  for (const tpl of [shortDrama, changan]) {
    const tts = tpl.nodes.find(n => n.type === 'audio');
    const ttsData = (tts?.data as Record<string, unknown>) ?? {};
    assert.equal(ttsData.model, 'byteplus-tts-2');
    const validVoices = speechVoices('byteplus-tts-2').map(v => v.value);
    assert.ok(
      validVoices.includes(String(ttsData.voiceId ?? '')),
      `${tpl.id} voiceId "${String(ttsData.voiceId)}" must be a valid live BytePlus voice`,
    );
    assert.ok(
      validVoices.includes(String(ttsData.speakerVoice ?? '')),
      `${tpl.id} speakerVoice "${String(ttsData.speakerVoice)}" must be a valid live BytePlus voice`,
    );
  }
});

test('OPEND-8875: reconcileSpeechVoiceForCatalog dynamically maps stale, cross-provider, and semantic voices while preserving language and gender', () => {
  const liveBytePlus = [
    'zh_female_vv_uranus_bigtts',
    'zh_male_m191_uranus_bigtts',
    'zh_female_xiaohe_uranus_bigtts',
    'en_female_stokie_uranus_bigtts',
    'en_male_tim_uranus_bigtts',
  ];
  const liveElevenLabs = [
    '21m00Tcm4TlvDq8ikWAM', // Rachel (female)
    'JBFqnCBsd6RMkjVDRZzb', // George (male)
  ];

  // Exact match passes through untouched
  assert.equal(reconcileSpeechVoiceForCatalog('zh_female_xiaohe_uranus_bigtts', liveBytePlus), 'zh_female_xiaohe_uranus_bigtts');
  // Stale/renamed Chinese male voice preserves zh + male instead of falling back to voices[0] (zh_female)
  assert.equal(reconcileSpeechVoiceForCatalog('zh_male_retired_uranus_bigtts', liveBytePlus), 'zh_male_m191_uranus_bigtts');
  // Cross-provider Gemini male preset ("Puck") maps to a male voice on both BytePlus and ElevenLabs
  assert.equal(reconcileSpeechVoiceForCatalog('Puck', liveBytePlus), 'zh_male_m191_uranus_bigtts');
  assert.equal(reconcileSpeechVoiceForCatalog('Puck', liveElevenLabs), 'JBFqnCBsd6RMkjVDRZzb');
  // Semantic male aliases must NOT false-match "zh_female_*" via substring "male" inside "female"
  assert.equal(reconcileSpeechVoiceForCatalog('male_deep', liveBytePlus), 'zh_male_m191_uranus_bigtts');
  assert.equal(reconcileSpeechVoiceForCatalog('narrator_elder', liveBytePlus), 'zh_male_m191_uranus_bigtts');
  assert.equal(reconcileSpeechVoiceForCatalog('male_en', liveBytePlus), 'en_male_tim_uranus_bigtts');
  assert.equal(reconcileSpeechVoiceForCatalog('female_en', liveBytePlus), 'en_female_stokie_uranus_bigtts');

  // OPEND-9236: language strictly outranks gender so a retired Chinese male voice falls back to a Chinese voice
  // rather than an English male voice when no zh_male exists in catalog.
  const noZhMaleCatalog = ['en_male_tim_uranus_bigtts', 'zh_female_vv_uranus_bigtts'];
  assert.equal(
    reconcileSpeechVoiceForCatalog('zh_male_retired_uranus_bigtts', noZhMaleCatalog, 'en_male_tim_uranus_bigtts'),
    'zh_female_vv_uranus_bigtts',
  );
  // Empty requested voice with preferredLanguage='zh' picks a Chinese voice ahead of an English defaultVoice.
  assert.equal(
    reconcileSpeechVoiceForCatalog('', noZhMaleCatalog, 'en_male_tim_uranus_bigtts', 'zh'),
    'zh_female_vv_uranus_bigtts',
  );
  // Semantic aliases must honor preferredLanguage='zh' rather than falling through to an English male voice.
  assert.equal(
    reconcileSpeechVoiceForCatalog('narrator_elder', noZhMaleCatalog, 'en_male_tim_uranus_bigtts', 'zh'),
    'zh_female_vv_uranus_bigtts',
  );
  assert.equal(
    reconcileSpeechVoiceForCatalog('narrator_elder', ['en_male_story_uranus_bigtts', 'zh_male_m191_uranus_bigtts'], undefined, 'zh'),
    'zh_male_m191_uranus_bigtts',
  );
  // Multilingual untagged catalogs (e.g. ElevenLabs) still match semantic gender hints when preferredLanguage='zh'.
  assert.equal(
    reconcileSpeechVoiceForCatalog('narrator_elder', liveElevenLabs, undefined, 'zh'),
    'JBFqnCBsd6RMkjVDRZzb',
  );
  // Explicit English semantic aliases retain English selection even when preferredLanguage='zh'.
  assert.equal(
    reconcileSpeechVoiceForCatalog('narrator_en', ['zh_male_m191_uranus_bigtts', 'en_female_stokie_uranus_bigtts'], undefined, 'zh'),
    'en_female_stokie_uranus_bigtts',
  );
});
