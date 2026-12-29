import { htmlCommunityEnabled } from '../../../shared/html-community-feature';

export function htmlCommunityAvailable(): boolean {
  const runtime = globalThis.document?.head?.querySelector('meta[content="cloud-diskless"]');
  if (runtime) return runtime.getAttribute('data-html-community-disabled') !== '1';
  return htmlCommunityEnabled(import.meta.env?.HTML_COMMUNITY_ENABLED);
}
