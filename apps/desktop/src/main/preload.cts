const { contextBridge, ipcRenderer } = require('electron');

import type {
  OpenDesignHostBridge,
  OpenDesignHostActionResult,
  OpenDesignHostDeeplinkTarget,
  OpenDesignHostDownloadResult,
  OpenDesignHostDisplayRefresh,
  OpenDesignHostBrowserClearDataOptions,
  OpenDesignHostCaptureOptions,
  OpenDesignHostCaptureResult,
  OpenDesignHostFailure,
  OpenDesignHostProjectImportResult,
  OpenDesignHostProjectImportInit,
  OpenDesignHostProjectReplaceWorkingDirResult,
  OpenDesignHostPickWorkingDirResult,
  OpenDesignHostPreviewNavigationFailure,
  OpenDesignHostPreviewNavigationFailureListener,
  OpenDesignHostUpdaterActionOptions,
  OpenDesignHostUpdaterMenuLabels,
  OpenDesignHostUpdaterOpenDialogListener,
  OpenDesignHostUpdaterOpenDialogRequest,
  OpenDesignHostUpdaterStatusListener,
  OpenDesignHostUpdaterStatusSnapshot,
} from '@open-design/host';

const OPEN_DESIGN_HOST_GLOBAL: typeof import('@open-design/host').OPEN_DESIGN_HOST_GLOBAL = '__od__';
const OPEN_DESIGN_HOST_VERSION: typeof import('@open-design/host').OPEN_DESIGN_HOST_VERSION = 2;
const UPDATER_STATUS_EVENT = 'od:update:status-changed';
const UPDATER_OPEN_DIALOG_EVENT = 'od:update:open-dialog';
const APP_CONFIG_CHANGED_IPC_CHANNEL = 'od:app-config-changed';
const APP_CONFIG_CHANGED_EVENT = 'open-design:app-config-changed';
const PREVIEW_NAVIGATION_FAILURE_IPC_CHANNEL = 'od:preview-navigation-failed';
// Same rationale as the two host constants above: keep the preload bundle free
// of the host package runtime, and mirror `OPEN_DESIGN_HOST_DEEPLINK_OPEN_EVENT`.
const DEEPLINK_OPEN_IPC_CHANNEL = 'od:deeplink:navigate';

// Mirror of the argv prefix used by main's `applyOsLocaleSwitch` and
// runtime's `additionalArguments`. Duplicated literal on purpose: the
// preload bundle must not pull in `@open-design/desktop/main` (it
// transitively requires non-electron node modules that the sandboxed
// preload can't load).
const OS_LOCALE_ARG_PREFIX = '--od-os-locale=';

