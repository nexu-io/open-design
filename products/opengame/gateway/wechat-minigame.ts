/** Local-only WeChat Mini Game publication. No credentials leave this service's responses. */
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { runWechatCiJob } from './wechat-ci-process.ts';
import { resolveWechatCiModule, type WechatCiJob, type WechatCiMethod, type WechatCiSdk } from './wechat-ci-worker.ts';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { GameError, gameProjectsFor } from '../game-projects.ts';
import {
  buildMiniGameAdsConfig,
  buildMiniGameBridgeScript,
  hasMiniGameBridgeRequire,
  MINIGAME_ADS_CONFIG_FILE,
  MINIGAME_BRIDGE_SCRIPT_FILE,
} from '../shared/game-sdk/minigame-bridge.ts';
import { readGameAdsManifest } from '../shared/game-sdk/schema.ts';

import { appId, validAppid, keyRejection, unknownUpload, newVersionUploaded, previewUrl, PublishError,
  updateManualSteps, validateWechatAction, wechatPublishStatus, parseWechatAdUnits, hasWechatAdUnitInput,
  WECHAT_MAIN_PACKAGE_LIMIT_BYTES, WECHAT_TOTAL_PACKAGE_LIMIT_BYTES,
  isWechatIgnoredUploadFile, measureWechatPackage, verifyWechatPortReport, wechatPackageSizeWarning, wechatPackIgnores,
  type PublishState, type WechatAdUnitInput, type WechatAdsConfigSummary } from '../shared/wechat-publish.ts';
export { deriveWechatGuidance, PublishError, WECHAT_MAIN_PACKAGE_LIMIT_BYTES, WECHAT_TOTAL_PACKAGE_LIMIT_BYTES,
  type ConfirmStep, type StepKey, type WechatGuidanceOwner,
  type WechatCallableAction, type WechatPublishGuidance, type WechatAdsConfigSummary } from '../shared/wechat-publish.ts';
const gameBusy = new Set<string>();
const TEMP_CLEANUP_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 50 } as const;

function buildWorkerEnv(workerCwd: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    // Strip all case variants of TMPDIR/TEMP/TMP so Windows does not keep a duplicate Temp entry.
    if (/^(?:TMPDIR|TEMP|TMP)$/i.test(key)) continue;
    env[key] = value;
  }
  env.TMPDIR = workerCwd;
  env.TEMP = workerCwd;
  env.TMP = workerCwd;
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}

function scrubPath(text: string, dir: string, placeholder: string): string {
  let result = text;
  for (const variant of [dir, dir.replaceAll('\\', '/'), dir.replaceAll('\\', '\\\\')]) {
    result = result.split(variant).join(placeholder);
  }
  return result;
}

type Ci = WechatCiSdk;
type Options = {
  keyDirectory?: string;
  loadCi?: () => Promise<any>;
  workerPath?: string;
  workerTimeoutMs?: number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
};
const REPORT_EXEMPT_FILES = new Set([MINIGAME_BRIDGE_SCRIPT_FILE]);

