import { BRAND, BRAND_HOST, BRAND_KEYWORDS } from '../../../../../packages/opentv-shared/brand.ts';
import { pricingLabels } from '../i18n/pricing';
import { PortalContainer } from '../productRoot';
import { use, useEffect } from 'react';
import { resolveThemeMode } from 'open-design-ui/dark-mode';
import { getHost, nativeLocale, nativeTheme } from '../host';
import { useAppStore } from '../store/useAppStore';

function upsertMeta(attrName: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector(`meta[${attrName}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/**
 * Keeps page `<title>`, `lang`, `theme-color`, TDK meta, Open Graph, and Twitter tags
 * synchronized with active route, workspace view, project name, locale, and theme.
 */
export function useDocumentMeta(): void {
  const productRoot = use(PortalContainer);
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const theme = useAppStore((s) => s.theme);
  const route = useAppStore((s) => s.route);
  const homeTab = useAppStore((s) => s.homeTab);
  const viewMode = useAppStore((s) => s.viewMode);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const projects = useAppStore((s) => s.projects);

  const preference = useAppStore((s) => s.languagePreference);
  useEffect(() => {
    if (productRoot) return;
    const host = getHost();
    if (host.available(nativeLocale)) {
      // System can resolve to a new language without changing the saved preference.
      void host.invoke(nativeLocale, 'setLocale', { locale });
    }
  }, [productRoot, locale]);

  useEffect(() => {
    if (productRoot || preference !== 'system') return;
    const sync = () => setLocale('system', { persist: false });
    window.addEventListener('languagechange', sync);
    return () => window.removeEventListener('languagechange', sync);
  }, [productRoot, preference, setLocale]);

  useEffect(() => {
    if (productRoot) return;
    const isZh = locale === 'zh-CN';
    const activeProject = activeProjectId ? projects.find((p) => p.id === activeProjectId) : undefined;

    let title: string;
    let description: string;

    if (route === 'workspace' && activeProject) {
      if (viewMode === 'storyboard') {
        title = isZh
          ? `${activeProject.name} · 分镜故事板与多轨成片 — ${BRAND.displayName}`
          : `${activeProject.name} · Storyboard & Multi-Track Timeline — ${BRAND.displayName}`;
        description = isZh
          ? `正在 ${BRAND.displayName} 分镜故事板编辑《${activeProject.name}》：锁定角色画风一致性、调整多轨配音与字幕，一键合成成品 MP4。`
          : `Editing ${activeProject.name} in ${BRAND.displayName} Storyboard: character consistency lock, multi-track TTS/BGM timeline, and FFmpeg SRT export.`;
      } else {
        title = isZh
          ? `${activeProject.name} · 无限画布工作台 — ${BRAND.displayName}`
          : `${activeProject.name} · Infinite Canvas — ${BRAND.displayName}`;
        description = isZh
          ? `正在 ${BRAND.displayName} 无限画布编排《${activeProject.name}》：结合 GPT 6.3 Astra / Codex / Antigravity 与 1/10 成本多模态模型制作短剧与漫剧。`
          : `Orchestrating ${activeProject.name} on ${BRAND.displayName} Infinite Canvas with reasoning agents and 1/10-cost multimodal video models.`;
      }
    } else if (route === 'settings') {
      title = isZh ? `设置中心 · ${BRAND.displayName} 无限画布视频工作站` : `Settings · ${BRAND.displayName} AI Video Studio`;
      description = isZh
        ? `在 ${BRAND.displayName} 设置中心配置 OpenDesign 云端账号、AtlasCloud / Fal / WaveSpeed 等多模态供应商、本地 Codex / Antigravity / Claude Code Agent 与 MCP 连接。`
        : `Configure OpenDesign Cloud sign-in, BYOK multimodal providers (AtlasCloud, Fal, WaveSpeed), local Agents (Codex, Antigravity, Claude Code), and MCP tools in ${BRAND.displayName}.`;
    } else {
      const tabTitlesZh: Record<string, string> = {
        home: `${BRAND.displayName} — 无限画布 AI 短剧、漫剧与视频创作工作室`,
        projects: `全部项目 · ${BRAND.displayName}`,
        assets: `生成历史与素材库 · ${BRAND.displayName}`,
        mcp: `Headless MCP 工具与外部 Agent 接入 · ${BRAND.displayName}`,
        plugins: `插件扩展与内置创作技能 · ${BRAND.displayName}`,
        usage: `用量与消耗统计 · ${BRAND.displayName}`,
        academy: `短剧与漫剧实战学院 · ${BRAND.displayName}`,
        featured: `全部模板 · ${BRAND.displayName}`,
        challenge: `创作者挑战赛与榜单 · ${BRAND.displayName}`,
        skills: `技能广场 · ${BRAND.displayName}`,
      };
      const tabTitlesEn: Record<string, string> = {
        home: `${BRAND.displayName} — Infinite-Canvas AI Short Drama & Video Studio`,
        projects: `All Projects · ${BRAND.displayName}`,
        assets: `Assets & Generation History · ${BRAND.displayName}`,
        mcp: `Headless MCP Tools & Local Agent Hub · ${BRAND.displayName}`,
        plugins: `Plugins, Importers & Built-In Director Skills · ${BRAND.displayName}`,
        usage: `Usage & Spend Analytics · ${BRAND.displayName}`,
        academy: `Short Drama & Motion Comic Academy · ${BRAND.displayName}`,
        featured: `All templates · ${BRAND.displayName}`,
        challenge: `Creator Arena & Challenges · ${BRAND.displayName}`,
        skills: `Skills · ${BRAND.displayName}`,
      };
      const titles = isZh ? tabTitlesZh : tabTitlesEn;
      title = homeTab === 'pricing' ? `${pricingLabels[locale]} · ${BRAND.displayName}` : titles[homeTab] ?? titles.home;
      description = isZh
        ? `${BRAND.displayName}（${BRAND_HOST}）是 OpenDesign 旗下的无限画布 AI 短剧、漫剧与视频创作工作室，一站式完成剧本分镜、角色锁定、配音配乐与多轨成片。`
        : `${BRAND.displayName} (${BRAND_HOST}) is an infinite-canvas AI video studio by OpenDesign for short dramas, motion comics, storyboarding, and multi-track video production.`;
    }

    const keywords = isZh
      ? `${BRAND_KEYWORDS}, AI视频创作, AI短剧, AI漫剧, 无限画布, OpenDesign, 互动短剧, 角色一致性, AI分镜故事板, MCP`
      : `${BRAND_KEYWORDS}, AI video studio, AI short drama, motion comic, infinite canvas, OpenDesign, interactive drama, storyboarding, MCP`;

    const origin =
      typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin) && !window.location.hostname.startsWith('127.') && window.location.hostname !== 'localhost'
        ? window.location.origin
        : BRAND.websiteUrl;
    const ogImageUrl = `${origin}/${isZh ? 'og-image.png' : 'og-image-en.png'}`;

    document.title = title;
    document.documentElement.setAttribute('lang', locale === 'en-US' ? 'en' : locale);

    const syncThemeColor = (notifyNative = false) => {
      const resolvedTheme = resolveThemeMode(theme);
      document.documentElement.setAttribute('data-theme', resolvedTheme);
      document.documentElement.style.colorScheme = resolvedTheme;
      const themeColorMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
      if (themeColorMeta) {
        const nextColor = resolvedTheme === 'light'
          ? themeColorMeta.getAttribute('data-light') || '#f7f8fa'
          : themeColorMeta.getAttribute('data-dark') || '#0d0d10';
        themeColorMeta.setAttribute('content', nextColor);
      }
      if (notifyNative) {
        const host = getHost();
        if (host.available(nativeTheme)) {
          void host.invoke(nativeTheme, 'setTheme', { theme: resolvedTheme, source: theme });
        }
      }
    };
    syncThemeColor();

    let mq: MediaQueryList | null = null;
    const onSystemThemeChange = () => syncThemeColor(true);
    if (theme === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', onSystemThemeChange);
    }

    upsertMeta('name', 'description', description);
    upsertMeta('name', 'keywords', keywords);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:locale', locale.replace('-', '_'));
    upsertMeta('property', 'og:image', ogImageUrl);
    upsertMeta('property', 'og:image:secure_url', ogImageUrl);
    upsertMeta(
      'property',
      'og:image:alt',
      isZh
        ? `${BRAND.displayName} 无限画布 AI 短剧与漫剧工作站：多节点工作流与 1/10 成本模型展示`
        : `${BRAND.displayName} infinite-canvas AI short drama and motion comic production studio`,
    );
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', ogImageUrl);
    upsertMeta(
      'name',
      'twitter:image:alt',
      isZh
        ? `${BRAND.displayName} 无限画布 AI 短剧与漫剧工作站：多节点工作流与 1/10 成本模型展示`
        : `${BRAND.displayName} infinite-canvas AI short drama and motion comic production studio`,
    );

    return () => {
      mq?.removeEventListener('change', onSystemThemeChange);
    };
  }, [productRoot, locale, theme, route, homeTab, viewMode, activeProjectId, projects]);
}
