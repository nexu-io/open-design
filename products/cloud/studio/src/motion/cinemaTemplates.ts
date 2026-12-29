import lunar from './scene-art/apollo-11.webp';
import interior from './scene-art/speaker-room.webp';
import { drinkSplash, productPushIn } from './cinemaVideoExamples';
import {
  CINEMA_CATEGORY_DEFS,
  CINEMA_CDN_PREFIXES,
  RAW_CINEMA_TEMPLATES,
  type CinemaCategoryId,
} from './cinemaTemplatesData';

const seedance = { name: 'Seedance 2.5', id: 'doubao-seedance-2-5-260628' };

const HERO_POSTER = 'https://static-public-media.higgsfield.ai/katana-presets/743ea835-6137-4c3a-a372-d031a9ba54f4.webp';
const HERO_VIDEO = 'https://static-public-media.higgsfield.ai/katana-presets/cfe8b60e-b588-40c7-bd72-6367b6c3ddb1.mp4';

export type { CinemaCategoryId };
export const CINEMA_TEMPLATE_CATEGORIES = CINEMA_CATEGORY_DEFS;

export type CinemaTemplate = {
  id: string;
  scene: 'text-to-video' | 'image-to-video';
  category: CinemaCategoryId;
  poster: string;
  /** Optional preview MP4 clip played muted on card hover/focus. */
  video?: string;
  credit?: string;
  model: typeof seedance;
  aspect: '16:9' | '9:16';
  duration: number;
  en: { title: string; tag: string; materials: string; prompt: string };
  zh: CinemaTemplate['en'];
};

function expandMediaUrl(spec: string): string {
  if (!spec) return '';
  if (spec.length > 2 && spec[1] === ':') {
    const prefix = CINEMA_CDN_PREFIXES[spec[0]];
    if (prefix) return prefix + spec.slice(2);
  }
  return spec;
}

/** Hero backdrop for Cinema Studio: dynamic widescreen sunset Formula 1 cinema loop with instant still fallback. */
export const cinemaHero = {
  poster: HERO_POSTER,
  video: HERO_VIDEO,
} as const;

export const cinemaTemplates: readonly CinemaTemplate[] = RAW_CINEMA_TEMPLATES.map(
  ([id, sceneCode, catIdx, aspectCode, duration, posterSpec, videoSpec, titleEn, titleZh, promptEn, promptZh]) => {
    const scene = sceneCode === 1 ? 'image-to-video' : 'text-to-video';
    const cat = CINEMA_CATEGORY_DEFS[catIdx] ?? CINEMA_CATEGORY_DEFS[0];
    const video = expandMediaUrl(videoSpec);
    return {
      id,
      scene,
      category: cat.id,
      poster: expandMediaUrl(posterSpec),
      ...(video ? { video } : {}),
      model: seedance,
      aspect: aspectCode === 1 ? '9:16' : '16:9',
      duration,
      en: {
        title: titleEn,
        tag: cat.en,
        materials: scene === 'image-to-video' ? '1 reference image recommended' : 'No source assets needed',
        prompt: promptEn,
      },
      zh: {
        title: titleZh,
        tag: cat.zh,
        materials: scene === 'image-to-video' ? '建议上传 1 张参考首帧' : '无需上传素材',
        prompt: promptZh || promptEn,
      },
    };
  },
);

/**
 * Legacy Cinema Studio template IDs kept strictly as fallback lookup for older bookmarks
 * so they never show up in the `/cinema` gallery grid.
 */
