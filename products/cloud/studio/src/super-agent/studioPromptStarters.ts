import { HOME_PLACEHOLDER_PROMPTS } from './homePlaceholderPrompts';
import type { DesignScenarioId } from '../../../shared/design-project';
import { normalizeStudioLocale } from '../../../shared/studio-locale';
import { translate, type Locale, type Translate } from '../i18n/messages';
import { gamePreviewUrl } from '../motion/game/gamePreviewUrl';
import aestheticsPoster from './art/example-aesthetics.webp';
import driftPoster from '../../../templates/games/apex-drift-3d/cover.webp';
import brandSitePreview from './art/example-brand.webp';
import velarCover from './starter-thumbs/velar.webp';
import productDetailPreview from './art/example-detail.webp';
import headphoneCover from './art/home-launch.webp';
import type { MotionPresetOptions } from './ModeComposerControls';
import gameRacingArt from '../motion/game/art/genre-home-racing.webp';
import gameShooterArt from '../motion/game/art/genre-home-shooter.webp';
import gameCasualArt from '../motion/game/art/genre-home-casual.webp';
import apexDriftCover from './starter-thumbs/apex-drift-3d.webp';
import archeroBowCover from './starter-thumbs/archero-bow-legend.webp';
import watermelonMergeCover from './starter-thumbs/watermelon-merge-3d.webp';
import ninjaParkourCover from './starter-thumbs/ninja-parkour-run.webp';
import settingCyberpunkArt from '../motion/game/art/setting-cyberpunk.webp';
import settingFantasyArt from '../motion/game/art/setting-fantasy.webp';
import styleAnimeArt from '../motion/game/art/style-anime.webp';
import seedanceHeroArt from './starter-thumbs/launch-film.webp';
import gptImageHeroArt from './starter-thumbs/brand-site.webp';
import magi2PlanetArt from '../motion/black-friday-modal/magi2-planet-poster.webp';
import bfHeroArt from '../motion/bf-upgrade-background.webp';
import { aestheticsTemplate, motionBrief, motionCards, type MotionScene } from './motionStarterCards';
import saImageArt from '../motion/scene-art/super-agent/image.webp';
import saAudioArt from '../motion/scene-art/super-agent/audio.webp';
import komonaSunsetArt from '../motion/scene-art/komona-sunset.webp';
import sofaRelightArt from '../motion/scene-art/sofa-relight.webp';

declare const __STUDIO_PREVIEW_URLS__: Record<string, string>;
// Keep lookups literal so Rollup can drop the rest of the preview catalog.
// Silent 512×288 rendition of Lovable's Aesthetics.
const launchPreviewUrl = import.meta.env.DEV
  ? '/preview-media/example-aesthetics.mp4'
  : __STUDIO_PREVIEW_URLS__['example-aesthetics.mp4'];
// Recorded from the Velar prototype so hovering never loads its five gallery videos.
const velarPreviewUrl = import.meta.env.DEV
  ? '/preview-media/example-velar.mp4'
  : __STUDIO_PREVIEW_URLS__['example-velar.mp4'];

export type PromptStarterStudio =
  | 'default'
  | 'game'
  | 'motion'
  | 'design'
  | 'image'
  | 'video'
  | 'music'
  | 'sfx'
  | 'speech';

export interface StudioPromptStarter {
  id: string;
  label: string;
  hint: string;
  prompt: string;
  coverUrl: string;
  motionOptions?: MotionPresetOptions;
  motionScene?: MotionScene;
  filmFrames?: [string, string, string];
  /** Optional built-in playable game template id attached for instant project remixing. */
  gameTemplateId?: string;
  projectTemplate?:
    | { kind: 'motion-template'; id: string; title: string }
    | { kind: 'design-template'; id: string; title: string; scenario: DesignScenarioId };
  preview?: { poster?: string; video?: string; aspect: 'portrait' | '4:5' | 'landscape' | 'desktop' | 'mobile' };
}

interface LocalizedFeaturedCard extends Omit<StudioPromptStarter, 'label' | 'hint' | 'prompt'> {
  en: { label: string; hint: string; prompt: string };
  zh?: { label: string; hint: string; prompt: string };
  /** Proper-noun hints (e.g. brand + work title) kept literal across locales. */
  literalHint?: boolean;
}

interface LocalizedInspirationPool {
  en: readonly string[];
  zh: readonly string[];
}

// Keep this unclassified example separate from the four curated cards per scene.
export function getMotionProductPromotion(t: Translate): StudioPromptStarter {
  return {
    id: 'motion-featured-promo',
    projectTemplate: aestheticsTemplate,
    coverUrl: aestheticsPoster,
    preview: {
      aspect: 'landscape',
      video: 'https://r.open-design.ai/files/4809294d3cc0fe08f51909002ccf415d64d1334609088bd67d5dcac52851e1b7',
    },
    motionOptions: { motionEngine: 'motion', motionAspect: '16:9', motionDuration: '54.25s', motionFps: '30fps', motionStyle: 'product' },
    label: t('Product promotion'),
    hint: t('Cut between colorful shapes and animated type, then show how one idea becomes a finished design.'),
    prompt: t('Create a 54-second opening film for my product launch in 16:9, inspired by Lovable’s “Aesthetics”. Open with a question. Cut to the beat between orange, pink and blue geometric gradients, close-ups of textures and animated typography. Slow down to show someone typing a brief, choosing a design and refining it with annotations. Reveal the finished work and answer the opening question with the brand tagline.'),
  };
}

/**
 * Curated 4 high-CTR featured cards per studio (shown beneath the composer).
 * Uses top designer-crafted covers and distinct prompts that never overlap with RANDOM_INSPIRATIONS.
 */
