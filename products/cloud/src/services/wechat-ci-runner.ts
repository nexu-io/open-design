import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runWechatCiJob } from '../../gateway/wechat-ci-process.ts';
import {
  buildMiniGameBridgeScript,
  hasMiniGameBridgeRequire,
  MINIGAME_BRIDGE_SCRIPT_FILE,
} from '../../shared/game-sdk/minigame-bridge.ts';
import type { GameAdPlacement } from '../../shared/game-sdk/schema.ts';
import {
  isWechatIgnoredUploadFile,
  keyRejection,
  measureWechatPackage,
  PublishError,
  unknownUpload,
  verifyWechatPortReport,
  WECHAT_TOTAL_PACKAGE_LIMIT_BYTES,
  type WechatProjectStatus,
} from '../../shared/wechat-publish.ts';
import type { GameBundleFiles, GameFileLocation } from './game-bundle-files.ts';

const prefix = 'wechat-minigame/';
const metadataReadLimitBytes = 256 * 1024;
const reportExemptFiles = new Set([MINIGAME_BRIDGE_SCRIPT_FILE]);

export type WechatMaterializeBridgeOptions = {
  gameId?: string;
  placements?: GameAdPlacement[];
  units?: Record<string, string>;
  defaultRewardedUnitId?: string;
  defaultInterstitialUnitId?: string;
  defaultBannerUnitId?: string;
};

export async function inspectWechatProject(files: GameBundleFiles, game: GameFileLocation) {
  const revision = files.shelf && game.shelfProjectId
    ? (await files.shelf.getRevision({ projectId: game.shelfProjectId })).revision : undefined;
  const entries = (await files.list(game, revision, 'wechat-minigame')).filter(entry =>
    entry.path.startsWith(prefix) && !entry.path.split('/').includes('node_modules'));
  const relativeEntries = entries.map(entry => ({
    path: entry.path,
    relative: entry.path.slice(prefix.length),
    bytes: entry.bytes,
  }));
  const has = (name: string) => relativeEntries.some(entry => entry.relative === name);
  const hasGameJs = has('game.js');
  const hasGameJson = has('game.json');

  // Parse game.json to account for declared subpackages (main <= 4 MiB, total <= 30 MiB).
  // Cloud CI overwrites project.config.json without developer packOptions.ignore, so packIgnoreRules are omitted here
  // to keep size estimates aligned with what materialize() writes and miniprogram-ci uploads.
  let gameJson: unknown;
  const gameJsonEntry = relativeEntries.find(entry => entry.relative === 'game.json');
  if (gameJsonEntry && gameJsonEntry.bytes <= metadataReadLimitBytes) {
    try {
      const rawGameJson = await files.read(game, gameJsonEntry.path, revision, metadataReadLimitBytes, metadataReadLimitBytes);
      gameJson = JSON.parse(rawGameJson.toString('utf8'));
    } catch { /* Malformed game.json falls back to default single-package measurement; WeChat CI reports syntax errors. */ }
  }

  const relativeFiles = relativeEntries.map(entry => ({ path: entry.relative, bytes: entry.bytes }));
  const measured = measureWechatPackage({ files: relativeFiles, gameJson });

  const report = relativeEntries.find(entry => entry.relative === 'port-report.json');
  let passed = false;
  if (report && report.bytes <= metadataReadLimitBytes) {
    try {
      const data = await files.read(game, report.path, revision, metadataReadLimitBytes, metadataReadLimitBytes);
      passed = verifyWechatPortReport(JSON.parse(data.toString('utf8')), relativeFiles, reportExemptFiles);
    } catch { /* Invalid reports do not establish readiness. */ }
  }

  // Match local WechatMinigame: portReady reflects entry completeness, subpackage entries, and smoke-test report;
  // source-size estimates surface as sizeWarning so users can optimize or let WeChat CI verify minified output.
  const portReady = hasGameJs && hasGameJson && measured.missingSubpackageEntries.length === 0 && passed;
  const status: WechatProjectStatus = {
    exists: entries.length > 0,
    hasGameJs,
    hasGameJson,
    totalBytes: measured.totalBytes,
    mainPackageLimitBytes: measured.mainPackageLimitBytes,
    portReady,
    mainPackageBytes: measured.mainPackageBytes,
    totalLimitBytes: measured.totalLimitBytes,
    subpackageRoots: measured.subpackageRoots,
    missingSubpackageEntries: measured.missingSubpackageEntries,
    sizeWarning: portReady ? measured.sizeWarning : null,
  };

  const uploadEntries = relativeEntries.filter(entry => !isWechatIgnoredUploadFile(entry.relative));

  return { revision, status, async materialize(dir: string, bridgeOptions?: WechatMaterializeBridgeOptions) {
    if (!hasGameJs || !hasGameJson) throw new PublishError(400, 'PROJECT_MISSING', 'WeChat project requires game.js and game.json.');
    if (measured.missingSubpackageEntries.length > 0) {
      throw new PublishError(
        409,
        'PORT_NOT_READY',
        `Subpackage entry missing: ${measured.missingSubpackageEntries.join(', ')}; every folder subpackage declared in game.json needs its own game.js (an empty file is fine for asset-only subpackages).`,
      );
    }
    if (measured.totalBytes > WECHAT_TOTAL_PACKAGE_LIMIT_BYTES) {
      throw new PublishError(413, 'PROJECT_TOO_LARGE', 'The WeChat package exceeds 30 MiB.');
    }
    let remaining = WECHAT_TOTAL_PACKAGE_LIMIT_BYTES;
    let existingBridgeBytes = 0;
    for (const entry of uploadEntries) {
      let data: Buffer;
      try {
        data = await files.read(game, entry.path, revision, remaining, WECHAT_TOTAL_PACKAGE_LIMIT_BYTES);
      } catch (error) {
        if ((error as { status?: number; code?: string })?.status === 413 || (error as { code?: string })?.code === 'QUOTA_EXCEEDED') {
          throw new PublishError(413, 'PROJECT_TOO_LARGE', 'The WeChat package exceeds 30 MiB.');
        }
        throw error;
      }
      remaining -= data.length;
      if (remaining < 0) throw new PublishError(413, 'PROJECT_TOO_LARGE', 'The WeChat package exceeds 30 MiB.');
      if (entry.relative === MINIGAME_BRIDGE_SCRIPT_FILE) existingBridgeBytes = data.length;
      const target = path.join(dir, entry.relative);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, data, { flag: 'wx' });
    }
    let gameJs = '';
    try { gameJs = await readFile(path.join(dir, 'game.js'), 'utf8'); } catch { return; }
    if (!hasMiniGameBridgeRequire(gameJs)) return;
    const script = buildMiniGameBridgeScript({
      platform: 'wechat',
      gameId: bridgeOptions?.gameId ?? game.id,
      placements: bridgeOptions?.placements ?? [],
      units: bridgeOptions?.units,
      defaultRewardedUnitId: bridgeOptions?.defaultRewardedUnitId,
      defaultInterstitialUnitId: bridgeOptions?.defaultInterstitialUnitId,
      defaultBannerUnitId: bridgeOptions?.defaultBannerUnitId,
    });
    const scriptBytes = Buffer.byteLength(script, 'utf8');
    if (remaining + existingBridgeBytes - scriptBytes < 0) {
      throw new PublishError(413, 'PROJECT_TOO_LARGE', 'The WeChat package exceeds 30 MiB.');
    }
    await writeFile(path.join(dir, MINIGAME_BRIDGE_SCRIPT_FILE), script, 'utf8');
  } };
}

