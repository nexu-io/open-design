import { studioRouterBasename } from './publicBase';
import { mountedGameTarget } from '../../../shared/spa-routes';

export function gameShellEnabled(): boolean {
  return !studioRouterBasename() && typeof document !== 'undefined' &&
    !!document.head?.querySelector('meta[data-game-shell="1"]');
}

type Destination = Pick<URL, 'pathname' | 'search' | 'hash'>;

export function gameShellTarget(destination: Destination): string | null {
  return gameShellEnabled() ? mountedGameTarget(destination)?.href ?? null : null;
}
