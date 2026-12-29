import type { ScenarioId, SocialPlatformId } from '../../../shared/scenarios';
import { curatedAdTemplates } from './curatedAdTemplates';
import { curatedAdTemplatesExtra } from './curatedAdTemplatesExtra';
import { curatedConversionTemplates } from './curatedConversionTemplates';
import bfDetailPageArt from './stage-art/bf-detail-page.webp';
import bfProductImagesArt from './stage-art/bf-product-images.webp';
import bfSalesFilmArt from './stage-art/bf-sales-film.webp';
import bfSocialArt from './stage-art/bf-social.webp';
import designEmbedImagesArt from './stage-art/design-embed-images.webp';
import designLandingPageArt from './stage-art/design-landing-page.webp';
import designPageImagesArt from './stage-art/design-page-images.webp';
import designPromoVideoArt from './stage-art/design-promo-video.webp';
import designSocialArt from './stage-art/design-social.webp';
import geminiCodeAnimationArt from './stage-art/gemini-code-animation.webp';
import geminiFilmArt from './stage-art/gemini-film.webp';
import geminiSocialArt from './stage-art/gemini-social.webp';
import geminiStillsArt from './stage-art/gemini-stills.webp';
import infHomePageArt from './stage-art/inf-home-page.webp';
import infPersonaArt from './stage-art/inf-persona.webp';
import infSocialArt from './stage-art/inf-social.webp';
import infTalkingVideoArt from './stage-art/inf-talking-video.webp';
import infVoiceArt from './stage-art/inf-voice.webp';
import motionFilmArt from './stage-art/motion-film.webp';
import motionSocialArt from './stage-art/motion-social.webp';
import motionSoundtrackArt from './stage-art/motion-soundtrack.webp';
import motionStoryboardArt from './stage-art/motion-storyboard.webp';
import suiteAuraDetailArt from './ad-templates/suite-aura-detail.webp';
import suiteAuraFilmArt from './ad-templates/suite-aura-film.webp';
import suiteAuraPageArt from './ad-templates/suite-aura-page.webp';
import suiteBiomeDetailArt from './ad-templates/suite-biome-detail.webp';
import suiteBiomeFilmArt from './ad-templates/suite-biome-film.webp';
import suiteBiomePageArt from './ad-templates/suite-biome-page.webp';
import suiteSolisDetailArt from './ad-templates/suite-solis-detail.webp';
import suiteSolisFilmArt from './ad-templates/suite-solis-film.webp';
import suiteSolisPageArt from './ad-templates/suite-solis-page.webp';

export type SellingAngleId = 'offer' | 'proof' | 'lifestyle' | 'hook';

export const sellingAngles: readonly {
  id: SellingAngleId;
  label: string;
  zhLabel: string;
  hint: string;
  zhHint: string;
  icon: string;
}[] = [
  { id: 'offer', label: 'Flash Offer', zhLabel: '限时促单', hint: 'Price slash & urgency', zhHint: '价格锚点 + 折扣码', icon: 'flashlight-line' },
  { id: 'proof', label: 'Product Proof', zhLabel: '硬核卖点', hint: 'Specs, texture & quality', zhHint: '材质工艺与功能实测', icon: 'shield-check-line' },
  { id: 'lifestyle', label: 'Lifestyle', zhLabel: '场景种草', hint: 'Everyday carry & gifting', zhHint: '真实使用与礼赠氛围', icon: 'sun-line' },
  { id: 'hook', label: '3s Viral Hook', zhLabel: '3 秒钩子', hint: 'Stop-scroll UGC opening', zhHint: '短视频强留存开场', icon: 'fire-line' },
];

export type BrandDnaProfile = {
  brand: string;
  zhBrand: string;
  domain: string;
  tagline: string;
  zhTagline: string;
  palette: readonly [string, string, string];
};

export type ShowcaseImageCard = {
  title: string;
  zhTitle: string;
  tag: string;
  zhTag: string;
  angle?: SellingAngleId;
  src: string;
  ratio: string;
};

export type ShowcasePagePreview = {
  domain: string;
  headline: string;
  zhHeadline: string;
  subline: string;
  zhSubline: string;
  priceBadge?: string;
  zhPriceBadge?: string;
  sections: readonly { label: string; zhLabel: string }[];
  poster: string;
};

export type ShowcaseVideoPreview = {
  title: string;
  zhTitle: string;
  duration: string;
  aspect: string;
  poster: string;
  beats: readonly { time: string; label: string; zhLabel: string; detail: string; zhDetail: string }[];
};

export type ShowcaseAudioPreview = {
  title: string;
  zhTitle: string;
  duration: string;
  mood: string;
  zhMood: string;
  poster: string;
  transcript: string;
  zhTranscript: string;
};

export type ShowcaseSocialPost = {
  platform: SocialPlatformId;
  handle: string;
  aspect: string;
  title?: string;
  zhTitle?: string;
  text: string;
  zhText: string;
  hashtags: readonly string[];
  poster: string;
};

export type ShowcaseStepBundle = {
  summary: string;
  zhSummary: string;
  images?: readonly ShowcaseImageCard[];
  page?: ShowcasePagePreview;
  video?: ShowcaseVideoPreview;
  audio?: ShowcaseAudioPreview;
  posts?: readonly ShowcaseSocialPost[];
};

export type StudioShowcaseKit = {
  sampleBrand: string;
  zhSampleBrand: string;
  sampleCaption: string;
  zhSampleCaption: string;
  brandDna: BrandDnaProfile;
  steps: Record<string, ShowcaseStepBundle>;
};