const FEATURED_CARDS: Record<Exclude<PromptStarterStudio, 'motion'>, readonly LocalizedFeaturedCard[]> = {
  default: [
    {
      id: 'default-featured-drift',
      coverUrl: apexDriftCover,
      gameTemplateId: 'apex-drift-3d',
      preview: { poster: driftPoster, video: gamePreviewUrl('apex-drift-3d'), aspect: 'portrait' },
      en: {
        label: 'Apex Drift 3D game',
        hint: 'Dodge traffic and chain drifts',
        prompt: 'Build a portrait 3D drift racer for mobile. Steer with one finger from a top-down view, dodge traffic and collect stars. Reward consecutive drifts with a score multiplier and show a one-tap restart when the run ends.',
      },
    },
    {
      id: 'default-featured-launch-film',
      projectTemplate: aestheticsTemplate,
      coverUrl: aestheticsPoster,
      // Keep the 4.31s thumbnail out of the film's opening sequence.
      preview: { video: launchPreviewUrl, aspect: 'landscape' },
      literalHint: true,
      en: {
        label: 'Product launch film',
        hint: 'Lovable · Aesthetics',
        prompt: 'Create a 54-second opening film for my product launch in 16:9, inspired by Lovable’s “Aesthetics”. Open with a question. Cut to the beat between orange, pink and blue geometric gradients, close-ups of textures and animated typography. Slow down to show someone typing a brief, choosing a design and refining it with annotations. Reveal the finished work and answer the opening question with the brand tagline.',
      },
    },
    {
      id: 'default-featured-ai-site',
      coverUrl: velarCover,
      projectTemplate: { kind: 'design-template', id: 'velar-luxury-real-estate', title: 'Velar Luxury Real Estate', scenario: 'prototype' },
      preview: { poster: brandSitePreview, video: velarPreviewUrl, aspect: 'desktop' },
      en: {
        label: 'Interactive brand site',
        hint: 'Velar · Luxury real estate',
        prompt: 'Build an interactive brand site for Velar, a luxury real estate firm. Open with a red building against a pale blue sky and oversized black type. As visitors scroll, bring the building forward and reveal the brand story and animated figures. Expand property videos on hover and let visitors tap to explore them on mobile.',
      },
    },
    {
      id: 'default-featured-product-detail',
      coverUrl: headphoneCover,
      preview: { poster: productDetailPreview, aspect: 'mobile' },
      en: {
        label: 'Product detail page',
        hint: 'Browse photos, choose a color and buy',
        prompt: 'Design a mobile product detail page for Aura Pro noise-cancelling headphones. Lead with a black and gold product gallery and a $249 sale price, down from $299. Highlight active noise cancellation and 60-hour battery life. Let shoppers swipe through photos, select a color, check specs and use a sticky Buy now button.',
      },
    },
  ],
  game: [
    {
      id: 'game-featured-racing',
      coverUrl: apexDriftCover,
      gameTemplateId: 'apex-drift-3d',
      en: {
        label: 'Apex Drift 3D',
        hint: '3D racer template · instant remix',
        prompt: 'Remix this 3D drift racer template into a midnight neon highway with near-miss nitro multipliers, rival cars, glowing tail-light trails, and 9:16 touch controls.',
      },
      zh: {
        label: '极速漂移 3D',
        hint: '3D 赛车模板 · 改赛道即玩',
        prompt: '基于这个 3D 漂移赛车模板，改成午夜霓虹高速赛道，加入贴车氮气倍率、对手超车、发光尾灯拖尾，适配 9:16 竖屏单指操控。',
      },
    },
    {
      id: 'game-featured-shooter',
      coverUrl: archeroBowCover,
      gameTemplateId: 'archero-bow-legend',
      en: {
        label: 'Archero Legend',
        hint: 'Roguelike template · instant remix',
        prompt: 'Remix this roguelike shooter template into a fast-paced neon dungeon where defeated enemies drop split-shot and shield power-ups leading into a boss fight.',
      },
      zh: {
        label: '弓箭弹幕',
        hint: '弹幕肉鸽模板 · 改技能即玩',
        prompt: '基于这个弓箭射击肉鸽模板，改成快节奏霓虹地牢爽游，击倒敌人掉落分裂弹幕与护盾技能，最终迎战关底 Boss。',
      },
    },
    {
      id: 'game-featured-casual',
      coverUrl: watermelonMergeCover,
      gameTemplateId: 'watermelon-merge-3d',
      en: {
        label: 'Mega Melon 3D',
        hint: '3D merge template · instant remix',
        prompt: 'Remix this 3D physics merge template with juicier bouncy collisions, chain-combo burst animations, cheerful sound cues, and a daily best score.',
      },
      zh: {
        label: '合成大西瓜',
        hint: '3D 合成模板 · 换主题即玩',
        prompt: '基于这个 3D 物理合成模板，优化 Q 弹碰撞动画、连锁合成爆分特效、清脆音效和每日最高分挑战。',
      },
    },
    {
      id: 'game-featured-platformer',
      coverUrl: ninjaParkourCover,
      gameTemplateId: 'ninja-parkour-run',
      en: {
        label: 'Ninja Dash',
        hint: '3D runner template · instant remix',
        prompt: 'Remix this 3D ninja runner template into a cyber rooftop nightscape with crisp double-jump, air-dash rings, coin combos, and 3 neon stages.',
      },
      zh: {
        label: '忍者跑酷',
        hint: '3D 跑酷模板 · 改关卡即玩',
        prompt: '基于这个 3D 忍者跑酷模板，改成赛博霓虹屋顶夜景，加入二段跳冲刺光环、连击金币和 3 个递进难度关卡。',
      },
    },
  ],
  design: [
    {
      id: 'design-featured-landing',
      coverUrl: gptImageHeroArt,
      en: {
        label: 'AI landing',
        hint: 'Dark sleek · pricing & CTA',
        prompt: 'Design a flagship AI product landing page with a dramatic dark hero, 3 interactive capability cards, transparent pricing tiers, and FAQ.',
      },
      zh: {
        label: 'AI 官网',
        hint: '暗黑科技 · 卖点与定价表',
        prompt: '设计一个旗舰级暗黑科技 AI 产品官网，强视觉主 Hero、3 张交互能力卡片、清晰套餐定价与 FAQ。',
      },
    },
    {
      id: 'design-featured-portfolio',
      coverUrl: saImageArt,
      en: {
        label: 'Portfolio',
        hint: 'Editorial grid · hover preview',
        prompt: 'Design an editorial creative studio portfolio website with an asymmetric masonry showcase, smooth hover previews, and a clean project inquiry drawer.',
      },
      zh: {
        label: '作品集',
        hint: '杂志画廊 · 悬停预览',
        prompt: '设计一个杂志风创意工作室作品集官网，错落画廊网格、丝滑悬停预览与简洁合作预约入口。',
      },
    },
    {
      id: 'design-featured-deck',
      coverUrl: bfHeroArt,
      en: {
        label: 'Pitch deck',
        hint: '8 slides · story & metrics',
        prompt: 'Create an 8-slide investor pitch deck in a bold modern dark theme covering market gap, live product showcase, traction charts, and 12-month roadmap.',
      },
      zh: {
        label: '路演 PPT',
        hint: '8 页高质感 · 故事与数据',
        prompt: '做一套 8 页现代深色融资路演 PPT，完整覆盖市场机会、产品演示、核心增长数据与 12 个月路线图。',
      },
    },
    {
      id: 'design-featured-app',
      coverUrl: sofaRelightArt,
      en: {
        label: 'Focus app',
        hint: 'Live timer · cozy stats',
        prompt: 'Build a warm minimalist Pomodoro focus web app with ambient mode toggles, task checklist, satisfying completion sounds, and a daily streak chart.',
      },
      zh: {
        label: '专注应用',
        hint: '实时计时 · 清单与打卡',
        prompt: '做一个温暖极简的互动番茄钟网页应用，支持氛围模式切换、待办清单、完成提示音与每日专注打卡统计。',
      },
    },
  ],
  image: [
    {
      id: 'image-featured-cyberpunk',
      coverUrl: settingCyberpunkArt,
      en: {
        label: 'Cyberpunk rain alley',
        hint: '35mm film · neon reflection',
        prompt: 'Silver sports car parked in a rain-slicked neon Tokyo alley at night, vivid puddle reflections, 35mm anamorphic lens, teal and amber cinematic contrast.',
      },
      zh: {
        label: '赛博雨夜街头',
        hint: '35mm 胶片 · 霓虹水面倒影',
        prompt: '雨夜霓虹东京巷口，银色跑车停在反光积水旁，35mm 宽银幕胶片质感，青橙冷暖电影光影对比，超清细节。',
      },
    },
    {
      id: 'image-featured-anime',
      coverUrl: styleAnimeArt,
      en: {
        label: 'Anime fantasy key art',
        hint: 'Studio grade · dramatic sky',
        prompt: 'High-craft anime key visual of a young adventurer standing on a floating sky cliff at golden sunset, wind-swept cloak, glowing ruins in the distance.',
      },
      zh: {
        label: '二次元幻想主视觉',
        hint: '番剧海报级 · 落日浮空岛',
        prompt: '番剧海报级二次元主视觉，少年冒险者站在落日金色浮空悬崖边，披风猎猎飞扬，远处是发光天空遗迹。',
      },
    },
    {
      id: 'image-featured-editorial',
      coverUrl: gptImageHeroArt,
      en: {
        label: 'Luxury product shoot',
        hint: 'Studio light · travertine',
        prompt: 'Sculptural frosted amber perfume bottle on natural travertine stone, warm morning sunlight through palm fronds, ultra-clean luxury editorial photography.',
      },
      zh: {
        label: '高定商业产品大片',
        hint: '棚拍光影 · 天然洞石质感',
        prompt: '雕塑感磨砂琥珀香水瓶置于天然洞石台面，晨光透过棕榈叶洒下柔和阴影，高定杂志级商业静物摄影。',
      },
    },
    {
      id: 'image-featured-fantasy',
      coverUrl: settingFantasyArt,
      en: {
        label: 'Mythic world concept',
        hint: 'Game art · volumetric rays',
        prompt: 'Epic fantasy citadel carved into a misty waterfall mountain, glowing crystal bridges, volumetric golden sunbeams, AAA game environment concept art.',
      },
      zh: {
        label: '史诗奇幻概念场景',
        hint: '3A 游戏美术 · 体积圣光',
        prompt: '建在云雾瀑布巨峰之上的史诗奇幻主城，发光水晶长桥与金色体积阳光，3A 级游戏场景概念原画。',
      },
    },
  ],
  video: [
    {
      id: 'video-featured-cinematic',
      coverUrl: seedanceHeroArt,
      en: {
        label: 'Canyon FPV flythrough',
        hint: 'Photoreal · golden mist',
        prompt: 'FPV drone gliding smoothly through a sun-drenched misty prehistoric canyon, golden sunbeams piercing ancient moss cliffs, photorealistic cinema camera.',
      },
      zh: {
        label: '峡谷 FPV 穿越镜头',
        hint: '电影写实 · 金色晨雾',
        prompt: 'FPV 无人机丝滑俯冲穿越晨雾弥漫的远古青苔大峡谷，金色丁达尔阳光穿透绝壁，电影级写实镜头。',
      },
    },
    {
      id: 'video-featured-planet',
      coverUrl: magi2PlanetArt,
      en: {
        label: 'Orbital sunrise shot',
        hint: 'Sci-fi 4K · slow push-in',
        prompt: 'Slow cinematic camera push-in toward a luminous blue planet rising over a sleek orbital station horizon, volumetric starlight and subtle lens flare.',
      },
      zh: {
        label: '星际轨道日出镜头',
        hint: '科幻 4K · 缓慢推进',
        prompt: '镜头缓慢推近，湛蓝星球在空间站地平线缓缓升起，体积星光与柔和光学炫光，科幻大片质感。',
      },
    },
    {
      id: 'video-featured-drift',
      coverUrl: gameRacingArt,
      en: {
        label: 'Neon rain drift shot',
        hint: 'Slow-mo · lens splash',
        prompt: 'Low-angle tracking shot of a sports car drifting through a rain-soaked neon street at night, water spray hitting the lens, anamorphic slow motion.',
      },
      zh: {
        label: '霓虹雨夜低机位漂移',
        hint: '慢动作 · 水花溅射镜头',
        prompt: '超低机位跟拍跑车在雨夜霓虹街头甩尾漂移，水花飞溅镜头，变形宽银幕炫光与电影慢动作。',
      },
    },
    {
      id: 'video-featured-sunset',
      coverUrl: komonaSunsetArt,
      en: {
        label: 'Golden coast aerial',
        hint: 'Warm film · gentle waves',
        prompt: 'Warm 35mm aerial dolly shot sweeping over a golden sunset coastline as turquoise waves roll onto volcanic sand, dreamy travel cinema aesthetic.',
      },
      zh: {
        label: '落日海岸航拍大片',
        hint: '胶片暖调 · 海浪推进',
        prompt: '温暖 35mm 胶片质感航拍掠过金色落日海岸线，碧蓝海浪轻拍黑色火山沙滩，治愈系旅行电影美学。',
      },
    },
  ],
  music: [
    {
      id: 'music-featured-lofi',
      coverUrl: saAudioArt,
      en: {
        label: 'Lo-fi Tokyo night',
        hint: 'Warm keys · 85 BPM',
        prompt: 'Lo-fi synthwave instrumental for a late-night train ride through Tokyo, warm electric piano chords, soft vinyl crackle, relaxed 85 BPM beat.',
      },
      zh: {
        label: 'Lo-fi 东京夜车',
        hint: '温暖电钢琴 · 85 BPM',
        prompt: '东京深夜电车主题 Lo-fi 合成器纯音乐，温暖电钢琴和弦、轻微黑胶底噪与舒缓 85 BPM 节拍。',
      },
    },
    {
      id: 'music-featured-boss',
      coverUrl: gameShooterArt,
      en: {
        label: 'Arcade boss anthem',
        hint: '8-bit electro · 140 BPM',
        prompt: 'High-energy chiptune electro boss battle theme with punchy 8-bit synth leads, driving bassline, and exciting 140 BPM arcade rhythm.',
      },
      zh: {
        label: '街机 Boss 战电音',
        hint: '高燃 8-bit · 140 BPM',
        prompt: '高燃 8-bit 电子游戏 Boss 战配乐，犀利合成器主旋律、动感贝斯线与 140 BPM 紧迫节奏。',
      },
    },
    {
      id: 'music-featured-folk',
      coverUrl: komonaSunsetArt,
      en: {
        label: 'Sunlit acoustic folk',
        hint: 'Fingerpicked · cozy',
        prompt: 'Warm acoustic indie-folk instrumental with fingerpicked guitar, gentle upright bass, and bright sunlit campfire atmosphere.',
      },
      zh: {
        label: '清晨木吉他民谣',
        hint: '指弹吉他 · 阳光治愈',
        prompt: '温暖清晨指弹木吉他独立民谣纯音乐，轻柔低音提琴铺底，阳光治愈氛围。',
      },
    },
  ],
  sfx: [
    {
      id: 'sfx-featured-coin',
      coverUrl: gameCasualArt,
      en: {
        label: 'Arcade coin combo',
        hint: 'Rising chime · crisp',
        prompt: 'Crisp retro arcade coin pickup sound with a rising sparkling chime combo effect, clean studio finish.',
      },
      zh: {
        label: '街机连击金币',
        hint: '清脆递升 · 游戏拾取音',
        prompt: '清脆复古街机拾取金币音效，带音调递升的闪耀连击尾音，干净无杂音。',
      },
    },
    {
      id: 'sfx-featured-shield',
      coverUrl: gameShooterArt,
      en: {
        label: 'Sci-fi energy shield',
        hint: 'Crystalline whoosh',
        prompt: 'Futuristic sci-fi energy shield activation whoosh with harmonic crystalline hum and subtle sub-bass thump.',
      },
      zh: {
        label: '科幻护盾开启',
        hint: '能量谐波 · 低频脉冲',
        prompt: '未来科幻能量护盾启动音效，清澈晶莹谐波伴随低频脉冲收尾。',
      },
    },
    {
      id: 'sfx-featured-rain',
      coverUrl: saAudioArt,
      en: {
        label: 'Cozy window rain',
        hint: 'Soft evening ambience',
        prompt: 'Gentle evening rain tapping softly on a cozy glass window with distant muted thunder ambience.',
      },
      zh: {
        label: '雨滴敲窗环境音',
        hint: '深夜细雨 · 治愈白噪',
        prompt: '夜晚细雨轻敲玻璃窗的治愈环境音，远处隐约传来柔和闷雷声。',
      },
    },
  ],
  speech: [
    {
      id: 'speech-featured-keynote',
      coverUrl: seedanceHeroArt,
      en: {
        label: 'Keynote launch intro',
        hint: 'Confident studio voice',
        prompt: 'Welcome to the future of creation. Turn one simple sentence into a playable game, a motion film, or a live website—in minutes.',
      },
      zh: {
        label: '新品发布会开场',
        hint: '大气稳重 · 发布会旁白',
        prompt: '欢迎来到创作的新时代。只需一句话，就能在几分钟内把灵感变成可玩的游戏、动效短片或可发布网站。',
      },
    },
    {
      id: 'speech-featured-trailer',
      coverUrl: gameShooterArt,
      en: {
        label: 'Game trailer voice',
        hint: 'Energetic announcer',
        prompt: 'Three waves. One ship. Zero mercy. Power up your shields and survive the neon galaxy!',
      },
      zh: {
        label: '游戏预告片播报',
        hint: '热血节奏 · 预告片配音',
        prompt: '三波强敌，一艘孤舰，绝不手软。启动护盾，在霓虹星际中杀出重围！',
      },
    },
    {
      id: 'speech-featured-story',
      coverUrl: komonaSunsetArt,
      en: {
        label: 'Cozy story intro',
        hint: 'Warm soothing tone',
        prompt: 'On a quiet little island beyond the clouds, every tiny seed hides a warm lantern waiting to glow.',
      },
      zh: {
        label: '治愈故事导语',
        hint: '温柔舒缓 · 故事开场',
        prompt: '在云端尽头的一座安静小岛上，每一颗小小的种子里，都藏着一盏等待点亮的温暖灯火。',
      },
    },
  ],
};

