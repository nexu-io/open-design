import { BRAND, CURRENT_MAC_HELPER, DISPLAY_NAMES, LEGACY_MAC_HELPERS } from './brand.ts';
import { API_ENV, isProductionHost } from './api-environment.ts';

const ALLOWED_STDIO_COMMAND_BASENAMES = new Set([
  'node',
  'node.exe',
  ...[...DISPLAY_NAMES, CURRENT_MAC_HELPER, ...LEGACY_MAC_HELPERS].map(name => name.toLowerCase()),
  'electron helper',
  BRAND.internal.linuxExecutableName,
  BRAND.internal.winExecutableName.toLowerCase() + '.exe',
  'electron',
  'electron.exe',
]);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function decodeBase64Utf8(input: string): string {
  const binary = atob(input);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function getBaseName(filePath: string): string {
  const normalized = filePath.replaceAll('\\', '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function isAbsoluteManagedLauncherPath(candidate: string): boolean {
  if (!candidate || hasControlChars(candidate)) return false;
  const normalized = candidate.replaceAll('\\', '/');
  const isAbs = normalized.startsWith('/') || /^[a-zA-Z]:\//.test(normalized);
  if (!isAbs) return false;
  const segments = normalized.split('/');
  if (segments.includes('..')) return false;
  return segments[segments.length - 1] === 'run-mcp.mjs';
}

function isAllowedLoopbackMcpUrl(rawUrl: string): boolean {
  if (!rawUrl || hasControlChars(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    if (parsed.pathname !== '/mcp') return false;
    if (parsed.port) {
      const port = Number(parsed.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isSafeOpenTvMcpConfig(
  payload: unknown,
  requireNameField: boolean,
): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const obj = payload as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (requireNameField && obj.name !== 'opentv') return false;

  if (typeof obj.url === 'string') {
    const allowedKeys = new Set(requireNameField ? ['name', 'type', 'url'] : ['type', 'url']);
    if (!keys.every((k) => allowedKeys.has(k))) return false;
    if (obj.type !== undefined && obj.type !== 'http') return false;
    return isAllowedLoopbackMcpUrl(obj.url);
  }

  if (typeof obj.command === 'string') {
    const allowedKeys = new Set(
      requireNameField ? ['name', 'type', 'command', 'args', 'env'] : ['type', 'command', 'args', 'env'],
    );
    if (!keys.every((k) => allowedKeys.has(k))) return false;
    if (obj.type !== undefined && obj.type !== 'stdio') return false;
    if (hasControlChars(obj.command)) return false;
    const base = getBaseName(obj.command).toLowerCase();
    if (!ALLOWED_STDIO_COMMAND_BASENAMES.has(base)) return false;

    if (!Array.isArray(obj.args) || obj.args.length !== 1 || typeof obj.args[0] !== 'string') {
      return false;
    }
    if (!isAbsoluteManagedLauncherPath(obj.args[0])) return false;

    if (obj.env !== undefined) {
      if (!obj.env || typeof obj.env !== 'object' || Array.isArray(obj.env)) return false;
      const envEntries = Object.entries(obj.env as Record<string, unknown>);
      if (
        envEntries.length > 1 ||
        (envEntries.length === 1 &&
          (envEntries[0]![0] !== 'ELECTRON_RUN_AS_NODE' || envEntries[0]![1] !== '1'))
      ) {
        return false;
      }
    }
    return true;
  }

  return false;
}

export function buildCursorMcpDeeplink(
  serverName: string,
  config: Record<string, unknown>,
): string {
  const encodedConfig = encodeBase64Utf8(JSON.stringify(config));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(serverName)}&config=${encodeURIComponent(encodedConfig)}`;
}

export function buildVsCodeMcpDeeplink(config: Record<string, unknown>): string {
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify(config))}`;
}

export function isAllowedWebExternalUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > 8192 || hasControlChars(rawUrl)) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    if (API_ENV === 'test' && isProductionHost(parsed.hostname)) return false;
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export function isAllowedExternalUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > 8192 || hasControlChars(rawUrl)) {
    return false;
  }
  if (isAllowedWebExternalUrl(rawUrl)) return true;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'cursor:') {
      if (parsed.username || parsed.password || parsed.port || parsed.hash) return false;
      if (parsed.hostname !== 'anysphere.cursor-deeplink' || parsed.pathname !== '/mcp/install') {
        return false;
      }
      const entries = [...parsed.searchParams.entries()];
      if (entries.length !== 2) return false;
      const names = parsed.searchParams.getAll('name');
      const configs = parsed.searchParams.getAll('config');
      if (names.length !== 1 || configs.length !== 1 || names[0] !== 'opentv' || !configs[0]) {
        return false;
      }
      const decoded = JSON.parse(decodeBase64Utf8(configs[0])) as unknown;
      return isSafeOpenTvMcpConfig(decoded, false);
    }
    if (parsed.protocol === 'vscode:') {
      if (parsed.username || parsed.password || parsed.port || parsed.host || parsed.hash) {
        return false;
      }
      if (parsed.pathname !== 'mcp/install' || !parsed.search.startsWith('?') || parsed.search.includes('&')) {
        return false;
      }
      const payload = JSON.parse(decodeURIComponent(parsed.search.slice(1))) as unknown;
      return isSafeOpenTvMcpConfig(payload, true);
    }
    return false;
  } catch {
    return false;
  }
}
