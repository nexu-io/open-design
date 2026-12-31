import titles from '../../../shared/design-mention-titles.zh-CN.json';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';

export type SkillSceneKey = 'suggested' | 'ecommerce' | 'marketing' | 'content' | 'product' | 'games';
export type SkillStudioKey = 'all' | 'image' | 'video' | 'code-motion' | 'design' | 'short-drama' | 'game';

export const homeSkillRecommendations = [
  ['viral-video-remix', 'Viral video remix', 'Hot'],
  ['first-last-frame-vfx-transition', 'One-take VFX', 'New'],
  ['ecommerce-listing-kit', 'E-commerce listing', 'Hot'],
  ['product-ad-ugc-video', 'Product ad video'],
  ['remove-ai-slop-realism', 'Remove AI look'],
] as const;

const shortNames = new Map([
  // Flagship 19 new skills
  ['viral-video-remix', '爆款视频复刻'],
  ['ecommerce-listing-kit', '电商详情页'],
  ['product-ad-ugc-video', '爆款带货视频'],
  ['script-to-cinema-storyboard', '剧本转电影分镜'],
  ['playable-game-builder', '一键做可玩小游戏'],
  ['remove-ai-slop-realism', '去除AI感'],
  ['character-turnaround-sheet', '角色定妆三视图'],
  ['cinema-camera-action-director', '电影运镜与打斗'],
  ['video-image-reverse-prompt', '视频反推拆解'],
  ['short-drama-hook-script-doctor', '短剧钩子与改稿'],
  ['viral-thumbnail-cover-maker', '高点击爆款封面'],
  ['first-last-frame-vfx-transition', '一镜到底特效'],
  ['brand-packaging-system', '品牌全案与包装'],
  ['viral-3d-blindbox-portrait', '3D潮玩手办写真'],
  ['game-pv-assets-pack', '游戏美术与PV'],
  ['image-hd-upscale-restore', '高清画质修复'],
  ['multi-angle-relight', '多角度重拍打光'],
  ['film-lookbook-style-bible', '影视光影圣经'],
  ['video-dubbing-lipsync', '多语翻译与配音'],
  // Wave-2 24 high-value creation skills
  ['virtual-try-on-outfit', 'AI虚拟试衣换装'],
  ['giant-product-surreal-ad', '巨物创意广告大片'],
  ['miniature-product-world', '微观小人国商品片'],
  ['brand-tvc-commercial-film', '大牌质感TVC广告'],
  ['ecommerce-hero-resize-adapt', '电商主图多尺寸扩图'],
  ['product-unboxing-reveal', '创意破纸开箱特效'],
  ['ai-music-video-mv', 'AI音乐MV卡点分镜'],
  ['ai-anime-comic-drama', 'AI漫剧与知识条漫'],
  ['ai-digital-human-presenter', '数字人口播主播'],
  ['novel-to-short-drama', '小说改编竖屏短剧'],
  ['hero-entrance-spotlight', '角色高燃登场大片'],
  ['handdrawn-live-doodle-video', '实拍加手绘涂鸦特效'],
  ['painting-scene-flythrough', '名画实景FPV穿越'],
  ['lifestyle-handheld-vlog', '松弛感生活Vlog导演'],
  ['brand-mascot-ip-designer', '品牌吉祥物IP设计'],
  ['visual-infographic-designer', '高颜值信息图制作'],
  ['ai-documentary-storyteller', '历史人物纪录片导演'],
  ['high-conversion-ad-copy', '高转化广告落地文案'],
  ['social-og-share-cards', '社媒OG与艺术字卡'],
  ['visual-slide-deck-maker', '视觉系PPT路演画册'],
  ['podcast-video-repurpose', '播客访谈精华拆条'],
  ['game-level-and-feel-polish', '游戏关卡与打击感调优'],
  ['interactive-visual-novel', '互动剧情视觉小说'],
  ['pet-portrait-studio', '萌宠影棚大片写真'],
  // Competitor & top Motion skills
  ['higgsfield-faceless-video', '无人出镜科普'],
  ['higgsfield-product-photoshoot', '商品棚拍大片'],
  ['higgsfield-marketplace-cards', '电商卖点图卡'],
  ['higgsfield-brandkit', '品牌片头动效'],
  ['higgsfield-youtube-thumbnail', '视频爆款封面'],
  ['motionmaxxing', '动效去AI感'],
  ['video-shotcraft', '产品镜头大片'],
  ['anatomy-reveal', '产品结构拆解'],
  ['openmotion-ad-script', '广告分镜脚本'],
  ['openmotion-caption-styling', '爆款动态字幕'],
  ['openmotion-sale-promo', '大促推广动效'],
  ['openmotion-sale-countdown', '大促倒计时'],
  ['openmotion-sale-carousel', '商品轮播动效'],
  ['openmotion-website-launch', '新品发布宣传片'],
  ['openmotion-growth-teardown', '产品增长拆解'],
  ['openmotion-design-styles', '商业动效风格库'],
  ['openmotion-talking-head-recreation', '口播爆款复刻'],
  ['openmotion-paper-stop-motion', '纸艺定格科普'],
  ['openmotion-paper-collage-explainer', '拼贴剪纸科普'],
  ['openmotion-pixel-art-explainer', '像素风科普'],
  ['openmotion-whiteboard-doodle', '白板手绘科普'],
  ['openmotion-multi-clips-to-reels', '多素材一键混剪'],
  ['openmotion-shortlist-shorts', '榜单盘点短视频'],
  ['openmotion-editorial-explainer', '杂志风科普解说'],
  ['openmotion-step-by-step-tutorial', '产品分步教程'],
  ['openmotion-before-after', '前后对比动效'],
  // Kept Design skills
  ['8-bit-orbit-video-template', '像素轨道动效'],
  ['after-hours-editorial-template', '暗夜杂志演示'],
  ['animate', '界面微动效'],
  ['article-magazine', '杂志长文'],
  ['brandkit', '品牌视觉手册'],
  ['brutalist-skill', '工业风界面'],
  ['card-twitter', '推特分享卡'],
  ['card-xiaohongshu', '小红书图文'],
  ['data-report', '数据报告'],
  ['deck-guizang-editorial', '水墨杂志演示'],
  ['deck-open-slide-canvas', '建筑风演示'],
  ['deck-swiss-international', '瑞士网格演示'],
  ['design-brief', '设计简报'],
  ['digits-fintech-swiss-template', '金融策略演示'],
  ['doc-kami-parchment', '羊皮纸文档'],
  ['ecommerce-image-workflow', '电商商品套图'],
  ['editorial-burgundy-principles-template', '高端商务演示'],
  ['emil-design-eng', '界面质感优化'],
  ['emilkowalski-motion', '微动效润色'],
  ['faq-page', '常见问题页'],
  ['field-notes-editorial-template', '田野笔记报告'],
  ['frame-data-chart-nyt', '新闻数据图表'],
  ['frame-flowchart-sticky', '便利贴流程图'],
  ['frame-glitch-title', '故障风标题'],
  ['frame-light-leak-cinema', '胶片漏光片头'],
  ['frame-liquid-bg-hero', '流体渐变首屏'],
  ['frame-logo-outro', '品牌标志片尾'],
  ['frame-macos-notification', '苹果风通知'],
  ['frontend-design', '前端界面设计'],
  ['gpt-tasteskill', '创意网页设计'],
  ['gsap-core', 'GSAP 基础动画'],
  ['gsap-frameworks', 'GSAP 框架集成'],
  ['gsap-performance', 'GSAP 性能优化'],
  ['gsap-plugins', 'GSAP 动效插件'],
  ['gsap-react', 'React 动效'],
  ['gsap-scrolltrigger', '滚动叙事'],
  ['gsap-timeline', '动画时间轴'],
  ['gsap-utils', '动画计算工具'],
  ['html-ppt-retro-quarterly-review', '季度复盘演示'],
  ['huashu-art-motion', '艺术风格动效'],
  ['image-to-code-skill', '参考图转网页'],
  ['imagegen-frontend-mobile', '移动应用设计'],
  ['imagegen-frontend-web', '品牌官网设计'],
  ['impeccable-design-polish', '界面精修'],
  ['login-flow', '登录注册流程'],
  ['minimalist-skill', '极简界面'],
  ['mockup-device-3d', '三维设备样机'],
  ['motion-design', '动态图形设计'],
  ['motion-lab', '网页动效预设'],
  ['oil-motion', '互动媒体动效'],
  ['poster-hero', '主视觉海报'],
  ['ppt-keynote', '演示文稿'],
  ['pptx-html-fidelity-audit', '幻灯片还原检查'],
  ['redesign-skill', '项目改版'],
  ['reference-design-contract', '参考图风格提炼'],
  ['release-notes-one-pager', '产品更新说明'],
  ['research-decision-room', '用户研究看板'],
  ['resume-modern', '现代简历'],
  ['review-animations', '动效质量检查'],
  ['social-reddit-card', 'Reddit 分享卡'],
  ['social-spotify-card', '音乐播放卡'],
  ['social-x-post-card', '推文卡片'],
  ['soft-skill', '柔光轻奢界面'],
  ['stitch-skill', '设计系统变量'],
  ['swiss-creative-mode-template', '瑞士风创意演示'],
  ['swiss-user-research-video-template', '用户研究汇报'],
  ['taste-skill', '网页视觉精修'],
  ['ui-animation', '界面动效编排'],
  ['vfx-text-cursor', '光标文字特效'],
  ['video-hyperframes', '视频分镜合成'],
  ['web-design-guidelines', '网页设计规范'],
  ['weread-year-in-review-video-template', '微信读书年度回顾'],
  // Disk-only OpenMotion skills (restored and ranked cleanly at the back)
  ['openmotion-brandkit', '动效品牌简报'],
  ['openmotion-design-remix', '动效风格改写'],
  ['openmotion-digital-human-presenter', '数字人主讲视频'],
  ['openmotion-presenter-story', '口播叙事编排'],
  ['openmotion-video-dubbing', '视频配音本地化'],
]);
const descriptions = new Map(Object.entries(titles.skills));