// The creation home rotates 9 high-conversion starter examples aligned 1:1 with bundled projects
// (plus 1 zero-cost brainstorming starter), re-exported from shared/home-placeholder-prompts.ts.
export { HOME_PLACEHOLDER_PROMPTS };
/** Controlled snake_case tracking IDs paired 1:1 with HOME_PLACEHOLDER_PROMPTS. */
export const HOME_PLACEHOLDER_IDS: readonly string[] = [
  'home_x_pitch_deck',
  'home_x_live_dashboard',
  'home_x_social_carousel',
  'home_x_product_highlight_video',
  'home_x_vertical_promo',
  'home_x_gold_miner_game',
  'home_x_brand_site',
  'home_x_data_story_motion',
  'home_x_starter_ideas',
];

/** Controlled snake_case tracking IDs paired 1:1 with RANDOM_INSPIRATIONS.default. */
export const DEFAULT_RANDOM_INSPIRATION_IDS: readonly string[] = [
  'chat_viral_ideas',
  'chat_capabilities',
  'chat_hook_breakdown',
  'demo_swiss_deck',
  'demo_social_analytics',
  'demo_social_carousel',
  'demo_saas_landing',
  'demo_motion_slides',
  'demo_motion_serum',
  'demo_roguelike_game',
];

/** Canonical English Motion Studio placeholder prompts aligned 1:1 with local MP4 starter projects. */
export const MOTION_PLACEHOLDER_PROMPTS: readonly string[] = [
  'Make a 12s sleek product highlight motion video for flagship headphones',
  'Make a 12s 9:16 vertical product promo reel with punchy kinetic captions',
  'Make a 15s editorial animated data story video with smooth chart reveals',
];

export function resolveStarterLocale(locale?: string): Locale {
  return normalizeStudioLocale(locale);
}

export function getMotionSceneTabs(locale: string) {
  const resolved = resolveStarterLocale(locale);
  const t = (key: string) => translate(resolved, key);
  return [
    { scene: 'explain' as const, icon: 'slideshow-line', label: t('Product explainer'),
      prompt: t('Show the core feature in three steps. Zoom in on each action and caption the result.') },
    { scene: 'launch' as const, icon: 'film-line', label: t('Product launch'),
      prompt: t('Pull back from a material detail to reveal the product, highlight three benefits, then show its name and launch date.') },
    { scene: 'social' as const, icon: 'smartphone-line', label: t('Social promo'),
      prompt: t('In a 9:16 vertical video, open with a question, cut between event highlights on the beat, and end with a booking invitation.') },
    { scene: 'logo' as const, icon: 'sparkling-line', label: t('Logo animation'),
      prompt: t('Draw geometric lines together into the brand logo, sweep light along its edges, and hold it in the center.') },
    { scene: 'type' as const, icon: 'font-size', label: t('Kinetic type'),
      prompt: t('Bring bold black and white type in word by word on the beat. Emphasize key words with scale and offset layouts.') },
  ];
}

export function getMotionPlaceholderPrompts(t: Translate): readonly string[] {
  return MOTION_PLACEHOLDER_PROMPTS.map(prompt => t(prompt));
}

