import type { ScenarioId } from '../../../shared/scenarios';
import ambrePerfumeImg from './ad-templates/tpl-ambre-cherry-perfume.webp';
import atelierGiftImg from './ad-templates/tpl-atelier-gift-flatlay.webp';
import kazeTeaImg from './ad-templates/tpl-kaze-matcha-sunlight.webp';
import kineticSneakerImg from './ad-templates/tpl-kinetic-sneaker-promo.webp';
import lumenAudioImg from './ad-templates/tpl-lumen-audio-3c.webp';
import miaPodcastImg from './ad-templates/tpl-mia-podcast-ugc.webp';
import northlineBagImg from './ad-templates/tpl-northline-editorial-bag.webp';
import solaUgcImg from './ad-templates/tpl-sola-ugc-skincare.webp';
import fizzySkyImg from './ad-templates/tpl-splash-blue-sky.webp';
import yuzuPopImg from './ad-templates/tpl-yuzu-pop-poster.webp';

export type CuratedAdCategory =
  | 'talking-head'
  | 'ecommerce'
  | 'product-ads'
  | 'brand-launch';

export type CuratedAdTemplate = {
  id: string;
  brand: string;
  category: CuratedAdCategory;
  badgeZh: string;
  badgeEn: string;
  funnelStageZh?: string;
  funnelStageEn?: string;
  whyConvertsZh?: string;
  whyConvertsEn?: string;
  titleZh: string;
  titleEn: string;
  subZh: string;
  subEn: string;
  poster: string;
  previewVideo?: string;
  ugcTrack?: 'tiktok' | 'ugc';
  aspect: '3:4' | '9:16' | '1:1' | '16:9';
  scenarioId?: ScenarioId;
  skillId?: string;
  createModality?: 'image' | 'video';
  promptZh: string;
  promptEn: string;
};

export const curatedAdArtwork = {
  yuzuPopImg,
  solaUgcImg,
  kazeTeaImg,
  ambrePerfumeImg,
  fizzySkyImg,
  kineticSneakerImg,
  lumenAudioImg,
  miaPodcastImg,
  atelierGiftImg,
  northlineBagImg,
} as const;

/**
 * 100% original, copyright-free fictional DTC brand benchmark ad templates.
 * Modeled on high-converting commercial photography & editorial ad formulas.
 */