export const studioShowcaseKits: Record<ScenarioId, StudioShowcaseKit> = {
  'black-friday': {
    sampleBrand: 'Northline Weekender Tote · $79 (40% OFF)',
    zhSampleBrand: 'Northline 头层牛皮托特包 · ¥599（限时立减 40%）',
    sampleCaption: 'Real benchmark kit: swap your own product photo or link on the left to replace every asset below.',
    zhSampleCaption: '标杆成品样板：在右侧换上你的品牌与商品，一键批量生成整套带货物料。',
    brandDna: {
      brand: 'Northline Studio',
      zhBrand: 'Northline Studio',
      domain: 'shop.northlinestudio.com',
      tagline: 'Quiet luxury leather carry for modern travel',
      zhTagline: '轻奢头层牛皮 · 现代极简出行品牌',
      palette: ['oklch(0.67 0.16 64)', 'var(--motion-panel)', 'oklch(0.95 0.02 75)'],
    },
    steps: {
      'product-images': {
        summary: '4 conversion-ready product angles matched to your offer palette.',
        zhSummary: '统一影棚光影与促销调性的 4 张高点击商品主图，直接适配亚马逊 / Shopify / 小红书。',
        images: [
          { title: 'Hero Studio Cut', zhTitle: '主视觉精修图', tag: 'Main 1:1', zhTag: '首图 1:1', src: bfProductImagesArt, ratio: '1:1' },
          { title: 'Holiday Promo Banner', zhTitle: '大促促销主图', tag: '40% OFF', zhTag: '满减角标', src: bfDetailPageArt, ratio: '16:9' },
          { title: 'Lifestyle Carry Shot', zhTitle: '出行场景氛围图', tag: 'Lifestyle', zhTag: '场景种草', src: bfSalesFilmArt, ratio: '4:5' },
          { title: 'Gift Box & Texture', zhTitle: '皮质与礼盒细节', tag: 'Detail', zhTag: '卖点特写', src: bfSocialArt, ratio: '4:5' },
        ],
      },
      'detail-page': {
        summary: 'Responsive promotional detail page with embedded product stills, price anchor, and countdown CTA.',
        zhSummary: '已自动嵌入商品主图、原价/折扣价锚点与倒计时按钮的独立站详情页（可直接导出 HTML 源码上线）。',
        page: {
          domain: 'shop.northlinestudio.com/promo-tote',
          headline: 'Full-Grain Italian Leather. Built for 48-Hour Escapes.',
          zhHeadline: '头层意大利小牛皮，一包装下 48 小时体面出行',
          subline: 'Padded 16" laptop sleeve · Solid brass hardware · Free gift box with code SAVE40',
          zhSubline: '16 寸加厚电脑仓 · 实心黄铜五金 · 码 SAVE40 下单立赠限量礼盒',
          priceBadge: '$79  (was $129 · 40% OFF)',
          zhPriceBadge: '¥599（原价 ¥999 · 立减 40%）',
          sections: [
            { label: 'Hero + Countdown', zhLabel: '首屏价格锚点 + 倒计时' },
            { label: '3 Key Selling Points', zhLabel: '3 大核心卖点图解' },
            { label: 'Capacity & Sizing', zhLabel: '容量实拍对比' },
            { label: 'Sticky Checkout CTA', zhLabel: '悬浮领券转化条' },
          ],
          poster: bfDetailPageArt,
        },
      },
      'sales-film': {
        summary: '30-second high-retention sales film cut to hook, product proof, and limited-time offer.',
        zhSummary: '按「3 秒黄金钩子 → 卖点实拍 → 价格促单」节奏剪辑的 30 秒带货成片，可直接投流。',
        video: {
          title: '30s Promo Sales Film · Northline Tote',
          zhTitle: '30 秒带货短片 · Northline 假日托特包',
          duration: '00:30',
          aspect: '9:16 & 16:9',
          poster: bfSalesFilmArt,
          beats: [
            { time: '00–03s', label: 'Visual Hook', zhLabel: '3 秒抓眼球钩子', detail: 'Macro leather reveal + "40% OFF Limited Sale" bold kinetic stamp', zhDetail: '皮质微距特写 +「限时立减 40%」卡点大字入场' },
            { time: '03–18s', label: '3 Selling Points', zhLabel: '核心卖点快切演示', detail: 'Fits 16" MacBook, carry-on strap & solid brass zipper close-ups', zhDetail: '装入 16 寸电脑、登机箱套杆与黄铜拉链特写连切' },
            { time: '18–30s', label: 'Offer & CTA', zhLabel: '价格锚点与促单收尾', detail: '$129 -> $79 price slash + SAVE40 code + gift box end card', zhDetail: '¥999 → ¥599 划价动画 + 优惠码 SAVE40 + 礼盒收尾卡' },
          ],
        },
      },
      social: {
        summary: 'Ready-to-post copy & hashtags tailored for TikTok, Instagram, X, and Xiaohongshu.',
        zhSummary: '已按各平台字数与转化习惯改写好标题、正文与话题标签，点一下直接复制发布。',
        posts: [
          {
            platform: 'tiktok',
            handle: '@northline.studio',
            aspect: '9:16',
            title: 'The only carry-on tote you need this holiday',
            zhTitle: '出差党闭眼冲｜限时 6 折入手的头层牛皮登机包',
            text: 'Fits a 16" laptop + 2 days of outfits without looking bulky. Full-grain leather, brass hardware, and 40% OFF this week with code SAVE40. Link in bio before gift boxes sell out.',
            zhText: '装得下 16 寸电脑 + 两天换洗衣物还完全不显臃肿！头层小牛皮配黄铜五金，限时用码 SAVE40 直接立减 40% 再送礼盒，链接放主页了。',
            hashtags: ['#PromoDeals', '#TravelTote', '#MinimalCarry'],
            poster: bfSocialArt,
          },
          {
            platform: 'instagram',
            handle: '@northline.studio',
            aspect: '4:5',
            title: 'Quiet luxury, limited-time price.',
            zhTitle: '极简轻奢质感，年度最低 6 折',
            text: 'Crafted from supple Italian leather with a padded laptop sleeve and complimentary monogram gift box. $79 (reg. $129) · Limited Offer · Use code SAVE40.',
            zhText: '意大利头层小牛皮，内置防震电脑仓，限时 ¥599（原价 ¥999），下单输码 SAVE40 免费加赠定制礼盒。',
            hashtags: ['#LeatherTote', '#GiftGuide', '#LimitedOffer'],
            poster: bfProductImagesArt,
          },
          {
            platform: 'xiaohongshu',
            handle: 'Northline 官方店',
            aspect: '3:4',
            title: '被问爆的通勤登机包！限时立减400太香了',
            zhTitle: '被问爆的通勤登机包！限时立减 400 太香了',
            text: '姐妹们终于等到年度好价！头层牛皮手感软糯但不塌，16 寸电脑轻松塞进去，还有专属礼盒包装，自用送人都超体面。限时 ¥599，优惠码 SAVE40 别忘了填～',
            zhText: '姐妹们终于等到年度好价！头层牛皮手感软糯但不塌，16 寸电脑轻松塞进去，还有专属礼盒包装，自用送人都超体面。限时 ¥599，优惠码 SAVE40 别忘了填～',
            hashtags: ['#通勤包包推荐', '#大促购物清单', '#质感托特包'],
            poster: bfSocialArt,
          },
        ],
      },
    },
  },
  'ai-influencer': {
    sampleBrand: 'Mia · Tech & Desk Setup Creator',
    zhSampleBrand: 'Mia · 3C 桌搭与好物种草博主',
    sampleCaption: 'Complete creator episode sample: persona stills, bio page, voiceover, 9:16 talking video & posts.',
    zhSampleCaption: '标杆口播期样板：替换你的人设形象与带货选题，一次拿齐整期出镜图、配音、竖屏口播片与主页。',
    brandDna: {
      brand: 'Mia Lin Studio',
      zhBrand: 'Mia 的极简桌面',
      domain: 'mia.opendesign.bio',
      tagline: 'Honest desk gear tests & minimal setup picks',
      zhTagline: '真实上手测评 · 极简桌搭与效率数码好物',
      palette: ['oklch(0.66 0.21 355)', 'var(--motion-bg)', 'oklch(0.94 0.03 350)'],
    },
    steps: {
      persona: {
        summary: '3 consistent creator shots ready for thumbnails, talking-head reference, and bio avatar.',
        zhSummary: '同一人物一致性的 3 张出镜形象照，直接用于口播首帧、封面与主页头像。',
        images: [
          { title: 'Studio Talking Framing', zhTitle: '口播正脸特写', tag: '9:16 Host', zhTag: '出镜主图', src: infPersonaArt, ratio: '3:4' },
          { title: 'Desk Setup Lifestyle', zhTitle: '桌搭场景种草', tag: 'Thumbnail', zhTag: '封面图', src: infTalkingVideoArt, ratio: '3:4' },
          { title: 'Creator Bio Portrait', zhTitle: '主页形象照', tag: 'Profile', zhTag: '主页头图', src: infSocialArt, ratio: '4:5' },
        ],
      },
      'home-page': {
        summary: 'Mobile-first Link-in-Bio page connecting your featured episode, gear links, and brand inquiry CTA.',
        zhSummary: '专为达人转化的 Link-in-Bio 聚合主页，串联本期同款好物链接、粉丝群与商务合作入口。',
        page: {
          domain: 'mia.opendesign.bio',
          headline: 'Mia Lin · Minimal Desk & Everyday Tech',
          zhHeadline: 'Mia Lin · 极简桌搭与效率数码好物',
          subline: 'Weekly honest gear tests · All featured picks & exclusive discount codes below',
          zhSubline: '每周真实上手测评 · 本期视频同款好物与粉丝专属折扣码都在下方',
          priceBadge: 'New Episode Live',
          zhPriceBadge: '本期同款已上架',
          sections: [
            { label: 'Creator Avatar & Bio', zhLabel: '达人头像与人设简介' },
            { label: 'Featured Product Cards', zhLabel: '本期同款带货卡片' },
            { label: 'Latest Talking Video', zhLabel: '最新口播视频置顶' },
            { label: 'Collab / Brand CTA', zhLabel: '商务合作与私信入口' },
          ],
          poster: infHomePageArt,
        },
      },
      voice: {
        summary: 'Natural creator voiceover paced for 3-second scroll-stop hooks and clear product emphasis.',
        zhSummary: '按短视频强留存语速生成的口播配音，前 3 秒自带钩子重音，可直接驱动口型视频。',
        audio: {
          title: 'Episode 14 Voiceover · Energetic Creator',
          zhTitle: '第 14 期口播配音 · 自然种草女声',
          duration: '00:28',
          mood: 'Friendly · High retention · 155 WPM',
          zhMood: '自然亲和 · 强留存语速 · 28 秒',
          poster: infVoiceArt,
          transcript: '"Stop wasting desk space on clunky hubs — here are the 3 tiny upgrades that actually made me enjoy working from home again..."',
          zhTranscript: '「别再花冤枉钱买一堆占地方的桌搭配件了！实测了 15 款之后，这 3 个真正每天都在用的桌面神器，今天一次性讲透…」',
        },
      },
      'talking-video': {
        summary: 'Vertical 9:16 talking-head episode with synced captions and product cutaways.',
        zhSummary: '9:16 竖屏口播成片，自动匹配高亮动态字幕与产品实拍插画切镜。',
        video: {
          title: '9:16 Talking Episode · 3 Desk Upgrades Worth Buying',
          zhTitle: '9:16 竖屏口播成片 · 3 个真香桌面效率神器',
          duration: '00:28',
          aspect: '9:16',
          poster: infTalkingVideoArt,
          beats: [
            { time: '00–03s', label: 'Pain-Point Hook', zhLabel: '3 秒反常识痛点钩子', detail: 'Close-up eye contact + kinetic caption pop', zhDetail: '近景眼神直视 + 大字高亮字幕弹出' },
            { time: '03–21s', label: 'Proof & Cutaways', zhLabel: '实测对比与商品切镜', detail: 'Alternates creator talking head with product B-roll', zhDetail: '口播画面与商品细节特写交替切镜' },
            { time: '21–28s', label: 'Bio Link CTA', zhLabel: '主页链接促单收口', detail: 'Points to Link-in-Bio card + pinned comment prompt', zhDetail: '引导点击主页同款卡片 + 评论区互动话术' },
          ],
        },
      },
      social: {
        summary: 'Platform-native captions tuned for TikTok, Instagram Reels, Xiaohongshu, and Douyin.',
        zhSummary: '已按 TikTok / IG / 小红书 / 抖音风格分别生成配文与评论区置顶引导词。',
        posts: [
          {
            platform: 'tiktok',
            handle: '@mia.desk',
            aspect: '9:16',
            title: '3 desk upgrades I actually use every single day',
            zhTitle: '实测 15 款后留下的 3 个桌面真香神器',
            text: 'No sponsored fluff — just the 3 minimal upgrades that fixed my cable mess and lighting. Everything is linked in my bio page.',
            zhText: '不吹不黑，实测完 15 款桌搭配件后真正每天都在用的就这 3 个！同款清单和避坑参数我都整理在主页卡片里了。',
            hashtags: ['#DeskSetup', '#TechFinds', '#WorkFromHome'],
            poster: infTalkingVideoArt,
          },
          {
            platform: 'xiaohongshu',
            handle: 'Mia 的极简桌面',
            aspect: '3:4',
            title: '别乱买桌搭了！这3个小物直接提升幸福感',
            zhTitle: '别乱买桌搭了！这 3 个小物直接提升幸福感',
            text: '之前踩过太多华而不实的坑，今天把桌面精简完只留了这 3 样：灯光、磁吸理线和静音支架，效率翻倍！链接都在我主页置顶卡片里自取～',
            zhText: '之前踩过太多华而不实的坑，今天把桌面精简完只留了这 3 样：灯光、磁吸理线和静音支架，效率翻倍！链接都在我主页置顶卡片里自取～',
            hashtags: ['#桌搭分享', '#数码好物', '#居家办公'],
            poster: infPersonaArt,
          },
        ],
      },
    },
  },
  'design-full-chain': {
    sampleBrand: 'AeroNote AI · Product Launch Kit',
    zhSampleBrand: 'AeroNote AI · 新品首发官网与宣发套件',
    sampleCaption: 'Cohesive launch showcase: landing page, hero visuals, embedded HTML, promo video & launch posts.',
    zhSampleCaption: '标杆新品发布样板：替换产品卖点或官网链接，一次产出风格统一的首发落地页、配图与宣传片。',
    brandDna: {
      brand: 'AeroNote AI',
      zhBrand: 'AeroNote AI',
      domain: 'aeronote.ai',
      tagline: 'Turn 1-hour reviews into specs in 10 seconds',
      zhTagline: 'AI 会议转需求文档 · 产品团队效率引擎',
      palette: ['oklch(0.59 0.2 277)', 'var(--motion-bg)', 'oklch(0.93 0.03 274)'],
    },
    steps: {
      'landing-page': {
        summary: 'Editorial launch page structured for Product Hunt & paid traffic conversion.',
        zhSummary: '专为 Product Hunt 与投放流量打造的新品首发落地页结构，信息层级清晰。',
        page: {
          domain: 'aeronote.ai/launch',
          headline: 'Turn 1-Hour Meetings into Actionable Specs in 10 Seconds.',
          zhHeadline: '1 小时产品评审会，10 秒自动沉淀成可执行需求文档',
          subline: 'Built for fast-moving product & design teams · Try free without credit card',
          zhSubline: '专为高节奏产品与设计团队打造 · 免费试用无需绑卡',
          priceBadge: 'v2.0 Launch Special',
          zhPriceBadge: 'v2.0 首发限时 8 折',
          sections: [
            { label: 'Hero + Live Demo CTA', zhLabel: '首屏价值主张 + 立即试用' },
            { label: 'Before / After Workflow', zhLabel: '效率前后对比模块' },
            { label: 'Customer Social Proof', zhLabel: '标杆客户背书墙' },
            { label: 'Pricing & Waitlist', zhLabel: '套餐对比与注册转化' },
          ],
          poster: designLandingPageArt,
        },
      },
      'page-images': {
        summary: '4 bespoke hero & feature illustrations sharing one cohesive design system.',
        zhSummary: '与落地页色调完全统一的 4 张首屏与核心功能插画。',
        images: [
          { title: 'Hero Feature Banner', zhTitle: '首屏主视觉', tag: '16:9 Hero', zhTag: '首屏 16:9', src: designPageImagesArt, ratio: '16:9' },
          { title: 'Product Showcase Grid', zhTitle: '核心能力配图', tag: 'Feature', zhTag: '卖点图', src: designEmbedImagesArt, ratio: '16:9' },
          { title: 'Launch Card Visual', zhTitle: '发布海报图', tag: 'Social', zhTag: '宣发海报', src: designSocialArt, ratio: '4:5' },
        ],
      },
      'embed-images': {
        summary: 'All generated visuals automatically embedded into the HTML project with clean relative paths.',
        zhSummary: '已将生成的视觉素材自动内嵌进独立站 HTML 源码，离线打开图片路径 100% 完整。',
        page: {
          domain: 'aeronote.ai/launch (images embedded)',
          headline: 'Final Ready-to-Deploy Launch Page',
          zhHeadline: '已完成图文合版的上线级落地页',
          subline: 'Zero broken image links · Exportable as standalone ZIP',
          zhSubline: '无外链依赖 · 一键导出 ZIP 即可直接部署',
          sections: [
            { label: 'Hero Visual Embedded', zhLabel: '首屏视觉已内嵌' },
            { label: 'Feature Cards Synced', zhLabel: '卖点配图已合版' },
            { label: 'Responsive Ready', zhLabel: '桌面与移动端适配' },
          ],
          poster: designEmbedImagesArt,
        },
      },
      'promo-video': {
        summary: '20-second crisp product launch film designed for Hero embed, X, and Product Hunt.',
        zhSummary: '专为官网首屏、X 与 Product Hunt 打造的 20 秒节奏感新品发布片。',
        video: {
          title: 'AeroNote v2.0 Launch Promo · 20s',
          zhTitle: 'AeroNote v2.0 新品首发宣传片 · 20 秒',
          duration: '00:20',
          aspect: '16:9',
          poster: designPromoVideoArt,
          beats: [
            { time: '00–04s', label: 'Problem Statement', zhLabel: '痛点抛出', detail: 'Messy meeting notes -> single clean command', zhDetail: '杂乱会议纪要瞬间收敛成清晰指令' },
            { time: '04–15s', label: 'UI Magic Moment', zhLabel: '产品核心高光演示', detail: '3 fast UI zooms showing instant spec generation', zhDetail: '3 组丝滑界面特写展示 10 秒出文档' },
            { time: '15–20s', label: 'Brand Lockup & URL', zhLabel: '品牌定版与试用引导', detail: 'Logo reveal + "Try free at aeronote.ai"', zhDetail: '品牌定版 + 官网免费试用引导' },
          ],
        },
      },
      social: {
        summary: 'Launch-day announcement threads for X, LinkedIn, Instagram, and Xiaohongshu.',
        zhSummary: '为首发日准备好的 X 推文、LinkedIn 官宣与小红书体验帖。',
        posts: [
          {
            platform: 'x',
            handle: '@aeronote_ai',
            aspect: '16:9',
            title: 'We just launched AeroNote 2.0',
            zhTitle: 'AeroNote 2.0 正式发布',
            text: 'Stop spending Friday afternoons cleaning up meeting notes. AeroNote 2.0 turns any review call into an actionable spec in 10 seconds. Try it free today -> aeronote.ai',
            zhText: '告别周五下午整理会议纪要！AeroNote 2.0 正式上线，1 小时评审会 10 秒转成结构化需求文档，点击官网立即免费体验。',
            hashtags: ['#ProductLaunch', '#AIWorkflow'],
            poster: designPromoVideoArt,
          },
          {
            platform: 'linkedin',
            handle: 'AeroNote',
            aspect: '1:1',
            title: 'Introducing AeroNote 2.0 for Product Teams',
            zhTitle: '面向产品与设计团队的 AeroNote 2.0',
            text: 'Over the past 6 months we worked with 80+ product teams to eliminate the gap between discussion and execution. Today we are opening v2.0 to everyone.',
            zhText: '过去 6 个月我们与 80+ 产品设计团队共创，打通讨论到落地的最后一公里。今天 AeroNote 2.0 正式面向所有团队开放试用。',
            hashtags: ['#ProductManagement', '#DesignOps', '#SaaS'],
            poster: designLandingPageArt,
          },
        ],
      },
    },
  },
  'motion-full-chain': {
    sampleBrand: 'Bloom Pour-Over Coffee · 20s Brand Film',
    zhSampleBrand: 'Bloom 手冲咖啡壶 · 20 秒品牌动效短片',
    sampleCaption: 'Storyboard frames, 20s motion film, custom soundtrack, and social distribution pack.',
    zhSampleCaption: '标杆品牌短片样板：一次串联分镜图、20 秒动效成片、定制配乐与宣发帖。',
    brandDna: {
      brand: 'Bloom Objects',
      zhBrand: 'Bloom Objects',
      domain: 'bloomobjects.co',
      tagline: 'Tactile ceramic tools for morning rituals',
      zhTagline: '温润器物设计 · 清晨手冲生活美学',
      palette: ['oklch(0.65 0.2 41)', 'var(--motion-panel)', 'oklch(0.95 0.04 68)'],
    },
    steps: {
      storyboard: {
        summary: '4 visual key frames locking lighting, camera angles, and story progression.',
        zhSummary: '锁定光影、镜头语言与故事节奏的 4 张核心分镜。',
        images: [
          { title: 'Scene 1 · Morning Steam', zhTitle: '分镜 1 · 晨光水雾', tag: '00–05s', zhTag: '00–05s', src: motionStoryboardArt, ratio: '16:9' },
          { title: 'Scene 2 · Pour Macro', zhTitle: '分镜 2 · 手冲微距', tag: '05–12s', zhTag: '05–12s', src: motionFilmArt, ratio: '16:9' },
          { title: 'Scene 3 · Brand Reveal', zhTitle: '分镜 3 · 品牌定版', tag: '12–20s', zhTag: '12–20s', src: motionSocialArt, ratio: '16:9' },
        ],
      },
      'motion-film': {
        summary: 'Editable 20s OpenMotion film with kinetic typography and smooth transitions.',
        zhSummary: '可继续进时间线精修的 20 秒动效成片，含流畅转场与动态排版。',
        video: {
          title: 'Bloom Pour-Over · 20s Brand Film',
          zhTitle: 'Bloom 手冲咖啡壶 · 20 秒品牌发布片',
          duration: '00:20',
          aspect: '16:9',
          poster: motionFilmArt,
          beats: [
            { time: '00–05s', label: 'Atmosphere Open', zhLabel: '氛围开场', detail: 'Warm sunlight over brushed ceramic kettle', zhDetail: '晨光掠过磨砂陶瓷壶身，建立高级氛围' },
            { time: '05–14s', label: 'Ritual Motion', zhLabel: '核心动作韵律', detail: 'Slow-motion pour synced with subtle type callouts', zhDetail: '水流慢镜配合极简卖点文字卡点出现' },
            { time: '14–20s', label: 'Signature Lockup', zhLabel: '品牌落版', detail: 'Logo + tagline + launch date', zhDetail: '品牌标语与首发日期定版' },
          ],
        },
      },
      soundtrack: {
        summary: 'Custom-timed background score tailored to match the 20s film edit.',
        zhSummary: '按 20 秒成片情绪起伏定制的背景配乐，自动对齐高潮落点。',
        audio: {
          title: 'Warm Acoustic Dawn · 20s Score',
          zhTitle: '晨光原声配乐 · 20 秒定制版',
          duration: '00:20',
          mood: 'Warm piano · Soft percussion · 92 BPM',
          zhMood: '温暖钢琴 · 轻打击乐 · 92 BPM',
          poster: motionSoundtrackArt,
          transcript: 'Instrumental score: soft felt piano intro (0-5s), warm swell at pour beat (6-14s), crisp chime resolve (15-20s).',
          zhTranscript: '纯音乐编配：0-5s 轻柔毡锤钢琴入场，6-14s 弦乐渐强配合注水高潮，15-20s 清脆收尾。',
        },
      },
      social: {
        summary: 'Launch captions ready for Instagram, X, and Xiaohongshu.',
        zhSummary: '已配套生成适配多平台的品牌短片发布文案。',
        posts: [
          {
            platform: 'instagram',
            handle: '@bloom.objects',
            aspect: '4:5',
            title: 'Mornings deserve a quieter ritual.',
            zhTitle: '把清晨的 3 分钟，还给一杯好手冲',
            text: 'Meet the Bloom Pour-Over Kettle — precision gooseneck flow, matte stoneware finish, and balanced ergonomics. Now available for pre-order.',
            zhText: 'Bloom 磨砂陶瓷手冲壶正式开启预售。精准细嘴控流、温润握感，让每天清晨多一份从容仪式感。',
            hashtags: ['#DesignObjects', '#PourOverCoffee', '#BrandFilm'],
            poster: motionFilmArt,
          },
        ],
      },
    },
  },
  'gemini-4-neon': {
    sampleBrand: 'OPEN DESIGN · Neon Firefly Code Motion',
    zhSampleBrand: 'OPEN DESIGN · 霓虹粒子交互代码动效',
    sampleCaption: 'Runnable interactive HTML code animation, high-res stills, 15s capture, and tech posts.',
    zhSampleCaption: '标杆代码动效样板：一次生成可运行交互代码动画、高清关键帧、15 秒成片与技术分享帖。',
    brandDna: {
      brand: 'OpenDesign Lab',
      zhBrand: 'OpenDesign Lab',
      domain: 'demo.opendesign.ai',
      tagline: 'Interactive 60fps creative coding experiments',
      zhTagline: '60fps 实时代码动效与创意实验',
      palette: ['var(--motion-accent)', 'var(--motion-bg)', 'var(--color-media)'],
    },
    steps: {
      'code-animation': {
        summary: 'Interactive HTML/Canvas animation you can inspect, remix, or embed live.',
        zhSummary: '可直接交互预览、改参数或嵌入官网的 HTML/Canvas 实时动效代码。',
        page: {
          domain: 'demo.opendesign.ai/neon-particles',
          headline: 'Interactive Neon Particle Typography',
          zhHeadline: '霓虹萤火虫粒子汇聚交互动效',
          subline: '60fps HTML5 Canvas · Mouse repulsion & color glow controls',
          zhSubline: '60fps 实时渲染 · 支持鼠标扰动与霓虹辉光参数调节',
          sections: [
            { label: 'Live 60fps Canvas', zhLabel: '60fps 实时粒子渲染' },
            { label: 'Editable Code Source', zhLabel: '完整可编辑源码' },
            { label: '1-Click Video Export', zhLabel: '一键录制高清视频' },
          ],
          poster: geminiCodeAnimationArt,
        },
      },
      stills: {
        summary: '2 crisp high-resolution hero stills captured at peak visual bloom.',
        zhSummary: '在粒子辉光峰值瞬间抓取的 2 张高清主视觉静态帧。',
        images: [
          { title: 'Peak Bloom Frame', zhTitle: '粒子汇聚高光帧', tag: '16:9 4K', zhTag: '16:9 高清', src: geminiStillsArt, ratio: '16:9' },
          { title: 'Neon Trail Detail', zhTitle: '辉光轨迹特写', tag: 'Cover', zhTag: '封面帧', src: geminiCodeAnimationArt, ratio: '16:9' },
        ],
      },
      film: {
        summary: '15-second seamless loop capture ready for X and hero backgrounds.',
        zhSummary: '可直接发推或做官网背景的 15 秒无缝循环动效成片。',
        video: {
          title: 'Neon Firefly Typography · 15s Loop',
          zhTitle: '霓虹粒子字效 · 15 秒循环成片',
          duration: '00:15',
          aspect: '16:9',
          poster: geminiFilmArt,
          beats: [
            { time: '00–04s', label: 'Swarm Drift', zhLabel: '粒子游离入场', detail: 'Glowing fireflies emerge across twilight ocean horizon', zhDetail: '黄昏海面微光粒子浮现并加速聚集' },
            { time: '04–11s', label: 'Typography Lock', zhLabel: '字样汇聚定格', detail: 'Particles snap into crisp OPEN DESIGN neon typography', zhDetail: '数千粒子精准汇聚成 OPEN DESIGN 霓虹字样' },
            { time: '11–15s', label: 'Pulse & Loop', zhLabel: '呼吸辉光循环', detail: 'Subtle bloom pulse dissolves smoothly back to frame 1', zhDetail: '辉光脉冲后平滑散开形成无缝循环' },
          ],
        },
      },
      social: {
        summary: 'Developer & design community share posts with technical highlights.',
        zhSummary: '面向 X 与技术社区的动效展示文案。',
        posts: [
          {
            platform: 'x',
            handle: '@opendesign_ai',
            aspect: '16:9',
            title: 'Built a 60fps neon particle reveal in pure HTML5 Canvas',
            zhTitle: '用纯 HTML5 Canvas 生成的 60fps 霓虹粒子字效',
            text: 'One prompt -> interactive Canvas animation, 4K key stills, and a 15s loop capture. No After Effects timeline needed.',
            zhText: '一句话直接生成可交互 Canvas 动效、高清关键帧和 15 秒成片，完全不用开 AE 手K关键帧。',
            hashtags: ['#CreativeCoding', '#MotionDesign', '#WebGL'],
            poster: geminiSocialArt,
          },
        ],
      },
    },
  },
};

