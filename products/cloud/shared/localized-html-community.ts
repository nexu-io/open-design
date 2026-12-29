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
  'zh-CN': '/zh-CN',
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
  explicitLocalePrefix: boolean;
  /** True when visited via the legacy `/html` alias rather than canonical `/html-explore`. */
  isLegacyBase: boolean;
};

export type HtmlCommunityLocaleCopy = {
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

export function parseLocalizedHtmlCommunityPath(pathname: string): LocalizedHtmlCommunityRoute | null {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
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
