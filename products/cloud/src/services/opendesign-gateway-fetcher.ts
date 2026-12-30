import { publicProviderFetch, type Fetcher } from '../../gateway/network.ts';

function requestUrlString(input: Parameters<Fetcher>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function collectAllowedHttpOrigins(targets: readonly string[]): ReadonlySet<string> {
  const origins = new Set<string>();
  for (const target of targets) {
    const parsed = URL.parse(target);
    if (parsed?.protocol === 'http:') {
      origins.add(parsed.origin);
    }
  }
  return origins;
}

/**
 * Selects the underlying fetcher per target URL: explicitly configured `http://` internal
 * gateway origins (such as `http://amr-link.nexu.svc.cluster.local`) use `httpFetcher` so
 * they work over cluster-internal HTTP without hitting `publicProviderFetch`'s HTTPS-only +
 * public-IP SSRF guard, while all `https://` URLs and any unconfigured `http://` URLs fail
 * closed through `httpsFetcher`.
 */
export function createTargetAwareGatewayFetcher(
  allowedHttpOrigins: ReadonlySet<string>,
  httpsFetcher: Fetcher = publicProviderFetch,
  httpFetcher: Fetcher = fetch,
): Fetcher {
  return (input, init) => {
    const parsed = URL.parse(requestUrlString(input));
    if (parsed?.protocol === 'http:' && allowedHttpOrigins.has(parsed.origin)) {
      return httpFetcher(input, init);
    }
    return httpsFetcher(input, init);
  };
}

export function resolveOpenDesignGatewayFetchers(options: {
  customFetcher?: Fetcher;
  internalTargets: readonly string[];
  allowHttpTargets: boolean;
  wrapFetcher?: (base: Fetcher, targets: readonly string[]) => Fetcher;
}): { rawFetcher: Fetcher; fetcher: Fetcher } {
  const baseFetcher: Fetcher =
    options.customFetcher ??
    createTargetAwareGatewayFetcher(
      collectAllowedHttpOrigins(options.internalTargets),
      publicProviderFetch,
      fetch,
    );
  const rawFetcher: Fetcher =
    options.customFetcher ??
    (options.allowHttpTargets ? fetch : publicProviderFetch);
  const fetcher = options.wrapFetcher
    ? options.wrapFetcher(baseFetcher, options.internalTargets)
    : baseFetcher;
  return { rawFetcher, fetcher };
}