/**
 * Richer Chinese value-proposition descriptions for older design skills whose
 * short mention title in `design-mention-titles.zh-CN.json` is too terse for
 * skill cards and the SkillDetail modal.
 */
const richZhDescriptions = new Map<string, string>([
  ['frontend-design', '量身定制配色体系、字体层级与独特版式，打造高辨识度网页与应用界面'],
  ['brandkit', '一站生成品牌标志规范、主辅色板、字体体系与多场景视觉识别手册'],
  ['card-xiaohongshu', '3:4 小红书爆款图文与知识卡片排版，自带强钩子封面与清晰分栏层次'],
  ['data-report', '将业务指标与表格数据转化为高管可读的 KPI 卡片与趋势可视化报告'],
  ['animate', '精调弹簧物理、缓动曲线与状态过渡，赋予组件自然克制的交互手感'],
  ['article-magazine', 'print 杂志编辑风长文排版，融合醒目大标题、作者栏与金句引文'],
  ['brutalist-skill', '融合瑞士工业图纸与粗野主义网格，构建硬核反套路的机械质感界面'],
  ['minimalist-skill', '以克制留白、温润单色与精准排版秩序，打造耐看高级的极简界面'],
  ['design-brief', '从配色、字体、版式到视觉规范，八维结构化锁定整套项目设计简报'],
  ['research-decision-room', '整合调研结论、用户原声与备选方案，输出一页式产品决策洞察看板'],
  ['8-bit-orbit-video-template', '复古 8 位像素轨道与街机调色板动效模板，适合创意演示与趣味宣传'],
  ['after-hours-editorial-template', '暗黑曜石底色配高奢杂志排版，打造深夜氛围感品牌故事演示稿'],
  ['deck-guizang-editorial', '东方水墨与纸媒杂志融合的 10 套演示版式，克制雅致不撞模板'],
  ['deck-swiss-international', '基于严谨 16 栏瑞士国际主义网格，排布清晰理性的专业商务演示'],
  ['digits-fintech-swiss-template', '深黑、暖纸与电光青柠撞色，专为金融与商业策略打造的高对比演示'],
  ['editorial-burgundy-principles-template', '酒红与暖金沙龙质感版式，适合企业文化、品牌宣言与高管原则阐述'],
  ['field-notes-editorial-template', '温润奶油纸配衬线大标题，呈现田野笔记风格的商业洞察与调研报告'],
  ['frame-data-chart-nyt', '纽约时报新闻编辑部级数据图表规范，突出核心趋势与精准注释标注'],
  ['frame-glitch-title', '暗黑 CRT 网格配赛博故障色散特效，打造高能科技感开场标题帧'],
  ['frame-liquid-bg-hero', '酸性流体渐变与虹彩位移主视觉背景，一键生成高冲击首屏与海报'],
  ['frame-logo-outro', '暗黑舞台暗角配流光粒子汇聚，打造电影质感品牌标志收尾片尾'],
  ['swiss-creative-mode-template', '瑞士粗野几何网格与巨型无衬线标题，呈现张力十足的创意提案演示'],
  ['vfx-text-cursor', '暗黑高对比棱镜色散流光与打字光标轨迹，生成质感开场金句片头'],
  // Crisp Chinese descriptions for restored disk-only OpenMotion skills
  ['openmotion-brandkit', '整理品牌事实、Logo 与视觉参考，输出可跨视频复用的动效品牌简报'],
  ['openmotion-design-remix', '复用 6 套内置动效节奏与运镜曲线，替换为你的品牌标题与文案'],
  ['openmotion-digital-human-presenter', '锁定一致的虚拟主讲人形象，合成口播配音、口型与动态信息卡片'],
  ['openmotion-presenter-story', '结合真人出镜素材与录屏要点，编排榜单盘点与产品演示叙事视频'],
  ['openmotion-video-dubbing', '将已有视频翻译为多语种口播，匹配停顿节奏并生成可编辑双语字幕'],
]);

