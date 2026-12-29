import { createContext, createElement, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';

export type OpenDesignRoute =
  | { kind: 'home'; view?: 'studio' | 'projects' | 'systems' }
  | { kind: 'project'; projectId: string; fileName: string | null };

export interface NavigateOptions {
  replace?: boolean;
  onCancel?: () => void;
  onCommit?: () => void;
}

type NavigationGuard = () => boolean | Promise<boolean>;

interface RouterBridge {
  route: OpenDesignRoute;
  navigate: (next: OpenDesignRoute, options?: NavigateOptions) => void;
}

const guards = new Set<NavigationGuard>();

type NavigateHandler = (next: OpenDesignRoute, options?: NavigateOptions) => void;
type MountedNavigateEntry = { handler: NavigateHandler | null };
const mountedNavigates: MountedNavigateEntry[] = [];

const RouteContext = createContext<RouterBridge>({
  route: { kind: 'home', view: 'studio' },
  navigate: () => {},
});

export function OpenDesignRouterProvider({
  route,
  onNavigate,
  children,
}: {
  route: OpenDesignRoute;
  onNavigate: NavigateHandler;
  children: ReactNode;
}) {
  const onNavigateRef = useRef<NavigateHandler>(onNavigate);
  onNavigateRef.current = onNavigate;
  const entryRef = useRef<MountedNavigateEntry | null>(null);
  useLayoutEffect(() => {
    const entry: MountedNavigateEntry = { handler: onNavigateRef.current };
    entryRef.current = entry;
    mountedNavigates.push(entry);
    return () => {
      entry.handler = null;
      entryRef.current = null;
      const idx = mountedNavigates.indexOf(entry);
      if (idx !== -1) {
        mountedNavigates.splice(idx, 1);
      }
    };
  }, []);
  useLayoutEffect(() => {
    if (entryRef.current) {
      entryRef.current.handler = onNavigate;
    }
  }, [onNavigate]);
  return createElement(RouteContext.Provider, { value: { route, navigate: onNavigate } }, children);
}

export function useRoute(): OpenDesignRoute {
  return useContext(RouteContext).route;
}

export function registerNavigationGuard(guard: NavigationGuard): () => void {
  guards.add(guard);
  return () => {
    guards.delete(guard);
  };
}

export function navigate(next: OpenDesignRoute, options?: NavigateOptions): void {
  for (const guard of guards) {
    const allowed = guard();
    if (allowed === false) {
      options?.onCancel?.();
      return;
    }
  }
  mountedNavigates[mountedNavigates.length - 1]?.handler?.(next, options);
}
