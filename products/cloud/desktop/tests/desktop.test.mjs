import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { resolveDesktopChrome } from '../../shared/platform-host.ts';
import { buildAppIconSvg, packPngFramesAsIco } from '../scripts/build-icons.mjs';
import { stageDesktopApp } from '../scripts/stage-app.mjs';
import { DesktopLogger, redactDesktopText } from '../src/logger.ts';
import { openScopedPreview, trustedPreviewPage } from '../src/local-preview.ts';

test('native previews require a local Studio page and a scoped regular document', async t => {
  const origin = 'http://127.0.0.1:4173';
  assert.equal(trustedPreviewPage(`${origin}/agent`, origin), true);
  for (const url of [`${origin}/motion-api/design/raw/example/`, 'https://example.org/agent', 'file:///tmp/test']) {
    assert.equal(trustedPreviewPage(url, origin), false);
  }
  const data = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'desktop-preview-')));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const id = '11111111-1111-1111-1111-111111111111';
  const pin = '22222222-2222-2222-2222-222222222222';
  const work = path.join(data, 'super-agent', 'work', id);
  const chats = path.join(data, 'super-agent', 'chats');
  mkdirSync(work, { recursive: true });
  mkdirSync(chats);
  writeFileSync(path.join(chats, `${id}.json`), JSON.stringify({ id }));
  const filename = path.join(work, 'hero.glb');
  writeFileSync(filename, 'model');
  const opened = [];
  const openDocument = async name => { opened.push(name); return ''; };
  const request = { kind: 'workspace-file', conversationId: id, path: 'hero.glb' };
  await openScopedPreview(data, request, openDocument);
  mkdirSync(path.join(work, 'assets'));
  const knight = path.join(work, 'assets', 'Knight.glb');
  writeFileSync(knight, 'model');
  await openScopedPreview(data, { ...request, path: './assets/Knight.glb' }, openDocument);
  if (process.platform !== 'win32') {
    const alias = path.join(data, 'parent-alias');
    symlinkSync(path.dirname(work), alias);
    writeFileSync(path.join(chats, `${id}.json`), JSON.stringify({ id, workingDir: path.join(alias, id) }));
    await openScopedPreview(data, { ...request, path: './assets/Knight.glb' }, openDocument);
    assert.equal(opened.pop(), knight);
  }
  const banned = ['../hero.glb', path.join(data, 'hero.glb'), 'run.cmd', 'app.app/hero.glb', 'alias.lnk', 'shortcut.url', 'CON.png'];
  if (process.platform !== 'win32') {
    symlinkSync(filename, path.join(work, 'alias.glb'));
    writeFileSync(path.join(work, 'executable.txt'), '#!/bin/sh');
    chmodSync(path.join(work, 'executable.txt'), 0o755);
    banned.push('alias.glb', 'executable.txt');
  }
  for (const name of banned) await assert.rejects(openScopedPreview(data, { ...request, path: name }, openDocument));
  await assert.rejects(openScopedPreview(data, { ...request, rootKey: 'game:other' }, openDocument));
  const records = path.join(data, 'asset-library', 'records');
  const versionDir = path.join(data, 'asset-library', 'files', id, pin);
  mkdirSync(records, { recursive: true });
  mkdirSync(versionDir, { recursive: true });
  writeFileSync(path.join(records, `${id}.json`), JSON.stringify({ id, currentVersionId: id, versions: [{ id: pin, filename: 'media.png' }] }));
  writeFileSync(path.join(versionDir, 'media.png'), 'image');
  await openScopedPreview(data, { kind: 'library-asset', assetId: id, versionId: pin }, openDocument);
  await assert.rejects(openScopedPreview(data, { kind: 'library-asset', assetId: id, versionId: id }, openDocument));
  assert.deepEqual(opened, [filename, knight, path.join(versionDir, 'media.png')]);
});
import { buildDesktopMenuTemplate, DOCS_URL, RELEASES_URL, REPORT_ISSUE_URL } from '../src/menu.ts';
import { augmentDesktopPath, resolveSidecarRuntimeBinary } from '../src/sidecar.ts';
import {
  buildMainWindowOptions,
  getWindowsTitleBarOverlay,
  normalizeDesktopPlatform,
} from '../src/platform.ts';
import { compareSemver, DesktopUpdaterController, resolveElectronAutoUpdater } from '../src/updater.ts';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('resolveDesktopChrome computes safe insets across macOS, Windows, and Linux', () => {
  const macWindowed = resolveDesktopChrome({ platform: 'darwin', fullscreen: false });
  assert.equal(macWindowed.titleBarStyle, 'hiddenInset');
  assert.equal(macWindowed.insetLeft, 84);
  assert.equal(macWindowed.insetRight, 0);
  assert.equal(macWindowed.customWindowControls, false);

  const macFullscreen = resolveDesktopChrome({ platform: 'darwin', fullscreen: true });
  assert.equal(macFullscreen.insetLeft, 0);

  const winWindowed = resolveDesktopChrome({ platform: 'win32', fullscreen: false, maximized: true });
  assert.equal(winWindowed.titleBarStyle, 'hiddenOverlay');
  assert.equal(winWindowed.insetLeft, 0);
  assert.equal(winWindowed.insetRight, 138);
  assert.equal(winWindowed.maximized, true);

  const winFullscreen = resolveDesktopChrome({ platform: 'win32', fullscreen: true });
  assert.equal(winFullscreen.insetRight, 0);

  const linuxCustom = resolveDesktopChrome({ platform: 'linux', fullscreen: false });
  assert.equal(linuxCustom.titleBarStyle, 'custom');
  assert.equal(linuxCustom.customWindowControls, true);
  assert.equal(linuxCustom.insetRight, 0);
  assert.equal(linuxCustom.safeTop, 46);

  const linuxNative = resolveDesktopChrome({ platform: 'linux', linuxCustomTitleBar: false });
  assert.equal(linuxNative.titleBarStyle, 'native');
  assert.equal(linuxNative.customWindowControls, false);
  assert.equal(linuxNative.insetRight, 0);
});