export function getCanvasPlaceholderPrompts(t: Translate): readonly string[] {
  return [
    t('Draw a watercolor of an orange cat asleep on a windowsill in the afternoon sun.'),
    t('Generate a 5-second video following a white horse as it splashes through the surf at sunset.'),
    t('Create a loop of soft rain tapping on a tent, with distant thunder.'),
    t('Create a close-up photo of a glass perfume bottle casting rainbow reflections on white silk.'),
    t('Generate a 6-second video of a paper boat drifting through a moonlit city of paper.'),
    t('Compose a gentle piano and guitar instrumental for a seaside morning.'),
  ];
}

export function getCanvasRandomInspirations(t: Translate): readonly string[] {
  return [
    t('Draw a square album cover with a blue whale floating above city rooftops at dusk. Use grainy pastels and leave space for the title.'),
    t('Create a vertical food photo of a sliced blood orange on crushed ice. Light the fruit from behind so the flesh glows.'),
    t('Illustrate a tiny bakery inside a tree trunk. Show a hedgehog pulling bread from the oven in warm, golden light.'),
    t('Generate a 5-second macro video of a dewdrop rolling off a leaf in slow motion. Keep the forest softly blurred.'),
    t('Generate an 8-second vertical video. Follow a red tram around a bend until the sea comes into view.'),
    t('Create a 6-second stop-motion video of a clay egg cracking open and a tiny green dragon peeking out.'),
    t('Create a 3-second sound effect of a glass marble rolling across wood and dropping into a ceramic bowl.'),
    t('Compose a 20-second instrumental loop for a rainy café scene with soft electric piano and brushed drums.'),
    t('Generate a warm, unhurried voiceover saying “The last train has left. The adventure begins here.”'),
  ];
}

export function getHomePlaceholderPrompts(locale: string, translateFn?: Translate): readonly string[] {
  const resolved = resolveStarterLocale(locale);
  const tr = (key: string) => (translateFn ? translateFn(key) : translate(resolved, key));
  return HOME_PLACEHOLDER_PROMPTS.map(tr);
}

