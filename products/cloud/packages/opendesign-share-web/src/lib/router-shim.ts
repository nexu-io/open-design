import { useCallback, useEffect, useState } from 'react';

export interface SimpleLocation {
  pathname: string;
  search: string;
  hash: string;
}

const listeners = new Set<() => void>();

function readLocation(): SimpleLocation {
  if (typeof window === 'undefined') {
    return { pathname: '/', search: '', hash: '' };
  }
  return {
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
  };
}

export function useLocation(): SimpleLocation {
  const [loc, setLoc] = useState<SimpleLocation>(readLocation);

  useEffect(() => {
    const update = () => setLoc(readLocation());
    listeners.add(update);
    window.addEventListener('popstate', update);
    return () => {
      listeners.delete(update);
      window.removeEventListener('popstate', update);
    };
  }, []);

  return loc;
}

export function useNavigate() {
  return useCallback((to: string, options?: { replace?: boolean }) => {
    if (options?.replace) {
      window.history.replaceState(null, '', to);
    } else {
      window.history.pushState(null, '', to);
    }
    for (const listener of listeners) listener();
  }, []);
}