/**
 * All existing skills remain available in the library (zero hidden deletions).
 * Lower-priority developer stubs, low-level engine docs, and superseded duplicates
 * are pushed cleanly to the end via `LOW_PRIORITY_IDS` rather than hidden.
 */
export const hiddenLibrarySkillIds = new Set<string>();

export const LOW_PRIORITY_IDS = new Set<string>([
  // External-only low-level JS animation engine cards without local SKILL.md
  'ola', 'shifty', 'two-js', 'tween-js', 'lume', 'konva', 'proton', 'gifenc',
  'anime-js', 'lottie-web', 'hairline', 'anatomy', 'manim', 'motion', 'motion-canvas', 'blender',
  // Duplicate external stub superseded by bundled `motion-design`
  'motion-design-skill',
  // Fragmented GSAP developer API sub-docs (keep `gsap-scrolltrigger` in main pool)
  'gsap-core', 'gsap-frameworks', 'gsap-performance', 'gsap-plugins', 'gsap-react', 'gsap-timeline', 'gsap-utils',
  // Superseded duplicates & high-removal-rate internal polish stubs
  'card-twitter',
  'emilkowalski-motion',
  'gpt-tasteskill',
  'impeccable-design-polish',
  'ecommerce-image-workflow',
  // Internal audit rubrics / developer token specs / tiny single-frame micro widgets
  'pptx-html-fidelity-audit',
  'review-animations',
  'stitch-skill',
  'reference-design-contract',
  'login-flow',
  'faq-page',
  'frame-macos-notification',
  'frame-flowchart-sticky',
  // Uncatalogued disk-only OpenMotion workflow helpers
  'openmotion-brandkit',
  'openmotion-design-remix',
  'openmotion-digital-human-presenter',
  'openmotion-presenter-story',
  'openmotion-video-dubbing',
]);

// Keep the original resource for mention serialization and submission.
export function skillDisplay(item: SuperAgentResourceAttachment, locale: string) {
  if (!locale.startsWith('zh') || !isSkillResource(item) || item.kind === 'workflow') return item;
  const title = shortNames.get(item.id);
  const richSubtitle = (item.kind === 'design-skill' || item.kind === 'skill') ? richZhDescriptions.get(item.id) : undefined;
  const rawSubtitle = richSubtitle ?? (item.kind === 'design-skill' ? descriptions.get(item.id) : undefined);
  const subtitle = !richSubtitle && title && rawSubtitle?.includes(' · ')
    ? rawSubtitle.slice(rawSubtitle.indexOf(' · ') + 3)
    : rawSubtitle;
  if (!title && !subtitle) return item;
  return {
    ...item,
    title: title ?? subtitle ?? item.title,
    subtitle: title ? (subtitle ?? item.subtitle) : undefined,
  };
}

export function isSkillResource(item: Pick<SuperAgentResourceAttachment, 'kind'>) {
  return item.kind === 'skill' || item.kind === 'design-skill' || item.kind === 'workflow';
}