export const curatedAdTemplates: readonly CuratedAdTemplate[] = [
  {
    id: 'curated-ambre-perfume',
    brand: 'AMBRE',
    category: 'product-ads',
    badgeZh: '高定静物',
    badgeEn: 'PRODUCT SHOT',
    titleZh: 'AMBRE · 冰雕香氛棚拍',
    titleEn: 'AMBRE · Sculpted Ice Fragrance',
    subZh: '莫兰迪柔粉背景 + 冰块折射，适配美妆/香氛主图',
    subEn: 'Blush backdrop & sculpted ice for luxury beauty packshots',
    poster: ambrePerfumeImg,
    aspect: '3:4',
    skillId: 'openmotion-light-shadow-product',
    createModality: 'image',
    promptZh: '将我的商品替换为画中主角，斜靠在通透冰雕块上，柔和莫兰迪柔粉背景与雕塑感棚拍光影，高定美妆香氛杂志大片质感。',
    promptEn: 'Place my product balanced at a sculptural angle on clear faceted ice over a soft dusty-blush studio backdrop with luxury editorial lighting.',
  },
  {
    id: 'curated-sola-ugc',
    brand: 'SOLA',
    category: 'talking-head',
    badgeZh: '真人 UGC',
    badgeEn: 'UGC',
    titleZh: 'SOLA · 真实肤质手持种草',
    titleEn: 'SOLA · Authentic Skincare UGC',
    subZh: '自然光近景手持展示，高信任感小红书/IG 首图',
    subEn: 'Sunlit close-up handheld portrait built for social trust',
    poster: solaUgcImg,
    aspect: '3:4',
    skillId: 'openmotion-in-hand-product',
    createModality: 'image',
    promptZh: '自然金光下真实肤质模特近景微笑，手持我的商品靠近脸颊展示，奶油暖色背景，强信任感美妆护肤 UGC 广告实拍。',
    promptEn: 'Sunlit close-up portrait of a smiling model with natural textured skin holding my product near her cheek against a warm butter-cream backdrop.',
  },
  {
    id: 'curated-kaze-tea',
    brand: 'KAZE',
    category: 'product-ads',
    badgeZh: '自然光静物',
    badgeEn: 'LIFESTYLE',
    titleZh: 'KAZE · 晨光绿叶冷萃静物',
    titleEn: 'KAZE · Morning Sunlight Still Life',
    subZh: '斑驳树影与通透液体质感，适配饮品/个护/保健品',
    subEn: 'Dappled botanical light for drinks, skincare & wellness',
    poster: kazeTeaImg,
    aspect: '3:4',
    skillId: 'openmotion-light-shadow-product',
    createModality: 'image',
    promptZh: '我的商品置于浅色石台，前景点缀翠绿植物叶片，清晨自然阳光在暖白灰泥墙面投下斑驳树影，日式极简杂志静物摄影。',
    promptEn: 'Minimalist commercial still life of my product framed by crisp green leaves casting dappled morning sunlight shadows across warm plaster.',
  },
  {
    id: 'curated-fizzy-sky',
    brand: 'FIZZY',
    category: 'product-ads',
    badgeZh: '户外大片',
    badgeEn: 'OUTDOOR AD',
    titleZh: 'FIZZY · 蓝天低机位夏日冰饮',
    titleEn: 'FIZZY · Blue-Sky Summer Ad',
    subZh: '仰拍蓝天水珠 + 人物同框，高点击信息流海报',
    subEn: 'Low-angle sunlit lifestyle shot built for high-CTR feeds',
    poster: fizzySkyImg,
    aspect: '3:4',
    skillId: 'openmotion-splash-float-product',
    createModality: 'image',
    promptZh: '低机位仰拍湛蓝夏日晴空，阳光手举挂满冰爽水珠的商品罐，旁边模特自然微笑同框，胶片颗粒感欧美夏日户外广告大片。',
    promptEn: 'Low-angle outdoor summer campaign against crisp blue sky, sunlit hand holding my condensation-beaded product beside a smiling model.',
  },
  {
    id: 'curated-yuzu-pop',
    brand: 'YUZU POP',
    category: 'ecommerce',
    badgeZh: '波普大促',
    badgeEn: 'POP AD',
    titleZh: 'YUZU POP · 撞色波普爆品海报',
    titleEn: 'YUZU POP · Bold Pop-Art Promo',
    subZh: '高饱和撞色 + 水花飞溅 + 卖点胶囊，强转化投流图',
    subEn: 'High-contrast pop starburst with water splash & offer pills',
    poster: yuzuPopImg,
    aspect: '3:4',
    scenarioId: 'black-friday',
    promptZh: '高饱和青柠绿与珊瑚红放射状波普背景，居中突出挂满水珠的商品主体与飞溅水果水花，顶部大字标题与底部卖点胶囊标签。',
    promptEn: 'Vibrant lime-green and coral starburst pop-art ad poster spotlighting my product with dynamic splashes, bold arched headline, and offer badges.',
  },
  {
    id: 'curated-mia-podcast',
    brand: 'SERUM N°1',
    category: 'talking-head',
    badgeZh: '口播带货',
    badgeEn: 'TALKING-HEAD',
    titleZh: '播客书房 · 3 秒钩子口播带货',
    titleEn: 'Creator Studio · 3s Hook Reel',
    subZh: '真实博主手持商品 + 麦克风机位 + 醒目动效字幕',
    subEn: 'Creator studio mic framing with bold viral subtitle hook',
    poster: miaPodcastImg,
    aspect: '3:4',
    skillId: 'openmotion-talking-head-recreation',
    scenarioId: 'ai-influencer',
    promptZh: '暖光极简书房播客机位，口播达人面对镜头与黑色悬臂麦克风自然分享，单手举起我的商品展示，底部叠加醒目白绿撞色爆款字幕。',
    promptEn: 'Warm sunlit minimalist creator studio framing with host speaking into a broadcast mic holding up my product and bold white-lime hook captions.',
  },
  {
    id: 'curated-velo-sneaker',
    brand: 'VELO',
    category: 'ecommerce',
    badgeZh: '潮流海报',
    badgeEn: 'POSTER',
    titleZh: 'VELO · 悬浮球鞋大字促销海报',
    titleEn: 'VELO · Floating Sneaker Poster',
    subZh: '红黑速度光束 + 瑞士大字穿插，适配鞋服/运动大促',
    subEn: 'Kinetic rim lighting & oversized Swiss type for sportswear',
    poster: kineticSneakerImg,
    aspect: '3:4',
    scenarioId: 'black-friday',
    skillId: 'openmotion-surreal-3d-poster',
    promptZh: '深绯红暗调动感背景，我的商品悬浮倾斜呈现，背后穿插超大白色粗体英文海报字，轮廓硬光勾勒细节，旗舰运动品牌大促海报。',
    promptEn: 'Deep crimson kinetic studio poster with my product floating dynamically in front of oversized condensed white Swiss display typography.',
  },
  {
    id: 'curated-aura-audio',
    brand: 'AURA ONE',
    category: 'brand-launch',
    badgeZh: '3C 旗舰发布',
    badgeEn: 'TECH LAUNCH',
    titleZh: 'AURA ONE · 暗调光束工业发布',
    titleEn: 'AURA ONE · Industrial Launch Key Visual',
    subZh: '金属拉丝微距 + 斜切聚光，适配 3C 硬件与科技新品',
    subEn: 'Brushed metal macro & diagonal beam for flagship hardware',
    poster: lumenAudioImg,
    aspect: '3:4',
    scenarioId: 'design-full-chain',
    skillId: 'openmotion-dark-premium-poster',
    promptZh: '暗调深灰工业设计展台，一束暖白斜切聚光灯精准打在我的硬件商品金属纹理上，极简居中品牌标题与核心参数，旗舰新品发布主视觉。',
    promptEn: 'Architectural dark slate plinth with a crisp diagonal optical spotlight cutting across my flagship hardware product and minimal launch typography.',
  },
  {
    id: 'curated-noir-gift',
    brand: 'NOIR ATELIER',
    category: 'ecommerce',
    badgeZh: '礼盒俯拍',
    badgeEn: 'FLAT-LAY',
    titleZh: 'NOIR · 节日香氛礼盒光影俯拍',
    titleEn: 'NOIR · Luxury Gift-Set Flat-Lay',
    subZh: '洞石台面 + 暖窗百叶光影，适配礼赠/大促/家居',
    subEn: 'Travertine stone & warm window shadows for holiday gifting',
    poster: atelierGiftImg,
    aspect: '3:4',
    skillId: 'openmotion-flat-lay-product',
    scenarioId: 'black-friday',
    promptZh: '90 度垂直俯拍打开的米白高端礼盒，整齐陈列我的商品与丝带配件，浅色洞石台面洒满午后暖窗斜影，奢品节日礼盒广告摄影。',
    promptEn: 'Overhead flat-lay of an open ivory rigid gift box holding my product on cream travertine stone with warm diagonal architectural window shadows.',
  },
  {
    id: 'curated-northline-bag',
    brand: 'NORTHLINE',
    category: 'ecommerce',
    badgeZh: '轻奢画报',
    badgeEn: 'EDITORIAL',
    titleZh: 'NORTHLINE · 轻奢皮具杂志封面',
    titleEn: 'NORTHLINE · Editorial Lookbook',
    subZh: '水泥灰建筑光影 + 衬线报头，高客单皮具/箱包主图',
    subEn: 'Architectural sunlight & serif masthead for luxury DTC',
    poster: northlineBagImg,
    aspect: '3:4',
    scenarioId: 'black-friday',
    promptZh: '我的箱包/皮具商品立于暖色洞石展台，背后极简浅灰建筑墙面投下利落几何日光影，顶部优雅白色衬线报头，高定 DTC 品牌画报。',
    promptEn: 'Structured product standing on a travertine plinth against a concrete-grey studio wall with geometric gallery sunlight and refined serif masthead.',
  },
];
