/** Normalizes protocol/host casing and trailing slash while preserving case-sensitive path, query, and hash. */
function normalizeUrlForComparison(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const pathname = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : '';
    return `${parsed.origin}${pathname}${parsed.search}${parsed.hash}`;
  } catch {
    // fail-open: partial addresses entered in the browser are not comparable yet.
    return null;
  }
}

export function sameBrowserUrl(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const na = normalizeUrlForComparison(a);
  const nb = normalizeUrlForComparison(b);
  return Boolean(na && nb && na === nb);
}
