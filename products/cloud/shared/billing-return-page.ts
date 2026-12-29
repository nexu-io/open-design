import { parseLocalizedModelHubPath } from './localized-model-hub.ts';
import { isPricingRedirectPath, isSpaRoutePath } from './spa-routes.ts';

const navigationKeys = ['game', 'id', 'project', 'task', 'chat', 'model', 'template', 'view', 'section', 'tab', 'scene', 'skill', 'mode'];
// Keep the Studio routes within AMR's business-only return contract.
const authSegment = /^(?:auth|api|login|log-in|signin|sign-in|signup|sign-up|logout|log-out|signout|sign-out|oauth2?|oidc|callback|handoff|register|registration|reset-password|forgot-password|verify-email|sso)(?:$|[-_.])/i;
export const BILLING_RETURN_MARKER = 'billingReturn';

export function billingReturnPage(path: string | undefined): string | undefined {
  if (!path) return;
  const [withoutFragment] = path.split('#', 1);
  const [encodedPath] = withoutFragment.split('?', 1);
  let rawPath: string;
  try {
    // Studio encodes route IDs (for example `/models/fal%3Afal-ai%2Fsuno`). AMR rejects encoded
    // separators, so validate and forward the decoded form that the Studio router also serves.
    rawPath = encodedPath.split('/').map(decodeURIComponent).join('/');
  } catch {
    return;
  }
  if (!/^\/(?:[A-Za-z0-9_.:-]+\/)*[A-Za-z0-9_.:-]*$/.test(rawPath) ||
    rawPath.split('/').some(part => part === '.' || part === '..' || authSegment.test(part)) ||
    !isSpaRoutePath(rawPath) || isPricingRedirectPath(rawPath) || /^\/(?:404|plugins)(?:\/|$)/.test(rawPath)) return;

  const localized = parseLocalizedModelHubPath(rawPath);
  const pathname = localized ? `/models/hub/${localized.slug}` : rawPath;
  const query = new URLSearchParams(withoutFragment.slice(encodedPath.length));
  const safe = new URLSearchParams();
  for (const key of navigationKeys) {
    const values = query.getAll(key);
    // AMR rejects scheme-like (`x:`) and `//` values; excluding `:` and `/` keeps every allowed value valid there.
    if (values.length !== 1 || !/^[A-Za-z0-9_.-]+$/.test(values[0]) || /^\.\.?$/.test(values[0]) || authSegment.test(values[0])) continue;
    safe.set(key, values[0]);
  }
  const result = pathname + (safe.size ? '?' + safe : '');
  return result.length <= 512 ? result : undefined;
}

export function billingReturnUrl(publicOrigin: string, hint: string | undefined): string | undefined {
  if (!hint) return;
  const origin = new URL(publicOrigin);
  if (origin.protocol !== 'https:') return;
  const page = billingReturnPage(hint) ?? '/settings/subscription';
  const url = new URL(page, origin.origin);
  url.searchParams.set(BILLING_RETURN_MARKER, '1');
  if (url.href.length > 512) {
    url.pathname = '/settings/subscription';
    url.search = BILLING_RETURN_MARKER + '=1';
  }
  return url.href.length <= 512 ? url.href : undefined;
}
