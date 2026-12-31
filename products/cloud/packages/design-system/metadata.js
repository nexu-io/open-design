import { brand, designSystemAsset } from './index.js';
import localeCatalog from './locale-metadata.json' with { type: 'json' };
import { resolveStudioRouteKey, studioRouteMetadata } from './route-metadata.js';

export { resolveStudioRouteKey, studioRouteMetadata } from './route-metadata.js';

// Product copy only: never derive share metadata from a project, session or local URL.
// Tuple: [ossIntro, cloudIntro, details, ogLocale, ossKeywords, cloudKeywords]
const copy = localeCatalog.locales;

// Shared OpenDesign creative suite Open Graph / Twitter artwork (aligned with od-landing PR #777).
export const socialImage = Object.freeze({
  url: 'https://r.open-design.ai/files/5c295d283b05b17f6e6ae90bd82c71a08673cf5c178151a4f93c9c43cb0bc987',
  width: 2000, height: 1050, type: 'image/jpeg',
  alt: 'OpenDesign — AI Creative Suite',
});

export function pageMetadata(locale = 'en', cloudDiskless = false, pathname = '/') {
  const [ossIntro, cloudIntro, details, ogLocale, ossKeywords, cloudKeywords] = copy[locale] ?? copy.en;
  const routeKey = resolveStudioRouteKey(pathname);
  const routeEntry = routeKey !== '/' ? (studioRouteMetadata[routeKey]?.[locale] ?? studioRouteMetadata[routeKey]?.en) : undefined;

  const description = routeEntry ? routeEntry[1] : (cloudDiskless ? cloudIntro : ossIntro) + details;
  const keywords = routeEntry ? routeEntry[2] : (cloudDiskless ? cloudKeywords : ossKeywords);
  const tagline = cloudDiskless ? cloudIntro : brand.website.tagline;
  const title = routeEntry ? routeEntry[0] : `${brand.website.name} — ${tagline}`;
  const shareTitle = routeEntry ? routeEntry[0] : title;

  return {
    title,
    name: {
      description,
      keywords,
      'application-name': brand.website.name,
      'apple-mobile-web-app-title': brand.website.name,
      robots: 'noindex, nofollow',
      'color-scheme': 'light dark',
      'twitter:card': 'summary_large_image',
      'twitter:title': shareTitle,
      'twitter:description': description,
      'twitter:image': socialImage.url,
      'twitter:image:alt': socialImage.alt,
    },
    property: {
      'og:type': 'website',
      'og:site_name': brand.website.name,
      'og:title': shareTitle,
      'og:description': description,
      'og:locale': ogLocale,
      'og:image': socialImage.url,
      'og:image:secure_url': socialImage.url,
      'og:image:type': socialImage.type,
      'og:image:width': String(socialImage.width),
      'og:image:height': String(socialImage.height),
      'og:image:alt': socialImage.alt,
    },
  };
}

const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const supportedLocales = Object.keys(copy);

export function matchStudioLocale(preferred) {
  for (const value of preferred) {
    if (!value) continue;
    const normalized = value.replaceAll('_', '-').toLowerCase();
    const exact = supportedLocales.find(locale => locale.toLowerCase() === normalized);
    if (exact) return exact;
    const primary = normalized.split('-')[0];
    const match = supportedLocales.find(locale => locale.toLowerCase().split('-')[0] === primary);
    if (match) return match;
  }
  return undefined;
}

/** Replace the product copy and document locale in the built Studio head before it is served by Cloud. */
export function injectCloudPageMetadata(html, locale = 'en', pathname = '/') {
  const resolvedLocale = Object.hasOwn(copy, locale) ? locale : 'en';
  const meta = pageMetadata(resolvedLocale, true, pathname);
  return html
    .replace(/(<html\b[^>]*\blang=")[^"]*"/, `$1${escape(resolvedLocale)}"`)
    .replace(
      /<title>[^<]*<\/title>|(<meta (?:name|property)="(description|keywords|og:title|og:description|og:locale|twitter:title|twitter:description)" content=")[^"]*(")/g,
      (_match, prefix, key, suffix) => {
        if (!prefix) return `<title>${escape(meta.title)}</title>`;
        if (key === 'keywords') return `${prefix}${escape(meta.name.keywords)}${suffix}`;
        if (key === 'og:title' || key === 'twitter:title') return `${prefix}${escape(meta.property['og:title'])}${suffix}`;
        if (key === 'og:locale') return `${prefix}${escape(meta.property['og:locale'])}${suffix}`;
        return `${prefix}${escape(meta.name.description)}${suffix}`;
      },
    );
}

export const faviconLinks = () => [
  `<link rel="icon" type="image/png" sizes="32x32" href="${designSystemAsset('brand/favicon-32.png')}" />`,
  `<link rel="icon" type="image/svg+xml" sizes="any" href="${designSystemAsset(brand.favicon)}?v=2" />`,
  `<link rel="apple-touch-icon" sizes="180x180" href="${designSystemAsset('brand/apple-touch-icon.png')}" />`,
].join('\n');

/** Static HTML and the hydrated UI use the same copy, including no-JS startup/errors. */
export function renderPageMetadata(locale = 'en', surface = 'studio') {
  const meta = pageMetadata(locale);
  if (surface === 'design-system') {
    meta.title = `${brand.website.name} · Design System`;
    meta.name.description = `${brand.website.name} ${localeCatalog.designSystemDescription}`;
    meta.name['twitter:title'] = meta.property['og:title'] = meta.title;
    meta.name['twitter:description'] = meta.property['og:description'] = meta.name.description;
  }
  return [
    `<title>${escape(meta.title)}</title>`,
    ...['name', 'property'].flatMap(attribute => Object.entries(meta[attribute]).map(([key, value]) =>
      `<meta ${attribute}="${key}" content="${escape(value)}" />`)),
    faviconLinks(),
  ].join('\n');
}