export const skillScenes: ReadonlyArray<{ key: SkillSceneKey; label: string }> = [
  { key: 'suggested', label: 'Suggested skills' },
  { key: 'ecommerce', label: 'E-commerce & sales' },
  { key: 'marketing', label: 'Brand & marketing' },
  { key: 'content', label: 'Content & stories' },
  { key: 'product', label: 'Product & work' },
  { key: 'games', label: 'Games & fun' },
];

export const skillStudios: ReadonlyArray<{ key: Exclude<SkillStudioKey, 'all'>; label: string }> = [
  { key: 'image', label: 'Image' },
  { key: 'video', label: 'Video' },
  { key: 'code-motion', label: 'Code Motion' },
  { key: 'design', label: 'Design' },
  { key: 'short-drama', label: 'Film & Drama' },
  { key: 'game', label: 'Game' },
];

type SkillClassification = {
  scenes: ReadonlyArray<Exclude<SkillSceneKey, 'suggested'>>;
  studio: Exclude<SkillStudioKey, 'all'>;
  extraStudios?: ReadonlyArray<Exclude<SkillStudioKey, 'all'>>;
};

// Ranked 1:1 after Jimeng AI's proven benchmark order:
// #1–#5 Jimeng Home Top 5 -> #6–#13 Jimeng Official Skill Panel Top 8 ->
// #14–#24 high-frequency visual/video/design hits -> remaining OD high-data skills.
const PRIORITY_ORDER = [
  // #1–#5: 1:1 Jimeng AI Home Top 5
  'viral-video-remix', // 即梦首页 #1 创意视频复刻
  'first-last-frame-vfx-transition', // 即梦首页 #2 一镜到底 [New]
  'ecommerce-listing-kit', // 即梦首页 #3 电商详情页 [Hot]
  'product-ad-ugc-video', // 即梦首页 #4 爆款带货短视频
  'remove-ai-slop-realism', // 即梦首页 #5 去除AI感
  // #6–#13: 1:1 Jimeng AI Official Skill Dropdown Top 8
  'video-image-reverse-prompt', // 即梦官方 #1 视频反解
  'script-to-cinema-storyboard', // 即梦官方 #2 创作分镜
  'higgsfield-product-photoshoot', // 即梦官方 #3 电商套图/一站式营销
  'short-drama-hook-script-doctor', // 即梦官方 #4 剧情短片
  'viral-thumbnail-cover-maker', // 即梦官方 #5 海报/封面设计
  'brand-packaging-system', // 即梦官方 #6 品牌设计
  'higgsfield-faceless-video', // 即梦官方 #7 科普视频制作
  'character-turnaround-sheet', // 即梦官方 #8 角色创作工坊
  // #14–#24: High-demand visual, cinema, localization & interactive hits
  'cinema-camera-action-director', // 动作控制/大师运镜
  'image-hd-upscale-restore', // 画质增强/高清修复
  'multi-angle-relight', // 多角度视角/智能打光
  // #17–#40: High-demand Wave-2 competitor-validated hits & core creative flagships
  'virtual-try-on-outfit', // AI虚拟试衣换装
  'giant-product-surreal-ad', // 巨物创意广告大片
  'ai-music-video-mv', // AI音乐MV卡点分镜
  'ai-anime-comic-drama', // AI漫剧与知识条漫
  'ai-digital-human-presenter', // 数字人口播主播
  'brand-tvc-commercial-film', // 大牌质感TVC广告
  'miniature-product-world', // 微观小人国商品片
  'product-unboxing-reveal', // 创意破纸开箱特效
  'novel-to-short-drama', // 小说改编竖屏短剧
  'hero-entrance-spotlight', // 角色高燃登场大片
  'handdrawn-live-doodle-video', // 实拍加手绘涂鸦特效
  'painting-scene-flythrough', // 名画实景FPV穿越
  'pet-portrait-studio', // 萌宠影棚大片写真
  'ecommerce-hero-resize-adapt', // 电商主图多尺寸扩图
  'lifestyle-handheld-vlog', // 松弛感生活Vlog导演
  'brand-mascot-ip-designer', // 品牌吉祥物IP设计
  'visual-infographic-designer', // 高颜值信息图制作
  'ai-documentary-storyteller', // 历史人物纪录片导演
  'high-conversion-ad-copy', // 高转化广告落地文案
  'social-og-share-cards', // 社媒OG与艺术字卡
  'visual-slide-deck-maker', // 视觉系PPT路演画册
  'podcast-video-repurpose', // 播客访谈精华拆条
  'game-level-and-feel-polish', // 游戏关卡与打击感调优
  'interactive-visual-novel', // 互动剧情视觉小说
  'video-dubbing-lipsync', // 多语翻译/对口型配音
  'viral-3d-blindbox-portrait', // AI写真/3D潮玩手办
  'film-lookbook-style-bible', // 影视光影/风格统一
  'playable-game-builder', // 一键做可玩小游戏
  'game-pv-assets-pack', // 游戏美术与PV
  'card-xiaohongshu', // 小红书图文
  'poster-hero', // 主视觉海报
  'brandkit', // 品牌视觉手册
  // #25–#30: Remaining competitor Motion & top OD winners
  'higgsfield-marketplace-cards',
  'higgsfield-youtube-thumbnail',
  'higgsfield-brandkit',
  'motionmaxxing',
  'frontend-design',
  'openmotion-ad-script',
  'three-js',
  'motion-design',
  'animate',
  'ppt-keynote',
  'data-report',
  'imagegen-frontend-web',
  'imagegen-frontend-mobile',
  'image-to-code-skill',
  'openmotion-caption-styling',
  'openmotion-editorial-explainer',
  'openmotion-shortlist-shorts',
  'openmotion-multi-clips-to-reels',
  'openmotion-talking-head-recreation',
  'openmotion-paper-stop-motion',
  'openmotion-design-styles',
  'openmotion-growth-teardown',
  'openmotion-paper-collage-explainer',
  'openmotion-pixel-art-explainer',
  'openmotion-whiteboard-doodle',
  'openmotion-sale-countdown',
  'openmotion-step-by-step-tutorial',
  'openmotion-website-launch',
  'openmotion-sale-promo',
  'openmotion-sale-carousel',
  'video-shotcraft',
  'anatomy-reveal',
  'ui-animation',
  'video-hyperframes',
  'mockup-device-3d',
] as const;

