import type {
  AspectRatio,
  CanvasEdge,
  CanvasNode,
  ProjectMetadata,
  TemplateBeat,
  WorkflowTemplateLocalization,
} from '@shared/types';
import { resolveTemplateLocalization } from '@shared/prism-templates';
import {
  sanitizeTemplateBeats,
  sanitizeTemplateDisplayText,
  sanitizeTemplateTags,
} from '../components/home/templateHelpers';
import { cyberChangan, neonRain } from '@/data/examplePreviews';
import { featuredWallCopy } from '@/i18n/home-locales';
import type { Locale } from '@/i18n/locale';

export type FeaturedCategory =
  | 'recommended'
  | 'short-drama'
  | 'comic-drama'
  | 'pet-ip'
  | 'game-ad'
  | 'commercial'
  | 'mv'
  | 'workflow';

export const FEATURED_CATEGORIES = [
  { id: 'recommended', zh: '推荐', en: 'Featured' },
  { id: 'short-drama', zh: '短剧', en: 'Short Drama' },
  { id: 'comic-drama', zh: '漫剧', en: 'Motion Comic' },
  { id: 'pet-ip', zh: '萌宠IP', en: 'Pet IP' },
  { id: 'game-ad', zh: '游戏买量', en: 'Game Ads' },
  { id: 'commercial', zh: '广告带货', en: 'Commercial' },
  { id: 'mv', zh: '科幻MV', en: 'Sci-Fi & MV' },
  { id: 'workflow', zh: '工作流', en: 'Workflows' },
] as const;

export function localizedFeaturedCategory(category: FeaturedCategory, locale: Locale): string {
  return featuredWallCopy[locale]?.categories[category]
    ?? FEATURED_CATEGORIES.find(item => item.id === category)?.[locale === 'zh-CN' ? 'zh' : 'en']
    ?? category;
}

export function remixMetaLine(
  localeOrZh: Locale | boolean,
  category: FeaturedCategory,
  ratio: string,
  duration?: string,
) {
  const locale: Locale = typeof localeOrZh === 'boolean' ? (localeOrZh ? 'zh-CN' : 'en-US') : localeOrZh;
  const copy = featuredWallCopy[locale] ?? featuredWallCopy['en-US'];
  const catLabel = localizedFeaturedCategory(category, locale);
  return [copy.aiRemix, catLabel, ratio, duration].filter(Boolean).join(' · ');
}

export function resolveFeaturedCaseCopy(item: FeaturedCanvasCase, locale: Locale) {
  const zh = locale === 'zh-CN';
  const loc = resolveTemplateLocalization(item.i18n, locale);
  return {
    title: sanitizeTemplateDisplayText(loc?.name) || sanitizeTemplateDisplayText(zh ? item.titleZh : item.titleEn),
    subtitle: sanitizeTemplateDisplayText(loc?.description) || sanitizeTemplateDisplayText(zh ? item.subtitleZh : item.subtitleEn),
    badge: sanitizeTemplateDisplayText(loc?.badge) || sanitizeTemplateDisplayText(zh ? item.badgeZh : item.badgeEn),
    posterTag: sanitizeTemplateDisplayText(loc?.posterTag) || sanitizeTemplateDisplayText(zh ? item.posterTagZh : item.posterTagEn),
    tags: sanitizeTemplateTags(loc?.tags) ?? sanitizeTemplateTags(item.tags),
    durationLabel: sanitizeTemplateDisplayText(loc?.durationLabel) || sanitizeTemplateDisplayText(item.durationLabel) || undefined,
    episodesLabel: sanitizeTemplateDisplayText(loc?.episodesLabel) || sanitizeTemplateDisplayText(item.episodesLabel) || undefined,
    creationPrompt: sanitizeTemplateDisplayText(loc?.creationPrompt) || sanitizeTemplateDisplayText(item.creationPrompt) || undefined,
    beats: sanitizeTemplateBeats(loc?.beats) ?? sanitizeTemplateBeats(item.beats),
  };
}