// Each studio also uses its random inspiration pool for placeholders outside the creation home.
export const RANDOM_INSPIRATIONS: Record<PromptStarterStudio, LocalizedInspirationPool> = {
  default: {
    zh: [
      '我还没想好做什么，给我 3 个不同方向的低门槛点子（1 个高颜值 PPT/网页、1 个 10 秒酷炫动效、1 个 2D 可玩小游戏），一句话讲清亮点，让我挑一个直接开始。',
      '用 3 句话告诉我你能帮我做哪些作品（可编辑 PPT、网站看板、动效视频、2D 小游戏），并按最容易出效果的顺序，推荐 1 个 2 分钟就能上手的起步点子。',
      '挑 1 款最近很火的产品发布片或轻量 2D 小游戏，拆解它最抓人的前 5 秒设计，再给我 1 个能在这里快速复刻的微创新方向。',
      '做一套瑞士国际网格风格的高管战略汇报 PPT，视觉层级清晰并自带演讲备注。',
      '做一个可交互的社媒增长与内容数据分析看板，含核心渠道指标卡与趋势图。',
      '做一组 3 张强节奏杂志风社媒滑动图卡，大标题醒目且文字全可二次编辑。',
      '设计一个简洁高转化的 SaaS 产品官网落地页，含首屏卖点、核心功能网格与定价入口。',
      '做一条 15 秒 AI 演示卡片转场产品介绍动效，画面干净并带节奏字幕。',
      '做一条 12 秒护肤新品发布展示短片，突出核心成分卖点与高级质感。',
      '做一个 2D 竖屏弹幕肉鸽生存小游戏，躲避满屏弹幕并在波次结束三选一升级。',
    ],
    en: [
      'I’m not sure what to make yet. Give me 3 low-effort, high-impact ideas (1 deck or site, 1 slick 10s motion clip, 1 playable 2D game) in one line each so I can pick one to start.',
      'In 3 short bullets, show me what you can build (editable decks, sites, motion videos, 2D games) and recommend one 2-minute starter idea ranked by how fast it delivers a wow result.',
      'Pick 1 trending product launch film or casual 2D game, break down its first-5-second hook, and suggest 1 quick twist I can recreate here.',
      'Build an executive Swiss-grid strategy presentation deck with clear visual hierarchy and speaker notes.',
      'Build an interactive social media growth & analytics dashboard with channel KPIs and charts.',
      'Design a 3-slide editorial social media carousel with bold rhythm and fully editable typography.',
      'Design a clean SaaS product landing page with hero messaging, feature grid, and pricing CTA.',
      'Make a 15s animated AI slides product demo video with clean card transitions and captions.',
      'Make a 12s sleek skincare product launch motion clip highlighting hero ingredients and texture.',
      'Build a playable 2D bullet-dodge roguelike mini-game with wave survival and upgrade picks.',
    ],
  },
  game: {
    zh: [
      '做一个经典黄金矿工解压小游戏，带物理抓钩手感、宝石倍率与连击计分。',
      '做一个 2D 竖屏弓箭弹幕肉鸽小游戏，风筝走位自动射击并随机三选一强化技能。',
      '做一个快节奏 2D 弹幕割草生存小游戏，操控角色躲避满屏弹幕并一路升级装备。',
      '做一个霓虹配色解压打砖块小游戏，带连击加速、清脆碰撞音效和道具掉落。',
      '做一个治愈系猫咪海湾钓鱼小游戏，看准时机下钩拉杆收集稀有鱼类图鉴。',
      '做一个像素风街机打飞机闯关游戏，支持单指滑动躲弹幕、吃火力升级迎战关底 Boss。',
      '做一个复古 2D 地牢刷宝小游戏，2 分钟一局、每波结束随机三选一词条爽快割草。',
      '做一个极简几何塔防小游戏，拖拽部署激光塔、冰冻塔和连锁闪电塔守卫基地。',
      '做一个单指重力反转跑酷小游戏，点屏幕上下翻转重力，躲避激光门和移动尖刺。',
      '做一个霓虹贪吃蛇进化小游戏，吃下能量豆触发冲刺加速并留下彩虹连击尾迹。',
    ],
    en: [
      'Build a playable Gold Miner arcade game with claw physics, gem multipliers, and combo scores.',
      'Build a 2D portrait archer roguelike where you dodge waves, auto-fire arrows, and pick 3-choice upgrades.',
      'Build a fast-paced 2D bullet-dodge horde survivor with tight movement and satisfying level-up perks.',
      'Build a crisp neon brick-breaker arcade game with combo multipliers, punchy hits, and power-up drops.',
      'Build a cozy Kitty Fishing Bay mini-game with timing-based casts and a collectible fish logbook.',
      'Build a pixel arcade space shooter with one-finger bullet dodging, weapon power-ups, and a boss wave.',
      'Build a snappy 2D dungeon roguelike with 3-choice skill cards after every wave and punchy 2-minute runs.',
      'Create a sleek geometric tower defense game with laser, frost, and chain-lightning turrets.',
      'Build a one-tap gravity-flip runner where tapping inverts floor and ceiling through laser gates.',
      'Build a neon evolution snake game with boost dashes, energy orbs, and rainbow trail multipliers.',
    ],
  },
  motion: {
    zh: [
      '做一段 5 秒强对比动态大字卡点开场，高反差粗体标题踩鼓点快切入场。',
      '做一条 15 秒 AI 演示卡片转场产品介绍动效，画面干净并带节奏字幕。',
      '做一条 12 秒护肤新品发布展示短片，突出核心成分卖点与高级质感。',
      '做一支 10 秒活力活动海报节奏动效，饱满色彩搭配弹性大字吸引点击。',
      '做一段 10 秒交互决策树逻辑拆解动画，步骤连线高亮展开把方案讲透。',
      '做一条 12 秒旗舰耳机新品亮点展示动效，突出外观细节与卖点大字。',
      '做一条 12 秒 9:16 竖屏应用节奏宣传片，大字开场配轻快转场。',
      '做一条 15 秒编辑级动态数据科普短片，折线平滑展开配重点标注。',
      '做一段 10 秒产品前后对比分屏动效：左侧旧流程繁琐，右侧一键自动化完成。',
      '做一支 12 秒播客/口播金句波形短片，声波随节奏跃动并同步突出字幕。',
    ],
    en: [
      'Make a 5-second bold kinetic typography opener with high-contrast headlines hitting on the beat.',
      'Make a 15s animated AI slides product demo video with clean card transitions and captions.',
      'Make a 12s sleek skincare product launch motion clip highlighting hero ingredients and texture.',
      'Make a vibrant 10-second event promo motion poster with energetic color pops and bouncy type.',
      'Make a 10-second animated decision-tree explainer where branches light up step by step.',
      'Make a 12s sleek product highlight motion video for flagship headphones.',
      'Make a 12s 9:16 vertical product promo reel with punchy kinetic captions.',
      'Make a 15s editorial animated data story video with smooth chart reveals.',
      'Make a 10-second split-screen before-and-after workflow clip comparing manual steps vs one-click automation.',
      'Create a 12-second audiogram highlight clip with reactive waveforms and synced punchy captions.',
    ],
  },
  design: {
    zh: [
      '做一套瑞士国际网格风格的高管战略汇报 PPT，视觉层级清晰并自带演讲备注。',
      '做一个极简深色 SaaS 营收与留存实时看板，带交互趋势图表与时间筛选。',
      '做一组 4:5 杂志风小红书社媒卡片：5 个最好上手的 AI 实用小习惯，文字全可改。',
      '设计一个简洁高转化的 SaaS 产品官网落地页，含首屏卖点、功能网格与定价入口。',
      '设计一张竖版 3:4 新品发布视觉海报，杂志感大字排版、强焦点层次与清晰活动信息。',
      '做一个交互式 SaaS 定价对比页面，支持切换月付/年付并实时展示折扣节省金额。',
      '做一套 8 页 Demo Day 融资路演 PPT，覆盖痛点、产品演示、增长指标与路线图。',
      '做一个社媒多渠道内容增长分析看板，含粉丝趋势、爆文排行与转化漏斗。',
      '设计一套 3 张强节奏杂志风社媒滑动图卡，适合干货分享与新品种草。',
      '做一个极简暗黑风品牌发布官网，带滚动叙事动效与预约转化 CTA。',
    ],
    en: [
      'Build an executive Swiss-grid strategy presentation deck with clear visual hierarchy and speaker notes.',
      'Build an interactive dark SaaS team & revenue dashboard with charts and live filters.',
      'Design a 4:5 editorial social carousel: 5 practical AI tips to use today with editable copy.',
      'Design a clean SaaS product landing page with hero messaging, feature grid, and pricing CTA.',
      'Design a vertical 3:4 launch hero poster with bold editorial typography and clear event details.',
      'Build an interactive SaaS pricing comparison page with monthly/annual toggle and live savings.',
      'Build an 8-slide Demo Day fundraising pitch deck covering problem, product, traction, and ask.',
      'Build an interactive social media growth & analytics dashboard with channel KPIs and charts.',
      'Design a 3-slide editorial social media carousel with bold rhythm and editable typography.',
      'Design an interactive dark brand launch website with scroll storytelling and waitlist CTA.',
    ],
  },
  image: {
    zh: [
      '极简高定电商商品主图棚拍：磨砂玻璃精华瓶立于浅灰岩石底座，干净柔和侧光与通透水珠，留白便于加卖点字。',
      '3:4 竖版小红书种草封面质感静物：无线降噪耳机置于胡桃木桌面与手冲咖啡旁，暖晨光自然投影。',
      '跨境电商 3C 旗舰主图：钛金属智能手表悬浮微距特写，深炭灰背景带克制冷光轮廓，超清材质细节。',
      '新消费茶饮新品海报视觉：一杯挂满冰雾的冷萃果茶，冰块飞溅定格，清新青柠与高级通透光感。',
      '极简包豪斯风活动主视觉海报底图，高级克制几何色块、细腻纸张肌理与充裕文字安全区。',
      '潮流 IP 3D 盲盒形象：戴着降噪耳机的呆萌橘猫设计师，磨砂 PVC 材质，干净影棚三点布光。',
      '家居生活方式场景大片：极简奶油风客厅沙发与原木落地灯，午后百叶窗光影洒满空间。',
      '16-bit 精致像素风游戏道具与商店场景插画，暖色壁炉光影与清晰像素层次。',
      '高端礼盒包装展示摄影：哑光黑金烫印礼盒半开置于大理石台面，杂志级商业静物打光。',
      '清透日系美妆氛围大片：樱花光斑映在透明玻璃瓶身，柔和浅粉背景与水润微距质感。',
    ],
    en: [
      'Minimalist luxury e-commerce hero shoot: frosted glass serum bottle on light slate stone, soft studio key light, clean copy space.',
      '3:4 vertical editorial lifestyle still life: wireless ANC headphones beside pour-over coffee on warm walnut wood in morning light.',
      'Flagship 3C product hero macro: brushed titanium smartwatch floating over charcoal backdrop with crisp rim lighting.',
      'Beverage launch key visual: frosty iced citrus brew with frozen splash droplets, crisp studio backlight and clean framing.',
      'Minimalist Bauhaus event poster backdrop with refined geometric blocks, subtle paper grain, and generous title safe space.',
      'Designer 3D vinyl collectible render: cute orange cat wearing studio headphones, matte PVC finish, soft three-point lighting.',
      'Warm Scandinavian living room lifestyle shoot with linen sofa, oak floor lamp, and crisp afternoon venetian-blind shadows.',
      'Crisp 16-bit pixel-art cozy game shop interior with glowing potions, wooden shelves, and warm hearth lighting.',
      'Luxury matte black-and-gold gift box photography half-open on travertine marble, editorial studio lighting.',
      'Airy skincare campaign still life: glass dropper bottle with soft sunlight caustics and clean pastel backdrop.',
    ],
  },
  video: {
    zh: [
      '15 秒高转化新品广告运镜：冰块慢动作坠入冒冷气的冰美式杯中，水雾升腾与琥珀光斑折射，商业大片质感。',
      '电商商品 360° 悬浮展示镜头：旗舰无线耳机在深空暗调背景下缓慢旋转，金属高光沿边缘柔和扫过。',
      '护肤精华液商业微距短片：晶莹精华液滴落于水润花瓣，慢动作激起柔和涟漪，通透棚拍打光。',
      '科技硬件开箱揭晓镜头：极简铝金属机身从暗影中缓缓抬升，屏幕亮起柔光，干净稳重的电影推镜。',
      '生活方式短视频空镜：清晨阳光照进极简咖啡角，手冲壶缓缓注水升起热气，35mm 温暖胶片感。',
      '美食探店爆款前 3 秒镜头：滋滋冒油的铁板料理近景慢动作推进，热气缭绕食欲拉满。',
      '城市品牌宣传片镜头：雨夜霓虹街头的慢动作跟拍，水面倒映绚丽灯光，电影宽银幕质感。',
      '极简建筑光影延时：午后阳光在纯白极简拱廊上缓慢扫过，拉出高级几何光影层次。',
      '治愈系定格动画质感短片：毛毡小猫在落雪窗台边看远处金色烟花点亮夜空。',
      '无人机丝滑穿越镜头：从云雾山脊缓缓拉升俯瞰金色海岸线与盘山公路，旅行大片氛围。',
    ],
    en: [
      '15s luxury beverage commercial shot: ice cubes plunging in slow motion into a frosty iced latte with rising mist and amber bokeh.',
      '360-degree floating product hero shot: flagship wireless headphones rotating slowly over a dark studio stage with soft metallic rim light.',
      'Skincare macro commercial clip: luminous serum drop landing on a dewy petal in crisp slow-motion ripples, clean studio lighting.',
      'Tech hardware reveal dolly shot: sleek anodized aluminum device emerging from dark shadow as its screen glows to life.',
      'Warm 35mm lifestyle B-roll: morning sunlight over a minimalist coffee bar with steam rising from a steady pour-over kettle.',
      'High-CTR 3-second food hook shot: close-up slow push-in on sizzling skillet dish with rising aromatic steam.',
      'Cinematic neon rain-slicked street tracking shot at night with glowing puddle reflections and anamorphic flares.',
      'Minimalist architectural light-and-shadow timelapse sweeping crisp geometric shadows across white concrete arches.',
      'Cozy stop-motion felt short: a tiny cat sitting by a snowy window watching golden fireworks bloom across the night sky.',
      'Smooth aerial drone reveal rising over misty cliffs to uncover a golden sunset coastline and winding road.',
    ],
  },
  music: {
    zh: [
      '轻快高级感科技产品发布会背景音乐，干净电子节拍、晶莹琶音与克制推进感，适合 15–30 秒宣传片。',
      '抖音/小红书爆款种草短视频配乐，明快放克吉他扫弦、轻盈鼓点与抓耳卡点节奏（110 BPM）。',
      '温暖治愈系日常 Vlog 背景钢琴与吉他小品，轻松舒缓不抢人声，适合口播与教程视频。',
      '高燃 2D 街机/肉鸽小游戏循环背景电音，清脆合成器旋律与紧凑 130 BPM 爽快律动。',
      '高级奢品/咖啡生活方式广告爵士纯音乐，温暖贝斯拨弦与柔和鼓刷节奏。',
      '电影感新品揭晓倒计时预告配乐，低频脉冲层层递进并在第 10 秒干净爆发定版。',
      '清新日式 City Pop 复古夏日律动，轻快合成器铜管与明朗节拍，适合文旅与穿搭片。',
      '专注工作/编程伴随 Lo-fi 轻音乐，温暖电钢琴和弦、轻微雨声底噪与舒缓 82 BPM。',
      '紧张悬疑科普/拆解短视频铺底音乐，干净拨弦节拍与滴答律动，拉满好奇心。',
      '节日促销/周年庆欢快节奏纯音乐，明朗铜管与清脆拍手鼓点，瞬间点燃氛围。',
    ],
    en: [
      'Sleek modern tech product-launch background track with crisp minimal beats, sparkling arpeggios, and confident build for 15-30s promos.',
      'Upbeat social promo groove with bright funk guitar strums, snappy drums, and catchy beat-cut hits (110 BPM).',
      'Warm acoustic piano and guitar bed tailored for creator vlogs and tutorials without overpowering voiceover.',
      'Energetic 2D arcade roguelike loop with crisp synth leads and driving 130 BPM momentum.',
      'Sophisticated boutique coffee & lifestyle commercial jazz trio with warm upright bass and brushed snare.',
      'Cinematic product reveal countdown score with pulsing sub-bass rising cleanly into a crisp 10-second impact drop.',
      'Breezy 1980s Japanese City Pop groove with bright synth brass and sunny rhythm for travel and lookbook reels.',
      'Relaxed Lo-fi focus beat with warm electric piano chords, gentle rain texture, and steady 82 BPM sway.',
      'Curious explainer & teardown background underscore with tight pizzicato strings and subtle ticking pulse.',
      'Festive sale & launch celebration track with cheerful claps, bright chords, and uplifting energy.',
    ],
  },
  sfx: {
    zh: [
      '极简 App / 网页按钮点击微交互音效，温润木质轻敲感，干脆高级不刺耳。',
      '短视频大字入场/转场丝滑呼啸音效（Whoosh），干脆利落适合卡点剪辑。',
      '休闲小游戏升级/三选一奖励达成音效，清澈和弦向上绽放带闪耀星尘尾音。',
      '电商大促价格揭晓/弹窗弹出清脆提示音，明亮清透抓注意力。',
      '复古街机拾取金币连击递增音效，清脆有爽感，适合 2D 小游戏。',
      '咖啡倒冰块入杯清脆碰撞与气泡微距环境音，真实立体商业片质感。',
      '科技产品界面展开全息滑动音效，轻盈高频扫描感与干净低频落点。',
      '木质宝箱开启与奖励喷涌音效，先轻响再接清脆金币散落声。',
      '机械键盘利落敲击节奏声，干净近场拾音，适合效率工具与代码演示片。',
      '清晨细雨轻敲玻璃窗的治愈白噪音，柔和连贯可无缝循环。',
    ],
    en: [
      'Minimalist UI button tap micro-interaction sound with a soft tactile wooden click, crisp and gentle.',
      'Clean fast motion-graphics whoosh transition tailored for kinetic typography and beat cuts.',
      'Casual game level-up reward chime blooming upward with shimmering sparkle tail.',
      'Bright crisp pop notification sound for promo price tags and UI callouts.',
      'Crisp retro arcade coin pickup combo with rising pitch steps for 2D mini-games.',
      'Close-mic foley of crystal ice dropping into cold brew coffee with crisp fizz.',
      'Sleek futuristic UI holographic slide open with airy sweep and soft sub-bass landing.',
      'Wooden treasure chest creak opening into a joyful shower of sparkling coins.',
      'Clean mechanical keyboard typing burst recorded close-mic for product & code demos.',
      'Cozy soft rain tapping on a glass window, smooth loopable ambient texture.',
    ],
  },
  speech: {
    zh: [
      '「不用写代码、也不用背提示词，只需一句话，2 分钟就能把灵感做成可编辑 PPT、官网或可玩小游戏。」',
      '「还在花半天手动改 10 版活动海报和短视频？试试把你的商品图直接交给我们，一键批量出成品。」',
      '「各位晚上好，欢迎来到新品发布现场。今晚，我们重新定义从灵感到交付的速度。」',
      '「为什么一到凌晨两点就特别想吃宵夜？30 秒带你用动画看懂大脑里的饥饿素开关。」',
      '「三、二、一，游戏开始！单指走位躲避满屏弹幕，看看你能撑过第几波！」',
      '「一杯好冰美式的秘密，藏在精准萃取、透亮冰块，和按下暂停键的那三分钟里。」',
      '「如果你对着空白画布还没想好做什么，点一下随机灵感，立刻挑一个方向开始。」',
      '「过去这一年，我们把每一个一闪而过的创意都变成了真实作品，感谢一路同行。」',
      '「限时福利提醒：现在注册即可领取新手体验额度，免费定制属于你的第一份专属成品。」',
      '「晚安，愿这座城市安静下来的时候，屏幕前的你也能轻松交付今天最满意的作品。」',
    ],
    en: [
      'No code, no prompt jargon—turn one sentence into an editable deck, live site, or playable game in two minutes.',
      'Still rebuilding ten ad variations by hand? Drop one product photo and ship your entire storefront visual kit in minutes.',
      'Good evening everyone, and welcome to launch night. Tonight, we redefine how fast an idea becomes a finished product.',
      'Ever wonder why late-night cravings hit so hard at 2 AM? Here is the science in twenty seconds.',
      'Three, two, one—go! Weave through the neon bullet storm with one thumb and see how many waves you survive.',
      'The secret to a standout iced latte lies in crisp extraction, clear ice, and one quiet pause in a busy day.',
      'Staring at a blank canvas? Tap Random Inspiration to pick a proven starter and see results in seconds.',
      'Over the past year, every tiny spark turned into something real you could share and ship. Thank you for creating with us.',
      'Sign in now to claim free starter credits and customize your very first deliverable with your own brand and data.',
      'Goodnight—and here is to shipping work you are genuinely proud of, with half the friction.',
    ],
  },
};

