import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { access, copyFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateExportExpectation } from './shared/export-spec.ts';

export const HYPERFRAMES_VERSION = '0.9.7';
// Omitting registry uses the pinned CLI's official catalog, just like a native project.
export const nativeProjectConfig = {
  $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
  paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' },
};
export const pluginRoot = fileURLToPath(new URL('./', import.meta.url));
export const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const commands = new Set<ChildProcess>();
function terminate(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM') {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
    else if (child.pid && process.platform === 'win32') spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill(signal));
    else child.kill(signal);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
}
export function stopCommands() { for (const child of commands) terminate(child); }

export function runtimeEnv(): NodeJS.ProcessEnv {
  const captureFix = '--import=' + new URL('./shared/hyperframes-capture-fix.mjs', import.meta.url).href;
  return { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_PREVIEW_HOST: '127.0.0.1',
    NODE_OPTIONS: process.env.NODE_OPTIONS?.includes(captureFix) ? process.env.NODE_OPTIONS : [process.env.NODE_OPTIONS, captureFix].filter(Boolean).join(' '),
    // shortcut: pinned Node can hang in Windows compile-cache startup; remove after upstream fix is verified (nodejs/node#66438).
    ...(process.platform === 'win32' ? { NODE_DISABLE_COMPILE_CACHE: '1' } : {}),
    ...(!process.env.HYPERFRAMES_FFMPEG_PATH && process.env.FFMPEG_PATH ? { HYPERFRAMES_FFMPEG_PATH: process.env.FFMPEG_PATH } : {}),
    ...(!process.env.HYPERFRAMES_FFPROBE_PATH && process.env.FFPROBE_PATH ? { HYPERFRAMES_FFPROBE_PATH: process.env.FFPROBE_PATH } : {}) };
}

export type CommandResult = { code: number; signal?: NodeJS.Signals; stdout: string; stderr: string };

export interface IsolatedExecuteOptions {
  readonly env: Record<string, string>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onStdoutLine?: (line: string) => void;
  readonly onStderrLine?: (line: string) => void;
}

/**
 * Execute a subprocess inside `worker-render` using ONLY the strictly allowlisted `options.env`.
 * Unlike `execute()`, this NEVER inherits `process.env` or `runtimeEnv()` and enforces
 * `assertRenderSubprocessEnvClean(options.env)` before spawning Chromium / Hyperframes.
 */
/** Characters of stderr `executeIsolated` keeps from a subprocess (the tail). */
export const ISOLATED_STDERR_MAX_CHARS = 64 * 1024;

export async function executeIsolated(
  command: string,
  args: string[],
  cwd: string,
  options: IsolatedExecuteOptions,
): Promise<CommandResult> {
  const { assertRenderSubprocessEnvClean } = await import('./src/workers/render-env.ts');
  assertRenderSubprocessEnvClean(options.env);
  const timeout = options.timeoutMs ?? 25 * 60_000;
  const signal = options.signal;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('COMMAND_CANCELLED'));
      return;
    }
    const child = spawn(command, args, {
      cwd,
      env: { ...options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    commands.add(child);
    let stdout = '';
    let stderr = '';
    let stdoutLineBuf = '';
    let stderrLineBuf = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      terminate(child);
    }, timeout);
    const killer = setTimeout(() => terminate(child, 'SIGKILL'), timeout + 5000);
    let cancellationKiller: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      terminate(child);
      cancellationKiller = setTimeout(() => terminate(child, 'SIGKILL'), 5000);
    };
    signal?.addEventListener('abort', cancel, { once: true });

    const flushLines = (chunk: string, buf: string, callback?: (line: string) => void): string => {
      if (!callback) return '';
      let combined = buf + chunk;
      let idx = combined.indexOf('\n');
      while (idx >= 0) {
        const line = combined.slice(0, idx).replace(/\r$/, '');
        combined = combined.slice(idx + 1);
        try {
          callback(line);
        } catch {
          // Never allow progress listener error to crash subprocess lifecycle handling.
        }
        idx = combined.indexOf('\n');
      }
      return combined;
    };

    const cleanup = () => {
      commands.delete(child);
      clearTimeout(timer);
      clearTimeout(killer);
      clearTimeout(cancellationKiller);
      signal?.removeEventListener('abort', cancel);
    };

    child.stdout.on('data', (data) => {
      const text = String(data);
      stdout = (stdout + text).slice(-4 * 1024 * 1024);
      stdoutLineBuf = flushLines(text, stdoutLineBuf, options.onStdoutLine);
    });
    child.stderr.on('data', (data) => {
      const text = String(data);
      stderr = (stderr + text).slice(-ISOLATED_STDERR_MAX_CHARS);
      stderrLineBuf = flushLines(text, stderrLineBuf, options.onStderrLine);
    });
    child.on('error', (error) => {
      cleanup();
      reject(error);
    });
    child.on('close', (code) => {
      if (stdoutLineBuf.length > 0 && options.onStdoutLine) {
        try {
          options.onStdoutLine(stdoutLineBuf.replace(/\r$/, ''));
        } catch {
          // Ignore trailing callback error.
        }
      }
      if (stderrLineBuf.length > 0 && options.onStderrLine) {
        try {
          options.onStderrLine(stderrLineBuf.replace(/\r$/, ''));
        } catch {
          // Ignore trailing callback error.
        }
      }
      cleanup();
      if (signal?.aborted) {
        reject(new Error('COMMAND_CANCELLED'));
      } else if (timedOut) {
        reject(Object.assign(new Error('Hyperframes render timed out: ' + stderr.slice(-1000)), { code: 'COMMAND_TIMEOUT' }));
      } else {
        resolve({ code: code ?? 1, stdout, stderr });
      }
    });
  });
}