export interface FeaturedCanvasCase {
  id: string;
  serverTemplateId?: string;
  remakeSampleId?: string;
  /** When set, the card navigates to this route instead of building a canvas. */
  route?: string;
  /** Real poster image that replaces the generated gradient when present. */
  coverUrl?: string;
  sample?: { poster: string; video: string };
  category: Exclude<FeaturedCategory, 'recommended'>;
  kind: ProjectMetadata['kind'];
  aspectRatio: AspectRatio;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  badgeZh: string;
  badgeEn: string;
  nodeCount: number;
  estCost: string;
  posterGradient: string;
  posterAccent: string;
  posterTagZh: string;
  posterTagEn: string;
  coverImage?: string;
  coverPosition?: string;
  durationLabel?: string;
  episodesLabel?: string;
  sourceUrl?: string;
  creationPrompt?: string;
  models?: string[];
  beats?: TemplateBeat[];
  workflowMode?: 'canvas' | 'agent-remix';
  nodes?: CanvasNode[];
  hasBundle?: boolean;
  tags?: string[];
  author?: string;
  featured?: boolean;
  isOfficial?: boolean;
  i18n?: Record<string, WorkflowTemplateLocalization>;
  buildGraph?: () => { nodes: CanvasNode[]; edges: CanvasEdge[] };
}

