/**
 * The legacy workbench runs in its own document in shell mode. Standalone
 * never installs this runtime. Keep this boundary independent of Next and
 * of the daemon's authentication/authorization model.
 */
import type { CompanionCommand, CompanionEvent, designAttachments } from './design-companion';
import type { SessionAccount, JsonObject } from '@opendesignai/contracts';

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
  onSendToSuperAgent?(attachments: ReturnType<typeof designAttachments>): boolean | void;
  onRequestHostSidebarCollapse?(collapsed: boolean): void;
  /** Only supply trusted blobs safe to open in a new tab, or PNG screenshots. */
  resolvePreviewUrl?(url: string): string | undefined;
  registerFullscreenToggle?(toggle: (() => void) | null): void;
  onToggleFullscreen?(fullscreen: boolean): void;
  onCompanionEvent?(event: CompanionEvent): boolean;
  subscribeCompanionCommand?(listener: (command: CompanionCommand) => void): () => void;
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
    read(area: 'local' | 'session'): Promise<string | null>;
    write(area: 'local' | 'session', value: string): Promise<void>;
  };
}

export interface WorkbenchFrameElement extends HTMLIFrameElement {
  connectWorkbench?: (child: Window) => WorkbenchHost;
}

let runtime: WorkbenchHost | undefined;

export function installWorkbenchHost(host: WorkbenchHost): void {
  runtime = host;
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
