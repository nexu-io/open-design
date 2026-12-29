/**
 * Privacy-preserving OS machine device ID derivation.
 *
 * Reads the platform machine identifier lazily (only when telemetry is active)
 * and derives a one-way salted HMAC-SHA256 UUID so the raw OS identifier never
 * leaves the device, while every local surface (Electron, browsers, Node API,
 * MCP, worktrees, and reinstalls) converges on a single stable device ID.
 */

import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const MACHINE_ID_HMAC_KEY = 'opentv:device-id:v1';
const COMMAND_TIMEOUT_MS = 1500;
const INVALID_MACHINE_IDS = new Set([
  'unknown',
  'none',
  'null',
  'default',
  'uninitialized',
  'not-specified',
  'to-be-filled-by-o.e.m.',
]);
const POSIX_MACHINE_ID_FILES = [
  '/etc/machine-id',
  '/var/lib/dbus/machine-id',
  '/etc/hostid',
] as const;

let cachedDefaultMachineDeviceId: string | null | undefined;

export interface ResolveMachineDeviceIdOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly readRaw?: () => string | null;
  readonly bypassCache?: boolean;
}

function normalizeValidMachineId(rawMachineId: string | null | undefined): string | null {
  if (typeof rawMachineId !== 'string') return null;
  const normalized = rawMachineId.trim().toLowerCase();
  if (normalized.length < 8) return null;
  if (INVALID_MACHINE_IDS.has(normalized)) return null;
  const compact = normalized.replaceAll('-', '');
  if (compact.length < 8 || /^(?:0+|f+)$/.test(compact)) return null;
  return normalized;
}

export function hashMachineIdToUuid(rawMachineId: string | null | undefined): string | null {
  const normalized = normalizeValidMachineId(rawMachineId);
  if (!normalized) return null;

  const digest = createHmac('sha256', MACHINE_ID_HMAC_KEY).update(normalized).digest();
  // Format the first 16 HMAC bytes as an RFC-4122 version-5 variant-1 UUID.
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function parseMacOsPlatformUuid(output: string): string | null {
  const match = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(output);
  return match?.[1]?.trim() || null;
}

export function parseWindowsMachineGuid(output: string): string | null {
  const match = /MachineGuid\s+REG_SZ\s+([^\r\n]+)/i.exec(output);
  return match?.[1]?.trim() || null;
}

function runMachineIdCommand(
  binary: string,
  args: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): string | null {
  try {
    return execFileSync(binary, args, {
      encoding: 'utf8',
      timeout: COMMAND_TIMEOUT_MS,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      ...(env ? { env } : {}),
    });
  } catch {
    // fail-open: unavailable OS machine-id probes fall back to persisted random UUIDs.
    return null;
  }
}

function readEnvCaseInsensitive(
  env: Readonly<Record<string, string | undefined>> | undefined,
  names: readonly string[],
): string | undefined {
  if (!env) return undefined;
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  for (const [key, value] of Object.entries(env)) {
    if (wanted.has(key.toLowerCase()) && typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

export function readOsMachineIdRaw(options?: {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly posixPaths?: readonly string[];
}): string | null {
  const platform = options?.platform ?? process.platform;
  const env = options?.env;

  if (platform === 'darwin') {
    const out =
      runMachineIdCommand('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], env) ??
      runMachineIdCommand('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], env);
    return out ? parseMacOsPlatformUuid(out) : null;
  }

  if (platform === 'win32') {
    const systemRoot = readEnvCaseInsensitive(env, ['SystemRoot', 'WINDIR']);
    const regExe = systemRoot ? path.win32.join(systemRoot, 'System32', 'reg.exe') : 'reg';
    const baseArgs = ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'];
    const out =
      runMachineIdCommand(regExe, [...baseArgs, '/reg:64'], env) ??
      runMachineIdCommand(regExe, baseArgs, env);
    return out ? parseWindowsMachineGuid(out) : null;
  }

  for (const filePath of options?.posixPaths ?? POSIX_MACHINE_ID_FILES) {
    try {
      const content = readFileSync(filePath, 'utf8');
      const firstLine = content.split(/\r?\n/, 1)[0]?.trim();
      if (normalizeValidMachineId(firstLine)) return firstLine;
    } catch {
      // fail-open: missing or unreadable machine-id path tries next candidate.
    }
  }
  return null;
}

export function resolveMachineDeviceId(
  options: ResolveMachineDeviceIdOptions = {},
): string | null {
  const isCustomProbe =
    options.readRaw !== undefined ||
    options.platform !== undefined ||
    options.bypassCache === true;
  if (!isCustomProbe && cachedDefaultMachineDeviceId !== undefined) {
    return cachedDefaultMachineDeviceId;
  }

  let raw: string | null = null;
  if (options.readRaw) {
    try {
      raw = options.readRaw();
    } catch {
      // fail-open: custom probe failures fall back to persisted installation_id.
      raw = null;
    }
  } else {
    raw = readOsMachineIdRaw({ platform: options.platform, env: options.env });
  }

  const hashed = hashMachineIdToUuid(raw);
  if (!isCustomProbe) {
    cachedDefaultMachineDeviceId = hashed;
  }
  return hashed;
}

export function resetMachineDeviceIdCacheForTests(): void {
  cachedDefaultMachineDeviceId = undefined;
}
