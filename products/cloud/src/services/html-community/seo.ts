import { isSafeHtmlCommunityUrl } from '../../../shared/html-community-url.ts';
import {
  HTML_COMMUNITY_CANONICAL_BASE,
  HTML_COMMUNITY_CATEGORIES,
  isVisibleInPublicHtmlCommunity,
  type HtmlCommunityCategory,
  type HtmlCommunityItem,
  type HtmlCommunitySeoTemplates,
} from '../../../shared/html-community.ts';
import {
  formatHtmlExploreDetailDescription,
  formatHtmlExploreDetailTitle,
  getHtmlCommunityLocaleCopy,
  getLocalizedHtmlDetailFaqs,
  localizeHtmlItemSeo,
  localizedHtmlCommunityPath,
  localizedHtmlTagPath,
  parseLocalizedHtmlCommunityPath,
  type HtmlCommunityLocale,
} from '../../../shared/localized-html-community.ts';

const HTML_COMMUNITY_LOCALES: readonly HtmlCommunityLocale[] = [
  'en', 'zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr',
];

const LOCALE_PATH_PREFIX: Record<HtmlCommunityLocale, string> = {
  en: '', 'zh-CN': '/zh', ja: '/ja', ko: '/ko', de: '/de', fr: '/fr',
  ru: '/ru', es: '/es', 'pt-BR': '/pt-BR', it: '/it', tr: '/tr',
};

const HUB_SITEMAP_PRIORITY: Record<HtmlCommunityLocale, string> = {
  en: '1.0', 'zh-CN': '0.9', ja: '0.9', ko: '0.9', de: '0.9', fr: '0.9',
  ru: '0.9', es: '0.9', 'pt-BR': '0.9', it: '0.9', tr: '0.9',
};

type HtmlCommunitySeoLink = { rel: 'canonical' | 'alternate'; href: string; hreflang?: string };

function localizedHtmlCategoryPath(locale: HtmlCommunityLocale, category: HtmlCommunityCategory): string {
  const base = `${LOCALE_PATH_PREFIX[locale] ?? ''}${HTML_COMMUNITY_CANONICAL_BASE}`;
  return `${base}/category/${encodeURIComponent(category)}`;
}

function localizedHtmlCommunitySeoLinks(
  pathname: string,
  origin: string,
  canonicalSlug?: string | null,
  availableLocales: readonly HtmlCommunityLocale[] = HTML_COMMUNITY_LOCALES,
): HtmlCommunitySeoLink[] {
  const route = parseLocalizedHtmlCommunityPath(pathname);
  if (!route) return [];
  const cleanOrigin = origin.replace(/\/+$/, '');
  const effectiveSlug = canonicalSlug !== undefined ? canonicalSlug : route.slug;
  const href = (locale: HtmlCommunityLocale) =>
    `${cleanOrigin}${!effectiveSlug && route.tag ? localizedHtmlTagPath(locale, route.tag) : !effectiveSlug && route.category ? localizedHtmlCategoryPath(locale, route.category) : localizedHtmlCommunityPath(locale, effectiveSlug)}`;
  const effectiveLocales = availableLocales.includes(route.locale)
    ? availableLocales
    : [route.locale, ...availableLocales];
  return [
    { rel: 'canonical', href: href(route.locale) },
    ...effectiveLocales.map((locale) => ({ rel: 'alternate' as const, hreflang: locale, href: href(locale) })),
    { rel: 'alternate', hreflang: 'x-default', href: href('en') },
  ];
}

const DEFAULT_OG_IMAGE = 'https://releases.open-design.ai/explore/default-og.jpg';

const PROD_SEO_HOSTS = new Set(['open-design.ai', 'www.open-design.ai']);

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveAbsoluteUrl(raw: string | null | undefined, origin: string): string {
  if (!raw) return DEFAULT_OG_IMAGE;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return `${origin}${raw}`;
  return DEFAULT_OG_IMAGE;
}

function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

export function isProductionSeoOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'https:' && PROD_SEO_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    // fail-open: invalid origin defaults to non-production (noindex)
    return false;
  }
}

/**
 * Only emit non-English URLs when an item has genuine translated title & description.
 * Prevents duplicate English-fallback pages across 11 locale prefixes.
 */