const busy = new Set<string>();
const services = new Map<string, WechatMinigame>();
async function info(file: string) {
  try { return await lstat(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}
function scrub(message: string, keyPath = '', key = '', tempDir = '') {
  let result = message;
  if (key) result = result.split(key).join('[redacted key]');
  if (keyPath) for (const source of [keyPath, path.dirname(keyPath)]) {
    result = scrubPath(result, source, '[redacted key path]');
  }
  if (tempDir) result = scrubPath(result, tempDir, '[redacted temp path]');
  // Also remove PEM bodies echoed with escaped newlines, or truncated by the SDK.
  return result.replace(/-----BEGIN[\s\S]*?(?:-----END[^\r\n]*?-----|$)/g, '[redacted key]');
}
function ciMessage(error: unknown, keyPath: string, key: string, tempDir = '') {
  const value = error as { message?: unknown; errCode?: unknown; errMsg?: unknown } | null;
  const message = String(value?.message ?? error).replace(/^(?:(?:Error|CodeError):\s*)+/, '');
  const detail = value?.errCode !== undefined || value?.errMsg !== undefined ? `${String(value?.errCode ?? '')}: ${String(value?.errMsg ?? '')}` : '';
  return scrub(detail ? `${message}; ${detail}` : message, keyPath, key, tempDir);
}

export class WechatMinigame {
  readonly keyDirectory: string;
  private workspace: string;
  private options: Options;
  constructor(workspace: string, options: Options = {}) {
    this.workspace = workspace;
    this.options = options;
    this.keyDirectory = options.keyDirectory ?? path.join(homedir(), '.config', 'opendesign-wechat');
  }
  private keyPath(appid: string) { return path.join(this.keyDirectory, `private.${appid}.key`); }
  private async keyInfo(appid: string) {
    const entry = await info(this.keyPath(appid));
    return entry?.isFile() && !entry.isSymbolicLink() ? entry : null;
  }
  private async publishDirectory(id: string, create = false) {
    const { dir } = await gameProjectsFor(this.workspace).locate(id);
    const directory = path.join(dir, 'publish');
    if (create) await mkdir(directory, { mode: 0o700, recursive: true });
    const entry = await info(directory);
    if (entry && (!entry.isDirectory() || entry.isSymbolicLink())) throw new PublishError(400, 'INVALID_STATE', 'Invalid WeChat publish directory');
    return directory;
  }
  private async publishFile(id: string, name: string, create = false) {
    const file = path.join(await this.publishDirectory(id, create), name);
    const entry = await info(file);
    if (entry && (!entry.isFile() || entry.isSymbolicLink())) throw new PublishError(400, 'INVALID_STATE', 'Invalid WeChat publish file');
    return file;
  }
  private async readState(id: string): Promise<PublishState> {
    const file = await this.publishFile(id, 'wechat.json');
    try { return JSON.parse(await readFile(file, 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { confirmed: {}, updatedAt: new Date().toISOString() };
      throw new PublishError(400, 'INVALID_STATE', 'Cannot read WeChat publish state');
    }
  }
  private async writePublishFile(id: string, name: string, data: string | Buffer) {
    const file = await this.publishFile(id, name, true);
    const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, data, { mode: 0o600, flag: 'wx' });
      await rename(temp, file);
    } finally { await rm(temp, { force: true }); }
  }
  async status(id: string) {
    const state = await this.readState(id);
    const project = await this.project(id);
    const game = await gameProjectsFor(this.workspace).get(id);
    // Step unlock follows the verified port only; the size estimate is returned as a warning (WeChat CI enforces the real limit).
    const portReady = (await this.portCheck(project, { checkSize: false })).ready;
    const sizeCheck = portReady ? await this.portCheck(project) : { ready: true };
    const sizeWarning = sizeCheck.ready ? null : sizeCheck.reason!;
    const keyEntry = state.appid ? await this.keyInfo(state.appid) : undefined;
    const hasKey = Boolean(keyEntry);
    const keyRejected = Boolean(hasKey && state.keyRejected && keyEntry!.mtime.getTime() <= Date.parse(state.keyRejected.at));
    const adsState = await this.readWechatAdsState(path.dirname(project.projectDir));
    const adsConfig: WechatAdsConfigSummary = {
      rewardedUnitId: adsState.defaultRewardedUnitId ?? '',
      interstitialUnitId: adsState.defaultInterstitialUnitId ?? '',
      bannerUnitId: adsState.defaultBannerUnitId ?? '',
      declaredPlacements: adsState.placements.map(p => ({
        id: p.id,
        kind: p.kind,
        ...(p.label ? { label: p.label } : {}),
      })),
    };
    const status = wechatPublishStatus(id, state, { ...project, portReady, sizeWarning }, game, hasKey, keyRejected, adsConfig);
    return status;
  }
  /** Shared MCP and panel operation; only CI internals ever receive credential paths/text. */
  async action(input: any) {
    validateWechatAction(input);
    const adInput = parseWechatAdUnits(input);
    const lock = `${path.resolve(this.workspace)}:${input.id}`;
    if (input.action !== 'status' && gameBusy.has(lock)) throw new PublishError(409, 'BUSY', 'A WeChat operation is already running for this game');
    if (input.action !== 'status') gameBusy.add(lock);
    try {
      if (input.action === 'status') return await this.status(input.id);
      const state = await this.readState(input.id);
      const now = new Date().toISOString();
      let result: Record<string, unknown> | undefined;
      if (input.action === 'set_appid' || input.action === 'confirm' || input.action === 'confirm_upload') {
        const previousAppid = state.appid;
        result = updateManualSteps(state, input, now);
        if (state.appid !== previousAppid) await rm(await this.publishFile(input.id, 'wechat-preview.png'), { force: true });
      } else {
        if (!state.appid) throw new PublishError(400, 'APPID_REQUIRED', 'Set the game AppID first');
        // A refused key is recorded before the error goes back, so Studio's Publish panel can offer to replace the key file.
        const keyRefused = async (error: unknown) => {
          if (error instanceof PublishError && error.code === 'WECHAT_CI_ERROR' && keyRejection.test(error.message)) {
            state.keyRejected = { at: new Date().toISOString() };
            state.updatedAt = state.keyRejected.at;
            await this.writePublishFile(input.id, 'wechat.json', JSON.stringify(state, null, 2) + '\n');
          }
          return error;
        };
        if (input.action === 'ip_check') {
          const checked = await this.ipCheck({ appid: state.appid }).catch(async error => { throw await keyRefused(error); });
          delete state.keyRejected;
          state.ipCheck = { allowed: checked.allowed, ...('ip' in checked ? { ip: checked.ip } : {}), checkedAt: checked.checkedAt };
          result = { allowed: checked.allowed, ...('ip' in checked ? { ip: checked.ip } : {}) };
        } else if (input.action === 'preview') {
          const preview = await this.publish('preview', { appid: state.appid, gameId: input.id, ...adInput }).catch(async error => { throw await keyRefused(error); });
          delete state.keyRejected;
          const data = preview as { qrcode: string; createdAt: string };
          await this.writePublishFile(input.id, 'wechat-preview.png', Buffer.from(data.qrcode.split(',')[1], 'base64'));
          state.preview = { createdAt: data.createdAt };
          result = { createdAt: data.createdAt, qrcodeUrl: previewUrl(input.id) };
        } else {
          const version = input.version ?? (await this.status(input.id)).nextVersion;
          if (state.upload?.state === 'unknown' && state.upload.version === version && input.confirmMissing !== true) throw new PublishError(409, 'UPLOAD_UNCONFIRMED', 'Check Version management → Development versions, then confirm_upload before retrying this version');
          const desc = scrub(input.desc ?? 'OpenDesign upload', this.keyPath(state.appid));
          try {
            await this.publish('upload', { appid: state.appid, gameId: input.id, version, desc, ...adInput });
            state.upload = { state: 'done', version, desc, at: new Date().toISOString() };
            delete state.keyRejected;
            newVersionUploaded(state, version);
            result = { outcome: 'done', version };
          } catch (error) {
            if (error instanceof PublishError && error.code === 'BUSY') throw error;
            const message = error instanceof PublishError ? error.message : 'WeChat local operation failed';
            const outcome = unknownUpload.test(message) ? 'unknown' : 'failed';
            if (outcome === 'failed' && keyRejection.test(message)) state.keyRejected = { at: new Date().toISOString() };
            state.upload = { state: outcome, version, desc, at: new Date().toISOString(), error: message };
            result = outcome === 'unknown'
              ? { outcome, version, checkWhere: 'Mini Program console → Management → Version management → Development versions' }
              : { outcome, message };
          }
        }
      }
      state.updatedAt = new Date().toISOString();
      await this.writePublishFile(input.id, 'wechat.json', JSON.stringify(state, null, 2) + '\n');
      return { ...await this.status(input.id), ...(result ? { result } : {}) };
    } catch (error) {
      if (error instanceof PublishError) throw error;
      if (error instanceof GameError) throw new PublishError(error.status, 'PROJECT_MISSING', error.message);
      throw new PublishError(500, 'WECHAT_LOCAL_ERROR', 'WeChat local operation failed');
    } finally { if (input.action !== 'status') gameBusy.delete(lock); }
  }
  private async environment() {
    const platform = this.options.platform ?? process.platform;
    const env = this.options.env ?? process.env;
    const candidates = platform === 'darwin' ? ['/Applications/wechatwebdevtools.app'] : platform === 'win32'
      ? [env['ProgramFiles(x86)'], env.ProgramFiles].filter(Boolean).map(root => path.win32.join(root!, 'Tencent', '微信web开发者工具', 'cli.bat')) : [];
    let found: string | null = null;
    for (const candidate of candidates) if (await info(candidate)) { found = candidate; break; }
    // No public-IP lookup: behind a proxy it reports the proxy's address, not the one WeChat sees. ipCheck asks WeChat itself.
    return { devtools: { installed: found !== null, path: found, platform } };
  }
  private async project(gameId: unknown) {
    if (typeof gameId !== 'string') throw new PublishError(400, 'PROJECT_MISSING', 'A game id is required');
    let dir: string;
    try { ({ dir } = await gameProjectsFor(this.workspace).locate(gameId)); }
    catch { throw new PublishError(400, 'PROJECT_MISSING', 'Game project not found'); }
    const projectDir = path.resolve(dir, 'wechat-minigame');
    const root = await info(projectDir);
    if (root?.isSymbolicLink() || (root && !root.isDirectory())) throw new PublishError(400, 'PROJECT_MISSING', 'Invalid WeChat project directory');
    const files: { path: string; bytes: number }[] = [];
    // Every non-ignored file (uncapped), used by shared package measurement and port-report freshness verification.
    const sized: { path: string; bytes: number }[] = [];
    const walk = async (prefix = '') => {
      for (const entry of await readdir(path.join(projectDir, prefix), { withFileTypes: true })) {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        // miniprogram-ci also packs dotfiles and follows links, so every entry is checked, hidden or not.
        if (entry.isSymbolicLink()) throw new PublishError(400, 'PROJECT_MISSING', `Symlinks are not allowed in WeChat projects: ${relative}`);
        if (entry.name.startsWith('.') || entry.name === 'node_modules') {
          if (entry.isDirectory()) await walkLinksOnly(relative);
          continue;
        }
        if (entry.isDirectory()) await walk(relative);
        else if (entry.isFile()) {
          const bytes = (await lstat(path.join(projectDir, relative))).size;
          if (files.length < 500) files.push({ path: relative, bytes });
          if (isWechatIgnoredUploadFile(relative)) continue;
          sized.push({ path: relative, bytes });
        }
      }
    };
    // Hidden and node_modules folders are not listed, but must not hide a link either.
    const walkLinksOnly = async (prefix: string): Promise<void> => {
      for (const entry of await readdir(path.join(projectDir, prefix), { withFileTypes: true })) {
        const relative = `${prefix}/${entry.name}`;
        if (entry.isSymbolicLink()) throw new PublishError(400, 'PROJECT_MISSING', `Symlinks are not allowed in WeChat projects: ${relative}`);
        if (entry.isDirectory()) await walkLinksOnly(relative);
      }
    };
    if (root) await walk();
    const hasFile = async (name: string) => Boolean((await info(path.join(projectDir, name)))?.isFile());
    const hasGameJson = await hasFile('game.json');
    const readJson = async (name: string) => {
      try { return JSON.parse(await readFile(path.join(projectDir, name), 'utf8')); }
      catch { return undefined; /* Missing or malformed: WeChat CI reports syntax errors itself. */ }
    };
    const measured = measureWechatPackage({
      files: sized,
      gameJson: hasGameJson ? await readJson('game.json') : undefined,
      packIgnoreRules: wechatPackIgnores(await readJson('project.config.json')),
    });
    return {
      gameId,
      projectDir,
      exists: Boolean(root),
      files,
      sizedFiles: sized,
      totalBytes: measured.totalBytes,
      mainPackageBytes: measured.mainPackageBytes,
      mainPackageLimitBytes: measured.mainPackageLimitBytes,
      totalLimitBytes: measured.totalLimitBytes,
      subpackageRoots: measured.subpackageRoots,
      missingSubpackageEntries: measured.missingSubpackageEntries,
      hasGameJs: await hasFile('game.js'),
      hasGameJson,
      hasProjectConfig: await hasFile('project.config.json'),
    };
  }
  /**
   * Port readiness: entry files, a game.js in every folder subpackage, and a passed smoke test.
   * Sizes here are source-file estimates (before WeChat's minify and its full packOptions rules), so `checkSize: false` —
   * used for portReady and preview/upload — skips them and lets miniprogram-ci enforce the real 4 MB / 30 MB limits.
   */
  private async portCheck(project: Awaited<ReturnType<WechatMinigame['project']>>, { checkSize = true } = {}): Promise<{ ready: boolean; reason?: string }> {
    if (!project.exists || !project.hasGameJs || !project.hasGameJson) return { ready: false, reason: 'WeChat project requires game.js and game.json' };
    if (project.missingSubpackageEntries.length) {
      return { ready: false, reason: `Subpackage entry missing: ${project.missingSubpackageEntries.join(', ')}; every folder subpackage declared in game.json needs its own game.js (an empty file is fine for asset-only subpackages)` };
    }
    if (checkSize) {
      const sizeReason = wechatPackageSizeWarning(
        project.mainPackageBytes,
        project.totalBytes,
        project.mainPackageLimitBytes,
        project.totalLimitBytes,
      );
      if (sizeReason) return { ready: false, reason: sizeReason };
    }
    let report: unknown;
    try { report = JSON.parse(await readFile(path.join(project.projectDir, 'port-report.json'), 'utf8')); }
    catch { /* Missing or malformed reports do not establish a verified port. */ }
    if (!verifyWechatPortReport(report, project.sizedFiles, REPORT_EXEMPT_FILES)) {
      return { ready: false, reason: 'Port is not verified: run the smoke test and write port-report.json with "smokeTest":"passed" first' };
    }
    return { ready: true };
  }
  private async readWechatAdsState(gameDir: string) {
    let placements: ReturnType<typeof readGameAdsManifest> extends infer T
      ? T extends { placements: infer P } ? P : never
      : never = [];
    try {
      const gameJson = JSON.parse(await readFile(path.join(gameDir, 'game.json'), 'utf8'));
      placements = readGameAdsManifest(gameJson)?.placements ?? [];
    } catch { /* optional game.json */ }

    const units: Record<string, string> = {};
    let defaultRewardedUnitId: string | undefined;
    let defaultInterstitialUnitId: string | undefined;
    let defaultBannerUnitId: string | undefined;
    try {
      const cfg = JSON.parse(await readFile(path.join(gameDir, MINIGAME_ADS_CONFIG_FILE), 'utf8')) as Record<string, any>;
      if (cfg && typeof cfg === 'object') {
        if (cfg.units && typeof cfg.units === 'object') {
          for (const [k, v] of Object.entries(cfg.units)) {
            if (typeof v === 'string' && v.trim()) units[k] = v.trim();
          }
        }
        if (cfg.placements && typeof cfg.placements === 'object') {
          for (const [k, entry] of Object.entries(cfg.placements)) {
            if (entry && typeof entry === 'object' && typeof (entry as any).adUnitId === 'string' && (entry as any).adUnitId.trim()) {
              units[k] = (entry as any).adUnitId.trim();
            }
          }
        }
        if (cfg.defaults && typeof cfg.defaults === 'object') {
          if (typeof cfg.defaults.rewarded === 'string' && cfg.defaults.rewarded.trim()) defaultRewardedUnitId = cfg.defaults.rewarded.trim();
          if (typeof cfg.defaults.interstitial === 'string' && cfg.defaults.interstitial.trim()) defaultInterstitialUnitId = cfg.defaults.interstitial.trim();
          if (typeof cfg.defaults.banner === 'string' && cfg.defaults.banner.trim()) defaultBannerUnitId = cfg.defaults.banner.trim();
        }
      }
    } catch { /* optional publish/ads-config.json */ }

    return { placements, units, defaultRewardedUnitId, defaultInterstitialUnitId, defaultBannerUnitId };
  }
  /**
   * When `wechat-minigame/game.js` explicitly requires `./opengame-minigame-bridge(.js)`,
   * generates a fresh ES5-safe `opengame-minigame-bridge.js` backed by `wx.*` and ad unit IDs
   * passed via `preview`/`upload` parameters or stored in `publish/ads-config.json` (while
   * leaving minimal ports that do not require it untouched). If ad unit IDs are supplied in the
   * call, persists the merged config into `publish/ads-config.json` so subsequent uploads reuse it.
   */
  private async ensureWechatSdkBridge(projectDir: string, gameId: string, adInput?: WechatAdUnitInput): Promise<void> {
    const gameDir = path.dirname(projectDir);
    const state = await this.readWechatAdsState(gameDir);
    const { placements, units } = state;
    let { defaultRewardedUnitId, defaultInterstitialUnitId, defaultBannerUnitId } = state;

    if (adInput) {
      const clearInheritedForKind = (kind: 'rewarded' | 'interstitial' | 'banner', prevDefault: string | undefined) => {
        if (!prevDefault) return;
        for (const p of placements) {
          if (p.kind === kind && units[p.id] === prevDefault) delete units[p.id];
        }
      };
      if (adInput.rewardedUnitId !== undefined) {
        clearInheritedForKind('rewarded', defaultRewardedUnitId);
        defaultRewardedUnitId = adInput.rewardedUnitId || undefined;
      }
      if (adInput.interstitialUnitId !== undefined) {
        clearInheritedForKind('interstitial', defaultInterstitialUnitId);
        defaultInterstitialUnitId = adInput.interstitialUnitId || undefined;
      }
      if (adInput.bannerUnitId !== undefined) {
        clearInheritedForKind('banner', defaultBannerUnitId);
        defaultBannerUnitId = adInput.bannerUnitId || undefined;
      }
      if (adInput.adUnits) {
        for (const [k, v] of Object.entries(adInput.adUnits)) {
          if (typeof v === 'string' && v.trim()) units[k] = v.trim();
          else delete units[k];
        }
      }
      if (hasWechatAdUnitInput(adInput)) {
        const persisted = buildMiniGameAdsConfig({
          platform: 'wechat',
          gameId,
          placements,
          units,
          defaultRewardedUnitId,
          defaultInterstitialUnitId,
          defaultBannerUnitId,
        });
        await this.writePublishFile(gameId, 'ads-config.json', `${JSON.stringify(persisted, null, 2)}\n`);
      }
    }

    let gameJs = '';
    try {
      gameJs = await readFile(path.join(projectDir, 'game.js'), 'utf8');
    } catch {
      return;
    }
    if (!hasMiniGameBridgeRequire(gameJs)) return;

    const script = buildMiniGameBridgeScript({
      platform: 'wechat',
      gameId,
      placements,
      units,
      defaultRewardedUnitId,
      defaultInterstitialUnitId,
      defaultBannerUnitId,
    });
    await writeFile(path.join(projectDir, MINIGAME_BRIDGE_SCRIPT_FILE), script, 'utf8');
  }
  private async save(body: any) {
    const appid = appId(body?.appid);
    const key = body?.privateKey;
    if (typeof key !== 'string' || !key.includes('-----BEGIN') || !key.includes('PRIVATE KEY-----')) throw new PublishError(400, 'INVALID_KEY', 'A PEM private key is required');
    if (Buffer.byteLength(JSON.stringify(body)) > 16 * 1024) throw new PublishError(400, 'INVALID_KEY', 'Credentials exceed 16 KB');
    await mkdir(this.keyDirectory, { recursive: true, mode: 0o700 });
    if ((await lstat(this.keyDirectory)).isSymbolicLink()) throw new Error('Invalid credential directory');
    await chmod(this.keyDirectory, 0o700);
    const target = this.keyPath(appid), temp = path.join(this.keyDirectory, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, key, { flag: 'wx', mode: 0o600 });
      await chmod(temp, 0o600);
      await rename(temp, target);
      return { appid, hasKey: true, savedAt: (await this.keyInfo(appid))!.mtime.toISOString() };
    } finally { await rm(temp, { force: true }); }
  }
  /** Shared injected-SDK loader for publish() and ipCheck() so missing-module and shape errors classify identically. */
  private async loadInjectedCi(requiredMethods: readonly WechatCiMethod[]): Promise<Ci> {
    let raw: unknown;
    try { raw = await this.options.loadCi!(); }
    catch { throw new PublishError(500, 'WECHAT_CI_MISSING', 'miniprogram-ci could not be loaded'); }
    return resolveWechatCiModule(raw, requiredMethods);
  }
  /**
   * SDK subprocess failures, noisy logs and unhandled rejections cannot reach the daemon.
   * Each invocation runs inside its own writable temp cwd/TMPDIR so miniprogram-ci's relative
   * compile cache never hits EROFS under read-only bundles or pollutes the workspace root.
   */
  private async runWorker(job: WechatCiJob): Promise<unknown> {
    const rawWorkerCwd = await mkdtemp(path.join(tmpdir(), 'openmotion-wechat-ci-'));
    const workerCwd = await realpath(rawWorkerCwd).catch(() => rawWorkerCwd);
    try {
      return await runWechatCiJob(job, {
        workerPath: this.options.workerPath, workerTimeoutMs: this.options.workerTimeoutMs,
        cwd: workerCwd, workerEnv: buildWorkerEnv(workerCwd),
      });
    } finally {
      // Await cleanup after child exit while guarding against Windows EBUSY so a committed upload or real error is never overwritten.
      await rm(workerCwd, TEMP_CLEANUP_OPTIONS).catch(() => {});
    }
  }
  private async publish(kind: 'preview' | 'upload', body: any) {
    const appid = appId(body?.appid);
    if (kind === 'upload') {
      if (typeof body?.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(body.version)) throw new PublishError(400, 'INVALID_VERSION', 'Version must have the form 1.0.0');
      if (typeof body?.desc !== 'string' || body.desc.length > 200) throw new PublishError(400, 'INVALID_DESC', 'Description must be at most 200 characters');
    }
    const adInput = parseWechatAdUnits(body);
    if (busy.has(appid)) throw new PublishError(409, 'BUSY', 'A WeChat preview or upload is already running for this appid');
    busy.add(appid);
    let temp: string | undefined;
    try {
      if (!await this.keyInfo(appid)) throw new PublishError(400, 'KEY_MISSING', 'Save a private key first');
      const projectInfo = await this.project(body?.gameId);
      if (!projectInfo.exists || !projectInfo.hasGameJs || !projectInfo.hasGameJson) throw new PublishError(400, 'PROJECT_MISSING', 'WeChat project requires game.js and game.json');
      const port = await this.portCheck(projectInfo, { checkSize: false });
      if (!port.ready) throw new PublishError(409, 'PORT_NOT_READY', port.reason!);
      await this.ensureWechatSdkBridge(projectInfo.projectDir, projectInfo.gameId, adInput);
      const privateKeyPath = this.keyPath(appid);
      const key = await readFile(privateKeyPath, 'utf8');
      try {
        if (kind === 'preview') temp = await mkdtemp(path.join(tmpdir(), 'openmotion-wechat-'));
        const png = temp ? path.join(temp, 'qrcode.png') : undefined;
        let result: any;
        if (this.options.loadCi) {
          const ci = await this.loadInjectedCi([kind]);
          const project = new ci.Project({ appid, type: 'miniGame', projectPath: projectInfo.projectDir, privateKeyPath, ignores: ['node_modules/**/*', 'mock-*.js', 'port-report.json'] });
          const common = { project, setting: { es6: true, minify: true }, robot: 1, onProgressUpdate: () => {} };
          result = kind === 'preview'
            ? await ci.preview({ ...common, desc: 'OpenDesign preview', qrcodeFormat: 'image', qrcodeOutputDest: png })
            : await ci.upload({ ...common, version: body.version, desc: body.desc });
        } else {
          result = await this.runWorker({ kind, appid, projectPath: projectInfo.projectDir, privateKeyPath,
            ...(kind === 'preview' ? { qrcodeOutputDest: png } : { version: body.version, desc: body.desc }) });
        }
        if (kind === 'preview') return { appid, qrcode: `data:image/png;base64,${(await readFile(png!)).toString('base64')}`, createdAt: new Date().toISOString() };
        return { appid, version: body.version, uploadedAt: new Date().toISOString(), ...(result?.subPackageInfo !== undefined ? { subPackageInfo: result.subPackageInfo } : {}) };
      } catch (error) {
        if (error instanceof PublishError && error.code === 'WECHAT_CI_MISSING') throw error;
        throw new PublishError(502, 'WECHAT_CI_ERROR', ciMessage(error, privateKeyPath, key, temp ?? ''));
      }
    } finally {
      try { if (temp) await rm(temp, TEMP_CLEANUP_OPTIONS).catch(() => {}); }
      finally { busy.delete(appid); }
    }
  }
  /**
   * Asks WeChat which address it sees: previews a two-file throwaway project (nothing is uploaded or
   * versioned). WeChat answers -10008 "invalid ip: X" when X is not on the upload IP allowlist.
   */
  private async ipCheck(body: any) {
    const appid = appId(body?.appid);
    if (busy.has(appid)) throw new PublishError(409, 'BUSY', 'A WeChat preview or upload is already running for this appid');
    busy.add(appid);
    let temp: string | undefined;
    try {
      if (!await this.keyInfo(appid)) throw new PublishError(400, 'KEY_MISSING', 'Save a private key first');
      const privateKeyPath = this.keyPath(appid);
      const key = await readFile(privateKeyPath, 'utf8');
      temp = await mkdtemp(path.join(tmpdir(), 'openmotion-wechat-ip-'));
      const projectPath = path.join(temp, 'project');
      await mkdir(projectPath);
      await writeFile(path.join(projectPath, 'game.js'), '// OpenDesign IP allowlist check\n');
      await writeFile(path.join(projectPath, 'game.json'), JSON.stringify({ deviceOrientation: 'portrait' }));
      const png = path.join(temp, 'qrcode.png');
      try {
        if (this.options.loadCi) {
          const ci = await this.loadInjectedCi(['preview']);
          const project = new ci.Project({ appid, type: 'miniGame', projectPath, privateKeyPath, ignores: [] });
          await ci.preview({ project, setting: { es6: true, minify: true }, robot: 2, desc: 'OpenDesign IP check', qrcodeFormat: 'image', qrcodeOutputDest: png, onProgressUpdate: () => {} });
        } else {
          await this.runWorker({ kind: 'preview', appid, projectPath, privateKeyPath, qrcodeOutputDest: png, desc: 'OpenDesign IP check' });
        }
        return { appid, allowed: true, checkedAt: new Date().toISOString() };
      } catch (error) {
        if (error instanceof PublishError && error.code === 'WECHAT_CI_MISSING') throw error;
        const message = ciMessage(error, privateKeyPath, key, temp ?? '');
        const ip = /invalid ip:\s*([0-9a-f:.]*[0-9a-f])/i.exec(message)?.[1];
        if (ip) return { appid, allowed: false, ip, checkedAt: new Date().toISOString() };
        throw new PublishError(502, 'WECHAT_CI_ERROR', message);
      }
    } finally {
      try { if (temp) await rm(temp, TEMP_CLEANUP_OPTIONS).catch(() => {}); }
      finally { busy.delete(appid); }
    }
  }
  /** Routing adapter passes its bounded JSON reader; malformed inputs never echo request contents. */
  async handle(method: string, pathname: string, readBody: () => Promise<any> = async () => ({})) {
    try {
      const suffix = pathname.slice('/api/publish/wechat'.length);
      let body: any;
      if (['PUT', 'POST'].includes(method)) {
        try { body = await readBody(); }
        catch { throw new PublishError(400, 'INVALID_REQUEST', 'Expected JSON body of at most 16 KB'); }
      }
      let data: unknown;
      if (method === 'GET' && suffix === '/environment') data = await this.environment();
      else if (method === 'GET' && /^\/state\/[^/]+$/.test(suffix)) data = await this.action({ id: decodeURIComponent(suffix.slice('/state/'.length)), action: 'status' });
      else if (method === 'POST' && /^\/state\/[^/]+\/(appid|confirm|confirm-upload|ip-check|preview|upload)$/.test(suffix)) {
        const [, , id, rawAction] = suffix.split('/');
        const actionMap: Record<string, string> = {
          appid: 'set_appid',
          confirm: 'confirm',
          'confirm-upload': 'confirm_upload',
          'ip-check': 'ip_check',
          preview: 'preview',
          upload: 'upload',
        };
        data = await this.action({ ...body, id: decodeURIComponent(id), action: actionMap[rawAction] });
      } else if (method === 'GET' && /^\/preview-image\/[^/]+$/.test(suffix)) {
        const id = decodeURIComponent(suffix.slice('/preview-image/'.length));
        const state = await this.readState(id);
        const file = await this.publishFile(id, 'wechat-preview.png');
        if (!state.preview || !await info(file)) throw new PublishError(404, 'NOT_FOUND', 'WeChat preview image not found');
        return { status: 200, data: await readFile(file), contentType: 'image/png' as const };
      }
      else if (method === 'GET' && /^\/project\/[^/]+$/.test(suffix)) data = await this.project(decodeURIComponent(suffix.slice('/project/'.length)));
      else if (method === 'GET' && suffix === '/credentials') {
        const saved: { appid: string; savedAt: string }[] = [];
        for (const file of await readdir(this.keyDirectory).catch(error => { if (error.code === 'ENOENT') return []; throw error; })) {
          const match = /^private\.(.+)\.key$/.exec(file);
          if (!match || !validAppid.test(match[1])) continue;
          const appid = match[1], entry = await this.keyInfo(appid);
          if (entry) saved.push({ appid, savedAt: entry.mtime.toISOString() });
        }
        data = { saved: saved.sort((a, b) => a.appid.localeCompare(b.appid)) };
      } else if (suffix === '/credentials' && method === 'PUT') data = await this.save(body);
      else if (/^\/credentials\/[^/]+$/.test(suffix) && ['GET', 'DELETE'].includes(method)) {
        const appid = appId(decodeURIComponent(suffix.slice('/credentials/'.length)));
        if (method === 'DELETE') { await rm(this.keyPath(appid), { force: true }); data = { appid, hasKey: false }; }
        else { const entry = await this.keyInfo(appid); data = { appid, hasKey: Boolean(entry), savedAt: entry?.mtime.toISOString() ?? null }; }
      } else if (method === 'POST' && suffix === '/ip-check') data = await this.ipCheck(body);
      else if (method === 'POST' && (suffix === '/preview' || suffix === '/upload')) data = await this.publish(suffix.slice(1) as 'preview' | 'upload', body);
      else throw new PublishError(404, 'NOT_FOUND', 'WeChat publish endpoint not found');
      return { status: 200, data };
    } catch (error) {
      return { status: error instanceof PublishError || error instanceof GameError ? error.status : 500, data: { error: {
        code: error instanceof PublishError ? error.code : error instanceof GameError ? 'PROJECT_MISSING' : 'WECHAT_LOCAL_ERROR',
        message: error instanceof PublishError || error instanceof GameError ? error.message : 'WeChat local operation failed',
      } } };
    }
  }
}
export function wechatMinigameFor(workspace: string) {
  const root = path.resolve(workspace);
  if (!services.has(root)) services.set(root, new WechatMinigame(root));
  return services.get(root)!;
}