export async function runHyperframesIsolated(
  runtimeRoot: string,
  directory: string,
  args: string[],
  options: IsolatedExecuteOptions,
): Promise<CommandResult> {
  return executeIsolated(process.execPath, [cliPath(runtimeRoot), ...args], directory, options);
}

export async function inspectProjectIsolated(
  runtimeRoot: string,
  directory: string,
  view: 'info' | 'lint' | 'timeline',
  options: IsolatedExecuteOptions,
): Promise<{ exitCode: number; result: unknown }> {
  const result =
    view === 'lint'
      ? await executeIsolated(
          process.execPath,
          [path.join(pluginRoot, 'scripts/lint-project.mjs'), runtimeRoot, directory],
          directory,
          options,
        )
      : await runHyperframesIsolated(runtimeRoot, directory, [view, '.', '--json'], options);
  try {
    return { exitCode: result.code, result: JSON.parse(result.stdout) };
  } catch {
    throw new Error(`Hyperframes ${view} failed: ${(result.stderr || result.stdout).slice(-1500)}`);
  }
}

function readHtmlAttribute(element: Element, name: string): string | undefined {
  return Array.from(element.attributes).find((item) => item.name.toLowerCase() === name)?.value;
}

function findRootCompositionInDocument(
  document: Document,
  parseHTMLContent: (html: string) => Document,
): { root: Element; fromTemplate: boolean } | undefined {
  const pickRoot = (doc: Document): Element | undefined => {
    const compositions = Array.from(doc.querySelectorAll('*')) as Element[];
    const roots = compositions.filter((element) => readHtmlAttribute(element, 'data-composition-id') !== undefined);
    return roots.find((element) => readHtmlAttribute(element, 'data-root') === 'true') || roots[0];
  };

  const direct = pickRoot(document);
  if (direct) return { root: direct, fromTemplate: false };

  for (const template of Array.from(document.querySelectorAll('template')) as Element[]) {
    const innerHtml = template.innerHTML;
    if (!innerHtml) continue;
    const innerRoot = pickRoot(parseHTMLContent(innerHtml));
    if (innerRoot) return { root: innerRoot, fromTemplate: true };
  }

  return undefined;
}