export type QuickUrlSample = {
  label: string;
  zhLabel: string;
  url: string;
  patch: Record<string, string>;
  zhPatch: Record<string, string>;
};

export const quickUrlSamples: Partial<Record<ScenarioId, readonly QuickUrlSample[]>> = {
  'black-friday': [
    {
      label: 'Shopify · Weekender Tote',
      zhLabel: '示例链接 · 假日托特包',
      url: 'https://shop.northline.com/products/holiday-weekender-tote',
      patch: {
        productName: 'Holiday Weekender Tote',
        brandName: 'Northline Studio',
        originalPrice: '$129',
        salePrice: '$79',
        discountPercent: '39% OFF',
        promoCode: 'SAVE40',
        pageUrl: 'https://shop.northline.com/products/holiday-weekender-tote',
        idea: 'Full-grain Italian leather tote with padded 16" laptop sleeve, brass hardware, and complimentary holiday gift box.',
      },
      zhPatch: {
        productName: '假日头层牛皮周末托特包',
        brandName: 'Northline Studio',
        originalPrice: '¥999',
        salePrice: '¥599',
        discountPercent: '立减 40%',
        promoCode: 'SAVE40',
        pageUrl: 'https://shop.northline.com/products/holiday-weekender-tote',
        idea: '头层小牛皮与黄铜五金，内置 16 寸防震电脑仓，限时立减 40% 并赠定制礼盒。',
      },
    },
    {
      label: 'Amazon · Magnetic Keyboard',
      zhLabel: '示例链接 · 磁轴键盘',
      url: 'https://amazon.com/dp/keypulse-pro-75',
      patch: {
        productName: 'KeyPulse Pro 75% Magnetic Keyboard',
        brandName: 'PulseLab',
        originalPrice: '$199',
        salePrice: '$99',
        discountPercent: '50% OFF',
        promoCode: 'SAVE50',
        pageUrl: 'https://amazon.com/dp/keypulse-pro-75',
        idea: 'CNC anodized aluminum 75% keyboard with 0.1mm rapid-trigger magnetic switches and hot-swap RGB.',
      },
      zhPatch: {
        productName: 'KeyPulse Pro 75% 磁轴机械键盘',
        brandName: 'PulseLab',
        originalPrice: '¥1399',
        salePrice: '¥699',
        discountPercent: '5 折直降',
        promoCode: 'SAVE50',
        pageUrl: 'https://amazon.com/dp/keypulse-pro-75',
        idea: '全铝 CNC 机身、0.1mm 急速触发磁轴、热插拔 RGB 电竞键盘，限时半价抢购。',
      },
    },
  ],
  'design-full-chain': [
    {
      label: 'Site · aeronote.ai',
      zhLabel: '示例官网 · AeroNote AI',
      url: 'https://aeronote.ai',
      patch: {
        productName: 'AeroNote 2.0',
        brandName: 'AeroNote',
        pageUrl: 'https://aeronote.ai',
        audience: 'product & design teams',
        cta: 'Try free today',
        idea: 'Turn 1-hour product review calls into structured specs, action items, and shareable summaries in 10 seconds.',
      },
      zhPatch: {
        productName: 'AeroNote 2.0',
        brandName: 'AeroNote',
        pageUrl: 'https://aeronote.ai',
        audience: '高节奏产品与设计团队',
        cta: '免费立即试用',
        idea: '1 小时产品评审会 10 秒沉淀为结构化需求文档与待办清单，打通讨论到落地最后一公里。',
      },
    },
  ],
};

