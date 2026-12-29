import type { DesignTemplate } from '../../providers/design-cloud-client';

export const categories = ['prototype', 'mobile-app', 'deck', 'web-clone', 'live-artifact', 'document', 'poster', 'webgl'] as const;
type Category = typeof categories[number];
export type Scene = Category | 'image';
export const scenes: Scene[] = ['prototype', 'image', 'mobile-app', 'deck', 'web-clone', 'live-artifact', 'document', 'poster', 'webgl'];

// SKILL scenario is usually an industry (e.g. marketing). Match the curated
// opengame catalog for HTML examples sharing the generic prototype mode.
export function category({ templateId: id, scenario, mode }: DesignTemplate): Category {
  if (mode === 'deck' || id.startsWith('html-ppt-') || scenario === 'presentation') return 'deck';
  if (/^(mobile-app|mobile-onboarding|gamified-app|social-carousel|wireframe-mobile-flow|contact-widget)$/.test(id)) return 'mobile-app';
  if (/^(blog-post|clinical-case-report|critique|digital-eguide|docs-page|eng-runbook|finance-report|hr-onboarding)$/.test(id)) return 'document';
  if (id.endsWith('-poster') || mode === 'image') return 'poster';
  if (id.startsWith('webgl-')) return 'webgl';
  if (id.includes('live-dashboard')) return 'live-artifact';
  return categories.find(key => key === scenario)
    ?? categories.find(key => key === id)
    ?? categories.find(key => key === mode)
    ?? 'prototype';
}

export function sceneCopy(zh: boolean) {
  return zh ? {
    prototype: ['交互原型', '描述你想制作的网站、落地页或交互式网页原型…', 'AI 产品落地页', '交互式 SaaS 仪表盘', '杂志风工作室展示页'],
    image: ['图像设计', '描述画面的主题、构图和色彩…', '香氛新品主视觉', '春日艺术展邀请函', '黑白建筑摄影集'],
    'mobile-app': ['移动应用', '描述移动应用的功能和页面流程…', '健身计划和打卡页', '旅行行程时间轴', '个人账单分析页'],
    deck: ['演示文稿', '输入演示主题、听众和要点…', '创业融资路演', '季度产品复盘', '年度趋势报告'],
    'web-clone': ['网页复刻', '粘贴参考网址，说明想复刻的布局和交互…', '复刻参考首页导航', '复刻产品详情页', '复刻响应式定价页'],
    'live-artifact': ['数据看板', '描述数据来源、指标和更新方式…', '实时销售趋势', '订阅留存分析', '流量来源对比'],
    document: ['文档', '描述文档的内容、读者和版式…', '单页设计师简历', '季度财务报告', '新员工手册'],
    poster: ['海报平面', '描述海报主题、尺寸和文案…', '音乐节阵容海报', '咖啡店开业海报', '电影节节目单'],
    webgl: ['WebGL', '描述 3D 场景、光效和交互方式…', '鼠标交互粒子场', '流动的液态金属', '极光背景'],
  } : {
    prototype: ['Prototype', 'Describe a website, landing page or interactive prototype…', 'AI product landing page', 'Interactive SaaS dashboard', 'Editorial studio portfolio'],
    image: ['Image design', 'Describe your composition, subject and palette…', 'Perfume launch artwork', 'Spring exhibition invite', 'Monochrome photography'],
    'mobile-app': ['Mobile app', 'Describe your mobile screens and user flow…', 'Workout check-ins', 'Travel timeline', 'Budget tracker'],
    deck: ['Slide deck (PPT)', 'Describe the topic, audience and key points…', 'Investor pitch', 'Product review', 'Annual trends'],
    'web-clone': ['Website clone', 'Paste a reference URL and describe what to recreate…', 'Recreate site navigation', 'Recreate product details', 'Recreate responsive pricing'],
    'live-artifact': ['Live dashboard', 'Describe the data source, metrics and refresh cycle…', 'Live sales trends', 'Subscription retention', 'Traffic sources'],
    document: ['Document', 'Describe the content, readers and layout…', 'Designer résumé', 'Finance report', 'Employee handbook'],
    poster: ['Poster', 'Describe your poster, dimensions and copy…', 'Festival lineup', 'Café opening', 'Film program'],
    webgl: ['WebGL', 'Describe the 3D scene, lighting and interactions…', 'Interactive particles', 'Liquid metal', 'Aurora background'],
  };
}