function parsePositiveNumberAttr(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseDurationSecondsAttr(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(ms|s)?$/i.exec(trimmed);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return match[2]?.toLowerCase() === 'ms' ? value / 1000 : value;
}

async function resolveSnapshotCompositionContext(
  runtimeRoot: string,
  directory: string,
  compositionPath: string,
) {
  const coreRoot = path.join(runtimeRoot, 'node_modules/@hyperframes/core');
  const core = JSON.parse(await readFile(path.join(coreRoot, 'package.json'), 'utf8'));
  const [
    { parseHTMLContent, isTemplateEntry, extractStandaloneEntryFromIndex },
    { parseFps, fpsToNumber, CANVAS_DIMENSIONS },
  ] = await Promise.all([
    import(pathToFileURL(path.join(coreRoot, core.exports['./compiler'].import)).href),
    import(pathToFileURL(path.join(coreRoot, core.exports['.'].import)).href),
  ]);

  const entryHtml = await readFile(path.join(directory, compositionPath), 'utf8');
  const entryDoc = parseHTMLContent(entryHtml);
  const found = findRootCompositionInDocument(entryDoc, parseHTMLContent);
  if (!found) {
    return {
      sceneRoot: undefined,
      fromTemplate: false,
      shellRoot: undefined,
      parseFps,
      fpsToNumber,
      CANVAS_DIMENSIONS,
    };
  }

  // Match hyperframes@0.9.7 producer: a <template>-wrapped sub-scene is rendered inside
  // the host shell extracted from index.html (inheriting root canvas width/height and
  // falling back to the host mount's data-duration when the scene omits data-duration).
  let shellRoot: Element | undefined;
  if (compositionPath !== 'index.html' && isTemplateEntry(entryHtml)) {
    const indexHtml = await readFile(path.join(directory, 'index.html'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (indexHtml !== null) {
      const standaloneHtml = extractStandaloneEntryFromIndex(indexHtml, compositionPath, entryHtml);
      if (standaloneHtml) {
        shellRoot = findRootCompositionInDocument(parseHTMLContent(standaloneHtml), parseHTMLContent)?.root;
      }
    }
  }

  return {
    sceneRoot: found.root,
    fromTemplate: found.fromTemplate,
    shellRoot,
    parseFps,
    fpsToNumber,
    CANVAS_DIMENSIONS,
  };
}

/**
 * Resolve the authored default `data-fps` for a `<template>`-wrapped sub-scene (falling back to
 * its `index.html` host shell's `data-fps`). Needed because `hyperframes@0.9.7` CLI's
 * `readCompositionFps` only scans top-level elements and falls back to 30 fps unless `--fps`
 * is passed explicitly.
 */
export async function resolveTemplateDefaultFps(
  runtimeRoot: string,
  directory: string,
  compositionPath: string,
): Promise<string | undefined> {
  if (compositionPath === 'index.html') return undefined;
  const ctx = await resolveSnapshotCompositionContext(runtimeRoot, directory, compositionPath);
  if (!ctx.sceneRoot || !ctx.fromTemplate) return undefined;
  const rawFps =
    readHtmlAttribute(ctx.sceneRoot, 'data-fps')?.trim() ||
    (ctx.shellRoot ? readHtmlAttribute(ctx.shellRoot, 'data-fps')?.trim() : undefined);
  if (!rawFps) return undefined;
  const parsed = ctx.parseFps(rawFps);
  return parsed.ok ? rawFps : undefined;
}

async function resolveSnapshotExportExpectation(
  runtimeRoot: string,
  directory: string,
  compositionPath: string,
  infoResult: Record<string, unknown>,
  messages: { missingRoot: string; invalidFpsPrefix: string },
) {
  const { sceneRoot, shellRoot, parseFps, fpsToNumber, CANVAS_DIMENSIONS } =
    await resolveSnapshotCompositionContext(runtimeRoot, directory, compositionPath);
  if (!sceneRoot) throw new Error(messages.missingRoot);

  const dimensionsMap = (CANVAS_DIMENSIONS ?? {}) as Record<string, { readonly width: number; readonly height: number }>;
  const declaredResolution =
    (shellRoot ? readHtmlAttribute(shellRoot, 'data-resolution')?.trim() : undefined) ||
    readHtmlAttribute(sceneRoot, 'data-resolution')?.trim();
  const resolutionFallback = declaredResolution ? dimensionsMap[declaredResolution] : undefined;

  const width =
    (typeof infoResult.width === 'number' ? infoResult.width : undefined) ??
    parsePositiveNumberAttr(shellRoot ? readHtmlAttribute(shellRoot, 'data-width') : undefined) ??
    parsePositiveNumberAttr(readHtmlAttribute(sceneRoot, 'data-width')) ??
    resolutionFallback?.width ??
    Number.NaN;
  const height =
    (typeof infoResult.height === 'number' ? infoResult.height : undefined) ??
    parsePositiveNumberAttr(shellRoot ? readHtmlAttribute(shellRoot, 'data-height') : undefined) ??
    parsePositiveNumberAttr(readHtmlAttribute(sceneRoot, 'data-height')) ??
    resolutionFallback?.height ??
    Number.NaN;
  const duration =
    (typeof infoResult.duration === 'number' ? infoResult.duration : undefined) ??
    parseDurationSecondsAttr(
      shellRoot
        ? (readHtmlAttribute(shellRoot, 'data-duration') ?? readHtmlAttribute(shellRoot, 'data-composition-duration'))
        : undefined,
    ) ??
    parseDurationSecondsAttr(
      readHtmlAttribute(sceneRoot, 'data-duration') ?? readHtmlAttribute(sceneRoot, 'data-composition-duration'),
    ) ??
    Number.NaN;

  const rawFps =
    readHtmlAttribute(sceneRoot, 'data-fps')?.trim() ||
    (shellRoot ? readHtmlAttribute(shellRoot, 'data-fps')?.trim() : undefined) ||
    '30';
  const fps = parseFps(rawFps);
  if (!fps.ok) throw new Error(messages.invalidFpsPrefix + fps.reason);

  return validateExportExpectation({
    width,
    height,
    duration,
    fps: fpsToNumber(fps.value),
    audio: 'optional',
  });
}

export async function snapshotExportExpectationIsolated(
  runtimeRoot: string,
  directory: string,
  compositionPath: string,
  options: IsolatedExecuteOptions,
) {
  const info =
    compositionPath === 'index.html'
      ? await inspectProjectIsolated(runtimeRoot, directory, 'info', options)
      : null;
  if (info?.exitCode) throw new Error('Failed to inspect export snapshot: ' + JSON.stringify(info.result));
  const infoResult = (info?.result ?? {}) as Record<string, unknown>;
  return resolveSnapshotExportExpectation(runtimeRoot, directory, compositionPath, infoResult, {
    missingRoot: 'Export snapshot is missing a root composition',
    invalidFpsPrefix: 'Export snapshot has invalid fps: ',
  });
}

export function execute(command: string, args: string[], cwd: string, timeout = 120_000, environment: NodeJS.ProcessEnv = {}, signal?: AbortSignal): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('COMMAND_CANCELLED')); return; }
    const child = spawn(command, args, { cwd, env: { ...runtimeEnv(), ...environment }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    commands.add(child);
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; terminate(child); }, timeout);
    const killer = setTimeout(() => terminate(child, 'SIGKILL'), timeout + 5000);
    let cancellationKiller: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { terminate(child); cancellationKiller = setTimeout(() => terminate(child, 'SIGKILL'), 5000); };
    signal?.addEventListener('abort', cancel, { once: true });
    const cleanup = () => { commands.delete(child); clearTimeout(timer); clearTimeout(killer); clearTimeout(cancellationKiller); signal?.removeEventListener('abort', cancel); };
    child.stdout.on('data', data => { stdout = (stdout + data).slice(-4 * 1024 * 1024); });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-32 * 1024); });
    child.on('error', error => { cleanup(); reject(error); });
    child.on('close', (code, signalName) => {
      cleanup();
      if (signal?.aborted) reject(new Error('COMMAND_CANCELLED'));
      else if (timedOut) reject(Object.assign(new Error('Hyperframes 执行超时：' + stderr.slice(-1000)), { code: 'COMMAND_TIMEOUT' }));
      else resolve({ code: code ?? 1, ...(signalName ? { signal: signalName } : {}), stdout, stderr });
    });
  });
}

