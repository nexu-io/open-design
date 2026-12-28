import { scenarioDefinitions, type ScenarioDefinition, type ScenarioId, type ScenarioStepDefinition } from '../../../shared/scenarios';

/**
 * Scene studios: each workflow is packaged as a ready-to-assemble commercial kit
 * organized by high-value customer scenarios (E-commerce, Marketing, Social/Creators, Film).
 */
export const studioScenes = [
  { id: 'all', label: 'All scenes', zhLabel: '全部方案', icon: 'apps-2-line' },
  { id: 'ecommerce', label: 'E-commerce', zhLabel: '电商卖货', icon: 'flashlight-line' },
  { id: 'marketing', label: 'Marketing', zhLabel: '新品发布', icon: 'sparkling-line' },
  { id: 'social', label: 'Social', zhLabel: '达人口播', icon: 'user-3-line' },
  { id: 'film', label: 'Film', zhLabel: '品牌短片', icon: 'film-line' },
] as const;

export type StudioSceneId = typeof studioScenes[number]['id'];

export type StudioStyleOption = {
  id: string;
  label: string;
  zhLabel: string;
  hint: string;
  zhHint: string;
  icon: string;
  /** Brief field values applied when selected. */
  patch: Record<string, string>;
};

export type StudioDeliverableMeta = {
  quantity: string;
  zhQuantity: string;
  credits: number;
};

export type ScenarioStudio = {
  /** Studio name shown on cards and in the studio view. */
  title: string;
  zhTitle: string;
  /** Highlight tier: commercial high-conversion kits lead above creative/tech studios. */
  tier: 'featured' | 'creative';
  /** Target buyer persona badge. */
  audience: string;
  zhAudience: string;
  /** Punchy commercial outcome hook ("1 photo in -> full kit out"). */
  valueHook: string;
  zhValueHook: string;
  /** Action-oriented marketing CTA. */
  ctaLabel: string;
  zhCtaLabel: string;
  /** Estimated generation turnaround. */
  etaLabel: string;
  zhEtaLabel: string;
  /** The one thing people type before the kit is made. */
  inputHint: string;
  zhInputHint: string;
  scenes: readonly Exclude<StudioSceneId, 'all'>[];
  /** Vertical-specific style or script framework options. */
  styleLabel: string;
  zhStyleLabel: string;
  styleOptions: readonly StudioStyleOption[];
  /** Per-step quantity & estimated credit cost. */
  deliverableMeta: Record<string, StudioDeliverableMeta>;
};