export function getItemIndexableLocales(item: HtmlCommunityItem): HtmlCommunityLocale[] {
  const locales: HtmlCommunityLocale[] = ['en'];
  if (!item.i18n) return locales;
  for (const locale of HTML_COMMUNITY_LOCALES) {
    if (locale === 'en') continue;
    const entry = item.i18n[locale];
    if (entry?.title?.trim() && entry?.description?.trim()) {
      locales.push(locale);
    }
  }
  return locales;
}

function localizedItemText(item: HtmlCommunityItem, locale: HtmlCommunityLocale): { title: string; description: string } {
  const translated = item.i18n?.[locale];
  return {
    title: translated?.title?.trim() || item.title,
    description: translated?.description?.trim() || item.description,
  };
}

export function isHtmlCommunitySeoPath(pathname: string): boolean {
  return parseLocalizedHtmlCommunityPath(pathname) !== null;
}

export function extractHtmlCommunityItemParam(pathname: string): string | null {
  return parseLocalizedHtmlCommunityPath(pathname)?.slug ?? null;
}

export function extractHtmlCommunityCategoryParam(pathname: string): HtmlCommunityCategory | null {
  return parseLocalizedHtmlCommunityPath(pathname)?.category ?? null;
}

/**
 * Returns the canonical `/html-explore` redirect target (HTTP 301) for legacy `/html` paths.
 */
export function resolveHtmlCommunityLegacyRedirect(pathname: string, search = ''): string | null {
  const parsed = parseLocalizedHtmlCommunityPath(pathname);
  if (!parsed || !parsed.isLegacyBase) return null;
  const canonicalPath = parsed.tag
    ? localizedHtmlTagPath(parsed.locale, parsed.tag)
    : parsed.category
      ? localizedHtmlCategoryPath(parsed.locale, parsed.category)
      : localizedHtmlCommunityPath(parsed.locale, parsed.slug);
  return `${canonicalPath}${search}`;
}

export type InjectHtmlCommunitySeoOptions = {
  listItems?: readonly HtmlCommunityItem[];
  relatedItems?: readonly HtmlCommunityItem[];
  notFound?: boolean;
  allowIndexing?: boolean;
  hubCopyOverride?: {
    seoTitle: string;
    seoDescription: string;
    heading: string;
    brandSuffix: string;
    seoTemplates?: HtmlCommunitySeoTemplates;
  } | null;
  categoryCopyOverride?: { label: string; seoTitle: string; seoDescription: string } | null;
};