const priorityIndex = new Map<string, number>(PRIORITY_ORDER.map((id, i) => [id, i]));

const suggestedIds = new Set<string>([
  // 1:1 Jimeng AI Home Top 5 + Official Top 8 + core visual hits
  'viral-video-remix',
  'first-last-frame-vfx-transition',
  'ecommerce-listing-kit',
  'product-ad-ugc-video',
  'remove-ai-slop-realism',
  'video-image-reverse-prompt',
  'script-to-cinema-storyboard',
  'higgsfield-product-photoshoot',
  'short-drama-hook-script-doctor',
  'viral-thumbnail-cover-maker',
  'brand-packaging-system',
  'higgsfield-faceless-video',
  'character-turnaround-sheet',
  'cinema-camera-action-director',
  'image-hd-upscale-restore',
  'multi-angle-relight',
  'video-dubbing-lipsync',
  'viral-3d-blindbox-portrait',
  'film-lookbook-style-bible',
  'playable-game-builder',
  'game-pv-assets-pack',
  // Wave-2 flagship suggested hits
  'virtual-try-on-outfit',
  'giant-product-surreal-ad',
  'miniature-product-world',
  'brand-tvc-commercial-film',
  'product-unboxing-reveal',
  'ai-music-video-mv',
  'ai-anime-comic-drama',
  'ai-digital-human-presenter',
  'novel-to-short-drama',
  'hero-entrance-spotlight',
  'handdrawn-live-doodle-video',
  'painting-scene-flythrough',
  'brand-mascot-ip-designer',
  'visual-infographic-designer',
  'visual-slide-deck-maker',
  'interactive-visual-novel',
  'pet-portrait-studio',
  'card-xiaohongshu',
  'poster-hero',
  'brandkit',
]);

