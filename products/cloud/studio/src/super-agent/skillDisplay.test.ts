import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSuperAgentHandoff } from '../../../shared/capability-hub';
import { scenarioDefinitions } from '../../../shared/scenarios';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { motionSkills } from '../motion/skillCatalog';
import { resourceImagePreviewUrl } from './ResourcePickerDialog';
import { curatedSkillCoverUrl } from './skillCoverArt';
import {
  LOW_PRIORITY_IDS,
  availableStudiosForScene,
  classifySkill,
  hiddenLibrarySkillIds,
  skillDisplay,
  skillScenes,
  skillsForScene,
  visibleLibrarySkills,
} from './skillDisplay';
import { DEFAULT_SKILL_HINT, skillHint } from './skillHint';

function att(id: string, kind: SuperAgentResourceAttachment['kind'] = 'design-skill', tags?: string[]): SuperAgentResourceAttachment {
  return { id, title: id, kind, ...(tags ? { tags } : {}) };
}

describe('skillDisplay 2-level scene x studio taxonomy and dedup', () => {
  const samplePool: SuperAgentResourceAttachment[] = [
    att('viral-video-remix'),
    att('ecommerce-listing-kit'),
    att('product-ad-ugc-video'),
    att('script-to-cinema-storyboard'),
    att('playable-game-builder'),
    att('remove-ai-slop-realism'),
    att('frontend-design'),
    att('brandkit'),
    att('higgsfield-faceless-video', 'skill', ['Motion']),
    att('higgsfield-product-photoshoot', 'skill', ['Motion']),
    att('openmotion-sale-promo', 'skill', ['Motion']),
    // Duplicates & low-quality stubs that must be filtered out
    att('ola', 'skill', ['Motion']),
    att('gsap-core'),
    att('card-twitter'),
    att('impeccable-design-polish'),
    att('ecommerce-image-workflow'),
  ];

  it('preserves all existing skills without hiding them, ranking high-data flagships first and low-priority stubs last', () => {
    expect(hiddenLibrarySkillIds.size).toBe(0);
    const visibleIds = visibleLibrarySkills(samplePool).map(item => item.id);
    for (const tailId of ['ola', 'gsap-core', 'card-twitter', 'impeccable-design-polish', 'ecommerce-image-workflow']) {
      expect(LOW_PRIORITY_IDS.has(tailId)).toBe(true);
      expect(visibleIds).toContain(tailId);
    }
    expect(visibleIds[0]).toBe('viral-video-remix');
    // Every flagship/high-data skill ranks strictly ahead of low-priority tail skills
    const firstTailIdx = Math.min(...['ola', 'gsap-core', 'card-twitter', 'impeccable-design-polish', 'ecommerce-image-workflow'].map(id => visibleIds.indexOf(id)));
    for (const frontId of ['viral-video-remix', 'ecommerce-listing-kit', 'product-ad-ugc-video', 'higgsfield-faceless-video', 'higgsfield-product-photoshoot', 'brandkit']) {
      expect(visibleIds.indexOf(frontId)).toBeLessThan(firstTailIdx);
    }
    // Newly added competitor-validated skills rank strictly ahead of older Motion & Design skills
    expect(visibleIds.indexOf('product-ad-ugc-video')).toBeLessThan(visibleIds.indexOf('higgsfield-faceless-video'));
    expect(visibleIds.indexOf('remove-ai-slop-realism')).toBeLessThan(visibleIds.indexOf('frontend-design'));
  });

  it('separates pure business scenes (L1) cleanly from studios (L2) and returns only populated studios', () => {
    const ecomIndex = skillScenes.findIndex(scene => scene.key === 'ecommerce');
    expect(ecomIndex).toBeGreaterThan(0);

    const ecomStudios = availableStudiosForScene(samplePool, ecomIndex).map(studio => studio.key);
    expect(ecomStudios).toEqual(['image', 'video', 'code-motion']);

    const ecomImages = skillsForScene(samplePool, ecomIndex, 'image').map(item => item.id);
    expect(ecomImages).toContain('ecommerce-listing-kit');
    expect(ecomImages).toContain('higgsfield-product-photoshoot');
    expect(ecomImages).not.toContain('openmotion-sale-promo');

    const ecomVideos = skillsForScene(samplePool, ecomIndex, 'video').map(item => item.id);
    expect(ecomVideos).toContain('product-ad-ugc-video');
    expect(ecomVideos).toContain('higgsfield-product-photoshoot');

    const ecomMotion = skillsForScene(samplePool, ecomIndex, 'code-motion').map(item => item.id);
    expect(ecomMotion).toEqual(['openmotion-sale-promo']);

    const contentIndex = skillScenes.findIndex(scene => scene.key === 'content');
    const dramaSkills = skillsForScene(samplePool, contentIndex, 'short-drama').map(item => item.id);
    expect(dramaSkills).toEqual(['script-to-cinema-storyboard']);

    const gamesIndex = skillScenes.findIndex(scene => scene.key === 'games');
    const gameSkills = skillsForScene(samplePool, gamesIndex, 'game').map(item => item.id);
    expect(gameSkills).toEqual(['playable-game-builder']);
  });

  it('localizes both design-skill and competitor Motion titles in Chinese without repeating title prefix or clobbering workflows', () => {
    const remix = skillDisplay(att('viral-video-remix'), 'zh-CN');
    expect(remix.title).toBe('爆款视频复刻');
    expect(remix.subtitle?.startsWith('爆款视频复刻')).toBe(false);
    expect(skillDisplay(att('playable-game-builder'), 'zh-CN').title).toBe('一键做可玩小游戏');
    expect(skillDisplay(att('higgsfield-faceless-video', 'skill', ['Motion']), 'zh-CN').title).toBe('无人出镜科普');
    const wf: SuperAgentResourceAttachment = {
      id: 'black-friday',
      kind: 'workflow',
      title: 'E-commerce Promo Kit',
      subtitle: 'Turn product photos into a complete campaign set',
      tags: ['ecommerce'],
    };
    expect(skillDisplay(wf, 'zh-CN')).toEqual(wf);
    expect(skillHint('viral-video-remix')).toContain('reference video');
    expect(skillHint('playable-game-builder')).toContain('playable game');
  });

  it('never hides workflows that collide with blacklisted skill IDs and routes built-in workflows into matching scenes', () => {
    const collidingWorkflow: SuperAgentResourceAttachment = {
      id: 'motion',
      kind: 'workflow',
      title: 'Custom Motion Workflow',
      subtitle: 'Workspace custom workflow',
    };
    const blacklistedSkill = att('motion', 'skill', ['Motion']);
    const blackFriday: SuperAgentResourceAttachment = {
      id: 'black-friday',
      kind: 'workflow',
      title: 'E-commerce Promo Kit',
      subtitle: 'Campaign kit',
      tags: ['ecommerce'],
    };
    const geminiNeon: SuperAgentResourceAttachment = {
      id: 'gemini-4-neon',
      kind: 'workflow',
      title: 'Interactive Code Animation',
      subtitle: 'Live HTML/Canvas animation, cover stills, companion video, and posts',
      tags: ['topic'],
    };
    const customBrandkitWf: SuperAgentResourceAttachment = {
      id: 'brandkit',
      kind: 'workflow',
      title: 'Customer onboarding',
      subtitle: 'Custom steps',
    };
    const visible = visibleLibrarySkills([collidingWorkflow, blacklistedSkill, blackFriday]);
    expect(visible.map(item => `${item.kind}:${item.id}`)).toEqual(['workflow:motion', 'workflow:black-friday', 'skill:motion']);
    expect(skillsForScene([collidingWorkflow, blacklistedSkill], -4).map(item => item.id)).toEqual(['motion']);

    const ecomIndex = skillScenes.findIndex(scene => scene.key === 'ecommerce');
    expect(skillsForScene([blackFriday], ecomIndex).map(item => item.id)).toEqual(['black-friday']);
    expect(classifySkill(geminiNeon).studio).toBe('code-motion');
    expect(skillDisplay(customBrandkitWf, 'zh-CN')).toEqual(customBrandkitWf);
    expect(classifySkill(customBrandkitWf).studio).toBe('design');
  });

  it('guards prototype keys and routes non-web catalog skills to their true deliverable mode', () => {
    expect(curatedSkillCoverUrl('constructor', 'design-skill')).toBeNull();
    expect(curatedSkillCoverUrl('constructor', 'workflow')).toBeNull();
    expect(curatedSkillCoverUrl('toString', 'design-skill')).toBeNull();
    expect(skillHint('constructor')).toBe(DEFAULT_SKILL_HINT);
    expect(skillHint('toString')).toBe(DEFAULT_SKILL_HINT);

    const dubbing = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'video-dubbing-lipsync', title: 'Multilingual Video Dubbing & Lipsync' },
      { locale: 'zh-CN' },
    );
    expect(dubbing.mode).toBe('media');
    expect(dubbing.designModule).toBeUndefined();
    expect(dubbing.prompt).not.toContain('交互页面');
    expect(dubbing.hiddenInstructions).toContain('studio="design", id="video-dubbing-lipsync"');
    expect(dubbing.hiddenInstructions).not.toContain('opendesign_project_write(action="create", studio="design"');

    const game = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'playable-game-builder', title: 'Playable Game Builder' },
      { locale: 'zh-CN' },
    );
    expect(game.mode).toBe('game');
    expect(game.designModule).toBeUndefined();

    const listing = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'ecommerce-listing-kit', title: 'E-Commerce Listing & A+ Kit' },
      { locale: 'zh-CN' },
    );
    expect(listing.mode).toBe('image');

    const web = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'frontend-design', title: 'Frontend Design' },
      { locale: 'zh-CN' },
    );
    expect(web.mode).toBe('design');
    expect(web.designModule).toBe('prototype');

    const reversePrompt = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'video-image-reverse-prompt', title: 'Video & Image Reverse Prompt' },
      { locale: 'zh-CN' },
    );
    expect(reversePrompt.mode).toBeUndefined();
    expect(reversePrompt.designModule).toBeUndefined();
    expect(reversePrompt.prompt).not.toContain('视频内容');
    expect(reversePrompt.hiddenInstructions).not.toContain('opendesign_capability_run');

    const scriptDoctor = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'short-drama-hook-script-doctor', title: 'Short Drama Hook & Script Doctor' },
      { locale: 'zh-CN' },
    );
    expect(scriptDoctor.mode).toBeUndefined();
    expect(scriptDoctor.hiddenInstructions).not.toContain('opendesign_capability_run');

    const brandPkg = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'brand-packaging-system', title: 'Brand Identity & Packaging System', scenario: 'poster' },
      { locale: 'zh-CN' },
    );
    expect(brandPkg.mode).toBe('design');
    expect(brandPkg.designModule).toBe('poster');
    expect(brandPkg.prompt).not.toContain('交互页面');

    const realism = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'remove-ai-slop-realism', title: 'Remove AI Look' },
      { locale: 'zh-CN' },
    );
    expect(realism.mode).toBeUndefined();
    expect(realism.hiddenInstructions).toContain('image, video, or prompt');
    expect(realism.hiddenInstructions).not.toContain('video/audio production workflow');

    const lookbook = buildSuperAgentHandoff(
      { kind: 'design-skill', id: 'film-lookbook-style-bible', title: 'Film Lookbook Style Bible' },
      { locale: 'zh-CN' },
    );
    expect(lookbook.mode).toBe('image');
    expect(lookbook.hiddenInstructions).toContain('visual board or image generation');
  });

  it('classifies 100% of kept design catalog skills without throwing or leaving any skill unassigned', () => {
    const catalogPath = path.resolve(import.meta.dirname, '../../../library/design/skills/catalog.json');
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as { skills: Array<{ id: string }> };
    const items = catalog.skills.map(skill => att(skill.id));
    const kept = visibleLibrarySkills(items);
    expect(kept.length).toBeGreaterThanOrEqual(70);
    for (const item of kept) {
      const classified = classifySkill(item);
      expect(classified.scenes.length).toBeGreaterThanOrEqual(1);
      expect(classified.studio).toBeTruthy();
    }
  });

  it('assigns subject-aligned visual covers to 100% of design skills, built-in workflows, and disk-only skills', () => {
    const catalogPath = path.resolve(import.meta.dirname, '../../../library/design/skills/catalog.json');
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as { skills: Array<{ id: string }> };
    const allDesign = visibleLibrarySkills(catalog.skills.map(skill => att(skill.id)));
    expect(allDesign.length).toBe(catalog.skills.length);
    for (const item of allDesign) {
      const cover = curatedSkillCoverUrl(item.id, 'design-skill');
      expect(cover, `missing curated cover for design skill "${item.id}"`).toBeTruthy();
    }
    for (const wf of scenarioDefinitions) {
      const cover = curatedSkillCoverUrl(wf.id, 'workflow');
      expect(cover, `missing curated cover for workflow "${wf.id}"`).toBeTruthy();
    }
    for (const diskId of ['openmotion-brandkit', 'openmotion-design-remix', 'openmotion-digital-human-presenter', 'openmotion-presenter-story', 'openmotion-video-dubbing']) {
      expect(curatedSkillCoverUrl(diskId, 'skill'), `missing fallback cover for "${diskId}"`).toBeTruthy();
    }
  });

  it('provides a unique non-default guided hint translated in zh-CN for every visible skill and workflow', () => {
    const catalogPath = path.resolve(import.meta.dirname, '../../../library/design/skills/catalog.json');
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as { skills: Array<{ id: string }> };
    const zhPath = path.resolve(import.meta.dirname, '../i18n/super-agent-ui/zh-CN.json');
    const zhDict = JSON.parse(readFileSync(zhPath, 'utf8')) as Record<string, string>;

    const diskOnlyIds = [
      'openmotion-brandkit',
      'openmotion-design-remix',
      'openmotion-digital-human-presenter',
      'openmotion-presenter-story',
      'openmotion-video-dubbing',
    ];
    const allVisibleIds = [
      ...visibleLibrarySkills(catalog.skills.map(skill => att(skill.id))).map(item => item.id),
      ...visibleLibrarySkills(motionSkills.map(skill => att(skill.id, 'skill', ['Motion']))).map(item => item.id),
      ...diskOnlyIds,
      ...scenarioDefinitions.map(wf => wf.id),
    ];

    const seenHints = new Set<string>();
    for (const id of allVisibleIds) {
      const hint = skillHint(id);
      expect(hint, `skill "${id}" fell back to DEFAULT_SKILL_HINT`).not.toBe(DEFAULT_SKILL_HINT);
      expect(seenHints.has(hint), `duplicate skillHint "${hint}" on "${id}"`).toBe(false);
      seenHints.add(hint);
      expect(zhDict[hint], `missing zh-CN translation for hint of "${id}": ${hint}`).toBeTruthy();
    }
  });

  it('enforces Jimeng-benchmarked top ordering, curated Motion poster overrides, and valid handoffs for all 19 flagship skills', () => {
    const expectedTop16: Array<[string, SuperAgentResourceAttachment['kind']]> = [
      ['viral-video-remix', 'design-skill'],
      ['first-last-frame-vfx-transition', 'design-skill'],
      ['ecommerce-listing-kit', 'design-skill'],
      ['product-ad-ugc-video', 'design-skill'],
      ['remove-ai-slop-realism', 'design-skill'],
      ['video-image-reverse-prompt', 'design-skill'],
      ['script-to-cinema-storyboard', 'design-skill'],
      ['higgsfield-product-photoshoot', 'skill'],
      ['short-drama-hook-script-doctor', 'design-skill'],
      ['viral-thumbnail-cover-maker', 'design-skill'],
      ['brand-packaging-system', 'design-skill'],
      ['higgsfield-faceless-video', 'skill'],
      ['character-turnaround-sheet', 'design-skill'],
      ['cinema-camera-action-director', 'design-skill'],
      ['image-hd-upscale-restore', 'design-skill'],
      ['multi-angle-relight', 'design-skill'],
    ];
    const reversedPool = [...expectedTop16].reverse().map(([id, kind]) => att(id, kind));
    const orderedIds = visibleLibrarySkills(reversedPool).map(item => item.id);
    expect(orderedIds).toEqual(expectedTop16.map(([id]) => id));

    // Curated Motion overrides take precedence over sparse archived posters, while standard Motion skills keep previewUrl.
    const facelessOverride = resourceImagePreviewUrl({
      id: 'higgsfield-faceless-video',
      kind: 'skill',
      previewUrl: 'https://example.test/sparse-poster.webp',
    });
    expect(facelessOverride).toBe(curatedSkillCoverUrl('higgsfield-faceless-video', 'skill'));
    expect(facelessOverride).not.toBe('https://example.test/sparse-poster.webp');

    const photoshootOverride = resourceImagePreviewUrl({
      id: 'higgsfield-product-photoshoot',
      kind: 'skill',
      previewUrl: 'https://example.test/sparse-photoshoot.webp',
    });
    expect(photoshootOverride).toBe(curatedSkillCoverUrl('higgsfield-product-photoshoot', 'skill'));
    expect(photoshootOverride).not.toBe('https://example.test/sparse-photoshoot.webp');

    expect(resourceImagePreviewUrl({
      id: 'openmotion-sale-countdown',
      kind: 'skill',
      previewUrl: 'https://example.test/sale-countdown.webp',
    })).toBe('https://example.test/sale-countdown.webp');

    // Every Wave-1 (19) and Wave-2 (24) creation skill produces a valid SuperAgent handoff loading its SKILL.md.
    const flagshipDesignIds = [
      // Wave 1 (19)
      'viral-video-remix',
      'first-last-frame-vfx-transition',
      'ecommerce-listing-kit',
      'product-ad-ugc-video',
      'remove-ai-slop-realism',
      'video-image-reverse-prompt',
      'script-to-cinema-storyboard',
      'short-drama-hook-script-doctor',
      'viral-thumbnail-cover-maker',
      'brand-packaging-system',
      'character-turnaround-sheet',
      'cinema-camera-action-director',
      'image-hd-upscale-restore',
      'multi-angle-relight',
      'video-dubbing-lipsync',
      'viral-3d-blindbox-portrait',
      'film-lookbook-style-bible',
      'playable-game-builder',
      'game-pv-assets-pack',
      // Wave 2 (24)
      'virtual-try-on-outfit',
      'giant-product-surreal-ad',
      'miniature-product-world',
      'brand-tvc-commercial-film',
      'ecommerce-hero-resize-adapt',
      'product-unboxing-reveal',
      'ai-music-video-mv',
      'ai-anime-comic-drama',
      'ai-digital-human-presenter',
      'novel-to-short-drama',
      'hero-entrance-spotlight',
      'handdrawn-live-doodle-video',
      'painting-scene-flythrough',
      'lifestyle-handheld-vlog',
      'brand-mascot-ip-designer',
      'visual-infographic-designer',
      'ai-documentary-storyteller',
      'high-conversion-ad-copy',
      'social-og-share-cards',
      'visual-slide-deck-maker',
      'podcast-video-repurpose',
      'game-level-and-feel-polish',
      'interactive-visual-novel',
      'pet-portrait-studio',
    ];
    for (const id of flagshipDesignIds) {
      const handoff = buildSuperAgentHandoff({ kind: 'design-skill', id, title: id }, { locale: 'zh-CN' });
      expect(handoff.hiddenInstructions, `handoff for "${id}" must read its design skill`).toContain(`studio="design", id="${id}"`);
      expect(handoff.prompt.trim().length, `handoff prompt for "${id}" must be non-empty`).toBeGreaterThan(0);
    }

    // Spot-check Wave-2 deliverable modes & default prompts (text-plan, game, brand-visual, deck, media, image)
    for (const planId of [
      'novel-to-short-drama',
      'high-conversion-ad-copy',
      'podcast-video-repurpose',
      'painting-scene-flythrough',
      'lifestyle-handheld-vlog',
      'ai-documentary-storyteller',
    ]) {
      const planHandoff = buildSuperAgentHandoff({ kind: 'design-skill', id: planId, title: planId }, { locale: 'zh-CN' });
      expect(planHandoff.mode, `${planId} defaults to plan-first text-plan`).toBeUndefined();
      expect(planHandoff.prompt, `${planId} must not trigger unsolicited video production`).not.toContain('视频内容');
    }
    expect(buildSuperAgentHandoff({ kind: 'design-skill', id: 'interactive-visual-novel', title: 'Branching Visual Novel Builder' }, { locale: 'zh-CN' }).mode).toBe('game');
    expect(buildSuperAgentHandoff({ kind: 'design-skill', id: 'brand-mascot-ip-designer', title: 'Brand Mascot & IP Character Kit', scenario: 'poster' }, { locale: 'zh-CN' }).designModule).toBe('poster');

    const miniatureHandoff = buildSuperAgentHandoff({ kind: 'design-skill', id: 'miniature-product-world', title: 'Miniature Product World Ad' }, { locale: 'zh-CN' });
    expect(miniatureHandoff.mode).toBe('media');
    expect(miniatureHandoff.prompt).toContain('视频');

    const infographicHandoff = buildSuperAgentHandoff({ kind: 'design-skill', id: 'visual-infographic-designer', title: 'Visual Infographic & Diagram Maker', scenario: 'poster' }, { locale: 'zh-CN' });
    expect(infographicHandoff.mode).toBe('design');
    expect(infographicHandoff.designModule).toBe('poster');
    expect(infographicHandoff.prompt).toContain('视觉设计');

    const deckZh = buildSuperAgentHandoff({ kind: 'design-skill', id: 'visual-slide-deck-maker', title: 'Visual-First Pitch & Slide Deck', scenario: 'deck' }, { locale: 'zh-CN' });
    expect(deckZh.mode).toBe('design');
    expect(deckZh.designModule).toBe('deck');
    expect(deckZh.prompt).toContain('演示文稿');
    expect(deckZh.prompt).not.toContain('交互页面');
    const deckEn = buildSuperAgentHandoff({ kind: 'design-skill', id: 'visual-slide-deck-maker', title: 'Visual-First Pitch & Slide Deck', scenario: 'deck' }, { locale: 'en' });
    expect(deckEn.prompt).toContain('presentation deck');
    expect(deckEn.prompt).not.toContain('interactive page');

    expect(buildSuperAgentHandoff({ kind: 'design-skill', id: 'brand-tvc-commercial-film', title: 'Luxury Brand TVC Film' }, { locale: 'zh-CN' }).mode).toBe('media');
    expect(buildSuperAgentHandoff({ kind: 'design-skill', id: 'virtual-try-on-outfit', title: 'AI Virtual Try-On & Outfit Swap' }, { locale: 'zh-CN' }).mode).toBe('image');
  });
});
