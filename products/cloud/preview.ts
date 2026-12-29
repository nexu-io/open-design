import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { WorkspaceStore } from './workspace.ts';
import { ensureEditor, editorRequest, readEditor, sharedEditorEnabled } from './editor-runtime.ts';
import { supportsPhase1Tool } from './shared/phase1-tools.ts';
import { RuntimeEnv, runtimeEnv } from './shared/runtime-env.ts';
import { isProcessLockHeld, waitForProcessLockRelease, withProcessLock } from './shared/process-lock.ts';

const pluginRoot = fileURLToPath(new URL('./', import.meta.url));
export const VERSION: string = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
export type Health = { service: string; protocol: number; version: string; dataDirectory: string; ffmpeg: boolean; ready: boolean; editorReady?: boolean; studioUrl?: string; hyperframesCli?: string; authoringGuide?: string; mcp?: { protocol: number; tools: string[]; webPublishApproval?: number } };
export type Probe = { kind: 'free' | 'busy'; health?: never } | { kind: 'motion'; health: Health };
export type Started = { pid?: number; alive: () => boolean; error: () => string; stop: () => void };
export type PreviewRuntime = {
  probe: (port: number) => Promise<Probe>;
  launch: (port: number, directory: string, log: string, background?: boolean) => Promise<Started>;
  openEditor?: (port: number) => Promise<void>;
  wait: () => Promise<void>;
  attempts: number;
};

export async function probe(port: number): Promise<Probe> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1200) });
    if (!response.ok) return { kind: 'busy' };
    const health = await response.json() as Health;
    // Preserve authority identity so discovery can reject it before launching another backend.
    return health.service === 'motion-preview' && typeof health.dataDirectory === 'string'
      ? { kind: 'motion', health } : { kind: 'busy' };
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code;
    if (code === 'ECONNREFUSED') return { kind: 'free' };
    if (code === 'EPERM' || code === 'EACCES') throw new Error('当前环境不允许访问本地预览服务，请检查本地执行权限。不会改用其他方式绕过限制。');
    return { kind: 'busy' };
  }
}

async function launch(port: number, directory: string, log: string, background = false): Promise<Started> {
  const file = await open(log, 'a', 0o600);
  let child;
  let message = '', closed = false;
  try {
    child = spawn(process.execPath, ['--experimental-strip-types', path.join(pluginRoot, 'server.ts')], {
      cwd: pluginRoot, detached: true, stdio: ['ignore', file.fd, file.fd],
      env: { ...process.env, ...RuntimeEnv.childEnv({ port, dataDir: directory, headless: background ? '1' : '0' }) },
    });
    child.on('error', error => { message = error.message; closed = true; });
    child.on('exit', () => { closed = true; });
  } finally { await file.close(); }
  child.unref();
  return { pid: child.pid, alive: () => !closed, error: () => message,
    stop: () => { if (!closed) child.kill('SIGTERM'); } };
}

const runtime: PreviewRuntime = { probe, launch, wait: () => new Promise(resolve => setTimeout(resolve, 150)), attempts: 2000 };

function initialPort() {
  const value = Number(runtimeEnv.raw('port') || 4173);
  if (!Number.isInteger(value) || value < 1024 || value > 65526) throw new Error('PORT 必须在 1024–65526 之间');
  return value;
}
async function readPreviewRegistration(store: WorkspaceStore): Promise<{ port: number | null; pid?: number }> {
  try {
    const value = JSON.parse(await readFile(path.join(store.directory, 'preview.json'), 'utf8'));
    const port = Number.isInteger(value.port) && value.port >= 1024 && value.port <= 65535 ? value.port : null;
    const pid = Number.isInteger(value.pid) && value.pid > 1 ? value.pid : undefined;
    return { port, pid };
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return { port: null }; throw error; }
}
async function registeredPort(store: WorkspaceStore): Promise<number | null> {
  return (await readPreviewRegistration(store)).port;
}
export async function previewUrl(store: WorkspaceStore) {
  if (sharedEditorEnabled) { const editor = await readEditor(store.directory); if (editor) return new URL(editor.endpoint).origin; }
  return `http://localhost:${await registeredPort(store) || initialPort()}`;
}