/** Validates a user-entered product/site URL or resolves a curated built-in sample without fabricating prices. */
export function parseQuickProductUrl(
  rawUrl: string,
  scenarioId: ScenarioId,
  isZh: boolean,
): { patch: Record<string, string>; isSample: boolean } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2000) return null;
  const matchedSample = (quickUrlSamples[scenarioId] ?? []).find(
    sample => sample.url.toLowerCase() === trimmed.toLowerCase(),
  );
  if (matchedSample) {
    return { patch: isZh ? matchedSample.zhPatch : matchedSample.patch, isSample: true };
  }

  let normalized = trimmed;
  if (!/^https?:\/\//i.test(normalized)) normalized = `https://${normalized}`;
  try {
    const parsed = new URL(normalized);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || !parsed.hostname.includes('.')) return null;
    return {
      patch: { pageUrl: parsed.href },
      isSample: false,
    };
  } catch {
    return null;
  }
}

export type CampaignCreativeKind = 'image' | 'page' | 'video' | 'audio' | 'social';
export type CampaignVisualMode = 'native' | 'anchor' | 'derived';
export type CampaignCropVariant = 'hero' | 'detail' | 'scene' | 'offer';

export type CampaignCreativeCard = {
  id: string;
  stepId: string;
  kind: CampaignCreativeKind;
  angle: SellingAngleId;
  channelLabel: string;
  ratio: string;
  poster: string;
  headline: string;
  subcopy: string;
  priceTag?: string;
  ctaText: string;
  hashtags?: readonly string[];
  beats?: ShowcaseVideoPreview['beats'];
  sections?: ShowcasePagePreview['sections'];
  domain?: string;
  platform?: SocialPlatformId;
  duration?: string;
  visualMode?: CampaignVisualMode;
  cropVariant?: CampaignCropVariant;
  isHeroWide?: boolean;
};

