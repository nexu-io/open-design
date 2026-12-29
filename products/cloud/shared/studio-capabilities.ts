/**
 * Canonical single source of truth for OpenDesign cloud capabilities (Skill IDs
 * and concise display summaries shared by Pilot skill bundling, Odi Personal
 * Agent, and external messaging channels).
 *
 * Strictly erasable TypeScript with zero Node-only or browser-only imports.
 * Routing triggers and execution rules stay strictly in `skills-v2/<id>/SKILL.md`.
 */

export type StudioCapabilityGroupId = 'design' | 'tv' | 'media' | 'motion' | 'game' | 'publish';

export interface StudioCapabilityEntry {
  readonly id: string;
  readonly group: StudioCapabilityGroupId;
  readonly en: string;
  readonly zh: string;
}

export const STUDIO_CAPABILITY_CATALOG = [
  {
    id: 'brand',
    group: 'design',
    en: 'brand kits',
    zh: '品牌设计',
  },
  {
    id: 'game',
    group: 'game',
    en: 'playable 2D/3D games',
    zh: '可玩 2D/3D 游戏',
  },
  {
    id: 'media',
    group: 'media',
    en: 'standalone AI images, standalone AI video clips, audio & 3D assets',
    zh: '独立 AI 图片、独立 AI 视频片段、配音配乐与 3D 素材',
  },
  {
    id: 'poster',
    group: 'design',
    en: 'posters & covers',
    zh: '海报与封面',
  },
  {
    id: 'ppt',
    group: 'design',
    en: 'PPT slide decks',
    zh: 'PPT 演示文稿',
  },
  {
    id: 'prototype',
    group: 'design',
    en: 'interactive web & UI prototypes',
    zh: '交互原型与网页',
  },
  {
    id: 'publish',
    group: 'publish',
    en: 'live web & channel publishing',
    zh: '在线链接与多渠道发布',
  },
  {
    id: 'tv',
    group: 'tv',
    en: 'multi-shot narrative AI videos, short dramas, motion comics & commercial/MV films',
    zh: '多镜头 AI 短剧、漫剧、商业广告与 MV',
  },
  {
    id: 'video',
    group: 'motion',
    en: 'editable code-rendered motion graphics',
    zh: '可编辑代码动效视频',
  },
] as const satisfies readonly StudioCapabilityEntry[];

export type CloudSkillId = (typeof STUDIO_CAPABILITY_CATALOG)[number]['id'];

export const CLOUD_SKILLS: readonly CloudSkillId[] = STUDIO_CAPABILITY_CATALOG.map((item) => item.id);

const GROUP_DISPLAY_ORDER: readonly StudioCapabilityGroupId[] = [
  'design',
  'tv',
  'media',
  'motion',
  'game',
  'publish',
];

const GROUP_LABELS: Readonly<Record<StudioCapabilityGroupId, { readonly en: string; readonly zh: string }>> = {
  design: { en: 'Design Studio', zh: 'Design Studio' },
  tv: { en: 'TV Studio', zh: 'TV Studio（短剧工作室）' },
  media: { en: 'Standalone AI Media', zh: '独立 AI 素材' },
  motion: { en: 'Motion Studio', zh: 'Motion Studio' },
  game: { en: 'Game Studio / OpenGame', zh: 'Game Studio / OpenGame' },
  publish: { en: 'Publishing', zh: '发布与分享' },
};

function groupItems(group: StudioCapabilityGroupId, lang: 'en' | 'zh'): string {
  const sep = lang === 'zh' ? '、' : ', ';
  return STUDIO_CAPABILITY_CATALOG
    .filter((item) => item.group === group)
    .map((item) => item[lang])
    .join(sep);
}

/** Concise English capability summary derived from `STUDIO_CAPABILITY_CATALOG` for system prompts. */
export function formatStudioCapabilityPromptSummary(): string {
  return GROUP_DISPLAY_ORDER
    .map((group) => `${GROUP_LABELS[group].en} (${groupItems(group, 'en')})`)
    .join(', ');
}

/** User-facing capability bullet list derived from `STUDIO_CAPABILITY_CATALOG`. */
export function formatStudioCapabilityBullets(lang: 'zh' | 'en'): readonly string[] {
  const sep = lang === 'zh' ? '：' : ' — ';
  return GROUP_DISPLAY_ORDER
    .filter((group) => group !== 'publish')
    .map((group) => `• **${GROUP_LABELS[group][lang]}**${sep}${groupItems(group, lang)}`);
}
