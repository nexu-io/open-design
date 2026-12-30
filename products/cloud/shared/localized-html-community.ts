import {
  HTML_COMMUNITY_CANONICAL_BASE,
  HTML_COMMUNITY_CATEGORIES,
  type HtmlCommunityCategory,
} from './html-community.ts';
import copyJson from './localized-html-community-copy.json' with { type: 'json' };

const HTML_COMMUNITY_LOCALES = [
  'en',
  'zh-CN',
  'ja',
  'ko',
  'de',
  'fr',
  'ru',
  'es',
  'pt-BR',
  'it',
  'tr',
] as const;

export type HtmlCommunityLocale = typeof HTML_COMMUNITY_LOCALES[number];

const LOCALE_PATH_PREFIX: Record<HtmlCommunityLocale, string> = {
  en: '',
  'zh-CN': '/zh',
  ja: '/ja',
  ko: '/ko',
  de: '/de',
  fr: '/fr',
  ru: '/ru',
  es: '/es',
  'pt-BR': '/pt-BR',
  it: '/it',
  tr: '/tr',
};

const LOCALE_ALIAS_MAP: Record<string, HtmlCommunityLocale> = {
  zh: 'zh-CN',
  'zh-cn': 'zh-CN',
  pt: 'pt-BR',
  'pt-br': 'pt-BR',
};

export type LocalizedHtmlCommunityRoute = {
  locale: HtmlCommunityLocale;
  slug: string | null;
  category: HtmlCommunityCategory | null;
  tag?: string | null;
  explicitLocalePrefix: boolean;
  /** True when visited via the legacy `/html` alias rather than canonical `/html-explore`. */
  isLegacyBase: boolean;
};

export type HtmlCommunityLocaleCopy = {
  seo: typeof copyJson.seo.en;
  hubTitle: string;
  hubDescription: string;
  hubHeading: string;
  brandSuffix: string;
  byAuthor: (author: string) => string;
  categoryLabel: (category: HtmlCommunityCategory) => string;
  defaultDetailDescription: (categoryLabel: string, author: string) => string;
  openSourceRepoLabel: string;
  tagsLabel: string;
  categoryPrefix: string;
};

type RawLocaleEntry = {
  hubTitle: string;
  hubDescription: string;
  hubHeading: string;
  brandSuffix: string;
  byTemplate: string;
  detailDescTemplate: string;
  openSourceRepoLabel: string;
  tagsLabel: string;
  categoryPrefix: string;
};

const CATEGORY_LABELS = copyJson.categoryLabels as Record<HtmlCommunityLocale, Record<HtmlCommunityCategory, string>>;
const LOCALE_STRINGS = copyJson.locales as Record<HtmlCommunityLocale, RawLocaleEntry>;

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    // fail-open: preserve raw URL segment when percent-encoding is malformed
    return segment;
  }
}

function normalizeHtmlCommunityLocale(raw: string | null | undefined): HtmlCommunityLocale | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const aliased = LOCALE_ALIAS_MAP[trimmed];
  if (aliased) return aliased;
  return HTML_COMMUNITY_LOCALES.find((locale) => locale === trimmed) ?? null;
}

/**
 * Canonical path for OpenDesign Explore HTML Community pages:
 * - Default English (`en`): `/html-explore` and `/html-explore/:slug`
 * - Non-English locales: `/:locale/html-explore` and `/:locale/html-explore/:slug`
 */
export function localizedHtmlCommunityPath(locale: HtmlCommunityLocale, slug?: string | null): string {
  const cleanSlug = slug?.trim();
  const base = `${LOCALE_PATH_PREFIX[locale] ?? ''}${HTML_COMMUNITY_CANONICAL_BASE}`;
  return cleanSlug ? `${base}/${encodeURIComponent(cleanSlug)}` : base;
}

export function localizedHtmlAuthorPath(locale: HtmlCommunityLocale, authorId: string): string {
  return `${localizedHtmlCommunityPath(locale)}?author=${encodeURIComponent(authorId)}`;
}

export function localizedHtmlTagPath(locale: HtmlCommunityLocale, tag: string): string {
  const cleanTag = tag.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-');
  const base = `${LOCALE_PATH_PREFIX[locale] ?? ''}${HTML_COMMUNITY_CANONICAL_BASE}`;
  return `${base}/tag/${encodeURIComponent(cleanTag)}`;
}