export type CampaignLiveContext = {
  brand?: string;
  idea?: string;
  salePrice?: string;
  originalPrice?: string;
  promoCode?: string;
  cta?: string;
  styleLabel?: string;
  isGame?: boolean;
  sourceTemplateId?: string;
  sourceTemplatePoster?: string;
  sourceTemplateTitle?: string;
  customProductPreview?: string | null;
};

type CohesiveProductSuite = {
  id: string;
  brand: string;
  zhBrand: string;
  domain: string;
  palette: readonly [string, string, string];
  hero: string;
  detail: string;
  film: string;
  page: string;
  matchTemplateIds: readonly string[];
  matchPattern: RegExp;
};

const ALL_CURATED_POSTER_BY_ID = new Map<string, string>(
  [...curatedConversionTemplates, ...curatedAdTemplatesExtra, ...curatedAdTemplates].map(
    item => [item.id, item.poster] as const,
  ),
);

const COHESIVE_PRODUCT_SUITES: readonly CohesiveProductSuite[] = [
  {
    id: 'solis',
    brand: 'SOLIS',
    zhBrand: 'SOLIS 护肤套盒',
    domain: 'solis-skin.com',
    palette: ['oklch(0.79 0.06 72)', 'var(--motion-panel)', 'oklch(0.93 0.02 72)'],
    hero: ALL_CURATED_POSTER_BY_ID.get('conv-offer-skincare') ?? suiteSolisDetailArt,
    detail: suiteSolisDetailArt,
    film: suiteSolisFilmArt,
    page: suiteSolisPageArt,
    matchTemplateIds: ['conv-offer-skincare', 'suite-solis-page', 'suite-solis-detail', 'suite-solis-film'],
    matchPattern: /\bsolis\b/i,
  },
  {
    id: 'biome',
    brand: 'BIOME DAILY',
    zhBrand: 'BIOME 益生菌',
    domain: 'biome.com',
    palette: ['oklch(0.32 0.06 155)', 'oklch(0.6 0.05 148)', 'oklch(0.95 0.01 92)'],
    hero: ALL_CURATED_POSTER_BY_ID.get('conv-clinical-probiotic') ?? suiteBiomeDetailArt,
    detail: suiteBiomeDetailArt,
    film: suiteBiomeFilmArt,
    page: suiteBiomePageArt,
    matchTemplateIds: ['conv-clinical-probiotic', 'suite-biome-page', 'suite-biome-detail', 'suite-biome-film'],
    matchPattern: /\bbiome\b|益生菌/i,
  },
  {
    id: 'aura-pro',
    brand: 'AURA PRO',
    zhBrand: 'AURA PRO 降噪耳机',
    domain: 'aurapro.audio',
    palette: ['var(--motion-muted)', 'var(--motion-raised)', 'var(--motion-strong)'],
    hero: ALL_CURATED_POSTER_BY_ID.get('conv-callout-headphones') ?? suiteAuraDetailArt,
    detail: suiteAuraDetailArt,
    film: suiteAuraFilmArt,
    page: suiteAuraPageArt,
    matchTemplateIds: ['conv-callout-headphones', 'curated-aura-audio', 'suite-aura-page', 'suite-aura-detail', 'suite-aura-film'],
    matchPattern: /\baura\s*pro\b/i,
  },
];

