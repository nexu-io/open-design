import { faultSummary } from '../../../../../packages/opentv-shared/desktop-fault.ts';
import { isCloud } from '../api/cloud.ts';
import { diagnostics, getHost } from '../host.ts';
import { captureCloudException, normalizeRouteTag } from '../observability/cloudSentry.ts';

export type ClientDiagnosticErrorKind =
  | 'route_boundary'
  | 'window_error'
  | 'unhandled_rejection'
  | 'api_error';

export interface ClientDiagnosticErrorEntry {
  ts: string;
  kind: ClientDiagnosticErrorKind;
  routeTemplate?: string;
  errorName?: string;
  status?: number;
  code?: string;
  chunkFailed?: boolean;
}

export interface ClientDiagnosticsPayload {
  routeTemplate?: string;
  locale?: string;
  theme?: string;
  online?: boolean;
  viewport?: { width: number; height: number; dpr?: number };
  errors: ClientDiagnosticErrorEntry[];
}

// A mounted product always uses the web shell and has no desktop diagnostics IPC.
declare const __OPENTV_MOUNTED__: boolean;
const mounted = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;

const MAX_CLIENT_ERRORS = 50;
const clientErrors: ClientDiagnosticErrorEntry[] = [];
let globalInstalled = false;

export function normalizeClientRoute(pathname?: string): string | undefined {
  const raw = pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '');
  if (!raw || !raw.startsWith('/')) return undefined;
  return normalizeRouteTag(raw);
}

function isChunkLoadError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : '';
  return name === 'ChunkLoadError' || /dynamically imported module|loading chunk|preload/i.test(msg);
}

export function recordClientDiagnosticError(input: {
  kind: ClientDiagnosticErrorKind;
  error?: unknown;
  status?: number;
  code?: unknown;
  routeTemplate?: string;
}): void {
  const routeFault = input.kind === 'route_boundary' ? faultSummary(input.error) : undefined;
  const errorName =
    input.error instanceof Error
      ? input.error.name || 'Error'
      : input.kind === 'api_error'
        ? 'ApiError'
        : 'Error';
  const entry: ClientDiagnosticErrorEntry = {
    ts: new Date().toISOString(),
    kind: input.kind,
    routeTemplate: input.routeTemplate ?? normalizeClientRoute(),
    errorName: routeFault?.name ?? errorName,
    ...(typeof input.status === 'number' && input.status >= 400 && input.status <= 599
      ? { status: input.status }
      : {}),
    ...(typeof input.code === 'string' && /^[a-z][a-z0-9_.-]{1,63}$/i.test(input.code.trim())
      ? { code: input.code.trim() }
      : {}),
    ...(isChunkLoadError(input.error) ? { chunkFailed: true } : {}),
  };
  if (!mounted && input.kind !== 'api_error' && typeof window !== 'undefined') {
    try {
      const host = getHost();
      if (host.surface === 'desktop' && host.available(diagnostics)) {
        void host.invoke(diagnostics, 'error', { reason: input.kind, fault: routeFault ?? faultSummary(input.error) }).catch(() => {});
      }
    } catch { /* The host may still be bootstrapping. */ }
  }
  if (isCloud() && (input.kind !== 'api_error' || (typeof input.status === 'number' && input.status >= 500))) {
    captureCloudException(input.error ?? new Error(entry.code ?? entry.errorName ?? input.kind), {
      kind: input.kind,
      routeTemplate: entry.routeTemplate,
      ...(entry.status !== undefined ? { status: entry.status } : {}),
      ...(entry.code ? { code: entry.code } : {}),
      ...(entry.chunkFailed ? { tags: { chunk_failed: true } } : {}),
    });
  }
  clientErrors.push(entry);
  if (clientErrors.length > MAX_CLIENT_ERRORS) {
    clientErrors.splice(0, clientErrors.length - MAX_CLIENT_ERRORS);
  }
}

export function installGlobalClientDiagnostics(): void {
  if (globalInstalled || typeof window === 'undefined') return;
  globalInstalled = true;
  window.addEventListener('error', (event) => {
    const fallbackError = new Error(event.message || 'Window error');
    if (event.filename) {
      fallbackError.stack = `Error: ${fallbackError.message}\n    at ${event.filename}:${event.lineno || 0}:${event.colno || 0}`;
    }
    recordClientDiagnosticError({ kind: 'window_error', error: event.error ?? fallbackError });
  });
  window.addEventListener('unhandledrejection', (event) => {
    recordClientDiagnosticError({ kind: 'unhandled_rejection', error: event.reason });
  });
}

export function getClientDiagnosticsSnapshot(meta?: {
  locale?: string;
  theme?: string;
}): ClientDiagnosticsPayload {
  const win = typeof window !== 'undefined' ? window : undefined;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  return {
    routeTemplate: normalizeClientRoute(),
    ...(meta?.locale ? { locale: meta.locale } : {}),
    ...(meta?.theme ? { theme: meta.theme } : {}),
    ...(typeof nav?.onLine === 'boolean' ? { online: nav.onLine } : {}),
    ...(win
      ? {
          viewport: {
            width: win.innerWidth,
            height: win.innerHeight,
            dpr: win.devicePixelRatio,
          },
        }
      : {}),
    errors: [...clientErrors],
  };
}
