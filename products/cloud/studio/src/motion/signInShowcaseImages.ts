import mediaCdn from '../../../shared/repository-media-cdn.json';

const mediaBase = `${mediaCdn.origin}/${mediaCdn.prefix}`;

export type ShowcaseImage = Readonly<{
  url: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  alt: string;
}>;

function webp(sha256: string, bytes: number, width: number, height: number, alt: string): ShowcaseImage {
  return { url: `${mediaBase}${sha256}.webp`, sha256, bytes, width, height, alt };
}

export const showcaseImages = {
  viral: webp('199d8a1ff3c867e482a028468d2a3e2a511619ed6b567839aa483881d9eec539', 61138, 540, 540, 'viral video poster'),
  ad: webp('b9f923b4572851a55dbc369c02192a35fb458d841450ba483d434b7cdb531af0', 10870, 480, 508, 'brand ad poster'),
  worlds: webp('3171249453f46480b203b234b1fa7224b2f771ef848c6a0863a186d3dee9f133', 69294, 640, 438, 'AAA Worlds poster'),
  games: webp('acf8c59ae0bbe69e9efb12e465751efc9d18168661e9bc6c65da70e9e7efff27', 64126, 520, 520, 'Hit Games poster'),
  systems: webp('4211e857cfb98b2869961c9d6d693b1376e23b843507735ba282c5708a8f7a23', 14062, 720, 444, 'UI Systems poster'),
  prototype: webp('9c20a058482b60a4ce9583c8451804cb18122729c737a1bf35087c9f9a924ad9', 20108, 720, 464, 'prototype poster'),
  image: webp('5b1c8d0472174ed9000b47918ab8b13693e502094e8ce8df60390443dad88b8f', 59900, 760, 428, 'image gen'),
  brand: webp('3d6770f160d5dec93f14e750a18fad947e9fac82b0997edadf82a074516a6f8b', 4822, 240, 240, 'brand tile'),
} as const;

function mp4(sha256: string, bytes: number, width: number, height: number, alt: string): ShowcaseImage {
  return { url: `${mediaBase}${sha256}.mp4`, sha256, bytes, width, height, alt };
}

export const showcaseVideos = {
  'brand-ad': mp4('0257dabf1e0d6d605e9fe886127606ca796f3ab9e0708da55fd4126cb731e79c', 561216, 480, 508, 'brand ad'),
  'prototype': mp4('0102aa7d03ba30b0ad9eb493c87ec3cf5064c2e39b6cdc3aa9dd6715a5c6f20f', 690585, 720, 464, 'prototype'),
  'viral-video': mp4('5e85502d0ffbfb81228327d360352c455494d0740d0ea32b2082430cf993b3b5', 590010, 540, 540, 'viral video'),
} as const;

export type ShowcaseCard = {
  slot: string;
  label?: string;
  fallback: string;
  poster?: ShowcaseImage;
  clip?: ShowcaseImage;
};

const local = (name: string) => `/editor-assets/epm-${name}.webp`;

export const cards: ShowcaseCard[] = [
  { slot: 'viral', label: 'Remix Viral Videos', fallback: local('motion-hero-poster'), poster: showcaseImages.viral, clip: showcaseVideos['viral-video'] },
  { slot: 'ad', label: 'Brand Ads', fallback: local('graphic-1-thumb'), poster: showcaseImages.ad, clip: showcaseVideos['brand-ad'] },
  { slot: 'worlds', label: 'AAA Worlds', fallback: local('game-setting-cyberpunk'), poster: showcaseImages.worlds },
  { slot: 'games', label: 'Hit Games', fallback: local('game-style-voxel'), poster: showcaseImages.games },
  { slot: 'systems', label: 'UI Systems', fallback: local('animated-ui-kit-poster'), poster: showcaseImages.systems },
  { slot: 'prototype', label: 'Prototypes', fallback: local('strip-image-thumb'), poster: showcaseImages.prototype, clip: showcaseVideos.prototype },
  { slot: 'image', label: 'Generate Images', fallback: local('graphic-2'), poster: showcaseImages.image },
  { slot: 'brand', fallback: local('gradients-haze-poster'), poster: showcaseImages.brand },
];

function modelIcon(name: string, sha256?: string) {
  const fallback = `/design-system/providers/${name}.svg`;
  const src = sha256 ? `${mediaBase}${sha256}.svg` : fallback;
  return { src, fallback, tile: name === 'models/happywan' };
}

export const modelIcons = [
  modelIcon('claude-color', '21cbafd16420ed310c0cd64e0bc5a798bc357772f300e85b4c9f34fabb3387f4'),
  modelIcon('openai', '7e239352c84ca28f4989f9f396cf56cb06f298274e7f18c73131ddc9d66fd761'),
  modelIcon('gemini-color'),
  modelIcon('models/bytedance-color', 'd9ba00177c43d67b84dc8e561eb8aeb4547ef26dac6dd8c9bbf7de0baf3c3958'),
  modelIcon('models/happywan', 'dc2f9de95805dddcf3889111fe23e37ef4e3fe84cd64ae4a4818f04cd00e6d86'),
  modelIcon('models/elevenlabs', '5bffdf281e83039cac4b02a753a8ca28b95e1cded18e62d2a5e62be608adf346'),
  modelIcon('deepseek-color', '93c6bb77f1fcd88e60276c31747ae9aacf70cb0725a251bfd7d7038ba847ab87'),
  modelIcon('kimi-color', '532a0f99181be138ae1481e823c34cef80a7322f4d6bdd863fce504a260c258d'),
  modelIcon('minimax-color', 'b66e551fda43d8d5b125e3cd1426ae6f8786b0cc25f73b6f59f4f39d2045721b'),
  modelIcon('grok', '8ee9bafa2a87e4de45501580380f87e864daa19d804d78c4adec81f4e111f52a'),
  modelIcon('models/hunyuan-color', 'ea43b3470fa08778709043a4c010c493f50e2a13b4fe1483ad87f1193400d9e0'),
];