async function installed(root: string) {
  try {
    const manifest = JSON.parse(await readFile(path.join(root, 'node_modules/hyperframes/package.json'), 'utf8'));
    if (manifest.version !== HYPERFRAMES_VERSION) return false;
    await access(path.join(root, 'node_modules/gsap/dist/gsap.min.js'));
    await access(path.join(root, 'node_modules/hyperframes/dist/studio/index.html'));
    return true;
  } catch { return false; }
}

// Packaged plugins have no node_modules. Install the locked runtime in the writable
// data directory; never alter the plugin cache or the user's global npm packages.
export async function ensureRuntime(dataDirectory: string, prepareNative = true): Promise<string> {
  if (prepareNative) await (await import('./scripts/npm-runtime.mjs')).ensureNativeRuntime(pluginRoot);
  if (await installed(pluginRoot)) return pluginRoot;
  const lockfile = await readFile(path.join(pluginRoot, 'package-lock.json'));
  const { createHash } = await import('node:crypto');
  const key = createHash('sha256').update(lockfile).digest('hex').slice(0, 16);
  const root = path.join(dataDirectory, 'runtime', key);
  await mkdir(root, { recursive: true });
  const ready = async () => {
    try { return await readFile(path.join(root, 'ready'), 'utf8') === key && await installed(root); }
    catch { return false; }
  };
  if (await ready()) return root;
  let lock;
  const end = Date.now() + 240_000;
  while (!lock) {
    try { lock = await open(path.join(root, 'install.lock'), 'wx', 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (await ready()) return root;
      if (Date.now() > end) throw new Error('Hyperframes 依赖安装仍被占用，请检查 runtime 目录中的 install.lock');
      await delay(250);
    }
  }
  try {
    if (await ready()) return root;
    await copyFile(path.join(pluginRoot, 'package.json'), path.join(root, 'package.json'));
    await copyFile(path.join(pluginRoot, 'package-lock.json'), path.join(root, 'package-lock.json'));
    const result = await execute(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], root, 180_000);
    if (result.code || !await installed(root)) throw new Error('Hyperframes 安装失败：' + (result.stderr || result.stdout).slice(-1500));
    await (await import('node:fs/promises')).writeFile(path.join(root, 'ready'), key, { mode: 0o600 });
    return root;
  } finally { await lock.close(); await rm(path.join(root, 'install.lock'), { force: true }); }
}