export function injectHtmlCommunitySeo(
  html: string,
  pathname: string,
  origin: string,
  item?: HtmlCommunityItem | null,
  options: InjectHtmlCommunitySeoOptions = {},
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const parsed = parseLocalizedHtmlCommunityPath(pathname) ?? {
    locale: 'en' as HtmlCommunityLocale,
    slug: null,
    category: null,
    explicitLocalePrefix: false,
    isLegacyBase: false,
  };
  const locale = parsed.locale;
  const copy = getHtmlCommunityLocaleCopy(locale);

  const isDetail = Boolean(item);
  const sourceRepoUrl = item?.sourceRepoUrl && isSafeHtmlCommunityUrl(item.sourceRepoUrl, { allowRelative: true })
    ? item.sourceRepoUrl : null;
  const isTag = !isDetail && Boolean(parsed.tag);
  const isCategory = !isDetail && !isTag && Boolean(parsed.category);
  const isNotFound = Boolean(options.notFound);
  const itemIndexable = isDetail ? isVisibleInPublicHtmlCommunity(item!) : true;
  const itemLocales = isDetail ? getItemIndexableLocales(item!) : HTML_COMMUNITY_LOCALES;
  const hasRealTranslation = !isDetail || itemLocales.includes(locale);

  const prodAllowed = options.allowIndexing ?? isProductionSeoOrigin(cleanOrigin);
  const tagThin = isTag && (options.listItems?.length ?? 0) < 3;
  const robotsContent = isNotFound || !prodAllowed || !itemIndexable || !hasRealTranslation
    ? 'noindex, nofollow'
    : tagThin
      ? 'noindex, follow'
      : 'index, follow';

  const localizedItem = item ? localizedItemText(item, locale) : null;
  const activeCategory: HtmlCommunityCategory | null = isDetail ? item!.category : parsed.category;
  const activeTag: string | null = isTag ? (parsed.tag ?? null) : null;
  const activeCategoryLabel = activeCategory
    ? (options.categoryCopyOverride?.label?.trim() || copy.categoryLabel(activeCategory))
    : '';
  const effectiveBrandSuffix = 'OpenDesign Explore';
  const effectiveHubHeading = options.hubCopyOverride?.heading?.trim() || copy.hubHeading;
  const effectiveHubTitle = options.hubCopyOverride?.seoTitle?.trim() || copy.hubTitle;
  const effectiveHubDescription = options.hubCopyOverride?.seoDescription?.trim() || copy.hubDescription;

  const seoTemplates = options.hubCopyOverride?.seoTemplates ?? null;
  const tagTitleRaw = isTag && activeTag
    ? (seoTemplates?.tagTitleTemplate?.trim()
        ? seoTemplates.tagTitleTemplate.replace(/\{tag\}/g, () => activeTag)
        : `#${activeTag} ${copy.seo.tagTitle}`)
    : '';

  const title = isNotFound
    ? `404 | ${effectiveBrandSuffix}`
    : isDetail
      ? formatHtmlExploreDetailTitle(localizedItem!.title, item!.category, locale, effectiveBrandSuffix, seoTemplates)
      : isTag && activeTag
        ? (tagTitleRaw.endsWith(`| ${effectiveBrandSuffix}`) ? tagTitleRaw : `${tagTitleRaw} | ${effectiveBrandSuffix}`)
        : isCategory
          ? (options.categoryCopyOverride?.seoTitle?.trim()
              ? (/\bhtml5?\b/i.test(options.categoryCopyOverride.seoTitle)
                  ? `${options.categoryCopyOverride.seoTitle.replace(/\s*[—|-]\s*OpenDesign.*$/i, '').trim()} | ${effectiveBrandSuffix}`
                  : `${options.categoryCopyOverride.seoTitle.replace(/\s*[—|-]\s*OpenDesign.*$/i, '').trim()} HTML | ${effectiveBrandSuffix}`)
              : `${activeCategoryLabel} — Interactive HTML Demos | ${effectiveBrandSuffix}`)
          : (effectiveHubTitle.endsWith(`| ${effectiveBrandSuffix}`)
              ? effectiveHubTitle
              : `${effectiveHubTitle.replace(/\s*[—|-]\s*OpenDesign.*$/i, '').trim()} | ${effectiveBrandSuffix}`);

  const rawDetailDesc = isDetail
    ? (localizedItem!.description?.trim() || copy.defaultDetailDescription(activeCategoryLabel, item!.authorName))
    : '';
  const description = isNotFound
    ? effectiveHubDescription
    : isDetail
      ? formatHtmlExploreDetailDescription(rawDetailDesc, locale, seoTemplates)
      : isTag && activeTag
        ? (seoTemplates?.tagDescriptionTemplate?.trim() || copy.seo.tagDescription).replace(/\{tag\}/g, () => activeTag)
        : isCategory
          ? (options.categoryCopyOverride?.seoDescription?.trim() || `${activeCategoryLabel}: ${effectiveHubDescription}`)
          : effectiveHubDescription;

  const canonicalSlug = isDetail ? (item!.slug || item!.id) : null;
  const seoLinks = isNotFound
    ? []
    : localizedHtmlCommunitySeoLinks(pathname, cleanOrigin, canonicalSlug, itemLocales);
  const canonicalUrl =
    seoLinks.find((link) => link.rel === 'canonical')?.href
    ?? `${cleanOrigin}${isCategory && activeCategory ? localizedHtmlCategoryPath(locale, activeCategory) : localizedHtmlCommunityPath(locale, canonicalSlug)}`;
  const ogImage = resolveAbsoluteUrl(item?.coverUrl, cleanOrigin);
  const ogType = isDetail ? 'article' : 'website';

  const hubUrl = `${cleanOrigin}${localizedHtmlCommunityPath(locale, null)}`;
  const categoryUrl = activeCategory ? `${cleanOrigin}${localizedHtmlCategoryPath(locale, activeCategory)}` : null;

  const breadcrumbItems: Array<Record<string, unknown>> = [
    { '@type': 'ListItem', position: 1, name: 'OpenDesign', item: cleanOrigin },
    { '@type': 'ListItem', position: 2, name: copy.brandSuffix, item: hubUrl },
  ];
  if (activeCategory && categoryUrl) {
    breadcrumbItems.push({ '@type': 'ListItem', position: 3, name: activeCategoryLabel, item: categoryUrl });
  }
  if (isDetail) {
    breadcrumbItems.push({ '@type': 'ListItem', position: breadcrumbItems.length + 1, name: localizedItem!.title, item: canonicalUrl });
  }

  const primarySchema: Record<string, unknown> = isDetail
    ? {
        '@type': 'WebApplication',
        inLanguage: hasRealTranslation ? locale : 'en',
        name: localizedItem!.title,
        description,
        url: canonicalUrl,
        applicationCategory: activeCategoryLabel,
        operatingSystem: 'Web Browser',
        image: ogImage,
        author: { '@type': 'Person', name: item!.authorName },
        keywords: item!.tags.join(', '),
        datePublished: new Date(item!.publishedAt || item!.createdAt).toISOString(),
        dateModified: new Date(item!.updatedAt || item!.publishedAt || item!.createdAt).toISOString(),
        ...(sourceRepoUrl ? { codeRepository: sourceRepoUrl } : {}),
        ...(item!.sourceLicense ? { license: item!.sourceLicense } : {}),
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      }
    : {
        '@type': 'CollectionPage',
        inLanguage: locale,
        name: title,
        description,
        url: canonicalUrl,
        isPartOf: { '@type': 'WebSite', name: 'OpenDesign', url: cleanOrigin },
      };

  const display = isDetail && itemIndexable ? localizeHtmlItemSeo(item!, locale) : undefined;
  const cmsDefaultFaqs = isDetail && itemIndexable && localizedItem && seoTemplates?.defaultDetailFaqs?.length
    ? seoTemplates.defaultDetailFaqs.map(({ question, answer }) => ({
        q: question.replace(/\{title\}/g, () => localizedItem.title),
        a: answer.replace(/\{title\}/g, () => localizedItem.title),
      }))
    : null;
  const detailFaqs = display?.faqs?.length
    ? display.faqs.map(({ question, answer }) => ({ q: question, a: answer }))
    : isDetail && itemIndexable && localizedItem
      ? (cmsDefaultFaqs ?? getLocalizedHtmlDetailFaqs(locale, localizedItem.title))
      : [];

  const jsonLdGraph: Array<Record<string, unknown>> = [
    primarySchema,
    { '@type': 'BreadcrumbList', itemListElement: breadcrumbItems },
  ];
  if (detailFaqs.length > 0) {
    jsonLdGraph.push({
      '@type': 'FAQPage',
      mainEntity: detailFaqs.map((entry) => ({
        '@type': 'Question',
        name: entry.q,
        acceptedAnswer: { '@type': 'Answer', text: entry.a },
      })),
    });
  }

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@graph': jsonLdGraph,
  };

  const linkTags = seoLinks.map(({ rel, href, hreflang }) =>
    hreflang
      ? `<link rel="${rel}" hreflang="${escapeHtml(hreflang)}" href="${escapeHtml(href)}" />`
      : `<link rel="${rel}" href="${escapeHtml(href)}" />`,
  );

  const metadataBlock = [
    '<!-- explore:metadata -->',
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    '<meta name="application-name" content="OpenDesign" />',
    '<meta name="apple-mobile-web-app-title" content="OpenDesign" />',
    `<meta name="robots" content="${robotsContent}" />`,
    ...linkTags,
    '<meta name="color-scheme" content="light dark" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />`,
    `<meta property="og:type" content="${ogType}" />`,
    `<meta property="og:locale" content="${escapeHtml((hasRealTranslation ? locale : 'en').replace('-', '_'))}" />`,
    '<meta property="og:site_name" content="OpenDesign" />',
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtml(ogImage)}" />`,
    '<link rel="icon" type="image/png" sizes="32x32" href="/design-system/brand/favicon-32.png" />',
    '<link rel="icon" type="image/svg+xml" sizes="any" href="/design-system/brand/favicon.svg?v=2" />',
    '<link rel="apple-touch-icon" sizes="180x180" href="/design-system/brand/apple-touch-icon.png" />',
    '<meta name="theme-color" content="#0c0d0e" data-light="#f4f4f4" data-dark="#0c0d0e" />',
    ...(isNotFound ? [] : [`<script type="application/ld+json">${serializeJsonLd(jsonLd)}</script>`]),
    '<!-- /explore:metadata -->',
  ].join('\n');

  let next = html.replace(/<!-- [a-z-]+:metadata -->[\s\S]*?<!-- \/[a-z-]+:metadata -->/, () => metadataBlock);
  next = next.replace(/<html\s+lang="[^"]*"/i, `<html lang="${escapeHtml(hasRealTranslation ? locale : 'en')}"`);

  const basePath = (() => {
    try {
      return new URL(cleanOrigin).pathname.replace(/\/+$/, '');
    } catch {
      return '';
    }
  })();
  const withBasePath = (path: string) => `${basePath}${path}`;

  const itemHref = (target: HtmlCommunityItem) => {
    const targetLocales = getItemIndexableLocales(target);
    const targetLocale: HtmlCommunityLocale = targetLocales.includes(locale) ? locale : 'en';
    return withBasePath(localizedHtmlCommunityPath(targetLocale, target.slug || target.id));
  };

  const categoryNavHtml = `<nav aria-label="Categories">${HTML_COMMUNITY_CATEGORIES.map(
    (cat) => `<a href="${escapeHtml(withBasePath(localizedHtmlCategoryPath(locale, cat)))}">${escapeHtml(copy.categoryLabel(cat))}</a>`,
  ).join(' · ')}</nav>`;

  const renderItemLinks = (entries: readonly HtmlCommunityItem[], maxCount: number) => {
    const slice = entries.filter(isVisibleInPublicHtmlCommunity).slice(0, maxCount);
    if (slice.length === 0) return '';
    return `<ul>${slice
      .map((entry) => {
        const text = localizedItemText(entry, locale);
        return `<li><a href="${escapeHtml(itemHref(entry))}">${escapeHtml(text.title)}</a> — ${escapeHtml(text.description.slice(0, 140))}</li>`;
      })
      .join('')}</ul>`;
  };

  const overviewHtml = display?.overview ? `<p>${escapeHtml(display.overview)}</p>` : '';
  const detailFaqHtml = detailFaqs.length > 0
    ? `<section aria-label="FAQ"><dl>${detailFaqs.map((entry) => `<dt>${escapeHtml(entry.q)}</dt><dd>${escapeHtml(entry.a)}</dd>`).join('')}</dl></section>`
    : '';

  const ssrSummary = isNotFound
    ? `<main data-seo-ssr="true" style="max-width:760px;margin:48px auto;padding:0 24px;font-family:system-ui,sans-serif;color:#e5e7eb;"><h1>404 | ${escapeHtml(effectiveBrandSuffix)}</h1><p><a href="${escapeHtml(withBasePath(localizedHtmlCommunityPath(locale, null)))}">${escapeHtml(effectiveHubHeading)}</a></p></main>`
    : isDetail
      ? `<main data-seo-ssr="true" style="max-width:760px;margin:48px auto;padding:0 24px;font-family:system-ui,sans-serif;color:#e5e7eb;"><nav aria-label="Breadcrumb"><a href="${escapeHtml(withBasePath(localizedHtmlCommunityPath(locale, null)))}">${escapeHtml(effectiveBrandSuffix)}</a> / <a href="${escapeHtml(withBasePath(localizedHtmlCategoryPath(locale, item!.category)))}">${escapeHtml(activeCategoryLabel)}</a></nav><h1>${escapeHtml(localizedItem!.title)}</h1><p>${escapeHtml(description)}</p>${overviewHtml}<p>${escapeHtml(copy.byAuthor(item!.authorName))} · ${escapeHtml(copy.categoryPrefix)}: ${escapeHtml(activeCategoryLabel)}${item!.tags.length ? ` · ${escapeHtml(copy.tagsLabel)}: ${item!.tags.map((tag) => `<a href="${escapeHtml(withBasePath(localizedHtmlTagPath(locale, tag)))}">#${escapeHtml(tag)}</a>`).join(', ')}` : ''}</p>${sourceRepoUrl ? `<p>${escapeHtml(copy.openSourceRepoLabel)}: <a href="${escapeHtml(sourceRepoUrl)}" rel="noopener noreferrer">${escapeHtml(sourceRepoUrl)}</a>${item!.sourceLicense ? ` (${escapeHtml(item!.sourceLicense)})` : ''}</p>` : ''}${detailFaqHtml}${options.relatedItems?.length ? renderItemLinks(options.relatedItems, 6) : ''}</main>`
      : `<main data-seo-ssr="true" style="max-width:760px;margin:48px auto;padding:0 24px;font-family:system-ui,sans-serif;color:#e5e7eb;"><h1>${escapeHtml(isTag && activeTag ? `#${activeTag} Interactive HTML` : isCategory ? activeCategoryLabel : effectiveHubHeading)}</h1><p>${escapeHtml(description)}</p>${categoryNavHtml}${options.listItems?.length ? renderItemLinks(options.listItems, 48) : ''}</main>`;

  // Preserve the native `.motion-loading` splash inside `#root` so JS browsers never flash
  // unstyled SEO fallback markup before React mounts, while non-JS crawlers still receive full
  // semantic links inside `<noscript>`.
  return next.replace(
    /(<div id="root">[\s\S]*?)(<\/div>\s*<script)/,
    (_match, open: string, close: string) => `${open}\n      <noscript>${ssrSummary}</noscript>\n    ${close}`,
  );
}

