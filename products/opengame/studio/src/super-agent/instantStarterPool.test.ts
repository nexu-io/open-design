import { describe, expect, it } from 'vitest';
import { NON_ENGLISH_LOCALES } from '../i18n/manifest';
import { translate } from '../i18n/messages';
import { bundledGames } from '../motion/game/gameCatalog';
import { findStarterBundledGame } from '../motion/game/starterBundledGames';
import { designRoutes } from '../../../shared/design-project';
import {
  V2_AREAS,
  V2_ELEMENTS,
  V2_STUDIOS,
  V2_WORK_TYPES,
} from '../../../tracking/v2/enums.ts';
import {
  buildInstantStarterArtifact,
  buildInstantStarterChatSnapshot,
  formatInstantCustomizeOptionValue,
  isInstantStarterChat,
  resolveInstantStarterHandoff,
  resolveInstantStarterMatch,
  resolveInstantStarterTrackingMeta,
} from './instantStarterPool';
import {
  DEFAULT_RANDOM_INSPIRATION_IDS,
  DESIGN_SCENARIO_INSPIRATIONS,
  HOME_PLACEHOLDER_IDS,
  getDesignScenarioInspirations,
  getHomePlaceholderPrompts,
  getMotionPlaceholderPrompts,
  getStudioRandomInspirations,
} from './studioPromptStarters';
import { DESIGN_DECK_ITEMS, designModuleExamplePrompt } from './DesignModuleDeck';