export function cliPath(runtimeRoot: string) { return path.join(runtimeRoot, 'node_modules/hyperframes/bin/hyperframes.mjs'); }
export async function runHyperframes(runtimeRoot: string, directory: string, args: string[], timeout?: number, environment?: NodeJS.ProcessEnv, signal?: AbortSignal) {
  return execute(process.execPath, [cliPath(runtimeRoot), ...args], directory, timeout, environment, signal);
}
export async function inspectProject(runtimeRoot: string, directory: string, view: string, signal?: AbortSignal) {
  if (!['info', 'lint', 'timeline'].includes(view)) throw new Error('view 必须为 info、lint 或 timeline');
  const result = view === 'lint'
    ? await execute(process.execPath, [path.join(pluginRoot, 'scripts/lint-project.mjs'), runtimeRoot, directory], directory, undefined, undefined, signal)
    : await runHyperframes(runtimeRoot, directory, [view, '.', '--json'], undefined, undefined, signal);
  try { return { exitCode: result.code, result: JSON.parse(result.stdout) }; }
  catch { throw new Error('Hyperframes ' + view + ' 失败：' + (result.stderr || result.stdout).slice(-1500)); }
}

// Read the immutable render input, never the later active project or the output MP4.
// Use the pinned runtime's public parser and fps rules; no wrapper composition DSL.
export async function snapshotExportExpectation(runtimeRoot: string, directory: string, compositionPath = 'index.html') {
  const info = compositionPath === 'index.html' ? await inspectProject(runtimeRoot, directory, 'info') : null;
  if (info?.exitCode) throw new Error('无法读取导出快照规格：' + JSON.stringify(info.result));
  const infoResult = (info?.result ?? {}) as Record<string, unknown>;
  return resolveSnapshotExportExpectation(runtimeRoot, directory, compositionPath, infoResult, {
    missingRoot: '导出快照缺少根 composition',
    invalidFpsPrefix: '导出快照帧率无效：',
  });
}