test('buildMainWindowOptions enforces hardened preload and OS title bar chrome', () => {
  const mac = buildMainWindowOptions({
    platform: 'darwin',
    theme: 'dark',
    preloadPath: '/app/preload.cjs',
  });
  assert.equal(mac.titleBarStyle, 'hiddenInset');
  assert.deepEqual(mac.trafficLightPosition, { x: 16, y: 16 });
  assert.equal(mac.webPreferences?.contextIsolation, true);
  assert.equal(mac.webPreferences?.nodeIntegration, false);
  assert.equal(mac.webPreferences?.sandbox, true);

  const winLight = buildMainWindowOptions({
    platform: 'win32',
    theme: 'light',
    preloadPath: '/app/preload.cjs',
  });
  assert.equal(winLight.titleBarStyle, 'hidden');
  assert.deepEqual(winLight.titleBarOverlay, getWindowsTitleBarOverlay('light'));

  const linux = buildMainWindowOptions({
    platform: 'linux',
    linuxCustomTitleBar: true,
    preloadPath: '/app/preload.cjs',
  });
  assert.equal(linux.frame, false);
  const linuxNative = buildMainWindowOptions({
    platform: 'linux',
    linuxCustomTitleBar: false,
    preloadPath: '/app/preload.cjs',
  });
  assert.equal(linuxNative.frame, true);
  assert.deepEqual(linuxNative.webPreferences?.additionalArguments, ['--om-linux-native-frame']);
  assert.equal(normalizeDesktopPlatform('freebsd'), 'linux');
});

