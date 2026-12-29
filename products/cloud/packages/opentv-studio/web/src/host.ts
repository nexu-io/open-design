import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { storageGroups, type StorageAction, type StorageGroup } from '../../../../packages/opentv-shared/storage-contract.ts';
import { isAutomatedUserAgent } from '../../../../packages/opentv-shared/tracking-guards.ts';
import { parseUpdateReady } from './components/updates/updateReadyState.ts';
import { parseUpdateStatus } from '../../../../packages/opentv-shared/update-status.ts';
import type {
  CapabilityId, HostInvokeResult, UniversalHostBridge,
} from '@opendesignai/contracts';
import { parseUiLocale, type UiLocale } from '../../../../packages/opentv-shared/ui-preferences.ts';
import type { ShellSdk } from '@opendesignai/shell-sdk';

export type ClientPlatform = 'darwin' | 'win32' | 'linux';
type Theme = 'dark' | 'light';
type ThemeSource = Theme | 'system';
type SelectFolder = () => Promise<string | null>;
type OpenResult = { ok: boolean; error?: string };

export interface NativePermissionSnapshot {
  supported: boolean;
  accessibility: boolean;
  screenCapture: boolean;
  microphone: boolean;
  appPath: string | null;
}

export interface NativeCursorOverlayPayload {
  action: 'move' | 'click' | 'guide' | 'hide';
  space?: 'viewport' | 'screen';
  x?: number;
  y?: number;
  label?: string;
  mode?: 'drive' | 'guide' | 'dry-run';
  rect?: { x: number; y: number; width: number; height: number };
  autoHideMs?: number;
}

interface Preload {
  startupLocale?: string;
  resumeLocale?: boolean;
  platform?: ClientPlatform;
  insetLeft?: number;
  canvasDrafts?: import('../../../../packages/opentv-shared/canvas-drafts.ts').DesktopDrafts;
  pageZoom?: () => number;
  storage?: StorageAction;
  selectFolder?: SelectFolder;
  saveMedia?: (source: string, title: string) => Promise<string | null | false>;
  getAppInfo?: () => Promise<unknown>;
  getTrackingContext?: () => Promise<unknown>;
  openLogsDir?: () => Promise<void>;
  exportDiagnostics?: (client?: unknown) => Promise<void>;
  rendererError?: (reason: unknown, fault: unknown) => Promise<void>;
  checkForUpdates?: () => Promise<void>;
  subscribeUpdateChecking?: (callback: (checking: boolean) => void) => () => void;
  subscribeUpdateStatus?: (callback: (state: unknown) => void) => () => void;
  subscribeUpdateReady?: (callback: (state: unknown) => void) => () => void;
  updateReadyAction?: (action: UpdateReadyAction, version: string, source?: 'banner' | 'settings') => Promise<void>;
  switchApiEnvironment?: (environment: 'test' | 'prod') => Promise<void>;
  windowMinimize?: () => Promise<void>;
  windowToggleMaximize?: () => Promise<void>;
  windowClose?: () => Promise<void>;
  setLocale?: (locale: UiLocale) => Promise<void>;
  setTheme?: (theme: Theme, themeSource?: ThemeSource) => Promise<void>;
  openExternal?: (url: string) => Promise<OpenResult>;
  subscribeMenuActions?: (callback: (action: string) => void) => () => void;
  getNativePermissions?: () => Promise<NativePermissionSnapshot>;
  openPermissionGuide?: (pane: 'accessibility' | 'screen', locale?: string) => Promise<NativePermissionSnapshot>;
  closePermissionGuide?: () => Promise<void>;
  // Resolves false when the user cancels the restart.
  relaunchApp?: () => Promise<boolean | void>;
  captureWindow?: () => Promise<string | null>;
  updateCursorOverlay?: (payload: NativeCursorOverlayPayload) => Promise<void>;
}

interface HostWindow {
  __OPENTV_DESKTOP__?: Preload;
  opentvDesktop?: { selectFolder?: SelectFolder };
  navigator?: Pick<Navigator, 'platform' | 'userAgent'>;
}

export function desktopCanvasDrafts() {
  return typeof window !== 'undefined' ? (window as HostWindow).__OPENTV_DESKTOP__?.canvasDrafts : undefined;
}

export function isAutomatedBrowserAgent(): boolean {
  if (typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__) return false;
  return typeof navigator !== 'undefined' && isAutomatedUserAgent(navigator.userAgent);
}

