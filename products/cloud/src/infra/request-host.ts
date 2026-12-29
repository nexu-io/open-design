export function resolveIncomingRequestHost(request: Request, trustProxyHops: number): string {
  if (trustProxyHops > 0) {
    const forwardedHost = request.headers.get('x-forwarded-host');
    if (forwardedHost) {
      const first = forwardedHost.split(',')[0]?.trim().toLowerCase();
      if (first) return first;
    }
  }
  const hostHeader = request.headers.get('host')?.trim().toLowerCase();
  if (hostHeader) return hostHeader;
  try {
    return new URL(request.url).host.toLowerCase();
  } catch {
    // fail-open: A malformed URL cannot match either isolated host.
    return '';
  }
}

export function normalizeHostForOrigin(rawHost: string, expectedOrigin: URL): string {
  const lower = rawHost.trim().toLowerCase();
  if (expectedOrigin.protocol === 'https:' && lower.endsWith(':443')) {
    return lower.slice(0, -4);
  }
  if (expectedOrigin.protocol === 'http:' && lower.endsWith(':80')) {
    return lower.slice(0, -3);
  }
  return lower;
}
