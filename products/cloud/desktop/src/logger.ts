import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type DesktopLogStream = 'main' | 'renderer' | 'sidecar';
export type DesktopLogLevel = 'info' | 'warn' | 'error' | 'debug';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const TOKEN_PREFIX_RE = /\b(?:om_mcp|om_brg|om_trg)_[A-Za-z0-9_-]+\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const SK_RE = /\bsk-[A-Za-z0-9_-]{8,}\b/g;

function fileUrlPathVariant(forwardPath: string): string | undefined {
  try {
    // Match WHATWG / Node pathToFileURL percent-encoding (spaces -> %20, # -> %23, ? -> %3F,
    // % -> %25, non-ASCII -> UTF-8 %XX) while keeping literal characters like (), +, @, and drive colons.
    const raw = forwardPath.startsWith('/') ? forwardPath : `/${forwardPath}`;
    const encoded = new URL(
      `file://${raw.replace(/%/g, '%25').replace(/#/g, '%23').replace(/\?/g, '%3F')}`,
    ).pathname;
    return forwardPath.startsWith('/') ? encoded : encoded.slice(1);
  } catch {
    return undefined;
  }
}

function addPathVariants(unique: Set<string>, candidate: string): void {
  const normalized = candidate.replace(/[\\/]+$/, '');
  if (!normalized || normalized.length <= 1 || /^[A-Za-z]:$/.test(normalized)) return;
  unique.add(normalized);
  const forward = normalized.includes('\\') ? normalized.replaceAll('\\', '/') : normalized;
  if (normalized.includes('\\')) {
    unique.add(normalized.replaceAll('\\', '\\\\'));
    unique.add(forward);
  }
  const urlEncoded = fileUrlPathVariant(forward);
  if (urlEncoded && urlEncoded !== forward) {
    unique.add(urlEncoded);
  }
  if (urlEncoded && /^[A-Za-z]:\//.test(urlEncoded)) {
    unique.add(urlEncoded.replace(/^([A-Za-z]):/, '$1%3A'));
  }
}

function resolveCanonicalPath(candidate: string): string | undefined {
  if (!path.isAbsolute(candidate)) return undefined;
  try {
    return realpathSync(candidate);
  } catch {
    // Walk up to the nearest existing ancestor so paths that do not exist yet
    // still inherit symlink canonicalization (e.g. macOS /var -> /private/var
    // or a directory alias whose child folder is created after logger startup).
  }
  const missingSegments: string[] = [];
  let current = candidate;
  while (true) {
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    const base = path.basename(current);
    if (base) missingSegments.unshift(base);
    current = parent;
    try {
      const realAncestor = realpathSync(current);
      return missingSegments.length > 0
        ? path.join(realAncestor, ...missingSegments)
        : realAncestor;
    } catch {
      // Continue walking toward the filesystem root.
    }
  }
}

function compilePathMatchers(extraPaths: Array<string | undefined>): RegExp[] {
  const unique = new Set<string>();
  const normalized: string[] = [];
  for (const raw of [os.homedir(), ...extraPaths]) {
    const trimmed = raw?.trim();
    if (!trimmed || trimmed.length <= 1 || unique.has(trimmed)) continue;
    unique.add(trimmed);
    normalized.push(trimmed);
  }
  normalized.sort((a, b) => b.length - a.length);
  return normalized.map(value => new RegExp(escapeRegex(value), 'gi'));
}

function redactWithMatchers(text: string, pathMatchers: readonly RegExp[]): string {
  let out = String(text);
  for (const matcher of pathMatchers) {
    matcher.lastIndex = 0;
    out = out.replace(matcher, '<REDACTED_PATH>');
  }
  return out
    .replace(TOKEN_PREFIX_RE, match => match.slice(0, 10) + '***')
    .replace(BEARER_RE, 'Bearer ***')
    .replace(SK_RE, 'sk-***');
}