// Local extensions. The platform's chrome@1 does not define desktop IPC methods.
export const mediaSave = 'opentv.mediaSave@1';
export const folder = 'opentv.folder@1';
export const external = 'opentv.external@1';
export const nativeLocale = 'opentv.locale@1';
export const nativeTheme = 'opentv.theme@1';
export const menu = 'opentv.menu@1';
export const nativeCanvasFlush = 'opentv.nativeCanvasFlush@1';
export const projectShortcuts = 'opentv.projectShortcuts@1';
export const apiEnvironment = 'opentv.apiEnvironment@1';
export const diagnostics = 'opentv.diagnostics@1';
export const appUpdates = 'opentv.updates@1';
export const storage = 'opentv.storage@1';
export const trackingContext = 'opentv.trackingContext@1';
export const appInfo = 'opentv.appInfo@1';
export const windowControls = 'opentv.window@1';
export const titleBar = 'opentv.titleBar@1';
export const nativePermissions = 'opentv.nativePermissions@1';

export type UpdateReadyAction = 'shown' | 'later' | 'restart';
export { parseUpdateReady, type UpdateReadyState } from './components/updates/updateReadyState.ts';

export interface ProductHost extends UniversalHostBridge {
  available: ShellSdk['available'];
  platform: ClientPlatform;
  surface: 'web' | 'desktop';
  startupLocale?: UiLocale;
  resumeLocale?: boolean;
  insets?: { paddingLeft?: number; paddingRight?: number; minHeight?: number };
}

function clientPlatform(nav?: HostWindow['navigator']): ClientPlatform {
  const raw = `${nav?.platform ?? ''} ${nav?.userAgent ?? ''}`.toLowerCase();
  if (raw.includes('mac')) return 'darwin';
  if (raw.includes('win')) return 'win32';
  return 'linux';
}

const noop = () => {};
type Handler = (params: Record<string, unknown>) => Promise<HostInvokeResult> | HostInvokeResult;
interface Provider {
  id: CapabilityId;
  methods: Record<string, Handler>;
  events?: string[];
}
const invalid = { ok: false, error: { code: 'INVALID_PARAMS', message: 'Invalid host parameters' } } as const;
const hostOk = (data: unknown): HostInvokeResult => ({ ok: true, data });