type CiRequest = {
  kind: 'ip_check' | 'upload' | 'preview'; appid: string; version?: string; desc?: string;
  materialize(dir: string): Promise<void>; openKey(): Buffer;
};
export interface WechatCiRunner {
  run(request: CiRequest): Promise<{ png?: Buffer }>;
}

/** Provider diagnostics are used for classification only. SDK output can contain key material. */
export function classifyWechatFailure(error: unknown, egressIp?: string) {
  const code = (error as { code?: string | number } | null)?.code ?? '';
  const message = String(code) + ' ' + (error instanceof Error ? error.message : '');
  const seenIp = /invalid ip:\s*([0-9a-f:.]*[0-9a-f])/i.exec(message)?.[1];
  if (seenIp || /-10008|invalid ip|ip.*(?:allowlist|whitelist)/i.test(message)) {
    const ip = seenIp && isIP(seenIp) ? seenIp : egressIp;
    return { code: 'IP_BLOCKED', message: ip ? 'Add ' + ip + ' to the WeChat upload IP allowlist.' : 'Check the WeChat upload IP allowlist.', ip };
  }
  if (unknownUpload.test(message)) return { code: 'CI_DISCONNECTED', message: 'WeChat did not confirm the operation before the connection closed.' };
  if (keyRejection.test(message)) return { code: 'KEY_REJECTED', message: 'WeChat rejected the upload key for this AppID.' };
  return { code: 'WECHAT_CI_ERROR', message: 'WeChat could not complete the operation.' };
}

export class DefaultWechatCiRunner implements WechatCiRunner {
  private readonly worker: typeof runWechatCiJob;
  constructor(worker = runWechatCiJob) { this.worker = worker; }
  async run(request: CiRequest) {
    const temp = await mkdtemp(path.join(tmpdir(), 'opengame-wechat-'));
    try {
      const projectPath = path.join(temp, 'project');
      await mkdir(projectPath);
      if (request.kind === 'ip_check') {
        await writeFile(path.join(projectPath, 'game.js'), '// WeChat IP check\n');
        await writeFile(path.join(projectPath, 'game.json'), '{"deviceOrientation":"portrait"}');
      } else await request.materialize(projectPath);
      // CI owns the compilation root. A project config from a developer machine may refer outside it.
      await writeFile(path.join(projectPath, 'project.config.json'), JSON.stringify({
        appid: request.appid, compileType: 'game', miniprogramRoot: './',
      }));
      await rm(path.join(projectPath, 'project.private.config.json'), { force: true });
      const privateKeyPath = path.join(temp, 'upload.key');
      const pem = request.openKey();
      try { await writeFile(privateKeyPath, pem, { mode: 0o600, flag: 'wx' }); }
      finally { pem.fill(0); }
      const png = path.join(temp, 'qr.png');
      await this.worker({ kind: request.kind === 'upload' ? 'upload' : 'preview', appid: request.appid,
        projectPath, privateKeyPath, qrcodeOutputDest: png, version: request.version, desc: request.desc }, {
        cwd: temp, workerEnv: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: temp, TMPDIR: temp,
          TEMP: temp, TMP: temp, USERPROFILE: temp, LOCALAPPDATA: temp, APPDATA: temp },
      });
      return request.kind === 'preview' ? { png: await readFile(png) } : {};
    } finally { await rm(temp, { recursive: true, force: true }); }
  }
}