export function resolvePromptStarterStudio(
  modeId?: string | null,
  audioSubMode?: string | null,
): PromptStarterStudio | null {
  if (!modeId) return 'default';
  switch (modeId) {
    case 'game':
      return 'game';
    case 'motion':
      return 'motion';
    case 'design':
      return 'design';
    case 'image':
      return 'image';
    case 'video':
    case 'media':
      return 'video';
    case 'audio':
      if (audioSubMode === 'sfx') return 'sfx';
      if (audioSubMode === 'voiceover' || audioSubMode === 'speech') return 'speech';
      return 'music';
    case 'music':
      return 'music';
    case 'sfx':
      return 'sfx';
    case 'speech':
      return 'speech';
    default:
      return null;
  }
}

export function getStudioPromptStarters(
  studio: PromptStarterStudio,
  locale?: string,
  translateFn?: Translate,
): StudioPromptStarter[] {
  const resolved = resolveStarterLocale(locale);
  const isZh = resolved === 'zh-CN';
  const tr = (key: string) => (translateFn ? translateFn(key) : translate(resolved, key));
  if (studio === 'motion') {
    const localize = (key: string) => translateFn
      ? translateFn(key, undefined, 'Motion starter')
      : translate(resolved, key, {}, 'Motion starter');
    return motionCards.map(card => ({ ...card, ...motionBrief(card.projectTemplate.id, localize) }));
  }
  return FEATURED_CARDS[studio].map(({ en, zh, literalHint, ...card }) => {
    if (studio === 'default') {
      return {
        ...card,
        label: tr(en.label),
        hint: literalHint ? en.hint : tr(en.hint),
        prompt: tr(en.prompt),
      };
    }
    if (isZh && zh) {
      return {
        ...card,
        ...zh,
      };
    }
    if (resolved !== 'en') {
      return {
        ...card,
        label: tr(en.label),
        hint: literalHint ? en.hint : tr(en.hint),
        prompt: tr(en.prompt),
      };
    }
    return {
      ...card,
      ...en,
    };
  });
}