export function parseLocalizedHtmlCommunityPath(pathname: string): LocalizedHtmlCommunityRoute | null {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const directTag = /^\/(html-explore|html)\/tag\/([^/]+)$/.exec(normalized);
  if (directTag) {
    const tag = decodeSegment(directTag[2]!).trim().toLowerCase();
    if (tag) {
      return {
        locale: 'en',
        slug: null,
        category: null,
        tag,
        explicitLocalePrefix: false,
        isLegacyBase: directTag[1] === 'html',
      };
    }
    return null;
  }
  const localizedTag = /^\/([^/]+)\/(html-explore|html)\/tag\/([^/]+)$/.exec(normalized);
  if (localizedTag) {
    const locale = normalizeHtmlCommunityLocale(localizedTag[1]);
    const tag = decodeSegment(localizedTag[3]!).trim().toLowerCase();
    if (locale && tag) {
      return {
        locale,
        slug: null,
        category: null,
        tag,
        explicitLocalePrefix: true,
        isLegacyBase: localizedTag[2] === 'html',
      };
    }
    return null;
  }
  const directCat = /^\/(html-explore|html)\/category\/([^/]+)$/.exec(normalized);
  if (directCat) {
    const cat = decodeSegment(directCat[2]!);
    if ((HTML_COMMUNITY_CATEGORIES as readonly string[]).includes(cat)) {
      return {
        locale: 'en',
        slug: null,
        category: cat as HtmlCommunityCategory,
        explicitLocalePrefix: false,
        isLegacyBase: directCat[1] === 'html',
      };
    }
    return null;
  }
  const localizedCat = /^\/([^/]+)\/(html-explore|html)\/category\/([^/]+)$/.exec(normalized);
  if (localizedCat) {
    const locale = normalizeHtmlCommunityLocale(localizedCat[1]);
    const cat = decodeSegment(localizedCat[3]!);
    if (locale && (HTML_COMMUNITY_CATEGORIES as readonly string[]).includes(cat)) {
      return {
        locale,
        slug: null,
        category: cat as HtmlCommunityCategory,
        explicitLocalePrefix: true,
        isLegacyBase: localizedCat[2] === 'html',
      };
    }
    return null;
  }
  const directMatch = /^\/(html-explore|html)(?:\/([^/]+))?$/.exec(normalized);
  if (directMatch) {
    return {
      locale: 'en',
      slug: directMatch[2] ? decodeSegment(directMatch[2]) : null,
      category: null,
      explicitLocalePrefix: false,
      isLegacyBase: directMatch[1] === 'html',
    };
  }
  const localizedMatch = /^\/([^/]+)\/(html-explore|html)(?:\/([^/]+))?$/.exec(normalized);
  if (!localizedMatch) return null;
  const locale = normalizeHtmlCommunityLocale(localizedMatch[1]);
  if (!locale) return null;
  return {
    locale,
    slug: localizedMatch[3] ? decodeSegment(localizedMatch[3]) : null,
    category: null,
    explicitLocalePrefix: true,
    isLegacyBase: localizedMatch[2] === 'html',
  };
}

export function getHtmlCommunityLocaleCopy(locale: HtmlCommunityLocale): HtmlCommunityLocaleCopy {
  const strings = LOCALE_STRINGS[locale] ?? LOCALE_STRINGS.en;
  const categories = CATEGORY_LABELS[locale] ?? CATEGORY_LABELS.en;
  return {
    seo: (copyJson.seo as Partial<Record<HtmlCommunityLocale, typeof copyJson.seo.en>>)[locale] ?? copyJson.seo.en,
    hubTitle: strings.hubTitle,
    hubDescription: strings.hubDescription,
    hubHeading: strings.hubHeading,
    brandSuffix: strings.brandSuffix,
    byAuthor: (author: string) => strings.byTemplate.replace('{author}', author),
    categoryLabel: (category: HtmlCommunityCategory) => categories[category] ?? categories.other,
    defaultDetailDescription: (catLabel: string, author: string) =>
      strings.detailDescTemplate.replace('{category}', catLabel).replace('{author}', author),
    openSourceRepoLabel: strings.openSourceRepoLabel,
    tagsLabel: strings.tagsLabel,
    categoryPrefix: strings.categoryPrefix,
  };
}

const DETAIL_HTML_CATEGORY_KEYWORD: Record<HtmlCommunityCategory, string> = {
  games: 'HTML5 Game',
  'web-apps': 'Interactive HTML Web App',
  'decks-reports': 'HTML Presentation & Report',
  'tools-dashboards': 'HTML Dashboard & Tool',
  'motion-3d': 'WebGL & 3D HTML',
  other: 'Interactive HTML',
};

export function formatHtmlExploreDetailTitle(
  rawTitle: string,
  category: HtmlCommunityCategory,
  locale: HtmlCommunityLocale,
  brandSuffix: string,
): string {
  const cleanTitle = rawTitle.trim();
  const suffix = brandSuffix.trim() || 'OpenDesign Explore';
  const hasHtml = /\bhtml5?\b/i.test(cleanTitle);
  const { seo } = getHtmlCommunityLocaleCopy(locale);
  const keyword = DETAIL_HTML_CATEGORY_KEYWORD[category] ?? 'Interactive HTML';
  const label = hasHtml ? seo.preview : seo.demo.replace('{category}', keyword);
  return `${cleanTitle} — ${label} | ${suffix}`;
}

export function localizeHtmlItemText(
  item: { title: string; description: string; i18n?: Record<string, { title?: string; description?: string } | undefined> },
  locale: string,
): { title: string; description: string } {
  if (!item.i18n) return { title: item.title, description: item.description };
  const trimmed = locale.trim();
  const lower = trimmed.toLowerCase();
  const candidates: string[] = [trimmed, lower];
  if (lower.startsWith('zh')) candidates.push('zh-CN', 'zh');
  else if (lower.startsWith('pt')) candidates.push('pt-BR', 'pt');
  else if (lower.includes('-')) candidates.push(lower.split('-')[0]!);
  for (const key of candidates) {
    const hit = item.i18n[key];
    if (hit && (hit.title || hit.description)) {
      return {
        title: hit.title || item.title,
        description: hit.description || item.description,
      };
    }
  }
  return { title: item.title, description: item.description };
}

export function getLocalizedHtmlDetailFaqs(
  locale: string,
  title: string,
): Array<{ q: string; a: string }> {
  const key = normalizeHtmlCommunityLocale(locale) ?? normalizeHtmlCommunityLocale(locale.toLowerCase().split('-')[0]) ?? 'en';
  return copyJson.faqs[key].map(({ q, a }) => ({ q: q.replace('{title}', () => title), a }));
}
