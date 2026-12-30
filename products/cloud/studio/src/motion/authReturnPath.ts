import { canonicalizeAuthReturnUrl } from '../../../shared/legacy-redirects';
import { localizedModelHubRedirect, parseLocalizedModelHubPath } from '../../../shared/localized-model-hub';
import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { studioPathname, studioHref } from '../utils/publicBase';

const attribution = /^(?:utm_|od_|(?:ref|shareId|channel|creator_?link|tracking_context|device_id|entry_id|hook_id|gclid|gbraid|wbraid|fbclid|msclkid|ttclid|twclid|returnTo|callbackURL)$)/i;

export function stripLoginAttribution(target: URL) {
  for (const key of new Set(target.searchParams.keys())) {
    if (attribution.test(key)) target.searchParams.delete(key);
  }
  const fragment = new URLSearchParams(target.hash.slice(1).replace(/^.*?\?/, ''));
  for (const key of fragment.keys()) {
    if (attribution.test(key)) target.hash = '';
  }
}

/** Sign-in can drop or rewrite campaign parameters. They never identify the page that owns a draft. */
function withoutAttribution(target: URL) {
  // Sign-in clears a fragment with campaign data. Matching must still keep the project it names.
  const fragment = target.hash.slice(1);
  const split = fragment.indexOf('?');
  const query = new URLSearchParams(fragment.slice(split + 1));
  const keys = [...new Set(query.keys())].filter(key => attribution.test(key));
  keys.forEach(key => query.delete(key));
  stripLoginAttribution(target);
  if (split >= 0 || keys.length) {
    target.hash = [fragment.slice(0, Math.max(split, 0)), query.toString()].filter(Boolean).join('?');
  }
  // Removing a parameter re-encodes the rest. Encode both sides the same way.
  target.search = target.searchParams.toString();
  return target;
}

export function samePageIgnoringAttribution(first: string, second: string) {
  const [a, b] = [first, second].map(path => withoutAttribution(new URL(path, window.location.origin)).href);
  return a === b;
}

/** A sign-in draft belongs to the page that originally requested authentication (including canonical redirect equivalents). */
export function matchesAuthReturnPath(
  returnTo: string,
  options?: { readonly ignoreHash?: boolean },
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const origin = window.location.origin;
    const expected = new URL(returnTo, origin);
    const actual = new URL(studioHref());
    if (expected.origin !== origin) return false;
    for (const url of [expected, actual]) {
      withoutAttribution(url);
      if (/^\/(?:studio\/)?(?:design|agent)\/?$/.test(url.pathname)) url.pathname = studioPathname(url.pathname).replace(/\/$/, '');
    }
    const canonicalOptions = { opentvCloudEnabled: isCloudFeatureEnabled('opentvCloud') };
    const expectedCanonical = canonicalizeAuthReturnUrl(expected, canonicalOptions);
    const actualCanonical = canonicalizeAuthReturnUrl(actual, canonicalOptions);
    const localized = parseLocalizedModelHubPath(actualCanonical.pathname);
    // Old NB3 sign-in returns keep the exact intent after the pathname-only redirect.
    const samePath = expectedCanonical.pathname === actualCanonical.pathname || (localized !== null
      && localizedModelHubRedirect(expectedCanonical.pathname, '', '', localized.locale) === actualCanonical.pathname);
    if (!samePath || expectedCanonical.search !== actualCanonical.search) return false;
    return options?.ignoreHash ? true : expectedCanonical.hash === actualCanonical.hash;
  } catch {
    return false;
  }
}