export const DESIGN_SCENARIO_INSPIRATIONS: Record<string, LocalizedInspirationPool> = {
  general: {
    zh: [
      '设计一个 AI 产品的极简交互官网首屏，含 Bento 特性网格、实时定价滑块与深浅主题切换。',
      '做一套 8 页新品发布会主题演讲 PPT，深灰极简底色、每页只突出一个核心大数字。',
      '设计一款极简习惯打卡移动应用界面，包含今日进度环、连续打卡徽章和一键打卡微交互。',
      '设计一个现代深色 SaaS 营收与留存经营看板，含 4 张 KPI 指标卡、趋势折线与明细表。',
      '设计一张独立音乐节阵容海报，高对比撞色、大号无衬线演出时间表与二维码购票区。',
      '做一个随鼠标移动实时响应的 3D 粒子星云交互首屏，点击画面触发涟漪扩散与色彩切换。',
    ],
    en: [
      'Design a minimalist interactive AI product landing page with a Bento feature grid, pricing slider, and theme toggle.',
      'Create an 8-slide minimalist keynote deck where each dark-slate slide spotlights one bold metric and visual.',
      'Design a minimalist daily habit-tracker mobile app with progress rings, streak badges, and one-tap check-in.',
      'Design a sleek dark-mode SaaS revenue & retention analytics dashboard with 4 KPI cards and interactive trend chart.',
      'Design an indie music festival lineup poster with high-contrast typography, stage schedule, and ticket QR block.',
      'Build an interactive 3D particle nebula hero canvas that responds to cursor movement with click ripples.',
    ],
  },
  prototype: {
    zh: [
      '设计一个精品手冲咖啡订阅品牌官网，暖米色极简杂志排版，带风味雷达图与订阅盒选择。',
      '做一个交互式 SaaS 定价计算器页面，支持拖动团队人数滑块实时切换月付/年付报价。',
      '做一个高质感独立设计工作室官网，大字首屏、作品筛选标签和可点击的项目详情抽屉。',
      '设计一个面向产品经理的极简路线图看板页面，按「进行中 / 计划中 / 已上线」展示并支持点赞。',
    ],
    en: [
      'Design a warm editorial specialty coffee subscription website with flavor radar charts and a roast cadence picker.',
      'Build an interactive SaaS pricing calculator page with a live seat slider and monthly/annual toggle savings.',
      'Design a minimalist independent studio landing page with bold hero typography, filterable work grid, and project drawer.',
      'Build a clean public product roadmap board with In Progress, Planned, and Shipped columns plus upvote counters.',
    ],
  },
  image: {
    zh: [
      '极简包豪斯几何品牌主视觉海报，红黄蓝撞色块、粗黑无衬线大字与细腻纸张纹理。',
      '高级香氛新品棚拍视觉大片，琥珀色玻璃瓶置于深色玄武岩上，一束暖金侧光穿透水雾。',
      '春日美术馆当代艺术展主视觉，柔和粉绿渐变、雕塑线条剪影与留白精致排版。',
      '未来感透明耳机微距产品渲染图，柔和三点棚拍布光，极简浅灰背景突出材质细节。',
    ],
    en: [
      'Minimalist Bauhaus geometric campaign poster with primary color blocks, bold grotesk typography, and fine paper grain.',
      'Luxury fragrance studio key visual: amber glass bottle on dark basalt stone with a warm golden light beam through mist.',
      'Spring contemporary art exhibition poster with soft sage-blush gradients, sculptural silhouettes, and editorial whitespace.',
      'Macro 3D product render of translucent wireless headphones with soft three-point studio lighting on a clean neutral backdrop.',
    ],
  },
  'mobile-app': {
    zh: [
      '设计一款极简习惯打卡移动应用界面，包含今日进度环、连续打卡徽章和一键打卡微交互。',
      '做一个智能健身计划 App 移动端原型，含训练日历、动作卡片列表和组间倒计时浮层。',
      '设计一款精品旅行行程规划 App，时间轴卡片展示每日景点、天气与地图导航入口。',
      '做一个个人记账与预算分析移动端页面，环形支出占比图、分类明细与快速记一笔弹窗。',
    ],
    en: [
      'Design a minimalist daily habit-tracker mobile app with progress rings, streak badges, and one-tap check-in feedback.',
      'Build a smart workout planner mobile prototype with a training calendar, exercise cards, and rest-timer sheet.',
      'Design a boutique travel itinerary mobile app featuring a day-by-day timeline, weather pills, and map pins.',
      'Build a personal finance & budget mobile screen with a spending donut chart, category feed, and quick-add modal.',
    ],
  },
  deck: {
    zh: [
      '设计一套 8 页新品发布会主题演讲 PPT，深灰极简底色、每页只突出一个核心大数字。',
      '做一套 6 页创业公司 Pre-A 轮融资路演 PPT，覆盖痛点、产品演示、增长曲线和团队介绍。',
      '设计一套季度产品复盘演示文稿，包含核心漏斗转化对比、亮点功能截图和下季路线图。',
      '做一套 AI 工具年度趋势报告 PPT，杂志感图文混排、重点结论高亮与清晰数据图表。',
    ],
    en: [
      'Create an 8-slide minimalist keynote deck where each dark-slate slide spotlights one bold metric and visual.',
      'Design a 6-slide seed-stage startup pitch deck covering problem, product demo, traction curve, and team.',
      'Build a quarterly product review presentation with funnel comparisons, feature spotlights, and next-quarter roadmap.',
      'Design an annual AI trends report deck with editorial typography, key takeaway callouts, and clean data charts.',
    ],
  },
  'web-clone': {
    zh: [
      '复刻极简 SaaS 官网首屏与导航栏，保留清晰留白与 Bento 特性网格，并替换成我的 AI 笔记品牌。',
      '复刻高转化电商产品详情页结构，包含左侧画廊、右侧规格切换与吸底购买栏。',
      '复刻现代开发者文档主页布局，左侧目录树、顶部搜索框和带一键复制的代码示例块。',
      '复刻线性时间轴式更新日志页面，按版本号展示新功能标签、对比图和筛选器。',
    ],
    en: [
      'Recreate a minimalist SaaS homepage hero and Bento feature grid, remixed for my AI notes product brand.',
      'Recreate a high-converting e-commerce product detail layout with gallery switcher, variant pills, and sticky buy bar.',
      'Recreate a modern developer docs landing page with sidebar navigation, search bar, and copyable code snippets.',
      'Recreate a clean changelog timeline page grouped by version badge with feature tags and category filters.',
    ],
  },
  'live-artifact': {
    zh: [
      '设计一个现代深色 SaaS 营收与留存经营看板，含 4 张 KPI 指标卡、趋势折线与明细表。',
      '做一个实时电商大促销售监控看板，支持按小时切换 GMV 曲线、热销商品榜与地区分布。',
      '设计一个产品转化漏斗分析看板，可视化展示访问→注册→首购各环节转化率与流失对比。',
      '做一个 AI 服务 API 用量与延迟监控面板，含 QPS 折线、错误率告警卡和模型费用占比。',
    ],
    en: [
      'Design a sleek dark-mode SaaS revenue & retention analytics dashboard with 4 KPI cards and an interactive trend chart.',
      'Build a live flash-sale commerce monitor with hourly GMV curves, top-SKU leaderboard, and regional breakdown.',
      'Design a product conversion funnel dashboard visualizing visit → signup → purchase rates and drop-off deltas.',
      'Build an AI API usage & latency monitor with QPS sparklines, error-rate status pills, and model cost breakdown.',
    ],
  },
  document: {
    zh: [
      '设计一份单页高级产品设计师简历，双栏清晰信息层级、项目成果指标高亮，支持一键打印。',
      '做一份极简企业季度财务与业务简报文档，包含执行摘要、关键指标表格和重点批注。',
      '设计一份新员工入职指南手册网页版，分阶段清单、常用工具链接和团队联络卡片。',
      '做一份面向客户的 API 接入技术白皮书，带目录锚点、架构示意图和请求响应示例。',
    ],
    en: [
      'Design a crisp one-page senior product designer résumé with clean two-column hierarchy and print-ready styling.',
      'Build an executive quarterly business report document with summary callouts, KPI tables, and margin annotations.',
      'Design a new-hire onboarding handbook page with week-1 checklists, tool links, and team directory cards.',
      'Create a customer-facing API integration whitepaper with anchor TOC, architecture diagram, and payload examples.',
    ],
  },
  poster: {
    zh: [
      '设计一张独立音乐节阵容海报，高对比黑黄撞色、大号无衬线演出时间表与二维码购票区。',
      '做一张精品咖啡馆春季开业活动海报，暖纸质感底色、手冲插画风格与限时买一送一角标。',
      '设计一张独立电影展映周节目单海报，经典胶片格排版、片名排期与影院地址信息。',
      '做一张 AI 开发者黑客松招募海报，深空暗色网格、霓虹渐变主标题和奖金池亮点卡片。',
    ],
    en: [
      'Design an indie music festival lineup poster with high-contrast typography, stage schedule, and ticket QR block.',
      'Create a specialty café spring grand-opening poster with warm paper texture, clean editorial type, and promo badge.',
      'Design an independent film festival program poster with classic filmstrip framing, screening times, and venue info.',
      'Create an AI developer hackathon recruitment poster with a dark grid backdrop, bold headline, and prize callouts.',
    ],
  },
  webgl: {
    zh: [
      '做一个随鼠标移动实时响应的 3D 粒子星云背景，点击画面触发粒子涟漪扩散与色彩切换。',
      '设计一个可拖拽 360° 旋转的液态金属雕塑交互展示页，带环境光反射和材质预设切换。',
      '做一个柔和流动的极光 Shader 交互首屏，滚动页面时极光波纹速度和色温平滑变化。',
      '设计一个 3D 悬浮几何体产品主视觉，支持鼠标视差跟随、线框/实体模式切换。',
    ],
    en: [
      'Build an interactive 3D particle nebula canvas that responds to cursor movement with click ripples and palette toggles.',
      'Design a draggable 360° liquid-metal sculpture showcase with environment reflections and material preset switches.',
      'Create a smooth flowing aurora shader hero where wave speed and color temperature shift as you scroll.',
      'Build a 3D floating geometric product centerpiece with cursor parallax and wireframe/solid view toggle.',
    ],
  },
};