function redactStructuredValue(
  value: unknown,
  pathMatchers: readonly RegExp[],
  seen = new WeakSet<object>(),
): unknown {
  if (typeof value === 'string') {
    return redactWithMatchers(value, pathMatchers);
  }
  if (typeof value === 'bigint') {
    return String(value);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  if (value instanceof Error) {
    seen.add(value);
    try {
      const errorRecord: Record<string, unknown> = {
        name: redactWithMatchers(value.name, pathMatchers),
        message: redactWithMatchers(value.message, pathMatchers),
        ...(typeof value.stack === 'string'
          ? { stack: redactWithMatchers(value.stack, pathMatchers) }
          : {}),
      };
      if ('cause' in value && value.cause !== undefined) {
        errorRecord.cause = redactStructuredValue(value.cause, pathMatchers, seen);
      }
      if ('errors' in value && Array.isArray((value as AggregateError).errors)) {
        errorRecord.errors = redactStructuredValue((value as AggregateError).errors, pathMatchers, seen);
      }
      // Preserve own enumerable diagnostic fields on Node.js system errors (e.g. code, errno, syscall, path, dest)
      // and custom Error subclasses while redacting every key and nested value.
      for (const [key, entry] of Object.entries(value as unknown as Record<string, unknown>)) {
        if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol') continue;
        const redactedKey = redactWithMatchers(key, pathMatchers);
        if (!(redactedKey in errorRecord)) {
          errorRecord[redactedKey] = redactStructuredValue(entry, pathMatchers, seen);
        }
      }
      return errorRecord;
    } finally {
      seen.delete(value);
    }
  }
  if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    seen.add(value);
    try {
      return redactStructuredValue((value as { toJSON: () => unknown }).toJSON(), pathMatchers, seen);
    } finally {
      seen.delete(value);
    }
  }
  if (Array.isArray(value)) {
    seen.add(value);
    try {
      return value.map(item =>
        item === undefined ? null : redactStructuredValue(item, pathMatchers, seen),
      );
    } finally {
      seen.delete(value);
    }
  }
  seen.add(value);
  try {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol') continue;
      out[redactWithMatchers(key, pathMatchers)] = redactStructuredValue(entry, pathMatchers, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export function redactDesktopText(
  text: string,
  extraPaths: Array<string | undefined> = [],
): string {
  return redactWithMatchers(text, compilePathMatchers(extraPaths));
}

export class DesktopLogger {
  readonly logDir: string;
  readonly maxBytes: number;
  readonly maxFiles: number;
  private readonly extraPaths: string[];
  private pathMatchers: RegExp[];
  private readonly streamSizes = new Map<DesktopLogStream, number>();

  constructor(options: {
    logDir: string;
    maxBytes?: number;
    maxFiles?: number;
    redactPaths?: string[];
  }) {
    this.logDir = path.resolve(options.logDir);
    this.maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
    this.maxFiles = options.maxFiles ?? 2;
    this.extraPaths = [...(options.redactPaths ?? [])];
    this.pathMatchers = compilePathMatchers(this.extraPaths);
    mkdirSync(this.logDir, { recursive: true });
  }

  filePath(stream: DesktopLogStream): string {
    return path.join(this.logDir, `${stream}.log`);
  }

  private getCurrentSize(stream: DesktopLogStream, targetFile: string): number {
    const cached = this.streamSizes.get(stream);
    if (cached !== undefined) return cached;
    let size = 0;
    if (existsSync(targetFile)) {
      try {
        size = statSync(targetFile).size;
      } catch {
        size = 0;
      }
    }
    this.streamSizes.set(stream, size);
    return size;
  }

  private rotateIfNeeded(stream: DesktopLogStream, targetFile: string, incomingBytes: number): void {
    const size = this.getCurrentSize(stream, targetFile);
    if (size + incomingBytes <= this.maxBytes || !existsSync(targetFile)) return;

    for (let idx = this.maxFiles - 1; idx >= 1; idx--) {
      const older = `${targetFile}.${idx}`;
      const next = `${targetFile}.${idx + 1}`;
      if (existsSync(next)) {
        rmSync(next, { force: true });
      }
      if (existsSync(older)) {
        renameSync(older, next);
      }
    }

    if (this.maxFiles >= 1) {
      const firstArchive = `${targetFile}.1`;
      if (existsSync(firstArchive)) {
        rmSync(firstArchive, { force: true });
      }
      renameSync(targetFile, firstArchive);
    } else {
      rmSync(targetFile, { force: true });
    }
    this.streamSizes.set(stream, 0);
  }

  log(
    stream: DesktopLogStream,
    level: DesktopLogLevel,
    message: string,
    meta?: Record<string, unknown>,
  ): void {
    const matchers =
      (level === 'error' || level === 'warn') && this.extraPaths.length > 0
        ? (this.pathMatchers = compilePathMatchers(this.extraPaths))
        : this.pathMatchers;
    const cleanMessage = redactWithMatchers(message, matchers);
    const metaSuffix = meta
      ? ' ' + JSON.stringify(redactStructuredValue(meta, matchers))
      : '';
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${cleanMessage}${metaSuffix}\n`;
    const file = this.filePath(stream);
    const incomingBytes = Buffer.byteLength(line);
    this.rotateIfNeeded(stream, file, incomingBytes);
    appendFileSync(file, line, 'utf8');
    this.streamSizes.set(stream, (this.streamSizes.get(stream) ?? 0) + incomingBytes);
  }

  info(stream: DesktopLogStream, message: string, meta?: Record<string, unknown>): void {
    this.log(stream, 'info', message, meta);
  }

  warn(stream: DesktopLogStream, message: string, meta?: Record<string, unknown>): void {
    this.log(stream, 'warn', message, meta);
  }

  error(stream: DesktopLogStream, message: string, meta?: Record<string, unknown>): void {
    this.log(stream, 'error', message, meta);
  }

  readTail(stream: DesktopLogStream, maxChars = 16_000): string {
    const file = this.filePath(stream);
    if (!existsSync(file)) return '';
    const text = readFileSync(file, 'utf8');
    return text.length > maxChars ? text.slice(text.length - maxChars) : text;
  }

  markSessionStarted(info: { version: string; platform: string; arch: string }): {
    previousExitUnclean: boolean;
    previousVersion?: string;
  } {
    const sessionFile = path.join(this.logDir, 'session-state.json');
    let previousExitUnclean = false;
    let previousVersion: string | undefined;
    if (existsSync(sessionFile)) {
      try {
        const prev = JSON.parse(readFileSync(sessionFile, 'utf8'));
        if (prev?.active === true) {
          previousExitUnclean = true;
          previousVersion = typeof prev.version === 'string' ? prev.version : undefined;
          this.writeCrashMarker('unclean-previous-exit', {
            previousSessionStartedAt: prev.startedAt,
            previousVersion: prev.version,
          });
        }
      } catch {
        // Ignore corrupt previous session state.
      }
    }
    writeFileSync(
      sessionFile,
      JSON.stringify(
        {
          active: true,
          startedAt: new Date().toISOString(),
          pid: process.pid,
          version: info.version,
          platform: info.platform,
          arch: info.arch,
        },
        null,
        2,
      ),
      'utf8',
    );
    return { previousExitUnclean, ...(previousVersion ? { previousVersion } : {}) };
  }

  markSessionEnded(reason = 'normal-exit'): void {
    const sessionFile = path.join(this.logDir, 'session-state.json');
    let prev: Record<string, unknown> = {};
    if (existsSync(sessionFile)) {
      try {
        prev = JSON.parse(readFileSync(sessionFile, 'utf8'));
      } catch {
        prev = {};
      }
    }
    writeFileSync(
      sessionFile,
      JSON.stringify(
        {
          ...prev,
          active: false,
          endedAt: new Date().toISOString(),
          endReason: reason,
        },
        null,
        2,
      ),
      'utf8',
    );
  }

  writeCrashMarker(reason: string, details?: unknown): void {
    const markerFile = path.join(this.logDir, 'crash-marker.json');
    // Re-resolve configured paths at crash time so symlinks or directories created after
    // DesktopLogger startup are canonicalized before redacting ESM file:// stack traces.
    this.pathMatchers = compilePathMatchers(this.extraPaths);
    const payload = redactStructuredValue(
      {
        timestamp: new Date().toISOString(),
        reason,
        details: details ?? null,
      },
      this.pathMatchers,
    );
    writeFileSync(markerFile, JSON.stringify(payload, null, 2), 'utf8');
  }
}

export async function createDesktopDiagnosticZip(options: {
  appRoot: string;
  dataDir: string;
  logDir: string;
  outPath: string;
}): Promise<{ path: string; entryCount: number }> {
  const diagnosticsModule = await import(
    pathToFileURL(path.join(options.appRoot, 'scripts', 'diagnostics.mjs')).href
  );
  const zipModule = await import(
    pathToFileURL(path.join(options.appRoot, 'scripts', 'zip.mjs')).href
  );
  const bundle = await diagnosticsModule.collectDiagnostics({
    appRoot: options.appRoot,
    dataDirectory: options.dataDir,
    desktopLogDirectory: options.logDir,
  });
  const archive = zipModule.zip(bundle.entries);
  mkdirSync(path.dirname(options.outPath), { recursive: true });
  writeFileSync(options.outPath, archive);
  return {
    path: options.outPath,
    entryCount: bundle.entries.length,
  };
}