const legacyCinemaTemplates: readonly CinemaTemplate[] = [{
  id: 'drink-splash-slow-motion',
  scene: 'text-to-video',
  category: 'creative-ads',
  poster: drinkSplash.poster,
  model: seedance,
  aspect: '16:9',
  duration: 6,
  en: {
    title: 'Slow-motion drink splash', tag: 'Commercial', materials: 'No source assets needed',
    prompt: 'High-speed commercial shot of an iced orange soda bottle surrounded by clear splash arcs and citrus slices on a sunlit countertop, crisp studio highlights, smooth 120fps slow motion.',
  },
  zh: {
    title: '饮品飞溅慢动作', tag: '商业创意', materials: '无需上传素材',
    prompt: '高速商业镜头拍摄冰镇橙汁汽水瓶，透明水花弧线与橙片在阳光台面四周飞溅，清脆影棚高光，丝滑慢动作。',
  },
}, {
  id: 'lunar-tracking-shot',
  scene: 'text-to-video',
  category: 'scifi-wonder',
  poster: lunar,
  credit: 'NASA · AS11-40-5903',
  model: seedance,
  aspect: '16:9',
  duration: 8,
  en: {
    title: 'Lunar walk tracking shot', tag: 'Sci-fi', materials: 'No source assets needed',
    prompt: 'Wide cinema tracking shot across a sunlit lunar plain as a lone astronaut steps past crisp bootprints toward a bright horizon, hard space contrast, 35mm film grain, steady dolly.',
  },
  zh: {
    title: '月面跟拍镜头', tag: '科幻奇观', materials: '无需上传素材',
    prompt: '宽银幕电影跟拍阳光照亮的月面平原，宇航员缓步走过清晰脚印望向明亮地平线，硬朗太空反差，35mm 胶片质感，平稳横移。',
  },
}, {
  id: 'interior-first-frame',
  scene: 'image-to-video',
  category: 'story-narrative',
  poster: interior,
  model: seedance,
  aspect: '16:9',
  duration: 5,
  en: {
    title: 'Interior slow push-in', tag: 'First frame', materials: '1 start image needed',
    prompt: 'Use the uploaded interior frame as the first frame. Push the camera forward slowly while soft afternoon light shifts across the linen curtain and tabletop, calm film pace.',
  },
  zh: {
    title: '室内首帧缓推', tag: '电影叙事', materials: '需要 1 张首帧图',
    prompt: '将上传的室内画面作为首帧，镜头缓慢前推，午后柔光随窗帘和桌面轻轻移动，克制电影节奏。',
  },
}, {
  id: 'product-window-light-push-in',
  scene: 'image-to-video',
  category: 'creative-ads',
  poster: productPushIn.poster,
  model: seedance,
  aspect: '16:9',
  duration: 5,
  en: {
    title: 'Warm window light product shot', tag: 'Commercial', materials: '1 product photo needed',
    prompt: 'Start from the supplied frame of an amber serum bottle on warm stone. Drift the camera forward as leaf shadows sway slowly across the label, clean commercial depth of field.',
  },
  zh: {
    title: '暖窗光产品镜头', tag: '商业创意', materials: '需要 1 张产品图',
    prompt: '从暖石台上的琥珀精华瓶首帧开始，镜头轻缓前移，叶片光影在瓶身标签上慢慢晃动，干净商业景深。',
  },
}, {
  id: 'product-light-reveal',
  scene: 'text-to-video',
  category: 'creative-ads',
  poster: productPushIn.poster,
  model: seedance,
  aspect: '9:16',
  duration: 6,
  en: {
    title: 'Product light reveal', tag: 'Social vertical', materials: 'No source assets needed',
    prompt: 'Minimal vertical product shot on warm travertine stone: a soft band of window sunlight glides across an amber glass dropper bottle while gentle leaf shadows breathe behind it.',
  },
  zh: {
    title: '产品光影揭示', tag: '商业创意', materials: '无需上传素材',
    prompt: '极简竖屏产品镜头，暖色洞石台面上一道柔和窗光掠过琥珀滴管瓶，背后叶影微微呼吸起伏。',
  },
}];

const templateById = new Map<string, CinemaTemplate>(
  [...cinemaTemplates, ...legacyCinemaTemplates].map(template => [template.id, template]),
);

export function findCinemaTemplate(id: string | null | undefined) {
  return id ? templateById.get(id) : undefined;
}