const MOTION_CATEGORY_INSPIRATIONS: Record<string, LocalizedInspirationPool> = {
  launch: {
    zh: [
      '做一支 15 秒新品发布开场大片：黑金渐变背景、居中大字弹性入场，最后揭晓核心产品与标语。',
      '做一个 3D 悬浮手机应用亮点展示，3 个核心界面卡片依次弹出并高亮微交互。',
      '做一段 12 秒 AI 产品重磅更新预告片，快节奏卡点切镜展示 3 个全新能力。',
    ],
    en: [
      'Create a 15-second product launch opener with dark-gold gradients, punchy headline reveals, and a bold tagline lockup.',
      'Build a 3D floating smartphone feature showcase where 3 crisp UI cards fan out with spring physics.',
      'Make a 12-second AI release teaser cutting on the beat across 3 flagship feature highlights.',
    ],
  },
  explainer: {
    zh: [
      '把这 3 个产品核心功能做成一支 20 秒丝滑讲解动画，每步配简洁图标与高亮字幕。',
      '做一段 15 秒产品工作流前后对比分屏动效：左侧旧流程繁琐，右侧一键自动化完成。',
      '做一段 15 秒开发者工具演示动效，终端命令逐行敲入后瞬间展开可视化界面。',
    ],
    en: [
      'Turn 3 core product features into a 20-second smooth explainer with clean icons and synced captions.',
      'Make a 15-second split-screen before-and-after workflow animation comparing manual steps vs one-click automation.',
      'Create a 15-second developer tool explainer where terminal commands type out and morph into a live UI preview.',
    ],
  },
  logo: {
    zh: [
      '做一段 8 秒极简科技感 Logo 线条描绘动画，几何图形汇聚成完整品牌标识。',
      '为我的品牌 Logo 做一个液态玻璃光泽扫过揭晓动效，干净深色背景配微光粒子。',
      '做一段 6 秒轻快弹性 Logo 定版片尾，图形旋转落位后弹出品牌 Slogan。',
    ],
    en: [
      'Make an 8-second minimalist geometric line-art logo sting that snaps into a glowing brand mark.',
      'Animate my brand logo with a sleek liquid-glass sheen reveal over a deep neutral canvas.',
      'Create a 6-second springy logo outro lockup that resolves cleanly into the brand tagline.',
    ],
  },
  promo: {
    zh: [
      '做一支 15 秒电商大促倒计时横幅动效，数字翻牌跳动、金属质感流光扫过。',
      '做一段 10 秒限时折扣促销短片，高对比价格标签弹跳入场并突出限时优惠倒计时。',
      '做一支 12 秒会员升级福利宣传动效，逐条展开权益清单并定格立即开通 CTA。',
    ],
    en: [
      'Create a 15-second flash-sale countdown banner animation with flipping numerals and metallic sheen sweeps.',
      'Make a 10-second limited-time promo reel with bold price-drop callouts and a crisp countdown badge.',
      'Build a 12-second membership promo animation unfolding key perks into a bold upgrade CTA.',
    ],
  },
  typography: {
    zh: [
      '做一段 10 秒快节奏动态排版开场动画，黑白高对比大字斜切入场配清脆节拍感。',
      '做一支 12 秒播客金句动态字体短片，声波随节奏跃动并同步逐词高亮字幕。',
      '做一段 8 秒品牌宣言动态排版片，粗体关键词缩放切场配细线网格背景。',
    ],
    en: [
      'Make a 10-second punchy kinetic typography opener with high-contrast monochrome headlines and diagonal beat wipes.',
      'Create a 12-second podcast quote audiogram with reactive waveforms and synced word-by-word highlights.',
      'Build an 8-second manifesto typography cut with bold scale transitions over a hairline grid.',
    ],
  },
  social: {
    zh: [
      '做一支 9:16 竖屏短视频宣布新功能上线，前 2 秒大字抓人眼球、节奏紧凑明快。',
      '做一段 10 秒竖屏小红书/抖音风格产品种草动效，核心卖点卡片依次上滑展示。',
      '做一支 12 秒竖屏年度数据回顾短片，数字快速滚升配合炫彩卡片翻页。',
    ],
    en: [
      'Create a 9:16 vertical short announcing our new feature with a punchy 2-second hook and snappy pacing.',
      'Make a 10-second vertical social product reel with swipe-up highlight cards and bold captions.',
      'Build a 12-second vertical year-in-review short with rolling stat counters and crisp card flips.',
    ],
  },
  kinetic: {
    zh: [
      '做一段 10 秒快节奏动态排版开场动画，黑白高对比大字斜切入场配清脆节拍感。',
      '做一支 8 秒新品核心卖点文字卡点短片，关键词放大弹跳配合彩色遮罩横扫转场。',
      '做一段 12 秒金句宣言动态字体短片，逐词阶梯入场、最后定格品牌口号与 Logo。',
    ],
    en: [
      'Make a 10-second punchy kinetic typography opener with high-contrast monochrome headlines and diagonal beat wipes.',
      'Create an 8-second feature-highlight beat cut with oversized bouncing keywords and color-block wipe transitions.',
      'Build a 12-second manifesto typography reel with staggered word reveals locking onto a crisp brand tagline.',
    ],
  },
  product: {
    zh: [
      '做一个 3D 悬浮手机应用亮点展示，3 个核心界面卡片依次弹出并高亮微交互。',
      '做一段 10 秒产品功能对比分屏动效：左侧旧流程卡顿，右侧一键自动化丝滑完成。',
      '做一段 10 秒开发者工具代码演示动效，终端命令逐行敲入后瞬间展开可视化界面。',
    ],
    en: [
      'Build a 3D floating smartphone feature showcase where 3 crisp UI cards fan out with spring physics.',
      'Make a 10-second split-screen before-and-after workflow motion clip comparing manual steps vs one-click automation.',
      'Make a 10-second developer tool demo animation where terminal commands type out and morph into a live UI preview.',
    ],
  },
  editorial: {
    zh: [
      '做一支 15 秒咖啡品牌生活方式氛围短片，柔和胶片颗粒、衬线大标题与暖色淡入淡出。',
      '做一支 12 秒年度荣誉榜单揭晓动画，前三名卡片带聚光灯和微粒子依次翻牌亮相。',
      '做一段 10 秒时尚杂志封面动效，大图缓慢推近配合优雅细线边框与日期标尺入场。',
    ],
    en: [
      'Create a 15-second warm lifestyle coffee brand reel with soft film grain, editorial serif titles, and gentle fades.',
      'Create a 12-second top-3 leaderboard reveal with spotlight sweeps, subtle particles, and card flips.',
      'Make a 10-second magazine cover motion piece with slow push-in framing, hairline borders, and issue typography.',
    ],
  },
  minimal: {
    zh: [
      '做一段 8 秒极简科技感 Logo 线条描绘动画，几何图形汇聚成完整品牌标识。',
      '做一段 6 秒极简新品揭晓动效：深灰纯色背景、居中大标题弹性入场加柔和光效扫过。',
      '做一支 10 秒极简数据指标增长动效，核心数字平滑滚升并配一条细折线缓缓绘出。',
    ],
    en: [
      'Make an 8-second minimalist geometric line-art logo sting that snaps into a glowing brand mark.',
      'Build a 6-second minimal product reveal: dark slate canvas, centered headline spring-in, and a subtle light sweep.',
      'Create a 10-second minimalist KPI counter animation with smooth rolling numerals and a single hairline chart draw.',
    ],
  },
};

function resolveInspirationPool(
  pool: LocalizedInspirationPool,
  locale?: string,
  translateFn?: Translate,
): readonly string[] {
  const resolved = resolveStarterLocale(locale);
  if (resolved === 'zh-CN') return pool.zh;
  if (resolved === 'en') return pool.en;
  const tr = (key: string) => (translateFn ? translateFn(key) : translate(resolved, key));
  return pool.en.map(tr);
}

export function getDesignScenarioInspirations(
  scenario: string | null | undefined,
  locale?: string,
  translateFn?: Translate,
): readonly string[] {
  const pool = (scenario && DESIGN_SCENARIO_INSPIRATIONS[scenario]) || RANDOM_INSPIRATIONS.design;
  return resolveInspirationPool(pool, locale, translateFn);
}

export function getMotionCategoryInspirations(
  category: string | null | undefined,
  locale?: string,
  translateFn?: Translate,
): readonly string[] {
  if (category === 'video-model') {
    return resolveInspirationPool(RANDOM_INSPIRATIONS.video, locale, translateFn);
  }
  const pool = (category && MOTION_CATEGORY_INSPIRATIONS[category]) || RANDOM_INSPIRATIONS.motion;
  return resolveInspirationPool(pool, locale, translateFn);
}

export function getStudioRandomInspirations(
  studio: PromptStarterStudio,
  locale?: string,
  translateFn?: Translate,
): readonly string[] {
  if (studio === 'default') {
    const resolved = resolveStarterLocale(locale);
    const tr = (key: string) => (translateFn ? translateFn(key) : translate(resolved, key));
    return RANDOM_INSPIRATIONS.default.en.map((enItem, index) => {
      const translated = tr(enItem);
      if (resolved === 'zh-CN' && translated === enItem) {
        return RANDOM_INSPIRATIONS.default.zh[index] ?? translated;
      }
      return translated;
    });
  }
  return resolveInspirationPool(RANDOM_INSPIRATIONS[studio], locale, translateFn);
}

export function pickNextRandomInspiration(pool: readonly string[], currentText: string, lastPrompt?: string | null): string | null {
  if (!pool.length) return null;
  const normalized = currentText.trim();
  const candidates = pool.filter(item => item.trim() !== normalized && item !== lastPrompt);
  const available = candidates.length > 0 ? candidates : pool;
  return available[Math.floor(Math.random() * available.length)] ?? available[0] ?? null;
}

export function pickNextRandomStarter(starters: readonly StudioPromptStarter[], currentText: string, lastId?: string | null): StudioPromptStarter | null {
  if (!starters.length) return null;
  const normalized = currentText.trim();
  const candidates = starters.filter(item => item.id !== lastId && item.prompt.trim() !== normalized);
  const pool = candidates.length > 0 ? candidates : starters;
  return pool[Math.floor(Math.random() * pool.length)] ?? pool[0] ?? null;
}