const explicitClassification = new Map<string, SkillClassification>([
  // 19 new flagship skills
  ['ecommerce-listing-kit', { scenes: ['ecommerce'], studio: 'image' }],
  ['multi-angle-relight', { scenes: ['ecommerce', 'content'], studio: 'image' }],
  ['image-hd-upscale-restore', { scenes: ['ecommerce', 'content'], studio: 'image' }],
  ['product-ad-ugc-video', { scenes: ['ecommerce', 'marketing'], studio: 'video' }],
  ['viral-video-remix', { scenes: ['marketing', 'content'], studio: 'video' }],
  ['video-dubbing-lipsync', { scenes: ['marketing', 'ecommerce'], studio: 'video' }],
  ['viral-thumbnail-cover-maker', { scenes: ['marketing', 'content'], studio: 'image' }],
  ['brand-packaging-system', { scenes: ['marketing'], studio: 'design' }],
  ['script-to-cinema-storyboard', { scenes: ['content'], studio: 'short-drama' }],
  ['character-turnaround-sheet', { scenes: ['content', 'games'], studio: 'short-drama' }],
  ['short-drama-hook-script-doctor', { scenes: ['content'], studio: 'short-drama' }],
  ['cinema-camera-action-director', { scenes: ['content'], studio: 'short-drama' }],
  ['film-lookbook-style-bible', { scenes: ['content'], studio: 'short-drama' }],
  ['remove-ai-slop-realism', { scenes: ['content', 'ecommerce'], studio: 'video' }],
  ['video-image-reverse-prompt', { scenes: ['content', 'marketing'], studio: 'video' }],
  ['first-last-frame-vfx-transition', { scenes: ['content'], studio: 'video' }],
  ['playable-game-builder', { scenes: ['games'], studio: 'game' }],
  ['game-pv-assets-pack', { scenes: ['games'], studio: 'game' }],
  ['viral-3d-blindbox-portrait', { scenes: ['games', 'marketing'], studio: 'image' }],
  // Wave-2 24 high-value creation skills
  ['virtual-try-on-outfit', { scenes: ['ecommerce', 'marketing'], studio: 'image', extraStudios: ['video'] }],
  ['giant-product-surreal-ad', { scenes: ['ecommerce', 'marketing'], studio: 'image', extraStudios: ['video'] }],
  ['miniature-product-world', { scenes: ['ecommerce', 'marketing'], studio: 'image', extraStudios: ['video'] }],
  ['brand-tvc-commercial-film', { scenes: ['marketing', 'ecommerce'], studio: 'video' }],
  ['ecommerce-hero-resize-adapt', { scenes: ['ecommerce'], studio: 'image' }],
  ['product-unboxing-reveal', { scenes: ['ecommerce', 'marketing'], studio: 'video' }],
  ['ai-music-video-mv', { scenes: ['content', 'marketing'], studio: 'video' }],
  ['ai-anime-comic-drama', { scenes: ['content'], studio: 'short-drama', extraStudios: ['image'] }],
  ['ai-digital-human-presenter', { scenes: ['marketing', 'content'], studio: 'video' }],
  ['novel-to-short-drama', { scenes: ['content'], studio: 'short-drama' }],
  ['hero-entrance-spotlight', { scenes: ['content', 'games'], studio: 'video', extraStudios: ['short-drama'] }],
  ['handdrawn-live-doodle-video', { scenes: ['content', 'marketing'], studio: 'video' }],
  ['painting-scene-flythrough', { scenes: ['content', 'marketing'], studio: 'video' }],
  ['lifestyle-handheld-vlog', { scenes: ['content', 'marketing'], studio: 'video' }],
  ['brand-mascot-ip-designer', { scenes: ['marketing'], studio: 'image', extraStudios: ['design'] }],
  ['visual-infographic-designer', { scenes: ['marketing', 'product'], studio: 'image', extraStudios: ['design'] }],
  ['ai-documentary-storyteller', { scenes: ['content', 'marketing'], studio: 'video' }],
  ['high-conversion-ad-copy', { scenes: ['marketing', 'ecommerce'], studio: 'design' }],
  ['social-og-share-cards', { scenes: ['marketing', 'content'], studio: 'image', extraStudios: ['design'] }],
  ['visual-slide-deck-maker', { scenes: ['product', 'marketing'], studio: 'design', extraStudios: ['image'] }],
  ['podcast-video-repurpose', { scenes: ['product', 'content'], studio: 'video', extraStudios: ['design'] }],
  ['game-level-and-feel-polish', { scenes: ['games'], studio: 'game' }],
  ['interactive-visual-novel', { scenes: ['games', 'content'], studio: 'game' }],
  ['pet-portrait-studio', { scenes: ['games', 'content'], studio: 'image' }],
  // Competitor & key Motion skills
  ['higgsfield-product-photoshoot', { scenes: ['ecommerce'], studio: 'image', extraStudios: ['video'] }],
  ['higgsfield-marketplace-cards', { scenes: ['ecommerce'], studio: 'image', extraStudios: ['video'] }],
  ['higgsfield-faceless-video', { scenes: ['content', 'marketing'], studio: 'code-motion' }],
  ['higgsfield-brandkit', { scenes: ['marketing'], studio: 'code-motion' }],
  ['higgsfield-youtube-thumbnail', { scenes: ['marketing', 'content'], studio: 'image' }],
  ['motionmaxxing', { scenes: ['content', 'marketing'], studio: 'code-motion' }],
  ['video-shotcraft', { scenes: ['marketing', 'content'], studio: 'video' }],
  ['anatomy-reveal', { scenes: ['marketing', 'ecommerce'], studio: 'code-motion' }],
  ['remotion-skills', { scenes: ['product', 'content'], studio: 'code-motion' }],
  ['three-js', { scenes: ['games'], studio: 'game' }],
  ['godot', { scenes: ['games'], studio: 'game' }],
  ['babylon-js', { scenes: ['games'], studio: 'game' }],
  // Kept Design skills (explicitly classified so zero fall through)
  ['brandkit', { scenes: ['marketing'], studio: 'design' }],
  ['poster-hero', { scenes: ['marketing'], studio: 'image' }],
  ['card-xiaohongshu', { scenes: ['marketing', 'content'], studio: 'image' }],
  ['social-x-post-card', { scenes: ['marketing'], studio: 'image' }],
  ['social-reddit-card', { scenes: ['marketing'], studio: 'image' }],
  ['social-spotify-card', { scenes: ['marketing', 'games'], studio: 'image' }],
  ['mockup-device-3d', { scenes: ['marketing', 'ecommerce'], studio: 'image' }],
  ['frontend-design', { scenes: ['product'], studio: 'design' }],
  ['imagegen-frontend-web', { scenes: ['product', 'marketing'], studio: 'design' }],
  ['imagegen-frontend-mobile', { scenes: ['product'], studio: 'design' }],
  ['image-to-code-skill', { scenes: ['product'], studio: 'design' }],
  ['redesign-skill', { scenes: ['product'], studio: 'design' }],
  ['taste-skill', { scenes: ['product'], studio: 'design' }],
  ['emil-design-eng', { scenes: ['product'], studio: 'design' }],
  ['web-design-guidelines', { scenes: ['product'], studio: 'design' }],
  ['brutalist-skill', { scenes: ['product'], studio: 'design' }],
  ['minimalist-skill', { scenes: ['product'], studio: 'design' }],
  ['soft-skill', { scenes: ['product'], studio: 'design' }],
  ['ppt-keynote', { scenes: ['product'], studio: 'design' }],
  ['deck-guizang-editorial', { scenes: ['product'], studio: 'design' }],
  ['deck-open-slide-canvas', { scenes: ['product'], studio: 'design' }],
  ['deck-swiss-international', { scenes: ['product'], studio: 'design' }],
  ['after-hours-editorial-template', { scenes: ['product', 'marketing'], studio: 'design' }],
  ['digits-fintech-swiss-template', { scenes: ['product'], studio: 'design' }],
  ['editorial-burgundy-principles-template', { scenes: ['product', 'marketing'], studio: 'design' }],
  ['html-ppt-retro-quarterly-review', { scenes: ['product'], studio: 'design' }],
  ['swiss-creative-mode-template', { scenes: ['product'], studio: 'design' }],
  ['swiss-user-research-video-template', { scenes: ['product'], studio: 'design' }],
  ['data-report', { scenes: ['product'], studio: 'design' }],
  ['design-brief', { scenes: ['product'], studio: 'design' }],
  ['release-notes-one-pager', { scenes: ['product', 'marketing'], studio: 'design' }],
  ['research-decision-room', { scenes: ['product'], studio: 'design' }],
  ['resume-modern', { scenes: ['product'], studio: 'design' }],
  ['article-magazine', { scenes: ['content', 'product'], studio: 'design' }],
  ['doc-kami-parchment', { scenes: ['content', 'product'], studio: 'design' }],
  ['field-notes-editorial-template', { scenes: ['content', 'product'], studio: 'design' }],
  ['animate', { scenes: ['product'], studio: 'code-motion' }],
  ['ui-animation', { scenes: ['product'], studio: 'code-motion' }],
  ['gsap-scrolltrigger', { scenes: ['product', 'marketing'], studio: 'code-motion' }],
  ['video-hyperframes', { scenes: ['marketing', 'content'], studio: 'code-motion' }],
  ['motion-design', { scenes: ['marketing', 'content'], studio: 'code-motion' }],
  ['motion-lab', { scenes: ['product'], studio: 'code-motion' }],
  ['oil-motion', { scenes: ['games', 'marketing'], studio: 'code-motion' }],
  ['huashu-art-motion', { scenes: ['content', 'marketing'], studio: 'code-motion' }],
  ['8-bit-orbit-video-template', { scenes: ['games', 'content'], studio: 'code-motion' }],
  ['weread-year-in-review-video-template', { scenes: ['content', 'marketing'], studio: 'code-motion' }],
  ['frame-data-chart-nyt', { scenes: ['product', 'content'], studio: 'code-motion' }],
  ['frame-glitch-title', { scenes: ['content', 'games'], studio: 'code-motion' }],
  ['frame-light-leak-cinema', { scenes: ['content'], studio: 'code-motion' }],
  ['frame-liquid-bg-hero', { scenes: ['marketing'], studio: 'code-motion' }],
  ['frame-logo-outro', { scenes: ['marketing'], studio: 'code-motion' }],
  ['vfx-text-cursor', { scenes: ['marketing', 'content'], studio: 'code-motion' }],
  // Restored existing Design & Motion skills (explicitly classified, ranked at the tail)
  ['card-twitter', { scenes: ['marketing'], studio: 'image' }],
  ['ecommerce-image-workflow', { scenes: ['ecommerce'], studio: 'image' }],
  ['emilkowalski-motion', { scenes: ['product'], studio: 'code-motion' }],
  ['gpt-tasteskill', { scenes: ['product'], studio: 'design' }],
  ['impeccable-design-polish', { scenes: ['product'], studio: 'design' }],
  ['pptx-html-fidelity-audit', { scenes: ['product'], studio: 'design' }],
  ['review-animations', { scenes: ['product'], studio: 'code-motion' }],
  ['stitch-skill', { scenes: ['product'], studio: 'design' }],
  ['reference-design-contract', { scenes: ['product'], studio: 'design' }],
  ['login-flow', { scenes: ['product'], studio: 'design' }],
  ['faq-page', { scenes: ['product'], studio: 'design' }],
  ['frame-macos-notification', { scenes: ['product'], studio: 'code-motion' }],
  ['frame-flowchart-sticky', { scenes: ['product'], studio: 'design' }],
  ['gsap-core', { scenes: ['product'], studio: 'code-motion' }],
  ['gsap-frameworks', { scenes: ['product'], studio: 'code-motion' }],
  ['gsap-performance', { scenes: ['product'], studio: 'code-motion' }],
  ['gsap-plugins', { scenes: ['product'], studio: 'code-motion' }],
  ['gsap-react', { scenes: ['product'], studio: 'code-motion' }],
  ['gsap-timeline', { scenes: ['product'], studio: 'code-motion' }],
  ['gsap-utils', { scenes: ['product'], studio: 'code-motion' }],
  ['ola', { scenes: ['product', 'content'], studio: 'code-motion' }],
  ['shifty', { scenes: ['product'], studio: 'code-motion' }],
  ['two-js', { scenes: ['marketing', 'content'], studio: 'code-motion' }],
  ['tween-js', { scenes: ['product'], studio: 'code-motion' }],
  ['lume', { scenes: ['marketing', 'games'], studio: 'code-motion' }],
  ['konva', { scenes: ['product'], studio: 'code-motion' }],
  ['proton', { scenes: ['games', 'marketing'], studio: 'code-motion' }],
  ['gifenc', { scenes: ['games', 'marketing'], studio: 'code-motion' }],
  ['anime-js', { scenes: ['product', 'content'], studio: 'code-motion' }],
  ['lottie-web', { scenes: ['product'], studio: 'code-motion' }],
  ['hairline', { scenes: ['content'], studio: 'code-motion' }],
  ['anatomy', { scenes: ['content', 'product'], studio: 'code-motion' }],
  ['manim', { scenes: ['content', 'product'], studio: 'code-motion' }],
  ['motion', { scenes: ['product'], studio: 'code-motion' }],
  ['motion-canvas', { scenes: ['content', 'product'], studio: 'code-motion' }],
  ['blender', { scenes: ['content', 'games'], studio: 'code-motion' }],
  ['motion-design-skill', { scenes: ['content', 'marketing'], studio: 'code-motion' }],
  ['openmotion-brandkit', { scenes: ['marketing'], studio: 'design' }],
  ['openmotion-design-remix', { scenes: ['marketing', 'content'], studio: 'code-motion' }],
  ['openmotion-digital-human-presenter', { scenes: ['marketing', 'content'], studio: 'video' }],
  ['openmotion-presenter-story', { scenes: ['content'], studio: 'video' }],
  ['openmotion-video-dubbing', { scenes: ['marketing', 'ecommerce'], studio: 'video' }],
]);