function readOsLocaleFromArgv(): string | undefined {
  for (const arg of process.argv) {
    if (typeof arg === 'string' && arg.startsWith(OS_LOCALE_ARG_PREFIX)) {
      const value = arg.slice(OS_LOCALE_ARG_PREFIX.length);
      if (value.length === 0) return undefined;
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return undefined;
}

type PrintPdfOptions = {
  deck?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

function reasonFromError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failure(reason: string, details?: unknown): OpenDesignHostFailure {
  return {
    ...(details === undefined ? {} : { details }),
    ok: false,
    reason,
  };
}

function actionFailure(reason: string, details?: unknown): OpenDesignHostActionResult {
  return failure(reason, details);
}

function importFailure(reason: string): OpenDesignHostProjectImportResult {
  return failure(reason);
}

function replaceWorkingDirFailure(reason: string): OpenDesignHostProjectReplaceWorkingDirResult {
  return failure(reason);
}

function normalizeProjectReplaceWorkingDirResult(input: unknown): OpenDesignHostProjectReplaceWorkingDirResult {
  if (!isRecord(input)) return failure('desktop working-dir replace returned an invalid response', input);
  if (input.ok !== true) {
    if (input.canceled === true) return { canceled: true, ok: false };
    return failure(
      typeof input.reason === 'string' && input.reason.length > 0 ? input.reason : 'unknown failure',
      input.details,
    );
  }

  const response = input.response;
  if (!isRecord(response)) return failure('daemon working-dir response was not an object', response);
  const baseDir = typeof response.baseDir === 'string' ? response.baseDir : null;
  const entryFile =
    typeof response.entryFile === 'string' ? response.entryFile : null;
  if (baseDir == null) {
    return failure('daemon working-dir response did not include baseDir', response);
  }

  return { baseDir, entryFile, ok: true };
}

function pickWorkingDirFailure(reason: string): OpenDesignHostPickWorkingDirResult {
  return failure(reason);
}

function normalizePickWorkingDirResult(input: unknown): OpenDesignHostPickWorkingDirResult {
  if (!isRecord(input)) return failure('desktop working-dir pick returned an invalid response', input);
  if (input.ok !== true) {
    if (input.canceled === true) return { canceled: true, ok: false };
    return failure(
      typeof input.reason === 'string' && input.reason.length > 0 ? input.reason : 'unknown failure',
      input.details,
    );
  }
  const baseDir = typeof input.baseDir === 'string' ? input.baseDir : null;
  const token = typeof input.token === 'string' ? input.token : null;
  if (baseDir == null || token == null) {
    return failure('desktop working-dir pick did not include baseDir and token', input);
  }
  return { baseDir, ok: true, token };
}

function normalizeProjectImportResult(input: unknown): OpenDesignHostProjectImportResult {
  if (!isRecord(input)) return failure('desktop import returned an invalid response', input);
  if (input.ok !== true) {
    if (input.canceled === true) return { canceled: true, ok: false };
    return failure(
      typeof input.reason === 'string' && input.reason.length > 0 ? input.reason : 'unknown failure',
      input.details,
    );
  }

  const response = input.response;
  if (!isRecord(response)) return failure('daemon import response was not an object', response);
  const project = response.project;
  const rawProjectId = isRecord(project) ? project.id : null;
  const projectId = typeof rawProjectId === 'string' ? rawProjectId : null;
  const conversationId = typeof response.conversationId === 'string' ? response.conversationId : null;
  const entryFile =
    typeof response.entryFile === 'string' || response.entryFile === null
      ? response.entryFile
      : undefined;
  if (projectId == null || conversationId == null || entryFile === undefined) {
    return failure('daemon import response did not include host project identifiers', response);
  }

  return {
    conversationId,
    entryFile,
    ok: true,
    projectId,
  };
}

// PR #974 trust boundary. The renderer no longer receives a raw
// filesystem path from the main process: `pickFolder` was deleted from
// this bridge and replaced with `pickAndImport`, which shows the
// folder picker, mints an HMAC token bound to the chosen path, and
// POSTs `/api/import/folder` from the main process — all atomically.
// The renderer only ever sees the host-owned project identifiers or a
// structured error envelope. A compromised renderer cannot name an
// arbitrary baseDir even indirectly because the picker dialog is the
// single source of paths crossing into the daemon, and it lives in the
// main process.

// Keep this file dependency-free at runtime: in sandbox: true preloads only
// the `electron` module is safe to require. The diagnostics channel name is
// duplicated from main/diagnostics.ts on purpose so the preload bundle does
// not pull in node-only modules transitively.
const DESKTOP_DIAGNOSTICS_IPC_CHANNEL = 'diagnostics:export-to-file';

type DesktopDiagnosticsExportResult =
  | { ok: true; path: string }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; message: string };

const project = {
  pickAndImport: (
    init?: OpenDesignHostProjectImportInit,
  ): Promise<OpenDesignHostProjectImportResult> =>
    ipcRenderer.invoke('dialog:pick-and-import', init ?? null)
      .then(normalizeProjectImportResult)
      .catch((error: unknown) => importFailure(reasonFromError(error))),
  pickAndReplaceWorkingDir: (projectId: string): Promise<OpenDesignHostProjectReplaceWorkingDirResult> =>
    ipcRenderer.invoke('dialog:pick-and-replace-working-dir', { projectId })
      .then(normalizeProjectReplaceWorkingDirResult)
      .catch((error: unknown) => replaceWorkingDirFailure(reasonFromError(error))),
  pickWorkingDir: (): Promise<OpenDesignHostPickWorkingDirResult> =>
    ipcRenderer.invoke('dialog:pick-working-dir')
      .then(normalizePickWorkingDirResult)
      .catch((error: unknown) => pickWorkingDirFailure(reasonFromError(error))),
};

const shell = {
  openExternal: async (url: string): Promise<OpenDesignHostActionResult> => {
    try {
      const opened = await ipcRenderer.invoke('shell:open-external', url);
      return opened === true
        ? { ok: true }
        : actionFailure('external URL was not opened');
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
  // Reveals the named project's working directory in the OS file
  // manager. The renderer passes a project ID; the main process asks
  // the daemon for the canonical resolvedDir and forwards that path
  // (validated) to shell.openPath. For folder-imported projects, the
  // main process additionally requires `metadata.fromTrustedPicker`
  // to be true (set by the HMAC-gated import flow), so renderer code
  // cannot ask the bridge to open arbitrary local paths even
  // indirectly through legacy or future project-creation routes.
  openPath: async (projectId: string): Promise<OpenDesignHostActionResult> => {
    try {
      const result = await ipcRenderer.invoke('shell:open-path', projectId);
      if (typeof result === 'string' && result.length > 0) return actionFailure(result);
      return { ok: true };
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
};

const browser = {
  clearData: async (options?: OpenDesignHostBrowserClearDataOptions): Promise<OpenDesignHostActionResult> => {
    try {
      return await ipcRenderer.invoke('browser:clear-data', options ?? null);
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
};

const capture = {
  page: async (options?: OpenDesignHostCaptureOptions): Promise<OpenDesignHostCaptureResult> => {
    try {
      return await ipcRenderer.invoke('od:capture-page', options ?? null);
    } catch (error) {
      return failure(reasonFromError(error));
    }
  },
};

let latestPreviewNavigationFailure: OpenDesignHostPreviewNavigationFailure | null = null;
const previewNavigationFailureListeners = new Set<OpenDesignHostPreviewNavigationFailureListener>();

ipcRenderer.on(PREVIEW_NAVIGATION_FAILURE_IPC_CHANNEL, (
  _event: unknown,
  failure: OpenDesignHostPreviewNavigationFailure,
): void => {
  if (
    failure == null
    || typeof failure !== 'object'
    || !Number.isSafeInteger(failure.eventId)
    || typeof failure.errorCode !== 'number'
    || !Number.isFinite(failure.occurredAtMs)
    || typeof failure.validatedUrl !== 'string'
    || (failure.frameName !== undefined && typeof failure.frameName !== 'string')
  ) return;
  latestPreviewNavigationFailure = failure;
  for (const listener of previewNavigationFailureListeners) {
    try {
      listener(failure);
    } catch {
      // A renderer listener must not prevent other active viewers from
      // receiving the same host-owned failure signal.
    }
  }
});

const preview = {
  getLatestNavigationFailure: (): OpenDesignHostPreviewNavigationFailure | null =>
    latestPreviewNavigationFailure,
  subscribeNavigationFailure: (
    listener: OpenDesignHostPreviewNavigationFailureListener,
  ): (() => void) => {
    previewNavigationFailureListeners.add(listener);
    return () => {
      previewNavigationFailureListeners.delete(listener);
    };
  },
};

function invokeUpdater(
  action: 'check' | 'clear-cache' | 'download' | 'install' | 'status',
  options?: OpenDesignHostUpdaterActionOptions,
): Promise<OpenDesignHostUpdaterStatusSnapshot> {
  return ipcRenderer.invoke(`od:update:${action}`, options ?? null);
}

const updater = {
  check: (options?: OpenDesignHostUpdaterActionOptions): Promise<OpenDesignHostUpdaterStatusSnapshot> =>
    invokeUpdater('check', options),
  'clear-cache': (options?: OpenDesignHostUpdaterActionOptions): Promise<OpenDesignHostUpdaterStatusSnapshot> =>
    invokeUpdater('clear-cache', options),
  download: (options?: OpenDesignHostUpdaterActionOptions): Promise<OpenDesignHostUpdaterStatusSnapshot> =>
    invokeUpdater('download', options),
  install: (options?: OpenDesignHostUpdaterActionOptions): Promise<OpenDesignHostUpdaterStatusSnapshot> =>
    invokeUpdater('install', options),
  quit: async (options?: OpenDesignHostUpdaterActionOptions): Promise<OpenDesignHostActionResult> => {
    try {
      return await ipcRenderer.invoke('od:update:quit', options ?? null);
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
  setMenuLabels: async (labels: OpenDesignHostUpdaterMenuLabels): Promise<OpenDesignHostActionResult> => {
    try {
      return await ipcRenderer.invoke('od:update:set-menu-labels', labels);
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
  status: (options?: OpenDesignHostUpdaterActionOptions): Promise<OpenDesignHostUpdaterStatusSnapshot> =>
    invokeUpdater('status', options),
  subscribe: (listener: OpenDesignHostUpdaterStatusListener): (() => void) => {
    const handler = (_event: unknown, status: OpenDesignHostUpdaterStatusSnapshot): void => {
      listener(status);
    };
    ipcRenderer.on(UPDATER_STATUS_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(UPDATER_STATUS_EVENT, handler);
    };
  },
  subscribeOpenDialog: (listener: OpenDesignHostUpdaterOpenDialogListener): (() => void) => {
    const handler = (_event: unknown, request: OpenDesignHostUpdaterOpenDialogRequest): void => {
      if (request == null || typeof request !== 'object' || typeof request.source !== 'string') return;
      listener({ source: request.source });
    };
    ipcRenderer.on(UPDATER_OPEN_DIALOG_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(UPDATER_OPEN_DIALOG_EVENT, handler);
    };
  },
};

const osLocale = readOsLocaleFromArgv();

ipcRenderer.on(APP_CONFIG_CHANGED_IPC_CHANNEL, () => {
  window.dispatchEvent(new CustomEvent(APP_CONFIG_CHANGED_EVENT));
});

const inputShutdownListeners = new Set<() => Promise<void>>();
if (process.argv.includes('--od-input-telemetry')) {
  ipcRenderer.on('od:input-telemetry:flush', async (_event: unknown, nonce: unknown) => {
    if (typeof nonce !== 'string') return;
    await Promise.allSettled([...inputShutdownListeners].map(listener => Promise.resolve().then(listener)));
    ipcRenderer.send('od:input-telemetry:flushed', nonce);
  });
}

// Deeplink targets can land before the renderer mounts and subscribes (cold
// start, or a reload racing the OS hand-off). Buffer here instead of dropping,
// and flush the backlog to the first subscriber — the main process only learns
// that the window finished loading, not that React has run its effects.
const deeplinkOpenListeners = new Set<(target: OpenDesignHostDeeplinkTarget) => void>();
const pendingDeeplinkTargets: OpenDesignHostDeeplinkTarget[] = [];

ipcRenderer.on(DEEPLINK_OPEN_IPC_CHANNEL, (_event: unknown, target: unknown) => {
  if (target == null || typeof target !== 'object') return;
  const path = (target as { path?: unknown }).path;
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return;
  const next = { path };
  if (deeplinkOpenListeners.size === 0) {
    pendingDeeplinkTargets.push(next);
    return;
  }
  for (const listener of deeplinkOpenListeners) listener(next);
});

const hostBridge = {
  version: OPEN_DESIGN_HOST_VERSION,
  ...(process.argv.includes('--od-input-telemetry') ? { inputTelemetry: {
    subscribeShutdown: (listener: () => Promise<void>): (() => void) => {
      inputShutdownListeners.add(listener);
      return () => { inputShutdownListeners.delete(listener); };
    },
  } } : {}),
  startup: {
    context: () => ipcRenderer.invoke('od:startup:context'),
    signal: (value: Parameters<NonNullable<OpenDesignHostBridge['startup']>['signal']>[0]) =>
      ipcRenderer.invoke('od:startup:business-ready', value),
  },
  client: {
    type: 'desktop',
    platform: process.platform,
    ...(osLocale !== undefined ? { osLocale } : {}),
  },
  deeplink: {
    subscribeOpen: (listener: (target: OpenDesignHostDeeplinkTarget) => void): (() => void) => {
      deeplinkOpenListeners.add(listener);
      const queued = pendingDeeplinkTargets.splice(0);
      for (const target of queued) listener(target);
      return () => { deeplinkOpenListeners.delete(listener); };
    },
  },
  appearance: {
    subscribeDisplayRefresh: (listener: (refresh: OpenDesignHostDisplayRefresh) => void): (() => void) => {
      const handler = (_event: unknown, refresh: OpenDesignHostDisplayRefresh): void => listener(refresh);
      ipcRenderer.on('od:appearance:display-refreshed', handler);
      return () => { ipcRenderer.removeListener('od:appearance:display-refreshed', handler); };
    },
    // Pin the native window appearance (macOS vibrancy glass material) to the
    // app theme. Fire-and-forget: the main process validates the value.
    setTheme: (theme: 'light' | 'dark' | 'system'): void =>
      ipcRenderer.send('od:appearance:set-theme', theme),
  },
  downloads: {
    subscribe: (listener: (result: OpenDesignHostDownloadResult) => void): (() => void) => {
      const handler = (_event: unknown, result: OpenDesignHostDownloadResult): void => {
        if (result == null || typeof result.url !== "string"
          || !["completed", "cancelled", "interrupted"].includes(result.state)) return;
        listener({ url: result.url, state: result.state });
      };
      ipcRenderer.on("od:download-finished", handler);
      return () => { ipcRenderer.removeListener("od:download-finished", handler); };
    },
  },
  shell,
  browser,
  capture,
  preview,
  project,
  pdf: {
    print: async (html: string, nonce?: string, options?: PrintPdfOptions): Promise<OpenDesignHostActionResult> => {
      try {
        await ipcRenderer.invoke('od:print-pdf', html, nonce, options ?? null);
        return { ok: true };
      } catch (error) {
        return actionFailure(reasonFromError(error));
      }
    },
  },
  pet: {
    setVisible: (visible: boolean): void =>
      ipcRenderer.send('desktop-pet:set-visible', Boolean(visible)),
  },
  window: {
    show: (): void => ipcRenderer.send('od:window:show'),
  },
  updater,
} satisfies OpenDesignHostBridge;

contextBridge.exposeInMainWorld(OPEN_DESIGN_HOST_GLOBAL, hostBridge);

contextBridge.exposeInMainWorld('openDesignDesktop', {
  exportDiagnostics: (): Promise<DesktopDiagnosticsExportResult> =>
    ipcRenderer.invoke(DESKTOP_DIAGNOSTICS_IPC_CHANNEL) as Promise<DesktopDiagnosticsExportResult>,
});