describe('instantStarterPool', () => {
  it('resolves all 9 Creation Home placeholders across English and all non-English locales', () => {
    for (const locale of ['en', ...NON_ENGLISH_LOCALES]) {
      const tr = (key: string) => translate(locale, key);
      const prompts = getHomePlaceholderPrompts(locale, tr);
      expect(prompts).toHaveLength(9);
      for (const prompt of prompts) {
        const match = resolveInstantStarterMatch({
          text: prompt,
          studio: 'default',
          locale,
          translateFn: tr,
        });
        expect(match, `${locale} placeholder: ${prompt}`).not.toBeNull();
      }
    }
  });

  it('resolves all 10 Creation Home random inspirations and top studio inspirations to real templates or Layer-A text', () => {
    const bundledIds = new Set(bundledGames.map(game => game.id));

    for (const locale of ['en', 'zh-CN']) {
      const tr = (key: string) => translate(locale, key);
      const homeInspirations = getStudioRandomInspirations('default', locale, tr);
      expect(homeInspirations).toHaveLength(10);
      for (const prompt of homeInspirations) {
        const match = resolveInstantStarterMatch({ text: prompt, studio: 'default', locale, translateFn: tr });
        expect(match, `default random inspiration (${locale}): ${prompt}`).not.toBeNull();
        if (match?.deliverable.kind === 'game') {
          expect(bundledIds.has(match.deliverable.gameId)).toBe(true);
        }
      }

      // Game Studio top 5 map 1:1 to real bundled playable games
      const gameInspirations = getStudioRandomInspirations('game', locale, tr);
      for (let i = 0; i < 5; i += 1) {
        const match = resolveInstantStarterMatch({ text: gameInspirations[i], studio: 'game', locale, translateFn: tr });
        expect(match?.deliverable.kind).toBe('game');
        if (match?.deliverable.kind === 'game') {
          expect(bundledIds.has(match.deliverable.gameId)).toBe(true);
        }
      }

      // Motion Studio all 3 placeholders + top 8 inspirations resolve to local MP4 starters
      const motionPh = getMotionPlaceholderPrompts(tr);
      for (const prompt of motionPh) {
        const match = resolveInstantStarterMatch({ text: prompt, studio: 'motion', locale, translateFn: tr });
        expect(match?.deliverable.kind).toBe('motion');
      }
      const motionInspirations = getStudioRandomInspirations('motion', locale, tr);
      for (let i = 0; i < 8; i += 1) {
        const match = resolveInstantStarterMatch({ text: motionInspirations[i], studio: 'motion', locale, translateFn: tr });
        expect(match?.deliverable.kind).toBe('motion');
      }

      // Design Studio top 5 resolve to real bundled Design HTML templates
      const designInspirations = getStudioRandomInspirations('design', locale, tr);
      for (let i = 0; i < 5; i += 1) {
        const match = resolveInstantStarterMatch({ text: designInspirations[i], studio: 'design', locale, translateFn: tr });
        expect(match?.deliverable.kind).toBe('design');
      }
    }
  });

  it('never matches modified prompts or unsupported media-only studios', () => {
    const tr = (key: string) => translate('zh-CN', key);
    const homeFirst = getHomePlaceholderPrompts('zh-CN', tr)[0];
    expect(
      resolveInstantStarterMatch({
        text: `${homeFirst}（改成我的咖啡品牌）`,
        studio: 'default',
        locale: 'zh-CN',
        translateFn: tr,
      }),
    ).toBeNull();

    const imgFirst = getStudioRandomInspirations('image', 'zh-CN', tr)[0];
    expect(
      resolveInstantStarterMatch({
        text: imgFirst,
        studio: 'image',
        locale: 'zh-CN',
        translateFn: tr,
      }),
    ).toBeNull();
  });

  it('builds valid Layer-B artifact + ChoiceCard chat snapshots and Layer-A handoffs', () => {
    const tr = (key: string) => translate('zh-CN', key);
    const deckPrompt = getHomePlaceholderPrompts('zh-CN', tr)[0];
    const deckMatch = resolveInstantStarterMatch({ text: deckPrompt, studio: 'default', locale: 'zh-CN', translateFn: tr })!;
    const artifact = buildInstantStarterArtifact(deckMatch, true, 1000);
    expect(artifact?.kind).toBe('design-project');
    expect(artifact?.url).toBe(designRoutes.catalogTemplatePreview('deck-swiss-international', 'example.html'));

    const chat = buildInstantStarterChatSnapshot({
      promptText: deckPrompt,
      match: deckMatch,
      phase: 'ready',
      locale: 'zh-CN',
      isGuest: true,
      now: 1000,
      artifact,
    });
    expect(isInstantStarterChat(chat)).toBe(true);
    expect(chat.artifacts).toHaveLength(1);
    const assistantMsg = chat.messages.find(m => m.role === 'assistant');
    expect(assistantMsg?.choiceCard?.defaultActionLabel).toContain('登录');

    const handoff = resolveInstantStarterHandoff({
      match: deckMatch,
      isZh: true,
      choiceOptionId: 'customize_brand',
    });
    expect(handoff.modeId).toBe('design');
    expect(handoff.projectTemplate?.id).toBe('deck-swiss-international');

    // Layer A brainstorming starter
    const ideaPrompt = getHomePlaceholderPrompts('zh-CN', tr)[8];
    const ideaMatch = resolveInstantStarterMatch({ text: ideaPrompt, studio: 'default', locale: 'zh-CN', translateFn: tr })!;
    expect(ideaMatch.layer).toBe('A');
    const ideaHandoff = resolveInstantStarterHandoff({
      match: ideaMatch,
      isZh: true,
      choiceOptionId: 'idea_motion',
      variantIndex: 0,
    });
    expect(ideaHandoff.modeId).toBe('motion');
    expect(ideaHandoff.prompt.length).toBeGreaterThan(10);
  });

  it('maps every instant starter to canonical Tracking v2 enums with 1:1 ID alignment and zero raw text leakage', () => {
    const snakeRe = /^[a-z0-9]+(_[a-z0-9]+)*$/;
    const studios = new Set<string>(V2_STUDIOS);
    const workTypes = new Set<string>(V2_WORK_TYPES);
    const areas = new Set<string>(V2_AREAS);
    const elements = new Set<string>(V2_ELEMENTS);

    // Verify all v2 enum registrations used by the instant starter funnel exist in SSOT
    expect(areas.has('composer')).toBe(true);
    expect(areas.has('prompt_starters')).toBe(true);
    expect(areas.has('chat_action_card')).toBe(true);
    expect(elements.has('starter_prompt')).toBe(true);
    expect(elements.has('random_inspiration')).toBe(true);
    expect(elements.has('instant_starter_send')).toBe(true);
    expect(elements.has('instant_starter_preview')).toBe(true);
    expect(elements.has('instant_starter_customize')).toBe(true);

    const tr = (key: string) => translate('en', key);
    const homePrompts = getHomePlaceholderPrompts('en', tr);
    homePrompts.forEach((prompt, idx) => {
      const match = resolveInstantStarterMatch({ text: prompt, studio: 'default', locale: 'en', translateFn: tr })!;
      const meta = resolveInstantStarterTrackingMeta(match);
      expect(meta.starterId).toBe(HOME_PLACEHOLDER_IDS[idx]);
      expect(meta.starterId).toMatch(snakeRe);
      expect(studios.has(meta.studio)).toBe(true);
      expect(workTypes.has(meta.workType)).toBe(true);
      if (match.layer === 'B') {
        expect(meta.templateId).toBeTruthy();
      } else {
        expect(meta.templateId).toBeUndefined();
      }
      const customizeOpt = formatInstantCustomizeOptionValue(meta.starterId, 'customize_brand');
      expect(customizeOpt).toMatch(snakeRe);
      expect(customizeOpt.length).toBeLessThanOrEqual(128);
    });

    const homeInspirations = getStudioRandomInspirations('default', 'en', tr);
    homeInspirations.forEach((prompt, idx) => {
      const match = resolveInstantStarterMatch({ text: prompt, studio: 'default', locale: 'en', translateFn: tr })!;
      const meta = resolveInstantStarterTrackingMeta(match);
      expect(meta.starterId).toBe(DEFAULT_RANDOM_INSPIRATION_IDS[idx]);
      expect(meta.starterId).toMatch(snakeRe);
      expect(studios.has(meta.studio)).toBe(true);
      expect(workTypes.has(meta.workType)).toBe(true);
    });

    // Ensure unsafe raw user text never passes through formatInstantCustomizeOptionValue
    expect(formatInstantCustomizeOptionValue('home_x_pitch_deck', 'custom_followup')).toBe('home_x_pitch_deck_custom_followup');
    expect(formatInstantCustomizeOptionValue('home_x_pitch_deck', 'Replace with my coffee brand!')).toBe('home_x_pitch_deck_default');
  });

  it('preserves user locale in outbound handoff prompts for non-EN/ZH locales such as ja and fr', () => {
    for (const [locale, expectedSnippet, expectedFocus] of [
      ['ja', 'ピッチデッキテンプレート', 'ビジュアルスタイルと配色パレット'],
      ['fr', 'pitch deck Demo Day', 'palette de couleurs'],
    ] as const) {
      const tr = (key: string) => translate(locale, key);
      const homePrompts = getHomePlaceholderPrompts(locale, tr);
      const match = resolveInstantStarterMatch({ text: homePrompts[0]!, studio: 'default', locale, translateFn: tr })!;
      const handoff = resolveInstantStarterHandoff({
        match,
        isZh: false,
        translateFn: tr,
        choiceOptionId: 'customize_style',
      });
      expect(handoff.prompt).toContain(expectedSnippet);
      expect(handoff.prompt).toContain(expectedFocus);
      expect(handoff.prompt).not.toContain('Customize this Demo Day pitch deck template');
    }
  });

  it('preserves selected Layer-A option with follow-up note and leaves unselected free-form notes uncommitted', () => {
    const tr = (key: string) => translate('en', key);
    const ideaPrompt = getStudioRandomInspirations('default', 'en', tr)[0]!;
    const ideaMatch = resolveInstantStarterMatch({ text: ideaPrompt, studio: 'default', locale: 'en', translateFn: tr })!;

    const withChosenGame = resolveInstantStarterHandoff({
      match: ideaMatch,
      isZh: false,
      translateFn: tr,
      choiceOptionId: 'idea_game',
      customFollowUpText: 'Use cats',
      variantIndex: 0,
    });
    expect(withChosenGame.modeId).toBe('game');
    expect(withChosenGame.prompt).toContain('Use cats');
    expect(withChosenGame.prompt).not.toContain('pitch deck');

    const freeFormUnselected = resolveInstantStarterHandoff({
      match: ideaMatch,
      isZh: false,
      translateFn: tr,
      customFollowUpText: 'Make the second one',
      variantIndex: 0,
    });
    expect(freeFormUnselected.modeId).toBeUndefined();
    expect(freeFormUnselected.prompt).toBe('Make the second one');
    expect(freeFormUnselected.supportsChoiceCard).toBe(true);
    expect(freeFormUnselected.contextInstructions).toContain('1.');
    expect(freeFormUnselected.contextInstructions).toContain('2.');
    expect(freeFormUnselected.contextInstructions).toContain('3.');
    expect(freeFormUnselected.contextInstructions).toContain('Create a 12s product highlight motion film');
  });

  it('resolves all 5 instant-preview bundled game templates via findStarterBundledGame', () => {
    for (const id of ['gold-miner', 'archero-bow-legend', 'rogue-horde-vanguard', 'classic-hit-brick', 'kitty-fishing-bay']) {
      const card = findStarterBundledGame(id);
      expect(card, id).toBeDefined();
      expect(card?.id).toBe(id);
      expect(card?.multiplayer).toBeFalsy();
    }
  });

  it('resolves every Design Studio UI module example and scenario inspiration across all locales', () => {
    const studios = new Set<string>(V2_STUDIOS);
    const workTypes = new Set<string>(V2_WORK_TYPES);
    const snakeRe = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

    for (const locale of ['en', ...NON_ENGLISH_LOCALES]) {
      const tr = (key: string) => translate(locale, key);

      for (const item of DESIGN_DECK_ITEMS) {
        const raw = designModuleExamplePrompt(
          item.id === 'image' ? 'image' : undefined,
          item.id === 'image' ? 'prototype' : item.id,
        );
        const prompt = tr(raw);
        const match = resolveInstantStarterMatch({ text: prompt, studio: 'design', locale, translateFn: tr });
        expect(match, `module ${item.id} (${locale}): ${prompt}`).not.toBeNull();
        expect(match?.deliverable.kind).toBe('design');
        const meta = resolveInstantStarterTrackingMeta(match!);
        expect(meta.starterId).toBe(`design_${item.id.replace(/-/g, '_')}`);
        expect(meta.starterId).toMatch(snakeRe);
        expect(studios.has(meta.studio)).toBe(true);
        expect(workTypes.has(meta.workType)).toBe(true);
        expect(meta.templateId).toBeTruthy();
      }

      for (const scenarioKey of Object.keys(DESIGN_SCENARIO_INSPIRATIONS)) {
        const prompts = getDesignScenarioInspirations(scenarioKey, locale, tr);
        expect(prompts.length, `scenario ${scenarioKey}`).toBeGreaterThan(0);
        for (const prompt of prompts) {
          const match = resolveInstantStarterMatch({ text: prompt, studio: 'design', locale, translateFn: tr });
          expect(match, `scenario ${scenarioKey} (${locale}): ${prompt}`).not.toBeNull();
          expect(match?.deliverable.kind).toBe('design');
          const meta = resolveInstantStarterTrackingMeta(match!);
          expect(meta.starterId).toMatch(snakeRe);
          expect(studios.has(meta.studio)).toBe(true);
          expect(workTypes.has(meta.workType)).toBe(true);
          expect(meta.templateId).toBeTruthy();
        }
      }
    }
  });
});
