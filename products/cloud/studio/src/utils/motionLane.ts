import { publicUrl, studioRouterBasename } from './publicBase';

/** The cloud shell decides whether this document shares its origin with a Motion mount. */
export function motionLaneEnabled(): boolean {
  return typeof document !== 'undefined' &&
    !!document.head?.querySelector('meta[data-motion-lane="1"]');
}

function mounted(path: string): boolean {
  return path === '/motion' || path.startsWith('/motion/');
}

function entry(url: URL): boolean {
  const page = url.pathname === '/' ? url.searchParams.get('page') : null;
  return mounted(url.pathname) || /^\/studios\/motion\/?$/.test(url.pathname) || page === 'motion' ||
    ((/^\/agent\/?$/.test(url.pathname) || page === 'agent') &&
      url.searchParams.get('mode') === 'motion' && !url.searchParams.get('chat')?.trim());
}

function relative(url: URL): string {
  return url.pathname + url.search + url.hash;
}

function safeReturn(value: string | null, origin: string): string | null {
  if (!value || !/^\/(?!\/)/.test(value) || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
  const url = new URL(value, origin);
  if (url.origin !== origin || url.pathname.startsWith('//') || entry(url)) return null;
  return relative(url);
}

/** Old projects, editor hashes and conversations belong to the original database. */
export function motionLaneTarget(target: URL, current: URL): string | null {
  if (studioRouterBasename() || !motionLaneEnabled() || target.origin !== current.origin || !entry(target)) return null;
  const url = new URL(target);
  if (!mounted(url.pathname)) {
    url.pathname = '/motion';
    url.searchParams.delete('page');
  }
  // Workspace links retain the old editor selection across pages. It belongs only in returnTo.
  if (url.pathname === '/motion' || url.pathname === '/motion/') {
    url.searchParams.delete('project');
    url.searchParams.delete('session');
    if (url.hash.startsWith('#project/')) url.hash = '';
  }
  const source = safeReturn(relative(current), current.origin);
  const back = safeReturn(url.searchParams.get('returnTo'), current.origin);
  url.searchParams.set('returnTo', source ?? back ?? '/explore');
  return relative(url);
}

export function newMotionTarget(): string | null {
  if (!motionLaneEnabled()) return null;
  return motionLaneTarget(new URL('/motion', location.origin), new URL(location.href));
}

const draftGuards = new Set<() => void>();

/** A retained composer can still have unsent input while Account settings is open. */
export function guardLaneDraft() {
  if (!motionLaneEnabled()) return;
  const warn = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = true;
  };
  const remove = () => {
    window.removeEventListener('beforeunload', warn);
    draftGuards.delete(remove);
  };
  window.addEventListener('beforeunload', warn);
  draftGuards.add(remove);
  return remove;
}

// A local logout owns navigation until its bounded upstream requests settle.
// Mounted editors still unmount immediately when their account disappears.
let pendingNavigation = 0;

export async function deferLogoutNavigation<T>(logout: () => Promise<T>): Promise<T> {
  pendingNavigation++;
  try {
    return await logout();
  } finally {
    pendingNavigation--;
  }
}

export function redirectAfterLogout(): void {
  if (pendingNavigation) return;
  for (const remove of draftGuards) remove();
  window.location.replace(publicUrl('/'));
}
