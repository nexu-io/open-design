import type { Locale } from '../../i18n/types';

export interface CloudCatalogCopy {
  browseAllTemplates: string;
  officialTemplatesTitle: string;
  searchTemplates: string;
  allCategories: string;
  useTemplate: string;
  desktopViewport: string;
  mobileViewport: string;
  openPreviewTab: string;
  backToGrid: string;
  noMatches: string;
  designSystemsHeading: string;
  browseAllSystems: string;
  readOnlyBadge: string;
  searchSystems: string;
  createWithSystem: string;
  currentWorkspaceNote: string;
  previewTabs?: Readonly<Record<string, string>>;
  tabDesignGuide: string;
  copyTokens: string;
  copied: string;
}

const en: CloudCatalogCopy = {
  browseAllTemplates: 'Browse all templates',
  officialTemplatesTitle: 'Official templates',
  searchTemplates: 'Search templates...',
  allCategories: 'All',
  useTemplate: 'Use template',
  desktopViewport: 'Desktop',
  mobileViewport: 'Mobile',
  openPreviewTab: 'Open in new tab',
  backToGrid: 'Back to gallery',
  noMatches: 'No matching items found.',
  designSystemsHeading: 'Official design systems',
  browseAllSystems: 'Browse all',
  readOnlyBadge: 'Official · Read-only',
  searchSystems: 'Search brand, style, or category...',
  createWithSystem: 'New project with this system',
  currentWorkspaceNote: 'Created in the current workspace',
  tabDesignGuide: 'DESIGN.md & Tokens',
  copyTokens: 'Copy tokens.css',
  copied: 'Copied',
};

const zhCN: CloudCatalogCopy = {
  browseAllTemplates: '浏览全部官方模板',
  officialTemplatesTitle: '官方模板库',
  searchTemplates: '搜索模板…',
  allCategories: '全部',
  useTemplate: '使用模板创建',
  desktopViewport: '桌面端',
  mobileViewport: '移动端',
  openPreviewTab: '新标签页预览',
  backToGrid: '返回列表',
  noMatches: '未找到匹配内容。',
  designSystemsHeading: '官方设计体系',
  browseAllSystems: '查看全部',
  readOnlyBadge: '官方内置 · 只读',
  searchSystems: '搜索品牌、风格或分类...',
  createWithSystem: '以此设计体系新建项目',
  currentWorkspaceNote: '新项目将归属当前工作空间',
  previewTabs: { components: '组件', colors: '色彩', typography: '字体排版', spacing: '间距' },
  tabDesignGuide: '设计规范',
  copyTokens: '复制 tokens.css',
  copied: '已复制',
};

const zhTW: CloudCatalogCopy = {
  browseAllTemplates: '瀏覽全部官方模板',
  officialTemplatesTitle: '官方模板庫',
  searchTemplates: '搜尋模板…',
  allCategories: '全部',
  useTemplate: '使用模板建立',
  desktopViewport: '桌面版',
  mobileViewport: '行動版',
  openPreviewTab: '新分頁預覽',
  backToGrid: '返回列表',
  noMatches: '找不到相符內容。',
  designSystemsHeading: '官方設計體系',
  browseAllSystems: '檢視全部',
  readOnlyBadge: '官方內建 · 唯讀',
  searchSystems: '搜尋品牌、風格或分類...',
  createWithSystem: '以此設計體系建立專案',
  currentWorkspaceNote: '新專案將歸屬目前工作空間',
  previewTabs: { components: '元件', colors: '色彩', typography: '字體排版', spacing: '間距' },
  tabDesignGuide: '設計規範',
  copyTokens: '複製 tokens.css',
  copied: '已複製',
};

const map: Partial<Record<Locale, CloudCatalogCopy>> = {
  en,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  ja: {
    ...en,
    browseAllTemplates: 'すべてのテンプレートを見る',
    officialTemplatesTitle: '公式テンプレート',
    searchTemplates: 'テンプレートを検索...',
    allCategories: 'すべて',
    useTemplate: 'このテンプレートで作成',
    desktopViewport: 'デスクトップ',
    mobileViewport: 'モバイル',
    backToGrid: '一覧に戻る',
    designSystemsHeading: '公式デザインシステム',
    browseAllSystems: 'すべて表示',
    readOnlyBadge: '公式・読み取り専用',
    searchSystems: 'ブランドやカテゴリを検索...',
    createWithSystem: 'このデザインシステムで作成',
    currentWorkspaceNote: '現在のワークスペースに作成されます',
    copyTokens: 'tokens.css をコピー',
    copied: 'コピーしました',
  },
  ko: {
    ...en,
    browseAllTemplates: '모든 템플릿 보기',
    officialTemplatesTitle: '공식 템플릿',
    searchTemplates: '템플릿 검색...',
    allCategories: '전체',
    useTemplate: '템플릿으로 시작',
    desktopViewport: '데스크톱',
    mobileViewport: '모바일',
    backToGrid: '목록으로',
    designSystemsHeading: '공식 디자인 시스템',
    browseAllSystems: '전체 보기',
    readOnlyBadge: '공식 · 읽기 전용',
    searchSystems: '브랜드, 스타일, 카테고리 검색...',
    createWithSystem: '이 디자인 시스템으로 시작',
    currentWorkspaceNote: '현재 워크스페이스에 생성됩니다',
    copyTokens: 'tokens.css 복사',
    copied: '복사됨',
  },
};

export function catalogCopy(locale: Locale): CloudCatalogCopy {
  return map[locale] ?? en;
}