test('DesktopLogger redacts credentials/paths, rotates logs, and records crash markers', async () => {
  const logDir = path.join(os.tmpdir(), `om-desktop-log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  try {
    const sampleHome = path.join(os.tmpdir(), 'custom-user-home');
    const nestedUnderHome = path.join(os.homedir(), 'private-home');
    const redacted = redactDesktopText(
      `Bearer secret-jwt-token-value om_mcp_1234567890abcdef ${path.join(sampleHome, 'project')}`,
      [sampleHome],
    );
    assert.equal(redacted.includes('secret-jwt-token-value'), false);
    assert.equal(redacted.includes('1234567890abcdef'), false);
    assert.equal(redacted.includes('custom-user-home'), false);
    assert.ok(redacted.includes('<REDACTED_PATH>'));

    // Custom redact paths nested inside os.homedir() must be matched before os.homedir()
    // so the custom directory segment is hidden while keeping trailing path segments intact.
    const nestedRedacted = redactDesktopText(path.join(nestedUnderHome, 'project'), [nestedUnderHome]);
    assert.equal(nestedRedacted, `<REDACTED_PATH>${path.sep}project`);
    assert.equal(nestedRedacted.includes('private-home'), false);

    const logger = new DesktopLogger({
      logDir,
      maxBytes: 180,
      maxFiles: 2,
      redactPaths: [sampleHome],
    });
    logger.markSessionStarted({ version: '1.2.3', platform: 'darwin', arch: 'arm64' });

    for (let i = 0; i < 12; i++) {
      logger.info('main', `Entry ${i} token=om_brg_abcdefghijklmnop`);
    }
    assert.ok(existsSync(path.join(logDir, 'main.log')));
    assert.ok(existsSync(path.join(logDir, 'main.log.1')));
    const mainContent = readFileSync(path.join(logDir, 'main.log'), 'utf8');
    assert.equal(mainContent.includes('abcdefghijklmnop'), false);

    // Simulating a second boot while active=true triggers crash-marker creation.
    logger.markSessionStarted({ version: '1.2.3', platform: 'darwin', arch: 'arm64' });
    assert.ok(existsSync(path.join(logDir, 'crash-marker.json')));
    const marker = JSON.parse(readFileSync(path.join(logDir, 'crash-marker.json'), 'utf8'));
    assert.equal(marker.reason, 'unclean-previous-exit');

    logger.markSessionEnded('clean-exit');
    const session = JSON.parse(readFileSync(path.join(logDir, 'session-state.json'), 'utf8'));
    assert.equal(session.active, false);

    // Structured log metadata and crash markers must redact Windows paths before JSON escaping
    // while keeping emitted JSON parseable and hiding nested custom directory prefixes.
    const winLogDir = path.join(logDir, 'win-structured');
    const winRoot = 'C:\\Workspaces\\sample-acct';
    const winNested = 'C:\\Workspaces\\sample-acct\\private-home';
    const winFile = `${winNested}\\project\\scene.html`;
    const winLogger = new DesktopLogger({
      logDir: winLogDir,
      maxBytes: 64 * 1024,
      maxFiles: 2,
      redactPaths: [winRoot, winNested],
    });
    winLogger.info('main', `opened ${winFile}`, {
      file: winFile,
      nested: [{ target: winFile }],
      error: new Error(`failed to read ${winFile}`),
    });
    const winLogRaw = readFileSync(path.join(winLogDir, 'main.log'), 'utf8').trim();
    assert.equal(winLogRaw.includes('sample-acct'), false);
    assert.equal(winLogRaw.includes('private-home'), false);
    assert.ok(winLogRaw.includes('opened <REDACTED_PATH>\\project\\scene.html '));
    const jsonStart = winLogRaw.indexOf('{');
    assert.ok(jsonStart > 0);
    const parsedMeta = JSON.parse(winLogRaw.slice(jsonStart));
    assert.equal(parsedMeta.file, '<REDACTED_PATH>\\project\\scene.html');
    assert.equal(parsedMeta.nested[0].target, '<REDACTED_PATH>\\project\\scene.html');
    assert.equal(parsedMeta.error.message, 'failed to read <REDACTED_PATH>\\project\\scene.html');

    winLogger.writeCrashMarker(`crash in ${winNested}\\bin`, {
      sourcePath: winFile,
      cause: new Error(`boom ${winFile}`),
    });
    const crashRaw = readFileSync(path.join(winLogDir, 'crash-marker.json'), 'utf8');
    assert.equal(crashRaw.includes('sample-acct'), false);
    assert.equal(crashRaw.includes('private-home'), false);
    const parsedCrash = JSON.parse(crashRaw);
    assert.equal(parsedCrash.reason, 'crash in <REDACTED_PATH>\\bin');
    assert.equal(parsedCrash.details.sourcePath, '<REDACTED_PATH>\\project\\scene.html');
    assert.equal(parsedCrash.details.cause.message, 'boom <REDACTED_PATH>\\project\\scene.html');

    // Plain-text redaction also handles already JSON-escaped Windows paths.
    const escapedText = redactDesktopText(JSON.stringify({ file: winFile }), [winRoot, winNested]);
    assert.equal(escapedText.includes('private-home'), false);
    assert.equal(JSON.parse(escapedText).file, '<REDACTED_PATH>\\project\\scene.html');

    // Node.js system errors in log metadata and crash markers preserve diagnostic fields
    // (code, errno, syscall, path) while still redacting path prefixes.
    const errnoLogDir = path.join(logDir, 'errno-meta');
    const missingDir = path.join(os.homedir(), 'private-missing-dir');
    const missingFile = path.join(missingDir, 'absent.json');
    const errnoLogger = new DesktopLogger({
      logDir: errnoLogDir,
      maxBytes: 64 * 1024,
      maxFiles: 2,
      redactPaths: [missingDir, winNested],
    });
    let realErrno;
    try {
      readFileSync(missingFile, 'utf8');
    } catch (err) {
      realErrno = err;
    }
    assert.ok(realErrno);
    const winErrno = Object.assign(new Error(`ENOENT: open '${winFile}'`), {
      code: 'ENOENT',
      errno: -4058,
      syscall: 'open',
      path: winFile,
    });
    errnoLogger.error('main', 'failed to open file', { error: realErrno, winError: winErrno });
    const errnoLine = readFileSync(path.join(errnoLogDir, 'main.log'), 'utf8').trim();
    assert.equal(errnoLine.includes('private-missing-dir'), false);
    assert.equal(errnoLine.includes('private-home'), false);
    const errnoMeta = JSON.parse(errnoLine.slice(errnoLine.indexOf('{')));
    assert.equal(errnoMeta.error.code, 'ENOENT');
    assert.equal(typeof errnoMeta.error.errno, 'number');
    assert.equal(errnoMeta.error.syscall, 'open');
    assert.equal(errnoMeta.error.path, `<REDACTED_PATH>${path.sep}absent.json`);
    assert.equal(errnoMeta.winError.code, 'ENOENT');
    assert.equal(errnoMeta.winError.errno, -4058);
    assert.equal(errnoMeta.winError.syscall, 'open');
    assert.equal(errnoMeta.winError.path, '<REDACTED_PATH>\\project\\scene.html');

    errnoLogger.writeCrashMarker('fs-crash', realErrno);
    const errnoCrashRaw = readFileSync(path.join(errnoLogDir, 'crash-marker.json'), 'utf8');
    assert.equal(errnoCrashRaw.includes('private-missing-dir'), false);
    const errnoCrash = JSON.parse(errnoCrashRaw);
    assert.equal(errnoCrash.details.code, 'ENOENT');
    assert.equal(errnoCrash.details.syscall, 'open');
    assert.equal(errnoCrash.details.path, `<REDACTED_PATH>${path.sep}absent.json`);

    // Percent-encoded file:// URLs (e.g. ESM stack traces for directories containing spaces or
    // non-ASCII characters) must redact the full custom directory prefix in crash markers and logs.
    const spacedLogDir = path.join(logDir, 'spaced-file-urls');
    const spacedPosixDir = path.join(os.homedir(), 'My Private Dir (2026)');
    const spacedWinRoot = 'C:\\Workspaces\\sample-acct';
    const spacedWinDir = 'C:\\Workspaces\\sample-acct\\My Private Dir';
    const spacedLogger = new DesktopLogger({
      logDir: spacedLogDir,
      maxBytes: 64 * 1024,
      maxFiles: 2,
      redactPaths: [spacedPosixDir, spacedWinRoot, spacedWinDir],
    });
    const posixFileUrl = `${pathToFileURL(path.join(spacedPosixDir, 'app.mjs')).href}:12:4`;
    const winFileUrl = 'file:///C:/Workspaces/sample-acct/My%20Private%20Dir/app.mjs:18:2';
    const winEncodedColonUrl = 'file:///C%3A/Workspaces/sample-acct/My%20Private%20Dir/worker.mjs:5:1';
    const stackErr = new Error('esm crash');
    stackErr.stack = `Error: esm crash\n    at run (${posixFileUrl})\n    at win (${winFileUrl})\n    at alt (${winEncodedColonUrl})`;
    spacedLogger.writeCrashMarker('esm-crash', stackErr);
    const spacedCrashRaw = readFileSync(path.join(spacedLogDir, 'crash-marker.json'), 'utf8');
    assert.equal(spacedCrashRaw.includes('My%20Private%20Dir'), false);
    assert.equal(spacedCrashRaw.includes('My Private Dir'), false);
    assert.equal(spacedCrashRaw.includes('sample-acct'), false);
    const spacedCrash = JSON.parse(spacedCrashRaw);
    const expectedPosixPrefix = process.platform === 'win32' ? 'file:///<REDACTED_PATH>' : 'file://<REDACTED_PATH>';
    assert.ok(spacedCrash.details.stack.includes(`${expectedPosixPrefix}/app.mjs:12:4`));
    assert.ok(spacedCrash.details.stack.includes('file:///<REDACTED_PATH>/app.mjs:18:2'));
    assert.ok(spacedCrash.details.stack.includes('file:///<REDACTED_PATH>/worker.mjs:5:1'));

    // Real ESM import from a temporary directory with spaces (including symlinked macOS /var -> /private/var)
    // redacts the full folder name in crash-marker.json while preserving the filename and line number.
    const realFixtureDir = path.join(logDir, 'fixture folder');
    mkdirSync(realFixtureDir, { recursive: true });
    const boomModule = path.join(realFixtureDir, 'boom.mjs');
    writeFileSync(boomModule, 'export function explode() { throw new Error("boom"); }\n', 'utf8');
    const realEsmLogDir = path.join(logDir, 'real-esm-crash');
    const realEsmLogger = new DesktopLogger({
      logDir: realEsmLogDir,
      maxBytes: 64 * 1024,
      maxFiles: 2,
      redactPaths: [realFixtureDir],
    });
    let realEsmError;
    try {
      const mod = await import(pathToFileURL(boomModule).href);
      mod.explode();
    } catch (err) {
      realEsmError = err;
    }
    assert.ok(realEsmError);
    realEsmLogger.writeCrashMarker('real-esm-crash', realEsmError);
    const realEsmRaw = readFileSync(path.join(realEsmLogDir, 'crash-marker.json'), 'utf8');
    assert.equal(realEsmRaw.includes('fixture%20folder'), false);
    assert.equal(realEsmRaw.includes('fixture folder'), false);
    const realEsmCrash = JSON.parse(realEsmRaw);
    assert.match(realEsmCrash.details.stack, /file:\/\/\/?<REDACTED_PATH>\/boom\.mjs:1:\d+/);

    // Deferred creation through a directory alias: logger starts BEFORE the configured
    // redact directory (and even BEFORE a symlink alias itself) exists.
    const deferredRealRoot = path.join(logDir, 'deferred-real-target');
    const deferredAliasRoot = path.join(logDir, 'deferred-alias');
    mkdirSync(deferredRealRoot, { recursive: true });
    symlinkSync(deferredRealRoot, deferredAliasRoot, 'junction');
    const deferredFolder = path.join(deferredAliasRoot, 'deferred folder');
    const deferredLogDir = path.join(logDir, 'deferred-alias-logs');
    const deferredLogger = new DesktopLogger({
      logDir: deferredLogDir,
      maxBytes: 64 * 1024,
      maxFiles: 2,
      redactPaths: [deferredFolder],
    });
    // Create the folder only AFTER DesktopLogger has already started.
    mkdirSync(deferredFolder, { recursive: true });
    const deferredMod = path.join(deferredFolder, 'deferred-boom.mjs');
    writeFileSync(deferredMod, 'export function run() { throw new Error("deferred boom"); }\n', 'utf8');
    let deferredErr;
    try {
      const mod = await import(pathToFileURL(deferredMod).href);
      mod.run();
    } catch (err) {
      deferredErr = err;
    }
    assert.ok(deferredErr);
    deferredLogger.writeCrashMarker('deferred-crash', deferredErr);
    deferredLogger.info('main', deferredErr.stack ?? '');
    const deferredCrashRaw = readFileSync(path.join(deferredLogDir, 'crash-marker.json'), 'utf8');
    const deferredLogRaw = readFileSync(path.join(deferredLogDir, 'main.log'), 'utf8');
    for (const raw of [deferredCrashRaw, deferredLogRaw]) {
      assert.equal(raw.includes('deferred%20folder'), false);
      assert.equal(raw.includes('deferred folder'), false);
      assert.equal(raw.includes('deferred-real-target'), false);
    }
    assert.match(JSON.parse(deferredCrashRaw).details.stack, /file:\/\/\/?<REDACTED_PATH>\/deferred-boom\.mjs:1:\d+/);

    // Even when the symlink alias itself is created AFTER DesktopLogger starts, crash markers
    // and error logs refresh matchers and still redact the canonical target directory.
    const lateRealRoot = path.join(logDir, 'late-real-target');
    const lateAliasRoot = path.join(logDir, 'late-alias');
    const lateFolder = path.join(lateAliasRoot, 'late folder');
    const lateLogDir = path.join(logDir, 'late-alias-logs');
    const lateLogger = new DesktopLogger({
      logDir: lateLogDir,
      maxBytes: 64 * 1024,
      maxFiles: 2,
      redactPaths: [lateFolder],
    });
    mkdirSync(lateRealRoot, { recursive: true });
    symlinkSync(lateRealRoot, lateAliasRoot, 'junction');
    mkdirSync(lateFolder, { recursive: true });
    const lateMod = path.join(lateFolder, 'late-boom.mjs');
    writeFileSync(lateMod, 'export function run() { throw new Error("late boom"); }\n', 'utf8');
    let lateErr;
    try {
      const mod = await import(pathToFileURL(lateMod).href);
      mod.run();
    } catch (err) {
      lateErr = err;
    }
    assert.ok(lateErr);
    lateLogger.writeCrashMarker('late-crash', lateErr);
    lateLogger.error('main', 'late failure', { error: lateErr });
    const lateCrashRaw = readFileSync(path.join(lateLogDir, 'crash-marker.json'), 'utf8');
    const lateLogRaw = readFileSync(path.join(lateLogDir, 'main.log'), 'utf8');
    for (const raw of [lateCrashRaw, lateLogRaw]) {
      assert.equal(raw.includes('late%20folder'), false);
      assert.equal(raw.includes('late folder'), false);
      assert.equal(raw.includes('late-real-target'), false);
    }
    assert.match(JSON.parse(lateCrashRaw).details.stack, /file:\/\/\/?<REDACTED_PATH>\/late-boom\.mjs:1:\d+/);
  } finally {
    rmSync(logDir, { recursive: true, force: true });
  }
});

test('buildDesktopMenuTemplate wires Check Updates, Export Logs, Report Issue, and Community actions without restricted links', () => {
  const actions = [];
  const urls = [];

  for (const platform of ['darwin', 'win32', 'linux']) {
    actions.length = 0;
    urls.length = 0;
    const template = buildDesktopMenuTemplate({
      platform,
      appVersion: '0.1.0',
      onAction: action => actions.push(action),
      onOpenUrl: url => urls.push(url),
    });

    const flatItems = template.flatMap(group =>
      Array.isArray(group.submenu) ? group.submenu : [],
    );
    const findLabel = needle =>
      flatItems.find(item => typeof item.label === 'string' && item.label.includes(needle));

    assert.ok(findLabel('Check for Updates'), `Missing updates menu on ${platform}`);
    assert.ok(findLabel('Export Diagnostic Logs'), `Missing export logs menu on ${platform}`);
    assert.ok(findLabel('Report an Issue'), `Missing report issue menu on ${platform}`);
    assert.ok(findLabel('Feishu'), `Missing Feishu community menu on ${platform}`);
    assert.ok(findLabel('Discord'), `Missing Discord community menu on ${platform}`);

    findLabel('Check for Updates')?.click?.({}, undefined, {});
    findLabel('Export Diagnostic Logs')?.click?.({}, undefined, {});
    findLabel('Feishu')?.click?.({}, undefined, {});
    findLabel('Report an Issue')?.click?.({}, undefined, {});
    findLabel('Documentation')?.click?.({}, undefined, {});
    findLabel("What's New")?.click?.({}, undefined, {});

    assert.deepEqual(actions, ['check-updates', 'export-logs', 'join-community-feishu']);
    assert.deepEqual(urls, [REPORT_ISSUE_URL, DOCS_URL, RELEASES_URL]);
  }

  // Ensure desktop source never embeds external Feishu links directly.
  const menuSource = readFileSync(path.join(desktopRoot, 'src', 'menu.ts'), 'utf8');
  assert.equal(menuSource.includes('feishu.cn'), false);
});

test('buildDesktopMenuTemplate binds CmdOrCtrl+W minimize, CmdOrCtrl+M hide, and CmdOrCtrl+Q confirmed quit across platforms', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    let minimizeCount = 0;
    let hideCount = 0;
    let quitCount = 0;
    const template = buildDesktopMenuTemplate({
      platform,
      appVersion: '0.1.0',
      onAction: () => {},
      onOpenUrl: () => {},
      onMinimizeWindow: () => {
        minimizeCount += 1;
      },
      onHideApp: () => {
        hideCount += 1;
      },
      onRequestQuit: () => {
        quitCount += 1;
      },
    });

    const flatItems = template.flatMap(group =>
      Array.isArray(group.submenu) ? group.submenu : [],
    );

    const byAccel = accel => flatItems.filter(item => item.accelerator === accel);
    assert.equal(byAccel('CmdOrCtrl+W').length, 1, `Expected single CmdOrCtrl+W binding on ${platform}`);
    assert.equal(byAccel('CmdOrCtrl+M').length, 1, `Expected single CmdOrCtrl+M binding on ${platform}`);
    assert.equal(byAccel('CmdOrCtrl+Q').length, 1, `Expected single CmdOrCtrl+Q binding on ${platform}`);

    assert.equal(flatItems.some(item => item.role === 'close'), false, `Unexpected close role on ${platform}`);
    assert.equal(flatItems.some(item => item.role === 'minimize'), false, `Unexpected minimize role on ${platform}`);
    assert.equal(flatItems.some(item => item.role === 'quit'), false, `Unexpected quit role on ${platform}`);
    assert.equal(flatItems.some(item => item.role === 'hide'), false, `Unexpected hide role on ${platform}`);

    byAccel('CmdOrCtrl+W')[0].click?.({}, undefined, {});
    byAccel('CmdOrCtrl+M')[0].click?.({}, undefined, {});
    byAccel('CmdOrCtrl+Q')[0].click?.({}, undefined, {});

    assert.equal(minimizeCount, 1, `CmdOrCtrl+W should minimize on ${platform}`);
    assert.equal(hideCount, 1, `CmdOrCtrl+M should hide on ${platform}`);
    assert.equal(quitCount, 1, `CmdOrCtrl+Q should request confirmed quit on ${platform}`);
  }
});

test('DesktopUpdaterController transitions cleanly and stops sidecar before quitAndInstall', async () => {
  const unpackaged = new DesktopUpdaterController({ currentVersion: '0.1.0', isPackaged: false });
  const unsupported = await unpackaged.checkForUpdates();
  assert.equal(unsupported.status, 'unsupported');

  const handlers = new Map();
  let quitAndInstallCalled = false;
  let beforeQuitDone = false;

  const packaged = new DesktopUpdaterController({
    currentVersion: '0.1.0',
    isPackaged: true,
    loadAutoUpdater: async () => ({
      autoDownload: true,
      autoInstallOnAppQuit: true,
      on(event, fn) {
        handlers.set(event, fn);
      },
      async checkForUpdates() {
        handlers.get('checking-for-update')?.();
        handlers.get('update-available')?.({ version: '0.2.0' });
      },
      async downloadUpdate() {
        handlers.get('download-progress')?.({ percent: 55.4 });
        handlers.get('update-downloaded')?.({ version: '0.2.0' });
      },
      quitAndInstall() {
        assert.equal(beforeQuitDone, true, 'Sidecar must stop before quitAndInstall');
        quitAndInstallCalled = true;
      },
    }),
  });

  const avail = await packaged.checkForUpdates();
  assert.equal(avail.status, 'available');
  assert.equal(avail.availableVersion, '0.2.0');

  const downloaded = await packaged.downloadUpdate();
  assert.equal(downloaded.status, 'downloaded');
  assert.equal(downloaded.progress, 100);

  const installRes = await packaged.installUpdateNow(async () => {
    beforeQuitDone = true;
  });
  assert.equal(installRes.ok, true);
  assert.equal(quitAndInstallCalled, true);
});

test('DesktopUpdaterController resolves CJS default autoUpdater export and falls back to GitHub Releases when feed yml is absent', async () => {
  const fakeAutoUpdater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    on() {},
    async checkForUpdates() {
      throw new Error('HttpError: 404 "Cannot find latest-mac.yml in the latest release artifacts"');
    },
    async downloadUpdate() {},
    quitAndInstall() {},
  };

  // ESM/CJS interop: electron-updater exposes autoUpdater under default when imported from ESM.
  assert.equal(resolveElectronAutoUpdater({ default: { autoUpdater: fakeAutoUpdater } }), fakeAutoUpdater);
  assert.equal(resolveElectronAutoUpdater({ autoUpdater: fakeAutoUpdater }), fakeAutoUpdater);

  assert.equal(compareSemver('v0.2.1', '0.2.1'), 0);
  assert.ok(compareSemver('0.2.2', '0.2.1') > 0);
  assert.ok(compareSemver('0.2.1', '0.2.1-beta.1') > 0);

  const upToDate = new DesktopUpdaterController({
    currentVersion: '0.2.1',
    isPackaged: true,
    loadAutoUpdater: async () => fakeAutoUpdater,
    fetchLatestRelease: async () => ({
      tag_name: 'v0.2.1',
      html_url: 'https://github.com/nexu-io/openmotion/releases/tag/v0.2.1',
    }),
  });
  const resSame = await upToDate.checkForUpdates();
  assert.equal(resSame.status, 'up-to-date');

  let openedUrl = '';
  const hasNewer = new DesktopUpdaterController({
    currentVersion: '0.2.1',
    isPackaged: true,
    loadAutoUpdater: async () => fakeAutoUpdater,
    fetchLatestRelease: async () => ({
      tag_name: 'v0.3.0',
      html_url: 'https://github.com/nexu-io/openmotion/releases/tag/v0.3.0',
    }),
    onOpenReleasePage: url => {
      openedUrl = url;
    },
  });
  const resNewer = await hasNewer.checkForUpdates();
  assert.equal(resNewer.status, 'available');
  assert.equal(resNewer.availableVersion, '0.3.0');
  await hasNewer.downloadUpdate();
  assert.equal(openedUrl, 'https://github.com/nexu-io/openmotion/releases/tag/v0.3.0');
});

test('splash.html contains retry, log export, and WebGL disposal controls and stageDesktopApp stages runtime allowlist', () => {
  const splashHtml = readFileSync(path.join(desktopRoot, 'src', 'splash.html'), 'utf8');
  assert.match(splashHtml, /id="retry-btn"/);
  assert.match(splashHtml, /id="export-logs-btn"/);
  assert.match(splashHtml, /prefers-reduced-motion/);
  assert.match(splashHtml, /function disposePixelScan/);
  assert.match(splashHtml, /WEBGL_lose_context/);
  assert.match(splashHtml, /function teardownSplashResources/);
  assert.match(splashHtml, /aspect-ratio:\s*1705\s*\/\s*291/);
  assert.match(splashHtml, /viewBox="0 0 1705 291"/);
  assert.match(splashHtml, /aria-label="OpenDesign"/);
  assert.equal(splashHtml.includes('141.625'), false);
  assert.equal(splashHtml.includes('openmotion-logo.svg'), false);
  assert.equal(splashHtml.includes('Opening OpenMotion Studio'), false);

  const preloadSource = readFileSync(path.join(desktopRoot, 'src', 'preload.ts'), 'utf8');
  assert.match(preloadSource, /resolveDesktopChrome/);
  assert.match(preloadSource, /initialChrome/);

  const tmpStage = path.join(os.tmpdir(), `om-stage-test-${Date.now()}`);
  const fakeRepo = path.join(tmpStage, 'repo');
  const targetDir = path.join(tmpStage, 'out', 'resources', 'app-server');
  try {
    mkdirSync(path.join(fakeRepo, 'packages', 'design-system', 'brand'), { recursive: true });
    mkdirSync(path.join(fakeRepo, 'studio', 'build', 'editor-assets'), { recursive: true });
    mkdirSync(path.join(fakeRepo, 'shared'), { recursive: true });
    mkdirSync(path.join(fakeRepo, 'gateway'), { recursive: true });
    writeFileSync(path.join(fakeRepo, 'server.ts'), '// server\n');
    writeFileSync(path.join(fakeRepo, 'package.json'), JSON.stringify({ name: 'openmotion' }));
    writeFileSync(path.join(fakeRepo, 'studio', 'build', 'index.html'), '<html></html>');
    writeFileSync(path.join(fakeRepo, 'studio', 'build', 'editor-assets', 'app.js'), 'console.log(1);\n');
    writeFileSync(path.join(fakeRepo, 'studio', 'build', 'editor-assets', 'app.js.map'), '{"version":3}');
    writeFileSync(path.join(fakeRepo, 'studio', 'build', 'editor-assets', 'epm-animated-ui-kit.webm'), 'hosted-only');
    writeFileSync(path.join(fakeRepo, 'shared', 'sample.ts'), 'export const x = 1;\n');
    writeFileSync(path.join(fakeRepo, 'shared', 'sample.test.ts'), 'export const skip = true;\n');
    mkdirSync(path.join(fakeRepo, '.git', 'refs', 'heads'), { recursive: true });
    writeFileSync(path.join(fakeRepo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(path.join(fakeRepo, '.git', 'refs', 'heads', 'main'), 'ef39c56614a1b2c3d4e5f60718293a4b5c6d7e8f\n');
    const sourceIcon = path.resolve(desktopRoot, '..', 'packages', 'design-system', 'brand', 'apple-touch-icon.png');
    writeFileSync(
      path.join(fakeRepo, 'packages', 'design-system', 'brand', 'apple-touch-icon.png'),
      readFileSync(sourceIcon),
    );

    const staged = stageDesktopApp({
      repoRoot: fakeRepo,
      targetDir,
      copyNodeModules: false,
    });
    assert.ok(existsSync(path.join(staged.targetDir, 'server.ts')));
    assert.ok(existsSync(path.join(staged.targetDir, 'studio', 'build', 'index.html')));
    assert.ok(existsSync(path.join(staged.targetDir, 'studio', 'build', 'editor-assets', 'app.js')));
    assert.equal(existsSync(path.join(staged.targetDir, 'studio', 'build', 'editor-assets', 'app.js.map')), false);
    assert.equal(existsSync(path.join(staged.targetDir, 'studio', 'build', 'editor-assets', 'epm-animated-ui-kit.webm')), false);
    assert.ok(existsSync(path.join(staged.targetDir, 'shared', 'sample.ts')));
    assert.equal(existsSync(path.join(staged.targetDir, 'shared', 'sample.test.ts')), false);
    const stagedBuildInfo = JSON.parse(readFileSync(path.join(staged.targetDir, 'shared', 'build-info.json'), 'utf8'));
    assert.equal(stagedBuildInfo.commit, 'ef39c56614a1b2c3d4e5f60718293a4b5c6d7e8f');
  } finally {
    rmSync(tmpStage, { recursive: true, force: true });
  }
});

test('buildAppIconSvg, packPngFramesAsIco, and augmentDesktopPath produce valid multi-platform outputs', () => {
  const brandSvg = path.resolve(desktopRoot, '..', 'packages', 'design-system', 'brand', 'loading-mark.svg');
  const iconSvg = buildAppIconSvg(brandSvg);
  assert.match(iconSvg, /viewBox="0 0 1024 1024"/);
  assert.match(iconSvg, /#00e608|#58ff5e/);

  const fakePng16 = Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]);
  const fakePng256 = Buffer.from([137, 80, 78, 71, 5, 6, 7, 8, 9]);
  const ico = packPngFramesAsIco([
    { size: 16, data: fakePng16 },
    { size: 256, data: fakePng256 },
  ]);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 2);
  assert.equal(ico.readUInt8(6), 16);
  assert.equal(ico.readUInt8(6 + 16), 0);

  const augmented = augmentDesktopPath('/custom/bin');
  assert.ok(augmented.includes('/custom/bin'));

  const winTmp = mkdtempSync(path.join(os.tmpdir(), 'desktop-win-path-'));
  try {
    const winFfmpegBin = path.join(winTmp, 'ffmpeg', 'bin');
    mkdirSync(winFfmpegBin, { recursive: true });
    const winAugmented = augmentDesktopPath('C:\\Windows\\System32', 'win32', { ProgramFiles: winTmp });
    assert.ok(winAugmented.includes(winFfmpegBin));
    assert.ok(winAugmented.includes('C:\\Windows\\System32'));
  } finally {
    rmSync(winTmp, { recursive: true, force: true });
  }
});

test('resolveSidecarRuntimeBinary uses LSUIElement Helper on macOS to prevent duplicate Dock icons', () => {
  const packagedExec = '/Applications/OpenMotion.app/Contents/MacOS/OpenMotion';
  const packagedHelper = '/Applications/OpenMotion.app/Contents/Frameworks/OpenMotion Helper.app/Contents/MacOS/OpenMotion Helper';
  assert.equal(
    resolveSidecarRuntimeBinary({
      platform: 'darwin',
      execPath: packagedExec,
      env: {},
      exists: candidate => candidate === packagedHelper,
    }),
    packagedHelper,
  );

  const devElectron = '/tmp/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron';
  const devHelper = '/tmp/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper';
  assert.equal(
    resolveSidecarRuntimeBinary({
      platform: 'darwin',
      execPath: devElectron,
      env: {},
      exists: candidate => candidate === devHelper,
    }),
    devHelper,
  );

  // Fallback when Helper binary is absent or running on Windows/Linux.
  assert.equal(
    resolveSidecarRuntimeBinary({
      platform: 'darwin',
      execPath: packagedExec,
      env: {},
      exists: () => false,
    }),
    packagedExec,
  );
  assert.equal(
    resolveSidecarRuntimeBinary({
      platform: 'win32',
      execPath: 'C:\\OpenMotion\\OpenMotion.exe',
      env: {},
      exists: () => true,
    }),
    'C:\\OpenMotion\\OpenMotion.exe',
  );

  // Explicit override wins across all platforms.
  assert.equal(
    resolveSidecarRuntimeBinary({
      platform: 'darwin',
      execPath: packagedExec,
      env: { APP_NODE_BINARY: '/usr/local/bin/node' },
      exists: () => true,
    }),
    '/usr/local/bin/node',
  );
});

const execFileAsync = promisify(execFile);

function resolveLocalModule(repoRoot, fromRelPath, specifier) {
  const base = path.normalize(path.join(path.dirname(fromRelPath), specifier));
  const candidates = [base, `${base}.ts`, `${base}.mjs`, `${base}.js`, path.join(base, 'index.ts'), path.join(base, 'index.mjs'), path.join(base, 'index.js')];
  for (const candidate of candidates) {
    const abs = path.join(repoRoot, candidate);
    try {
      if (statSync(abs).isFile()) return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

function collectTransitiveLocalImports(repoRoot, entrypoints) {
  // Type stripping erases declaration-level `import type` / `export type`, so those need not be staged.
  // Inline `import { type A } from` still loads its module and is followed.
  const importRe = /(?:import|export)\s+(?!type[\s{])(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  const visited = new Set();
  const queue = [...entrypoints];
  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);
    const absPath = path.join(repoRoot, current);
    if (!existsSync(absPath)) continue;
    const source = readFileSync(absPath, 'utf8');
    for (const match of source.matchAll(importRe)) {
      const spec = match[1] ?? match[2];
      const resolved = resolveLocalModule(repoRoot, current, spec);
      if (resolved && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }
  return visited;
}

test('stageDesktopApp stages all transitive runtime modules, multimodal registry shards, and bootable server entrypoint', async () => {
  const repoRoot = path.resolve(desktopRoot, '..');
  const tmpStage = mkdtempSync(path.join(os.tmpdir(), 'om-desktop-stage-real-'));
  // Keep both resources/app-server and the ../../build icon output inside tmpStage.
  const targetDir = path.join(tmpStage, 'out', 'resources', 'app-server');
  try {
    const staged = stageDesktopApp({
      repoRoot,
      targetDir,
      copyNodeModules: false,
      allowMissingStudioBuild: true,
    });

    // 1. Every statically reachable local module from server/mcp/editor-server must exist in staged output.
    const requiredModules = collectTransitiveLocalImports(repoRoot, ['server.ts', 'mcp.ts', 'editor-server.ts']);
    const missing = [...requiredModules].filter(rel => !existsSync(path.join(staged.targetDir, rel)));
    assert.deepEqual(missing, [], `Staged app-server is missing runtime modules: ${missing.join(', ')}`);

    // Test files inside staged packages must remain excluded.
    assert.equal(existsSync(path.join(staged.targetDir, 'packages', 'multimodal-models', 'tests', 'multimodal-models.test.ts')), false);

    // 2. Staged multimodal registry shards (data/index.json + provider shards) must load cleanly at runtime.
    const stagedQueryUrl = pathToFileURL(path.join(staged.targetDir, 'packages', 'multimodal-models', 'src', 'query.ts')).href;
    const { loadRegistry } = await import(stagedQueryUrl);
    const registry = loadRegistry({ forceReload: true });
    assert.ok(Object.keys(registry.providers).length > 0, 'Expected staged multimodal registry to load providers');
    assert.ok(Object.keys(registry.endpoints).length > 0, 'Expected staged multimodal registry to load endpoints');

    // 3. When node_modules is installed in the workspace, importing staged server.ts in a clean child process must succeed.
    const repoNodeModules = path.join(repoRoot, 'node_modules');
    if (existsSync(repoNodeModules)) {
      symlinkSync(repoNodeModules, path.join(staged.targetDir, 'node_modules'), 'dir');
      const stagedServerUrl = pathToFileURL(path.join(staged.targetDir, 'server.ts')).href;
      const { stdout } = await execFileAsync(
        process.execPath,
        ['--experimental-strip-types', '--input-type=module', '-e', `await import(${JSON.stringify(stagedServerUrl)}); process.stdout.write('STAGED_SERVER_IMPORT_OK');`],
        { cwd: staged.targetDir, timeout: 20_000 },
      );
      assert.equal(stdout, 'STAGED_SERVER_IMPORT_OK');
    }
  } finally {
    rmSync(tmpStage, { recursive: true, force: true });
  }
});
