import { workspacePageName } from '../../../shared/workspace-page-name';

/** Resolve only the landing pages safe to preload before the shell mounts. */
export function initialLandingPage({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>) {
  const query = new URLSearchParams(search);
  if (query.get('templates') === '1' || query.get('template') || query.get('hostChrome') === '1') return null;
  if (pathname === '/') {
    const page = workspacePageName(query, hash);
    return page === 'explore' || page === 'agent' ? page : null;
  }
  if (query.has('page')) return null;
  if (/^\/explore(?:\/[\w-]+)?\/?$/.test(pathname)) return 'explore';
  if (/^\/agent(?:\/[^/]+)?\/?$/.test(pathname) || /^\/studios\/game\/?$/.test(pathname)) return 'agent';
  return null;
}