export function createStandaloneHost(win?: HostWindow): ProductHost {
  const desktop = win?.__OPENTV_DESKTOP__;
  const select = desktop?.selectFolder ?? win?.opentvDesktop?.selectFolder;
  const platform = desktop?.platform ?? clientPlatform(win?.navigator);
  const getInsets = () => {
    if (!desktop) return;
    const zoom = desktop.pageZoom?.() || 1;
    const win = desktop.platform === 'win32';
    const controls = desktop.pageZoom && (win || desktop.platform === 'darwin')
      ? { minHeight: Math.ceil((win ? 40 : 36) / zoom) } : {};
    return win
      ? { ...controls, paddingRight: Math.ceil(138 / zoom) }
      : { ...controls, paddingLeft: Math.ceil((desktop.insetLeft ?? 76) / zoom) };
  };

  const providers: Provider[] = [];
  // Electron calls flushCanvasSaves before showing its native discard dialog.
  if (desktop) providers.push({ id: nativeCanvasFlush, methods: {} });
  // These shells delegate Ctrl+N/O to the renderer so it can check focus and overlays.
  if (desktop?.platform === 'win32' || desktop?.platform === 'linux') {
    providers.push({ id: projectShortcuts, methods: {} });
  }
  const { getAppInfo, setLocale, setTheme, openExternal, subscribeMenuActions } = desktop ?? {};
  if (typeof select === 'function') providers.push({ id: folder, methods: { selectFolder: async () => hostOk(await select()) } });
  const saveMedia = desktop?.saveMedia;
  if (saveMedia) providers.push({
    id: mediaSave,
    methods: {
      save: async ({ source, title }) => typeof source === 'string' && typeof title === 'string'
        ? hostOk(await saveMedia(source, title)) : invalid,
    },
  });
  if (desktop) providers.push({ id: titleBar, methods: { getInsets: () => hostOk(getInsets()) } });
  const switchEnvironment = desktop?.switchApiEnvironment;
  if (switchEnvironment) {
    providers.push({
      id: apiEnvironment,
      methods: {
        async switchApiEnvironment({ environment }) {
          if (environment !== 'prod' && environment !== 'test') return invalid;
          await switchEnvironment(environment);
          return hostOk(null);
        },
      },
    });
  }
  const { exportDiagnostics, rendererError, openLogsDir } = desktop ?? {};
  if (exportDiagnostics && rendererError && openLogsDir) providers.push({
    id: diagnostics,
    methods: {
      openLogs: async () => hostOk(await openLogsDir()),
      export: async ({ client }) => hostOk(await exportDiagnostics(client)),
      error: async ({ reason, fault }) => hostOk(await rendererError(reason, fault)),
    },
  });
  const manageStorage = desktop?.storage;
  if (manageStorage) {
    providers.push({
      id: storage,
      methods: {
        async manage({ command, group }) {
          if (command === 'scan') return hostOk(await manageStorage(command));
          if ((command !== 'clean' && command !== 'reveal') || !storageGroups.includes(group as StorageGroup)) return invalid;
          return hostOk(await manageStorage(command, group as StorageGroup));
        },
      },
    });
  }
  const { checkForUpdates, subscribeUpdateChecking, subscribeUpdateStatus, subscribeUpdateReady, updateReadyAction } = desktop ?? {};
  if (typeof checkForUpdates === 'function') {
    const methods: Record<string, Handler> = { checkForUpdates: async () => hostOk(await checkForUpdates()) };
    if (typeof updateReadyAction === 'function') {
      methods.readyAction = async ({ action, version, source }) => {
        if ((action !== 'shown' && action !== 'later' && action !== 'restart') || typeof version !== 'string' ||
            (source !== undefined && source !== 'banner' && source !== 'settings')) return invalid;
        await updateReadyAction(action, version, source);
        return hostOk(null);
      };
    }
    providers.push({
      id: appUpdates,
      methods,
      events: [
        ...(subscribeUpdateStatus ? ['status'] : []),
        ...(subscribeUpdateChecking ? ['checking'] : []),
        ...(subscribeUpdateReady && updateReadyAction ? ['ready'] : []),
      ],
    });
  }
  const getTrackingContext = desktop?.getTrackingContext;
  if (typeof getTrackingContext === 'function') providers.push({
    id: trackingContext, methods: { get: async () => hostOk(await getTrackingContext()) },
  });
  if (typeof getAppInfo === 'function') providers.push({ id: appInfo, methods: { getAppInfo: async () => hostOk(await getAppInfo()) } });
  if (typeof setLocale === 'function') {
    providers.push({
      id: nativeLocale,
      methods: {
        async setLocale({ locale }) {
          const preference = parseUiLocale(locale);
          if (!preference || preference !== locale) return invalid;
          await setLocale(preference);
          return hostOk(null);
        },
      },
    });
  }
  if (typeof setTheme === 'function') {
    providers.push({
      id: nativeTheme,
      methods: {
        async setTheme({ theme, source }) {
          if (theme !== 'dark' && theme !== 'light') return invalid;
          if (source !== undefined && source !== 'dark' && source !== 'light' && source !== 'system') {
            return invalid;
          }
          if (source !== undefined) {
            await setTheme(theme, source);
          } else {
            await setTheme(theme);
          }
          return hostOk(null);
        },
      },
    });
  }
  if (typeof openExternal === 'function') {
    providers.push({
      id: external,
      methods: { openExternal: async ({ url }) => typeof url === 'string' ? hostOk(await openExternal(url)) : invalid },
    });
  }
  const controls: Record<string, Handler> = {};
  for (const method of ['windowMinimize', 'windowToggleMaximize', 'windowClose'] as const) {
    const run = desktop?.[method];
    if (typeof run !== 'function') continue;
    controls[method] = async () => {
      await run();
      return hostOk(null);
    };
  }
  if (Object.keys(controls).length) providers.push({ id: windowControls, methods: controls });
  const { getNativePermissions, openPermissionGuide, closePermissionGuide, relaunchApp, captureWindow, updateCursorOverlay } = desktop ?? {};
  if (typeof getNativePermissions === 'function') {
    const permMethods: Record<string, Handler> = {
      getStatus: async () => hostOk(await getNativePermissions()),
    };
    if (typeof openPermissionGuide === 'function') {
      permMethods.openGuide = async ({ pane, locale }) => {
        const target = pane === 'screen' ? 'screen' : 'accessibility';
        const lang = typeof locale === 'string' ? locale : undefined;
        return hostOk(await openPermissionGuide(target, lang));
      };
    }
    if (typeof closePermissionGuide === 'function') {
      permMethods.closeGuide = async () => {
        await closePermissionGuide();
        return hostOk(null);
      };
    }
    if (typeof relaunchApp === 'function') {
      permMethods.relaunch = async () => hostOk(await relaunchApp() === true);
    }
    if (typeof captureWindow === 'function') {
      permMethods.captureWindow = async () => hostOk(await captureWindow());
    }
    if (typeof updateCursorOverlay === 'function') {
      permMethods.cursorOverlay = async (params) => {
        await updateCursorOverlay(params as unknown as NativeCursorOverlayPayload);
        return hostOk(null);
      };
    }
    providers.push({ id: nativePermissions, methods: permMethods });
  }
  if (typeof subscribeMenuActions === 'function') providers.push({ id: menu, methods: {}, events: ['action'] });

  return {
    startupLocale: parseUiLocale(desktop?.startupLocale),
    resumeLocale: desktop?.resumeLocale,
    platform, get insets() { return getInsets(); }, surface: desktop ? 'desktop' : 'web',
    info: async () => ({
      // A legacy folder picker alone does not establish a desktop surface.
      hostKind: desktop ? 'electron' : 'web',
      // The standalone preload has no platform shell version.
      shellVersion: '0.0.0', specVersion: '1', product: 'opentv',
    }),
    capabilities: async () => providers.map(({ id, methods, events }) => ({
      name: id.split('@')[0], version: '1.0.0', status: 'available',
      methods: Object.keys(methods), events: events?.slice() ?? [],
    })),
    available: id => providers.some(provider => provider.id === id),
    async invoke<T>(id: string, method: string, params: Record<string, unknown> = {}): Promise<HostInvokeResult<T>> {
      const provider = providers.find(provider => provider.id === id);
      if (!provider || !Object.hasOwn(provider.methods, method)) {
        return { ok: false, error: { code: 'UNSUPPORTED', message: 'Unavailable host method' } };
      }
      if (!params || typeof params !== 'object' || Array.isArray(params)) return invalid;
      try {
        return await provider.methods[method](params) as HostInvokeResult<T>;
      } catch {
        return { ok: false, error: { code: 'EXEC_FAILED', message: 'Native call failed' } };
      }
    },
    subscribe(id, event, callback) {
      try {
        if (id === appUpdates && event === 'status' && checkForUpdates) return subscribeUpdateStatus?.(value => callback(parseUpdateStatus(value))) ?? noop;
        if (id === appUpdates && event === 'checking' && checkForUpdates) return subscribeUpdateChecking?.(callback) ?? noop;
        if (id === appUpdates && event === 'ready' && checkForUpdates && updateReadyAction) {
          return subscribeUpdateReady?.(state => callback(parseUpdateReady(state))) ?? noop;
        }
        if (id === menu && event === 'action') return subscribeMenuActions?.(callback) ?? noop;
        return noop;
      } catch {
        return noop;
      }
    },
  };
}

