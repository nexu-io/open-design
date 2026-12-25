const VERSIONED_API_PATH = /\/v\d+(?:(?:alpha|beta)\d*)?(?:\/|$)/;

/**
 * Resolves a BYOK base URL to the endpoint for `suffix` (e.g. `/chat/completions`).
 *
 * OpenAI- and Anthropic-compatible gateways serve their API under a version
 * segment. A base URL whose path has no version segment (`/v1`, `/v4`,
 * `/v1beta`, ...) gets `/v1`; one that already has a segment anywhere in its
 * path is kept as entered. Query and fragment are preserved.
 *
 * Settings connection tests and BYOK runs must both resolve through this rule,
 * so a base URL that passes the connection test reaches the same endpoint at run
 * time. Pass an empty `suffix` to get the versioned base URL for SDKs that append
 * the route themselves. Throws on an unparsable URL.
 */
export function appendVersionedApiPath(baseUrl: string, suffix = ''): string {
  const url = new URL(baseUrl);
  const pathname = url.pathname.replace(/\/+$/, '');
  url.pathname = VERSIONED_API_PATH.test(pathname)
    ? `${pathname}${suffix}`
    : `${pathname}/v1${suffix}`;
  return url.toString();
}