function matchCohesiveSuite(live: CampaignLiveContext): CohesiveProductSuite | null {
  if (live.customProductPreview) return null;
  if (live.sourceTemplateId) {
    const byId = COHESIVE_PRODUCT_SUITES.find(suite => suite.matchTemplateIds.includes(live.sourceTemplateId!));
    if (byId) return byId;
  }
  const hay = `${live.sourceTemplateId ?? ''} ${live.sourceTemplateTitle ?? ''} ${live.brand ?? ''}`;
  if (!hay.trim()) return null;
  return COHESIVE_PRODUCT_SUITES.find(suite => suite.matchPattern.test(hay)) ?? null;
}

export type CampaignIdentityInfo = {
  brandTitle: string;
  thumb: string;
  palette: readonly [string, string, string];
  isDerivedAnchor: boolean;
  isCohesiveSuite: boolean;
};

export function resolveCampaignIdentity(
  scenarioId: ScenarioId,
  isZh: boolean,
  live: CampaignLiveContext,
  brandAccent: string,
): CampaignIdentityInfo {
  const kit = studioShowcaseKits[scenarioId];
  const suite = matchCohesiveSuite(live);
  if (suite) {
    return {
      brandTitle: live.brand?.trim() || (isZh ? suite.zhBrand : suite.brand),
      thumb: suite.hero,
      palette: [brandAccent, suite.palette[0], suite.palette[2]],
      isDerivedAnchor: false,
      isCohesiveSuite: true,
    };
  }
  const anchorPoster = live.customProductPreview || live.sourceTemplatePoster;
  if (anchorPoster) {
    const rawTitle = live.brand?.trim() || live.sourceTemplateTitle?.split('·')[0]?.trim() || (isZh ? '已选商品主视觉' : 'Selected product');
    return {
      brandTitle: rawTitle,
      thumb: anchorPoster,
      palette: [brandAccent, 'var(--motion-text)', 'var(--motion-border-strong)'],
      isDerivedAnchor: true,
      isCohesiveSuite: false,
    };
  }
  const firstStep = Object.values(kit.steps)[0];
  const fallbackThumb = firstStep?.images?.[0]?.src || firstStep?.page?.poster || firstStep?.video?.poster || bfProductImagesArt;
  return {
    brandTitle: live.brand?.trim() || (isZh ? kit.brandDna.zhBrand : kit.brandDna.brand),
    thumb: fallbackThumb,
    palette: [brandAccent, kit.brandDna.palette[0], kit.brandDna.palette[2]],
    isDerivedAnchor: false,
    isCohesiveSuite: true,
  };
}