const workflowClassification = new Map<string, SkillClassification>([
  ['motion-full-chain', { scenes: ['content', 'marketing'], studio: 'video' }],
  ['gemini-4-neon', { scenes: ['content', 'product'], studio: 'code-motion' }],
  ['design-full-chain', { scenes: ['marketing', 'product'], studio: 'design' }],
  ['black-friday', { scenes: ['ecommerce', 'marketing'], studio: 'image' }],
  ['ai-influencer', { scenes: ['marketing', 'content'], studio: 'video' }],
]);

export function classifySkill(item: SuperAgentResourceAttachment): SkillClassification {
  if (item.kind === 'workflow') {
    const builtIn = workflowClassification.get(item.id);
    if (builtIn) return builtIn;
    const wfText = `${item.id} ${item.title} ${item.subtitle ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
    if (/black-friday|ecommerce|e-commerce|promo|sale|product|listing|marketplace|商品|电商/.test(wfText)) {
      return { scenes: ['ecommerce', 'marketing'], studio: 'image' };
    }
    if (/drama|storyboard|cinema|short-drama|短剧|影视/.test(wfText)) {
      return { scenes: ['content'], studio: 'short-drama' };
    }
    if (/game|arcade|游戏/.test(wfText)) {
      return { scenes: ['games'], studio: 'game' };
    }
    if (/code animation|code motion|canvas|代码动效/.test(wfText)) {
      return { scenes: ['content', 'product'], studio: 'code-motion' };
    }
    if (/video|motion|reel|film|视频|动效/.test(wfText)) {
      return { scenes: ['marketing', 'content'], studio: 'video' };
    }
    if (/brand|marketing|social|campaign|poster|品牌|营销/.test(wfText)) {
      return { scenes: ['marketing'], studio: 'design' };
    }
    return { scenes: ['product'], studio: 'design' };
  }

  const direct = explicitClassification.get(item.id);
  if (direct) return direct;

  const id = item.id.toLowerCase();
  const isMotion = item.kind === 'skill' && (item.tags?.includes('Motion') || id.startsWith('openmotion-'));

  if (isMotion) {
    if (/sale-|product|marketplace|spec-sheet|before-after|mystery-box|ecommerce/.test(id)) {
      return { scenes: ['ecommerce'], studio: 'code-motion' };
    }
    if (/brand|logo|launch|promo|growth|poster|ad-script|cover|carousel|webinar|manifesto/.test(id)) {
      return { scenes: ['marketing'], studio: 'code-motion' };
    }
    if (/tutorial|feature-demo|assistant-tour|step-by-step|doc-promo|chalk-blueprint|wireframe/.test(id)) {
      return { scenes: ['product'], studio: 'code-motion' };
    }
    if (/pixel-art|sticker|juicy|pop-style/.test(id)) {
      return { scenes: ['games', 'content'], studio: 'code-motion' };
    }
    if (/dubbing|talking-head|multi-clips|multicam|livestream|storyboard|shot-breakdown|footage|time-freeze|relight/.test(id)) {
      return { scenes: ['content'], studio: 'video' };
    }
    return { scenes: ['content'], studio: 'code-motion' };
  }

  if (/game|arcade|level|hud/.test(id)) return { scenes: ['games'], studio: 'game' };
  if (/drama|storyboard|cinema|character|lookbook|script/.test(id)) return { scenes: ['content'], studio: 'short-drama' };
  if (/ecommerce|product|sale|listing|marketplace/.test(id)) return { scenes: ['ecommerce'], studio: 'image' };
  if (/brand|poster|social|card|marketing|cover|ad-/.test(id)) return { scenes: ['marketing'], studio: 'image' };
  if (/video|remix|dubbing|vfx|reel|film/.test(id)) return { scenes: ['content'], studio: 'video' };
  if (/motion|animat|gsap|frame-|hyperframes/.test(id)) return { scenes: ['content'], studio: 'code-motion' };
  return { scenes: ['product'], studio: 'design' };
}

export function isHiddenLibrarySkill(item: Pick<SuperAgentResourceAttachment, 'id' | 'kind'>): boolean {
  if (item.kind === 'workflow') return false;
  return hiddenLibrarySkillIds.has(item.id);
}

function skillSortRank(item: SuperAgentResourceAttachment): number {
  if (item.kind === 'workflow') return 500;
  const direct = priorityIndex.get(item.id);
  if (direct !== undefined) return direct;
  if (LOW_PRIORITY_IDS.has(item.id)) return 2000;
  return 1000;
}

export function visibleLibrarySkills(items: SuperAgentResourceAttachment[]): SuperAgentResourceAttachment[] {
  return items
    .filter(item => !isHiddenLibrarySkill(item))
    .slice()
    .sort((a, b) => skillSortRank(a) - skillSortRank(b));
}

function matchPrimaryScene(item: SuperAgentResourceAttachment, scene: number): boolean {
  if (scene === -4) return item.kind === 'workflow';
  if (scene < 0) return true;
  const spec = skillScenes[scene];
  if (!spec) return true;
  if (spec.key === 'suggested') return suggestedIds.has(item.id);
  return classifySkill(item).scenes.includes(spec.key);
}

function itemStudios(item: SuperAgentResourceAttachment): ReadonlyArray<Exclude<SkillStudioKey, 'all'>> {
  const classified = classifySkill(item);
  return classified.extraStudios?.length ? [classified.studio, ...classified.extraStudios] : [classified.studio];
}

export function availableStudiosForScene(
  items: SuperAgentResourceAttachment[],
  scene: number,
): ReadonlyArray<{ key: Exclude<SkillStudioKey, 'all'>; label: string }> {
  const visible = visibleLibrarySkills(items);
  const sceneItems = visible.filter(item => matchPrimaryScene(item, scene));
  const effective = sceneItems.length || scene !== 0 ? sceneItems : visible;
  const present = new Set(effective.flatMap(item => itemStudios(item)));
  return skillStudios.filter(studio => present.has(studio.key));
}

export function skillsForScene(
  items: SuperAgentResourceAttachment[],
  scene: number,
  studio: SkillStudioKey = 'all',
) {
  const visible = visibleLibrarySkills(items);
  const byScene = visible.filter(item => matchPrimaryScene(item, scene));
  const effective = byScene.length || scene !== 0 ? byScene : visible;
  if (studio === 'all') return effective;
  return effective.filter(item => itemStudios(item).includes(studio));
}
