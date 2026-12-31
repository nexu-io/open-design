import { readPublicBase } from '../../../../shared/public-base';
/**
 * The legacy workbench runs in its own document in shell mode. Standalone
 * never installs this runtime. Keep this boundary independent of Next and
 * of the daemon's authentication/authorization model.
 */
import type { CompanionEvent, designAttachments } from './design-companion';
import type { SessionAccount, JsonObject } from '../shims/contracts';

export interface WorkbenchSnapshot {
  href: string;
  theme: 'light' | 'dark';
  locale: string;
  locales: string[];
  account: SessionAccount;
  tokens: Record<string, string>;
}

export interface WorkbenchHost {
  readonly embedded?: boolean;
  /** Optional direct integration for a locally mounted workspace. */
  readonly theme?: 'dark' | 'light';
  onSendToSuperAgent?(attachments: ReturnType<typeof designAttachments>, sendImmediately?: boolean): boolean | void;
  onRequestHostSidebarCollapse?(collapsed: boolean): void;
  /** Only supply trusted blobs safe to open in a new tab, or PNG screenshots. */
  resolvePreviewUrl?(url: string): string | undefined;
  registerFullscreenToggle?(toggle: (() => void) | null): void;
  onToggleFullscreen?(fullscreen: boolean): void;
  onCompanionEvent?(event: CompanionEvent): boolean;
  apiPrefix: string;
  assetPrefix: string;
  snapshot(): WorkbenchSnapshot;
  subscribe(listener: (snapshot: WorkbenchSnapshot) => void): () => void;
  navigate(path: string, replace?: boolean): Promise<boolean>;
  back(fallback: string): Promise<boolean>;
  setLeaveGuard(guard: (() => Promise<boolean>) | null): void;
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  track(event: string, properties: JsonObject): void;
  setLocale(locale: string): void;
  openSettings(): void;
  signIn(): void;
  storage: {
    migrationDaemonOrigin?(): string | null;
    read(area: 'local' | 'session'): Promise<string | null>;
    write(area: 'local' | 'session', value: string): Promise<void>;
  };
}

export interface WorkbenchFrameElement extends HTMLIFrameElement {
  connectWorkbench?: (child: Window) => WorkbenchHost;
}

type MountedHostEntry = { host: WorkbenchHost };

export interface WorkbenchHostRetention {
  update(next: WorkbenchHost): void;
  release(): void;
}

let runtime: WorkbenchHost | undefined;
const mountedHosts: MountedHostEntry[] = [];

export function installWorkbenchHost(host: WorkbenchHost | undefined): void {
  runtime = host;
  if (host === undefined) {
    mountedHosts.length = 0;
  }
}

/**
 * Bind a mounted host bridge to the active runtime using a mount-scoped token.
 * Updating the host in place preserves overlapping stack order; releasing on unmount
 * restores the previously mounted host or clears the singleton when none remain.
 */
export function retainWorkbenchHost(host: WorkbenchHost): WorkbenchHostRetention {
  const entry: MountedHostEntry = { host };
  mountedHosts.push(entry);
  runtime = host;
  let released = false;
  return {
    update(next: WorkbenchHost) {
      if (released) return;
      const previous = entry.host;
      entry.host = next;
      if (mountedHosts[mountedHosts.length - 1] === entry || runtime === previous) {
        runtime = next;
      }
    },
    release() {
      if (released) return;
      released = true;
      const idx = mountedHosts.indexOf(entry);
      if (idx !== -1) {
        mountedHosts.splice(idx, 1);
      }
      if (runtime === entry.host) {
        runtime = mountedHosts[mountedHosts.length - 1]?.host;
      }
    },
  };
}

export function workbenchHost(): WorkbenchHost | undefined {
  return runtime;
}

export function isCompanion(host: WorkbenchHost | undefined) {
  return host ? !!host.embedded : new URLSearchParams(location.search).get('embedded') === '1';
}

export function workbenchPathname(): string {
  return runtime ? new URL(runtime.snapshot().href, 'https://workbench.invalid').pathname : window.location.pathname;
}

const DAEMON_RESOURCE = /^\/(?:api|artifacts|frames)(?:\/|$)/;

/** Convert a daemon URL exactly once; never rewrite a foreign origin. */
export function hostedResourceUrl(path: string): string {
  if (!runtime || !path.startsWith('/') || path.startsWith('//')) return path;
  if (path === runtime.apiPrefix || path.startsWith(runtime.apiPrefix + '/')) return path;
  return DAEMON_RESOURCE.test(path) ? runtime.apiPrefix + path : path;
}

export function legacyResourcePath(path: string): string {
  return runtime && path.startsWith(runtime.apiPrefix + '/')
    ? path.slice(runtime.apiPrefix.length)
    : path;
}

export function hostedAssetUrl(path: string): string {
  return runtime ? runtime.assetPrefix + path.replace(/^\//, '') : path;
}

export function hostedPreviewUrl(url: string): string {
  const preview = runtime?.resolvePreviewUrl?.(url);
  return preview && /^(?:blob:|data:image\/png;base64,)/i.test(preview) ? preview : url;
}

// Catalog and session requests can run before the workbench is mounted.
export function designApiPrefix(): string {
  return workbenchHost()?.apiPrefix ?? readPublicBase()?.apiPrefix ?? '';
}