function renderAlternatesXml(
  cleanOrigin: string,
  locales: readonly HtmlCommunityLocale[],
  pathFor: (locale: HtmlCommunityLocale) => string,
): string {
  const lines = locales.map((locale) => {
    const href = `${cleanOrigin}${pathFor(locale)}`;
    return `    <xhtml:link rel="alternate" hreflang="${escapeXml(locale)}" href="${escapeXml(href)}" />`;
  });
  lines.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(`${cleanOrigin}${pathFor('en')}`)}" />`);
  return lines.join('\n');
}

export function renderHtmlCommunitySitemapXml(origin: string, items: readonly HtmlCommunityItem[]): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const nowIso = new Date().toISOString();
  const urls: string[] = [];

  const hubAlternates = renderAlternatesXml(cleanOrigin, HTML_COMMUNITY_LOCALES, (l) => localizedHtmlCommunityPath(l, null));
  for (const locale of HTML_COMMUNITY_LOCALES) {
    urls.push(
      `  <url>\n    <loc>${escapeXml(`${cleanOrigin}${localizedHtmlCommunityPath(locale, null)}`)}</loc>\n    <lastmod>${nowIso}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>${HUB_SITEMAP_PRIORITY[locale] ?? '0.9'}</priority>\n${hubAlternates}\n  </url>`,
    );
  }

  for (const category of HTML_COMMUNITY_CATEGORIES) {
    const catAlternates = renderAlternatesXml(cleanOrigin, HTML_COMMUNITY_LOCALES, (l) => localizedHtmlCategoryPath(l, category));
    for (const locale of HTML_COMMUNITY_LOCALES) {
      urls.push(
        `  <url>\n    <loc>${escapeXml(`${cleanOrigin}${localizedHtmlCategoryPath(locale, category)}`)}</loc>\n    <lastmod>${nowIso}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.8</priority>\n${catAlternates}\n  </url>`,
      );
    }
  }

  const tagCounts = new Map<string, number>();
  const seen = new Set<string>();
  for (const item of items) {
    if (!item?.id || seen.has(item.id) || !isVisibleInPublicHtmlCommunity(item)) continue;
    seen.add(item.id);
    for (const rawTag of item.tags ?? []) {
      const clean = rawTag.trim().toLowerCase();
      if (clean && /^[a-z0-9][a-z0-9-]{1,31}$/.test(clean)) {
        tagCounts.set(clean, (tagCounts.get(clean) ?? 0) + 1);
      }
    }
    const lastmod = new Date(item.updatedAt || item.publishedAt || item.createdAt || Date.now()).toISOString();
    const indexableLocales = getItemIndexableLocales(item);
    const itemSlug = item.slug || item.id;
    const itemAlternates = renderAlternatesXml(cleanOrigin, indexableLocales, (l) => localizedHtmlCommunityPath(l, itemSlug));
    const priority = item.moderationStatus === 'featured' ? '0.8' : '0.6';
    for (const locale of indexableLocales) {
      urls.push(
        `  <url>\n    <loc>${escapeXml(`${cleanOrigin}${localizedHtmlCommunityPath(locale, itemSlug)}`)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${priority}</priority>\n${itemAlternates}\n  </url>`,
      );
    }
  }

  // Emit high-frequency tag hub pages (>= 3 public items, top 40 tags) for long-tail SEO capture
  const topTags = [...tagCounts.entries()]
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 40)
    .map(([tag]) => tag);
  for (const tag of topTags) {
    const tagAlternates = renderAlternatesXml(cleanOrigin, HTML_COMMUNITY_LOCALES, (l) => localizedHtmlTagPath(l, tag));
    for (const locale of HTML_COMMUNITY_LOCALES) {
      urls.push(
        `  <url>\n    <loc>${escapeXml(`${cleanOrigin}${localizedHtmlTagPath(locale, tag)}`)}</loc>\n    <lastmod>${nowIso}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n${tagAlternates}\n  </url>`,
      );
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}