const SUITE_IMAGE_SLOTS_ZH = ['主视觉精修图', '核心卖点特写', '场景氛围主图', '大促转化主图'] as const;
const SUITE_IMAGE_SLOTS_EN = ['Hero Studio Shot', 'Detail Callout', 'Lifestyle Scene', 'Offer Spotlight'] as const;
const GAME_IMAGE_SLOTS_ZH = ['游戏封面 · 全商店比例', '商店截图 · 核心玩法', '社交媒体图片 · 信息流', '游戏内优惠 · 礼包弹窗'] as const;
const GAME_IMAGE_SLOTS_EN = ['Game Cover · All Ratios', 'Store Shot · Gameplay', 'Social Graphic · Feed', 'In-Game Offer · Popup'] as const;
const CROP_VARIANTS: readonly CampaignCropVariant[] = ['hero', 'detail', 'scene', 'offer'];

/**
 * Flattens a studio's benchmark kit into an Ads-Studio-style Campaign Board of
 * cohesive, carrier-differentiated creative tiles that NEVER mix unrelated brands.
 */
export function buildCampaignBoardCards(
  scenarioId: ScenarioId,
  isZh: boolean,
  live: CampaignLiveContext,
): CampaignCreativeCard[] {
  const kit = studioShowcaseKits[scenarioId];
  const cards: CampaignCreativeCard[] = [];
  const hasCustom = Boolean(live.brand || live.idea || live.salePrice);
  const isGame = Boolean(live.isGame);

  const suite = isGame ? null : matchCohesiveSuite(live);
  const anchorPoster = !suite ? (live.customProductPreview || live.sourceTemplatePoster || null) : null;
  const isDerivedMode = Boolean(anchorPoster);

  const cleanIdea = live.idea?.replace(/[。.!！]+$/, '') ?? '';
  const livePrice = live.salePrice
    ? isZh
      ? `${live.salePrice}${live.originalPrice ? ` · 原价 ${live.originalPrice}` : ''}${live.promoCode ? ` · 码 ${live.promoCode}` : ''}`
      : `${live.salePrice}${live.originalPrice ? ` · was ${live.originalPrice}` : ''}${live.promoCode ? ` · ${live.promoCode}` : ''}`
    : undefined;
  const effectiveBrand = live.brand?.trim()
    || (suite ? (isZh ? suite.zhBrand : suite.brand) : undefined)
    || (anchorPoster && live.sourceTemplateTitle ? live.sourceTemplateTitle.split('·')[0].trim() : undefined);
  const brandTag = effectiveBrand?.replace(/[\s·%]+/g, '').slice(0, 14);
  const defaultCta = live.cta || (isGame ? (isZh ? '立即试玩' : 'Play Free') : (isZh ? '立即抢购' : 'Shop Now'));
  const angleCycle: SellingAngleId[] = ['offer', 'proof', 'lifestyle', 'hook'];

  const suiteImagePosters = suite ? [suite.hero, suite.detail, suite.film, suite.detail] : null;
  const suiteSocialPosters = suite ? [suite.hero, suite.detail, suite.film] : null;

  let imageIndex = 0;
  let pageCount = 0;
  let socialIndex = 0;

  for (const [stepId, bundle] of Object.entries(kit.steps)) {
    if (bundle.images) {
      bundle.images.forEach((img, idx) => {
        const currentImgIdx = imageIndex;
        imageIndex += 1;
        const angle = img.angle ?? angleCycle[idx % angleCycle.length];
        const useGenericSlots = Boolean(suite || isDerivedMode || isGame);
        const slotTitle = isGame
          ? (isZh ? GAME_IMAGE_SLOTS_ZH[currentImgIdx % GAME_IMAGE_SLOTS_ZH.length] : GAME_IMAGE_SLOTS_EN[currentImgIdx % GAME_IMAGE_SLOTS_EN.length])
          : useGenericSlots
            ? (isZh ? SUITE_IMAGE_SLOTS_ZH[currentImgIdx % SUITE_IMAGE_SLOTS_ZH.length] : SUITE_IMAGE_SLOTS_EN[currentImgIdx % SUITE_IMAGE_SLOTS_EN.length])
            : (isZh ? img.zhTitle : img.title);

        let poster = img.src;
        let visualMode: CampaignVisualMode = 'native';
        const cropVariant = CROP_VARIANTS[currentImgIdx % CROP_VARIANTS.length];

        if (suiteImagePosters) {
          poster = suiteImagePosters[currentImgIdx % suiteImagePosters.length];
          visualMode = 'native';
        } else if (anchorPoster) {
          poster = anchorPoster;
          visualMode = currentImgIdx === 0 ? 'anchor' : 'derived';
        }

        cards.push({
          id: `${stepId}:img:${idx}`,
          stepId,
          kind: 'image',
          angle,
          channelLabel: isGame
            ? (isZh ? `${idx === 0 ? '1024×500 封面' : idx === 1 ? '商店截图' : '全商店延展'} · ${img.ratio}` : `${idx === 0 ? '1024×500 Cover' : 'Store Asset'} · ${img.ratio}`)
            : (isZh ? `${img.zhTag} · ${img.ratio}` : `${img.tag} · ${img.ratio}`),
          ratio: img.ratio,
          poster,
          headline: effectiveBrand
            ? `${effectiveBrand} · ${slotTitle}`
            : slotTitle,
          subcopy: cleanIdea || (isZh ? bundle.zhSummary : bundle.summary),
          priceTag: idx === 1 ? (livePrice ?? (isGame ? (isZh ? '全商店规格' : 'Store Ready') : (isZh ? '限时特惠' : 'Limited Offer'))) : livePrice,
          ctaText: defaultCta,
          visualMode,
          cropVariant,
        });
      });
    }

    if (bundle.page) {
      const isPrimaryPage = pageCount === 0;
      pageCount += 1;
      const pagePoster = suite ? suite.page : (anchorPoster ?? bundle.page.poster);
      const visualMode: CampaignVisualMode = isDerivedMode || isGame ? 'derived' : 'native';
      const slug = effectiveBrand?.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 16) || 'opengame';
      cards.push({
        id: `${stepId}:page`,
        stepId,
        kind: 'page',
        angle: 'offer',
        channelLabel: isGame
          ? (isZh ? 'Steam / TapTap 商店页' : 'Steam / TapTap Listing')
          : (isZh ? '1280px 独立站 HTML' : '1280px HTML Page'),
        ratio: '16:10',
        poster: pagePoster,
        headline: effectiveBrand
          ? isGame
            ? (isZh
              ? `${effectiveBrand}${isPrimaryPage ? ' · 商店详情页' : ' · 预约落地页'}`
              : `${effectiveBrand}${isPrimaryPage ? ' · Store Page' : ' · Pre-Order Page'}`)
            : (isZh
              ? `${effectiveBrand}${isPrimaryPage ? ' · 官网落地页' : ' · 详情转化页'}`
              : `${effectiveBrand}${isPrimaryPage ? ' · Landing Page' : ' · Detail Page'}`)
          : (isZh ? bundle.page.zhHeadline : bundle.page.headline),
        subcopy: cleanIdea || (isZh ? bundle.page.zhSubline : bundle.page.subline),
        priceTag: livePrice || (isGame ? (isZh ? '免费试玩 · 加入愿望单' : 'Play Free · Wishlist') : (isZh ? bundle.page.zhPriceBadge : bundle.page.priceBadge)),
        ctaText: defaultCta,
        sections: bundle.page.sections,
        domain: suite
          ? suite.domain
          : isGame
            ? `store.steampowered.com/app/${slug}`
            : effectiveBrand
              ? `shop.${slug}.com`
              : bundle.page.domain,
        visualMode,
        isHeroWide: isPrimaryPage,
      });
    }

    if (bundle.video) {
      const adaptedBeats = bundle.video.beats.map((beat, idx) => {
        if (!hasCustom && !effectiveBrand) return beat;
        if (idx === 0 && effectiveBrand) {
          return {
            ...beat,
            detail: isGame
              ? `3s action hook for ${effectiveBrand} + world reveal`
              : `Macro reveal of ${effectiveBrand} + bold ${live.salePrice ?? 'offer'} hook`,
            zhDetail: isGame
              ? `「${effectiveBrand}」3 秒高能动作钩子 + 世界观开场`
              : `「${effectiveBrand}」细节特写开场 +${live.salePrice ? `「限时 ${live.salePrice}」` : '利益点'}卡点入场`,
          };
        }
        if (idx === 1 && cleanIdea) {
          return { ...beat, detail: cleanIdea, zhDetail: isGame ? `实机核心玩法节奏混剪：${cleanIdea}` : `画面实测演示：${cleanIdea}` };
        }
        if (idx === 2 && (live.salePrice || live.promoCode || isGame)) {
          return {
            ...beat,
            detail: isGame ? `Play Free end card + Wishlist CTA` : `${live.originalPrice ? `${live.originalPrice} -> ` : ''}${live.salePrice ?? ''} + code ${live.promoCode ?? ''}`,
            zhDetail: isGame ? '立即试玩尾帧 + TapTap / Steam 预约引导' : `${live.originalPrice ? `${live.originalPrice} → ` : ''}${live.salePrice ?? ''} 价格锚点${live.promoCode ? ` + 码 ${live.promoCode}` : ''} 促单`,
          };
        }
        return beat;
      });
      cards.push({
        id: `${stepId}:video`,
        stepId,
        kind: 'video',
        angle: 'hook',
        channelLabel: `${bundle.video.duration} · ${bundle.video.aspect}`,
        ratio: bundle.video.aspect.includes('9:16') ? '9:16' : '16:9',
        poster: suite ? suite.film : (anchorPoster ?? bundle.video.poster),
        headline: effectiveBrand
          ? isGame
            ? (isZh ? `${effectiveBrand} · ${bundle.video.duration} 宣传预告片` : `${effectiveBrand} · ${bundle.video.duration} Trailer`)
            : (isZh ? `${effectiveBrand} · ${bundle.video.duration} 带货大片` : `${effectiveBrand} · ${bundle.video.duration} Film`)
          : (isZh ? bundle.video.zhTitle : bundle.video.title),
        subcopy: cleanIdea || (isZh ? bundle.zhSummary : bundle.summary),
        priceTag: livePrice,
        ctaText: defaultCta,
        beats: adaptedBeats,
        duration: bundle.video.duration,
        visualMode: isDerivedMode ? 'derived' : 'native',
      });
    }

    if (bundle.audio) {
      cards.push({
        id: `${stepId}:audio`,
        stepId,
        kind: 'audio',
        angle: 'hook',
        channelLabel: `${bundle.audio.duration} · ${isGame ? (isZh ? '预告配乐 / 音效' : 'Trailer Audio') : (isZh ? '口播 / 配乐' : 'Audio')}`,
        ratio: '16:9',
        poster: suite ? suite.film : (anchorPoster ?? bundle.audio.poster),
        headline: effectiveBrand
          ? (isZh ? `${effectiveBrand} · ${isGame ? '宣传片配乐/音效' : '定制配音/配乐'}` : `${effectiveBrand} · Audio`)
          : (isZh ? bundle.audio.zhTitle : bundle.audio.title),
        subcopy: hasCustom && cleanIdea
          ? (isZh ? `「${effectiveBrand ? `${isGame ? '' : '实测 '}${effectiveBrand}：` : ''}${cleanIdea}」` : `"${effectiveBrand ? `${effectiveBrand}: ` : ''}${cleanIdea}"`)
          : (isZh ? bundle.audio.zhTranscript : bundle.audio.transcript),
        ctaText: defaultCta,
        duration: bundle.audio.duration,
        visualMode: isDerivedMode ? 'derived' : 'native',
      });
    }

    if (bundle.posts) {
      bundle.posts.forEach((post, idx) => {
        const currentSocialIdx = socialIndex;
        socialIndex += 1;
        const postAngle: SellingAngleId = post.platform === 'tiktok' ? 'hook' : post.platform === 'xiaohongshu' ? 'lifestyle' : 'offer';
        const tags = (hasCustom || suite || isGame) && brandTag
          ? isGame
            ? [`#${brandTag}`, '#IndieGame', '#OpenGame']
            : (post.platform === 'xiaohongshu' || post.platform === 'douyin'
              ? [`#${brandTag}`, '#好物种草', '#限时特惠']
              : [`#${brandTag}`, '#FeaturedDeal', '#LaunchKit'])
          : post.hashtags;
        const postPoster = suiteSocialPosters
          ? suiteSocialPosters[currentSocialIdx % suiteSocialPosters.length]
          : (anchorPoster ?? post.poster);
        cards.push({
          id: `${stepId}:social:${post.platform}:${idx}`,
          stepId,
          kind: 'social',
          angle: postAngle,
          platform: post.platform,
          channelLabel: `${post.platform.toUpperCase()} · ${post.aspect}`,
          ratio: post.aspect,
          poster: postPoster,
          headline: effectiveBrand
            ? isGame
              ? (isZh
                ? `${effectiveBrand} · ${post.platform === 'xiaohongshu' ? '小红书安利图' : post.platform === 'tiktok' ? 'TikTok 买量帖' : 'X / 社区宣发帖'}`
                : `${effectiveBrand} · ${post.platform} launch post`)
              : (isZh
                ? `${effectiveBrand} · ${post.platform === 'xiaohongshu' ? '小红书种草帖' : post.platform === 'tiktok' ? 'TikTok 投流帖' : 'Instagram 品牌帖'}`
                : `${effectiveBrand} · ${post.platform} post`)
            : (isZh ? (post.zhTitle ?? post.title ?? '') : (post.title ?? '')),
          subcopy: (hasCustom || suite) && cleanIdea
            ? (isZh ? `${cleanIdea}${live.salePrice ? `。${isGame ? '首发活动 ' : '活动限时 '}${live.salePrice}` : ''}${live.promoCode ? `，码 ${live.promoCode}` : ''}。` : `${cleanIdea}.${live.salePrice ? ` Now ${live.salePrice}` : ''}${live.promoCode ? ` · Code ${live.promoCode}` : ''}.`)
            : (isZh ? post.zhText : post.text),
          priceTag: livePrice,
          ctaText: defaultCta,
          hashtags: tags,
          visualMode: isDerivedMode ? 'derived' : 'native',
        });
      });
    }
  }

  // Reorder into a cohesive Campaign Moodboard hierarchy:
  // Row 1: [Hero Image (1 col)] + [Primary Landing Page (2 cols wide)]
  // Row 2+: Detail & Scene Images -> Commercial Video -> Social Posts -> Remaining pages
  const primaryImage = cards.find(c => c.kind === 'image');
  const primaryPage = cards.find(c => c.kind === 'page' && c.isHeroWide);
  const rest = cards.filter(c => c !== primaryImage && c !== primaryPage);
  const ordered: CampaignCreativeCard[] = [];
  if (primaryImage) ordered.push(primaryImage);
  if (primaryPage) ordered.push(primaryPage);

  const restImages = rest.filter(c => c.kind === 'image');
  const restVideo = rest.filter(c => c.kind === 'video' || c.kind === 'audio');
  const restSocial = rest.filter(c => c.kind === 'social');
  const restPages = rest.filter(c => c.kind === 'page');

  // Interleave so Row 2 showcases Detail + Video + Scene/Social right above the fold!
  if (restImages[0]) ordered.push(restImages[0]);
  if (restVideo[0]) ordered.push(restVideo[0]);
  if (restSocial[0]) ordered.push(restSocial[0]);
  ordered.push(...restImages.slice(1), ...restVideo.slice(1), ...restSocial.slice(1), ...restPages);

  return ordered;
}
