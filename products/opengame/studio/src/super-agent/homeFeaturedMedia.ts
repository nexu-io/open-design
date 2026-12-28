import type { ModelHubId } from '../motion/modelHubMeta';
import featuredPrompts from './homeFeaturedPrompts.json';

declare const __MODEL_HUB_PREVIEW_URLS__: Record<string, string>;

export type HomeFeaturedImage = {
  id: string;
  hubId: ModelHubId;
  poster: string;
  posterPosition?: string;
  aspectRatio: number;
  prompt: string;
  title?: string;
  titleEn?: string;
  titleZh?: string;
};

export type HomeFeaturedVideo = {
  id: string;
  title: string;
  poster: string;
  video: string;
  aspectRatio: number;
  durationSec: number;
  prompt: string;
};

// Keep authored prompts, including exact colour references, separate from UI code.
function featuredPrompt(id: keyof typeof featuredPrompts) {
  return { id, prompt: featuredPrompts[id] };
}

/**
 * Curated subset of community image templates shown in the Create home gallery.
 * Kept detached from the full ModelHub catalogs so cold `/` does not bundle
 * hundreds of kilobytes of off-route showcase data. Verified for parity in
 * `HomeTemplateGallery.test.tsx`.
 */
export const HOME_FEATURED_IMAGES: readonly HomeFeaturedImage[] = [
  {
    ...featuredPrompt('gi-11'),
    hubId: 'gpt-image-2-6',
    title: 'Luminous Translucent Koi Macro Art',
    poster: __MODEL_HUB_PREVIEW_URLS__['hub-gi-11.webp'],
    aspectRatio: 1,
  },
  {
    ...featuredPrompt('nb3-059'),
    hubId: 'nano-banana-3',
    titleEn: 'Swiss Red Cable-Car Visor Couture',
    titleZh: '高定 · 复古车',
    poster: 'https://banana3.live/showcase/aesthetic/nb3-059.webp',
    posterPosition: '50% 12%',
    aspectRatio: 1,
  },
  {
    ...featuredPrompt('gi-16'),
    hubId: 'gpt-image-2-6',
    title: 'Needle-Felt Space Cat Rocket Stop-Motion',
    poster: __MODEL_HUB_PREVIEW_URLS__['hub-gi-16.webp'],
    aspectRatio: 16 / 9,
  },
  {
    ...featuredPrompt('nb3-044'),
    hubId: 'nano-banana-3',
    titleEn: 'Yellow Vintage Coupe on Sun-Drenched Coastal Highway',
    titleZh: '阳光海岸公路黄色复古跑车',
    poster: 'https://banana3.live/showcase/aesthetic/nb3-044.webp',
    posterPosition: '50% 75%',
    aspectRatio: 1,
  },
  {
    ...featuredPrompt('gi-28'),
    hubId: 'gpt-image-2-6',
    title: 'Torn-Paper Collage Avant-Garde Portrait',
    poster: __MODEL_HUB_PREVIEW_URLS__['hub-gi-28.webp'],
    aspectRatio: 4 / 3,
  },
  {
    ...featuredPrompt('nb3-211'),
    hubId: 'nano-banana-3',
    titleEn: 'Freediver Piercing Swirling Silver Bait-Ball Tunnel',
    titleZh: '深海蓝调潜水者视觉',
    poster: 'https://banana3.live/showcase/aesthetic/nb3-211.webp',
    aspectRatio: 1,
  },
  {
    ...featuredPrompt('gi-12'),
    hubId: 'gpt-image-2-6',
    title: 'High-Fashion Dreamy Dusk Portrait',
    poster: __MODEL_HUB_PREVIEW_URLS__['hub-gi-12.webp'],
    posterPosition: '50% 24%',
    aspectRatio: 9 / 16,
  },
  {
    ...featuredPrompt('nb3-018'),
    hubId: 'nano-banana-3',
    titleEn: 'Volcanic Fissure Floating Basalt Reader',
    titleZh: '火山裂缝浮空玄武岩阅读者',
    poster: 'https://banana3.live/showcase/aesthetic/nb3-018.webp',
    aspectRatio: 1.78,
  },
];

export const HOME_FEATURED_HAPPYWAN_VIDEOS: readonly HomeFeaturedVideo[] = [
  {
    ...featuredPrompt('hw-v107'),
    title: 'Frostfire Titan Dragon Ice-Dive Epic',
    poster: 'https://cdn.higgsfield.ai/user_3ENj5kKJXGJr7RgmINfo4zdhKbh/hf_20261027_185220_b5b97701-15d3-4c15-abb9-00f538b43068_thumbnail.webp',
    video: 'https://d8j0ntlcm91z4.cloudfront.net/user_3ENj5kKJXGJr7RgmINfo4zdhKbh/hf_20261027_185220_b5b97701-15d3-4c15-abb9-00f538b43068.mp4',
    aspectRatio: 0.5625,
    durationSec: 30.0,
  },
  {
    ...featuredPrompt('hw-v097'),
    title: 'Arctic Frozen Lake Black-Hole Eclipse',
    poster: 'https://cdn.higgsfield.ai/user_3GejNZNPpP2mYc4GO2C4Fbnxcxq/hf_20260827_114741_302d77ac-b3cc-46fb-8c29-bb19c57108d5_thumbnail.webp',
    video: 'https://d8j0ntlcm91z4.cloudfront.net/user_3GejNZNPpP2mYc4GO2C4Fbnxcxq/hf_20260827_114741_302d77ac-b3cc-46fb-8c29-bb19c57108d5.mp4',
    aspectRatio: 1.7778,
    durationSec: 15.0,
  },
];
