import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { auditOriginalRemake } from '../../scripts/audit-original-remake.mjs';
import { classifyOriginalRemakeReport } from '../../shared/game-audit-summary.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { buildChannelExportPackage, GAME_CHANNEL_EXPORT_FORMATS, getPlayableNetworkSpec, type ChannelExportOptions } from '../../gateway/playable-exporter.ts';
import { openPaaSAdUnitsValidationError } from '../../shared/game-sdk/openpaas-port.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { GAME_ZIP_LIMIT, type GameBundleFiles, type GameReleaseFiles } from './game-bundle-files.ts';
import type { GameProjectRecord } from './game-ports.ts';

export async function resolveReleaseRevision(files: GameBundleFiles, game: GameProjectRecord, revision?: string, scope: GameReleaseFiles = 'audit') {
  if (revision !== undefined) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(revision)) throw new CloudError('INVALID_ARGUMENT', 'Invalid game revision.');
    return revision;
  }
  if (files.shelf && game.shelfProjectId) {
    return (await files.shelf.getRevision({ projectId: game.shelfProjectId })).revision;
  }
  return (await files.inspect(game, true, scope, GAME_ZIP_LIMIT)).revision;
}

export function channelExportOptions(params: URLSearchParams, slug: string): ChannelExportOptions {
  const requested = params.get('format');
  const format = GAME_CHANNEL_EXPORT_FORMATS.find(candidate => candidate === requested);
  if (!format || format === 'zip') {
    throw new CloudError('INVALID_ARGUMENT', 'Unsupported channel export format.');
  }
  const network = params.get('network') ?? undefined;
  if (network && !getPlayableNetworkSpec(network)) throw new CloudError('INVALID_ARGUMENT', 'Unknown playable network.');
  const orientation = params.get('orientation') ?? 'portrait';
  if (orientation !== 'landscape' && orientation !== 'portrait') throw new CloudError('INVALID_ARGUMENT', 'Unknown game orientation.');
  const start = params.get('startLevel');
  if (start !== null && !/^\d{1,6}$/.test(start)) throw new CloudError('INVALID_ARGUMENT', 'Invalid start level.');
  const unit = (key: string) => {
    const value = params.get(key)?.trim();
    if (value && value.length > 200) throw new CloudError('INVALID_ARGUMENT', `${key} must be at most 200 characters.`);
    return value || undefined;
  };
  const units = format === 'openpaas' ? {
    rewardedUnitId: unit('rewardedUnitId'), interstitialUnitId: unit('interstitialUnitId'), bannerUnitId: unit('bannerUnitId'),
  } : {};
  const error = openPaaSAdUnitsValidationError({ defaultRewardedUnitId: units.rewardedUnitId,
    defaultInterstitialUnitId: units.interstitialUnitId, defaultBannerUnitId: units.bannerUnitId });
  if (error) throw new CloudError('INVALID_ARGUMENT', error);
  return {
    format, slug, orientation, network, ...units, startLevel: start === null ? undefined : Number(start),
    ios: params.get('ios') ?? undefined, android: params.get('android') ?? undefined,
    ctaText: params.get('ctaText') ?? undefined, mode: params.get('mode') ?? undefined,
    difficulty: params.get('difficulty') ?? undefined, lang: params.get('lang') ?? undefined,
  };
}

export async function exportGameChannel(files: GameBundleFiles, auth: AuthContext, game: GameProjectRecord, requestedRevision: string | undefined, options: ChannelExportOptions) {
  const scope = options.format === 'openpaas' || options.format === 'playgama' ? options.format : 'web';
  const revision = await resolveReleaseRevision(files, game, requestedRevision, scope);
  const { entries, port } = await files.exportEntries(auth, game, revision, scope);
  const inputs = entries.map(({ name, data }) => ({ path: name, data }));
  const pkg = await buildChannelExportPackage(port ? [] : inputs, {
    ...options, gameId: game.id, openpaasPortFiles: port ? inputs : undefined,
  });
  if (pkg.data.length > GAME_ZIP_LIMIT) throw new CloudError('QUOTA_EXCEEDED', 'Hosted game exports are limited to 64 MiB.', { status: 413, applied: false });
  if (options.format === 'openpaas' || options.format === 'playgama') {
    pkg.checks.push({ id: 'project_ad_placements', label: 'Project ad placements', tone: 'warn',
      detail: 'Project-level placement metadata is stored outside game file revisions and was omitted. The package uses the selected files and export options.' });
  }
  return { ...pkg, revision };
}

export async function auditGameRevision(files: GameBundleFiles, game: GameProjectRecord, revision: string, chinaStore: boolean) {
  const entries = await files.entries(game, revision, 'audit');
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-audit-'));
  try {
    const dir = path.join(workspace, 'games', game.id);
    await mkdir(dir, { recursive: true });
    for (const { name, data } of entries) {
      const target = path.join(dir, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, data);
    }
    await writeFile(path.join(dir, 'game.json'), JSON.stringify({
      id: game.id, source: 'mine', title: game.title, description: game.description, genre: game.genre,
      status: game.status, updatedAt: game.updatedAt, style: game.style, multiplayer: false,
    }));
    const result = await auditOriginalRemake({ targetDir: dir, templatesRoot: runtimeEnv.get('prismTemplateDir') || undefined, chinaStore, triage: true });
    return { revision, ...classifyOriginalRemakeReport(result), passed: result.passed,
      checksPassed: result.summary.checksPassed, checksTotal: result.summary.checksTotal };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