declare const __OPENTV_MOUNTED__: boolean;

// Never probe a shell's preload when an explicit product host is present.
let current: ProductHost | undefined;

export function getHost(): ProductHost {
  if (!current) {
    if (typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__) {
      throw new Error(`${BRAND.displayName} host is not bound`);
    }
    try {
      current = createStandaloneHost(typeof window === 'undefined' ? undefined : window as HostWindow);
    } catch {
      current = createStandaloneHost();
    }
  }
  return current;
}

export function bindHost(host: ProductHost) {
  current = host;
  return () => {
    if (current === host) current = undefined;
  };
}

// The shell supplies a bridge, never a standalone preload. Forward methods
// with their receiver intact, including bridges implemented as class instances.
export function bindShellHost(sdk: ShellSdk) {
  const { bridge } = sdk;
  return bindHost({
    surface: 'web',
    platform: clientPlatform(window.navigator),
    available: id => sdk.available(id),
    info: () => bridge.info(),
    capabilities: () => bridge.capabilities(),
    invoke: (...args) => bridge.invoke(...args),
    subscribe: (...args) => bridge.subscribe(...args),
  });
}

// Remember the page before asking: an approved relaunch can exit before the reply arrives.
// A cancelled restart must not leave the marker for an unrelated later launch.
let relaunching = 0;
export async function relaunchAndReturn(host: Pick<ProductHost, 'invoke'>, storage: () => Pick<Storage, 'setItem' | 'removeItem'>, target: string) {
  const remember = (value?: string) => {
    try {
      if (value) storage().setItem('otv_relaunch_return', value);
      else storage().removeItem('otv_relaunch_return');
    } catch {
      // fail-open: storage can be unavailable; the relaunch itself still works.
    }
  };
  remember(target);
  relaunching++;
  const result = await host.invoke<boolean>(nativePermissions, 'relaunch').finally(() => relaunching--);
  // A repeated click is refused while the first request is still saving the canvas.
  if ((!result.ok || result.data !== true) && !relaunching) remember();
}
