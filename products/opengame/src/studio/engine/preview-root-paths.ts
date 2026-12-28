import { isNonRelativeUrl } from '@hyperframes/core/compiler';

export function isRelativeUrl(url: string): boolean {
  const trimmed = url.trim();
  return Boolean(trimmed) && !isNonRelativeUrl(trimmed) && !trimmed.startsWith('/');
}

/** Resolve authored root paths against the project without rebasing the generated public API URLs. */
export function withRootPathsRelative(html: string, baseHref: string, apiPrefix: string): string {
  const normalizedBase = baseHref.endsWith('/') ? baseHref : `${baseHref}/`;
  return html.replace(
    /\b(src|href|poster|data-composition-src)\s*=\s*(["'])\/(?!\/|api\/|__hyperframes|motion-api\/|design-api\/)([^"']*)\2/gi,
    (full, attr: string, quote: string, rest: string) =>
      apiPrefix && `/${rest}`.startsWith(`${apiPrefix}/api/`) ? full : `${attr}=${quote}${normalizedBase}${rest}${quote}`,
  );
}
