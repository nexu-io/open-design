function hostname(host: string): string {
  return host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}

export function previewGuard(origin: string | undefined) {
  if (!origin) {
    if (process.env.APP_DEPLOYMENT_MODE === 'cloud' || origin === '') {
      throw new Error('PREVIEW_PUBLIC_ORIGIN is required');
    }
    return () => false;
  }
  const url = new URL(origin);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Expected an HTTP(S) origin for PREVIEW_PUBLIC_ORIGIN');
  }
  const previewHost = hostname(url.hostname);
  return (host: string) => hostname(host) === previewHost;
}