export const scenarioStudios: Record<ScenarioId, ScenarioStudio> = {
  'black-friday': {
    title: 'Promo Kit Studio',
    zhTitle: '电商大促带货套件',
    tier: 'featured',
    audience: 'E-commerce & DTC Sellers',
    zhAudience: '电商卖家 · 跨境独立站',
    valueHook: 'Confirmed product facts -> photos, local detail page, model-length clips and social drafts',
    zhValueHook: '手动确认商品资料 → 主图、本地详情页、模型时长片段与社媒草稿',
    ctaLabel: 'Make with my product',
    zhCtaLabel: '用我的商品做同款',
    etaLabel: 'Depends on model and workflow',
    zhEtaLabel: '耗时取决于模型与流程',
    inputHint: 'Save a product link and supply confirmed facts and media manually. Parsing is not connected.',
    zhInputHint: '保存链接后手动补充并确认资料与素材；商品解析尚未接入。',
    scenes: ['ecommerce', 'marketing'],
    styleLabel: 'Visual direction',
    zhStyleLabel: '电商视觉风格',
    styleOptions: [
      { id: 'bf-bold', label: 'Flash Sale Punch', zhLabel: '大促强冲击', hint: 'High contrast & promo badges', zhHint: '高对比折扣角标、强转化', icon: 'flashlight-line', patch: { tone: 'bold' } },
      { id: 'bf-luxury', label: 'Quiet Luxury', zhLabel: '欧美极简轻奢', hint: 'Editorial lighting & clean grid', zhHint: '杂志光影、高级留白', icon: 'sparkling-line', patch: { tone: 'premium' } },
      { id: 'bf-studio', label: 'Clean Studio', zhLabel: '影棚质感白底', hint: 'Crisp Amazon / Shopify look', zhHint: '亚马逊 / 独立站标准精修', icon: 'camera-line', patch: { tone: 'informative' } },
      { id: 'bf-lifestyle', label: 'Warm Lifestyle', zhLabel: '场景种草氛围', hint: 'Natural daylight & gift feel', zhHint: '自然光场景、礼赠氛围', icon: 'sun-line', patch: { tone: 'friendly' } },
    ],
    deliverableMeta: {
      'product-images': { quantity: '4 stills', zhQuantity: '4 张主图', credits: 12 },
      'detail-page': { quantity: 'HTML page', zhQuantity: '详情页源码', credits: 15 },
      'sales-film': { quantity: 'Model-length clip', zhQuantity: '模型支持时长片段', credits: 28 },
      social: { quantity: '5 posts', zhQuantity: '5 平台帖', credits: 5 },
    },
  },
  'ai-influencer': {
    title: 'Virtual Creator Studio',
    zhTitle: '达人口播与自播套件',
    tier: 'featured',
    audience: 'Influencers & Live Sellers',
    zhAudience: '口播达人 · 自播商家',
    valueHook: '1 persona & topic -> lookbook stills, link-in-bio, voiceover, talking video & social posts',
    zhValueHook: '1 个人设与选题 → 出镜图 + 主页 + 配音 + 口播视频 + 多平台发布包',
    ctaLabel: 'Create my episode',
    zhCtaLabel: '定制我的口播期',
    etaLabel: '~3 min',
    zhEtaLabel: '约 3 分钟',
    inputHint: 'Pick your creator persona and script hook. Generate a complete vertical talking episode and bio page.',
    zhInputHint: '选好达人人设与口播脚本结构，一次产出整期出镜图、配音、竖屏口播片与主页。',
    scenes: ['social', 'ecommerce'],
    styleLabel: 'Script & persona framework',
    zhStyleLabel: '口播脚本框架',
    styleOptions: [
      { id: 'inf-hook', label: '3s Pain-Point Hook', zhLabel: '3 秒痛点钩子', hint: 'Stop-scroll problem -> proof -> CTA', zhHint: '痛点开场 → 实测对比 → 引导下单', icon: 'fire-line', patch: { voiceStyle: 'energetic' } },
      { id: 'inf-unbox', label: 'Unboxing & Try-on', zhLabel: '开箱种草测评', hint: 'Real hands-on feel & soft sell', zhHint: '第一视角开箱、真实体验种草', icon: 'gift-line', patch: { voiceStyle: 'friendly' } },
      { id: 'inf-expert', label: 'Pro Breakdown', zhLabel: '专业干货拆解', hint: 'Trusted authority & key takeaways', zhHint: '参数拆解、建立专业信任感', icon: 'shield-check-line', patch: { voiceStyle: 'calm' } },
      { id: 'inf-live', label: 'Live Promo Pitch', zhLabel: '自播限时促单', hint: 'Fast rhythm, price anchor & urgency', zhHint: '高频节奏、价格锚点与限时福利', icon: 'mic-line', patch: { voiceStyle: 'bold' } },
    ],
    deliverableMeta: {
      persona: { quantity: '3 looks', zhQuantity: '3 张形象照', credits: 10 },
      'home-page': { quantity: 'Bio page', zhQuantity: '聚合主页', credits: 12 },
      voice: { quantity: 'Voiceover', zhQuantity: '口播配音', credits: 8 },
      'talking-video': { quantity: '9:16 video', zhQuantity: '竖屏口播片', credits: 30 },
      social: { quantity: '5 posts', zhQuantity: '5 平台帖', credits: 5 },
    },
  },
  'design-full-chain': {
    title: 'Launch Kit Studio',
    zhTitle: '新品官网与宣发套件',
    tier: 'featured',
    audience: 'SaaS & New Product Launches',
    zhAudience: 'SaaS · 新消费品牌发布',
    valueHook: '1 launch brief -> high-converting landing page, visuals, promo video & launch posts',
    zhValueHook: '1 份发布说明 → 官网落地页 + 视觉配图 + 宣传短片 + 全网首发帖',
    ctaLabel: 'Build launch kit',
    zhCtaLabel: '组装新品发布包',
    etaLabel: '~3 min',
    zhEtaLabel: '约 3 分钟',
    inputHint: 'Describe your product launch or drop your site link to assemble a cohesive launch page, visuals, and video.',
    zhInputHint: '填好产品卖点或官网链接，一次生成风格统一的新品落地页、配图、宣传片与首发文案。',
    scenes: ['marketing', 'ecommerce'],
    styleLabel: 'Landing page aesthetic',
    zhStyleLabel: '落地页设计风格',
    styleOptions: [
      { id: 'launch-editorial', label: 'Minimal Editorial', zhLabel: '极简杂志风', hint: 'High-taste typography & space', zhHint: '高级排版、强品牌质感', icon: 'layout-2-line', patch: { visualStyle: 'minimal editorial' } },
      { id: 'launch-tech', label: 'Dark Tech', zhLabel: '深色科技发布', hint: 'Apple / Linear launch mood', zhHint: '深邃光效、硬件/AI 发布感', icon: 'computer-line', patch: { visualStyle: 'dark tech' } },
      { id: 'launch-vibrant', label: 'Vibrant Campaign', zhLabel: '高饱和营销', hint: 'Bold colors for social clicks', zhHint: '高点击撞色、强活动氛围', icon: 'palette-line', patch: { visualStyle: 'vibrant campaign' } },
      { id: 'launch-warm', label: 'Warm Consumer', zhLabel: '温暖新消费', hint: 'Soft tones & lifestyle trust', zhHint: '柔和质感、生活方式品牌', icon: 'sun-line', patch: { visualStyle: 'warm consumer' } },
    ],
    deliverableMeta: {
      'landing-page': { quantity: 'HTML page', zhQuantity: '官网落地页', credits: 15 },
      'page-images': { quantity: '4 visuals', zhQuantity: '4 张配图', credits: 12 },
      'embed-images': { quantity: 'Embedded', zhQuantity: '图文合版页', credits: 6 },
      'promo-video': { quantity: '20s promo', zhQuantity: '20s 宣传片', credits: 24 },
      social: { quantity: '5 posts', zhQuantity: '5 平台帖', credits: 5 },
    },
  },
  'motion-full-chain': {
    title: 'Story Film Studio',
    zhTitle: '品牌故事与动效短片',
    tier: 'creative',
    audience: 'Brand Teams & Video Creators',
    zhAudience: '品牌营销 · 创意视频团队',
    valueHook: '1 story concept -> storyboard frames, motion film, custom soundtrack & social cutdowns',
    zhValueHook: '1 句创意脚本 → 分镜图 + 动效成片 + 定制配乐 + 社媒分发文案',
    ctaLabel: 'Direct this film',
    zhCtaLabel: '一键制作短片套件',
    etaLabel: '~3–4 min',
    zhEtaLabel: '约 3–4 分钟',
    inputHint: 'Describe the mood and story arc. We assemble storyboard frames, motion film, soundtrack, and posts.',
    zhInputHint: '输入故事主线与画面调性，自动串联分镜、动效成片、配乐与宣发帖。',
    scenes: ['film', 'social'],
    styleLabel: 'Film look',
    zhStyleLabel: '成片视觉调性',
    styleOptions: [
      { id: 'film-cinema', label: 'Cinematic', zhLabel: '电影级质感', hint: 'Anamorphic lighting & depth', zhHint: '电影光影、强情绪张力', icon: 'film-line', patch: { visualStyle: 'cinematic' } },
      { id: 'film-kinetic', label: 'Kinetic Type', zhLabel: '节奏排版动效', hint: 'Fast cuts & bold typography', zhHint: '快切卡点、强信息表达', icon: 'text', patch: { visualStyle: 'kinetic typography' } },
      { id: 'film-product', label: 'Product Reel', zhLabel: '质感产品片', hint: 'Macro texture & smooth reveal', zhHint: '微距质感、丝滑运镜', icon: 'camera-lens-line', patch: { visualStyle: 'clean product reel' } },
      { id: 'film-playful', label: 'Playful Motion', zhLabel: '轻快创意风', hint: 'Bright palette & bouncy timing', zhHint: '明快配色、社媒强传播', icon: 'sparkling-line', patch: { visualStyle: 'playful' } },
    ],
    deliverableMeta: {
      storyboard: { quantity: '4 frames', zhQuantity: '4 张分镜', credits: 12 },
      'motion-film': { quantity: '20s film', zhQuantity: '20s 动效片', credits: 28 },
      soundtrack: { quantity: 'BGM', zhQuantity: '定制配乐', credits: 8 },
      social: { quantity: '4 posts', zhQuantity: '4 平台帖', credits: 4 },
    },
  },
  'gemini-4-neon': {
    title: 'Code Motion Studio',
    zhTitle: '交互代码动效实验室',
    tier: 'creative',
    audience: 'Design Engineers & Tech Demos',
    zhAudience: '技术演示 · 创意开发者',
    valueHook: '1 animation idea -> interactive code animation, key stills, video capture & tech posts',
    zhValueHook: '1 句动效创意 → 可交互代码动画 + 关键帧图 + 成片录制 + 技术分享帖',
    ctaLabel: 'Generate code motion',
    zhCtaLabel: '生成代码动效套件',
    etaLabel: '~2–3 min',
    zhEtaLabel: '约 2–3 分钟',
    inputHint: 'Describe the interactive visual or shader effect to get runnable code animation, stills, and video.',
    zhInputHint: '描述你想做的交互粒子、数据或代码动效，一次拿到可运行代码页、关键帧与分享视频。',
    scenes: ['film', 'marketing'],
    styleLabel: 'Visual shader style',
    zhStyleLabel: '动效风格预设',
    styleOptions: [
      { id: 'code-neon', label: 'Neon Particles', zhLabel: '霓虹粒子流', hint: 'Glowing trails & kinetic physics', zhHint: '辉光粒子轨迹与物理交互', icon: 'sparkling-fill', patch: { codeStyle: 'neon particles' } },
      { id: 'code-data', label: 'Data Story', zhLabel: '数据可视化', hint: 'Clean metrics & animated charts', zhHint: '动态图表、科技叙事感', icon: 'bar-chart-box-line', patch: { codeStyle: 'data visualization' } },
      { id: 'code-typo', label: 'Kinetic Grid', zhLabel: '网格排版', hint: 'Swiss grid & reactive type', zhHint: '秩序网格与响应式动效字', icon: 'grid-line', patch: { codeStyle: 'kinetic grid' } },
      { id: 'code-shader', label: 'Glass & Fluid', zhLabel: '流体玻璃光', hint: 'Iridescent refraction waves', zhHint: '虹彩折射、流动光影', icon: 'palette-line', patch: { codeStyle: 'fluid glass' } },
    ],
    deliverableMeta: {
      'code-animation': { quantity: 'Live HTML', zhQuantity: '交互代码页', credits: 14 },
      stills: { quantity: '2 stills', zhQuantity: '2 张关键帧', credits: 8 },
      film: { quantity: '15s capture', zhQuantity: '15s 动效片', credits: 18 },
      social: { quantity: '4 posts', zhQuantity: '4 平台帖', credits: 4 },
    },
  },
};