export const FEATURED_CANVAS_CASES: FeaturedCanvasCase[] = [
  {
    id: 'case-neon-rain',
    remakeSampleId: 'sample-neon-rain',
    sample: neonRain,
    serverTemplateId: 'tpl-short-drama-9x16',
    category: 'short-drama',
    kind: 'short-drama',
    aspectRatio: '9:16',
    titleZh: '霓虹雨夜 · 都市悬疑短剧',
    titleEn: 'Neon Rain · Cyber Suspense Drama',
    subtitleZh: 'AI 导演拆镜 + 关键帧 + Seedance 2.0 推镜 + 中文配音成片',
    subtitleEn: 'AI Director + Keyframe + Seedance 2.0 Motion + TTS + Stitch',
    badgeZh: '热门范例',
    badgeEn: 'Popular',
    nodeCount: 7,
    estCost: '~$0.21',
    durationLabel: '00:10',
    posterGradient: 'linear-gradient(135deg, #09131f 0%, #122a40 48%, #3c1238 100%)',
    posterAccent: '#38bdf8',
    posterTagZh: '悬疑短剧',
    posterTagEn: 'NOIR DRAMA',
    coverImage: '/covers/neon-rain.jpg',
    coverPosition: 'center 22%',
  },
  {
    id: 'case-cyber-changan',
    remakeSampleId: 'sample-cyber-changan',
    sample: cyberChangan,
    serverTemplateId: 'tpl-comic-changan-16x9',
    category: 'comic-drama',
    kind: 'comic-drama',
    aspectRatio: '16:9',
    titleZh: '赛博长安 · 国风漫剧工作流',
    titleEn: "Cyber Chang'an · Guofeng Motion Comic",
    subtitleZh: '双漫剧画格 + Seedance 2.0 动效 + 中文旁白合成',
    subtitleEn: '2 Comic Panels + Seedance 2.0 Motion + Voiceover',
    badgeZh: '漫剧精选',
    badgeEn: 'Comic',
    nodeCount: 8,
    estCost: '~$0.34',
    durationLabel: '00:10',
    posterGradient: 'linear-gradient(135deg, #12101a 0%, #271b3d 52%, #592616 100%)',
    posterAccent: '#f0b429',
    posterTagZh: '国风赛博',
    posterTagEn: 'GUOFENG COMIC',
    coverImage: '/covers/cyber-changan.jpg',
    coverPosition: 'center 32%',
  },
  {
    id: 'case-xianxia-sword',
    category: 'comic-drama',
    kind: 'comic-drama',
    aspectRatio: '9:16',
    titleZh: '青锋破云 · 仙侠动态漫剧',
    titleEn: 'Cloudbreaker · Xianxia Motion Comic',
    subtitleZh: '悬崖御剑 + 万剑归宗双镜动态漫 + 剑修配音',
    subtitleEn: 'Cliff Swordsman + Spirit Blade Array + Voiceover',
    badgeZh: '国风漫剧',
    badgeEn: 'Xianxia',
    nodeCount: 7,
    estCost: '~$0.26',
    posterGradient: 'linear-gradient(135deg, #0a1b1f 0%, #143642 50%, #1f5c63 100%)',
    posterAccent: '#2dd4bf',
    posterTagZh: '古风仙侠',
    posterTagEn: 'XIANXIA',
    coverImage: '/covers/xianxia-sword.jpg',
    coverPosition: 'center 28%',
    buildGraph: () => ({
      nodes: [
        {
          id: 'xx-premise',
          type: 'text',
          position: { x: 80, y: 420 },
          data: {
            label: '仙侠剧情设定',
            nodeType: 'text',
            status: 'idle',
            aspectRatio: '9:16',
            prompt:
              '云海悬崖之巅，白衣青锋剑修陆沉孤身挡在护山大阵前，漫天赤雷压境，他抬手御剑破开云海。',
          },
        },
        {
          id: 'xx-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '画格 1 · 悬崖御剑',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 Chinese xianxia motion comic illustration, young white-robed swordsman standing on misty cliff edge facing crimson lightning clouds, glowing jade flying sword hovering behind, crisp ink linework',
          },
        },
        {
          id: 'xx-img-2',
          type: 'image',
          position: { x: 560, y: 700 },
          data: {
            label: '画格 2 · 万剑破云',
            nodeType: 'image',
            status: 'idle',
            model: 'openai/gpt-image-2.5-flare/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 dramatic xianxia anime panel, hundreds of luminous cyan spirit swords parting dark storm clouds above ancient mountain temple, golden rune array glowing in the sky',
          },
        },
        {
          id: 'xx-vid-1',
          type: 'video',
          position: { x: 970, y: 80 },
          data: {
            label: '动效 1 · 御剑蓄势',
            nodeType: 'video',
            status: 'idle',
            model: 'doubao-seedance-2-0',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'White robes billowing fiercely in mountain wind, glowing sword vibrating with cyan energy, slow crane push-in.',
          },
        },
        {
          id: 'xx-vid-2',
          type: 'video',
          position: { x: 970, y: 700 },
          data: {
            label: '动效 2 · 万剑归宗',
            nodeType: 'video',
            status: 'idle',
            model: 'doubao-seedance-2-0',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Hundreds of glowing swords streak across dark clouds tearing open a golden beam of sunlight.',
          },
        },
        {
          id: 'xx-tts',
          type: 'audio',
          position: { x: 970, y: 1320 },
          data: {
            label: '剑修台词配音',
            nodeType: 'audio',
            status: 'idle',
            model: 'byteplus-tts-2',
            mode: 'text-to-speech',
            voiceId: 'zh_male_m191_uranus_bigtts',
            speakerVoice: 'zh_male_m191_uranus_bigtts',
            audioTrackKind: 'voiceover',
            dialogueText: '此山之后乃人间烟火，今日雷劫再重，我自一剑挡之。',
            prompt: '此山之后乃人间烟火，今日雷劫再重，我自一剑挡之。',
          },
        },
        {
          id: 'xx-editor',
          type: 'editor',
          position: { x: 1470, y: 460 },
          data: {
            label: '仙侠漫剧成片',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio: '9:16',
            resolution: '1080p',
          },
        },
      ],
      edges: [
        { id: 'xxe-1', source: 'xx-premise', target: 'xx-img-1' },
        { id: 'xxe-2', source: 'xx-premise', target: 'xx-img-2' },
        { id: 'xxe-3', source: 'xx-img-1', target: 'xx-vid-1' },
        { id: 'xxe-4', source: 'xx-img-2', target: 'xx-vid-2' },
        { id: 'xxe-5', source: 'xx-premise', target: 'xx-tts' },
        { id: 'xxe-6', source: 'xx-vid-1', target: 'xx-editor' },
        { id: 'xxe-7', source: 'xx-vid-2', target: 'xx-editor' },
        { id: 'xxe-8', source: 'xx-tts', target: 'xx-editor' },
      ],
    }),
  },
  {
    id: 'case-twist-revenge',
    category: 'short-drama',
    kind: 'short-drama',
    aspectRatio: '9:16',
    titleZh: '黑卡归来 · 都市反转爽剧',
    titleEn: 'Black Card Reveal · Urban Twist Drama',
    subtitleZh: '黄金 3 秒钩子 + 身份揭晓双镜 + 强冲突对白',
    subtitleEn: '3-Sec Hook + Identity Reveal + Dialogue Cut',
    badgeZh: '竖屏爆款',
    badgeEn: 'Vertical',
    nodeCount: 7,
    estCost: '~$0.24',
    posterGradient: 'linear-gradient(135deg, #1b1210 0%, #3d2418 52%, #6e451e 100%)',
    posterAccent: '#f59e0b',
    posterTagZh: '反转爽剧',
    posterTagEn: 'TWIST DRAMA',
    coverImage: '/covers/twist-revenge.jpg',
    coverPosition: 'center 18%',
    buildGraph: () => ({
      nodes: [
        {
          id: 'tw-premise',
          type: 'text',
          position: { x: 80, y: 420 },
          data: {
            label: '黄金 3 秒反转梗概',
            nodeType: 'text',
            status: 'idle',
            aspectRatio: '9:16',
            prompt:
              '高级宴会厅内，众人嘲笑穿风衣的女主苏清浅，下一秒酒店董事长推门鞠躬递上黑卡，全场鸦雀无声。',
          },
        },
        {
          id: 'tw-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '镜头 1 · 宴会厅对峙',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 glossy modern C-drama still, luxury crystal chandelier ballroom, poised young East Asian woman in minimalist trench coat standing calmly amid shocked guests, warm golden key light',
          },
        },
        {
          id: 'tw-img-2',
          type: 'image',
          position: { x: 560, y: 700 },
          data: {
            label: '镜头 2 · 亮牌特写',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 cinematic close-up, confident young East Asian woman raising a sleek matte-black titanium VIP card as spotlight hits her face, sharp eye contact, luxury hotel bokeh',
          },
        },
        {
          id: 'tw-vid-1',
          type: 'video',
          position: { x: 970, y: 80 },
          data: {
            label: '镜头 1 · 推镜压迫',
            nodeType: 'video',
            status: 'idle',
            model: 'doubao-seedance-2-0',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Smooth cinematic push-in toward the calm protagonist as guests turn their heads in shock.',
          },
        },
        {
          id: 'tw-vid-2',
          type: 'video',
          position: { x: 970, y: 700 },
          data: {
            label: '镜头 2 · 反转定格',
            nodeType: 'video',
            status: 'idle',
            model: 'alibaba/happywan/image-to-video',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Subtle confident smile as she lifts the black card, golden light glints across the edge.',
          },
        },
        {
          id: 'tw-tts',
          type: 'audio',
          position: { x: 970, y: 1320 },
          data: {
            label: '反转台词配音',
            nodeType: 'audio',
            status: 'idle',
            model: 'byteplus-tts-2',
            mode: 'text-to-speech',
            voiceId: 'zh_female_xiaohe_uranus_bigtts',
            speakerVoice: 'zh_female_xiaohe_uranus_bigtts',
            audioTrackKind: 'voiceover',
            dialogueText: '不好意思，这座酒店从今天起，姓苏。',
            prompt: '不好意思，这座酒店从今天起，姓苏。',
          },
        },
        {
          id: 'tw-editor',
          type: 'editor',
          position: { x: 1470, y: 460 },
          data: {
            label: '竖屏成片合成',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio: '9:16',
            resolution: '1080p',
          },
        },
      ],
      edges: [
        { id: 'twe-1', source: 'tw-premise', target: 'tw-img-1' },
        { id: 'twe-2', source: 'tw-premise', target: 'tw-img-2' },
        { id: 'twe-3', source: 'tw-img-1', target: 'tw-vid-1' },
        { id: 'twe-4', source: 'tw-img-2', target: 'tw-vid-2' },
        { id: 'twe-5', source: 'tw-premise', target: 'tw-tts' },
        { id: 'twe-6', source: 'tw-vid-1', target: 'tw-editor' },
        { id: 'twe-7', source: 'tw-vid-2', target: 'tw-editor' },
        { id: 'twe-8', source: 'tw-tts', target: 'tw-editor' },
      ],
    }),
  },
  {
    id: 'case-digital-lipsync',
    serverTemplateId: 'tpl-digital-human-lipsync',
    category: 'workflow',
    kind: 'video',
    aspectRatio: '9:16',
    titleZh: '数字人口型同步播报',
    titleEn: 'Digital Human Lip-Sync',
    subtitleZh: '主播定妆 + 自然动态底片 + TTS + Lip-Sync 对口型',
    subtitleEn: 'Portrait + Base Motion + TTS + Lip-Sync Cut',
    badgeZh: '口型同步',
    badgeEn: 'Lip-Sync',
    nodeCount: 5,
    estCost: '~$0.18',
    posterGradient: 'linear-gradient(135deg, #111326 0%, #1e2854 50%, #1d4e6b 100%)',
    posterAccent: '#818cf8',
    posterTagZh: '数字人',
    posterTagEn: 'LIP-SYNC',
    coverImage: '/covers/digital-lipsync.jpg',
    coverPosition: 'center 18%',
  },
  {
    id: 'case-ab-compare',
    serverTemplateId: 'tpl-ab-compare-h3-happywan',
    category: 'commercial',
    kind: 'video',
    aspectRatio: '9:16',
    titleZh: 'Seedance 2.0 vs HappyWan 同镜 A/B 盲测',
    titleEn: 'Seedance 2.0 vs HappyWan A/B Compare',
    subtitleZh: '单首帧分叉双模型并行对比动态表现与成本',
    subtitleEn: '1 Keyframe -> Parallel Seedance 2.0 & HappyWan Comparison',
    badgeZh: '1/10 成本',
    badgeEn: 'A/B Test',
    nodeCount: 4,
    estCost: '~$0.31',
    posterGradient: 'linear-gradient(135deg, #0d161a 0%, #163038 50%, #242142 100%)',
    posterAccent: '#60a5fa',
    posterTagZh: '双模型对比',
    posterTagEn: 'A/B BENCHMARK',
    coverImage: '/covers/ab-compare.jpg',
    coverPosition: 'center center',
  },
  {
    id: 'case-mecha-wasteland',
    category: 'comic-drama',
    kind: 'comic-drama',
    aspectRatio: '16:9',
    titleZh: '铁穹纪元 · 废土机甲漫剧',
    titleEn: 'Iron Dome · Mecha Wasteland Comic',
    subtitleZh: '宽银幕机甲定妆 + 沙暴对峙动态漫 + 音效合成',
    subtitleEn: 'Widescreen Mecha Keyframe + Sandstorm Motion + SFX',
    badgeZh: '16:9 宽屏',
    badgeEn: 'Mecha',
    nodeCount: 5,
    estCost: '~$0.20',
    posterGradient: 'linear-gradient(135deg, #1c130e 0%, #3d2314 48%, #1e242b 100%)',
    posterAccent: '#fb923c',
    posterTagZh: '科幻漫剧',
    posterTagEn: 'MECHA SCI-FI',
    coverImage: '/covers/mecha-wasteland.jpg',
    coverPosition: 'center 30%',
    buildGraph: () => ({
      nodes: [
        {
          id: 'mc-premise',
          type: 'text',
          position: { x: 80, y: 220 },
          data: {
            label: '废土机甲设定',
            nodeType: 'text',
            status: 'idle',
            aspectRatio: '16:9',
            prompt:
              '赤色沙暴席卷废弃核电铁穹，锈迹斑驳的重型机甲「赤隼-07」开启胸甲推进器，逆风迈向地平线上的巨型哨塔。',
          },
        },
        {
          id: 'mc-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '宽屏关键帧 · 赤隼机甲',
            nodeType: 'image',
            status: 'idle',
            model: 'openai/gpt-image-2.5-flare/text-to-image',
            aspectRatio: '16:9',
            resolution: '720p',
            prompt:
              'Widescreen 16:9 sci-fi graphic novel still, weathered crimson heavy mecha walking through raging orange sandstorm toward a colossal ruined tower, dramatic backlight, painterly ink detail',
          },
        },
        {
          id: 'mc-vid-1',
          type: 'video',
          position: { x: 1180, y: 80 },
          data: {
            label: '沙暴推进动态漫',
            nodeType: 'video',
            status: 'idle',
            model: 'doubao-seedance-2-0',
            aspectRatio: '16:9',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Heavy mecha stomps forward through swirling amber dust, reactor core ignites blue, low-angle tracking shot.',
          },
        },
        {
          id: 'mc-sfx',
          type: 'audio',
          position: { x: 1180, y: 440 },
          data: {
            label: '机甲轰鸣音效',
            nodeType: 'audio',
            status: 'idle',
            model: 'elevenlabs/sfx-v3/text-to-sound-effects',
            mode: 'text-to-sfx',
            audioTrackKind: 'sfx',
            prompt: 'Heavy mechanical footsteps, howling desert sandstorm, deep turbine ignition rumble.',
          },
        },
        {
          id: 'mc-editor',
          type: 'editor',
          position: { x: 1800, y: 220 },
          data: {
            label: '16:9 成片合成',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio: '16:9',
            resolution: '1080p',
          },
        },
      ],
      edges: [
        { id: 'mce-1', source: 'mc-premise', target: 'mc-img-1' },
        { id: 'mce-2', source: 'mc-img-1', target: 'mc-vid-1' },
        { id: 'mce-3', source: 'mc-premise', target: 'mc-sfx' },
        { id: 'mce-4', source: 'mc-vid-1', target: 'mc-editor' },
        { id: 'mce-5', source: 'mc-sfx', target: 'mc-editor' },
      ],
    }),
  },
  {
    id: 'case-midnight-call',
    category: 'short-drama',
    kind: 'short-drama',
    aspectRatio: '9:16',
    titleZh: '午夜来电 · 心理惊悚短剧',
    titleEn: 'Midnight Call · Psychological Thriller',
    subtitleZh: '强氛围单镜推进 + 低语悬疑配音 + 竖屏成片',
    subtitleEn: 'Atmospheric Push-In + Whisper VO + Vertical Cut',
    badgeZh: '微短剧',
    badgeEn: 'Thriller',
    nodeCount: 5,
    estCost: '~$0.14',
    posterGradient: 'linear-gradient(135deg, #0b0e17 0%, #1c1933 50%, #3b1322 100%)',
    posterAccent: '#f43f5e',
    posterTagZh: '心理惊悚',
    posterTagEn: 'THRILLER',
    coverImage: '/covers/midnight-call.jpg',
    coverPosition: 'center 24%',
    buildGraph: () => ({
      nodes: [
        {
          id: 'mc2-premise',
          type: 'text',
          position: { x: 80, y: 240 },
          data: {
            label: '午夜悬疑开场',
            nodeType: 'text',
            status: 'idle',
            aspectRatio: '9:16',
            prompt:
              '凌晨三点的空荡地铁末班车，女主手机突然亮起自己发来的未读语音：“别在下一站下车，门外站着的不是你。”',
          },
        },
        {
          id: 'mc2-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '首帧 · 末班地铁冷光',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 cinematic thriller still, lone young woman inside flickering fluorescent empty late-night subway car staring at glowing phone screen, eerie reflections in dark window glass, 35mm film look',
          },
        },
        {
          id: 'mc2-vid-1',
          type: 'video',
          position: { x: 970, y: 80 },
          data: {
            label: '动态镜头 · 车厢闪烁',
            nodeType: 'video',
            status: 'idle',
            model: 'doubao-seedance-2-0',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Subway overhead lights flicker subtly, slow tense zoom toward her startled reflection in the dark window.',
          },
        },
        {
          id: 'mc2-tts',
          type: 'audio',
          position: { x: 970, y: 700 },
          data: {
            label: '低语旁白配音',
            nodeType: 'audio',
            status: 'idle',
            model: 'byteplus-tts-2',
            mode: 'text-to-speech',
            voiceId: 'zh_female_xiaohe_uranus_bigtts',
            speakerVoice: 'zh_female_xiaohe_uranus_bigtts',
            audioTrackKind: 'voiceover',
            dialogueText: '别在下一站下车……站台玻璃里倒映的，不是你的影子。',
            prompt: '别在下一站下车……站台玻璃里倒映的，不是你的影子。',
          },
        },
        {
          id: 'mc2-editor',
          type: 'editor',
          position: { x: 1470, y: 240 },
          data: {
            label: '竖屏成片输出',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio: '9:16',
            resolution: '1080p',
          },
        },
      ],
      edges: [
        { id: 'mc2e-1', source: 'mc2-premise', target: 'mc2-img-1' },
        { id: 'mc2e-2', source: 'mc2-img-1', target: 'mc2-vid-1' },
        { id: 'mc2e-3', source: 'mc2-premise', target: 'mc2-tts' },
        { id: 'mc2e-4', source: 'mc2-vid-1', target: 'mc2-editor' },
        { id: 'mc2e-5', source: 'mc2-tts', target: 'mc2-editor' },
      ],
    }),
  },
];
