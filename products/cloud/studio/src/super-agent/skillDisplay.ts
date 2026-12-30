import titles from '../../../shared/design-mention-titles.zh-CN.json';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';

const shortNames = new Map([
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
]);
const descriptions = new Map(Object.entries(titles.skills));

// Keep the original resource for mention serialization and submission.
export function skillDisplay(item: SuperAgentResourceAttachment, locale: string) {
  if (!locale.startsWith('zh') || item.kind !== 'design-skill') return item;
  const title = shortNames.get(item.id);
  const subtitle = descriptions.get(item.id);
  if (!title && !subtitle) return item;
  return { ...item, title: title ?? subtitle ?? item.title, subtitle: title ? subtitle : undefined };
}

export function isSkillResource(item: Pick<SuperAgentResourceAttachment, 'kind'>) {
  return item.kind === 'skill' || item.kind === 'design-skill' || item.kind === 'workflow';
}

// Scene groupings use catalog IDs so switching languages keeps the same skills.
export const skillScenes = [
  { label: 'Suggested skills', match: /^(ecommerce-image-workflow|video-hyperframes|frontend-design|brandkit|card-xiaohongshu|ui-animation|motionmaxxing|openmotion-design-styles|openmotion-growth-teardown)$/ },
  { label: 'E-commerce ads', match: /brand|ecommerce|product|card|social|logo|marketing|sale-|marketplace|广告|商品/i },
  { label: 'Product promotion skills', match: /product|launch|logo|brandkit|promo|carousel|release-notes|video-hyperframes|产品宣传/i },
  { label: 'Short films', match: /cinema|video|drama|frame-|vfx|story|motion|短剧|影视/i },
  { label: 'Prototype design skills', match: /frontend|web-|ui-|design|animate|app-|prototype|界面|原型/i },
];

export function skillsForScene(items: SuperAgentResourceAttachment[], scene: number) {
  if (scene === -2) return items.filter(item => item.kind === 'design-skill');
  if (scene === -3) return items.filter(item => item.kind === 'skill' && item.tags?.includes('Motion'));
  if (scene === -4) return items.filter(item => item.kind === 'workflow');
  if (scene < 0) return items;
  const matches = items.filter(item => skillScenes[scene].match.test(item.id));
  return matches.length || scene !== 0 ? matches : items;
}