export const scenarioStudio = (id: ScenarioId) => scenarioStudios[id];

/** Preferred commercial display order: high-conversion merchant/creator kits first. */
const studioDisplayOrder: readonly ScenarioId[] = [
  'black-friday',
  'ai-influencer',
  'design-full-chain',
  'motion-full-chain',
  'gemini-4-neon',
];

export function orderedScenarioDefinitions(): ScenarioDefinition[] {
  const rank = new Map(studioDisplayOrder.map((id, index) => [id, index]));
  return [...scenarioDefinitions].sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
}

export function studiosForScene(scene: StudioSceneId): ScenarioDefinition[] {
  return orderedScenarioDefinitions().filter(
    scenario => scene === 'all' || scenarioStudios[scenario.id].scenes.some(id => id === scene),
  );
}

/** Everything a studio hands back: every step except the brief people type themselves. */
export function studioDeliverables(scenario: ScenarioDefinition): ScenarioStepDefinition[] {
  return scenario.steps.filter(step => step.type !== 'brief');
}

export function estimatedKitCredits(scenarioId: ScenarioId, stepIds: readonly string[]): number {
  const meta = scenarioStudios[scenarioId].deliverableMeta;
  return stepIds.reduce((sum, stepId) => sum + (meta[stepId]?.credits ?? 8), 0);
}