async function requestEditor(port: number) {
  const origin = `http://127.0.0.1:${port}`;
  const response = await fetch(`${origin}/motion-api/preview/open`, { method: 'POST', headers: { Origin: origin } });
  if (!response.ok) throw new Error((await response.json()).error || '无法启动编辑器');
}

// Background tool calls must not initialize or stamp the active source before
// applying the caller's revision. Opening the editor is a separate operation.
export async function ensureService(store = new WorkspaceStore(), environment: PreviewRuntime = runtime, mcpTool?: string) {
  return openPreview(store, environment, { editor: false, mcpTool });
}

export async function openPreview(
  store = new WorkspaceStore(),
  environment: PreviewRuntime = runtime,
  options: { editor: boolean; mcpTool?: string; updateLockWaitMs?: number } = { editor: true },
) {
  let existingLegacy = false;
  if (sharedEditorEnabled && environment === runtime && !await readEditor(store.directory)) {
    const port = await registeredPort(store);
    if (port) {
      const found = await probe(port);
      existingLegacy = found.kind === 'motion' && found.health.protocol === 2 && found.health.ready && found.health.version === VERSION && path.resolve(found.health.dataDirectory) === store.directory;
    }
  }
  if (sharedEditorEnabled && environment === runtime && !existingLegacy) {
    const before = await readEditor(store.directory), editor = await ensureEditor(store.directory, options.mcpTool);
    const opened = await editorRequest(editor, '/editor-api/preview', { projectId: store.projectId, editor: options.editor });
    const file = path.join(store.directory, 'preview.json'), temporary = file + '.' + crypto.randomUUID() + '.tmp';
    try { await writeFile(temporary, JSON.stringify({ port: Number(new URL(editor.endpoint).port), pid: editor.pid, version: editor.version }), { mode: 0o600 }); await rename(temporary, file); }
    finally { await rm(temporary, { force: true }); }
    return { ...opened, mcp: editor.mcp, previewUrl: new URL(editor.endpoint).origin,
      studioUrl: opened.editorReady ? new URL(`/#project/${store.projectId}`, editor.endpoint).href : undefined,
      revision: (await store.get()).revision, reused: before?.instanceId === editor.instanceId,
      previewTarget: 'host-built-in-browser', nextAction: 'Open the exact previewUrl in the host built-in browser when available; otherwise return the URL and mark visual/player checks as not_run. Do not start another editor or ask the user to run a terminal server.' };
  }
  await mkdir(store.directory, { recursive: true });
  const lockPath = path.join(store.directory, 'preview-start.lock');
  return withProcessLock(lockPath, async () => {
    const firstPort = initialPort(), registration = await readPreviewRegistration(store), previous = registration.port;
    const candidates = [...new Set([...(previous ? [previous] : []), ...Array.from({ length: 10 }, (_, i) => firstPort + i)])];
    let available: number | null = null;
    const matches = (result: Probe) => result.kind === 'motion' && result.health.service === 'motion-preview' && result.health.protocol === 2 && result.health.ready
      && (options.mcpTool ? supportsPhase1Tool(result.health, options.mcpTool) : result.health.version === VERSION) && path.resolve(result.health.dataDirectory) === store.directory;
    async function ready(port: number, health: Health, reused: boolean, pid?: number) {
      if (options.editor && !health.studioUrl) {
        await (environment.openEditor || requestEditor)(port);
        const updated = await environment.probe(port);
        if (!matches(updated) || !updated.health?.studioUrl) throw new Error('编辑器启动后未通过就绪检查');
        health = updated.health;
      }
      const effectivePid = pid ?? (reused && registration.port === port ? registration.pid : undefined);
      const file = path.join(store.directory, 'preview.json'); const temporary = file + '.' + crypto.randomUUID() + '.tmp';
      try { await writeFile(temporary, JSON.stringify({ port, pid: effectivePid, version: health.version }), { mode: 0o600 }); await rename(temporary, file); }
      finally { await rm(temporary, { force: true }); }
      return { previewUrl: `http://localhost:${port}`, studioUrl: health.studioUrl ? `http://localhost:${port}/#project/${store.projectId}` : undefined, hyperframesCli: health.hyperframesCli, authoringGuide: health.authoringGuide, engine: 'hyperframes', ready: true, reused, ffmpeg: health.ffmpeg, revision: (await store.get()).revision,
        mcp: health.mcp, dataDirectory: store.directory, editorReady: Boolean(health.studioUrl), browserOpened: false, previewTarget: 'host-built-in-browser',
        nextAction: options.editor ? 'Use the host built-in browser to open previewUrl in this conversation. Do not ask the user to run a server or launch an external browser. If the host has no built-in browser, return the URL and state that the embedded preview is unavailable.' : 'Background service ready. Opening the editor is not required for template application or export.' };
    }
    // Public MCP negotiates its API; other callers retain exact-version reuse.
    for (const port of candidates) {
      const result = await environment.probe(port);
      if (matches(result)) return await ready(port, (result as { health: Health }).health, true);
      if (options.mcpTool && result.kind === 'motion' && result.health.service === 'motion-preview' && path.resolve(result.health.dataDirectory) === store.directory) throw Object.assign(
        new Error('Editor runtime incompatible with this MCP call; update the incompatible components together when idle. No competing backend was started.'),
        { code: 'EDITOR_RUNTIME_INCOMPATIBLE', details: { dataDirectory: store.directory, expected: { protocol: 2, version: VERSION, mcpTool: options.mcpTool },
          actual: { protocol: result.health.protocol, version: result.health.version, mcp: result.health.mcp } } },
      );
      if (result.kind === 'free' && available === null) available = port;
    }
    if (available === null) throw new Error('本地预览端口均已占用；未停止或替换任何已有服务。');
    // Avoid launching a fresh backend in the middle of an active source update
    // (which may be replacing node_modules or rebuilding studio/build). If an update
    // was in progress, re-probe once after it releases the lock in case it relaunched.
    const updateLockPath = path.join(store.directory, '.source-update.lock');
    if (await isProcessLockHeld(updateLockPath).catch(() => false)) {
      const released = await waitForProcessLockRelease(updateLockPath, {
        maxWaitMs: options.updateLockWaitMs ?? 240_000,
      }).catch(() => false);
      if (!released) {
        throw Object.assign(
          new Error('A local source update is currently updating dependencies or rebuilding Studio; wait for it to finish and retry.'),
          { code: 'SOURCE_UPDATE_IN_PROGRESS', retrySafe: true },
        );
      }
      for (const port of candidates) {
        const result = await environment.probe(port);
        if (matches(result)) return await ready(port, (result as { health: Health }).health, true);
      }
    }
    const log = path.join(store.directory, 'preview.log');
    const child = await environment.launch(available, store.directory, log, !options.editor);
    try {
      for (let i = 0; i < environment.attempts; i++) {
        if (!child.alive()) throw new Error(child.error() || 'Motion 预览进程已退出');
        const result = await environment.probe(available);
        if (matches(result)) return await ready(available, (result as { health: Health }).health, false, child.pid);
        await environment.wait();
      }
      throw new Error('预览服务启动超时');
    } catch (error) {
      child.stop();
      throw new Error(`${error instanceof Error ? error.message : '启动失败'}。请查看 ${log}。不会重启 Codex 或改用其他启动方式绕过权限限制。`);
    }
  }, 360_000);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const headless = runtimeEnv.get('headless') === '1' || process.argv.includes('--headless');
    console.log(JSON.stringify(await openPreview(undefined, undefined, { editor: !headless }), null, 2));
  }
  catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
