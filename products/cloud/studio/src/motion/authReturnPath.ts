import { canonicalizeAuthReturnUrl } from '../../../shared/legacy-redirects';
import { localizedModelHubRedirect, parseLocalizedModelHubPath } from '../../../shared/localized-model-hub';
import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { studioPathname, studioHref } from '../utils/publicBase';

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