export type Studio = { url: string; projectDirectory: string; alive: () => boolean; close: () => Promise<void>; openProject?: (id: string) => Promise<void> };
/** Repair only the nonexistent catalog URL generated by earlier Motion versions. */
export async function repairGeneratedRegistry(projectDirectory: string) {
  const filename = path.join(projectDirectory, 'hyperframes.json');
  let original: string, config: Record<string, unknown>;
  try { original = await readFile(filename, 'utf8'); config = JSON.parse(original); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return false;
    throw error;
  }
  if (!config || config.registry !== 'https://hyperframes.heygen.com/registry') return false;
  delete config.registry;
  const temporary = path.join(projectDirectory, '.motion-config-' + crypto.randomUUID());
  try {
    await writeFile(temporary, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    if (await readFile(filename, 'utf8') !== original) throw new Error('工程配置刚被修改，请重试打开工程');
    await rename(temporary, filename);
  } finally { await rm(temporary, { force: true }); }
  return true;
}

export async function startStudio(runtimeRoot: string, projectDirectory: string, logFile: string, port = 20_000, workspaceDirectory?: string): Promise<Studio> {
  await repairGeneratedRegistry(projectDirectory);
  // Keep the native service above the ports restricted by browser/Fetch runtimes.
  // Repeated project switches can otherwise increment a 4174 start into 4190.
  const studioPort = Math.max(20_000, port);
  const log = await open(logFile, 'a', 0o600);
  const args = workspaceDirectory ? ['--experimental-strip-types', path.join(pluginRoot, 'shared/workspace-studio.ts'), runtimeRoot, workspaceDirectory, projectDirectory, String(studioPort)]
    : [cliPath(runtimeRoot), 'preview', projectDirectory, '--port', String(studioPort), '--foreground', '--force-new', '--no-open', '--json'];
  const child = spawn(process.execPath, args, {
    cwd: projectDirectory, env: runtimeEnv(), stdio: ['ignore', 'pipe', log.fd], windowsHide: true, detached: process.platform !== 'win32',
  });
  // Attach lifecycle listeners before yielding: an immediate spawn error must be handled.
  const closingLog = log.close();
  let live = true;
  const exited = new Promise<void>(resolve => child.once('exit', () => { live = false; resolve(); }));
  const close = async () => {
    if (!live) return;
    terminate(child);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([exited, new Promise<void>(resolve => { timer = setTimeout(resolve, 5000); })]);
    clearTimeout(timer);
    if (live) terminate(child, 'SIGKILL');
  };
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let buffer = '', lastOutput = '';
      const timer = setTimeout(() => reject(new Error('Hyperframes Studio 启动超时，请查看 studio.log；最近输出：' + (lastOutput || '(尚无 stdout)'))), 60_000);
      const fail = (error: Error) => { clearTimeout(timer); reject(error); };
      child.once('error', fail);
      child.once('exit', code => fail(new Error(`Hyperframes Studio 已退出 (${code})，请查看 studio.log`)));
      if (!child.stdout) return fail(new Error('Studio startup requires a stdout pipe'));
      child.stdout.on('data', data => {
        buffer += data;
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          lastOutput = line.slice(-2000);
          try {
            const payload = JSON.parse(line);
            if (payload.ok === false) return fail(new Error(payload.error?.message || 'Studio 启动失败'));
            if (payload.result?.ready) {
              if (path.resolve(payload.result.projectDir) !== projectDirectory) return fail(new Error('Studio 返回的工程目录不匹配：' + JSON.stringify({ requested: projectDirectory, returned: payload.result.projectDir })));
              const address = new URL(payload.result.studioUrl);
              if (!['localhost', '127.0.0.1'].includes(address.hostname)) return fail(new Error('Studio 返回了非本机地址'));
              clearTimeout(timer); resolve(address.href);
            }
          } catch { /* Ignore human-readable CLI diagnostics, never expose them on MCP stdout. */ }
        }
      });
    });
    const identityUrl = new URL('/__hyperframes_config', url);
    const response = await fetch(identityUrl, { signal: AbortSignal.timeout(3000) });
    const identity = await response.json() as { isHyperframes: boolean; projectDir: string; version: string; dataDirectory?: string };
    if (!response.ok || !identity.isHyperframes || path.resolve(identity.projectDir) !== projectDirectory || identity.version !== HYPERFRAMES_VERSION || workspaceDirectory && identity.dataDirectory !== workspaceDirectory) {
      throw new Error('Hyperframes Studio 的版本或工程目录不匹配');
    }
    return { url, projectDirectory, alive: () => live, close, ...(workspaceDirectory ? { openProject: async (id: string) => {
      const result = await fetch(new URL('/__hyperframes_config?projectId=' + encodeURIComponent(id), url), { signal: AbortSignal.timeout(30_000) });
      if (!result.ok) throw new Error((await result.json()).error || 'Studio project could not be opened');
    } } : {}) };
  } catch (error) { await close(); throw error; }
  finally { await closingLog; }
}
